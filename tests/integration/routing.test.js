process.env.PORT = '8000';
process.env.TELEGRAM_TOKEN = '123456:test';
process.env.TELEGRAM_TOKEN_SEPTIMODIABOUTIQUE_BOT = '123456:test';
process.env.GEMINI_API_KEY = 'test';
jest.mock('axios', () => ({ default: { post: jest.fn() } }));
jest.mock('../../src/api/reimbursement', () => ({ ...jest.requireActual('../../src/api/reimbursement'), getEmployees: jest.fn(), getOptions: jest.fn(), downloadPhoto: jest.fn(), uploadReceipt: jest.fn(), extractReceipt: jest.fn(), appendReimbursement: jest.fn() }));
jest.mock('../../src/api/firebase', () => ({ getReminders: jest.fn() }));
jest.mock('../../src/queue', () => ({ enqueueJob: jest.fn(), processCommandQueue: jest.fn(), isJobDuplicate: jest.fn(() => false), hasPendingPagoMovilJob: jest.fn(() => false) }));

const axios = require('axios').default;
const app = require('../../src/app');
const { sessions, updates, sessionFor } = require('../../src/conversations');
const reimbursement = require('../../src/api/reimbursement');
const { enqueueJob } = require('../../src/queue');
const { pendingNotices, sentReferences } = require('../../src/api/errorNotices');
const handler = app._router.stack.find(layer => layer.route?.path === '/telegram').route.stack[0].handle;
let sequence;
let sent;
const session = (user = 1) => sessionFor('123456', -100, user);
const flush = () => new Promise(resolve => setImmediate(resolve));
const modelCalls = () => axios.post.mock.calls.filter(([url]) => url.endsWith(':generateContent'));
async function send(text, user = 1, extra = {}) {
  const body = { update_id: ++sequence, message: { message_id: ++sequence, from: { id: user }, chat: { id: -100, type: 'supergroup' }, text, ...extra } };
  return dispatch(body);
}
async function dispatch(body) {
  const response = { status(code) { this.code = code; return this; }, send() { return this; } };
  await handler({ body, params: {} }, response);
  await flush();
  return response.code;
}
const click = (prompt, index = 0, user = 1) => dispatch({ update_id: ++sequence, callback_query: {
  id: String(++sequence), from: { id: user }, data: `flow:${prompt.id}:${index}`,
  message: { message_id: prompt.messageId, chat: { id: -100, type: 'supergroup' } }
} });
const photo = (user = 1, extra = {}) => send('', user, { photo: [{ file_id: `receipt-${user}` }], ...extra });

beforeEach(() => {
  sessions.clear(); updates.clear();
  for (const notice of pendingNotices.values()) clearTimeout(notice.timer);
  pendingNotices.clear(); sentReferences.clear();
  sequence = 0; sent = [];
  jest.clearAllMocks();
  axios.post.mockImplementation(async (url, payload) => {
    if (url.endsWith('/sendMessage')) {
      const message_id = ++sequence;
      sent.push({ ...payload, message_id });
      return { data: { result: { message_id } } };
    }
    return { data: { result: true } };
  });
  reimbursement.getEmployees.mockResolvedValue(['Ana', 'Maryory']);
  reimbursement.getOptions.mockResolvedValue({ reasons: ['Taxi'], accounts: ['BS Pago Movil'], employees: ['Ana', 'Maryory'] });
  reimbursement.downloadPhoto.mockResolvedValue(Buffer.from('image'));
  reimbursement.uploadReceipt.mockResolvedValue('https://private/receipt');
  reimbursement.extractReceipt.mockResolvedValue({ date: '01/01/2026', amount: 1, currency: 'USD', reason: 'Taxi' });
});

test.each([
  ['Llegué a la tienda', '/marcar'],
  ['Compré bolsas', '/gasto'],
])('sugiere un comando para «%s» sin iniciarlo', async (message, command) => {
  expect(await send(message)).toBe(200);
  expect(sent.at(-1).text).toContain(`prueba con ${command}.`);
  expect(session().state).toBeUndefined();
  expect(enqueueJob).not.toHaveBeenCalled();
  expect(modelCalls()).toHaveLength(0);
});

