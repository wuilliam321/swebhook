process.env.PORT = '8000';
process.env.TELEGRAM_TOKEN = '123456:test';
process.env.TELEGRAM_TOKEN_SEPTIMODIABOUTIQUE_BOT = '123456:test';
jest.mock('axios', () => ({ default: { post: jest.fn() } }));
jest.mock('../../src/api/reimbursement', () => ({ ...jest.requireActual('../../src/api/reimbursement'), getEmployees: jest.fn(), getOptions: jest.fn(), downloadPhoto: jest.fn(), uploadReceipt: jest.fn(), extractReceipt: jest.fn(), appendReimbursement: jest.fn() }));
jest.mock('../../src/api/firebase', () => ({ getReminders: jest.fn() }));
jest.mock('../../src/api/asistencia', () => ({ callAsistenciaAPI: jest.fn(), attendanceStatus: jest.fn() }));
jest.mock('../../src/api/spending', () => ({ callSpendingAPI: jest.fn() }));
jest.mock('../../src/api/inventory');
jest.mock('../../src/api/pagoMovil');
jest.mock('../../src/expense', () => ({ ...jest.requireActual('../../src/expense'), extractExpense: jest.fn() }));
jest.mock('../../src/api/sheetsExpenses', () => ({ recordExpense: jest.fn() }));

const axios = require('axios').default;
const app = require('../../src/app');
const { sessions, updates, sessionFor, conversationContext } = require('../../src/conversations');
const reimbursement = require('../../src/api/reimbursement');
const { getReminders } = require('../../src/api/firebase');
const { callAsistenciaAPI, attendanceStatus } = require('../../src/api/asistencia');
const { callSpendingAPI } = require('../../src/api/spending');
jest.mock('../../src/reports/weeklyDelivery', () => ({ generateWeeklyReport: jest.fn() }));
const { generateWeeklyReport } = require('../../src/reports/weeklyDelivery');
const { callDepositoLookupAPI, callProductLookupAPI } = require('../../src/api/inventory');
const { callCierreAPI, callPagoMovilAPI, callCasheaAbonosAPI } = require('../../src/api/pagoMovil');
const { pendingNotices, sentReferences } = require('../../src/api/errorNotices');
const { extractExpense } = require('../../src/expense');
const { recordExpense } = require('../../src/api/sheetsExpenses');
const { commandQueue, getCurrentJob, processCommandQueue } = require('../../src/queue');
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
const reply = (text, user = 1, extra = {}) => send(text, user, { reply_to_message: { message_id: session(user).prompt?.messageId }, ...extra });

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

test('tres personas completan asistencia simultáneamente sin compartir estado', async () => {
  await Promise.all([1, 2, 3].map(user => send('/marcar', user)));
  await Promise.all([1, 2, 3].map(user => click(0, user)));
  await Promise.all([1, 2, 3].map(user => click(user === 2 ? 1 : 0, user)));
  await Promise.all([1, 2, 3].map(user => click(3, user)));
  await Promise.all([1, 2, 3].map(user => click(1, user)));
  for (let i = 0; i < 8; i++) await flush();
  expect(callAsistenciaAPI).toHaveBeenCalledTimes(3);
  expect(callAsistenciaAPI).toHaveBeenCalledWith('Ana', 'History', '🌙 Salida', 'Cierra: No', expect.stringMatching(/^[0-9a-f]{16}$/));
  for (const user of [1, 2, 3]) expect(session(user).state).toBeUndefined();
  expect(sent.every(message => !message.reply_markup?.keyboard)).toBe(true);
});

test('botón ajeno, antiguo y dos confirmaciones paralelas no saltan pasos', async () => {
  await send('/marcar');
  const old = session().prompt;
  await click(0, 2, old);
  expect(session().state.state).toBe('WAITING_FOR_EMPLOYEE_NAME');
  expect(session(2).state).toBeUndefined();
  await Promise.all([click(0, 1, old), click(1, 1, old)]);
  expect(session().state.state).toBe('WAITING_FOR_STORE');
  await click(0, 1, old);
  expect(session().state.state).toBe('WAITING_FOR_STORE');
});

test('marcar pregunta directamente, edita botones intermedios y sustituye pregunta final por resultado', async () => {
  await send('/marcar');
  expect(sent).toHaveLength(1);
  expect(sent[0].text).toContain('Selecciona tu nombre');
  expect(sent[0].reply_markup.inline_keyboard).toBeDefined();
  for (const index of [0, 0, 0, 1]) {
    const prompt = session().prompt;
    await click(index);
    if (session().state?.state === 'WAITING_FOR_ASISTENCIA_ACTION') {
      expect(session().prompt.text).toContain('Ana · Rodeo');
    }
    if (session().state) {
      expect(session().prompt.messageId).toBe(prompt.messageId);
      expect(session().prompt.id).not.toBe(prompt.id);
    }
    expect(axios.post.mock.calls.some(([url]) => url.endsWith('/editMessageReplyMarkup'))).toBe(false);
  }
  await flush();
  expect(session().state).toBeUndefined();
  expect(sent.at(-1).reply_markup).toEqual({ inline_keyboard: [] });
});

test('multimedia sin reply continúa operación única; reply antiguo no consume texto', async () => {
  await send('/gasto');
  const old = session().prompt.messageId;
  await send('', 1, { photo: [{ file_id: 'photo' }] });
  expect(session().state.pendingFileId).toBe('photo');
  await send('100 taxi', 1, { reply_to_message: { message_id: old } });
  expect(callSpendingAPI).not.toHaveBeenCalled();
  await send('100 taxi');
  await flush();
  expect(callSpendingAPI).toHaveBeenCalledWith(expect.stringContaining('100 taxi'), undefined, { fileId: 'photo', mediaType: 'photo' });
});

