const { BOT_TOKENS } = require('./config');
const { store, pendingConfirmations } = require('./attendanceStorage');
const { logEvent, errorDetails, updateAttendance } = require('./conversations');
const { attendanceStatus } = require('./api/asistencia');
const { sendAttendanceResult, sendTelegramMessage } = require('./api/telegram');

function persist(receipt) {
  if (receipt.operationId) store(`confirmation-${receipt.operationId}`, receipt);
}

async function checkStatus(receipt, token) {
  try {
    const status = await attendanceStatus(receipt.operationId);
    if (status === 'saved') {
      receipt.pending = false;
      updateAttendance({ ...receipt, botToken: token }, 'saved');
      logEvent('attendance_saved', { operationId: receipt.operationId });
      persist(receipt);
      return;
    }
    receipt.failures = 0;
    if (status === 'delayed') receipt.delayed = true;
  } catch (error) {
    receipt.failures = (receipt.failures || 0) + 1;
    if (receipt.failures >= 5) receipt.delayed = true;
    logEvent('attendance_status_failed', { operationId: receipt.operationId, ...errorDetails(error) });
  }
}

function statusDelay(receipt, attempt) {
  if (receipt.failures) return Math.min(60000, 2000 * 2 ** Math.min(receipt.failures, 5));
  if (receipt.delayed) return 15000;
  return attempt <= 30 ? 1000 : 5000;
}

async function deliver(receipt, token, attempt = 1) {
  const { chatId, operationId, messageId, summary } = receipt;
  const started = Date.now();
  try {
    if (receipt.pending && (receipt.notified || attempt > 1)) await checkStatus(receipt, token);
    if (receipt.pending) {
      const phase = receipt.delayed ? 'delayed' : 'accepted';
      if (receipt.notified !== phase) {
        const notice = receipt.delayed
          ? `⚠️ La sincronización sigue pendiente. No repitas el marcado. Avisa al encargado con la referencia ${operationId}.`
          : '✅ Marcado recibido. Guardado en cola. No necesitas repetirlo.';
        const result = await sendAttendanceResult(chatId, `${notice}\n${receipt.label}`, token, messageId);
        receipt.messageId = result?.messageId || messageId;
        receipt.notified = phase;
        persist(receipt);
      }
      setTimeout(() => deliver(receipt, token, attempt + 1), statusDelay(receipt, attempt)).unref();
      return;
    }
    if (messageId) await sendAttendanceResult(chatId, summary, token, messageId);
    else await sendTelegramMessage(chatId, summary, token);
    if (operationId) store(`confirmation-${operationId}`, undefined);
    logEvent('attendance_confirmed', { operationId, attempt, durationMs: Date.now() - started });
  } catch (error) {
    logEvent('attendance_confirmation_failed', { operationId, attempt, ...errorDetails(error) });
    const delay = Math.max(errorDetails(error).retryAfter || 0, Math.min(300, 5 * 2 ** (attempt - 1)));
    if (![401, 403].includes(errorDetails(error).status)) {
      setTimeout(() => deliver(receipt, token, attempt + 1), delay * 1000).unref();
    }
  }
}

function confirmAttendance(job, result, token) {
  const receipt = {
    bot: token.split(':')[0], chatId: job.chatId, operationId: job.operationId, userId: job.userId,
    pending: result.pending, label: `${job.nombre} · ${job.tienda} · ${job.accion}`,
    messageId: job.attendanceMessageId, summary: job.attendanceSummary || `✅ ${result.message}`
  };
  persist(receipt);
  void deliver(receipt, token);
}

function resumeConfirmations() {
  for (const receipt of pendingConfirmations()) {
    const token = Object.values(BOT_TOKENS).find(value => value?.split(':')[0] === receipt.bot);
    if (token) void deliver(receipt, token);
    else logEvent('attendance_confirmation_bot_missing', { operationId: receipt.operationId });
  }
}

module.exports = { confirmAttendance, resumeConfirmations };