test.each(['9999', '8888-2', '55', '1'])('sugiere una consulta para el código %s', async code => {
  expect(await send(code)).toBe(200);
  expect(sent.at(-1).text).toContain('/consulta_codigo para consultarlo o /deposito para ver su ubicación.');
  expect(session().state).toBeUndefined();
  expect(enqueueJob).not.toHaveBeenCalled();
  expect(modelCalls()).toHaveLength(0);
});

test.each(['$100', 'Llegué a la tienda y compré bolsas', ''])('mantiene el aviso ante una intención incierta (%s)', async message => {
  await (message ? send(message) : photo());
  expect(sent.at(-1).text).toBe('⚠️ Todavía no has iniciado un comando. Envíame uno para que pueda ayudarte.');
  expect(modelCalls()).toHaveLength(0);
});

test('sugiere un comando permitido devuelto por Gemini', async () => {
  axios.post.mockResolvedValueOnce({ data: { candidates: [{ content: { parts: [{ text: '/report' }] } }] } });
  await send('¿Cómo van las ventas de esta semana?');
  expect(modelCalls()).toHaveLength(1);
  expect(sent.at(-1).text).toContain('prueba con /report.');
  expect(session().state).toBeUndefined();
});

test('rechaza comandos que Gemini devuelve fuera de la lista', async () => {
  axios.post.mockResolvedValueOnce({ data: { candidates: [{ content: { parts: [{ text: '/inventado' }] } }] } });
  await send('¿Me puedes ayudar?');
  expect(sent.at(-1).text).toBe('⚠️ Todavía no has iniciado un comando. Envíame uno para que pueda ayudarte.');
});

test('usa el aviso si Gemini no responde', async () => {
  axios.post.mockRejectedValueOnce(new Error('timeout'));
  await send('¿Me puedes ayudar?');
  expect(sent.at(-1).text).toBe('⚠️ Todavía no has iniciado un comando. Envíame uno para que pueda ayudarte.');
});

test('el flujo activo tiene prioridad sobre la sugerencia', async () => {
  await send('/consulta_codigo');
  await send('Compré bolsas');
  expect(sent.some(message => message.text.includes('prueba con'))).toBe(false);
  expect(modelCalls()).toHaveLength(0);
});

test('reembolso acepta comprobante sin responder explícitamente cuando es la única operación compatible', async () => {
  await send('/solicitar_reembolso');
  expect(await photo()).toBe(200);
  expect(reimbursement.downloadPhoto).toHaveBeenCalledWith('receipt-1', '123456:test');
  expect(sent.some(message => message.text.includes('Responde directamente'))).toBe(false);
});

test('consulta de otra persona no interrumpe el comprobante sin reply del reembolso', async () => {
  await send('/solicitar_reembolso', 1);
  await send('/pagomovil_gilza', 2);
  await photo(1);
  expect(reimbursement.downloadPhoto).toHaveBeenCalledWith('receipt-1', '123456:test');
  expect(enqueueJob).toHaveBeenCalledWith(expect.objectContaining({ jobType: 'pagomovil', account: 'gilza' }));
});

test('consulta inmediata del mismo usuario conserva su reembolso pendiente', async () => {
  await send('/solicitar_reembolso');
  const prompt = session().prompt;
  await send('/pagomovil_gilza');
  await photo(1, { reply_to_message: { message_id: prompt.messageId } });
  expect(reimbursement.downloadPhoto).toHaveBeenCalledWith('receipt-1', '123456:test');
});

test('foto sin reply elige reembolso y conserva consulta de código pendiente del mismo usuario', async () => {
  await send('/solicitar_reembolso');
  await send('/consulta_codigo');
  const codePrompt = session().prompt;
  await photo();
  expect(reimbursement.downloadPhoto).toHaveBeenCalledWith('receipt-1', '123456:test');
  await send('6400', 1, { reply_to_message: { message_id: codePrompt.messageId } });
  expect(enqueueJob).toHaveBeenCalledWith(expect.objectContaining({ jobType: 'product_lookup', code: '6400' }));
});