test('un nuevo comando conserva botones y operación anterior del mismo usuario', async () => {
  await send('/marcar');
  const previous = session().prompt;
  const previousOperation = session().operationId;
  await send('/gasto');
  const expense = session();
  expect(expense.state.state).toBe('WAITING_FOR_AMOUNT');
  expect(expense.operationId).not.toBe(previousOperation);
  expect(axios.post).not.toHaveBeenCalledWith(expect.stringContaining('/editMessageReplyMarkup'), {
    chat_id: -100, message_id: previous.messageId, reply_markup: { inline_keyboard: [] }
  }, { timeout: 15000 });
  await click(0, 1, previous);
  expect(session().state.state).toBe('WAITING_FOR_STORE');
  expect(session().operationId).toBe(previousOperation);
  expect(expense.state.state).toBe('WAITING_FOR_AMOUNT');
});

test('repetir marcar retoma pregunta propia y conserva las otras personas', async () => {
  await Promise.all([send('/marcar', 1), send('/marcar', 2)]);
  await Promise.all([click(0, 1), click(1, 2)]);
  const otherState = session(2).state;
  const otherPrompt = session(2).prompt;
  const current = session(1).prompt;
  const state = session(1).state;
  await Promise.all([send('/marcar', 1), send('/marcar', 1)]);
  expect(session(1).state).toBe(state);
  expect(session(1).prompt.messageId).not.toBe(current.messageId);
  expect(session(1).prompt.text).toBe(current.text);
  expect(session(2).state).toBe(otherState);
  expect(session(2).prompt).toBe(otherPrompt);
  await click(0, 1, current);
  expect(session(1).state.state).toBe('WAITING_FOR_STORE');
  await click(0);
  expect(session(1).state.state).toBe('WAITING_FOR_ASISTENCIA_ACTION');
  expect(session(2).prompt).toBe(otherPrompt);
});

test('un callback vencido no bloquea una selección válida ni genera reintentos del webhook', async () => {
  await send('/marcar');
  const post = axios.post.getMockImplementation();
  axios.post.mockImplementation(async (url, payload) => {
    if (url.endsWith('/answerCallbackQuery')) {
      throw Object.assign(new Error('query is too old'), { response: { status: 400 } });
    }
    return post(url, payload);
  });
  expect(await click(0)).toBe(200);
  expect(session().state.state).toBe('WAITING_FOR_STORE');
});

test('marcar retoma la pregunta restaurada después de un fallo de envío', async () => {
  await send('/marcar');
  const old = session().prompt;
  const post = axios.post.getMockImplementation();
  axios.post.mockImplementation(async (url, payload) => {
    if (url.endsWith('/editMessageText')) {
      throw Object.assign(new Error('Too Many Requests'), { response: { status: 429 } });
    }
    return post(url, payload);
  });
  expect(await click(0)).toBe(500);
  axios.post.mockImplementation(post);
  expect(await send('/marcar')).toBe(200);
  expect(session().state.state).toBe('WAITING_FOR_EMPLOYEE_NAME');
  const current = session().prompt;
  await click(0, 1, old);
  expect(current.id).not.toBe(old.id);
  expect(session().state.state).toBe('WAITING_FOR_EMPLOYEE_NAME');
  await click(0, 1, current);
  expect(session().state.state).toBe('WAITING_FOR_STORE');
});

test.each([false, true])('reembolso termina tarde (error=%s) sin borrar nuevo /marcar', async fail => {
  let finish;
  reimbursement.getOptions.mockResolvedValue({ reasons: ['Taxi'], accounts: ['BS Pago Movil'], employees: ['Ana'] });
  reimbursement.downloadPhoto.mockResolvedValue(Buffer.from('image'));
  reimbursement.uploadReceipt.mockResolvedValue('https://private/receipt');
  reimbursement.extractReceipt.mockResolvedValue({ date: '01/01/2026', amount: 1, currency: 'USD', reason: 'Taxi' });
  reimbursement.appendReimbursement.mockImplementation(() => new Promise((resolve, reject) => { finish = () => fail ? reject(new Error('Sheets failed')) : resolve(); }));
  await send('/solicitar_reembolso');
  await reply('', 1, { photo: [{ file_id: 'receipt' }] });
  await flush();
  const employee = click(0);
  await flush();
  expect(finish).toBeDefined();
  // Saving must not hold the session transition lock.
  await send('/marcar');
  await click(1);
  const current = session().state;
  finish();
  await employee;
  await flush();
  expect(session().state).toBe(current);
  expect(session().state.state).toBe('WAITING_FOR_STORE');
  await click(1);
  expect(session().state.state).toBe('WAITING_FOR_ASISTENCIA_ACTION');
});

test('update duplicado en curso comparte ejecución', async () => {
  let finish;
  reimbursement.getEmployees.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const body = { update_id: 100, message: { message_id: 101, from: { id: 1 }, chat: { id: -100 }, text: '/marcar' } };
  const first = dispatch(body);
  const second = dispatch(body);
  await flush();
  finish(['Ana']);
  expect(await first).toBe(200); expect(await second).toBe(200);
  expect(reimbursement.getEmployees).toHaveBeenCalledTimes(1);
  expect(sent).toHaveLength(1);
});

