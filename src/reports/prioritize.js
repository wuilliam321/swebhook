const axios = require('axios').default;
const { GEMINI_API_KEY, GEMINI_REPORT_MODEL } = require('../config');
const { errorDetails, logEvent } = require('../conversations');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const { join } = require('node:path');
const { cacheDirectory } = require('./snapshot');
const { writeSnapshot } = require('./displayHistory');

const recentSelections = new Map();
const selectionLimit = 32;
let pendingWrite = Promise.resolve();

function resolveSelection(ids, choices, limit) {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > limit) return null;
  const selection = ids.map(value => {
    if (typeof value === 'string') return choices.find(action => action.id === value);
    const action = choices.find(item => item.id === value?.id);
    if (!action || typeof value.reason !== 'string' || !value.reason.trim() || value.reason.length > 180 ||
      /[0-9\n<>@]|https?:/i.test(value.reason)) return null;
    return { ...action, reason: value.reason.trim() };
  });
  return selection.every(Boolean) && new Set(selection.map(action => action.type)).size === selection.length ? selection : null;
}

async function requestSelection({ period, instruction, payload, choices, fallback, limit }) {
  try {
    const { data } = await axios.post(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_REPORT_MODEL)}:generateContent`, {
      systemInstruction: { parts: [{ text: instruction }] },
      contents: [{ parts: [{ text: payload }] }],
      generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 2400, thinkingConfig: { thinkingLevel: 'LOW' } },
    }, { headers: { 'x-goog-api-key': GEMINI_API_KEY }, timeout: 35000 });
    const parts = data.candidates?.[0]?.content?.parts || [];
    const ids = JSON.parse(parts.filter(part => !part.thought).map(part => part.text || '').join(''));
    return resolveSelection(ids, choices, limit) ?? fallback;
  } catch (error) {
    logEvent(`${period}_report_model_fallback`, errorDetails(error));
    return fallback;
  }
}

async function readSelections(file) {
  try {
    const saved = JSON.parse(await fs.readFile(file, 'utf8'));
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    return {};
  }
}

async function loadOrSelect(directory, hash, request) {
  const file = join(directory, 'priorities.json');
  try {
    const cached = resolveSelection((await readSelections(file))[hash], request.choices, request.limit);
    if (cached) return cached;
  } catch (error) {
    logEvent('report_priority_cache_read_failed', errorDetails(error));
  }
  const selection = GEMINI_API_KEY ? await requestSelection(request) : request.fallback;
  if (!selection.length || (request.period.startsWith('analyst-') && selection === request.fallback)) return selection;
  const write = pendingWrite.then(async () => {
    const records = await readSelections(file);
    records[hash] = selection.map(({ id, reason }) => reason ? { id, reason } : id);
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    await writeSnapshot(file, Object.fromEntries(Object.entries(records).slice(-selectionLimit)));
  });
  pendingWrite = write.catch(error => logEvent('report_priority_cache_write_failed', errorDetails(error)));
  await pendingWrite;
  return selection;
}

async function prioritize({ period, instruction, context, choices, fallback, limit, capturedAt }) {
  if (!choices.length) return fallback;
  const evidence = choices.map(({ id, type, text }) => ({ id, type, text }));
  const payload = JSON.stringify({ ...context, choices: evidence });
  const hash = createHash('sha256').update(JSON.stringify([GEMINI_REPORT_MODEL, period, capturedAt, instruction, payload, limit])).digest('hex');
  const directory = cacheDirectory();
  const key = join(directory, hash);
  if (!recentSelections.has(key)) {
    recentSelections.set(key, loadOrSelect(directory, hash, { period, instruction, payload, choices, fallback, limit }));
    if (recentSelections.size > selectionLimit) recentSelections.delete(recentSelections.keys().next().value);
  }
  return recentSelections.get(key);
}

module.exports = { prioritize };
