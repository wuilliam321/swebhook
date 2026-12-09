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

function compareRanks(current, previous, field) {
  const counts = rows => new Map(rank(rows, field).map(row => [row.name, row.units]));
  const active = counts(current);
  const prior = counts(previous);
  return [...new Set([...active.keys(), ...prior.keys()])].map(name => ({
    name, units: active.get(name) ?? 0, prior: prior.get(name) ?? 0,
  }));
}

function volumeChanges(rows) {
  const ranked = rows.filter(row => row.prior !== null && !['Sin categoría válida', 'Sin grupo'].includes(row.name))
    .map(row => ({ ...row, change: row.units - row.prior })).sort((a, b) => b.change - a.change);
  return { gain: ranked[0]?.change > 0 ? ranked[0] : null, loss: ranked.at(-1)?.change < 0 ? ranked.at(-1) : null };
}

function createPeriods(rows) {
  const earliest = rows.reduce((first, row) => !first || row.date < first ? row.date : first, null);
  return (from, to = from) => {
    const source = rows.filter(row => row.date >= from && row.date <= to);
    const coverage = Object.fromEntries([...groupBy(source.filter(row => row.store), row => row.store)]
      .map(([store, records]) => [store, new Set(records.map(row => row.date)).size]));
    const direct = sum(source.filter(row => row.op === 'Venta Directa' || row.pairedWithdrawalRow));
    const reserve = sum(source.filter(row => row.op === 'Apartado' && !row.pairedWithdrawalRow));
    const movements = source.filter(row => row.op === 'Venta Directa' || row.op === 'Apartado');
    const summary = { from, to, direct, reserve, total: direct + reserve,
      returned: Math.abs(sum(source.filter(row => row.op === 'Devolución'))), coverage,
      startsBeforeRecords: !earliest || from < earliest };
    return { summary, movements, source };
  };
}

function unitsRecorded(period, store) {
  const matches = row => store === undefined || row.store === store;
  return period.source.some(matches) ? sum(period.movements.filter(matches)) : null;
}

function compare({ summary: current }, { summary: previous }, equalDays = true) {
  const coveredStores = Object.keys(current.coverage);
  const sameCoverage = coveredStores.length > 0 && coveredStores.length === Object.keys(previous.coverage).length &&
    coveredStores.every(store => current.coverage[store] === previous.coverage[store]);
  const comparable = equalDays && sameCoverage && !current.startsBeforeRecords && !previous.startsBeforeRecords;
  return { current, previous, comparable,
    percentage: comparable && previous.total ? (current.total - previous.total) * 100 / previous.total : null };
}

function compareRecorded(current, previous, equalDays) {
  const comparison = compare(current, previous, equalDays);
  if (current.source.length && previous.source.length) return comparison;
  return { current: { ...comparison.current, total: unitsRecorded(current) },
    previous: { ...comparison.previous, total: unitsRecorded(previous) }, comparable: false, percentage: null };
}

function compareWeek(current, previous) {
  const coverageSlots = period => new Set(period.source.filter(row => row.store)
    .map(row => JSON.stringify([row.store, weekOffset(row.date)])));
  const active = coverageSlots(current);
  const earlier = coverageSlots(previous);
  return compareRecorded(current, previous, active.size === earlier.size && [...active].every(slot => earlier.has(slot)));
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

module.exports = { stores, categoryName, sum, groupBy, rank, compareRanks, volumeChanges,
  createPeriods, unitsRecorded, compare, compareRecorded, compareWeek, toDatePeriods, rankVariants };
