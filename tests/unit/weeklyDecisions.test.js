const { buildWeeklyReport, renderWeeklySummary } = require('../../src/reports/weekly');
const { weeklyViews } = require('../../src/reports/weeklyViews');
const { shiftDate } = require('../../src/reports/dates');

const capturedAt = '2026-12-15T14:02:00Z';
test('las ventanas móviles incluyen siete días y cruzan el año sin solaparse', () => {
  const cut = '2027-01-02';
  const sales = Array.from({ length: 29 }, (_, offset) => ({
    date: shiftDate(cut, -offset), store: 'Rodeo', group: 'G', code: 'A', parent: 'TOP',
    op: 'Venta Directa', qty: 1 + Math.floor(offset / 7),
  }));
  const snapshot = { sales, inventory: [], capturedAt: '2027-01-02T22:00:00Z' };
  const latest = buildWeeklyReport(snapshot, cut);
  const earlier = buildWeeklyReport(snapshot, shiftDate(cut, -7));
  expect(latest.week.current).toMatchObject({ from: '2026-12-27', to: cut, total: 7 });
  expect(latest.week.previous).toEqual(earlier.week.current);
  expect(earlier.week.current.total).toBe(14);
  expect(earlier.week.previous.total).toBe(21);
  expect(latest.analysis[0].sections.join(' ')).toContain('28 / 21 / 14 / 7');
});
const sale = (date, code, group, qty = 1, parent = 'SUPERIORES', store = 'Rodeo') =>
  ({ date, code, group, qty, parent, store, op: 'Venta Directa' });
const item = (code, group, size, location, available = 1) => ({
  code, group, size, available, location, type: 'BLUSA', color: 'NEGRO',
  sourceStore: location === 'en-display' ? 'Rodeo' : 'Deposito/Rodeo', sold: 'NO', reserved: 'NO', removed: 'NO',
});

test('Rodeo conserva aporte y repunte aunque History no tenga fechas comparables', () => {
  const sales = [];
  for (const [week, shoes] of [1, 9, 2, 10].entries()) {
    const monday = shiftDate('2026-11-16', week * 7);
    for (let day = 0; day < 7; day++) sales.push({ ...sale(shiftDate(monday, day), 'X', 'X', 0), op: 'Abono' });
    sales.push(sale(monday, 'C', 'C', shoes, 'CALZADO'), sale(monday, 'B', 'B', week === 3 ? 11 : 5),
      sale(monday, 'V', 'V', 15, 'VESTIDOS'), sale(monday, 'A', 'A', week === 3 ? 10 : 5, 'OTRAS'), sale(monday, 'I', 'I', week === 3 ? 7 : 5, 'INFERIORES'));
  }
  sales.push(sale('2026-12-08', 'H', 'H', 7, 'TOP', 'History'));
  const report = buildWeeklyReport({ capturedAt, sales, inventory: [] }, '2026-12-13');
  expect(report.week.comparable).toBe(false);
  expect(report.analysis[0].comparable).toBe(true);
  expect(report.analysis[0].notes).toContain('CALZADO · 1 / 9 / 2 / 10 · repunte');
  expect(renderWeeklySummary(report, [])).toContain('CALZADO y SUPERIORES aportan +14 · cambio neto +21');
  expect(report.analysis[1].comparable).toBe(false);
});

test('prioriza demanda repetida por talla, conserva variantes y separa dudas de compra', () => {
  const inventory = [item('8142', '8142', 'S', 'old', 0), item('8143', '8142', 'M', 'rod-03'),
    { ...item('8151', '8142', 'S', 'rod-09'), sourceStore: 'Mesanina/Rodeo' },
    item('8172', '8172', 'M', 'old', 0), item('8174', '8172', 'L', 'rod-03'),
    item('A', 'A', '8,5', 'old', 0), item('B', 'A', '8.5', 'rod-20'), item('D', 'D', 'M', ''),
    item('F', 'F', 'S', 'en-display', 0), item('L', 'F', 'L', 'rod-02')];
  const sales = [sale('2026-12-09', '8142', '8142'), sale('2026-12-14', '8142', '8142'),
    sale('2026-12-14', '8172', '8172', 3), sale('2026-12-14', 'A', 'A'), sale('2026-12-14', 'D', 'D'),
    sale('2026-12-14', 'F', 'F')];
  const report = buildWeeklyReport({ capturedAt, inventory, sales }, '2026-12-15');
  const [shop] = report.storedGroups;
  expect(shop.candidates[0].move.code).toBe('8151');
  expect(shop.candidates[1].move.code).toBe('B');
  expect(shop.unverified).toEqual(['D']);
  expect(report.actions.fallback[0].text).toContain('8151');
  const views = weeklyViews(report, 'Resumen', 'Detalle').views;
  expect(views[5][0].join('')).toContain('falta S\n1 en una fecha · quedan L');
  expect(views[4][0].join('')).toContain('8151 S NEGRO ×1 · Mesanina/Rodeo / rod-09');
});

test('pagina todos los grupos de una captura y conserva seguimiento por fecha', () => {
  const sales = [];
  const inventory = [];
  for (let i = 0; i < 19; i++) {
    const group = String(9000 + i);
    sales.push(sale('2026-12-14', group, group));
    inventory.push(item(group, group, 'M', 'rod-01'));
  }
  const history = [{ date: '2026-12-09', items: [{ group: '9000', store: 'Rodeo' }] }];
  const report = buildWeeklyReport({ capturedAt, sales, inventory }, '2026-12-15', history);
  const views = weeklyViews(report, 'Resumen', 'Detalle').views;
  expect(views[4][0].length).toBeGreaterThan(1);
  expect(views[4][0].join('').match(/Grupo \d+/g)).toHaveLength(19);
  expect(views[6][0].join('')).toContain('Primer movimiento posterior registrado: 2026-12-14');
  expect(renderWeeklySummary(report, [])).toContain('19 grupos empatados');
});