test('reply explícito permite retomar reembolso anterior sin consumir consulta de código', async () => {
  await send('/solicitar_reembolso');
  const receiptPrompt = session().prompt;
  await send('/consulta_codigo');
  const codePrompt = session().prompt;
  await photo(1, { reply_to_message: { message_id: receiptPrompt.messageId } });
  expect(reimbursement.downloadPhoto).toHaveBeenCalledWith('receipt-1', '123456:test');
  await send('8649', 1, { reply_to_message: { message_id: codePrompt.messageId } });
  expect(enqueueJob).toHaveBeenCalledWith(expect.objectContaining({ jobType: 'product_lookup', code: '8649' }));
});

test('reply a operación de otra persona no consume el reembolso propio', async () => {
  await send('/solicitar_reembolso', 1);
  const ownPrompt = session(1).prompt;
  await send('/solicitar_reembolso', 2);
  const otherPrompt = session(2).prompt;
  await photo(1, { reply_to_message: { message_id: otherPrompt.messageId } });
  expect(reimbursement.downloadPhoto).not.toHaveBeenCalled();
  await photo(1, { reply_to_message: { message_id: ownPrompt.messageId } });
  expect(reimbursement.downloadPhoto).toHaveBeenCalledWith('receipt-1', '123456:test');
});

test('cuatro personas alternan reembolso y consulta sin compartir respuestas', async () => {
  await Promise.all([1, 2].map(user => send('/solicitar_reembolso', user)));
  await Promise.all([3, 4].map(user => send('/consulta_codigo', user)));
  const prompts = [session(3).prompt, session(4).prompt];
  await Promise.all([photo(1), photo(2), ...[3, 4].map((user, index) => send(String(6400 + user), user, { reply_to_message: { message_id: prompts[index].messageId } }))]);
  expect(reimbursement.downloadPhoto).toHaveBeenCalledTimes(2);
  expect(reimbursement.downloadPhoto).toHaveBeenCalledWith('receipt-1', '123456:test');
  expect(reimbursement.downloadPhoto).toHaveBeenCalledWith('receipt-2', '123456:test');
  expect(enqueueJob).toHaveBeenCalledWith(expect.objectContaining({ jobType: 'product_lookup', code: '6403' }));
  expect(enqueueJob).toHaveBeenCalledWith(expect.objectContaining({ jobType: 'product_lookup', code: '6404' }));
});

test('foto compatible con gasto y reembolso pide aclaración sin consumir ninguno', async () => {
  await send('/solicitar_reembolso');
  const receiptPrompt = session().prompt;
  await send('/gasto');
  const expensePrompt = session().prompt;
  await photo();
  expect(reimbursement.downloadPhoto).not.toHaveBeenCalled();
  expect(enqueueJob).not.toHaveBeenCalled();
  expect(sent.some(message => message.text.includes('Foto recibida'))).toBe(false);
  await photo(1, { reply_to_message: { message_id: expensePrompt.messageId } });
  expect(sent.some(message => message.text.includes('Foto recibida'))).toBe(true);
  await photo(1, { reply_to_message: { message_id: receiptPrompt.messageId } });
  expect(reimbursement.downloadPhoto).toHaveBeenCalledWith('receipt-1', '123456:test');
});

test('foto con reply ajeno no se infiere hacia otra operación propia compatible', async () => {
  await send('/solicitar_reembolso', 1);
  const ownPrompt = session(1).prompt;
  await send('/consulta_codigo', 2);
  const otherPrompt = session(2).prompt;
  await photo(1, { reply_to_message: { message_id: otherPrompt.messageId } });
  expect(reimbursement.downloadPhoto).not.toHaveBeenCalled();
  await photo(1, { reply_to_message: { message_id: ownPrompt.messageId } });
  expect(reimbursement.downloadPhoto).toHaveBeenCalledTimes(1);
});

