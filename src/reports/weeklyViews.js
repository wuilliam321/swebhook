const { randomBytes } = require('node:crypto');
const { dateTime } = require('./format');
const { moveLabel } = require('./storedGroups');
const { sendReportPage } = require('../api/telegram');

const reports = new Map();
const labels = ['Resumen', 'Detalle', 'Ventas', 'Grupos', 'Sacar a piso', 'Faltantes', 'Exhibición y pauta'];

function groupCard(card) {
  const lines = [`${card.store} · Grupo ${card.group} · ${card.type} · ${card.parent}`,
    `30 días · ${card.direct} directas y ${card.units - card.direct} apartadas${card.prior === null ? ' · base parcial' : ` · antes ${card.prior}`}`];
  if (card.units) lines.push(`${card.demand.join(', ')} · última ${card.latest}`);
  if (card.uncertain) lines.push('Verificar ubicación o saldo antes de actuar.');
  else lines.push(`Piso ${card.floor} · guardado ${card.available}`);
  if (card.move) {
    const suggested = new Map();
    for (const row of card.variants) {
      if (!row.display && row.match && !suggested.has(row.size) && (!card.floor || row === card.move)) suggested.set(row.size, `${row.code} ${row.size}`);
    }
    lines.push(`${moveLabel(card.move)} · ${[...suggested.values()].join(', ') || `${card.move.code} ${card.move.size}`}`);
  }
  for (const row of card.variants) {
    lines.push(`• ${row.code} ${row.size || '?'} ${row.color} ×${row.available} · ${row.sourceStore} / ${row.location}${row.reference ? ` · ${row.reference}` : ''}`);
  }
  return lines.join('\n');
}

function shortages(card) {
  if (card.uncertain) return `Grupo ${card.group} · verificar ubicación y saldo.`;
  return card.missing.map(({ size, units, frequency, other }) => {
    let action = 'Observar antes de comprar.';
    if (other) action = `Verificar traslado de ${other.code} desde ${other.sourceStore} / ${other.location}.`;
    else if (frequency >= 2) action = 'Revisar compra tras confirmar reservas, depósitos, otras tiendas, plazo, costo y presupuesto.';
    const remaining = [...new Set(card.variants.map(row => row.size).filter(Boolean))];
    return `${card.store} · ${card.group} ${card.type} · falta ${size}\n${units} en ${frequency === 1 ? 'una fecha' : `${frequency} fechas`} · ${remaining.length ? `quedan ${remaining.join(', ')}` : 'sin tallas confirmadas'}. ${action}`;
  }).join('\n');
}

function exposure(card) {
  const first = card.observed[0];
  const lines = [`${card.store} · ${card.group} ${card.type} · ${card.floor} en piso`];
  if (card.uncertain) lines.push('Verificar ubicación y saldo.');
  if (first) lines.push(`${card.observed.length} capturas en piso desde ${first}.`,
    card.followUp ? `Primer movimiento posterior registrado: ${card.followUp}.` : 'Seguimiento pendiente de movimiento posterior.');
  if (card.slow) lines.push('Sin movimiento registrado en 30 días. Verificar antigüedad y probar rotación.');
  if (card.campaign) lines.push(`Evaluar pauta · ${card.campaign.code} talla ${card.campaign.size}, ${card.campaign.available} en piso y demanda en ${card.campaign.frequency} fechas. Confirmar margen.`);
  return lines.join('\n');
}

function paginate(blocks) {
  const pages = [];
  let page = '';
  for (const block of blocks) {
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

function weeklyViews(report, summary, detail) {
  const views = [[paginate([summary])], [paginate(detail.split('\n\n'))], [], [], [], [], []];
  report.storedGroups.forEach(({ store, cards, candidates, days }, index) => {
    const sales = report.analysis[index];
    const header = `${store} · ${days || 0}/30 días con registros`;
    const follow = cards.filter(card => card.observed.length || card.campaign)
      .sort((a, b) => Number(Boolean(b.campaign || b.slow)) - Number(Boolean(a.campaign || a.slow)));
    views[2].push(paginate(sales.sections));
    views[3].push(paginate([header, ...cards.filter(card => card.units).map(groupCard)]));
    views[4].push(paginate([`${header} · ${candidates.length} grupos guardados`, ...candidates.map(groupCard)]));
    views[5].push(paginate(cards.filter(card => card.units && (card.missing.length || card.uncertain)).map(shortages)));
    const slow = report.actions.slow.filter(row => row.store === store)
      .map(row => `${row.type} · ${row.units} expuestas sin movimiento registrado por tipo. Confirmar antigüedad.`);
    views[6].push(paginate([`${header} · exposición observada`, ...slow, ...follow.map(exposure)]));
  });
  return { views, cut: report.cut, captured: dateTime.format(new Date(report.capturedAt)),
    stores: report.storedGroups.map(row => row.store) };
}

function pageFor(entry, section, store, page) {
  const pages = entry.views[section][store];
  const button = (text, view, shop = 0, index = 0) => ({ text, callback_data: `week:${entry.id}:${view}:${shop}:${index}` });
  const keyboard = [];
  if (pages.length > 1) {
    const controls = [];
    if (page) controls.push(button('Anterior', section, store, page - 1));
    if (page + 1 < pages.length) controls.push(button('Siguiente', section, store, page + 1));
    keyboard.push(controls);
  }
  if (section >= 2) keyboard.push(entry.stores.map((name, i) => button(name, section, i)));
  for (const row of [[2, 3], [4, 5], [6], [0, 1]]) {
    const options = row.filter(i => i !== section).map(i => button(labels[i], i, i >= 2 ? store : 0));
    if (options.length) keyboard.push(options);
  }
  const title = section >= 2 ? `${labels[section]} · ${entry.stores[store]} · ${entry.cut}\nCaptura ${entry.captured} (Caracas)\n\n` : '';
  const footer = pages.length > 1 ? `\n\nPágina ${page + 1}/${pages.length}` : '';
  return { text: title + pages[page] + footer, keyboard };
}

async function sendWeeklyViews(job, result, token) {
  const id = randomBytes(9).toString('hex');
  const entry = { ...result, id, user: job.userId, chat: job.chatId, bot: token.split(':')[0], expires: Date.now() + 3600000 };
  const { text, keyboard } = pageFor(entry, job.detail ? 1 : 0, 0, 0);
  const sent = await sendReportPage(job.chatId, text, keyboard, token);
  entry.message = sent.messageId;
  reports.set(id, entry);
  for (const [key, value] of reports) {
    if (reports.size > 16 || value.expires < Date.now()) reports.delete(key);
  }
}

async function navigateWeekly(callback, token, notify) {
  const [, id, view, shop, index] = callback.data.split(':');
  const entry = reports.get(id);
  const [section, store, page] = [view, shop, index].map(Number);
  if (!entry || entry.expires < Date.now() || entry.user !== callback.from.id ||
      entry.chat !== callback.message.chat.id || entry.message !== callback.message.message_id ||
      entry.bot !== token.split(':')[0] || !entry.views[section]?.[store]?.[page]) {
    return notify('Vista vencida o de otro usuario. Abre /report.');
  }
  const { text, keyboard } = pageFor(entry, section, store, page);
  await notify('');
  if (callback.message.text !== text) await sendReportPage(entry.chat, text, keyboard, token, entry.message);
}

module.exports = { weeklyViews, sendWeeklyViews, navigateWeekly };
