const { isSheetError } = require('../api/salesReportSheets');
const { shiftDate } = require('./dates');
const { stores, categoryName, groupBy, rank, compareRanks, volumeChanges, createPeriods, unitsRecorded, compareRecorded, compareWeek, toDatePeriods, rankVariants } = require('./metrics');
const { dateTime, renderRank, states, comparisonText, compactComparison, changeLines, reportSummary } = require('./format');
const { availableStock, onDisplay, stockAlerts } = require('./displayHistory');
const { findStoredGroups, renderStoredGroups, priority, moveLabel } = require('./storedGroups');
const { weeklySales } = require('./weeklySales');
const key = (...values) => JSON.stringify(values);

function buildActions(inventory, recent, groups, coverage) {
  const byCode = groupBy(inventory, row => row.code);
  const available = availableStock(inventory, byCode);
  const display = available.filter(onDisplay);
  const cards = groups.flatMap(group => group.cards);
  const moves = cards.filter(card => card.move).sort((a, b) => priority(a.move, b.move));
  const displayMoves = moves.filter(card => card.move.frequency === moves[0].move.frequency).slice(0, 3).map((card, i) => {
    const row = card.move;
    const label = `${moveLabel(row)} en ${card.store}: ${row.code} talla ${row.size || '?'}`;
    const reason = row.match ? `30 días · ${row.demand} en ${row.frequency === 1 ? 'una fecha' : `${row.frequency} fechas`} · última ${row.latest}`
      : `Se movió ${card.demand.join(', ')}`;
    return { id: `exhibir-${i + 1}`, type: 'exhibir', group: card.group, store: card.store,
      text: `${label} ${row.color} · grupo ${card.group} ${card.type}. ${reason}. Saldo ${row.available} en ${row.sourceStore}, ${row.location}.`,
      brief: `${label} · grupo ${card.group} ${card.type} · ${row.location}. ${reason}.` };
  });
  const recentTypes = new Set();
  const unmappedStores = new Set();
  const movementStores = new Set(recent.map(row => row.store));
  for (const row of recent) {
    const types = new Set((byCode.get(row.code) || []).map(item => item.type).filter(type => type && !isSheetError(type)));
    if (!row.store) stores.forEach(store => unmappedStores.add(store));
    else if (types.size === 1) recentTypes.add(key(row.store, types.values().next().value));
    else unmappedStores.add(row.store);
  }
  const displayStores = [...new Set(display.map(row => row.sourceStore))];
  const displayGaps = displayStores.filter(store => !movementStores.has(store) || unmappedStores.has(store));
  const slow = [...groupBy(display.filter(row => !displayGaps.includes(row.sourceStore) && row.type && !isSheetError(row.type) && !recentTypes.has(key(row.sourceStore, row.type))),
    row => key(row.sourceStore, row.type)).values()].map(rows => ({ store: rows[0].sourceStore,
    type: rows[0].type, observedDays: coverage[rows[0].sourceStore], units: rows.reduce((total, row) => total + row.available, 0) }))
    .sort((a, b) => b.units - a.units);
  const review = slow.slice(0, 2).map(({ store, type, units, observedDays }, i) => ({ id: `revisar-${i + 1}`, type: 'revisar',
    text: `Revisar display en ${store}: ${type} (${units} en la captura), sin movimientos en ${observedDays}/30 días con registros. Confirmar antigüedad antes de rotar.`,
    brief: `Revisar display en ${store}: ${type} (${units} expuestas), sin movimiento en ${observedDays}/30 días con registros.`,
  }));
  const promotion = cards.filter(card => card.campaign).slice(0, 2).map((card, i) => ({
    id: `publicidad-${i}`, type: 'publicidad', store: card.store, group: card.group,
    text: `Probar pauta en ${card.store} · grupo ${card.group} ${card.type}, talla ${card.campaign.size}. Demanda en ${card.campaign.frequency} fechas y ${card.campaign.available} expuestas. Validar margen.` }));
  return { choices: [...displayMoves, ...review, ...promotion], fallback: [displayMoves[0], review[0], promotion[0]].filter(Boolean),
    slow, displayGaps, lowStock: stockAlerts(inventory, recent, byCode) };
}

function renderStockAlert(row) {
  const location = row.available ? ` en ${row.location}` : '';
  const movement = row.units === 1 ? '1 movimiento' : `${row.units} movimientos`;
  return `${row.store} · grupo ${row.group || '?'} · ${row.type || 'SKU'} ${row.code}${row.size ? ` talla ${row.size}` : ''} · saldo ${row.available}${location} · ${movement} del SKU en 30 días.`;
}

function displayCoverage({ displayGaps }) {
  return displayGaps.length ? `Display: datos insuficientes para evaluar rotación en ${displayGaps.join(' y ')}.` : '';
}

