const { isSheetError } = require('../api/salesReportSheets');
const { shiftDate, weekOffset } = require('./dates');

const stores = ['Rodeo', 'History'];
const warehouses = new Map([
  ['Deposito/Rodeo', 'Rodeo'], ['Deposito/History', 'History'], ['Mesanina/Rodeo', 'Rodeo'],
]);
const categoryName = value => value && !isSheetError(value) ? value : 'Sin categoría válida';
const key = (...values) => JSON.stringify(values);
const sum = rows => rows.reduce((total, row) => total + row.qty, 0);

function groupBy(rows, field) {
  const groups = new Map();
  for (const row of rows) {
    const group = field(row);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(row);
  }
  return groups;
}

function rank(rows, field) {
  return [...groupBy(rows, field)].map(([name, members]) => ({ name, units: sum(members) }))
    .sort((a, b) => b.units - a.units || a.name.localeCompare(b.name, 'es'));
}

function period(rows, from, to, earliest) {
  const source = rows.filter(row => row.date >= from && row.date <= to);
  const direct = sum(source.filter(row => row.op === 'Venta Directa' || row.pairedWithdrawalRow));
  const reserve = sum(source.filter(row => row.op === 'Apartado' && !row.pairedWithdrawalRow));
  const movements = source.filter(row => row.op === 'Venta Directa' || row.op === 'Apartado');
  const summary = { from, to, direct, reserve, total: direct + reserve,
    returned: Math.abs(sum(source.filter(row => row.op === 'Devolución'))),
    startsBeforeRecords: !earliest || from < earliest };
  return { summary, movements, source };
}

function compare({ summary: current }, { summary: previous }, equalDays = true) {
  const comparable = equalDays && !current.startsBeforeRecords && !previous.startsBeforeRecords;
  return { current, previous, comparable,
    percentage: comparable && previous.total ? (current.total - previous.total) * 100 / previous.total : null };
}

function buildActions(inventory, week, recent, leadingCategory) {
  const byCode = groupBy(inventory, row => row.code);
  const available = inventory.filter(row => byCode.get(row.code).length === 1 && row.available > 0 &&
    row.sold === 'NO' && row.reserved === 'NO' && row.removed === 'NO');
  const display = available.filter(row => stores.includes(row.sourceStore) && row.location.toLowerCase() === 'en-display');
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
  }));
  const recentTypes = new Set(recent.flatMap(row => (byCode.get(row.code) || []).map(item => key(row.store, item.type))));
  const slow = [...groupBy(display.filter(row => row.type && !recentTypes.has(key(row.sourceStore, row.type))),
    row => key(row.sourceStore, row.type)).values()].map(rows => ({ store: rows[0].sourceStore,
    type: rows[0].type, units: rows.reduce((total, row) => total + row.available, 0) }))
    .sort((a, b) => b.units - a.units);
  const review = slow.slice(0, 2).map(({ store, type, units }, i) => ({ id: `revisar-${i + 1}`, type: 'revisar',
    text: `Revisar display en ${store}: ${type} (${units} en la captura), sin movimientos registrados en 30 días. Confirmar antigüedad antes de rotar.` }));
  const promotion = leadingCategory?.name && leadingCategory.name !== 'Sin categoría válida' ? [{ id: 'publicidad', type: 'publicidad',
    text: `Evaluar una prueba de publicidad para ${leadingCategory.name} (${leadingCategory.units} prendas esta semana) si hay tallas disponibles y margen.` }] : [];
  return { choices: [...displayMoves, ...review, ...promotion], fallback: [displayMoves[0], review[0], promotion[0]].filter(Boolean), slow };
}