test('repetir comando retoma exactamente la pregunta y el estado pendientes', async () => {
  await send('/marcar');
  await click(session().prompt);
  const operation = session();
  const state = operation.state;
  const prompt = operation.prompt;
  await send('/solicitar_reembolso');
  await send('/marcar');
  expect(session()).toBe(operation);
  expect(session().state).toBe(state);
  expect(session().prompt.id).not.toBe(prompt.id);
  expect(session().prompt.text).toBe(prompt.text);
  expect(sent.at(-1).reply_markup.inline_keyboard).toBeDefined();
});

test('botón de un hilo propio anterior continúa sin alterar el nuevo hilo', async () => {
  await send('/marcar');
  const attendance = session();
  const attendancePrompt = attendance.prompt;
  await send('/solicitar_reembolso');
  const reimbursementOperation = session();
  const reimbursementPrompt = reimbursementOperation.prompt;
  await click(attendancePrompt);
  expect(attendance.state.state).toBe('WAITING_FOR_STORE');
  expect(reimbursementOperation.prompt).toBe(reimbursementPrompt);
  expect(reimbursementOperation.state.state).toBe('WAITING_REIMBURSEMENT_PHOTO');
  await photo(1, { reply_to_message: { message_id: reimbursementPrompt.messageId } });
  expect(reimbursement.downloadPhoto).toHaveBeenCalledTimes(1);
  expect(attendance.state.state).toBe('WAITING_FOR_STORE');
});

test('texto compatible con dos consultas solicita elección y preserva ambos hilos', async () => {
  await send('/consulta_codigo');
  const productPrompt = session().prompt;
  await send('/deposito');
  const depositPrompt = session().prompt;
  await send('6400');
  expect(enqueueJob).not.toHaveBeenCalled();
  expect(sent.at(-1).text).toContain('varias operaciones');
  await send('6400', 1, { reply_to_message: { message_id: productPrompt.messageId } });
  await send('8649', 1, { reply_to_message: { message_id: depositPrompt.messageId } });
  expect(enqueueJob).toHaveBeenCalledTimes(2);
  expect(enqueueJob).toHaveBeenCalledWith(expect.objectContaining({ jobType: 'product_lookup', code: '6400' }));
  expect(enqueueJob).toHaveBeenCalledWith(expect.objectContaining({ jobType: 'deposito_lookup', code: '8649' }));
});

test('cancelar con varios hilos pide elegir y respeta la pregunta indicada', async () => {
  await send('/confirmar_cupon');
  const coupon = session();
  const couponPrompt = coupon.prompt;
  await send('/solicitar_reembolso');
  const reimbursementOperation = session();
  const receiptPrompt = reimbursementOperation.prompt;
  await send('/confirmar_cupon', 2);
  const otherCoupon = session(2);
  const otherPrompt = otherCoupon.prompt;
  await send('/cancelar');
  expect(sent.at(-1).text).toContain('Responde con /cancelar');
  expect(coupon.prompt).toBe(couponPrompt);
  expect(reimbursementOperation.prompt).toBe(receiptPrompt);
  await send('/cancelar', 1, { reply_to_message: { message_id: otherPrompt.messageId } });
  expect(coupon.prompt).toBe(couponPrompt);
  expect(otherCoupon.prompt).toBe(otherPrompt);
  await send('/cancelar', 1, { reply_to_message: { message_id: couponPrompt.messageId } });
  expect(coupon.state).toBeUndefined();
  expect(reimbursementOperation.prompt).toBe(receiptPrompt);
  expect(reimbursementOperation.state.state).toBe('WAITING_REIMBURSEMENT_PHOTO');
  expect(otherCoupon.prompt).toBe(otherPrompt);
  expect(otherCoupon.state.state).toBe('COUPON_CODE');
  await photo(1, { reply_to_message: { message_id: receiptPrompt.messageId } });
  expect(reimbursement.downloadPhoto).toHaveBeenCalledTimes(1);
});

