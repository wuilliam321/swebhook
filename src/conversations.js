const { AsyncLocalStorage } = require('async_hooks');
const { randomBytes } = require('crypto');

const conversationContext = new AsyncLocalStorage();
const sessions = new Map();
const updates = new Map();
const UPDATE_TTL = 60 * 60 * 1000;
const UPDATE_LIMIT = 10000;
const CANCEL_BUTTON = '❌ Cancelar';

function logEvent(event, extra = {}) {
  const context = conversationContext.getStore();
  console.log(JSON.stringify({ event, bot: context?.bot, chatId: context?.chatId,
    userId: context?.userId, operationId: context?.operationId, updateId: context?.updateId, ...extra }));
}

function errorDetails(error) {
  const cause = error.cause || error;
  return { code: cause.code, status: cause.response?.status,
    timeoutMs: cause.config?.timeout,
    retryAfter: Number(cause.response?.data?.parameters?.retry_after) || undefined };
}

async function recoverConversation(session, work) {
  const originalState = session.state;
  const snapshot = structuredClone({ state: session.state, prompt: session.prompt, operationId: session.operationId });
  try {
    return await work();
  } catch (error) {
    if (conversationContext.getStore()?.conversationChanged === false) {
      error.retryableUpdate = false;
      logEvent('notice_failed_without_state_restore', errorDetails(error));
      throw error;
    }
    const effect = conversationContext.getStore()?.effect;
    if (effect) {
      error.effect = effect;
      error.retryableUpdate = false;
      logEvent('update_effects_started', { effect, ...errorDetails(error) });
      throw error;
    }
    const failedState = session.state?.state;
    const sameOperation = session.operationId === snapshot.operationId;
    Object.assign(session, snapshot);
    if (originalState?.extractionPending || originalState?.state === 'PROCESSING_REIMBURSEMENT') {
      session.state = sameOperation ? originalState : undefined;
      if (!sameOperation) session.prompt = undefined;
    }
    error.retryableUpdate = true;
    logEvent('conversation_restored', { from: failedState, to: session.state?.state, ...errorDetails(error) });
    throw error;
  }
}

function markEffect(effect) {
  const context = conversationContext.getStore();
  if (context) context.effect = effect;
}

function sessionFor(bot, chatId, userId) {
  const key = JSON.stringify([bot, chatId, userId]);
  if (!sessions.has(key)) {
    const owner = { key, operations: [], tail: Promise.resolve() };
    owner.current = { key, owner, state: undefined };
    owner.operations.push(owner.current);
    sessions.set(key, owner);
  }
  return sessions.get(key).current;
}

function operationForCommand(session, command) {
  const owner = session.owner;
  const existing = owner.operations.find(operation => operation.command === command && operation.state);
  if (existing) return existing;
  const operation = { key: owner.key, owner, command };
  owner.operations = owner.operations.filter(item => item.state || item.attendances?.some(receipt => Date.now() - receipt.createdAt < UPDATE_TTL));
  owner.operations.push(operation);
  return operation;
}

function stateView(session, operationId) {
  return new Proxy({}, {
    get: () => session.operationId === operationId ? session.state : undefined,
    set: (_, key, value) => {
      if (session.operationId !== operationId) return true;
      logEvent('state_changed', { from: session.state?.state, to: value?.state });
      session.state = value;
      return true;
    },
    deleteProperty: () => {
      if (session.operationId === operationId) {
        logEvent('state_cleared', { from: session.state?.state });
        session.state = undefined;
        session.prompt = undefined;
      }
      return true;
    }
  });
}

function newOperation(session) {
  session.operationId = randomBytes(8).toString('hex');
  session.state = undefined;
  session.prompt = undefined;
}

function promptFor(keyboard) {
  const context = conversationContext.getStore();
  if (!context || context.session.operationId !== context.operationId || !context.session.state) return null;
  const prefix = context.session.command === '/marcar' ? 'mark-' : '';
  const prompt = { id: prefix + randomBytes(6).toString('hex'), values: keyboard?.flat(), keyboard };
  context.session.prompt = prompt;
  return prompt;
}

function rememberAttendance(prompt, details) {
  const context = conversationContext.getStore();
  if (!context || !prompt) return;
  const receipts = context.session.attendances ||= [];
  receipts.push({ ...details, operationId: context.operationId, promptId: prompt.id,
    messageId: prompt.messageId, status: 'processing', createdAt: Date.now() });
  if (receipts.length > 10) receipts.shift();
}

function attendanceFor(session, promptId, messageId) {
  return session.attendances?.find(receipt => receipt.promptId === promptId &&
    receipt.messageId === messageId && Date.now() - receipt.createdAt < UPDATE_TTL);
}

function updateAttendance(job, status) {
  if (!job.userId || !job.botToken) return;
  const session = sessionFor(job.botToken.split(':')[0], job.chatId, job.userId);
  const receipt = session.owner.operations.flatMap(operation => operation.attendances || [])
    .find(item => item.operationId === job.operationId);
  if (receipt) receipt.status = status;
}

function rememberUpdate(key, work) {
  const now = Date.now();
  for (const [id, entry] of updates) {
    if (entry.done && now - entry.time > UPDATE_TTL) updates.delete(id);
  }
  if (updates.has(key)) {
    const existing = updates.get(key);
    logEvent('update_replayed', { updateKey: key, outcome: existing.failed ? 'failed' : existing.done ? 'completed' : 'running' });
    return existing.promise;
  }
  while (updates.size >= UPDATE_LIMIT) {
    const completed = [...updates].find(([, entry]) => entry.done);
    if (completed) updates.delete(completed[0]);
    else return Promise.reject(new Error('Demasiadas actualizaciones pendientes'));
  }
  const entry = { time: now, done: false };
  entry.promise = Promise.resolve().then(work).catch(error => {
    entry.failed = true;
    if (error.retryableUpdate) {
      updates.delete(key);
      logEvent('update_retry_enabled', { updateKey: key, ...errorDetails(error) });
    }
    throw error;
  }).finally(() => { entry.done = true; entry.time = Date.now(); });
  updates.set(key, entry);
  return entry.promise;
}

async function serial(session, work) {
  const owner = session.owner || session;
  const pending = owner.tail.then(work);
  owner.tail = pending.catch(() => {});
  return pending;
}

module.exports = { conversationContext, sessions, updates, sessionFor, operationForCommand, stateView, newOperation,
  rememberAttendance, attendanceFor, updateAttendance, promptFor, logEvent, errorDetails, recoverConversation, markEffect, rememberUpdate, serial,
  CANCEL_BUTTON };
