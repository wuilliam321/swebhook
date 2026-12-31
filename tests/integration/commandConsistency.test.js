process.env.PORT = '8000';
process.env.TELEGRAM_TOKEN = '123456:test';
process.env.TELEGRAM_TOKEN_SEPTIMODIABOUTIQUE_BOT = '123456:test';
jest.mock('axios', () => ({ default: { post: jest.fn() } }));
jest.mock('../../src/api/reimbursement', () => ({ ...jest.requireActual('../../src/api/reimbursement'), getEmployees: jest.fn(), getOptions: jest.fn(), downloadPhoto: jest.fn(), uploadReceipt: jest.fn(), extractReceipt: jest.fn(), appendReimbursement: jest.fn() }));
jest.mock('../../src/api/firebase', () => ({ getReminders: jest.fn() }));
jest.mock('../../src/api/asistencia', () => ({ callAsistenciaAPI: jest.fn() }));
jest.mock('../../src/api/spending', () => ({ callSpendingAPI: jest.fn() }));
jest.mock('../../src/api/inventory');
jest.mock('../../src/api/pagoMovil');
jest.mock('../../src/expense', () => ({ ...jest.requireActual('../../src/expense'), extractExpense: jest.fn() }));
jest.mock('../../src/api/sheetsExpenses', () => ({ recordExpense: jest.fn() }));

const axios = require('axios').default;
const app = require('../../src/app');
const { sessions, updates, sessionFor } = require('../../src/conversations');
const reimbursement = require('../../src/api/reimbursement');
const { getReminders } = require('../../src/api/firebase');
const { callAsistenciaAPI } = require('../../src/api/asistencia');
const { callSpendingAPI } = require('../../src/api/spending');
jest.mock('../../src/reports/weeklyDelivery', () => ({ generateWeeklyReport: jest.fn() }));
const { generateWeeklyReport } = require('../../src/reports/weeklyDelivery');
const { callDepositoLookupAPI, callProductLookupAPI } = require('../../src/api/inventory');
const { callCierreAPI, callPagoMovilAPI, callCasheaAbonosAPI } = require('../../src/api/pagoMovil');
const { pendingNotices, sentReferences } = require('../../src/api/errorNotices');
const { commandQueue, getCurrentJob } = require('../../src/queue');
const handler = app._router.stack.find(layer => layer.route?.path === '/telegram').route.stack[0].handle;
let sequence;
let sent;
const session = (user = 1, chat = -100) => sessionFor('123456', chat, user);
const flush = () => new Promise(resolve => setImmediate(resolve));
async function send(text, user = 1, extra = {}) {
  const body = { update_id: ++sequence, message: { message_id: ++sequence, from: { id: user }, chat: { id: -100, type: 'supergroup' }, text, ...extra } };
  return dispatch(body);
}
async function dispatch(body, params = {}) {
  const response = { status(code) { this.code = code; return this; }, send() { return this; } };
  await handler({ body, params }, response);
  return response.code;
}
async function click(index, user = 1, prompt = session(user).prompt) {
  return dispatch({ update_id: ++sequence, callback_query: { id: String(++sequence), from: { id: user },
    message: { chat: { id: -100, type: 'supergroup' }, message_id: prompt.messageId }, data: `flow:${prompt.id}:${index}` } });
}

