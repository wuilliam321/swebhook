const { agingReport } = require('./aging');
const { commercialBrief } = require('./brief');
const { inventorySignals, clean, size, days, validLocation } = require('./inventorySignals');
const { businessDate, shiftDate } = require('./dates');
const { stores, createPeriods, groupBy, sum, compareWeek, rank, categoryName, compareRanks, volumeChanges } = require('./metrics');
const { availableStock, onDisplay, storeStock } = require('./displayHistory');
const { getReportSnapshot, getDisplayHistory } = require('./snapshot');
const { dateTime } = require('./format');
const { reportViews } = require('./reportViews');
const { buildWeeklyViews } = require('./weeklyDelivery');
const { inventoryAnalyses } = require('./analyst');
const { followUp, readRecommendations, recordRecommendations } = require('./followUp');

const style = row => clean(row.group) && size(row) && JSON.stringify([row.group, size(row)]);
const similar = row => clean(row.type) && size(row) && clean(row.color) &&
  JSON.stringify([clean(row.type), size(row), clean(row.color)]);
const describe = row => `Grupo ${row.group || '?'} · ${row.code} ${row.type} ${row.size} ${row.color}\n${row.sourceStore} · ${row.location || 'sin ubicación'} · saldo ${row.available}`;
function trendLines(period, cut, fields) {
  const lines = [];
  for (const length of [7, 14, 30, 90]) {
    const current = period(shiftDate(cut, 1 - length), cut);
    const prior = period(shiftDate(cut, 1 - 2 * length), shiftDate(cut, -length));
    const coverage = days(current.source);
    const comparable = length === 7 ? compareWeek(current, prior).comparable :
      coverage === length && days(prior.source) === length && !prior.summary.startsBeforeRecords;
    const label = comparable ? `vs ${length} anteriores` : 'base parcial';
    lines.push(`${length} días · ${label} · registros ${coverage}/${length} y ${days(prior.source)}/${length}`);
    for (const [title, field] of fields) {
      const earlier = groupBy(prior.movements, field);
      const leaders = rank(current.movements.filter(field), field).slice(0, 4);
      if (comparable && ['Categorías', 'Tipos'].includes(title)) {
        const changes = volumeChanges(compareRanks(current.movements.filter(field), prior.movements.filter(field), field));
        const signals = [changes.gain, changes.loss].filter(Boolean).map(row =>
          `${row.change > 0 ? 'Sube' : 'Baja'} ${row.name} · ${row.units} vs ${row.prior}`);
        if (signals.length) lines.push(signals.join('\n'));
      }
      if (leaders.length) lines.push(`${title}\n` + leaders.map(({ name, units }) =>
        `${name} · ${units}${comparable ? ` vs ${sum(earlier.get(name) || [])}` : ''}`).join('\n'));
    }
  }
  return lines;
}