test('botón Cancelar solo cierra su hilo y desactiva sus opciones', async () => {
  await send('/marcar');
  await click(session().prompt);
  const attendance = session();
  const prompt = attendance.prompt;
  await send('/report');
  const report = session();
  const cancelIndex = prompt.values.indexOf('❌ Cancelar');
  expect(cancelIndex).toBeGreaterThanOrEqual(0);
  await click(prompt, cancelIndex, 2);
  expect(attendance.prompt).toBe(prompt);
  await click(prompt, cancelIndex);
  expect(attendance.state).toBeUndefined();
  expect(attendance.prompt).toBeUndefined();
  expect(report.prompt.values).toContain('❌ Cancelar');
  expect(axios.post).toHaveBeenCalledWith(expect.stringContaining('/editMessageReplyMarkup'), expect.objectContaining({
    message_id: prompt.messageId, reply_markup: { inline_keyboard: [] }
  }), expect.anything());
  await click(prompt, 0);
  expect(enqueueJob).not.toHaveBeenCalled();
});

test('cancelar durante la extracción evita el registro aunque llegue el resultado', async () => {
  let finishExtraction;
  reimbursement.extractReceipt.mockImplementationOnce(() => new Promise(resolve => { finishExtraction = resolve; }));
  await send('/solicitar_reembolso');
  await photo();
  await click(session().prompt);
  const receipt = session();
  const reading = sent.at(-1);
  expect(reading.text).toContain('/cancelar');
  await send('/gasto');
  const expense = session();
  const expensePrompt = expense.prompt;
  await send('/cancelar', 1, { reply_to_message: { message_id: reading.message_id } });
  expect(receipt.state).toBeUndefined();
  expect(expense.prompt).toBe(expensePrompt);
  finishExtraction({ date: '01/01/2026', amount: 1, currency: 'USD', reason: 'Taxi' });
  await flush();
  expect(reimbursement.appendReimbursement).not.toHaveBeenCalled();
});

test('cancelar durante la escritura informa que el reembolso se está registrando', async () => {
  let finishSave;
  reimbursement.appendReimbursement.mockImplementationOnce(() => new Promise(resolve => { finishSave = resolve; }));
  await send('/solicitar_reembolso');
  await photo();
  await click(session().prompt);
  await send('/cancelar');
  expect(sent.at(-1).text).toContain('ya se está registrando');
  finishSave();
  await flush();
  expect(session().state).toBeUndefined();
  expect(reimbursement.appendReimbursement).toHaveBeenCalledTimes(1);
});

test('aviso de error tardío no reemplaza pregunta de empleada tras reintentar foto', async () => {
  let finishNotice;
  const originalPost = axios.post.getMockImplementation();
  axios.post.mockImplementation((url, payload, options) => {
    if (url.endsWith('/sendMessage') && payload.text.includes('No pude procesar el comprobante')) {
      return new Promise(resolve => {
        finishNotice = () => resolve({ data: { result: { message_id: ++sequence } } });
      });
    }
    return originalPost(url, payload, options);
  });
  reimbursement.downloadPhoto.mockRejectedValueOnce(new Error('download failed'));
  await send('/solicitar_reembolso');
  await photo();
  expect(finishNotice).toBeDefined();
  expect(session().state.state).toBe('WAITING_REIMBURSEMENT_PHOTO');
  await photo();
  const operation = session();
  const employeeState = operation.state;
  const employeePrompt = operation.prompt;
  expect(employeeState.state).toBe('WAITING_REIMBURSEMENT_EMPLOYEE');
  expect(employeePrompt.values).toEqual(['Ana', 'Maryory', '❌ Cancelar']);
  const sentCount = sent.length;
  finishNotice();
  await flush();
  await flush();
  expect(operation.state).toBe(employeeState);
  expect(operation.prompt).toBe(employeePrompt);
  expect(sent).toHaveLength(sentCount);
  expect(axios.post).not.toHaveBeenCalledWith(expect.stringContaining('/editMessageReplyMarkup'), expect.objectContaining({
    message_id: employeePrompt.messageId, reply_markup: { inline_keyboard: [] }
  }), expect.anything());
  await click(employeePrompt);
  expect(reimbursement.appendReimbursement).toHaveBeenCalledTimes(1);
});
