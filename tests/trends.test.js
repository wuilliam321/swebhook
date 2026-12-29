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
  expect(lines[1]).toContain('BODY · 7 (50%) vs 0\n');
  expect(trends([])[0]).toContain('sin registros');
});