test('timeout inicial permite reintentar el mismo update sin estado fantasma', async () => {
  const post = axios.post.getMockImplementation();
  axios.post.mockRejectedValueOnce(Object.assign(new Error('synthetic timeout'), {
    code: 'ECONNABORTED', config: { timeout: 15000 }
  }));
  const body = { update_id: 100, message: { message_id: 101, from: { id: 1 }, chat: { id: -100 }, text: '/marcar' } };
  expect(await dispatch(body)).toBe(500);
  expect(session().state).toBeUndefined();
  expect(session().prompt).toBeUndefined();
  expect(updates.has('123456:100')).toBe(false);
  axios.post.mockImplementation(post);
  expect(await dispatch(body)).toBe(200);
  expect(session().state.state).toBe('WAITING_FOR_EMPLOYEE_NAME');
  expect(session().prompt.messageId).toBeDefined();
  expect(await dispatch(body)).toBe(200);
  expect(sent.filter(message => message.reply_markup?.inline_keyboard)).toHaveLength(1);
});

test('fallo de pregunta intermedia restaura recordatorios y acepta el mismo callback', async () => {
  await send('/marcar');
  for (const index of [0, 0, 3, 0]) await click(index);
  const before = structuredClone(session().state);
  const prompt = structuredClone(session().prompt);
  const body = { update_id: 1000, callback_query: { id: 'retry', from: { id: 1 },
    message: { chat: { id: -100, type: 'supergroup' }, message_id: prompt.messageId }, data: `flow:${prompt.id}:0` } };
  const post = axios.post.getMockImplementation();
  axios.post.mockImplementation(async (url, payload) => {
    if (payload.text?.includes('Luces')) throw Object.assign(new Error('timeout'), { code: 'ECONNABORTED' });
    return post(url, payload);
  });
  expect(await dispatch(body)).toBe(500);
  expect(session().state).toEqual(before);
  expect(session().prompt).toEqual(prompt);
  expect(axios.post).toHaveBeenCalledWith(expect.stringContaining('/editMessageText'), {
    text: prompt.text, parse_mode: 'MarkdownV2',
    chat_id: -100, message_id: prompt.messageId, reply_markup: { inline_keyboard: prompt.keyboard.map(row =>
      row.map(text => ({ text, callback_data: `flow:${prompt.id}:${prompt.values.indexOf(text)}` }))) }
  }, { timeout: 15000 });
  axios.post.mockImplementation(post);
  expect(await dispatch(body)).toBe(200);
  expect(session().state.pendingReminders).toEqual(['Luces']);
  expect(session().state.reminderAnswers).toEqual(['Caja, Si, confirmo']);
  expect(await dispatch(body)).toBe(200);
  expect(session().state.reminderAnswers).toHaveLength(1);
});

test.each(['progress', 'confirmation'])('fallo de notificación %s no pierde ni duplica asistencia', async stage => {
  await send('/marcar');
  for (const index of [0, 0, 0]) await click(index);
  const prompt = session().prompt;
  const body = { update_id: 1000, callback_query: { id: 'finish', from: { id: 1 },
    message: { chat: { id: -100, type: 'supergroup' }, message_id: prompt.messageId }, data: `flow:${prompt.id}:1` } };
  const post = axios.post.getMockImplementation();
  axios.post.mockImplementation(async (url, payload) => {
    if ((url.endsWith('/sendMessage') || url.endsWith('/editMessageText')) && payload.text.startsWith(stage === 'progress' ? '⏳' : '✅')) {
      throw Object.assign(new Error('timeout'), { code: 'ECONNABORTED' });
    }
    return post(url, payload);
  });
  expect(await dispatch(body)).toBe(200);
  for (let i = 0; i < 4; i++) await flush();
  expect(session().state).toBeUndefined();
  expect(await dispatch(body)).toBe(200);
  await flush();
  expect(callAsistenciaAPI).toHaveBeenCalledTimes(1);
  expect(commandQueue).toHaveLength(0);
});

test('comandos report, deposito y cierre conservan trabajo API', async () => {
  await send('/report'); await reply('7 días anteriores'); await flush();
  expect(generateWeeklyReport).toHaveBeenCalledWith(expect.objectContaining({ interactive: true }));
  await send('/deposito'); await reply('DEP123'); await flush();
  expect(callDepositoLookupAPI).toHaveBeenCalledWith('DEP123');
  await send('/cierre_wuilliam'); await flush();
  expect(callCierreAPI).toHaveBeenCalledWith('wuilliam', true);
});

test('bots distintos requieren ruta explícita y nunca comparten sesión ni dedup', async () => {
  const { BOT_TOKENS } = require('../../src/config');
  BOT_TOKENS.other = '987654:other';
  try {
    const body = { update_id: 500, message: { message_id: 501, from: { id: 1 }, chat: { id: -100 }, text: '/marcar' } };
    expect(await dispatch(body)).toBe(500);
    // Failed ambiguous routes must not claim the actual bot update.
    updates.clear();
    expect(await dispatch(body, { bot: 'septimodiaboutique_bot' })).toBe(200);
    expect(await dispatch(body, { bot: 'other' })).toBe(200);
    expect(session().state).not.toBe(sessionFor('987654', -100, 1).state);
    expect(reimbursement.getEmployees).toHaveBeenCalledTimes(2);
  } finally { delete BOT_TOKENS.other; }
});

test('confirmaciones simultáneas solo responden un recordatorio; fallo API no afecta otra persona', async () => {
  await send('/marcar'); await click(0); await click(0); await click(3); await click(0);
  const firstReminder = session().prompt;
  expect(session().state.state).toBe('WAITING_FOR_REMINDER_CONFIRMATION');
  await Promise.all([click(0, 1, firstReminder), click(0, 1, firstReminder)]);
  expect(session().state.reminderAnswers).toHaveLength(1);
  expect(session().state.pendingReminders).toEqual(['Luces']);
  await send('/marcar', 2);
  const other = session(2).state;
  callAsistenciaAPI.mockResolvedValueOnce({ success: false, message: 'API unavailable' });
  await click(0); await flush();
  expect(session(2).state).toBe(other);
  expect(sent.some(message => message.text.includes('No pude confirmar el registro de asistencia'))).toBe(true);
});


