const { isSheetError } = require('../api/salesReportSheets');
const { createPeriods, compareRecorded, compareRanks, categoryName, volumeChanges, groupBy, sum } = require('./metrics');
const { compactComparison, changeLines, signed, number } = require('./format');

const groupName = row => row.group && !isSheetError(row.group) ? row.group : 'Sin grupo';
const parent = row => categoryName(row.parent);

function storeComparison(snapshot, store, comparison, aligned = true) {
  const period = createPeriods(snapshot.sales.filter(row => row.store === store));
  const current = period(comparison.current.from, comparison.current.to);
  const previous = period(comparison.previous.from, comparison.previous.to);
  const local = compareRecorded(current, previous, aligned);
  const rows = current.movements;
  const prior = local.comparable ? previous.movements : [];
  const total = sum(rows);
  const ranked = field => compareRanks(rows, prior, field)
    .sort((a, b) => b.units - a.units || b.prior - a.prior || a.name.localeCompare(b.name, 'es'));
  const categories = ranked(parent);
  const groups = ranked(groupName);
  const changes = local.comparable ? changeLines(volumeChanges(categories)).filter(Boolean) : [];
  const groupChanges = local.comparable ? changeLines(volumeChanges(groups)).filter(Boolean) : [];
  const header = `${local.current.from} a ${local.current.to} vs ${local.previous.from} a ${local.previous.to}\n` +
    `${compactComparison(store, local)} · días con registros ${local.current.coverage[store] || 0} vs ${local.previous.coverage[store] || 0}`;
  const describe = row => {
    const delta = local.comparable ? ` vs ${row.prior} (${signed.format(row.units - row.prior)})` : '';
    const share = total ? ` · ${number.format(row.units * 100 / total)}%` : '';
    return `${row.name} · ${row.units}${delta}${share}`;
  };
  const byGroup = groupBy(rows, groupName);
  const groupLines = groups.map(row => {
    const sales = byGroup.get(row.name) || [];
    const parents = [...new Set(sales.map(parent))];
    const direct = sum(sales.filter(sale => sale.op === 'Venta Directa' || sale.pairedWithdrawalRow));
    const mix = sales.length ? ` · ${parents.join(', ')} · ${direct} directas y ${row.units - direct} apartadas` : '';
    return `Grupo ${describe(row)}${mix}`;
  });
  return { store, period, current, previous, local, header, changes,
    categories: [header, ...changes, ...categories.map(describe)],
    groups: [header, ...groupChanges.map(line => `Grupos · ${line}`), ...groupLines] };
}

module.exports = { storeComparison };
