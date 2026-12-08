const { isSheetError } = require('../api/salesReportSheets');
const { shiftDate, weekOffset } = require('./dates');

const stores = ['Rodeo', 'History'];
const categoryName = value => value && !isSheetError(value) ? value : 'Sin categoría válida';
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

function createPeriods(rows) {
  const earliest = rows.reduce((first, row) => !first || row.date < first ? row.date : first, null);
  return (from, to = from) => {
    const source = rows.filter(row => row.date >= from && row.date <= to);
    const direct = sum(source.filter(row => row.op === 'Venta Directa' || row.pairedWithdrawalRow));
    const reserve = sum(source.filter(row => row.op === 'Apartado' && !row.pairedWithdrawalRow));
    const movements = source.filter(row => row.op === 'Venta Directa' || row.op === 'Apartado');
    const summary = { from, to, direct, reserve, total: direct + reserve,
      returned: Math.abs(sum(source.filter(row => row.op === 'Devolución'))),
      startsBeforeRecords: !earliest || from < earliest };
    return { summary, movements, source };
  };
}

function unitsRecorded(period, store) {
  const matches = row => store === undefined || row.store === store;
  return period.source.some(matches) ? sum(period.movements.filter(matches)) : null;
}

function compare({ summary: current }, { summary: previous }, equalDays = true) {
  const comparable = equalDays && !current.startsBeforeRecords && !previous.startsBeforeRecords;
  return { current, previous, comparable,
    percentage: comparable && previous.total ? (current.total - previous.total) * 100 / previous.total : null };
}

function compareRecorded(current, previous, equalDays) {
  const comparison = compare(current, previous, equalDays);
  if (current.source.length && previous.source.length) return comparison;
  return { current: { ...comparison.current, total: unitsRecorded(current) },
    previous: { ...comparison.previous, total: unitsRecorded(previous) }, comparable: false, percentage: null };
}

function toDatePeriods(period, cut) {
  const weekStart = shiftDate(cut, -weekOffset(cut));
  const monthStart = `${cut.slice(0, 7)}-01`;
  const previousMonthEnd = shiftDate(monthStart, -1);
  const monthDay = Number(cut.slice(8));
  const previousMonthDay = Math.min(monthDay, Number(previousMonthEnd.slice(8)));
  const previousMonthStart = `${previousMonthEnd.slice(0, 7)}-01`;
  return {
    week: period(weekStart, cut), previousWeek: period(shiftDate(weekStart, -7), shiftDate(cut, -7)),
    month: period(monthStart, cut), previousMonth: period(previousMonthStart, shiftDate(previousMonthStart, previousMonthDay - 1)),
    equalMonthDays: monthDay === previousMonthDay,
  };
}

function rankVariants(movements, inventory) {
  return rank(movements, row => row.code).slice(0, 3).map(ranked => {
    const item = inventory.find(row => row.code === ranked.name);
    return { ...ranked, name: [ranked.name, item?.type, item?.size, item?.color].filter(Boolean).join(' ') };
  });
}

module.exports = { stores, categoryName, sum, groupBy, rank, createPeriods, unitsRecorded, compare, compareRecorded, toDatePeriods, rankVariants };