function failNextSend() {
  const post = axios.post.getMockImplementation();
  let failed = false;
  axios.post.mockImplementation(async (url, payload) => {
    if (!failed && url.endsWith('/sendMessage')) {
      failed = true;
      throw Object.assign(new Error('synthetic timeout'), { code: 'ECONNABORTED', config: { timeout: 15000 } });
    }
    return post(url, payload);
  });
}

const requestBody = (text, extra = {}) => ({ update_id: 1000, message: {
  message_id: 1001, from: { id: 1 }, chat: { id: -100, type: 'supergroup' }, text, ...extra
} });

test.each(['/gasto', '/gasto_history', '/report', '/consulta_codigo', '/deposito', '/outfit', '/solicitar_reembolso'])(
  'recupera timeout inicial de %s y avisa sin reemplazar la pregunta', async command => {
    failNextSend();
    const body = requestBody(command);
    expect(await dispatch(body)).toBe(500);
    expect(session().state).toBeUndefined();
    expect(session().prompt).toBeUndefined();
    expect(updates.has('123456:1000')).toBe(false);
    expect(sent.at(-1).text).toContain('Telegram no respondió a tiempo');
    expect(sent.at(-1).text).toContain('Referencia: 1000');
    expect(sent.at(-1).reply_markup).toBeUndefined();
    expect(await dispatch(body)).toBe(200);
    expect(session().prompt.messageId).toBeDefined();
    const sentCount = sent.length;
    expect(await dispatch(body)).toBe(200);
    expect(sent).toHaveLength(sentCount);
  });

test.each([
  ['/pagomovil_wuilliam', () => callPagoMovilAPI],
  ['/cierre_wuilliam', () => callCierreAPI],
  ['/cashea_abonos', () => callCasheaAbonosAPI]
])('fallo del aviso de %s no bloquea ni duplica la cola', async (command, api) => {
  failNextSend();
  const body = requestBody(command);
  expect(await dispatch(body)).toBe(200);
  for (let i = 0; i < 4; i++) await flush();
  expect(api()).toHaveBeenCalledTimes(1);
  expect(commandQueue).toHaveLength(0);
  expect(getCurrentJob()).toBeNull();
  expect(sent.some(message => message.text.includes('No la repitas'))).toBe(true);
  expect(await dispatch(body)).toBe(200);
  expect(api()).toHaveBeenCalledTimes(1);
});

test('gasto encolado continúa una sola vez aunque falle el aviso', async () => {
  await send('/gasto');
  const body = requestBody('10 pesos en prueba ficticia', { reply_to_message: { message_id: session().prompt.messageId } });
  failNextSend();
  expect(await dispatch(body)).toBe(200);
  for (let i = 0; i < 4; i++) await flush();
  expect(callSpendingAPI).toHaveBeenCalledTimes(1);
  expect(commandQueue).toHaveLength(0);
  expect(await dispatch(body)).toBe(200);
  expect(callSpendingAPI).toHaveBeenCalledTimes(1);
});

test.each([
  ['/report', '7 días anteriores', () => generateWeeklyReport],
  ['/consulta_codigo', 'SYNTHETIC', () => callProductLookupAPI],
  ['/deposito', 'SYNTHETIC', () => callDepositoLookupAPI]
])('%s procesa una sola vez aunque falle el aviso de recepción', async (command, input, api) => {
  await send(command);
  const prompt = structuredClone(session().prompt);
  const body = requestBody(input, { reply_to_message: { message_id: prompt.messageId } });
  failNextSend();
  expect(await dispatch(body)).toBe(200);
  expect(session().state).toBeUndefined();
  expect(session().prompt).toBeUndefined();
  expect(await dispatch(body)).toBe(200);
  for (let i = 0; i < 4; i++) await flush();
  expect(api()).toHaveBeenCalledTimes(1);
  expect(await dispatch(body)).toBe(200);
  expect(api()).toHaveBeenCalledTimes(1);
});

test('reembolso no queda procesando si falla el aviso de foto y acepta el reintento', async () => {
  reimbursement.downloadPhoto.mockResolvedValue(Buffer.from('synthetic'));
  reimbursement.getOptions.mockResolvedValue({ reasons: ['Taxi'], accounts: ['BS Pago Movil'], employees: ['Ana'] });
  reimbursement.uploadReceipt.mockResolvedValue('https://synthetic/receipt');
  reimbursement.extractReceipt.mockResolvedValue({ date: '01/01/2026', amount: 10, currency: 'USD', reason: 'Taxi' });
  await send('/solicitar_reembolso');
  const prompt = structuredClone(session().prompt);
  const body = requestBody('', { photo: [{ file_id: 'synthetic' }], reply_to_message: { message_id: prompt.messageId } });
  failNextSend();
  expect(await dispatch(body)).toBe(500);
  expect(session().state.state).toBe('WAITING_REIMBURSEMENT_PHOTO');
  expect(session().prompt).toEqual(prompt);
  expect(reimbursement.downloadPhoto).not.toHaveBeenCalled();
  expect(await dispatch(body)).toBe(200);
  for (let i = 0; i < 6; i++) await flush();
  expect(reimbursement.downloadPhoto).toHaveBeenCalledTimes(1);
  expect(session().state.state).toBe('WAITING_REIMBURSEMENT_EMPLOYEE');
  expect(await dispatch(body)).toBe(200);
  expect(reimbursement.downloadPhoto).toHaveBeenCalledTimes(1);
});