function evaluateStore(store, snapshot, cut, history, catalog, stock, references) {
  const period = createPeriods(snapshot.sales.filter(row => row.store === store));
  const month = period(shiftDate(cut, -29), cut);
  const week = period(shiftDate(cut, -6), cut);
  const prior = period(shiftDate(cut, -13), shiftDate(cut, -7));
  const comparable = compareWeek(week, prior).comparable;
  const lookup = sale => catalog.get(sale.code)?.group === sale.group ? catalog.get(sale.code) : undefined;
  const byStyle = groupBy(month.movements, sale => style({ group: sale.group, size: lookup(sale)?.size }));
  const bySimilar = groupBy(month.movements, sale => lookup(sale) && similar(lookup(sale)));
  const byGroup = groupBy(month.movements, sale => sale.group);
  const local = stock.filter(row => storeStock(row) === store);
  const display = local.filter(onDisplay);
  const localGroups = new Set(local.map(row => row.group));
  const visibleGroups = new Set(display.map(row => row.group));
  const alternatives = groupBy(display, similar);
  const verify = [];
  const blocked = new Set();
  const badOrigin = new Set(stock.filter(row => row.checkState || (!onDisplay(row) && !validLocation(row)))
    .map(row => JSON.stringify([storeStock(row), row.group])));
  for (const row of local) {
    if (row.checkState) {
      verify.push(`Datos discordantes en STAGING_INVENTARIO. Confirmar grupo y saldo.\n${describe(row)}`);
      blocked.add(row.group);
    } else if (!onDisplay(row) && !validLocation(row)) {
      verify.push(`¿Dónde está realmente?\n${describe(row)}`);
      blocked.add(row.group);
    } else if (!row.priceStatus || row.priceStatus === 'verify' || !clean(row.group)) {
      verify.push(`Verificar precio o grupo\n${describe(row)}`);
    } else if (onDisplay(row) && row.priceStatus === 'new') {
      verify.push(`Expuesto con precio pendiente\n${describe(row)}`);
    }
  }
  const recent = shiftDate(cut, -6);
  const previous = shiftDate(cut, -13);
  const otherSales = new Set(snapshot.sales.filter(sale => sale.store !== store && sale.date >= recent && sale.date <= cut &&
    ['Venta Directa', 'Apartado'].includes(sale.op)).map(sale => style({ group: sale.group, size: lookup(sale)?.size })));
  const candidates = [];
  for (const row of stock) {
    if (!validLocation(row) || !style(row) || blocked.has(row.group) || visibleGroups.has(row.group)) continue;
    const origin = storeStock(row);
    const transfer = origin !== store;
    if (badOrigin.has(JSON.stringify([origin, row.group]))) continue;
    if (!['defined', 'new'].includes(row.priceStatus) || (transfer && row.priceStatus !== 'defined')) continue;
    const exact = byStyle.get(style(row)) || [];
    const related = similar(row) ? bySimilar.get(similar(row)) || [] : [];
    const same = exact.some(sale => sale.date >= recent);
    const demand = same ? exact : related.filter(sale => sale.group && sale.group !== row.group);
    const latest = demand.filter(sale => sale.date >= recent);
    if (!latest.length || (!same && days(latest) < 2)) continue;
    const earlier = demand.filter(sale => sale.date >= previous && sale.date < recent);
    const floor = similar(row) ? alternatives.get(similar(row))?.length || 0 : null;
    if (transfer && (otherSales.has(style(row)) || !same || days(latest) < 2 || localGroups.has(row.group))) continue;
    const match = same ? 'Mismo grupo y talla' : 'Otros grupos del mismo tipo, talla y color';
    const reason = `${match} · ${sum(latest)} en 7 días${comparable ? ` vs ${sum(earlier)}` : ' (base parcial)'} · ${days(latest)} fechas · ${sum(demand)} en 30 días.`;
    const context = floor === null ? '' : ` ${floor} variantes similares en piso.`;
    const action = transfer ? 'Sin exhibir en destino' : 'Grupo sin exhibir';
    candidates.push({ row, transfer, same, frequency: days(latest), units: sum(latest), floor,
      text: `${action} · ${describe(row)}\n${reason}${context}` });
  }
  candidates.sort((a, b) => Number(b.same) - Number(a.same) || b.frequency - a.frequency ||
    (a.floor ?? Infinity) - (b.floor ?? Infinity) || b.units - a.units ||
    Number(a.row.sourceStore.startsWith('Mesanina')) - Number(b.row.sourceStore.startsWith('Mesanina')));
  const best = rows => [...groupBy(rows, item => item.row.group).values()].map(items => items[0]);
  const signals = inventorySignals({ store, stock, local, blocked, week, month, catalog, otherSales, style, recent, references, badOrigin });
  const priced = candidates.filter(item => !item.transfer && item.row.priceStatus === 'defined');
  const floor = best([...priced.filter(item => item.same), ...signals.trials, ...priced.filter(item => !item.same)]);
  const newItems = best(candidates.filter(item => !item.transfer && item.row.priceStatus === 'new'));
  const transfers = best([...candidates.filter(item => item.transfer), ...signals.transfers]);
  for (const item of [...floor, ...transfers]) {
    if (item.row.critical) {
      item.text += `\n${item.row.age} días desde ingreso. Confirmar reserva o promoción antes de mover.`;
    }
  }
  const rotate = [];
  const used = new Set();
  const groups = groupBy(display, row => row.group);
  if (month.movements.length && month.movements.every(sale => clean(sale.group))) {
    for (const [group, items] of groups) {
      if (!clean(group) || blocked.has(group) || byGroup.has(group)) continue;
      const observed = history.filter(day => day.items.some(item => item.store === store && item.group === group));
      if (observed.length < 2) continue;
      const replacement = floor.find(item => item.row.group !== group && !used.has(item.row.group) && items.some(old => old.type === item.row.type));
      if (!replacement) continue;
      used.add(replacement.row.group);
      const outgoing = items.find(old => old.type === replacement.row.type);
      rotate.push(`Revisar retiro · ${describe(outgoing)}\n${observed.length} capturas en piso y sin movimiento en ${days(month.source)}/30 días con registros. Confirmar antigüedad.\nProbar en su lugar · ${replacement.text}`);
    }
  }
  const trends = trendLines(period, cut, [
    ['Categorías', sale => categoryName(sale.parent)], ['Tipos', sale => clean(sale.category) || clean(lookup(sale)?.type)],
    ['Grupos', sale => clean(sale.group)], ['Tallas', sale => size(lookup(sale) || {})],
    ['Colores', sale => clean(lookup(sale)?.color)], ['Proveedor y referencia', sale => references.get(sale.code)],
  ]);
  const aging = agingReport(snapshot.aging, store, local, signals.hidden, month.movements, history);
  return { store, aging, signals, floor, newItems, transfers, verify, rotate, trends };
}