beforeEach(async () => {
  await flush();
  expect(getCurrentJob()).toBeNull();
  sessions.clear(); updates.clear(); commandQueue.length = 0;
  for (const notice of pendingNotices.values()) clearTimeout(notice.timer);
  pendingNotices.clear();
  sentReferences.clear();
  sequence = 0; sent = [];
  jest.clearAllMocks();
  axios.post.mockImplementation(async (url, payload) => {
    if (url.endsWith('/editMessageText')) {
      sent.push({ ...payload });
      return { data: { result: { message_id: payload.message_id } } };
    }
    if (url.endsWith('/sendMessage')) {
      const message_id = ++sequence;
      sent.push({ ...payload, message_id });
      return { data: { result: { message_id } } };
    }
    return { data: { result: true } };
  });
  reimbursement.getEmployees.mockResolvedValue(['Ana', 'Maryory']);
  getReminders.mockResolvedValue(['Caja', 'Luces']);
  callAsistenciaAPI.mockResolvedValue({ success: true, message: 'Registrada' });
  callSpendingAPI.mockResolvedValue({ success: true, message: 'Registrado' });
  generateWeeklyReport.mockResolvedValue('Reporte');
  callDepositoLookupAPI.mockResolvedValue({ success: true, data: {} });
  callCierreAPI.mockResolvedValue({ success: true, message: 'Cierre' });
  callPagoMovilAPI.mockResolvedValue({ success: true, message: 'Consulta' });
  callCasheaAbonosAPI.mockResolvedValue({ success: true, message: '' });
  callProductLookupAPI.mockResolvedValue({ success: true, data: {} });
});


test.each([
  ['/report', '7 días anteriores', () => generateWeeklyReport],
  ['/consulta_codigo', '6400', () => callProductLookupAPI],
  ['/deposito', '6400', () => callDepositoLookupAPI]
])('%s encola sin abrir reply sobre aviso y conserva procesamiento si falla el aviso', async (command, input, api) => {
  await send(command);
  let failed = false;
  const post = axios.post.getMockImplementation();
  axios.post.mockImplementation(async (url, payload) => {
    if (!failed && url.endsWith('/sendMessage')) {
      failed = true;
      throw Object.assign(new Error('synthetic timeout'), { code: 'ECONNABORTED' });
    }
    return post(url, payload);
  });
  expect(await send(input)).toBe(200);
  for (let i = 0; i < 3; i++) await flush();
  expect(api()).toHaveBeenCalledTimes(1);
  expect(session().state).toBeUndefined();
  expect(session().prompt).toBeUndefined();
  expect(sent.at(-1).reply_markup).toBeUndefined();
});

test('aviso de consulta nunca abre otro reply', async () => {
  await send('/consulta_codigo');
  await send('6400');
  await flush();
  const progress = sent.find(message => message.text.startsWith('⏳ Consultando información del producto'));
  expect(progress.reply_markup).toBeUndefined();
});

test('botón de outfit se restaura tras fallar la pregunta siguiente', async () => {
  await send('/outfit');
  const prompt = structuredClone(session().prompt);
  const post = axios.post.getMockImplementation();
  let failed = false;
  axios.post.mockImplementation(async (url, payload) => {
    if (!failed && url.endsWith('/sendMessage')) {
      failed = true;
      throw Object.assign(new Error('synthetic timeout'), { code: 'ECONNABORTED' });
    }
    return post(url, payload);
  });
  expect(await click(0)).toBe(500);
  expect(session().prompt).toEqual(prompt);
  expect(axios.post).toHaveBeenCalledWith(expect.stringContaining('/editMessageText'), expect.objectContaining({
    message_id: prompt.messageId,
    reply_markup: { inline_keyboard: prompt.keyboard.map(row => row.map(text => ({ text, callback_data: `flow:${prompt.id}:${prompt.values.indexOf(text)}` }))) }
  }), { timeout: 15000 });
  expect(await click(0, 1, prompt)).toBe(200);
  expect(session().prompt.id).not.toBe(prompt.id);
});

test.each(['/desconocido', '/pagomovil_invalido', '/cierre_invalido'])(
  'comando inválido %s avisa sin modificar otros hilos', async command => {
    await send('/gasto');
    const original = session();
    const prompt = original.prompt;
    const count = sent.length;
    await send(command);
    expect(sent).toHaveLength(count + 1);
    expect(sent.at(-1).text).toMatch(/^⚠️/);
    expect(original.prompt).toBe(prompt);
    expect(original.state.state).toBe('WAITING_FOR_AMOUNT');
  }
);

test('texto de gasto con correo se conserva completo', async () => {
  await send('/gasto');
  await send('100 taxi para ana@example.com');
  await flush();
  expect(callSpendingAPI).toHaveBeenCalledWith('100 taxi para ana@example.com source:1', undefined, { fileId: null, mediaType: null });
});