test.each([true, false])('gasto estructurado distingue guardado confirmado e incierto (saved=%s)', async saved => {
  extractExpense.mockImplementation(async () => ({ amount: 10, currency: 'USD', reason: 'Suministros',
    account: '$ Efectivo', date: '2026-01-01', description: 'Prueba ficticia', store: 'Ambas' }));
  if (saved) recordExpense.mockResolvedValueOnce({ row: 1 });
  else recordExpense.mockRejectedValueOnce(Object.assign(new Error('synthetic write timeout'), { code: 'ETIMEDOUT' }));
  const body = requestBody('/gasto_history prueba ficticia');
  if (saved) failNextSend();
  expect(await dispatch(body)).toBe(200);
  expect(recordExpense).toHaveBeenCalledTimes(1);
  expect(session().state).toBeUndefined();
  expect(sent.at(-1).text).toContain(saved ? 'Tu gasto sí quedó registrado' : 'No pude confirmar si el gasto se guardó');
  expect(await dispatch(body)).toBe(200);
  expect(recordExpense).toHaveBeenCalledTimes(1);
});

test.each([true, false])('reembolso distingue confirmación perdida y guardado incierto (saved=%s)', async saved => {
  reimbursement.downloadPhoto.mockResolvedValue(Buffer.from('synthetic'));
  reimbursement.getOptions.mockResolvedValue({ reasons: ['Taxi'], accounts: ['BS Pago Movil'], employees: ['Ana'] });
  reimbursement.uploadReceipt.mockResolvedValue('https://synthetic/receipt');
  reimbursement.extractReceipt.mockResolvedValue({ date: '01/01/2026', amount: 10, currency: 'USD', reason: 'Taxi' });
  if (saved) reimbursement.appendReimbursement.mockResolvedValueOnce();
  else reimbursement.appendReimbursement.mockRejectedValueOnce(Object.assign(new Error('synthetic timeout'), { code: 'ETIMEDOUT' }));
  await send('/solicitar_reembolso');
  await reply('', 1, { photo: [{ file_id: 'synthetic' }] });
  for (let i = 0; i < 4; i++) await flush();
  const prompt = session().prompt;
  const body = { update_id: 1000, callback_query: { id: 'save', from: { id: 1 },
    message: { chat: { id: -100, type: 'supergroup' }, message_id: prompt.messageId }, data: `flow:${prompt.id}:0` } };
  const post = axios.post.getMockImplementation();
  axios.post.mockImplementation(async (url, payload) => {
    if (saved && url.endsWith('/sendMessage') && payload.text.startsWith('✅ Reembolso de')) {
      throw Object.assign(new Error('synthetic timeout'), { code: 'ECONNABORTED' });
    }
    return post(url, payload);
  });
  expect(await dispatch(body)).toBe(200);
  for (let i = 0; i < 4; i++) await flush();
  expect(reimbursement.appendReimbursement).toHaveBeenCalledTimes(1);
  expect(sent.at(-1).text).toContain(saved ? 'Tu solicitud de reembolso sí quedó registrada' : 'No pude confirmar el registro del reembolso');
  expect(await dispatch(body)).toBe(200);
  expect(reimbursement.appendReimbursement).toHaveBeenCalledTimes(1);
});

test('fallo de selección de empleada conserva la extracción concurrente y permite reintentar', async () => {
  let finishExtraction;
  reimbursement.downloadPhoto.mockResolvedValue(Buffer.from('synthetic'));
  reimbursement.getOptions.mockResolvedValue({ reasons: ['Taxi'], accounts: ['BS Pago Movil'], employees: ['Ana'] });
  reimbursement.uploadReceipt.mockResolvedValue('https://synthetic/receipt');
  reimbursement.extractReceipt.mockImplementationOnce(() => new Promise(resolve => { finishExtraction = resolve; }));
  reimbursement.appendReimbursement.mockResolvedValueOnce();
  await send('/solicitar_reembolso');
  await reply('', 1, { photo: [{ file_id: 'synthetic' }] });
  for (let i = 0; i < 4; i++) await flush();
  const original = session().state;
  const prompt = session().prompt;
  const body = { update_id: 1000, callback_query: { id: 'employee', from: { id: 1 },
    message: { chat: { id: -100, type: 'supergroup' }, message_id: prompt.messageId }, data: `flow:${prompt.id}:0` } };
  failNextSend();
  expect(await dispatch(body)).toBe(500);
  expect(session().state).toBe(original);
  expect(session().state.draft.employee).toBeUndefined();
  finishExtraction({ date: '01/01/2026', amount: 10, currency: 'USD', reason: 'Taxi' });
  for (let i = 0; i < 4; i++) await flush();
  expect(session().state.extractionPending).toBe(false);
  expect(session().state.draft.amount).toBe(10);
  expect(await dispatch(body)).toBe(200);
  for (let i = 0; i < 4; i++) await flush();
  expect(reimbursement.appendReimbursement).toHaveBeenCalledTimes(1);
});

