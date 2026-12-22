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
  report.onSummary = jest.fn();
  await sendReportViews({ userId: 12, chatId: 15 }, report, '123:test');
  expect(report.onSummary).toHaveBeenCalledTimes(1);
  const buttons = sendReportPage.mock.calls[0][2].flat();
  const tap = (label, id = 12) => navigateReport({ from: { id }, message: { chat: { id: 15 }, message_id: 7 },
    data: buttons.find(button => button.text.includes(label)).callback_data }, '123:test', jest.fn());
  await tap('Sacar hoy');
  await tap('💰', 13);
  expect(prioritize).not.toHaveBeenCalled();
  await Promise.all([tap('💰'), tap('💰')]);
  expect(prioritize).toHaveBeenCalledTimes(1);
  expect(prioritize.mock.calls[0][0].choices.map(row => row.type)).toEqual(['Rodeo-grupo', 'Rodeo-grupo', 'Rodeo-traslado']);
  expect(buildOpportunities({ ...snapshot, inventory: [] }, cut).analyses).toHaveLength(0);
});

test('separa grupos totalmente guardados de tallas sin exhibir en la tienda', () => {
  const report = buildOpportunities({ ...snapshot, inventory: [...snapshot.inventory,
    item('B2', { group: 'B', size: 'S', sourceStore: 'Rodeo', location: 'en-display' })] }, cut);
  const section = name => report.views[report.labels.indexOf(name)][0].join('\n');
  expect(section('Sin exhibir')).toContain('Grupo C');
  expect(section('Sin exhibir')).not.toContain('Grupo B');
  expect(report.labels).not.toContain('Reponer tallas');
  expect(section('Sacar hoy')).not.toContain('Grupo B');
  expect(section('Trasladar')).not.toContain('Grupo B');
});

test('recupera el grupo guardado aunque cambie la talla y separa faltantes de compras', () => {
  const report = buildOpportunities({ ...snapshot, inventory: [
    item('A', { available: 0 }), item('A2', { group: 'A', size: 'S' }),
    item('A3', { group: 'A', size: 'M', priceStatus: 'new' }), item('Z'),
  ] }, cut);
  const show = label => report.views[report.labels.indexOf(label)][0].join('\n');
  expect(show('Sin exhibir')).toContain('Grupo Z');
  expect(show('Sacar hoy')).toContain('Probar una talla · Grupo A');
  expect(show('Sacar hoy')).not.toContain('A3');
  expect(show('Compras')).toContain('CHAQUETA L');
  expect(show('Tallas')).toContain('talla L · 2 en 7 días · 0 en piso');
});

test('traslado por tipo y talla exige reserva en origen y ausencia de saldo local', () => {
  const show = (available, extra = []) => {
    const report = buildOpportunities({ ...snapshot, inventory: [item('A', { available: 0 }),
      item('X', { available, color: 'BEIGE', sourceStore: 'Deposito/History' }), ...extra] }, cut);
    return report.views[report.labels.indexOf('Trasladar')][0].join('\n');
  };
  expect(show(2)).toContain('Prueba por tipo y talla');
  expect(show(1)).not.toContain('Prueba por tipo y talla');
  expect(show(2, [item('Y')])).not.toContain('Prueba por tipo y talla');
  expect(show(2, [item('Y', { group: 'X', sourceStore: 'History' })])).not.toContain('Prueba por tipo y talla');
});

test('si falla la entrega del análisis se restaura el resumen y se reutiliza el resultado', async () => {
  sendReportPage.mockClear();
  const report = buildOpportunities(snapshot, cut);
  report.onSummary = jest.fn();
  const select = jest.fn().mockResolvedValue('Análisis listo');
  report.analyses = [{ label: 'Prioridades', select }];
  await sendReportViews({ userId: 12, chatId: 15 }, report, '123:test');
  const data = sendReportPage.mock.calls[0][2][0][0].callback_data;
  const tap = () => navigateReport({ from: { id: 12 }, message: { chat: { id: 15 }, message_id: 7 }, data }, '123:test', jest.fn());
  sendReportPage.mockResolvedValueOnce({ messageId: 7 }).mockRejectedValueOnce(new Error('error temporal'));
  await tap();
  expect(sendReportPage.mock.calls.at(-1)[2][0][0].text).toBe('Ver · Prioridades');
  await tap();
  expect(select).toHaveBeenCalledTimes(1);
  expect(sendReportPage.mock.calls.at(-1)[1]).toBe('Análisis listo');
});

test('5453 S en piso cubre 5452 en Rodeo aunque se vendan dos L y quede 5459 en depósito', () => {
  const data = { capturedAt: snapshot.capturedAt,
    sales: sales.map(row => ({ ...row, group: '5452', code: '5459' })),
    inventory: [
      item('5453', { group: '5452', size: 'S', sourceStore: 'Rodeo', location: 'en-display' }),
      item('5459', { group: '5452', sourceStore: 'Deposito/Rodeo', location: 'rod-depo-02' }),
      item('5460', { group: '5452', sourceStore: 'Deposito/History', location: 'hist-01' }),
    ] };
  const report = buildOpportunities(data, cut);
  for (const label of ['Sin exhibir', 'Sacar hoy', 'Trasladar']) {
    expect(report.views[report.labels.indexOf(label)][0].join('')).not.toContain('5452');
  }
  expect(report.views[report.labels.indexOf('Sin exhibir')][1].join('')).toContain('5452');
  const weekly = require('../../src/reports/weekly').buildWeeklyReport(data, cut);
  expect(weekly.storedGroups[0].cards[0]).toMatchObject({ group: '5452', floor: 1, candidate: false });
  expect(weekly.storedGroups[0].candidates).toEqual([]);
  expect(weekly.actions.choices.some(row => row.type === 'exhibir')).toBe(false);
});
