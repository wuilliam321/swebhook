jest.mock('../../src/api/telegram', () => ({ sendReportPage: jest.fn().mockResolvedValue({ messageId: 7 }) }));
jest.mock('../../src/reports/prioritize', () => ({ prioritize: jest.fn(async ({ fallback }) => fallback) }));

const { buildOpportunities } = require('../../src/reports/opportunities');
const { prioritize } = require('../../src/reports/prioritize');
const { sendReportViews, navigateReport } = require('../../src/reports/reportViews');
const { sendReportPage } = require('../../src/api/telegram');

const item = (code, extra = {}) => ({ code, group: code, type: 'CHAQUETA', size: 'L', color: 'MARRÓN',
  available: 1, sourceStore: 'Mesanina/Rodeo', location: 'rod-68', sold: 'NO', reserved: 'NO', removed: 'NO',
  priceStatus: 'defined', ...extra });
const sales = ['2026-12-16', '2026-12-18'].map(date => ({
  code: 'A', group: 'A', date, store: 'Rodeo', op: 'Venta Directa', qty: 1, parent: 'ABRIGOS',
}));
const snapshot = { capturedAt: '2026-12-22T01:00:00Z', sales, inventory: [
  item('A', { available: 0 }), item('B'), item('C'), item('D', { priceStatus: 'new' }),
  item('E', { sourceStore: 'Rodeo' }), item('F', { reserved: 'SI' }),
  item('G', { sourceStore: 'Rodeo', location: 'en-display', size: 'M' }),
  item('H', { sourceStore: 'Deposito/History', group: 'A', location: 'hist-01' }),
] };
const cut = '2026-12-21';
const history = sales.map(({ date }) => ({ date, items: [{ store: 'Rodeo', group: 'G' }] }));

test('incluye grupos sin ventas propias, verifica ubicación y distingue precio, rotación y traslado', () => {
  const report = buildOpportunities(snapshot, cut, history);
  const section = name => report.views[report.labels.indexOf(name)][0].join('\n');
  expect(section('Sacar hoy')).toContain('Grupo B');
  expect(section('Sacar hoy')).toContain('Otros grupos del mismo tipo, talla y color · 2');
  expect(section('Sacar hoy')).not.toMatch(/Grupo [DEF]/);
  expect(section('Verificar')).toContain('Grupo E');
  expect(section('Novedades')).toContain('Grupo D');
  expect(section('Rotar')).toContain('Grupo G');
  expect(section('Trasladar')).toContain('hist-01');
  expect(prioritize).not.toHaveBeenCalled();
});

test('solo el botón marcado del dueño activa una priorización compartida', async () => {
  const report = buildOpportunities(snapshot, cut);
  await sendReportViews({ userId: 12, chatId: 15 }, report, '123:test');
  const buttons = sendReportPage.mock.calls[0][2].flat();
  const tap = (label, id = 12) => navigateReport({ from: { id }, message: { chat: { id: 15 }, message_id: 7 },
    data: buttons.find(button => button.text.includes(label)).callback_data }, '123:test', jest.fn());
  await tap('Sacar hoy');
  await tap('💰', 13);
  expect(prioritize).not.toHaveBeenCalled();
  await Promise.all([tap('💰'), tap('💰')]);
  expect(prioritize).toHaveBeenCalledTimes(1);
  expect(prioritize.mock.calls[0][0].choices).toHaveLength(2);
  expect(buildOpportunities({ ...snapshot, inventory: snapshot.inventory.slice(0, 2) }, cut).priority).toBeUndefined();
});