test('7/7 reconoce pulsaciones y guarda sin esperar 429 de confirmación ni bloquear otras personas', async () => {
  getReminders.mockResolvedValue(Array.from({ length: 7 }, (_, i) => `Recordatorio ${i + 1}`));
  await send('/marcar');
  for (const index of [0, 0, 3, 0]) await click(index);
  const reminderMessage = session().prompt.messageId;
  for (let i = 0; i < 6; i++) {
    await click(0);
    expect(session().prompt.messageId).toBe(reminderMessage);
  }
  const finalPrompt = session().prompt;
  const callsBefore = axios.post.mock.calls.length;
  let finishSave;
  callAsistenciaAPI.mockImplementationOnce(() => new Promise(resolve => { finishSave = resolve; }));
  const post = axios.post.getMockImplementation();
  let limited = false;
  axios.post.mockImplementation(async (url, payload) => {
    if (!limited && url.endsWith('/editMessageText') && payload.text.startsWith('✅')) {
      limited = true;
      throw { response: { status: 429, data: { parameters: { retry_after: 28 } } } };
    }
    return post(url, payload);
  });
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  try {
    expect(await click(0, 1, finalPrompt)).toBe(200);
    expect(finishSave).toBeDefined();
    const recent = axios.post.mock.calls.slice(callsBefore);
    expect(recent[0][0]).toContain('/answerCallbackQuery');
    expect(recent[0][1].text).toBe('🔔 7/7 · Guardando salida…');
    expect(recent.some(([url]) => url.endsWith('/sendMessage'))).toBe(false);
    expect(recent.some(([url]) => url.endsWith('/editMessageReplyMarkup'))).toBe(false);
    await click(0, 1, finalPrompt);
    expect(axios.post.mock.calls.at(-1)[1].text).toContain('ya está procesándose');
    expect(callAsistenciaAPI).toHaveBeenCalledTimes(1);
    finishSave({ success: true, message: 'Registrada' });
    await flush();
    expect(limited).toBe(true);
    expect(getCurrentJob()).toBeNull();
    await click(0, 1, finalPrompt);
    expect(axios.post.mock.calls.at(-1)[1].text).toContain('Ya quedó registrada');
    await click(0, 2, finalPrompt);
    expect(axios.post.mock.calls.at(-1)[1].text).toContain('botón ya no está disponible');
    const other = send('/marcar', 2);
    await flush();
    expect(session(2).prompt.messageId).toBeUndefined();
    await jest.advanceTimersByTimeAsync(28000);
    await other;
    for (const index of [0, 1, 3, 1]) await click(index, 2);
    await flush();
    expect(callAsistenciaAPI).toHaveBeenCalledTimes(2);
    expect(sent.some(message => message.message_id === reminderMessage && message.text.includes('Confirmó los 7 recordatorios'))).toBe(true);
    expect(callAsistenciaAPI).toHaveBeenCalledTimes(2);
  } finally {
    jest.useRealTimers();
  }
});

test('resultado incierto conserva advertencia al repetir botón sin reenviar asistencia', async () => {
  await send('/marcar');
  for (const index of [0, 0, 3]) await click(index);
  const prompt = session().prompt;
  callAsistenciaAPI.mockResolvedValueOnce({ success: false, message: 'timeout' });
  await click(1, 1, prompt);
  await flush();
  await click(1, 1, prompt);
  expect(axios.post.mock.calls.at(-1)[1].text).toContain('Revisa la planilla');
  expect(callAsistenciaAPI).toHaveBeenCalledTimes(1);
});

test('respuesta lenta de answerCallbackQuery no demora guardado final', async () => {
  await send('/marcar');
  for (const index of [0, 0, 3]) await click(index);
  const prompt = session().prompt;
  const post = axios.post.getMockImplementation();
  let answer;
  axios.post.mockImplementation((url, payload) => {
    if (url.endsWith('/answerCallbackQuery')) return new Promise(resolve => { answer = resolve; });
    return post(url, payload);
  });
  expect(await click(1, 1, prompt)).toBe(200);
  expect(callAsistenciaAPI).toHaveBeenCalledTimes(1);
  answer({ data: { result: true } });
  await flush();
});

test('cinco pulsaciones reciben respuesta inmediata durante una edición lenta', async () => {
  await send('/marcar');
  const prompt = session().prompt;
  const post = axios.post.getMockImplementation();
  let finish;
  axios.post.mockImplementation(async (url, payload) => {
    if (url.endsWith('/editMessageText')) await new Promise(resolve => { finish = resolve; });
    return post(url, payload);
  });
  const first = click(0);
  await flush();
  await Promise.all(Array.from({ length: 4 }, () => click(1, 1, prompt)));
  expect(axios.post.mock.calls.filter(([url]) => url.endsWith('/answerCallbackQuery'))).toHaveLength(5);
  expect(axios.post.mock.calls.filter(([url]) => url.endsWith('/editMessageText'))).toHaveLength(1);
  finish();
  expect(await first).toBe(200);
  expect(session().state.nombre).toBe('Ana');
  expect(session().prompt.messageId).toBe(prompt.messageId);
});

test('marcado vencido reinicia con botones nuevos y rechaza el teclado anterior', async () => {
  await send('/marcar');
  await click(0);
  const old = session().prompt;
  old.sentAt -= 15 * 60 * 1000;
  await send('/marcar');
  expect(session().state.state).toBe('WAITING_FOR_EMPLOYEE_NAME');
  await click(0, 1, old);
  expect(session().state.state).toBe('WAITING_FOR_EMPLOYEE_NAME');
  expect(session().prompt.messageId).not.toBe(old.messageId);
});

test('pregunta eliminada se sustituye sin perder las respuestas', async () => {
  await send('/marcar');
  const old = session().prompt;
  const post = axios.post.getMockImplementation();
  axios.post.mockImplementation(async (url, payload) => {
    if (url.endsWith('/editMessageText')) throw { response: { status: 400 } };
    return post(url, payload);
  });
  await click(0);
  expect(session().prompt.messageId).not.toBe(old.messageId);
  expect(session().state.nombre).toBe('Ana');
  expect(session().state.state).toBe('WAITING_FOR_STORE');
});

