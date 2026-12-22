const { groupBy, rank, sum } = require('./metrics');
const { onDisplay, storeStock, warehouseStores } = require('./displayHistory');
const { shiftDate } = require('./dates');
const { isSheetError } = require('../api/salesReportSheets');

const clean = value => value && !isSheetError(value) ? value.trim().toUpperCase() : '';
const size = row => clean(row.size).replace(/^(\d+),(\d+)$/, '$1.$2');
const typeSize = row => clean(row.type) && size(row) && JSON.stringify([clean(row.type), size(row)]);
const validLocation = row => warehouseStores.has(row.sourceStore) && clean(row.location) && clean(row.location) !== 'EN-DISPLAY';
const units = items => items.reduce((total, row) => total + row.available, 0);
const days = rows => new Set(rows.map(row => row.date)).size;

function inventorySignals({ store, stock, local, blocked, week, month, catalog, otherSales, style, recent, references, badOrigin }) {
  const groups = groupBy(local, row => row.group);
  const sales = groupBy(month.movements, row => row.group);
  const hidden = [];
  const trials = [];
  const purchases = [];
  const gaps = [];
  const localBySize = groupBy(local, typeSize);
  const stockBySize = groupBy(stock, typeSize);
  const available = groupBy(stock, style);
  const styles = groupBy(month.movements.filter(row => catalog.get(row.code)?.group === row.group && clean(row.group)),
    row => style({ group: row.group, size: catalog.get(row.code).size }));
  for (const [key, rows] of styles) {
    if (!key || available.has(key) || days(rows) < 2 || blocked.has(rows[0].group)) continue;
    const row = catalog.get(rows[0].code);
    if (row.group !== rows[0].group || !clean(row.type)) continue;
    const ref = references.get(row.code);
    purchases.push({ units: sum(rows), text: `Grupo ${row.group} · ${row.type} ${row.size} · código ${row.code}\n` +
      `${sum(rows)} en ${days(rows)} fechas de los últimos 30 días. Sin saldo disponible confirmado en ambas tiendas.` +
      (ref ? `\n${ref}` : '') + '\nConfirmar reservas, margen y plazo antes de comprar.' });
  }
  for (const [group, rows] of groups) {
    if (!clean(group) || blocked.has(group) || !rows.every(validLocation)) continue;
    const demand = sales.get(group) || [];
    const latest = demand.filter(row => row.date >= recent);
    const priced = rows.filter(row => row.priceStatus === 'defined' && size(row));
    const first = priced[0] || rows[0];
    const title = `Grupo ${group} · ${first.type} · ${units(rows)} guardadas`;
    const evidence = `${sum(latest)} en 7 días · ${sum(demand)} en 30 días`;
    hidden.push({ group, priced: priced.length > 0, units: sum(demand), latest: sum(latest),
      text: [title, evidence, ...rows.map(row => `${row.code} · ${row.size} ${row.color} ×${row.available} · ${row.location}` +
        (row.priceStatus === 'defined' ? '' : ' · confirmar precio'))].join('\n') });
    if (!priced.length || !latest.length || latest.some(row => !size(catalog.get(row.code) || {}))) continue;
    const sizes = rank(latest, row => size(catalog.get(row.code)));
    if (priced.some(row => sizes.some(item => item.name === size(row)))) continue;
    trials.push({ row: first, hidden: true, trial: true, units: sum(latest), frequency: days(latest),
      text: `Probar otras tallas · Grupo ${group} · ${first.type}\n` +
        `En 7 días · ${sizes.map(item => item.name + ' ×' + item.units).join(', ')}. Sin exhibir.\n` +
        priced.map(row => `${row.code} talla ${row.size} · ${row.location}`).join('\n') +
        '\nDemanda de estas otras tallas por confirmar.' });
  }
  const soldBySize = groupBy(week.movements.filter(row => catalog.has(row.code) && catalog.get(row.code).group === row.group), row => typeSize(catalog.get(row.code)));
  const transfers = [];
  for (const [key, rows] of soldBySize) {
    if (!key) continue;
    const [type, label] = JSON.parse(key);
    const here = localBySize.get(key) || [];
    const display = here.filter(onDisplay);
    const evidence = `${type} · talla ${label} · ${sum(rows)} en 7 días · ${units(display)} en piso · ${units(here)} disponibles en tienda y depósito`;
    gaps.push({ units: sum(rows), text: evidence });
    if (here.length || days(rows) < 2) continue;
    const origin = (stockBySize.get(key) || []).filter(row => storeStock(row) !== store &&
      validLocation(row) && row.priceStatus === 'defined' && clean(row.group) && !otherSales.has(style(row)) &&
      !blocked.has(row.group) && !badOrigin.has(JSON.stringify([storeStock(row), row.group])));
    const options = [...groupBy(origin, style).values()].filter(items => units(items) >= 2)
      .sort((a, b) => units(b) - units(a));
    if (!options.length) continue;
    const row = options[0][0];
    transfers.push({ row, units: sum(rows), text: `Prueba por tipo y talla · ${evidence}\n` +
      `Probar una unidad del grupo ${row.group} · código ${row.code} desde ${row.sourceStore} · ${row.location}. ` +
      `Quedarían ${units(options[0]) - 1} en origen. Confirmar color y saldo. Demanda del modelo por verificar.` });
  }
  const descending = (a, b) => b.units - a.units;
  return { hidden: hidden.sort((a, b) => b.latest - a.latest || descending(a, b)), trials: trials.sort(descending),
    transfers: transfers.sort(descending), purchases: purchases.sort(descending), gaps: gaps.sort(descending) };
}

function interannual(snapshot, cut, length) {
  const prior = new Date(cut + 'T00:00:00Z');
  prior.setUTCFullYear(prior.getUTCFullYear() - 1);
  if (prior.toISOString().slice(5, 10) !== cut.slice(5)) return '';
  const to = prior.toISOString().slice(0, 10);
  const from = shiftDate(to, 1 - length);
  const rows = snapshot.sales.filter(row => row.date >= from && row.date <= to);
  if (!rows.length) return '';
  const movements = rows.filter(row => ['Venta Directa', 'Apartado'].includes(row.op));
  return `Hace un año · ${sum(movements)} prendas\n` + ['Rodeo', 'History'].map(store => {
    const records = rows.filter(row => row.store === store);
    return `${store} ${records.length ? sum(movements.filter(row => row.store === store)) : 'sin registros'} (${days(records)} días)`;
  }).join(' · ');
}

module.exports = { inventorySignals, interannual, validLocation, clean, size, days };