test.each(['/consulta_codigo', '/deposito'])('%s acepta resultado JSON en texto sin doble codificar', async command => {
  callProductLookupAPI.mockResolvedValue({ success: true, data: JSON.stringify({ Codigo: '6400', Descripcion: 'Producto auditado' }) });
  callDepositoLookupAPI.mockResolvedValue({ success: true, data: JSON.stringify({ codigo: '6400', descripcion: 'Producto auditado' }) });
  await send(command);
  await send('6400');
  await flush();
  expect(sent.at(-1).text).toContain('6400');
  expect(sent.at(-1).text).toContain('Producto auditado');
});

test.each([
  ['/marcar', 'WAITING_FOR_EMPLOYEE_NAME'],
  ['/outfit', 'OUTFIT_COLLECTING'],
  ['/gasto', 'WAITING_FOR_AMOUNT'],
  ['/gasto_history', 'WAITING_FOR_STRUCTURED_EXPENSE'],
  ['/gastos_history', 'WAITING_FOR_STRUCTURED_EXPENSE'],
  ['/gasto_rodeo', 'WAITING_FOR_STRUCTURED_EXPENSE'],
  ['/gastos_rodeo', 'WAITING_FOR_STRUCTURED_EXPENSE'],
  ['/solicitar_reembolso', 'WAITING_REIMBURSEMENT_PHOTO'],
  ['/confirmar_cupon', 'COUPON_CODE'],
  ['/report', 'WAITING_FOR_REPORT_OPTION'],
  ['/consulta_codigo', 'WAITING_FOR_PRODUCT_CODE'],
  ['/deposito', 'WAITING_FOR_DEPOSITO_PRODUCT_CODE']
])('%s abre una pregunta propia y repetirlo conserva el avance', async (command, state) => {
  await send(command);
  const operation = session();
  const prompt = operation.prompt;
  expect(operation.state.state).toBe(state);
  expect(prompt.messageId).toBeDefined();
  await send(command);
  expect(session()).toBe(operation);
  if (command === '/marcar') expect(operation.prompt.text).toBe(prompt.text);
  else expect(operation.prompt).toBe(prompt);
  expect(operation.state.state).toBe(state);
});

test.each(['/pagomovil_wuilliam', '/pagomovil_gilza', '/cierre_wuilliam', '/cierre_gilza', '/cashea_abonos'])(
  '%s entrega resultado sin dejar formulario ni reply abierto', async command => {
    callCasheaAbonosAPI.mockResolvedValue({ success: true, message: '' });
    await send(command);
    for (let i = 0; i < 3; i++) await flush();
    expect(session().state).toBeUndefined();
    expect(session().prompt).toBeUndefined();
    expect(sent[0].text).toMatch(/^⏳/);
    expect(sent.at(-1).text).toMatch(/^✅/);
    expect(sent.every(message => !message.reply_markup?.force_reply)).toBe(true);
  }
);

async function outfitBeforeFinalAnswer() {
  await send('/outfit');
  await click(0);
  await send('6400');
  await click(0);
  await send('8649');
  await click(1);
}

test('outfit encola antes del aviso y no repite generación si falla Telegram', async () => {
  const { callOutfitGeneratorAPI } = require('../../src/api/inventory');
  callOutfitGeneratorAPI.mockResolvedValue({ success: true, image: Buffer.from('mock-image').toString('base64') });
  await outfitBeforeFinalAnswer();
  const post = axios.post.getMockImplementation();
  let failed = false;
  axios.post.mockImplementation(async (url, payload) => {
    if (!failed && url.endsWith('/sendMessage')) {
      failed = true;
      throw Object.assign(new Error('synthetic timeout'), { code: 'ECONNABORTED' });
    }
    return post(url, payload);
  });
  expect(await click(1)).toBe(200);
  for (let i = 0; i < 3; i++) await flush();
  expect(callOutfitGeneratorAPI).toHaveBeenCalledTimes(1);
  expect(session().state).toBeUndefined();
  expect(session().prompt).toBeUndefined();
});

