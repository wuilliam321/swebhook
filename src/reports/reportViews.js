const { randomBytes } = require('node:crypto');
const { dateTime } = require('./format');
const { sendReportPage } = require('../api/telegram');

const { logEvent, errorDetails } = require('../conversations');
const { sendErrorNotice } = require('../api/errorNotices');

const reports = new Map();

function paginate(blocks) {
  const pages = [];
  let page = '';
  for (const block of blocks.filter(Boolean)) {
    for (const part of block.match(/[\s\S]{1,3200}/gu) || []) {
      if (page && page.length + part.length > 3200) {
        pages.push(page);
        page = '';
      }
      page = page ? `${page}\n\n${part}` : part;
    }
  }
  if (page) pages.push(page);
  return pages.length ? pages : ['Sin casos confirmados con esta captura.'];
}

function reportViews({ cut, capturedAt, stores, summary, detail, sections }) {
  const labels = ['Resumen', 'Detalle', ...Object.keys(sections)];
  const views = [[paginate([summary])], [paginate(detail.split('\n\n'))],
    ...Object.values(sections).map(rows => rows.map(paginate))];
  return { labels, views, cut, stores, captured: dateTime.format(new Date(capturedAt)) };
}

function pageFor(entry, section, store, page) {
  const { labels } = entry;
  const pages = entry.views[section][store];
  const button = (text, view, shop = 0, index = 0) => ({ text, callback_data: `report:${entry.id}:${view}:${shop}:${index}` });
  const keyboard = [];
  if (section === 0 && entry.analyses?.length) {
    for (const [i, analysis] of entry.analyses.entries()) {
      keyboard.push([button((analysis.result ? 'Ver · ' : '💰 ') + analysis.label, 'priority', i)]);
    }
  }
  if (pages.length > 1) {
    const controls = [];
    if (page) controls.push(button('Anterior', section, store, page - 1));
    if (page + 1 < pages.length) controls.push(button('Siguiente', section, store, page + 1));
    keyboard.push(controls);
  }
  if (section >= 2) keyboard.push(entry.stores.map((name, i) => button(name, section, i)));
  const rows = [];
  for (let i = 2; i < labels.length; i += 2) rows.push(i + 1 < labels.length ? [i, i + 1] : [i]);
  for (const row of [...rows, [0, 1]]) {
    const options = row.filter(i => i !== section).map(i => button(labels[i], i, i >= 2 ? store : 0));
    if (options.length) keyboard.push(options);
  }
  const title = section >= 2 ? `${labels[section]} · ${entry.stores[store]} · ${entry.cut}\nCaptura ${entry.captured} (Caracas)\n\n` : '';
  const footer = pages.length > 1 ? `\n\nPágina ${page + 1}/${pages.length}` : '';
  return { text: title + pages[page] + footer, keyboard };
}

async function sendReportViews(job, result, token) {
  const id = randomBytes(9).toString('hex');
  const entry = { ...result, id, user: job.userId, chat: job.chatId, bot: token.split(':')[0], expires: Date.now() + 3600000 };
  const { text, keyboard } = pageFor(entry, job.detail ? 1 : 0, 0, 0);
  const sent = await sendReportPage(job.chatId, text, keyboard, token);
  entry.message = sent.messageId;
  entry.current = `${job.detail ? 1 : 0}:0:0`;
  reports.set(id, entry);
  if (!job.detail) await entry.onSummary?.();
  for (const [key, value] of reports) {
    if (reports.size > 16 || value.expires < Date.now()) reports.delete(key);
  }
}

async function navigateReport(callback, token, notify) {
  const [, id, view, shop, index] = callback.data.split(':');
  const entry = reports.get(id);
  const [section, store, page] = [view, shop, index].map(Number);
  const priority = view === 'priority' && entry?.analyses?.[store];
  if (!entry || entry.expires < Date.now() || entry.user !== callback.from.id ||
      entry.chat !== callback.message.chat.id || entry.message !== callback.message.message_id ||
      entry.bot !== token.split(':')[0] || (!priority && !entry.views[section]?.[store]?.[page])) {
    return notify('Vista vencida o de otro usuario. Abre /report.');
  }
  const key = `${view}:${store}:${page}`;
  if (entry.pending === key) return notify('⏳ Ya estoy preparando esta vista.');
  if (entry.pending?.startsWith('priority:')) return notify('⏳ Análisis en curso. No necesitas repetirlo.');
  if (!entry.pending && entry.current === key) return notify('✅ Ya estás en esta vista.');
  const feedback = priority ? (priority.result ? 'Abriendo análisis…' : `🧠 ${priority.label} en proceso…`) :
    `📊 ${entry.labels[section]}${section >= 2 ? ' · ' + entry.stores[store] : ''} · pág. ${page + 1}`;
  void notify(feedback);
  entry.pending = key;
  const previous = entry.edit;
  const edit = async () => {
    if (previous) await previous;
    if (entry.pending !== key || entry.current === key) return;
    if (priority) {
      const keyboard = [[{ text: 'Resumen', callback_data: `report:${id}:0:0:0` }]];
      if (!priority.result) {
        priority.result = Promise.resolve().then(priority.select).catch(error => {
          priority.failed = true;
          logEvent('report_analysis_failed', errorDetails(error));
          return 'No pude completar el análisis. Vuelve al resumen para reintentar.';
        });
        try {
          await sendReportPage(entry.chat, `🧠 ${priority.label} en proceso…\nNo necesitas repetir la solicitud.`, [], token, entry.message);
          entry.current = undefined;
        } catch (error) {
          logEvent('report_progress_failed', errorDetails(error));
        }
      }
      const text = await priority.result;
      if (priority.failed) {
        priority.result = undefined;
        priority.failed = false;
      }
      await sendReportPage(entry.chat, text, keyboard, token, entry.message);
    } else {
      const { text, keyboard } = pageFor(entry, section, store, page);
      await sendReportPage(entry.chat, text, keyboard, token, entry.message);
      if (section === 0) await entry.onSummary?.();
    }
    entry.current = key;
  };
  const task = edit().catch(async error => {
    logEvent('report_edit_failed', errorDetails(error));
    if (priority && entry.current === undefined) {
      const summary = pageFor(entry, 0, 0, 0);
      try {
        await sendReportPage(entry.chat, summary.text, summary.keyboard, token, entry.message);
        entry.current = '0:0:0';
        return;
      } catch (restoreError) {
        logEvent('report_restore_failed', errorDetails(restoreError));
      }
    }
    await sendErrorNotice(entry.chat, 'No pude actualizar la vista. Abre /report para volver a consultar.', token);
  }).finally(() => {
    if (entry.edit === task) entry.pending = undefined;
  });
  entry.edit = task;
  return task;
}

module.exports = { reportViews, sendReportViews, navigateReport };