function buildWeeklyReport(snapshot, cut) {
  const { sales, inventory } = snapshot;
  const earliest = sales.reduce((first, row) => !first || row.date < first ? row.date : first, null);
  const weekStart = shiftDate(cut, -weekOffset(cut));
  const monthStart = `${cut.slice(0, 7)}-01`;
  const previousMonthEnd = shiftDate(monthStart, -1);
  const monthDay = Number(cut.slice(8));
  const previousMonthDay = Math.min(monthDay, Number(previousMonthEnd.slice(8)));
  const previousMonthStart = `${previousMonthEnd.slice(0, 7)}-01`;
  const week = period(sales, weekStart, cut, earliest);
  const previousWeek = period(sales, shiftDate(weekStart, -7), shiftDate(cut, -7), earliest);
  const month = period(sales, monthStart, cut, earliest);
  const previousMonth = period(sales, previousMonthStart, shiftDate(previousMonthStart, previousMonthDay - 1), earliest);
  const recent = period(sales, shiftDate(cut, -29), cut, earliest);
  const previousRecent = period(sales, shiftDate(cut, -59), shiftDate(cut, -30), earliest);
  const categories = rank(week.movements, row => categoryName(row.parent)).slice(0, 3);
  const groups = rank(week.movements.filter(row => row.group && !isSheetError(row.group)), row => row.group).slice(0, 3);
  const variants = rank(week.movements, row => row.code).slice(0, 3).map(ranked => {
    const item = inventory.find(row => row.code === ranked.name);
    return { ...ranked, name: [ranked.name, item?.type, item?.size, item?.color].filter(Boolean).join(' ') };
  });
  const storesInReport = [...new Set([...stores, ...week.source.map(row => row.store), ...previousWeek.source.map(row => row.store)])].filter(Boolean);
  const byStore = storesInReport.map(store => ({ store,
    current: week.source.some(row => row.store === store) ? sum(week.movements.filter(row => row.store === store)) : null,
    previous: previousWeek.source.some(row => row.store === store) ? sum(previousWeek.movements.filter(row => row.store === store)) : null }));
  const actions = buildActions(inventory, week.movements, recent.movements,
    categories.find(category => category.name !== 'Sin categoría válida'));
  return { cut, capturedAt: snapshot.capturedAt, week: compare(week, previousWeek),
    month: compare(month, previousMonth, monthDay === previousMonthDay), rolling30: compare(recent, previousRecent),
    categories, groups, variants, byStore, actions, invalidSales: snapshot.invalidSales || 0, ambiguousPairs: snapshot.ambiguousPairs || 0 };
}

const percent = new Intl.NumberFormat('es-VE', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const dateTime = new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', dateStyle: 'short', timeStyle: 'short' });

function comparisonText(label, { current, previous, percentage, comparable }) {
  const variation = percentage === null ? '' : ` (${percent.format(percentage)}%)`;
  const coverage = comparable ? '' : ' · comparación parcial';
  return `${label} (${current.from} a ${current.to}): ${current.total} frente a ${previous.total}${variation}${coverage}.`;
}

function renderWeeklyReport(report, actions) {
  const { week, month, rolling30, categories, groups, variants, byStore } = report;
  const renderRank = ranked => ranked.map(row => `${row.name} (${row.units})`).join(', ');
  const noMovement = report.actions.slow.slice(0, 2).map(row => `${row.store}: ${row.type} (${row.units})`).join('; ');
  const indicators = [
    categories.length ? `Categorías: ${renderRank(categories)}.` : '',
    groups.length ? `Grupos: ${renderRank(groups)}.` : '',
    variants.length ? `Prendas: ${renderRank(variants)}.` : '',
    noMovement ? `Expuesto en la captura, sin movimiento registrado en 30 días: ${noMovement}.` : '',
    report.invalidSales || report.ambiguousPairs ? `Por revisar: ${report.invalidSales} filas inválidas y ${report.ambiguousPairs} emparejamientos ambiguos.` : '',
  ].filter(Boolean);
  return [
    `Reporte semanal · corte ${report.cut}`,
    `Inventario capturado ${dateTime.format(new Date(report.capturedAt))} (Caracas)`, '',
    comparisonText('Semana', week),
    `Directas: ${week.current.direct} · Apartadas: ${week.current.reserve} · Devoluciones aparte: ${week.current.returned}.`,
    comparisonText('Mes al día', month), comparisonText('Últimos 30 días', rolling30), '',
    `Por tienda: ${byStore.map(row => `${row.store} ${row.current ?? 'sin registros'} vs ${row.previous ?? 'sin registros'}`).join('; ')}.`,
    ...indicators,
    ...(actions.length ? ['', 'Acciones para revisar', ...actions.map(action => `• ${action.text}`)] : []),
    '', 'Compra: validar cobertura por talla y plazo de reposición antes de decidir.',
  ].join('\n');
}

module.exports = { buildWeeklyReport, renderWeeklyReport };