test('resultado tardío de cola no hereda contexto ni sustituye preguntas pendientes', async () => {
  await send('/solicitar_reembolso');
  const receipt = session();
  const receiptPrompt = receipt.prompt;
  let finish;
  callPagoMovilAPI.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  commandQueue.push({ chatId: -100, botToken: '123456:test', userId: 2,
    operationId: 'other-user-query', jobType: 'pagomovil', account: 'gilza', originalMessageText: '/pagomovil_gilza' });
  const processing = conversationContext.run({ session: receipt, operationId: receipt.operationId, userId: 1 }, processCommandQueue);
  await send('/consulta_codigo');
  const lookup = session();
  const lookupPrompt = lookup.prompt;
  finish({ success: true, message: 'Consulta terminada' });
  await processing;
  expect(receipt.prompt).toBe(receiptPrompt);
  expect(lookup.prompt).toBe(lookupPrompt);
  expect(sent.at(-1).reply_markup).toBeUndefined();
  expect(sent.at(-1).reply_parameters).toBeUndefined();
});

test('fallo tardío de comprobante restaura su pregunta y conserva otro hilo', async () => {
  let fail;
  reimbursement.downloadPhoto.mockImplementationOnce(() => new Promise((resolve, reject) => { fail = reject; }));
  await send('/solicitar_reembolso');
  const receipt = session();
  await send('', 1, { photo: [{ file_id: 'failed' }] });
  await send('/consulta_codigo');
  const lookup = session();
  const lookupPrompt = lookup.prompt;
  fail(new Error('synthetic download failure'));
  await flush();
  expect(receipt.state.state).toBe('WAITING_REIMBURSEMENT_PHOTO');
  expect(receipt.prompt.text).toContain('Adjunta una foto del comprobante del pago que deseas reembolsar.');
  const retryPrompt = receipt.prompt;
  await send('/solicitar_reembolso');
  expect(session().prompt).toBe(retryPrompt);
  expect(lookup.prompt).toBe(lookupPrompt);
  reimbursement.getOptions.mockResolvedValue({ reasons: ['Taxi'], accounts: ['BS Pago Movil'], employees: ['Ana'] });
  reimbursement.downloadPhoto.mockResolvedValue(Buffer.from('image'));
  reimbursement.uploadReceipt.mockResolvedValue('https://private/receipt');
  reimbursement.extractReceipt.mockResolvedValue({});
  await send('', 1, { photo: [{ file_id: 'retry' }] });
  await flush();
  expect(reimbursement.downloadPhoto).toHaveBeenCalledWith('retry', '123456:test');
  expect(receipt.state.state).toBe('WAITING_REIMBURSEMENT_EMPLOYEE');
  expect(lookup.prompt).toBe(lookupPrompt);
});

test('timeout en respuesta de un hilo conserva la pregunta del otro hilo', async () => {
  await send('/solicitar_reembolso');
  const receipt = session();
  const receiptPrompt = receipt.prompt;
  await send('/consulta_codigo');
  const lookup = session();
  const lookupPrompt = lookup.prompt;
  failNextSend();
  expect(await send('', 1, { photo: [{ file_id: 'receipt' }] })).toBe(500);
  expect(receipt.state.state).toBe('WAITING_REIMBURSEMENT_PHOTO');
  expect(receipt.prompt).toEqual(receiptPrompt);
  expect(lookup.prompt).toBe(lookupPrompt);
  expect(reimbursement.downloadPhoto).not.toHaveBeenCalled();
});

test('dos fotos simultáneas procesan un solo comprobante en el hilo pendiente', async () => {
  reimbursement.getOptions.mockResolvedValue({ reasons: ['Taxi'], accounts: ['BS Pago Movil'], employees: ['Ana'] });
  reimbursement.downloadPhoto.mockResolvedValue(Buffer.from('image'));
  reimbursement.uploadReceipt.mockResolvedValue('https://private/receipt');
  reimbursement.extractReceipt.mockResolvedValue({});
  await send('/solicitar_reembolso');
  await Promise.all([1, 2].map(index => send('', 1, { photo: [{ file_id: `receipt-${index}` }] })));
  await flush();
  expect(reimbursement.downloadPhoto).toHaveBeenCalledTimes(1);
  expect(session().state.state).toBe('WAITING_REIMBURSEMENT_EMPLOYEE');
});

test('asistencia guardada conserva recibo tras abrir otro hilo sin repetir escritura', async () => {
  await send('/marcar');
  for (const index of [0, 1, 3]) await click(index);
  const finalPrompt = session().prompt;
  await click(1);
  await flush();
  expect(callAsistenciaAPI).toHaveBeenCalledTimes(1);
  await send('/solicitar_reembolso');
  const receipt = session();
  const receiptPrompt = receipt.prompt;
  await click(1, 1, finalPrompt);
  expect(axios.post.mock.calls.at(-1)[1].text).toContain('Ya quedó registrada');
  expect(callAsistenciaAPI).toHaveBeenCalledTimes(1);
  expect(receipt.prompt).toBe(receiptPrompt);
});

test('reembolso distingue espera y éxito sin solicitar reply sobre avisos', async () => {
  reimbursement.getOptions.mockResolvedValue({ reasons: ['Taxi'], accounts: ['BS Pago Movil'], employees: ['Ana'] });
  reimbursement.downloadPhoto.mockResolvedValue(Buffer.from('image'));
  reimbursement.uploadReceipt.mockResolvedValue('https://private/receipt');
  reimbursement.extractReceipt.mockResolvedValue({ date: '01/01/2026', amount: 1, currency: 'USD', reason: 'Taxi' });
  reimbursement.appendReimbursement.mockResolvedValue();
  await send('/solicitar_reembolso');
  await send('', 1, { photo: [{ file_id: 'receipt' }] });
  await flush();
  const progress = sent.find(message => message.text.startsWith('⏳ Comprobante recibido'));
  expect(progress).toBeDefined();
  expect(progress.reply_markup).toBeUndefined();
  expect(session().prompt.values).toEqual(['Ana', '❌ Cancelar']);
  await click(0);
  await flush();
  expect(session().state).toBeUndefined();
  expect(session().prompt).toBeUndefined();
  expect(sent.at(-1).text).toMatch(/^✅ Reembolso de/);
  expect(sent.at(-1).reply_markup).toBeUndefined();
  expect(sent.at(-1).reply_parameters).toBeUndefined();
});

