process.env.PORT = '8000';
process.env.TELEGRAM_TOKEN = '123456:test';
process.env.TELEGRAM_TOKEN_SEPTIMODIABOUTIQUE_BOT = '123456:test';
jest.mock('axios', () => ({ default: { post: jest.fn() } }));
jest.mock('../../src/api/firebase', () => ({ getReminders: jest.fn() }));
jest.mock('../../src/queue', () => ({ enqueueJob: jest.fn(), processCommandQueue: jest.fn(), isJobDuplicate: jest.fn(() => false) }));

const axios = require('axios').default;
const app = require('../../src/app');
const { sessionFor, sessions, updates } = require('../../src/conversations');
const { enqueueJob, processCommandQueue } = require('../../src/queue');
const handler = app._router.stack.find(layer => layer.route?.path === '/telegram').route.stack[0].handle;
let sequence;
let sent;
const session = (user = 1) => sessionFor('123456', -100, user);
const last = () => sent[sent.length - 1];
const expectOptions = (...labels) => expect(session().prompt.values).toEqual([...labels, '❌ Cancelar']);

async function dispatch(body) {
  const count = sent.length;
  const response = { status(code) { this.code = code; return this; }, send() { return this; } };
  await handler({ body: { update_id: ++sequence, ...body }, params: {} }, response);
  expect(response.code).toBe(200);
  expect(sent.length - count).toBe(1);
}

async function send(text, replyId = session().prompt?.messageId) {
  await dispatch({ message: { message_id: ++sequence, from: { id: 1 }, chat: { id: -100, type: 'supergroup' },
    text, reply_to_message: replyId ? { message_id: replyId } : undefined } });
}

async function click(label, user = 1, prompt = session().prompt) {
  const index = prompt.values.indexOf(label);
  expect(index).toBeGreaterThanOrEqual(0);
  await dispatch({ callback_query: { id: String(++sequence), from: { id: user },
    message: { message_id: prompt.messageId, chat: { id: -100, type: 'supergroup' } },
    data: `flow:${prompt.id}:${index}` } });
}

beforeEach(() => {
  sessions.clear(); updates.clear();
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
});

test('partes pendientes, un mensaje por paso, reply vigente y cola sin opcionales', async () => {
  await send('/outfit');
  expectOptions('Prenda completa', 'Parte superior', 'Parte inferior', 'Calzado');
  await click('Parte inferior');
  expect(last().reply_markup).toEqual({ force_reply: true, selective: true });
  const oldPrompt = session().prompt.messageId;
  await send('9167');
  expectOptions('Parte superior', 'Calzado');
  expect(last().text).toContain('9167');
  expect(last().reply_markup.inline_keyboard).toHaveLength(3);
  await click('Parte superior');
  await send('9013', oldPrompt);
  expect(last().text).toContain('Responde directamente');
  await send('9013');
  expectOptions('Calzado');
  await click('Calzado');
  await send('7054');
  expectOptions('Sí', 'No');
  await click('No');
  expectOptions('Sí', 'No');
  await click('No');
  expect(session().state).toBeUndefined();
  expect(session().prompt).toBeUndefined();
  expect(last().reply_markup).toBeUndefined();
  expect(enqueueJob).toHaveBeenCalledTimes(1);
  expect(enqueueJob).toHaveBeenCalledWith(expect.objectContaining({
    jobType: 'outfit', useFullBody: false,
    pieces: { lowerBody: '9167', upperBody: '9013', footwear: '7054' }
  }));
  expect(processCommandQueue).toHaveBeenCalledTimes(1);
});

test('calzado primero, prenda completa, opcionales y estilo', async () => {
  await send('/outfit');
  await click('Calzado');
  await send('7054');
  expectOptions('Prenda completa', 'Parte superior', 'Parte inferior');
  await click('Prenda completa');
  await send('1000');
  await click('Sí');
  expectOptions('Capa exterior', 'Accesorios', 'Accesorio de cabeza', 'Listo');
  await click('Accesorios');
  await send('2000');
  expectOptions('Capa exterior', 'Accesorio de cabeza', 'Listo');
  await click('Capa exterior');
  await send('skip');
  expectOptions('Accesorio de cabeza', 'Listo');
  await click('Listo');
  await click('Sí');
  await send('Casual; Sin bolso');
  expect(enqueueJob).toHaveBeenCalledWith(expect.objectContaining({
    useFullBody: true, pieces: { footwear: '7054', fullBody: '1000', accessories: '2000' },
    userPreferences: { styleInstructions: ['Casual', 'Sin bolso'] }
  }));
});

test('no permite omitir códigos obligatorios ni reutilizar partes guardadas', async () => {
  await send('/outfit');
  await click('Prenda completa');
  await send('skip');
  expect(session().state.outfit.pieces).toEqual({});
  expect(last().reply_markup.force_reply).toBe(true);
  await send('1000');
  expectOptions('Calzado');
  await send('Prenda completa');
  expectOptions('Calzado');
  expect(enqueueJob).not.toHaveBeenCalled();
});

test('cancela mientras espera el código y permite empezar de nuevo', async () => {
  await send('/outfit');
  await click('Parte inferior');
  expect(last().text).toContain('/cancelar');
  await send('/cancelar', null);
  expect(last().text).toContain('Operación cancelada');
  expect(session().state).toBeUndefined();
  expect(session().prompt).toBeUndefined();
  expect(enqueueJob).not.toHaveBeenCalled();
  await send('/outfit');
  expectOptions('Prenda completa', 'Parte superior', 'Parte inferior', 'Calzado');
});
