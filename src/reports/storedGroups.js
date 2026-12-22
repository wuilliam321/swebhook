const { validLocation } = require('./inventorySignals');
const { isSheetError } = require('../api/salesReportSheets');
const { categoryName, groupBy, stores, sum } = require('./metrics');
const { availableStock, onDisplay, storeStock } = require('./displayHistory');

const valid = value => value && !isSheetError(value);
const normalizeSize = size => valid(size) ? size.trim().toUpperCase().replace(/^(\d+),(\d+)$/, '$1.$2') : '';
const dates = rows => [...new Set(rows.map(row => row.date))].sort();
const balance = rows => rows.reduce((total, row) => total + row.available, 0);

function priority(a, b) {
  return Number(Boolean(b.match)) - Number(Boolean(a.match)) || b.frequency - a.frequency ||
    b.match - a.match || b.latest.localeCompare(a.latest) ||
    b.demand - a.demand || Number(b.sourceStore === 'Deposito/Rodeo') - Number(a.sourceStore === 'Deposito/Rodeo');
}

function findStoredGroups(snapshot, recent, previous, history = []) {
  const { inventory, purchases } = snapshot;
  const byCode = groupBy(inventory, row => row.code);
  const eligible = new Set(availableStock(inventory, byCode));
  const potential = groupBy(inventory.filter(row => valid(row.group) && row.available !== 0 &&
    ![row.sold, row.reserved, row.removed].includes('SI')), row => row.group);
  const refs = new Map((purchases?.references || []).map(row => [row.code, `${row.supplier} · ${row.reference}`]));
  const sizeOf = sale => {
    const variants = byCode.get(sale.code);
    return variants?.length === 1 && variants[0].group === sale.group ? normalizeSize(variants[0].size) : '';
  };
  return stores.map(store => {
    const movements = recent.movements.filter(row => row.store === store);
    const prior = previous.movements.filter(row => row.store === store);
    const salesByGroup = groupBy(movements, row => row.group);
    const priorGroups = groupBy(prior, row => row.group);
    const categories = groupBy(movements, row => categoryName(row.parent));
    const priorCategories = groupBy(prior, row => categoryName(row.parent));
    const days = recent.summary.coverage[store];
    const comparable = days > 0 && days === previous.summary.coverage[store] &&
      !recent.summary.startsBeforeRecords && !previous.summary.startsBeforeRecords;
    const observations = new Map();
    for (const day of history) {
      for (const group of new Set(day.items.filter(item => item.store === store).map(item => item.group))) {
        if (!observations.has(group)) observations.set(group, []);
        observations.get(group).push(day.date);
      }
    }
    const cards = [];
    const unverified = [];
    const incomplete = movements.some(row => !valid(row.group));
    for (const group of new Set([...salesByGroup.keys(), ...observations.keys(), ...potential.keys()])) {
      if (!valid(group)) continue;
      const sales = salesByGroup.get(group) || [];
      const units = sum(sales);
      const rows = potential.get(group) || [];
      const local = rows.filter(row => storeStock(row) === store);
      const displayed = local.filter(row => eligible.has(row) && onDisplay(row));
      const held = local.filter(row => eligible.has(row) && validLocation(row));
      const observed = observations.get(group) || [];
      if (!units && !displayed.length && !observed.length) continue;
      const uncertain = local.some(row => row.checkState) || sales.some(sale => !byCode.has(sale.code) && !rows.length) || local.length !== displayed.length + held.length || rows.some(row => !storeStock(row));
      if (uncertain && units) unverified.push(group);
      const bySize = groupBy(sales, sizeOf);
      const bySku = groupBy(sales, row => row.code);
      const variants = [...held, ...displayed].map(row => {
        const size = normalizeSize(row.size);
        const exact = bySku.get(row.code);
        const demand = (size && bySize.get(size)) || exact || [];
        const soldDates = dates(demand);
        return { ...row, size, reference: refs.get(row.code), display: onDisplay(row),
          match: exact ? 2 : demand.length ? 1 : 0, frequency: soldDates.length,
          latest: soldDates.at(-1) || '', demand: sum(demand) };
      }).sort(priority);
      const best = !displayed.length && variants.find(row => !row.display && (!row.priceStatus || row.priceStatus === 'defined'));
      const missing = [];
      for (const [size, demand] of bySize) {
        if (!size || variants.some(row => row.size === size)) continue;
        const other = rows.find(row => !row.checkState && eligible.has(row) && storeStock(row) && storeStock(row) !== store &&
          validLocation(row) && (!row.priceStatus || row.priceStatus === 'defined') && normalizeSize(row.size) === size);
        missing.push({ size, units: sum(demand), frequency: dates(demand).length, other });
      }
      const parents = [...new Set(sales.map(row => categoryName(row.parent)))];
      const parent = parents.length === 1 ? parents[0] : 'Categoría por verificar';
      const soldDates = dates(sales);
      const firstSeen = observed[0];
      const followUp = soldDates.find(date => date > firstSeen);
      const candidate = !uncertain && units > 0 && !displayed.length && Boolean(best);
      const move = candidate ? best : undefined;
      const campaign = !uncertain && !move && variants.find(row => row.display && (!row.priceStatus || row.priceStatus === 'defined') && row.size && row.frequency >= 2 && row.available >= 2);
      cards.push({ group, store, parent, units, variants, observed, followUp, uncertain, missing, candidate, move, campaign,
        slow: !incomplete && movements.length > 0 && !units && displayed.length > 0 && observed.length >= 2 && !uncertain,
        type: variants[0]?.type || byCode.get(sales[0]?.code)?.[0]?.type || 'Prenda',
        latest: soldDates.at(-1), frequency: soldDates.length,
        direct: sum(sales.filter(row => row.op === 'Venta Directa' || row.pairedWithdrawalRow)),
        demand: [...bySize].map(([size, items]) => `${size || 'talla desconocida'} ×${sum(items)}`),
        prior: comparable ? sum(priorGroups.get(group) || []) : null,
        categoryUnits: sum(categories.get(parent) || []),
        categoryPrior: comparable && parents.length === 1 && parent !== 'Sin categoría válida' ? sum(priorCategories.get(parent) || []) : null,
        available: balance(held), floor: balance(displayed),
        supplierCodes: [...new Set(variants.map(row => row.reference).filter(Boolean))],
        locations: [...new Set(held.sort((a, b) => Number(b.sourceStore === 'Deposito/Rodeo') -
          Number(a.sourceStore === 'Deposito/Rodeo')).map(row => `${row.sourceStore} · ${row.location}`))] });
    }
    cards.sort((a, b) => b.units - a.units || b.frequency - a.frequency || a.group.localeCompare(b.group, 'es'));
    const candidates = cards.filter(card => card.candidate).sort((a, b) => priority(a.move, b.move));
    return { store, cards, candidates, unverified, days };
  });
}