function buildWeeklyReport(snapshot, cut, history = []) {
  const { sales, inventory } = snapshot;
  const period = createPeriods(sales);
  const { week, previousWeek, month, previousMonth, equalMonthDays } = toDatePeriods(period, cut, shiftDate(cut, -6));
  const recent = period(shiftDate(cut, -29), cut);
  const previousRecent = period(shiftDate(cut, -59), shiftDate(cut, -30));
  const categories = rank(week.movements, row => categoryName(row.parent)).slice(0, 3);
  const allGroups = rank(week.movements.filter(row => row.group && !isSheetError(row.group)), row => row.group);
  const tied = allGroups.filter(row => row.units === allGroups[0].units);
  const groups = tied.length > 3 ? [{ name: `${tied.length} grupos empatados`, units: tied[0].units }] : allGroups.slice(0, 3);
  const variants = tied.length > 3 ? [] : rankVariants(week.movements, inventory);
  const storesInReport = [...new Set([...stores, ...week.source.map(row => row.store), ...previousWeek.source.map(row => row.store)])].filter(Boolean);
  const byStore = storesInReport.map(store => ({ store,
    current: unitsRecorded(week, store), previous: unitsRecorded(previousWeek, store) }));
  const weeklyComparison = compareWeek(week, previousWeek);
  const storedGroups = findStoredGroups(snapshot, recent, previousRecent, history);
  const analysis = stores.map(store => weeklySales(snapshot, store, cut, week, previousWeek));
  const actions = buildActions(inventory, recent.movements, storedGroups, recent.summary.coverage);
  const categoryChanges = weeklyComparison.comparable && week.source.length && previousWeek.source.length
    ? volumeChanges(compareRanks(week.movements, previousWeek.movements, row => categoryName(row.parent))) : {};
  return { cut, capturedAt: snapshot.capturedAt, week: weeklyComparison, categoryChanges,
    month: compareRecorded(month, previousMonth, equalMonthDays), rolling30: compareRecorded(recent, previousRecent),
    storedGroups, analysis,
    categories, groups, variants, byStore, actions, invalidSales: snapshot.invalidSales || 0, ambiguousPairs: snapshot.ambiguousPairs || 0 };
}

function renderWeeklyReport(report, actions) {
  const { week, month, rolling30, categories, groups, variants, byStore } = report;
  const inventory = renderStoredGroups(report.storedGroups, true);
  const noMovement = report.actions.slow.slice(0, 2).map(row => `${row.store}: ${row.type} (${row.units} expuestas, ${row.observedDays}/30 días con registros)`).join('; ');
  const indicators = [
    categories.length ? `Categorías: ${renderRank(categories)}.` : '',
    groups.length ? `Grupos: ${renderRank(groups)}.` : '',
    variants.length ? `Prendas: ${renderRank(variants)}.` : '',
    noMovement ? `Expuesto en la captura, sin movimiento en los días con registros: ${noMovement}.` : '',
    displayCoverage(report.actions),
    ...report.actions.lowStock.map(row => `Stock a revisar. ${renderStockAlert(row)}`),
    report.invalidSales || report.ambiguousPairs ? `Por revisar: ${report.invalidSales} filas inválidas y ${report.ambiguousPairs} emparejamientos ambiguos.` : '',
  ].filter(Boolean);
  return [
    `📊 Reporte semanal · corte ${report.cut}`, '',
    comparisonText('7 días', week), states(week.current), '',
    comparisonText('Mes al día', month), '', comparisonText('Últimos 30 días', rolling30), '',
    '🏬 Por tienda', ...byStore.map(row => `• ${row.store}: ${row.current ?? 'sin registros'} vs ${row.previous ?? 'sin registros'}`),
    ...report.analysis.flatMap(row => row.highlights.map(line => `${row.store} · ${line}`)),
    ...(indicators.length ? ['', 'Detalle', ...indicators] : []),
    '', inventory,
    ...(actions.length ? ['', '📌 Acciones para revisar', actions.map(action => `• ${action.text}`).join('\n\n')] : []),
    '', 'Compra: validar cobertura por talla y plazo de reposición antes de decidir.',
    `Inventario capturado ${dateTime.format(new Date(report.capturedAt))} (Caracas)`,
  ].join('\n');
}

function renderWeeklySummary(report, actions) {
  const { cut, week, month, rolling30, byStore, capturedAt } = report;
  const leader = report.categories.find(row => row.name !== 'Sin categoría válida');
  const action = actions[0];
  const low = report.actions.lowStock.find(row => !action?.group || row.group !== action.group || row.store !== action.store) || report.actions.lowStock[0];
  const drivers = report.analysis.flatMap(row => row.highlights.map(line => `${row.store} · ${line}`));
  const trend = report.analysis.find(row => row.notes.length);
  const counts = report.storedGroups.map(row => `${row.store} ${row.candidates.length}`);
  const tied = report.groups[0]?.name.includes('empatados');
  const stock = low && report.storedGroups.find(row => row.store === low.store)?.cards.find(card => card.group === low.group);
  const alternatives = stock?.missing.length && stock.variants.length ? ` Otras tallas: ${[...new Set(stock.variants.map(row => row.size))].join(', ')}.` : '';
  return reportSummary({ title: `📊 7 días · ${week.current.from} al ${cut}`, capturedAt,
    headline: [compactComparison('Prendas en 7 días', week), states(week.current),
      ...byStore.map(row => `${row.store}: ${row.current ?? 'sin registros'} vs ${row.previous ?? 'sin registros'}${report.analysis.find(item => item.store === row.store)?.coverage || ''}`),
      ...drivers.slice(0, 2), ...(!drivers.length ? changeLines(report.categoryChanges) : []),
      leader ? `Lidera ${leader.name} (${leader.units}).` : '',
      trend ? `${trend.store} · 4 semanas · ${trend.notes[0]}` : '',
      tied ? `${report.groups[0].name} · ${report.groups[0].units} por grupo.` : ''],
    highlight: action?.brief ?? action?.text,
    context: [
      low ? `Stock a revisar. ${renderStockAlert(low)}${alternatives}` : '',
      displayCoverage(report.actions),
      `📦 Inventario · Grupos para sacar a piso · ${counts.join(' · ')}`,
      ...report.storedGroups.filter(row => !action && row.candidates.length).map(row => {
        const card = row.candidates[0];
        return `${row.store} · Grupo ${card.group} · ${card.units} en 30 días${card.prior === null ? ` (${row.days}/30 días con registros · base parcial)` : ''}`;
      }),
      compactComparison('Mes al día', month), compactComparison('Últimos 30 días', rolling30)],
  });
}

module.exports = { buildWeeklyReport, renderWeeklyReport, renderWeeklySummary };
