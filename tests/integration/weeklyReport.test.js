process.env.PORT = '8000';
process.env.TELEGRAM_TOKEN = '123456:test';
process.env.TELEGRAM_TOKEN_SEPTIMODIABOUTIQUE_BOT = process.env.TELEGRAM_TOKEN;
process.env.GEMINI_API_KEY = 'test';

jest.mock('axios', () => ({ default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('../../src/api/sheetsExpenses', () => ({ accessToken: jest.fn().mockResolvedValue('test-token') }));

const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const axios = require('axios').default;
const app = require('../../src/app');
const { accessToken } = require('../../src/api/sheetsExpenses');
const { getCurrentJob } = require('../../src/queue');
const { sessionFor } = require('../../src/conversations');
const { businessDate } = require('../../src/reports/dates');
const { buildDailyReport, renderDailyReport } = require('../../src/reports/daily');
const { buildMonthlyReport, renderMonthlyReport } = require('../../src/reports/monthly');
const { buildQuarterlyReport } = require('../../src/reports/quarterly');
const { buildAnnualReport, renderAnnualReport } = require('../../src/reports/annual');
const { recordDisplayDay, readDisplayDays } = require('../../src/reports/displayHistory');

const range = (header, rows) => ({ values: [header, ...rows] });
const dateSerial = day => (Date.parse(day) - Date.UTC(1899, 11, 30)) / 86400000;
const sale = (day, item, qty, operation, doc = '', store = 'Rodeo') => ({ day, item, qty, operation, doc, store });

const sales = [
  sale('2026-10-08', 'X', 1, 'Venta Directa'),
  sale('2026-11-06', 'X', 2, 'Venta Directa'),
  sale('2026-11-25', 'X', 3, 'Venta Directa'),
  sale('2026-12-06', 'A', 1, 'Apartado', 'doc-interno'),
  sale('2026-12-06', 'A', 0, 'Retiro Apartado', 'doc-interno'),
  sale('2026-12-06', 'B', 1, 'Apartado'),
  sale('2026-12-06', 'Y', -1, 'Devolución'),
  sale('2026-12-07', 'B', 1, 'Venta Directa'),
];

const stock = [
  ['A', 'VESTIDO', 'G-A', 'Deposito/Rodeo', 'rod-25'],
  ['A2', 'VESTIDO', 'G-A', 'Mesanina/Rodeo', 'rod-39'],
  ['S', 'BODY', 'G-S', 'History', 'en-display'],
  ['B', 'TOP', 'G-B', 'Mesanina/Rodeo', 'rod-77'],
];

const valueRanges = [
  range(['Codigo', 'Cant'], sales.map(row => [row.item, row.qty])),
  range(['Fecha', 'Tipo de Operacion', '# Doc', 'Tienda'], sales.map(row => [dateSerial(row.day), row.operation, row.doc, row.store])),
  range(['Grupo'], sales.map(row => [`G-${row.item}`])),
  range(['Categoria', 'Categoria_Padre'], sales.map(row => ['VESTIDO', row.item === 'B' ? '#N/A' : 'VESTIDOS'])),
  range(['CODIGO'], stock.map(row => [row[0]])),
  range(['TIPO', 'GRUPO'], stock.map(row => row.slice(1, 3))),
  range(['TALLA', 'COLOR', 'CANTIDAD', 'DISPONIBLE'], stock.map(() => ['M', 'Amarillo', 1, 1])),
  range(['Vendido', 'Apartado'], stock.map(() => ['NO', 'NO'])),
  range(['Tienda'], stock.map(row => [row[3]])),
  range(['Quitado'], stock.map(() => ['NO'])),
  range(['Ubic. Dep.'], stock.map(row => [row[4]])),
  range(['CODIGO'], [['X'], ['X'], ['A'], ['A']]),
  range(['Proveedor', 'Codigo Proveedor'], [['Proveedor X', 'R-1'], ['Proveedor X', 'R-1'], ['Proveedor A', 'R-1'], ['Proveedor A', 'R-2']]),
];

const route = app._router.stack.find(layer => layer.route?.path === '/telegram').route.stack[0].handle;
let sequence = 0;
async function send(text) {
  const body = { update_id: ++sequence, message: { message_id: ++sequence, from: { id: 1 }, chat: { id: 10, type: 'private' }, text } };
  await dispatch(body);
}

async function dispatch(body) {
  const reply = { status(code) { this.code = code; return this; }, send() { return this; } };
  await route({ body, params: {} }, reply);
  expect(reply.code).toBe(200);
}

const reportPrompt = () => sessionFor('123456', 10, 1).prompt;

async function tap(label, prompt = reportPrompt()) {
  const keyboard = axios.post.mock.calls.filter(([url, payload]) =>
    url.endsWith('/sendMessage') && payload.reply_markup?.inline_keyboard).at(-1)[1].reply_markup.inline_keyboard;
  const index = prompt.values.indexOf(label);
  expect(index).toBeGreaterThanOrEqual(0);
  const data = `flow:${prompt.id}:${index}`;
  if (prompt === reportPrompt()) expect(keyboard.flat().find(button => button.text === label).callback_data).toBe(data);
  await dispatch({ update_id: ++sequence, callback_query: { id: String(++sequence), from: { id: 1 },
    message: { message_id: prompt.messageId, chat: { id: 10, type: 'private' } }, data } });
}

async function requestReport(option) {
  await send('/report');
  const [period, mode] = option.split(' ');
  const labels = ['Hoy', 'Semana actual', 'Semana pasada', 'Mes actual', 'Mes pasado',
    'Trimestre actual', 'Trimestre pasado', 'Año actual', 'Año pasado'];
  if (mode) {
    await tap(mode === 'detalle' ? 'Ver detalle' : 'Actualizar captura');
    expect(reportPrompt().values).not.toContain('Semana pasada');
  }
  await tap(labels[Number(period)]);
  for (let attempt = 0; getCurrentJob() && attempt < 100; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  expect(getCurrentJob()).toBeNull();
  return axios.post.mock.calls.filter(([url]) => url.endsWith('/sendMessage')).at(-1)[1].text.replace(/\\/g, '');
}

test('entrega resumen y detalle de cada reporte, comparte la captura y permite refrescar', async () => {
  jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'nextTick', 'setImmediate'] });
  jest.setSystemTime(new Date('2026-12-07T01:00:00Z'));
  expect(businessDate()).toBe('2026-12-06');
  const directory = await fs.mkdtemp(join(tmpdir(), 'weekly-report-test-'));
  process.env.REPORT_CACHE_DIR = directory;
  let modelReply = '["revisar-1","exhibir-1"]';
  const prompts = [];
  axios.get.mockImplementation(async (url) => {
    if (!url.endsWith('/values:batchGet')) throw new Error('unexpected get');
    return { data: { valueRanges } };
  });
  axios.post.mockImplementation(async (url, payload) => {
    if (url.endsWith(':generateContent')) {
      prompts.push(payload.contents[0].parts[0].text);
      return { data: { candidates: [{ content: { parts: [{ text: modelReply }] } }] } };
    }
    if (!url.startsWith('https://api.telegram.org/')) throw new Error('unexpected post');
    return { data: { result: { message_id: ++sequence } } };
  });
  try {
    await send('/report');
    await tap('Ver detalle');
    const oldMenu = reportPrompt();
    await tap('Volver');
    expect(reportPrompt().values).toContain('Semana pasada');
    await tap('Semana actual', oldMenu);
    expect(axios.get).not.toHaveBeenCalled();

    const first = await requestReport('1 detalle');
    expect(first).toContain('corte 2026-12-06');
    expect(first).toContain('Semana: 2 frente a 3');
    expect(first).toContain('30/11/2026–06/12/2026 vs 23/11/2026–29/11/2026');
    expect(first).toContain('Directas: 1 · Apartadas: 1 · Devoluciones aparte: 1');
    expect(first).toContain('Mes al día: 2 frente a 2');
    expect(first).toContain('Últimos 30 días: 5 frente a 3');
    expect(first).toContain('Sin categoría válida (1)');
    expect(first).toContain('History: sin registros');
    expect(first.indexOf('Revisar display')).toBeLessThan(first.indexOf('Revisar exhibición'));
    expect(first).toContain('Deposito/Rodeo, rod-25');
    expect(first).not.toContain('Mesanina/Rodeo, rod-39');
    expect(first).not.toContain('Evaluar una prueba de publicidad');
    expect(axios.get).toHaveBeenCalledTimes(1);
    expect(accessToken).toHaveBeenCalledWith({ readOnly: true, timeout: 10000 });
    expect(axios.get.mock.calls[0][1].params.getAll('ranges')).toHaveLength(13);
    expect(await fs.readFile(join(directory, 'snapshot.json'), 'utf8')).not.toContain('doc-interno');
    expect(prompts[0]).not.toContain('doc-interno');
    const weeklySummary = await requestReport('1');
    expect(weeklySummary).toContain('Prendas esta semana: 2 vs 3 (-1)');
    expect(weeklySummary).toContain('Mes al día: 2 vs 2');
    expect(weeklySummary).toContain('Últimos 30 días: 5 vs 3 (+2)');
    expect(weeklySummary).toContain('📌 Revisar display');
    expect(weeklySummary).not.toContain('Revisar exhibición');
    expect(weeklySummary).not.toContain('30/11/2026');
    expect(weeklySummary).toContain('abre /report y toca Ver detalle');
    expect(weeklySummary.length).toBeLessThan(first.length);

    modelReply = '["inventado"]';
    const fallback = await requestReport('1 detalle');
    expect(fallback).toContain('Evaluar una prueba de publicidad');
    expect(fallback).not.toContain('inventado');
    expect(axios.get).toHaveBeenCalledTimes(1);

    modelReply = '["categoria"]';
    const daily = await requestReport('0 detalle');
    expect(daily).toContain('Reporte diario · corte 2026-12-06');
    expect(daily).toContain('Hoy: 2 prendas registradas');
    expect(daily).toContain('Directas: 1 · Apartadas: 1 · Devoluciones aparte: 1');
    expect(daily).toContain('Día de semana equivalente: sin registros en las cuatro fechas');
    expect(daily).toContain('Semana al día: 2 frente a 3');
    expect(daily).toContain('Mes al día: 2 frente a 2');
    expect(daily).toContain('VESTIDOS lideró el movimiento registrado de hoy');
    const dailySummary = await requestReport('0');
    expect(dailySummary).toContain('Hoy: 2 prendas registradas');
    expect(dailySummary).toContain('History: sin registros');
    expect(dailySummary).not.toContain('Prendas: A VESTIDO');
    expect(dailySummary).toContain('abre /report y toca Ver detalle');
    expect(axios.get).toHaveBeenCalledTimes(1);

    expect(await requestReport('0 actualizar')).toContain('Hoy: 2 prendas registradas');
    expect(axios.get).toHaveBeenCalledTimes(2);
    expect(await requestReport('1 detalle')).toContain('2 frente a 3');
    expect(axios.get).toHaveBeenCalledTimes(2);

    const observed = { code: 'S', size: 'M', group: 'G-S', type: 'BODY', available: 1, location: 'en-display',
      sourceStore: 'History', sold: 'NO', reserved: 'NO', removed: 'NO' };
    await recordDisplayDay(directory, { capturedAt: '2026-12-03T23:00:00Z', inventory: [observed] }, true);
    await recordDisplayDay(directory, { capturedAt: '2026-12-03T23:50:00Z', inventory: [{ ...observed, available: 2 }] }, true);
    expect((await readDisplayDays(directory, '2026-12-03', '2026-12-03'))[0].items[0].available).toBe(2);

    modelReply = '["display"]';
    const currentMonth = await requestReport('3 detalle');
    expect(currentMonth).toContain('Reporte mensual · mes al día');
    expect(currentMonth).toContain('Mes al día: 2 frente a 2');
    expect(currentMonth).toContain('01/12/2026–06/12/2026 vs 01/11/2026–06/11/2026');
    expect(currentMonth).toContain('VESTIDOS: 1 vs 2 · 50% del movimiento · -50 pp');
    expect(currentMonth).toContain('Tallas: M (2)');
    expect(currentMonth).toContain('Display con stock · 2/6 días con captura');
    expect(currentMonth).toContain('History · S BODY M: 2 días observados');
    expect(currentMonth).toContain('Revisar en History el código S');
    const monthlySummary = await requestReport('3');
    expect(monthlySummary).toContain('Prendas: 2 vs 2');
    expect(monthlySummary).toContain('📌 Revisar en History el código S');
    expect(monthlySummary).not.toContain('Tallas:');
    expect(monthlySummary).toContain('abre /report y toca Ver detalle');
    const previousMonth = await requestReport('4 detalle');
    expect(previousMonth).toContain('Reporte mensual · mes cerrado');
    expect(previousMonth).toContain('Mes completo: 5 frente a 1 · comparación parcial');
    expect(previousMonth).toContain('01/11/2026–30/11/2026 vs 01/10/2026–31/10/2026');
    expect(previousMonth).toContain('Display con stock · 0/30 días con captura');
    expect(previousMonth).not.toContain('History · S BODY M');
    expect(axios.get).toHaveBeenCalledTimes(2);

    modelReply = '["referencia"]';
    const currentQuarter = await requestReport('5 detalle');
    expect(currentQuarter).toContain('Reporte trimestral · trimestre al día');
    expect(currentQuarter).toContain('Contra trimestre anterior: 8 frente a sin registros');
    expect(currentQuarter).toContain('01/10/2026–06/12/2026 vs 01/07/2026–05/09/2026');
    expect(currentQuarter).toContain('01/10/2026–06/12/2026 vs 01/10/2025–06/12/2025');
    expect(currentQuarter).toContain('6/8 prendas vinculadas · 1 sin referencia · 1 ambiguas');
    expect(currentQuarter).toContain('Proveedor X · R-1: 6 prendas en 2 meses · anterior sin base · interanual sin base');
    expect(currentQuarter).toContain('Revisar Proveedor X · R-1');

    const quarterlySummary = await requestReport('5');
    expect(quarterlySummary).toContain('Proveedor identificado en 6/8 prendas');
    expect(quarterlySummary).not.toContain('Evolución por mes');
    expect(quarterlySummary).toContain('abre /report y toca Ver detalle');
    const previousQuarter = await requestReport('6 detalle');
    expect(previousQuarter).toContain('Reporte trimestral · trimestre cerrado');
    expect(previousQuarter).toContain('01/07/2026–30/09/2026 vs 01/04/2026–30/06/2026');
    expect(previousQuarter).toContain('01/07/2026–30/09/2026 vs 01/07/2025–30/09/2025');
    expect(previousQuarter).not.toContain('Proveedor X · R-1');
    expect(axios.get).toHaveBeenCalledTimes(2);

    const thisYear = await requestReport('7 detalle');
    expect(thisYear).toContain('Reporte anual · 2026 al día');
    expect(thisYear).toContain('Movimiento registrado: 8 · 01/01/2026–06/12/2026');
    expect(thisYear).toContain('Sin datos de 2025 en el rango comparable');
    expect(thisYear).toContain('El inicio del período queda fuera de la cobertura registrada');
    expect(thisYear).toContain('Dic (parcial): 2');
    expect(thisYear).not.toContain('vs sin registros');
    expect(thisYear).not.toContain('Picos que coinciden');
    const annualSummary = await requestReport('7');
    expect(annualSummary).toContain('8 prendas registradas');
    expect(annualSummary).toContain('Sin datos de 2025 para comparar');
    expect(annualSummary).not.toContain('Evolución por mes');
    expect(annualSummary).toContain('abre /report y toca Ver detalle');
    const lastYear = await requestReport('8 detalle');
    expect(lastYear).toContain('Reporte anual · 2025 cerrado');
    expect(lastYear).toContain('Movimiento registrado: sin registros · 01/01/2025–31/12/2025');
    expect(axios.get).toHaveBeenCalledTimes(2);
    expect(await requestReport('7 actualizar')).toContain('Reporte anual · 2026 al día');
    expect(axios.get).toHaveBeenCalledTimes(3);
  } finally {
    jest.useRealTimers();
    delete process.env.REPORT_CACHE_DIR;
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('anual separa el total del año del tramo comparable y concilia meses y tiendas', () => {
  const sale = (date, qty, store = 'Rodeo') => ({ date, qty, op: 'Venta Directa', code: 'A', store, parent: 'VESTIDOS' });
  const snapshot = { capturedAt: '2026-12-08T22:00:00Z', sales: [
    sale('2025-01-04', 2), sale('2025-07-11', 1), sale('2025-08-11', 2), sale('2025-09-11', 3),
    sale('2025-10-11', 4), sale('2025-11-11', 10), sale('2025-12-06', 3),
    sale('2026-01-01', 5), sale('2026-01-04', 4), sale('2026-07-11', 1), sale('2026-08-11', 2), sale('2026-09-11', 3),
    sale('2026-10-11', 5), sale('2026-11-11', 15), sale('2026-12-06', 5, 'History'), sale('2026-12-07', 99),
  ] };
  const annual = buildAnnualReport(snapshot, '2026-12-06');
  expect(annual.selected.total).toBe(40);
  expect(annual.comparison.current.from).toBe('2026-01-04');
  expect(annual.comparison.previous.from).toBe('2025-01-04');
  expect(annual.comparison.current.total).toBe(35);
  expect(annual.comparison.previous.total).toBe(25);
  expect(annual.months.reduce((total, row) => total + (row.units ?? 0), 0)).toBe(35);
  expect(annual.months.reduce((total, row) => total + (row.prior ?? 0), 0)).toBe(25);
  expect(annual.byStore.reduce((total, row) => total + (row.units ?? 0), 0)).toBe(35);
  expect(annual.peaks.map(row => row.month)).toContain('Nov');
  const text = renderAnnualReport(annual, []);
  expect(text).toContain('El detalle usa las fechas comunes disponibles');
  expect(text).toContain('Ene (parcial): 4 vs 2');
  expect(text).toContain('Dic (parcial): 5 vs 3');
});

test('anual conserva el 29 de febrero en el total y lo separa del comparable al corte', () => {
  const sale = (date, qty) => ({ date, qty, op: 'Venta Directa', code: 'A', store: 'Rodeo', parent: 'VESTIDOS' });
  const snapshot = { sales: [sale('2027-01-01', 1), sale('2027-02-28', 2), sale('2028-02-28', 4), sale('2028-02-29', 3)] };
  const annual = buildAnnualReport(snapshot, '2028-02-29');
  expect(annual.selected.total).toBe(7);
  expect(annual.comparison.current.to).toBe('2028-02-28');
  expect(annual.comparison.current.total).toBe(4);
  expect(annual.comparison.previous.to).toBe('2027-02-28');
  expect(annual.comparison.previous.total).toBe(3);
});

test('trimestral exige dos meses completos para una señal interanual sostenida', () => {
  const sale = (date, qty) => ({ date, qty, op: 'Venta Directa', code: 'A', store: 'Rodeo', parent: 'VESTIDOS' });
  const snapshot = { capturedAt: '2026-12-07T01:00:00Z', sales: [
    sale('2025-01-04', 1), sale('2025-10-04', 1), sale('2025-11-12', 2), sale('2025-12-06', 8),
    sale('2026-10-04', 3), sale('2026-11-12', 4), sale('2026-12-06', 1),
  ] };
  const report = buildQuarterlyReport(snapshot, '2026-12-06');
  expect(report.yearAgo.current.total).toBe(8);
  expect(report.yearAgo.previous.total).toBe(11);
  expect(report.months.map(row => [row.units, row.prior, row.complete])).toEqual([[3, 1, true], [4, 2, true], [1, 8, false]]);
  expect(report.sustained).toEqual([{ name: 'VESTIDOS', months: ['2026-10', '2026-11'], change: 4 }]);
  expect(report.references).toBeNull();
  expect(buildQuarterlyReport(snapshot, '2027-01-01', true).previous.current.from).toBe('2026-10-01');
});

test('mensual computa exposición por tienda y variante, con faltantes entre capturas', () => {
  const snapshot = { capturedAt: '2026-03-31T22:30:00Z', inventory: [], sales: [
    { date: '2026-02-01', op: 'Venta Directa', qty: 1, store: 'Rodeo', code: 'A', group: '100', parent: 'VESTIDOS' },
    { date: '2026-03-31', op: 'Venta Directa', qty: 1, store: 'Rodeo', code: 'A', group: '100', parent: 'VESTIDOS' },
  ] };
  const items = [{ code: 'A', store: 'History', available: 1 }, { code: 'A', store: 'Rodeo', available: 1 }];
  const history = [{ date: '2026-03-01', items }, { date: '2026-03-25', items }];
  const report = buildMonthlyReport(snapshot, history, '2026-03-31');
  expect(report.comparison.previous.to).toBe('2026-02-28');
  expect(report.comparison.percentage).toBeNull();
  expect(report.display.candidates).toEqual([{ ...items[0], daysObserved: 2 }]);
  expect(renderMonthlyReport(report, [])).toContain('2/31 días con captura');
});

test('diario conserva el cero registrado y excluye las fechas sin filas del promedio', () => {
  const snapshot = { capturedAt: '2026-12-07T01:00:00Z', inventory: [], sales: [
    { date: '2026-12-06', op: 'Abono', qty: 0, store: 'Rodeo' },
    { date: '2026-11-29', op: 'Abono', qty: 0, store: 'Rodeo' },
    { date: '2026-11-15', op: 'Venta Directa', qty: 6, store: 'Rodeo', code: '01', parent: 'VESTIDOS' },
  ] };
  const report = buildDailyReport(snapshot, '2026-12-06');
  expect(report.units).toBe(0);
  expect(report.baseline.average).toBe(3);
  expect(report.baseline.dates.map(row => row.units)).toEqual([0, null, 6, null]);
  expect(report.byStore.find(row => row.store === 'History').units).toBeNull();
  const text = renderDailyReport(report, []);
  expect(text).toContain('3 de promedio (2/4 fechas con registros)');
  expect(text).toContain('29/11/2026: 0 · 22/11/2026: sin registros');
  expect(renderDailyReport(buildDailyReport(snapshot, '2026-12-07'), [])).toContain('Hoy: sin registros de operación');
});
