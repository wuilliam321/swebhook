const { isSheetError } = require('../api/salesReportSheets');
const { shiftDate } = require('./dates');
const { stores, categoryName, sum, groupBy, rank, createPeriods, unitsRecorded, compare, toDatePeriods, rankVariants } = require('./metrics');
const { dateTime, renderRank, states, comparisonText, compactComparison, reportSummary } = require('./format');
const { availableStock, onDisplay } = require('./displayHistory');

const warehouses = new Map([
  ['Deposito/Rodeo', 'Rodeo'], ['Deposito/History', 'History'], ['Mesanina/Rodeo', 'Rodeo'],
]);
const key = (...values) => JSON.stringify(values);

function buildActions(inventory, week, recent, leadingCategory) {
  const byCode = groupBy(inventory, row => row.code);
  const available = availableStock(inventory, byCode);
  const display = available.filter(onDisplay);
  const inDisplay = new Set(display.map(row => key(row.sourceStore, row.group)));
  const recentGroups = groupBy(recent, row => key(row.store, row.group));
  const weeklyGroups = groupBy(week, row => key(row.store, row.group));
  const atWarehouse = [...warehouses].flatMap(([sourceStore, store]) => available.filter(row =>
    row.sourceStore === sourceStore && row.group && row.location && row.location.toLowerCase() !== 'en-display')
    .map(row => ({ ...row, store })));
  const styles = [...groupBy(atWarehouse, row => key(row.store, row.group))].flatMap(([id, rows]) => {
    const recentSales = recentGroups.get(id);
    if (inDisplay.has(id) || !recentSales) return [];
    return [{ row: rows[0], unitsWeek: sum(weeklyGroups.get(id) || []), unitsRecent: sum(recentSales) }];
  }).sort((a, b) => b.unitsWeek - a.unitsWeek || b.unitsRecent - a.unitsRecent);
  const displayMoves = styles.slice(0, 2).map(({ row, unitsWeek, unitsRecent }, i) => ({
    id: `exhibir-${i + 1}`, type: 'exhibir',
    text: `Revisar exhibición en ${row.store}: grupo ${row.group}, ${row.type || row.code}, ${row.size || 'talla sin registrar'} ${row.color}. ` +
      `Movimientos registrados: ${unitsWeek} en la semana y ${unitsRecent} en 30 días. Variante ${row.code} guardada en ${row.sourceStore}, ${row.location}.`,
    brief: `Revisar exhibición en ${row.store}: ${row.type ? `${row.type} ` : ''}${row.code}${row.size ? ` talla ${row.size}` : ''} en ${row.location}. ` +
      `Grupo ${row.group}: ${unitsRecent} ${unitsRecent === 1 ? 'prenda' : 'prendas'} en 30 días.`,
  }));
  const recentTypes = new Set(recent.flatMap(row => (byCode.get(row.code) || []).map(item => key(row.store, item.type))));
  const slow = [...groupBy(display.filter(row => row.type && !recentTypes.has(key(row.sourceStore, row.type))),
    row => key(row.sourceStore, row.type)).values()].map(rows => ({ store: rows[0].sourceStore,
    type: rows[0].type, units: rows.reduce((total, row) => total + row.available, 0) }))
    .sort((a, b) => b.units - a.units);
  const review = slow.slice(0, 2).map(({ store, type, units }, i) => ({ id: `revisar-${i + 1}`, type: 'revisar',
    text: `Revisar display en ${store}: ${type} (${units} en la captura), sin movimientos registrados en 30 días. Confirmar antigüedad antes de rotar.`,
    brief: `Revisar display en ${store}: ${type} (${units} expuestas), sin movimiento registrado en 30 días. Verificar antigüedad.`,
  }));
  const promotion = leadingCategory?.name && leadingCategory.name !== 'Sin categoría válida' ? [{ id: 'publicidad', type: 'publicidad',
    text: `Evaluar una prueba de publicidad para ${leadingCategory.name} (${leadingCategory.units} prendas esta semana) si hay tallas disponibles y margen.` }] : [];
  return { choices: [...displayMoves, ...review, ...promotion], fallback: [displayMoves[0], review[0], promotion[0]].filter(Boolean), slow };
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
  const actions = buildActions(inventory, week.movements, recent.movements,
    categories.find(category => category.name !== 'Sin categoría válida'));
  return { cut, capturedAt: snapshot.capturedAt, week: compare(week, previousWeek),
    month: compare(month, previousMonth, equalMonthDays), rolling30: compare(recent, previousRecent),
    categories, groups, variants, byStore, actions, invalidSales: snapshot.invalidSales || 0, ambiguousPairs: snapshot.ambiguousPairs || 0 };
}

function renderWeeklyReport(report, actions) {
  const { week, month, rolling30, categories, groups, variants, byStore } = report;
  const noMovement = report.actions.slow.slice(0, 2).map(row => `${row.store}: ${row.type} (${row.units})`).join('; ');
  const indicators = [
    categories.length ? `Categorías: ${renderRank(categories)}.` : '',
    groups.length ? `Grupos: ${renderRank(groups)}.` : '',
    variants.length ? `Prendas: ${renderRank(variants)}.` : '',
    noMovement ? `Expuesto en la captura, sin movimiento registrado en 30 días: ${noMovement}.` : '',
    report.invalidSales || report.ambiguousPairs ? `Por revisar: ${report.invalidSales} filas inválidas y ${report.ambiguousPairs} emparejamientos ambiguos.` : '',
  ].filter(Boolean);
  return [
    `📊 Reporte semanal · corte ${report.cut}`, '',
    comparisonText('Semana', week), states(week.current), '',
    comparisonText('Mes al día', month), '', comparisonText('Últimos 30 días', rolling30), '',
    '🏬 Por tienda', ...byStore.map(row => `• ${row.store}: ${row.current ?? 'sin registros'} vs ${row.previous ?? 'sin registros'}`),
    ...(indicators.length ? ['', 'Detalle', ...indicators] : []),
    ...(actions.length ? ['', '📌 Acciones para revisar', actions.map(action => `• ${action.text}`).join('\n\n')] : []),
    '', 'Compra: validar cobertura por talla y plazo de reposición antes de decidir.',
    `Inventario capturado ${dateTime.format(new Date(report.capturedAt))} (Caracas)`,
  ].join('\n');
}

function renderWeeklySummary(report, actions) {
  const { cut, week, month, rolling30, byStore, capturedAt } = report;
  const leader = report.categories.find(row => row.name !== 'Sin categoría válida');
  const action = actions[0];
  return reportSummary({ title: `📊 Reporte semanal · ${cut}`, capturedAt,
    headline: [compactComparison('Prendas esta semana', week), states(week.current)], highlight: action?.brief ?? action?.text,
    context: [byStore.map(row => `${row.store}: ${row.current ?? 'sin registros'} vs ${row.previous ?? 'sin registros'}`).join(' · '),
      leader ? `Lidera ${leader.name} (${leader.units}).` : '',
      compactComparison('Mes al día', month), compactComparison('Últimos 30 días', rolling30)],
  });
}

module.exports = { buildWeeklyReport, renderWeeklyReport, renderWeeklySummary };