test('la misma cuenta completa otro marcado aunque el primero y un reporte sigan en curso', async () => {
  let finishReport;
  generateWeeklyReport.mockImplementationOnce(() => new Promise(resolve => { finishReport = resolve; }));
  await send('/report', 2);
  await reply('7 días anteriores', 2);
  await flush();
  let finishSave;
  callAsistenciaAPI.mockImplementationOnce(() => new Promise(resolve => { finishSave = resolve; }));
  await send('/marcar');
  for (const index of [0, 0, 1]) await click(index);
  expect(callAsistenciaAPI).toHaveBeenCalledTimes(1);
  await send('/marcar');
  expect(session().state.state).toBe('WAITING_FOR_EMPLOYEE_NAME');
  const secondMessage = session().prompt.messageId;
  for (const index of [1, 1, 1]) await click(index);
  await flush();
  expect(callAsistenciaAPI).toHaveBeenCalledTimes(2);
  const [first, second] = callAsistenciaAPI.mock.calls;
  expect(second[4]).not.toBe(first[4]);
  expect(sent.at(-1).message_id).toBe(secondMessage);
  expect(sent.at(-1).text).toContain('Maryory · History');
  finishSave({ success: true, message: 'registrado' });
  await flush();
  expect(sent.at(-1).message_id).not.toBe(secondMessage);
  expect(sent.at(-1).text).toContain('Ana · Rodeo');
  finishReport('Reporte');
  await flush();
});

test('reintenta la misma edición tras un corte sin avanzar otra pregunta', async () => {
  await send('/marcar');
  const post = axios.post.getMockImplementation();
  let edits = 0;
  axios.post.mockImplementation(async (url, payload) => {
    if (url.endsWith('/editMessageText') && ++edits === 1) throw { code: 'ECONNRESET' };
    return post(url, payload);
  });
  await click(0);
  expect(edits).toBe(2);
  expect(session().state.state).toBe('WAITING_FOR_STORE');
  expect(sent.at(-1).message_id).toBe(sent[0].message_id);
});


test('cola persistente confirma recepción, avisa una sola demora y reconoce la escritura sin reenviar', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  try {
    callAsistenciaAPI.mockResolvedValueOnce({ success: true, pending: true });
    attendanceStatus.mockResolvedValueOnce('queued').mockResolvedValueOnce('delayed')
      .mockResolvedValueOnce('delayed').mockResolvedValueOnce('saved');
    await send('/marcar');
    await click(0);
    await click(0);
    const last = session().prompt;
    await click(1);
    await flush();
    expect(sent.at(-1).text).toContain('Marcado recibido');
    expect(sent.at(-1).message_id).toBe(last.messageId);
    await click(1, 1, last);
    expect(axios.post.mock.calls.at(-1)[1].text).toContain('Pendiente de sincronizar');
    await jest.advanceTimersByTimeAsync(14000);
    expect(sent.filter(item => item.text.includes('Avisa al encargado'))).toHaveLength(1);
    expect(sent.some(item => item.text.includes('Inicio de descanso registrado'))).toBe(false);
    await jest.advanceTimersByTimeAsync(21000);
    expect(sent.at(-1).text).toContain('Inicio de descanso registrado');
    expect(sent.at(-1).message_id).toBe(last.messageId);
    await click(1, 1, last);
    expect(axios.post.mock.calls.at(-1)[1].text).toContain('Ya quedó registrada');
    expect(callAsistenciaAPI).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test('sin copia de Firebase conserva el cierre y exige los recordatorios tras recuperar conexión', async () => {
  await send('/marcar');
  for (const index of [0, 0, 3]) await click(index);
  const closing = session().prompt;
  getReminders.mockRejectedValueOnce(Object.assign(new Error('offline'), { attendanceList: 'reminders' }));
  expect(await click(0)).toBe(200);
  expect(sent.at(-1).text).toContain('salida sigue pendiente');
  expect(session().prompt.id).toBe(closing.id);
  expect(callAsistenciaAPI).not.toHaveBeenCalled();
  await click(0, 1, closing);
  expect(session().state.pendingReminders).toEqual(['Caja', 'Luces']);
});


test('cada toque devuelve un aviso contextual antes de la edición', async () => {
  await send('/marcar');
  for (const [index, text] of [[0, 'Ana'], [1, 'History'], [3, 'Salida'], [0, 'recordatorios'], [0, '1/2'], [1, '2/2']]) {
    const start = axios.post.mock.calls.length;
    await click(index);
    const calls = axios.post.mock.calls.slice(start);
    expect(calls[0][0]).toMatch(/answerCallbackQuery$/);
    expect(calls[0][1].text).toContain(text);
    expect(calls.filter(([url]) => url.endsWith('/answerCallbackQuery'))).toHaveLength(1);
  }
});

test('detecta una escritura de 15,4 segundos en la siguiente consulta local sin repetir el POST', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  try {
    const start = Date.now();
    callAsistenciaAPI.mockResolvedValueOnce({ success: true, pending: true });
    attendanceStatus.mockImplementation(async () => Date.now() - start >= 15400 ? 'saved' : 'queued');
    await send('/marcar');
    for (const index of [0, 0, 1]) await click(index);
    await flush();
    await jest.advanceTimersByTimeAsync(15400);
    expect(sent.at(-1).text).toContain('Marcado recibido');
    await jest.advanceTimersByTimeAsync(600);
    expect(sent.at(-1).text).toContain('Inicio de descanso registrado');
    expect(callAsistenciaAPI).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});