function moveLabel(row) {
  if (row.critical) return `${row.age} días desde ingreso · verificar reserva o promoción antes de exhibir`;
  if (row.match === 2) return 'Reponer en piso';
  return row.match ? 'Exhibir talla demandada' : 'Probar otra talla o variante';
}

function renderStoredGroups(groups, detail = false) {
  const lines = ['📦 Inventario · Grupos para sacar a piso'];
  for (const { store, candidates, unverified, days } of groups) {
    for (const card of candidates.slice(0, detail ? 2 : 1)) {
      const row = card.move;
      const movement = card.prior === null ? `${card.units} en 30 días (${days}/30 días con registros · base parcial)`
        : `${card.units} vs ${card.prior} en 30 días`;
      lines.push(`• ${store} · Grupo ${card.group} · ${card.parent}\n  ${movement} · saldo guardado: ${card.available}`);
      if (detail) {
        lines.push(`  ${moveLabel(row)} · ${row.code} ${row.size} · ${row.sourceStore} · ${row.location}`,
          `  Proveedor: ${card.supplierCodes.join(', ') || 'sin referencia verificada'}.`);
        if (card.categoryPrior !== null) lines.push(`  Categoría padre en la tienda: ${card.categoryUnits} vs ${card.categoryPrior} en 30 días.`);
      }
    }
    if (unverified.length) lines.push(`• ${store} · Por verificar: ${unverified.slice(0, 3).join(', ')}.`);
    if (!candidates.length) lines.push(`• ${store} · ${days ? 'Sin grupos confirmados' : 'Sin registros para evaluar demanda'}.`);
  }
  return lines.join('\n');
}

module.exports = { findStoredGroups, renderStoredGroups, moveLabel, priority };
