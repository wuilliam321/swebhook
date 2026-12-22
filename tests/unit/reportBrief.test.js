const { commercialBrief } = require('../../src/reports/brief');
const { createPeriods, compareRecorded } = require('../../src/reports/metrics');

const date = '2026-12-22';
const prior = '2026-12-15';
const sale = (date, category, qty, op = 'Venta Directa', store = 'Rodeo') =>
  ({ date, category, parent: 'SUPERIORES', qty, op, store });

function preview(sales) {
  const period = createPeriods(sales);
  return commercialBrief({ sales, capturedAt: '2026-12-22T18:00:00Z' }, 'Reporte', compareRecorded(period(date), period(prior)));
}

test('explica el cambio con el tipo que más aporta aunque otro venda más', () => {
  const report = preview([sale(prior, 'TOP', 15), sale(date, 'TOP', 16), sale(date, 'BLUSA', 5, 'Apartado'),
    sale(date, 'BLUSA', 5, 'Retiro Apartado'), sale(date, 'BODY', -1, 'Devolución')]);
  expect(report.summary).toContain('SUPERIORES · de 15 a 21');
  expect(report.summary).toContain('BLUSA · de 0 a 5');
  expect(report.sections[0].join('\n')).toContain('TOP · 16 (antes 15)');
  expect(report.summary).not.toContain('BODY');
});

test('separa la ausencia de registros de la caída a cero y limpia errores de Sheets', () => {
  const report = preview([sale(prior, 'TOP', 5), sale(date, '#N/A', 1), sale(prior, 'TOP', 3, 'Apartado', 'History')]);
  expect(report.summary).toContain('TOP · de 5 a 0');
  expect(report.summary).toContain('History · sin registros');
  expect(report.sections[1].join('\n')).not.toContain('TOP · 0');
  expect(report.sections[0].join('\n')).toContain('Tipo sin identificar');
});

test('recupera datos con código único y grupo coincidente sin modificar la captura', () => {
  const { completeTypes } = require('../../src/reports/snapshot');
  const row = { group: 'G', code: 'X', category: '#N/A', parent: '#N/A' };
  const item = { group: 'G', code: 'X', type: 'TOP' };
  const sales = [row, { group: 'G', category: 'TOP', parent: 'SUPERIORES' }];
  const complete = inventory => completeTypes({ inventory, sales }).sales[0];
  expect(complete([item])).toMatchObject({ inferredType: true, category: 'TOP', parent: 'SUPERIORES' });
  expect(complete([item, item])).toEqual(row);
  expect(complete([{ ...item, group: 'H' }])).toEqual(row);
  expect(row.category).toBe('#N/A');
});

test('seguimiento solo cuenta operaciones posteriores al primer día observado en piso', () => {
  const { followUp } = require('../../src/reports/followUp');
  const row = { group: 'G', code: 'X', store: 'Rodeo', date: prior, size: 'M' };
  const history = [{ date: '2026-12-19', items: [{ ...row, code: 'Y', size: 'S' }] }];
  const sales = ['2026-12-18', '2026-12-19', '2026-12-21'].map(day => ({ ...row, date: day, op: 'Apartado', qty: 1 }));
  const result = followUp([row], 'Rodeo', date, history, sales);
  expect(result[0]).toContain('Prendas posteriores · 1. Días hasta el primer movimiento · 2.');
});