test('outfit sin imagen no anuncia éxito', async () => {
  const { callOutfitGeneratorAPI } = require('../../src/api/inventory');
  callOutfitGeneratorAPI.mockResolvedValue({ success: true, image: null });
  await outfitBeforeFinalAnswer();
  await click(1);
  for (let i = 0; i < 3; i++) await flush();
  expect(sent.at(-1).text).toMatch(/^❌/);
  expect(sent.some(message => message.text.includes('Atuendo listo'))).toBe(false);
});

test('outfit con imagen generada pero envío fallido pide reintento sin anunciar éxito', async () => {
  const { callOutfitGeneratorAPI } = require('../../src/api/inventory');
  callOutfitGeneratorAPI.mockResolvedValue({ success: true, image: Buffer.from('mock-image').toString('base64') });
  const post = axios.post.getMockImplementation();
  axios.post.mockImplementation(async (url, payload) => {
    if (url.endsWith('/sendPhoto')) throw Object.assign(new Error('synthetic photo timeout'), { code: 'ECONNABORTED' });
    return post(url, payload);
  });
  await outfitBeforeFinalAnswer();
  await click(1);
  for (let i = 0; i < 3; i++) await flush();
  expect(sent.at(-1).text).toMatch(/^⚠️/);
  expect(sent.at(-1).text).toContain('no pude enviarte la imagen');
  expect(sent.some(message => message.text.includes('Atuendo listo'))).toBe(false);
});

test('fallo de aviso al retomar no resucita reembolso que terminó en segundo plano', async () => {
  let finishSave;
  reimbursement.getOptions.mockResolvedValue({ reasons: ['Taxi'], accounts: ['BS Pago Movil'], employees: ['Ana'] });
  reimbursement.downloadPhoto.mockResolvedValue(Buffer.from('image'));
  reimbursement.uploadReceipt.mockResolvedValue('https://private/receipt');
  reimbursement.extractReceipt.mockResolvedValue({ date: '01/01/2026', amount: 1, currency: 'USD', reason: 'Taxi' });
  reimbursement.appendReimbursement.mockImplementation(() => new Promise(resolve => { finishSave = resolve; }));
  await send('/solicitar_reembolso');
  await send('', 1, { photo: [{ file_id: 'receipt' }] });
  await flush();
  await click(0);
  await flush();
  expect(finishSave).toBeDefined();
  const operation = session();
  const post = axios.post.getMockImplementation();
  let failNotice;
  axios.post.mockImplementation(async (url, payload) => {
    if (url.endsWith('/sendMessage') && payload.text.startsWith('⏳ Tu operación sigue en proceso')) {
      return new Promise((resolve, reject) => { failNotice = reject; });
    }
    return post(url, payload);
  });
  const resuming = send('/solicitar_reembolso');
  await flush();
  expect(failNotice).toBeDefined();
  finishSave();
  await flush();
  expect(operation.state).toBeUndefined();
  failNotice(Object.assign(new Error('synthetic notice timeout'), { code: 'ECONNABORTED' }));
  expect(await resuming).toBe(200);
  expect(operation.state).toBeUndefined();
  expect(operation.prompt).toBeUndefined();
  expect(reimbursement.appendReimbursement).toHaveBeenCalledTimes(1);
});

