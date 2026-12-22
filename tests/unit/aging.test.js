const { prepareAging, agingReport, bucket } = require('../../src/reports/aging');

const thresholds = [65, 152, 282, 381.8];
const config = ['P25', 'P50', 'P75', 'P90'].map((key, i) => [key, thresholds[i]]);
const capturedAt = '2026-12-22T01:00:00Z';
const today = Date.parse('2026-12-21') / 86400000 + 25569;

test('respeta límites de la hoja y fecha local de Caracas', () => {
  expect([65, 152, 282, 381, 382, undefined, -1].map(age => bucket(age, thresholds)))
    .toEqual(['Rápido', 'Normal', 'Maduro', 'Lento', 'Crítico', 'Sin fecha', 'Sin fecha']);
  expect(prepareAging([], capturedAt, [config.slice(1), [], []])).toBeNull();
  expect(prepareAging([], capturedAt, [[...config.slice(0, 3), ['P90', 12]], [], []])).toBeNull();
});

test('cruza código y grupo, separa reservas, fechas inválidas, estados discordantes y costos faltantes', () => {
  const inventory = ['A', 'B', 'C', 'D', 'E', 'F'].map(code => ({ code, group: '1', available: 2,
    sold: 'NO', reserved: 'NO', priceStatus: code === 'B' ? 'new' : 'defined' }));
  const rows = [[], ['B', 1, 'DISPONIBLE', today - 450], ['A', 1, 'DISPONIBLE', today - 382],
    ['C', 1, 'VENDIDO', today], ['D', 1, 'DISPONIBLE', today + 1], ['E', 2, 'DISPONIBLE', today - 400],
    ['F', 1, 'DISPONIBLE', today - 490]];
  const aging = prepareAging(inventory, capturedAt, [config, rows, [[], ['', 100], ['', 12.5], [today - 1]]]);
  expect(aging.invalidSales).toBe(1);
  expect(inventory[2].checkState).toBe(true);
  const result = agingReport(aging, 'Rodeo', inventory, [{ group: '1' }], [], []);
  expect(result.summary).toContain('4 prendas');
  expect(result.summary).toContain('$25,00 · 2 sin costo');
  expect(inventory[4].checkState).toBe(true);
  expect(result.lines[0]).toContain('Sin fecha · 2 prendas');
  expect(result.lines[1]).toContain('2 prendas con precio pendiente');
  expect(result.lines.at(-1)).toContain('490 días');
  expect(agingReport(aging, 'Rodeo', inventory, [], [], []).lines).toHaveLength(3);
});

test('calcula referencia local con al menos 30 ventas válidas y duración positiva', () => {
  const rows = Array.from({ length: 32 }, (_, i) => [i, 1, 'VENDIDO', today - i]);
  const aging = prepareAging([], capturedAt, [config, [[], ...rows], [[], ...rows.map(() => [today])],
    [[], ...rows.map((_, i) => [i === 31 ? 'History' : 'Rodeo'])], [[], ...rows.map(() => ['TOP', 'SUPERIORES'])]]);
  expect(aging.sold).toBe(31);
  expect(aging.benchmarks['Rodeo:TOP']).toMatchObject({ count: 30, median: 15.5 });
  expect(aging.benchmarks['History:TOP']).toBeUndefined();
  expect(aging.benchmarks['type:TOP'].count).toBe(31);
});
