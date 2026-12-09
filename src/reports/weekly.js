const { isSheetError } = require('../api/salesReportSheets');
const { shiftDate } = require('./dates');
const { stores, categoryName, sum, groupBy, rank, compareRanks, volumeChanges, createPeriods, unitsRecorded, compareRecorded, compareWeek, toDatePeriods, rankVariants } = require('./metrics');
const { dateTime, renderRank, states, comparisonText, compactComparison, changeLines, reportSummary } = require('./format');
const { availableStock, onDisplay, stockAlerts, warehouseStores } = require('./displayHistory');
const { findStoredGroups, renderStoredGroups } = require('./storedGroups');
const key = (...values) => JSON.stringify(values);

function buildActions(inventory, week, recent, leadingCategory, coverage) {
  const byCode = groupBy(inventory, row => row.code);
  const available = availableStock(inventory, byCode);
  const display = available.filter(onDisplay);
  const inDisplay = new Set(display.map(row => key(row.sourceStore, row.group)));
  const recentGroups = groupBy(recent, row => key(row.store, row.group));
  const weeklyGroups = groupBy(week, row => key(row.store, row.group));
  const atWarehouse = [...warehouseStores].flatMap(([sourceStore, store]) => available.filter(row =>
    row.sourceStore === sourceStore && row.group && row.location && row.location.toLowerCase() !== 'en-display')
    .map(row => ({ ...row, store })));
  const skuDemand = groupBy(recent, row => key(row.store, row.code));
  const styles = [...groupBy(atWarehouse, row => key(row.store, row.group))].flatMap(([id, rows]) => {
    const recentSales = recentGroups.get(id);
    const exactMatch = rows.find(item => skuDemand.has(key(item.store, item.code)));
    if (!recentSales || (!exactMatch && inDisplay.has(id))) return [];
    const row = exactMatch ?? rows[0];
    return [{ row, unitsWeek: sum(weeklyGroups.get(id) || []), unitsRecent: sum(recentSales),
      exact: sum(skuDemand.get(key(row.store, row.code)) || []) }];
  }).sort((a, b) => b.unitsWeek - a.unitsWeek || b.unitsRecent - a.unitsRecent);
  const displayMoves = styles.slice(0, 2).map(({ row, unitsWeek, unitsRecent, exact }, i) => ({
    id: `exhibir-${i + 1}`, type: 'exhibir',
    text: `${exact ? 'Reponer en piso' : 'Probar exhibición de otra variante'} en ${row.store}: grupo ${row.group}, ${row.type || row.code}, ${row.size || 'talla sin registrar'} ${row.color}. ` +
      `Grupo: ${unitsWeek} en la semana y ${unitsRecent} en 30 días. SKU ${row.code}: ${exact} movimientos en 30 días, ${row.available} en ${row.sourceStore}, ${row.location}.`,
    brief: `${exact ? 'Reponer en piso' : 'Probar exhibición'} en ${row.store}: ${row.code}${row.size ? ` talla ${row.size}` : ''}, ${row.available} en ${row.location}. ` +
      `${exact ? `SKU: ${exact}` : `Grupo ${row.group}: ${unitsRecent}`} movimientos en 30 días.`,
  }));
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
  const promotion = leadingCategory?.name && leadingCategory.name !== 'Sin categoría válida' ? [{ id: 'publicidad', type: 'publicidad',
    text: `Evaluar una prueba de publicidad para ${leadingCategory.name} (${leadingCategory.units} prendas esta semana) si hay tallas disponibles y margen.` }] : [];
  return { choices: [...displayMoves, ...review, ...promotion], fallback: [displayMoves[0], review[0], promotion[0]].filter(Boolean),
    slow, displayGaps, lowStock: stockAlerts(inventory, recent, byCode) };
}

function renderStockAlert(row) {
  return `${row.store}: ${row.type || 'SKU'} ${row.code}${row.size ? ` talla ${row.size}` : ''} · saldo ${row.available} en ${row.location} · ${row.units} movimientos del SKU en 30 días. Verificar saldo y plazo.`;
}

function displayCoverage({ displayGaps }) {
  return displayGaps.length ? `Display: datos insuficientes para evaluar rotación en ${displayGaps.join(' y ')}.` : '';
}

function buildWeeklyReport(snapshot, cut) {
  const { sales, inventory } = snapshot;
  const period = createPeriods(sales);
  const { week, previousWeek, month, previousMonth, equalMonthDays } = toDatePeriods(period, cut);
  const recent = period(shiftDate(cut, -29), cut);
  const previousRecent = period(shiftDate(cut, -59), shiftDate(cut, -30));
  const categories = rank(week.movements, row => categoryName(row.parent)).slice(0, 3);
  const groups = rank(week.movements.filter(row => row.group && !isSheetError(row.group)), row => row.group).slice(0, 3);
  const variants = rankVariants(week.movements, inventory);
  const storesInReport = [...new Set([...stores, ...week.source.map(row => row.store), ...previousWeek.source.map(row => row.store)])].filter(Boolean);
  const byStore = storesInReport.map(store => ({ store,
    current: unitsRecorded(week, store), previous: unitsRecorded(previousWeek, store) }));
  const weeklyComparison = compareWeek(week, previousWeek);
  const actions = buildActions(inventory, week.movements, recent.movements,
    weeklyComparison.comparable && categories.find(category => category.name !== 'Sin categoría válida'), recent.summary.coverage);
  const categoryChanges = weeklyComparison.comparable && week.source.length && previousWeek.source.length
    ? volumeChanges(compareRanks(week.movements, previousWeek.movements, row => categoryName(row.parent))) : {};
  return { cut, capturedAt: snapshot.capturedAt, week: weeklyComparison, categoryChanges,
    month: compareRecorded(month, previousMonth, equalMonthDays), rolling30: compareRecorded(recent, previousRecent),
    storedGroups: findStoredGroups(snapshot, recent, previousRecent),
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
    comparisonText('Semana', week), states(week.current), '',
    comparisonText('Mes al día', month), '', comparisonText('Últimos 30 días', rolling30), '',
    '🏬 Por tienda', ...byStore.map(row => `• ${row.store}: ${row.current ?? 'sin registros'} vs ${row.previous ?? 'sin registros'}`),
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
  const display = report.actions.slow[0];
  const low = report.actions.lowStock[0];
  const inventory = renderStoredGroups(report.storedGroups);
  return reportSummary({ title: `📊 Reporte semanal · ${cut}`, capturedAt,
    headline: [compactComparison('Prendas esta semana', week), states(week.current)], highlight: action?.brief ?? action?.text,
    context: [byStore.map(row => `${row.store}: ${row.current ?? 'sin registros'} vs ${row.previous ?? 'sin registros'}`).join(' · '),
      ...changeLines(report.categoryChanges),
      leader && leader.name !== report.categoryChanges.gain?.name ? `Lidera ${leader.name} (${leader.units}).` : '',
      display && action?.type !== 'revisar' ? `Display a revisar: ${display.type} en ${display.store}, ${display.units} expuestas. Sin movimiento en ${display.observedDays}/30 días con registros.` : '',
      displayCoverage(report.actions),
      low ? `Stock a revisar. ${renderStockAlert(low)}` : '',
      compactComparison('Mes al día', month), compactComparison('Últimos 30 días', rolling30),
      `\n${inventory}`],
  });
}

module.exports = { buildWeeklyReport, renderWeeklyReport, renderWeeklySummary };
