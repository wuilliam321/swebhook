const { categoryName, createPeriods, compareRanks, groupBy, stores, sum } = require('./metrics');
const { shortDate, dateTime, states } = require('./format');
const { businessDate } = require('./dates');
const { isSheetError } = require('../api/salesReportSheets');

const parent = row => categoryName(row.parent);
const type = row => row.category && !isSheetError(row.category) ? row.category : 'Tipo sin identificar';
const range = span => span.from === span.to ? shortDate(span.to) : `${shortDate(span.from)} – ${shortDate(span.to)}`;
const movement = row => row.units === row.prior ? `${row.name} · sin cambio (${row.units})` :
  `${row.name} · de ${row.prior} a ${row.units}`;
const count = value => value ?? 'sin registros';
const pair = (current, prior) => prior == null ? String(count(current)) : `${count(current)} (antes ${prior})`;

function breakdown(rows, earlier, compare) {
  const current = groupBy(rows, parent);
  const previous = groupBy(earlier, parent);
  const order = (a, b) => b.units - a.units || b.prior - a.prior || a.name.localeCompare(b.name, 'es');
  return compareRanks(rows, earlier, parent).sort(order).map(category => {
    const types = compareRanks(current.get(category.name) || [], previous.get(category.name) || [], type).sort(order);
    const describe = row => `${row.name} · ${pair(row.units, compare ? row.prior : null)}`;
    const change = category.units - category.prior;
    const driver = compare && change ? types.slice().sort((a, b) =>
      Math.sign(change) * ((b.units - b.prior) - (a.units - a.prior)))[0] : types[0];
    return { ...category, change, line: describe(category), driver,
      detail: [describe(category), ...types.map(row => '   • ' + describe(row))].join('\n') };
  });
}

function commercialBrief(snapshot, title, comparison, actions = [], context = []) {
  const { current, previous } = comparison;
  const period = createPeriods(snapshot.sales);
  const active = period(current.from, current.to);
  const earlier = previous && period(previous.from, previous.to);
  const hasPrior = earlier?.source.length > 0;
  const header = [title, current.from !== current.to && range(current), active.source.length ? `${current.total} prendas registradas` : 'Sin registros',
    hasPrior && `Antes · ${previous.total} del ${range(previous)}`].filter(Boolean);
  if (current.startsBeforeRecords && active.source.length) header.push('Faltan registros al inicio del período.');
  const sections = [];
  const summaries = [];
  const signals = [];
  for (const store of stores) {
    const days = current.coverage[store];
    const priorDays = previous?.coverage[store];
    const rows = active.movements.filter(row => row.store === store);
    const prior = earlier?.movements.filter(row => row.store === store) || [];
    const categories = breakdown(rows, days ? prior : [], days && priorDays);
    const shop = [`🏬 ${store} · ${pair(days ? sum(rows) : null, priorDays ? sum(prior) : null)}`];
    if (hasPrior && days !== priorDays) shop.push(`Días con registros · ${days || 0} (antes ${priorDays || 0})`);
    const scope = [range(current), hasPrior && `Antes · ${range(previous)}`, ...shop].filter(Boolean).join('\n');
    const inferred = rows.filter(row => row.inferredType);
    sections.push([scope, ...(inferred.length ? [`Tipo recuperado de inventario · ${[...new Set(inferred.map(row => row.code))].join(', ')}`] : []),
      ...categories.map(row => row.detail)]);
    if (days && priorDays) {
      const sorted = categories.filter(item => item.name !== 'Sin categoría válida').sort((a, b) => b.change - a.change);
      const focus = [sorted.find(row => row.change > 0), sorted.reverse().find(row => row.change < 0)].filter(Boolean);
      for (const item of focus.length ? focus : categories.slice(0, 1)) {
        const direction = days !== priorDays || !item.change ? '•' : item.change > 0 ? '📈' : '📉';
        shop.push(`${direction} ${movement(item)}\n   ${movement(item.driver)}`);
        if (item.change && item.driver.name !== 'Tipo sin identificar') signals.push({ store, ...item });
      }
    } else if (days) {
      for (const item of categories.slice(0, previous ? 2 : 4)) {
        shop.push(`${item.line} · ${item.driver.name} (${item.driver.units})`);
      }
      if (!rows.length) shop.push('Sin ventas directas ni apartados.');
    }
    summaries.push(shop.join('\n'));
  }
  const suggestions = typeof actions === 'function' ? actions(signals) : actions;
  const decisions = suggestions.filter(Boolean).slice(0, 3);
  const capture = `Captura ${dateTime.format(new Date(snapshot.capturedAt))} (Caracas)`;
  const summary = [header.join('\n'), ...summaries, ...context.filter(Boolean),
    decisions.length && ['📌 Qué revisar', ...decisions.map(action => '• ' + action)].join('\n'),
    businessDate(snapshot.capturedAt) === current.to ? capture + ' · cierre sin confirmar' : capture].filter(Boolean).join('\n\n');
  const detail = [header.join('\n'), previous && !hasPrior && `Sin registros del ${range(previous)}`,
    active.source.length && states(current), ...summaries, ...context, capture].filter(Boolean).join('\n\n');
  return { summary, detail, sections };
}

module.exports = { commercialBrief };