test.each([
  ['/report', '7 días anteriores', () => generateWeeklyReport],
  ['/consulta_codigo', '6400', () => callProductLookupAPI],
  ['/deposito', '6400', () => callDepositoLookupAPI],
  ['/gasto', '100 taxi', () => callSpendingAPI]
])('%s duplicado cierra formulario sin otra llamada ni reply, incluso si falla aviso', async (command, input, api) => {
  let finish;
  api().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await send(command);
  await send(input);
  await flush();
  expect(finish).toBeDefined();
  try {
    await send(command);
    const post = axios.post.getMockImplementation();
    let failed = false;
    axios.post.mockImplementation(async (url, payload) => {
      if (!failed && url.endsWith('/sendMessage')) {
        failed = true;
        throw Object.assign(new Error('synthetic notice timeout'), { code: 'ECONNABORTED' });
      }
      return post(url, payload);
    });
    expect(await send(input)).toBe(200);
    expect(api()).toHaveBeenCalledTimes(1);
    expect(session().state).toBeUndefined();
    expect(session().prompt).toBeUndefined();
    expect(sent.at(-1).reply_markup).toBeUndefined();
  } finally {
    finish({ success: true, message: 'Terminó', data: {} });
    await flush();
  }
});

test.each(['/report', '/outfit'])('%s inicia una sola vez aunque Telegram tarde y haya tres toques', async command => {
  const { callOutfitGeneratorAPI } = require('../../src/api/inventory');
  callOutfitGeneratorAPI.mockResolvedValue({ success: false, message: 'Prueba' });
  if (command === '/report') await send(command);
  else await outfitBeforeFinalAnswer();
  const prompt = session().prompt;
  const index = prompt.values.indexOf(command === '/report' ? 'Últimos 7 días' : 'No');
  const generate = command === '/report' ? generateWeeklyReport : callOutfitGeneratorAPI;
  const post = axios.post.getMockImplementation();
  const releases = [];
  const answers = [];
  axios.post.mockImplementation((url, payload) => {
    if (url.endsWith('/answerCallbackQuery')) answers.push(payload.text);
    if (url.endsWith('/answerCallbackQuery') || url.endsWith('/editMessageReplyMarkup') ||
        (url.endsWith('/sendMessage') && payload.text.startsWith('⏳'))) {
      return new Promise(resolve => releases.push(() => resolve(post(url, payload))));
    }
    return post(url, payload);
  });
  const taps = Array.from({ length: 3 }, () => click(index, 1, prompt));
  await flush();
  expect(answers[0]).toContain(command === '/report' ? 'Últimos 7 días' : 'atuendo');
  expect(answers.filter(text => text.includes('Ya recibí'))).toHaveLength(2);
  expect(releases).toHaveLength(5);
  expect(generate).toHaveBeenCalledTimes(1);
  releases.forEach(release => release());
  await Promise.all(taps);
  await flush();
  expect(generate).toHaveBeenCalledTimes(1);
  expect(commandQueue).toHaveLength(0);
});

test('un análisis pendiente no bloquea otro teclado y repetirlo no duplica la edición', async () => {
  const { reportViews, sendReportViews } = require('../../src/reports/reportViews');
  const report = reportViews({ cut: '2026-12-22', capturedAt: new Date(), summary: 'Resumen', detail: 'Detalle', sections: {}, stores: [] });
  let finish;
  const select = jest.fn(() => new Promise(resolve => { finish = resolve; }));
  report.analyses = [{ label: 'Estrategia semanal', select }];
  await send('/report');
  const prompt = session().prompt;
  await sendReportViews({ chatId: -100, userId: 1 }, report, '123456:test');
  const message = sent.at(-1);
  const data = message.reply_markup.inline_keyboard[0][0].callback_data;
  const analyze = () => dispatch({ update_id: ++sequence, callback_query: {
    id: String(++sequence), from: { id: 1 }, data, message: { ...message, chat: { id: -100, type: 'supergroup' } },
  } });
  const pending = analyze();
  await flush();
  expect(sent.at(-1).text).toContain('Estrategia semanal en proceso');
  expect(sent.at(-1).reply_markup.inline_keyboard).toEqual([]);
  await analyze();
  await click(prompt.values.indexOf('Ver detalle'), 1, prompt);
  expect(session().state.mode).toBe('detalle');
  expect(select).toHaveBeenCalledTimes(1);
  finish('Resultado de prueba');
  await pending;
  await analyze();
  expect(sent.filter(row => row.text === 'Resultado de prueba')).toHaveLength(1);
  expect(select).toHaveBeenCalledTimes(1);
});
