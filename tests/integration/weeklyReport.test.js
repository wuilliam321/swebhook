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
const { storeComparison } = require('../../src/reports/storeComparison');
const { buildDailyReport, renderDailyReport } = require('../../src/reports/daily');
const { buildWeeklyReport, renderWeeklyReport, renderWeeklySummary } = require('../../src/reports/weekly');
const { buildMonthlyReport, renderMonthlyReport, renderMonthlySummary } = require('../../src/reports/monthly');
const { buildQuarterlyReport } = require('../../src/reports/quarterly');
const { buildAnnualReport, renderAnnualReport } = require('../../src/reports/annual');
const { recordDisplayDay, readDisplayDays } = require('../../src/reports/displayHistory');

const range = (header, rows) => ({ values: [header, ...rows] });
const dateSerial = day => (Date.parse(day) - Date.UTC(1899, 11, 30)) / 86400000;
const sale = (day, item, qty, operation, doc = '', store = 'Rodeo') => ({ day, item, qty, operation, doc, store });

const sales = [
  sale('2026-10-08', 'X', 1, 'Venta Directa'),
  sale('2026-11-06', 'X', 2, 'Venta Directa'),
  sale('2026-11-29', 'X', 3, 'Venta Directa'),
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
  range(['Precio Sugerido BCV', 'Precio Sugerido $'], [[90, 60], ['sugerido: 60', 50], [30, 20], [70, 50]]),
  range(['CONFIG', 'VALUE'], [['P25', 65], ['P50', 152], ['P75', 282], ['P90', 381.8]]),
  range(['CODIGO', 'GRUPO', 'Estado', 'Fecha_Ingreso'], stock.map(([code,, group]) => [code, group, 'DISPONIBLE', dateSerial(code === 'B' ? '2025-01-07' : '2026-10-01')])),
  range(['Fecha_Venta', 'Costo_Total_Item'], stock.map(() => ['', 10])),
  range(['Tienda'], stock.map(() => ['Rodeo'])),
  range(['Categoria', 'Categoria_Padre'], stock.map(row => [row[1], 'VESTIDOS'])),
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

const reportButtons = () => axios.post.mock.calls.filter(([url]) => url.endsWith('/sendMessage')).at(-1)[1]
  .reply_markup.inline_keyboard.flat().map(button => button.text);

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

async function requestReport(option, previousCut = false) {
  await send('/report');
  const [period, mode] = option.split(' ');
  const labels = ['Diario', 'Últimos 7 días', '7 días anteriores', 'Mes actual', 'Mes pasado',
    'Trimestre actual', 'Trimestre pasado', 'Año actual', 'Año pasado', '🎯 Oportunidades de inventario', '🧠 Analista comercial'];
  if (mode) {
    await tap(mode === 'detalle' ? 'Ver detalle' : 'Actualizar captura');
    expect(reportPrompt().values).toContain('7 días anteriores');
  }
  if (previousCut) await tap('Usar cierre de ayer');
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
  let modelReply = '["exhibir-1"]';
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
    expect(reportPrompt().values).toContain('7 días anteriores');
    await tap('Últimos 7 días', oldMenu);
    expect(axios.get).not.toHaveBeenCalled();

    const opportunities = await requestReport('9');
    expect(opportunities).toContain('Oportunidades de inventario');
    expect(reportButtons()).toEqual(expect.arrayContaining(['Tendencias', 'Sacar hoy', 'Novedades', 'Rotar', 'Trasladar', 'Verificar']));
    expect(prompts).toHaveLength(0);
    expect(axios.get).toHaveBeenCalledTimes(1);
    const cache = JSON.parse(await fs.readFile(join(directory, 'snapshot.json'), 'utf8'));
    expect(cache.snapshot.inventory[0].received).toBe(1);
    expect(cache.snapshot.aging.thresholds).toEqual([65, 152, 282, 381.8]);
    expect(cache.snapshot.inventory.map(item => item.priceStatus)).toEqual(['defined', 'new', 'defined', 'defined']);
    expect(await requestReport('10')).toContain('Google Gemini');
    expect(reportButtons()).toContain('💰 Estrategia semanal');
    expect(prompts).toHaveLength(0);
    expect(axios.get).toHaveBeenCalledTimes(1);
    const first = await requestReport('1 detalle');
    expect(first).toContain('corte 2026-12-06');
    expect(first).toContain('7 días: 2 frente a 3');
    expect(first).toContain('30/11/2026–06/12/2026 vs 23/11/2026–29/11/2026');
    expect(first).toContain('Directas: 1 · Apartadas: 1 · Devoluciones aparte: 1');
    expect(first).toContain('Mes al día: 2 frente a 2');
    expect(first).toContain('Últimos 30 días: 5 frente a 3');
    expect(first).toContain('Sin categoría válida (1)');
    expect(first).toContain('History: sin registros');
    expect(first).toContain('Reponer en piso');
    expect(first).toContain('verificar reserva o promoción antes de exhibir');
    expect(first).not.toContain('Revisar display en History');
    expect(first).toContain('Deposito/Rodeo, rod-25');
    expect(first).not.toContain('Mesanina/Rodeo, rod-39');
    expect(first).not.toContain('Evaluar una prueba de publicidad');
    expect(axios.get).toHaveBeenCalledTimes(1);
    expect(accessToken).toHaveBeenCalledWith({ readOnly: true, timeout: 10000 });
    expect(axios.get.mock.calls[0][1].params.getAll('ranges')).toHaveLength(19);
    expect(await fs.readFile(join(directory, 'snapshot.json'), 'utf8')).not.toContain('doc-interno');
    expect(prompts).toHaveLength(0);
    const weeklySummary = await requestReport('1');
    expect(weeklySummary).toContain('2 prendas registradas');
    expect(weeklySummary).toContain('VESTIDOS · de 3 a 1');
    expect(weeklySummary).toContain('Mes al corte · 2');
    expect(weeklySummary).toContain('Últimos 30 días · 5');
    expect(weeklySummary).toContain('Reponer en piso');
    expect(weeklySummary).not.toContain('Revisar display en History');
    expect(weeklySummary).toContain('30/11/2026');
    const weeklyMessage = axios.post.mock.calls.filter(([url]) => url.endsWith('/sendMessage')).at(-1)[1];
    const button = weeklyMessage.reply_markup.inline_keyboard.flat().find(item => item.text === 'Sacar a piso');
    const callback = { id: String(++sequence), from: { id: 1 }, data: button.callback_data,
      message: { chat: { id: 10 }, message_id: sequence - 1, text: weeklySummary } };
    const edits = () => axios.post.mock.calls.filter(([url]) => url.endsWith('/editMessageText'));
    const before = edits().length;
    await dispatch({ update_id: ++sequence, callback_query: { ...callback, from: { id: 2 } } });
    await dispatch({ update_id: ++sequence, callback_query: { ...callback, message: { ...callback.message, message_id: -1 } } });
    expect(edits()).toHaveLength(before);
    await dispatch({ update_id: ++sequence, callback_query: callback });
    const floor = edits().at(-1)[1];
    expect(floor.text).toContain('Grupo G-A');
    const history = floor.reply_markup.inline_keyboard.flat().find(item => item.text === 'History');
    await dispatch({ update_id: ++sequence, callback_query: { ...callback, data: history.callback_data } });
    expect(edits().at(-1)[1].text).toContain('History · 2026-12-06');
    expect(axios.get).toHaveBeenCalledTimes(1);
    expect(weeklySummary.length).toBeLessThan(first.length);

    modelReply = '["inventado"]';
    const fallback = await requestReport('1 detalle');
    expect(fallback).toContain('Reponer en piso');
    expect(fallback).not.toContain('Evaluar una prueba de publicidad');
    expect(prompts).toHaveLength(0);
    expect(fallback).not.toContain('inventado');
    expect(axios.get).toHaveBeenCalledTimes(1);

    const earlier = await requestReport('2 detalle');
    expect(earlier).toContain('23/11/2026 – 29/11/2026');
    expect(reportButtons()).not.toContain('Sacar a piso');
    expect(earlier).toContain('16/11/2026 – 22/11/2026');
    expect(await requestReport('2 detalle', true)).toContain('22/11/2026 – 28/11/2026');
    expect(axios.get).toHaveBeenCalledTimes(1);

    modelReply = '["categoria"]';
    const daily = await requestReport('0 detalle');
    expect(daily).toContain('Reporte diario · corte 2026-12-06');
    expect(daily).toContain('Hoy: 2 prendas registradas');
    expect(daily).toContain('Directas: 1 · Apartadas: 1 · Devoluciones aparte: 1');
    expect(daily).toContain('Día de semana equivalente: 3 de promedio (1/4 fechas con registros)');
    expect(daily).toContain('Últimos 7 días: 2 frente a 3');
    expect(daily).toContain('Mes al día: 2 frente a 2');
    expect(daily).toContain('VESTIDOS lideró el movimiento registrado del corte');
    const dailySummary = await requestReport('0');
    expect(dailySummary).toContain('2 prendas registradas');
    expect(dailySummary).toContain('History · sin registros');
    expect(dailySummary).toContain('VESTIDOS · 1 · VESTIDO (1)');
    expect(dailySummary).not.toContain('Prendas: A VESTIDO');
    expect(dailySummary).toContain('Qué revisar');
    expect(dailySummary).toContain('grupo G-A');
    expect(reportButtons()).toEqual(expect.arrayContaining(['Ventas', 'Grupos', 'Sacar a piso', 'Faltantes', 'Detalle']));
    expect(axios.get).toHaveBeenCalledTimes(1);

    expect(await requestReport('0 actualizar')).toContain('2 prendas registradas');
    expect(axios.get).toHaveBeenCalledTimes(2);
    expect(await requestReport('1 detalle')).toContain('2 frente a 3');
    expect(axios.get).toHaveBeenCalledTimes(2);

    const observed = { code: 'S', size: 'M', group: 'G-S', type: 'BODY', available: 1, location: 'en-display',
      sourceStore: 'History', sold: 'NO', reserved: 'NO', removed: 'NO' };
    await recordDisplayDay(directory, { capturedAt: '2026-12-03T23:00:00Z', inventory: [observed] }, true);
    await recordDisplayDay(directory, { capturedAt: '2026-12-03T23:50:00Z', inventory: [{ ...observed, available: 2 }] }, true);
    expect((await readDisplayDays(directory, '2026-12-03', '2026-12-03'))[0].items[0].available).toBe(2);

    modelReply = '["revisar-caida"]';
    const currentMonth = await requestReport('3 detalle');
    expect(currentMonth).toContain('Reporte mensual · mes al día');
    expect(currentMonth).toContain('Mes al día: 2 frente a 2');
    expect(currentMonth).toContain('01/12/2026–06/12/2026 vs 01/11/2026–06/11/2026');
    expect(currentMonth).toContain('VESTIDOS: 1 vs 2 · 50% del movimiento · -50 pp');
    expect(currentMonth).toContain('Tallas: M (2)');
    expect(currentMonth).toContain('Display con stock · 2/6 días con captura');
    expect(currentMonth).not.toContain('History · S BODY M: 2 días observados');
    expect(currentMonth).toContain('Revisar stock por talla y exhibición de VESTIDOS');
    const monthlySummary = await requestReport('3');
    expect(monthlySummary).toContain('Rodeo · 2 (antes 2)');
    expect(monthlySummary).toContain('VESTIDOS · de 2 a 1');
    expect(monthlySummary).toContain('VESTIDO · de 2 a 1');
    expect(monthlySummary).not.toContain('Tallas:');
    expect(reportButtons()).toEqual(expect.arrayContaining(['Ventas', 'Grupos', 'Exhibición y pauta', 'Faltantes']));
    expect(reportButtons()).toContain('Categorías y tipos');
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
    expect(reportButtons()).toEqual(expect.arrayContaining(['Grupos', 'Tendencias', 'Proveedores']));
    const quarterlyMessage = axios.post.mock.calls.filter(([url]) => url.endsWith('/sendMessage')).at(-1)[1];
    const suppliers = quarterlyMessage.reply_markup.inline_keyboard.flat().find(item => item.text === 'Proveedores');
    const quarterlyId = sequence;
    await dispatch({ update_id: ++sequence, callback_query: { id: String(++sequence), from: { id: 1 },
      data: suppliers.callback_data, message: { chat: { id: 10 }, message_id: quarterlyId } } });
    expect(edits().at(-1)[1].text).toContain('Proveedor X · R-1');
    expect(edits().at(-1)[1].text).toContain('Grupos · G-X');
    expect(edits().at(-1)[1].text).not.toContain('Proveedor A');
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
    expect(reportButtons()).toEqual(expect.arrayContaining(['Grupos', 'Temporadas', 'Proveedores']));
    const annualMessage = axios.post.mock.calls.filter(([url]) => url.endsWith('/sendMessage')).at(-1)[1];
    const seasons = annualMessage.reply_markup.inline_keyboard.flat().find(item => item.text === 'Temporadas');
    const annualId = sequence;
    const callsBefore = prompts.length;
    await dispatch({ update_id: ++sequence, callback_query: { id: String(++sequence), from: { id: 1 },
      data: seasons.callback_data, message: { chat: { id: 10 }, message_id: annualId } } });
    expect(edits().at(-1)[1].text).toContain('Sin picos repetidos confirmados');
    expect(edits().at(-1)[1].text).toContain('Dic (parcial) · 2');
    expect(prompts).toHaveLength(callsBefore);
    const lastYear = await requestReport('8 detalle');
    expect(lastYear).toContain('Reporte anual · 2025 cerrado');
    expect(lastYear).toContain('Movimiento registrado: sin registros · 01/01/2025–31/12/2025');
    expect(axios.get).toHaveBeenCalledTimes(2);
    expect(await requestReport('7 actualizar')).toContain('Reporte anual · 2026 al día');
    expect(axios.get).toHaveBeenCalledTimes(3);

    jest.setSystemTime(new Date('2026-12-07T04:05:00Z'));
    const afterMidnight = await requestReport('0', true);
    expect(afterMidnight).toContain('Reporte diario · 2026-12-06');
    expect(afterMidnight).toContain('2 prendas registradas');
    expect(afterMidnight).toContain('Sin registros de History. Confirmar carga o cierre de tienda');
    expect(afterMidnight).toContain('Captura 7/12/26');
    expect(axios.get).toHaveBeenCalledTimes(4);
    expect(await requestReport('0 detalle')).toContain('Reporte diario · corte 2026-12-07');
    expect(axios.get).toHaveBeenCalledTimes(4);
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

test('trimestral conserva una baja sostenida aunque haya tres alzas mayores', () => {
  const sale = (date, parent, qty) => ({ date, qty, parent, op: 'Venta Directa', store: 'Rodeo' });
  const sales = [sale('2025-01-01', 'A', 1)];
  for (const month of ['10', '11']) {
    for (const [name, before, after] of [['A', 2, 20], ['B', 2, 19], ['C', 2, 18], ['D', 4, 2]]) {
      sales.push(sale(`2025-${month}-01`, name, before), sale(`2026-${month}-01`, name, after));
    }
  }
  const { sustained } = buildQuarterlyReport({ sales }, '2026-12-06');
  expect(sustained).toContainEqual({ name: 'D', change: -4, months: ['2026-10', '2026-11'] });
});

test('semanal separa stock bajo y reposición exacta de un cierre sin registros', () => {
  const item = { code: 'A', group: 'G', size: 'M', type: 'TOP', color: 'NEGRO', available: 1,
    sourceStore: 'Deposito/Rodeo', location: 'A1', sold: 'NO', reserved: 'NO', removed: 'NO' };
  const snapshot = { capturedAt: '2026-12-09T00:00:00Z',
    inventory: [item, { ...item, code: 'L', size: 'L' }, { ...item, code: 'Z', sourceStore: 'History', location: 'en-display' }],
    sales: [
      { date: '2026-10-01', op: 'Venta Directa', qty: 1, store: 'Rodeo', code: 'OLD', group: 'OLD', parent: 'VESTIDOS' },
      { date: '2026-12-08', op: 'Venta Directa', qty: 2, store: 'Rodeo', code: 'A', group: 'G', parent: 'VESTIDOS' },
    ] };
  const report = buildWeeklyReport(snapshot, '2026-12-08');
  expect(report.week.previous.total).toBeNull();
  expect(report.week.comparable).toBe(false);
  expect(report.actions.slow).toEqual([]);
  expect(report.actions.lowStock.map(row => row.code)).toEqual(['A']);
  const summary = renderWeeklySummary(report, report.actions.fallback);
  expect(summary).toContain('Reponer en piso en Rodeo: A talla M');
  expect(summary).toContain('saldo 1 en A1 · 2 movimientos del SKU en 30 días');
  expect(summary).not.toContain('talla L');
});

test('inventario semanal confirma grupos completos por tienda y separa ubicaciones sin verificar', () => {
  const item = (code, group, sourceStore, location, extra = {}) => ({
    code, group, sourceStore, location, size: 'M', available: 1, sold: 'NO', reserved: 'NO', removed: 'NO', ...extra,
  });
  const movement = (date, store, group, qty = 1, op = 'Venta Directa') => ({
    date, store, group, code: group, qty, op, parent: 'SUPERIORES',
  });
  const snapshot = { capturedAt: '2026-12-09T00:00:00Z',
    sales: [
      movement('2026-10-01', 'Rodeo', 'OLD'), movement('2026-11-02', 'Rodeo', 'G', 2),
      movement('2026-12-08', 'Rodeo', 'G', 5), movement('2026-12-08', 'Rodeo', 'EXHIBIDO'),
      movement('2026-12-08', 'Rodeo', 'DUDOSO'), movement('2026-12-08', 'History', 'H', 3, 'Apartado'),
      movement('2026-12-08', 'History', 'H', 9, 'Retiro Apartado'),
    ],
    inventory: [
      item('G1', 'G', 'Mesanina/Rodeo', 'gaveta'), item('G2', 'G', 'Mesanina/Rodeo', 'rod-70', { size: 'L' }),
      item('G3', 'G', 'Deposito/Rodeo', 'rod-1'),
      item('G4', 'G', 'History', 'en-display'),
      item('G5', 'G', 'Rodeo', 'en-display', { available: 0 }),
      item('E1', 'EXHIBIDO', 'Rodeo', 'EN-DISPLAY'), item('E2', 'EXHIBIDO', 'Deposito/Rodeo', 'rod-2'),
      item('D1', 'DUDOSO', 'Rodeo', ''), item('D2', 'DUDOSO', 'Deposito/Rodeo', 'rod-3'),
      item('D2', 'DUDOSO', 'Rodeo', 'en-display'), item('D3', 'DUDOSO', 'Rodeo', 'gaveta'),
      item('H1', 'H', 'Deposito/History', 'hist-1'),
    ],
    purchases: { references: [{ code: 'G3', supplier: 'Proveedor Uno', reference: 'REF-1' }], ambiguousCodes: ['G1'] },
  };
  const report = buildWeeklyReport(snapshot, '2026-12-08');
  const [rodeo, history] = report.storedGroups;
  expect(rodeo.candidates).toEqual([expect.objectContaining({
    group: 'G', units: 5, prior: 2, available: 3, supplierCodes: ['Proveedor Uno · REF-1'],
    locations: ['Deposito/Rodeo · rod-1', 'Mesanina/Rodeo · gaveta', 'Mesanina/Rodeo · rod-70'],
  })]);
  expect(rodeo.unverified).toEqual(['DUDOSO']);
  expect(history.candidates).toEqual([expect.objectContaining({ group: 'H', units: 3, prior: null })]);
  const summary = renderWeeklySummary(report, []);
  expect(summary).toContain('Inventario · Grupos para sacar a piso');
  expect(summary).toContain('History · Grupo H');
  expect(summary).toContain('3 en 30 días (1/30 días con registros · base parcial)');
  const detail = renderWeeklyReport(report, []);
  expect(detail).toContain('Proveedor: Proveedor Uno · REF-1.');
  expect(detail).toContain('Categoría padre en la tienda: 7 vs 2 en 30 días.');
  expect(detail).toContain('Por verificar: DUDOSO.');
});

test('mensual conserva totales sin declarar tendencia con tiendas distintas', () => {
  const movement = (date, qty, store) => ({ date, qty, store, parent: 'VESTIDOS', group: 'G', code: 'V', op: 'Venta Directa' });
  const snapshot = { inventory: [], capturedAt: '2026-12-09T13:00:00Z', sales: [
    movement('2026-10-01', 1, 'History'), movement('2026-11-02', 7, 'History'), movement('2026-12-02', 15, 'Rodeo'),
  ] };
  const report = buildMonthlyReport(snapshot, [], '2026-12-09');
  expect(report.comparison.comparable).toBe(false);
  expect(report.categoryChanges.gain).toBeUndefined();
  expect(renderMonthlySummary(report, [])).toContain('Prendas: 15 vs 7 · base parcial');
});

test('mensual conserva totales y suspende tendencias con días desiguales de la misma tienda', () => {
  const movement = (date, qty, store) => ({ date, qty, store, parent: 'VESTIDOS', group: 'G', code: 'V', op: 'Venta Directa' });
  const report = buildMonthlyReport({ inventory: [], capturedAt: '2026-12-09T13:00:00Z', sales: [
    movement('2026-10-01', 1, 'Rodeo'), movement('2026-11-02', 7, 'Rodeo'), movement('2026-11-02', 1, 'History'),
    movement('2026-12-02', 15, 'Rodeo'), movement('2026-12-03', 1, 'Rodeo'), movement('2026-12-03', 2, 'History'),
  ] }, [], '2026-12-09');
  expect(report.comparison.comparable).toBe(false);
  expect(report.comparison.percentage).toBeNull();
  expect(report.campaign).toBeNull();
  expect(renderMonthlySummary(report, [])).toContain('Prendas: 18 vs 8 · base parcial');
  expect(renderMonthlySummary(report, [])).not.toContain('Sube VESTIDOS');
});

test('anual no destaca picos entre meses registrados por tiendas distintas', () => {
  const sales = ['01', '02', '03', '04'].flatMap((month, index) => [
    { date: `2025-${month}-01`, qty: index + 1, op: 'Venta Directa', store: 'History' },
    { date: `2026-${month}-01`, qty: index + 2, op: 'Venta Directa', store: 'Rodeo' },
  ]);
  const report = buildAnnualReport({ sales }, '2026-04-30');
  expect(report.comparison.comparable).toBe(false);
  expect(report.peaks).toEqual([]);
});

test('semanal excluye retirados y avisa cuando faltan tipos para evaluar rotación', () => {
  const item = { store: 'Rodeo', sourceStore: 'Rodeo', code: 'A', type: 'TOP', available: 2, location: 'en-display',
    sold: 'NO', reserved: 'NO', removed: 'NO' };
  const sales = ['YA-RETIRADO', 'SIN-CATALOGO'].map(code => ({ code, date: '2026-12-08', qty: 5, store: 'Rodeo', op: 'Venta Directa' }));
  const inventory = [item, { ...item, code: 'YA-RETIRADO', removed: 'SI', available: 0 }];
  const report = buildWeeklyReport({ sales, inventory, capturedAt: '2026-12-08T22:00:00Z' }, '2026-12-08');
  expect(report.actions.lowStock).toEqual([]);
  expect(report.actions.slow).toEqual([]);
  expect(renderWeeklySummary(report, [])).toContain('Display: datos insuficientes para evaluar rotación en Rodeo.');
});

test('semanal separa días de la semana distintos y abonos de evidencia de rotación', () => {
  const item = { sourceStore: 'History', code: 'H', type: 'TOP', available: 2, location: 'en-display',
    sold: 'NO', reserved: 'NO', removed: 'NO' };
  const snapshot = { inventory: [item], capturedAt: '2026-12-06T22:00:00Z', sales: [
    { date: '2026-10-01', store: 'Rodeo', op: 'Abono', qty: 0 },
    { date: '2026-11-23', store: 'History', op: 'Abono', qty: 0 },
    { date: '2026-11-23', store: 'Rodeo', op: 'Venta Directa', qty: 4 },
    { date: '2026-12-06', store: 'History', op: 'Abono', qty: 0 },
    { date: '2026-12-06', store: 'Rodeo', op: 'Venta Directa', qty: 15 },
  ] };
  const report = buildWeeklyReport(snapshot, '2026-12-06');
  expect(report.week.current.coverage).toEqual(report.week.previous.coverage);
  expect(report.week.comparable).toBe(false);
  expect(report.week.percentage).toBeNull();
  expect(report.actions.slow).toEqual([]);
  expect(report.actions.displayGaps).toEqual(['History']);
  expect(renderWeeklySummary(report, [])).toContain('Prendas en 7 días: 15 vs 4 · base parcial');
});

test('mensual computa exposición por tienda y grupo, con faltantes entre capturas', () => {
  const snapshot = { capturedAt: '2026-03-31T22:30:00Z', inventory: [], sales: [
    { date: '2026-02-01', op: 'Venta Directa', qty: 1, store: 'Rodeo', code: 'A', group: '100', parent: 'VESTIDOS' },
    { date: '2026-03-31', op: 'Venta Directa', qty: 1, store: 'Rodeo', code: 'A', group: '100', parent: 'VESTIDOS' },
    { date: '2026-03-31', op: 'Abono', qty: 0, store: 'History', code: 'B' },
  ] };
  const items = ['History', 'Rodeo'].map(store => ({ code: 'B', group: '100', store, available: 1 }));
  const history = [{ date: '2026-03-01', items }, { date: '2026-03-25', items }];
  const report = buildMonthlyReport(snapshot, history, '2026-03-31');
  expect(report.comparison.previous.to).toBe('2026-02-28');
  expect(report.comparison.percentage).toBeNull();
  expect(report.display.candidates).toEqual([{ ...items[0], daysObserved: 2, currentlyOnDisplay: null }]);
  expect(renderMonthlyReport(report, [])).toContain('2/31 días con captura');
});

test('mensual muestra ganadores, categorías que caen a cero, ritmo reciente y stock comprobable', () => {
  const sale = (date, parent, qty, group) => ({ date, qty, parent, group, code: group, store: 'Rodeo', op: 'Venta Directa' });
  const item = { code: 'V1', group: 'V', size: 'M', available: 3, sourceStore: 'Deposito/Rodeo', location: 'A1',
    sold: 'NO', reserved: 'NO', removed: 'NO' };
  const snapshot = { capturedAt: '2026-12-09T04:05:00Z', inventory: [item, { ...item, code: 'V2', size: 'L' }, { ...item, code: 'V', available: 0, sold: 'SI' }], sales: [
    sale('2026-11-01', 'VESTIDOS', 5, 'V'), sale('2026-11-09', 'VESTIDOS', 11, 'V'),
    sale('2026-11-09', 'ROPA INTIMA', 4, 'I'), sale('2026-11-09', 'CALZADO', 23, 'C'),
    sale('2026-12-01', 'VESTIDOS', 7, 'V'), sale('2026-12-09', 'VESTIDOS', 20, 'V'), sale('2026-12-09', 'CALZADO', 27, 'C'),
  ] };
  const report = buildMonthlyReport(snapshot, [], '2026-12-09');
  expect(report.campaign).toEqual({ group: 'V', store: 'Rodeo', units: 27, available: 3, sizes: ['M'], floor: 0, depot: 3 });
  const text = renderMonthlySummary(report, []);
  expect(text).toContain('Prendas: 54 vs 43 (+11)');
  expect(text).toContain('01/12–09/12 vs 01/11–09/11');
  expect(text).toContain('Sube VESTIDOS: 27 vs 16 (+11) · +12,8 pp');
  expect(text).toContain('Baja ROPA INTIMA: 0 vs 4 (-4)');
  expect(text).toContain('Últimos 7 días de cada período: 47 vs 38 (+9)');
  expect((text.match(/VESTIDOS/g) || [])).toHaveLength(1);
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
  expect(renderDailyReport(buildDailyReport(snapshot, '2026-12-07'), [])).toContain('Día del corte: sin registros de operación');
});

test('mensual preserva una caída a cero por tienda aunque falte otra tienda', () => {
  const movement = (date, store, parent, qty) => ({ date, store, parent, qty, group: parent, op: 'Venta Directa' });
  const snapshot = { inventory: [], sales: [
    movement('2026-11-01', 'Rodeo', 'TOP', 3), movement('2026-11-01', 'History', 'TOP', 1),
    movement('2026-12-01', 'Rodeo', 'BLUSA', 4),
  ] };
  const { comparison } = buildMonthlyReport(snapshot, [], '2026-12-01');
  expect(comparison.comparable).toBe(false);
  expect(storeComparison(snapshot, 'Rodeo', comparison).changes).toContain('Baja TOP: 0 vs 3 (-3).');
  expect(storeComparison(snapshot, 'History', comparison).changes).toEqual([]);
});
