const { isSheetError } = require('../api/salesReportSheets');
const { categoryName, groupBy, stores, sum } = require('./metrics');
const { availableStock, onDisplay, storeStock } = require('./displayHistory');
const { signed } = require('./format');

const valid = value => value && !isSheetError(value);
const locationLabel = row => `${row.sourceStore} · ${row.location}`;

function findStoredGroups(snapshot, recent, previous) {
  const { inventory, purchases } = snapshot;
  const eligible = new Set(availableStock(inventory));
  const potentialStock = groupBy(inventory.filter(row => valid(row.group) && row.available !== 0 &&
    ![row.sold, row.reserved, row.removed].includes('SI')), row => row.group);
  const references = new Map((purchases?.references || []).map(row => [row.code, row]));
  const byStore = groupBy(recent.movements, row => row.store);
  const previousByStore = groupBy(previous.movements, row => row.store);

  return stores.map(store => {
    const movements = byStore.get(store) || [];
    const previousMovements = previousByStore.get(store) || [];
    const priorGroups = groupBy(previousMovements, row => row.group);
    const categories = groupBy(movements, row => categoryName(row.parent));
    const priorCategories = groupBy(previousMovements, row => categoryName(row.parent));
    const days = recent.summary.coverage[store];
    const comparable = days > 0 && days === previous.summary.coverage[store] &&
      !recent.summary.startsBeforeRecords && !previous.summary.startsBeforeRecords;
    const candidates = [];
    const unverified = [];

    for (const [group, sales] of groupBy(movements, row => row.group)) {
      const units = sum(sales);
      if (!valid(group) || units <= 0) continue;
      const rows = (potentialStock.get(group) || []).filter(row => [store, null].includes(storeStock(row)));
      if (rows.some(row => eligible.has(row) && onDisplay(row))) continue;
      const held = rows.filter(row => eligible.has(row) && storeStock(row) === store &&
        valid(row.location) && row.location.toLowerCase() !== 'en-display');
      if (!held.length) continue;
      if (rows.length !== held.length) {
        unverified.push(group);
        continue;
      }
      const parents = [...new Set(sales.map(row => categoryName(row.parent)))];
      const parent = parents.length === 1 ? parents[0] : 'Categoría padre por verificar';
      const knownParent = parents.length === 1 && parent !== 'Sin categoría válida';
      const supplierCodes = [...new Set(held.map(row => references.get(row.code)).filter(Boolean)
        .map(row => `${row.supplier} · ${row.reference}`))];
      candidates.push({ group, parent, units, prior: comparable ? sum(priorGroups.get(group) || []) : null,
        categoryUnits: knownParent ? sum(categories.get(parent)) : null,
        categoryPrior: knownParent && comparable ? sum(priorCategories.get(parent) || []) : null,
        available: held.reduce((total, row) => total + row.available, 0),
        sizes: [...new Set(held.map(row => row.size).filter(valid))],
        locations: [...new Set(held.sort((a, b) => Number(b.sourceStore === 'Deposito/Rodeo') -
          Number(a.sourceStore === 'Deposito/Rodeo')).map(locationLabel))], supplierCodes });
    }
    candidates.sort((a, b) => b.units - a.units || b.available - a.available || a.group.localeCompare(b.group, 'es'));
    return { store, candidates, unverified, days };
  });
}

function shortList(values, limit) {
  const excess = values.length - limit;
  return values.slice(0, limit).join(', ') + (excess > 0 ? ` (+${excess})` : '');
}

function renderStoredGroups(groups, detail = false) {
  const lines = groups.flatMap(({ store, candidates, unverified, days }) => {
    const limit = detail ? 2 : 1;
    const lines = candidates.slice(0, limit).map(row => {
      const movement = row.prior === null ? `${row.units} en 30 días (${days}/30 días con registros · base parcial)`
        : `${row.units} vs ${row.prior} en 30 días (${signed.format(row.units - row.prior)})`;
      const label = `• ${store} · Grupo ${row.group} · ${row.parent}\n  ${movement} · saldo guardado: ${row.available}`;
      if (!detail) return `${label}\n  ${shortList(row.locations, 1)}`;
      const sizes = row.sizes.length ? shortList(row.sizes, 4) : 'sin registrar';
      const category = row.categoryPrior === null ? '' : `\n  Categoría padre en la tienda: ${row.categoryUnits} vs ${row.categoryPrior} en 30 días.`;
      const supplier = row.supplierCodes.length ? shortList(row.supplierCodes, 2) : 'sin referencia verificada';
      return `${label}\n  Tallas: ${sizes} · ${shortList(row.locations, 2)}\n  Proveedor: ${supplier}.${category}`;
    });
    if (candidates.length > limit) lines.push(`• ${store} · ${candidates.length - limit} grupos más con stock guardado.`);
    if (unverified.length) lines.push(`• ${store} · Por verificar: ${detail ? shortList(unverified, 3) : `${unverified.length} grupos`}.`);
    if (!lines.length) lines.push(`• ${store} · ${days ? 'Sin grupos confirmados para sacar a piso' : 'Sin registros para evaluar demanda'}.`);
    return lines;
  });
  return ['📦 Inventario · Grupos para sacar a piso', ...lines].join('\n');
}

module.exports = { findStoredGroups, renderStoredGroups };