function buildOpportunities(snapshot, cut, history = [], saved = []) {
  const byCode = groupBy(snapshot.inventory, row => row.code);
  const catalog = new Map([...byCode].filter(([, items]) => items.length === 1).map(([code, items]) => [code, items[0]]));
  const stock = availableStock(snapshot.inventory, byCode);
  const references = new Map((snapshot.purchases?.references || []).map(row => [row.code, `${row.supplier} · ${row.reference}`]));
  const results = stores.map(store => evaluateStore(store, snapshot, cut, history, catalog, stock, references));
  const analyses = inventoryAnalyses(results, snapshot.capturedAt, cut);
  const suggested = [];
  const missingPrice = stock.length && stock.every(row => !row.priceStatus || row.priceStatus === 'verify');
  const title = `🎯 Oportunidades de inventario · ${cut}\nCaptura ${dateTime.format(new Date(snapshot.capturedAt))} (Caracas)`;
  const summary = [title, missingPrice ? 'Faltan precios válidos. Usa Actualizar captura y revisa M y N.' : '', ...results.map(shop => {
    const hidden = shop.floor;
    for (const item of [hidden[0], shop.transfers[0]].filter(Boolean)) {
      suggested.push({ store: shop.store, ...item.row });
    }
    const describeMove = item => {
      if (item.trial || item.row.critical) return item.text;
      const { row, same, units } = item;
      const action = same ? 'Recuperar exhibición' : 'Probar en piso';
      const evidence = same ? 'del mismo grupo y talla' : 'de otros grupos similares';
      return `${action} · Grupo ${row.group} · ${row.type} ${row.size}\nCódigo ${row.code} · ${row.sourceStore} · ${row.location}\n${units} ${units === 1 ? 'prenda' : 'prendas'} ${evidence} en 7 días.`;
    };
    return [`🏬 ${shop.store} · sugerencias para sacar`, `Grupos guardados con precio · ${shop.signals.hidden.filter(item => item.priced).length} · evaluar ${hidden.length}`,
      `${shop.newItems.length} posibles lanzamientos · ${shop.verify.length} códigos por verificar`,
      shop.aging.summary,
      hidden.length && '\n' + describeMove(hidden[0]),
      shop.transfers.length && '\nTraslado a evaluar · ' + shop.transfers[0].text,
      !shop.floor.length && (shop.verify.length ? 'Confirmar ubicaciones y precios antes de descartar oportunidades.' : 'Sin sugerencias confirmadas para sacar.')].filter(Boolean).join('\n');
  }), analyses.length ? '💰 envía resúmenes comerciales a Gemini y puede consumir tokens.' : 'Selección local · sin consumo de IA.'].filter(Boolean).join('\n\n');
  const detail = [title, ...results.map(shop => `${shop.store} · ${shop.rotate.length} rotaciones · ${shop.transfers.length} traslados por evaluar`),
    'Demanda registrada en ventas directas y apartados. Las coincidencias con otros grupos son pruebas de exhibición.',
    'Un código en piso representa todo el grupo en esa tienda. Las demás tallas son respaldo.',
    'Las novedades requieren definir precio. Verificar reúne ubicaciones o precios dudosos.'].join('\n\n');
  const period = createPeriods(snapshot.sales);
  const week = compareWeek(period(shiftDate(cut, -6), cut), period(shiftDate(cut, -13), shiftDate(cut, -7)));
  const sections = {
    'Categorías y tipos': commercialBrief(snapshot, title, week).sections,
    Tendencias: results.map(shop => shop.trends),
    'Sacar hoy': results.map(shop => shop.floor.map(item => item.text)),
    'Sin exhibir': results.map(shop => shop.signals.hidden.map(item => item.text)),
    Antigüedad: results.map(shop => shop.aging.lines),
    Compras: results.map(shop => shop.signals.purchases.map(item => item.text)),
    Tallas: results.map(shop => shop.signals.gaps.map(item => item.text)),
    Novedades: results.map(shop => shop.newItems.map(item => `Validar fecha de lanzamiento y precio · ${item.text}`)),
    Rotar: results.map(shop => history.length < 2 ? ['Se necesitan capturas de al menos dos fechas para evaluar exposición.'] : shop.rotate),
    Trasladar: results.map(shop => shop.transfers.map(item => `Evaluar traslado a ${shop.store}. Confirmar disponibilidad en origen.\n${item.text}`)),
    Seguimiento: results.map(shop => {
      const lines = followUp(saved, shop.store, cut, history, snapshot.sales);
      return lines.length ? ['Sugerencias del resumen · 30 días. Se cuentan movimientos del grupo desde el día siguiente a su primera captura en piso.', ...lines] :
        ['Aún sin sugerencias anteriores para evaluar. Vuelve después de actualizar la captura otro día.'];
    }),
    Verificar: results.map(shop => shop.verify),
  };
  const report = reportViews({ cut, capturedAt: snapshot.capturedAt, stores, summary, detail, sections });
  report.analyses = analyses;
  report.onSummary = () => recordRecommendations(snapshot.capturedAt, suggested);
  return report;
}

