const { trendLines } = require('../src/reports/trends');
const { shiftDate } = require('../src/reports/dates');
const { createPeriods } = require('../src/reports/metrics');

const cut = '2026-12-28';
const sale = (offset, type, qty = 1) => ({
  store: 'Rodeo', date: shiftDate(cut, -offset), op: 'Venta Directa', type, qty,
});
const trends = rows => trendLines(createPeriods(rows), cut, [['Tipos', row => row.type]]);

test('separa el resto del ranking de las unidades sin dato en cada período', () => {
  const rows = Array.from({ length: 16 }, (_, i) => sale(0, 'Tipo ' + i));
  rows.push({ ...sale(0, '', 4), op: 'Apartado' });
  const lines = trends(rows);
  for (const [i, limit] of [5, 8, 10, 15].entries()) {
    const section = lines[2 * i + 1];
    expect(section.match(/Tipo /g)).toHaveLength(limit);
    expect(section).toContain('20 unidades');
    expect(section).toContain('Otros · ' + (16 - limit) + ' (' + (16 - limit) * 5 + '%)');
    expect(section).toContain('Sin dato · 4 (20%)');
  }
  expect(lines.join('\n')).not.toContain(' vs ');
});

test('estima con promedios diarios sin extrapolar las unidades registradas', () => {
  const rows = Array.from({ length: 14 }, (_, i) => sale(i, 'BLUSA', i < 7 ? 2 : 1));
  const lines = trends(rows.filter((_, i) => i !== 2));
  expect(lines[0]).toContain('registros 6/7 y 7/7');
  expect(lines[1]).toContain('BLUSA · 12 (100%) vs 7 · ≈+100%');
  expect(trends(rows.slice(2))[1]).not.toContain(' vs ');
});

test('compara períodos completos sin calcular variación sobre cero', () => {
  const rows = Array.from({ length: 14 }, (_, i) => sale(i, 'BLUSA'));
  const lines = trends([...rows, sale(0, 'BODY', 7)]);
  expect(lines[1]).toContain('BLUSA · 7 (50%) vs 7 · 0%');
  expect(lines[1]).toContain('BODY · 7 (50%) vs 0 · sin ventas en período anterior (+7)');
  expect(trends([])[0]).toContain('sin registros');
});

test('ordena por impacto e incluye caídas a cero aunque el período entero quede sin ventas', () => {
  const dates = Array.from({ length: 14 }, (_, i) => ({ ...sale(i, ''), op: 'Devolución' }));
  const prior = [sale(8, 'JEAN', 15), sale(8, 'BODY'), sale(8, 'BLUSA', 40)];
  const current = [sale(1, 'BODY', 4), sale(1, 'BLUSA', 60)];
  const section = trends([...dates, ...current, ...prior])[1];
  expect(section.split('\n').slice(1).map(line => line.split(' · ')[0])).toEqual(['BLUSA', 'JEAN', 'BODY']);
  expect(section).toContain('JEAN · 0 (0%) vs 15 · -100% (-15)');
  expect(trends([...dates, ...prior])[1]).toContain('BLUSA · 0 vs 40 · -100% (-40)');
});

const { trendInventory } = require('../src/reports/trendInventory');
const { availableStock } = require('../src/reports/displayHistory');

const item = {
  group: '1', code: 'A', received: 2, available: 0, type: 'BODY', color: 'NEGRO', size: 'S',
  sourceStore: 'Rodeo', location: '', sold: 'SI', reserved: 'NO', removed: 'NO', priceStatus: 'defined',
};
const saved = { ...item, group: '2', code: 'B', color: 'BEIGE', sold: 'NO', available: 2,
  sourceStore: 'Deposito/Rodeo', location: 'rod-3' };
const events = [0, 1].map(i => ({ ...sale(i, 'BODY'), group: '1', code: 'A' }));
function inventory(inventory, sales = events, history = []) {
  return trendInventory({ snapshot: { inventory, sales }, store: 'Rodeo', cut, history,
    catalog: new Map(inventory.map(row => [row.code, row])), stock: availableStock(inventory),
    references: new Map(inventory.map(row => [row.code, 'Proveedor · R1'])) });
}
const drop = { name: '1', units: 0, change: -2 };

test('distingue color agotado de referencia agotada y propone probar otro color', () => {
  const context = inventory([item, saved]);
  const line = context.group(drop, cut);
  expect(line).toContain('agotado · 2/2 vendidas (100%) · 1 vendidas/día desde 27/12/2026');
  expect(line).toContain('Probar grupo 2 · BEIGE · rod-3');
  expect(context.reference({ name: 'Proveedor · R1' })).toContain('2/4 vendidas (50%)');
  expect(context.reference({ name: 'Proveedor · R1' })).toContain('NEGRO agotado, BEIGE ×2 guardado');
  expect(inventory([item]).reference({ name: 'Proveedor · R1' })).toContain('referencia agotada');
  expect(inventory([item]).group(drop, cut)).toContain('Evaluar compra similar · BODY · NEGRO');
});

test('una talla en piso cubre al grupo en su tienda y distingue las capturas observadas', () => {
  const stored = { ...saved, group: '1', color: 'NEGRO' };
  const visible = { ...stored, code: 'C', size: 'M', sourceStore: 'Rodeo', location: 'EN-DISPLAY' };
  const history = [0, 1].map(i => ({ date: shiftDate(cut, -i), items: [{ group: '1', store: 'Rodeo' }] }));
  const line = inventory([item, stored, visible], events, history).group(drop, '2026-12-22');
  expect(line).toContain('4 disponibles · en piso');
  expect(line).toContain('2/2 capturas');
  expect(line).not.toContain('Sacar');
  const other = inventory([item, stored, { ...visible, sourceStore: 'History' }]).group(drop, cut);
  expect(other).toContain('2 disponibles · guardado');
  expect(other).toContain('Sacar B');
});

test('saldo cero, reservas, devoluciones y datos incompletos no demuestran agotamiento', () => {
  for (const context of [inventory([item], events.slice(1)), inventory([{ ...item, received: null }]),
    inventory([{ ...item, reserved: 'SI' }]), inventory([item], [...events, { ...events[0], op: 'Devolución', qty: -1 }]),
    inventory([item], events.map(row => ({ ...row, op: 'Apartado' })))]) {
    expect(context.group(drop, cut)).not.toMatch(/agotado|compra similar/);
  }
});

test('cuenta una vez el apartado retirado y descarta ventas posteriores al corte', () => {
  const rows = [{ ...events[0], op: 'Apartado', pairedWithdrawalRow: 9 },
    { ...events[0], op: 'Retiro Apartado', row: 9 }, { ...events[1], date: shiftDate(cut, 1) }];
  expect(inventory([item], rows).group(drop, cut)).toContain('1/2 vendidas (50%)');
});

test('ventas de una talla no compensan faltantes de otra para declarar agotamiento', () => {
  const context = inventory([{ ...item, received: 1 }, { ...item, code: 'B', size: 'L', received: 1 }]);
  expect(context.group(drop, cut)).not.toMatch(/agotado|100%/);
  expect(context.reference({ name: 'Proveedor · R1' })).not.toContain('agotada');
});

test('señala tallas sin saldo en una caída aunque otra talla siga en piso', () => {
  const visible = { ...saved, group: '1', color: 'NEGRO', size: 'M', sourceStore: 'Rodeo', location: 'en-display' };
  const line = inventory([item, visible]).group(drop, cut);
  expect(line).toContain('tallas con demanda histórica sin saldo · S');
  expect(line).not.toContain('menor interés');
});
