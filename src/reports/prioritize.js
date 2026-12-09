const axios = require('axios').default;
const { GEMINI_API_KEY, GEMINI_MODEL } = require('../config');
const { errorDetails, logEvent } = require('../conversations');

async function prioritize({ period, instruction, context, choices, fallback, limit }) {
  if (!GEMINI_API_KEY || !choices.length) return fallback;
  try {
    const evidence = choices.map(({ id, type, text }) => ({ id, type, text }));
    const { data } = await axios.post(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent`, {
      systemInstruction: { parts: [{ text: instruction }] },
      contents: [{ parts: [{ text: JSON.stringify({ ...context, choices: evidence }) }] }],
      generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 512, thinkingConfig: { thinkingBudget: 0 } },
    }, { headers: { 'x-goog-api-key': GEMINI_API_KEY }, timeout: 8000 });
    const parts = data.candidates?.[0]?.content?.parts || [];
    const ids = JSON.parse(parts.filter(part => !part.thought).map(part => part.text || '').join(''));
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > limit) return fallback;
    const selection = ids.map(id => choices.find(action => action.id === id));
    if (selection.some(action => !action) || new Set(selection.map(action => action.type)).size !== selection.length) return fallback;
    return selection;
  } catch (error) {
    logEvent(`${period}_report_model_fallback`, errorDetails(error));
    return fallback;
  }
}

module.exports = { prioritize };
