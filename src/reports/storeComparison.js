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
    const types = [...new Set(sales.map(row => row.category).filter(value => value && !isSheetError(value)))];
    const direct = sum(sales.filter(sale => sale.op === 'Venta Directa' || sale.pairedWithdrawalRow));
    const mix = sales.length ? ` · ${[...parents, ...types].join(' · ')} · ${direct} directas y ${row.units - direct} apartadas` : '';
    return `Grupo ${describe(row)}${mix}`;
  });
  return { store, period, current, previous, local, header, changes,
    categories: [header, ...changes, ...categories.map(describe)],
    groups: [header, ...groupChanges.map(line => `Grupos · ${line}`), ...groupLines] };
}

function supplierLines(snapshot, shop) {
  const links = new Map((snapshot.purchases?.references || []).map(row => [row.code, row]));
  const linked = shop.current.movements.filter(row => links.has(row.code));
  const previous = shop.previous.movements.filter(row => links.has(row.code));
  const pair = row => {
    const { supplier, reference } = links.get(row.code);
    return JSON.stringify([supplier, reference]);
  };
  const current = groupBy(linked, pair);
  const prior = groupBy(previous, pair);
  const comparable = shop.local.comparable && linked.length === shop.current.movements.length &&
    previous.length === shop.previous.movements.length;
  const coverage = `${sum(linked)}/${sum(shop.current.movements)} prendas vinculadas a Compras`;
  const references = [...new Set([...current.keys(), ...(comparable ? prior.keys() : [])])].map(key => {
    const rows = current.get(key) || [];
    const months = new Set(rows.map(row => row.date.slice(0, 7))).size;
    const groups = [...new Set(rows.map(groupName))];
    const units = sum(rows);
    const comparison = comparable ? ` vs ${sum(prior.get(key) || [])}` : '';
    const text = `${JSON.parse(key).join(' · ')} · ${units}${comparison} · ${months} mes(es)`;
    return { units, months, text: groups.length ? `${text}\nGrupos · ${groups.join(', ')}` : text };
  }).sort((a, b) => b.months - a.months || b.units - a.units);
  return [shop.header, coverage, comparable ? '' : 'Comparación de referencias pendiente por cobertura.',
    ...references.map(item => item.text)];
}

module.exports = { storeComparison, supplierLines };