async function generateOpportunities({ refresh = false, cut = businessDate() } = {}) {
  const snapshot = await getReportSnapshot(undefined, refresh);
  return buildOpportunities(snapshot, cut, await getDisplayHistory(shiftDate(cut, -29), cut), await readRecommendations());
}

async function generateAnalyst({ refresh = false, cut = businessDate() } = {}) {
  const snapshot = await getReportSnapshot(undefined, refresh);
  const history = await getDisplayHistory(shiftDate(cut, -29), cut);
  const inventory = buildOpportunities(snapshot, cut, history);
  const weekly = buildWeeklyViews(snapshot, cut, history);
  const analyses = [...inventory.analyses, ...(weekly.analyses || [])];
  const summary = [`🧠 Analista comercial · ${cut}`, 'Prioridades de hoy · decidir qué sacar o trasladar.',
    'Estrategia semanal · ventas, tendencias y publicidad.',
    'Evaluar oportunidades · comparar rotación, compras y novedades.',
    analyses.length ? 'Cada botón 💰 envía un resumen comercial a Google Gemini y puede consumir tokens. Se reutiliza el resultado para la misma captura y corte.' :
      'Sin evidencia suficiente para priorizar con esta captura.'].join('\n\n');
  const report = reportViews({ cut, capturedAt: snapshot.capturedAt, stores, summary,
    detail: weekly.views[0][0][0], sections: {} });
  report.analyses = analyses;
  return report;
}

module.exports = { generateOpportunities, buildOpportunities, generateAnalyst };
