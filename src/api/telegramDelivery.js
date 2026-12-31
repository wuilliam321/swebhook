const axios = require('axios').default;
const { logEvent, errorDetails } = require('../conversations');

const cooldowns = new Map();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function deliverTelegram(token, method, payload, retryEdit = false) {
  const key = `${token.split(':')[0]}:${payload.chat_id}`;
  for (let attempt = 1; ; attempt++) {
    while (cooldowns.get(key) > Date.now()) await sleep(cooldowns.get(key) - Date.now());
    cooldowns.delete(key);
    const started = Date.now();
    try {
      return await axios.post(`https://api.telegram.org/bot${token}/${method}`, payload, { timeout: 15000 });
    } catch (error) {
      const { status, code, retryAfter } = errorDetails(error);
      logEvent('telegram_request_failed', { method, attempt, durationMs: Date.now() - started, ...errorDetails(error) });
      if (status === 429 && Number.isFinite(retryAfter) && retryAfter > 0) {
        const until = Date.now() + retryAfter * 1000;
        cooldowns.set(key, Math.max(until, cooldowns.get(key) || 0));
        logEvent('telegram_rate_limited', { retryAfter });
        if (attempt < 3) continue;
      }
      if (method === 'editMessageText' && status === 400 && /message is not modified/i.test(error.response?.data?.description)) {
        return { data: { result: { message_id: payload.message_id } } };
      }
      const transient = status >= 500 || ['ETIMEDOUT', 'ECONNABORTED', 'ECONNRESET', 'EAI_AGAIN'].includes(code);
      if (!retryEdit || !transient || attempt >= 3) throw error;
      await sleep(250 * 2 ** (attempt - 1));
    }
  }
}

module.exports = { deliverTelegram };
