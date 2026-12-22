const { businessDate } = require('./dates');

const labels = ['Rápido', 'Normal', 'Maduro', 'Lento', 'Crítico'];
const format = new Intl.NumberFormat('es-VE', { maximumFractionDigits: 2 });
const money = new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const serial = date => Date.parse(date) / 86400000 + 25569;
const valid = value => Number.isInteger(value) && value > 0;
const units = items => items.reduce((n, row) => n + row.available, 0);

function percentile(sorted, p) {
  const index = (sorted.length - 1) * p;
  return sorted[Math.floor(index)] + (index % 1) * (sorted[Math.ceil(index)] - sorted[Math.floor(index)]);
}

function prepareAging(inventory, capturedAt, [config, rows, dates, stores, types]) {
  if (!config || !rows || !dates) return null;
  const thresholds = ['P25', 'P50', 'P75', 'P90'].map(key => config.find(row => row[0] === key)?.[1]);
  if (!thresholds.every((value, i) => Number.isFinite(value) && value > 0 && (!i || value >= thresholds[i - 1]))) return null;
  const date = businessDate(capturedAt);
  const today = serial(date);
  const from = serial(`${Number(date.slice(0, 4)) - 1}-01-01`);
  const catalog = new Map();
  const samples = new Map();
  const add = (key, value) => {
    if (!samples.has(key)) samples.set(key, []);
    samples.get(key).push(value);
  };
  let invalidSales = 0;
  for (let i = 1; i < rows.length; i++) {
    const [rawCode, group, state, start] = rows[i];
    const code = String(rawCode ?? '').trim();
    if (!code) continue;
    const [sold, cost] = dates[i] || [];
    const store = stores?.[i]?.[0];
    const [type, parent] = types?.[i] || [];
    catalog.set(code, catalog.has(code) ? null : { group: String(group ?? '').trim(), state, start, cost, parent });
    if (state !== 'VENDIDO') continue;
    if (!valid(sold) || !valid(start) || sold < start || sold > today) {
      invalidSales++;
      continue;
    }
    if (sold < from || sold === start) continue;
    add('all', sold - start);
    if (typeof type === 'string' && type && !type.startsWith('#')) {
      add('type:' + type, sold - start);
      if (store) add(store + ':' + type, sold - start);
    }
    if (typeof parent === 'string' && parent && !parent.startsWith('#')) add('parent:' + parent, sold - start);
  }
  const benchmarks = new Map();
  for (const [key, sample] of samples) {
    if (sample.length < 30) continue;
    sample.sort((a, b) => a - b);
    benchmarks.set(key, { count: sample.length, median: percentile(sample, 0.5), p90: percentile(sample, 0.9) });
  }
  for (const row of inventory) {
    const source = catalog.get(row.code);
    if (!catalog.has(row.code)) continue;
    if (!source || source.group !== row.group) {
      row.checkState = true;
      continue;
    }
    if (source.state !== 'DISPONIBLE' && row.available > 0 && row.sold === 'NO' && row.reserved === 'NO') {
      row.checkState = true;
      continue;
    }
    if (source.state !== 'DISPONIBLE') continue;
    if (Number.isFinite(source.cost) && source.cost > 0) row.cost = source.cost;
    if (valid(source.start) && source.start <= today) {
      row.age = today - source.start;
      row.critical = row.age > thresholds[3];
    }
    if (source.parent) row.parent = source.parent;
  }
  return { date, thresholds, invalidSales, sold: samples.get('all')?.length || 0, benchmarks: Object.fromEntries(benchmarks) };
}

function bucket(age, thresholds) {
  if (!Number.isInteger(age) || age < 0) return 'Sin fecha';
  return labels[thresholds.filter(value => age > value).length];
}

function capital(rows) {
  const priced = rows.filter(row => row.cost > 0);
  const amount = priced.reduce((total, row) => total + row.cost * row.available, 0);
  const missing = units(rows) - units(priced);
  return [priced.length ? '$' + money.format(amount) : '', missing ? `${missing} sin costo` : ''].filter(Boolean).join(' · ');
}

function agingReport(aging, store, local, hidden, sales, history) {
  if (!aging) return { lines: ['Sin umbrales válidos. Revisa CONFIG_INVENTARIO o actualiza la captura.'] };
  const { thresholds, benchmarks } = aging;
  const active = local.filter(row => row.priceStatus === 'defined' && !row.checkState);
  const pending = local.filter(row => row.priceStatus === 'new' && !row.checkState);
  const critical = active.filter(row => row.age > thresholds[3]);
  const hiddenGroups = new Set(hidden.map(item => item.group));
  const hiddenRisk = critical.filter(row => hiddenGroups.has(row.group));
  const lines = [`Antigüedad al ${aging.date} · precio definido\n` +
    [...labels, 'Sin fecha'].map((label, i) => {
      const items = active.filter(row => bucket(row.age, thresholds) === label);
      const start = i ? Math.floor(thresholds[i - 1]) + 1 : 0;
      const limit = i < 4 ? `${start}–${Math.floor(thresholds[i])} d` : i === 4 ? `≥${start} d` : '';
      return `${label}${limit && ' ' + limit} · ${units(items)} prendas${items.length ? ' · ' + capital(items) : ''}`;
    }).join('\n'),
  `${units(pending)} prendas con precio pendiente aparte. Confirmar lanzamiento antes de moverlas.\nCosto estimado por unidad × saldo. Antigüedad desde ingreso, no desde exhibición.`];
  const groups = new Map();
  for (const row of hiddenRisk) {
    if (!groups.has(row.group)) groups.set(row.group, []);
    groups.get(row.group).push(row);
  }
  const summary = `Críticas con precio (≥${Math.floor(thresholds[3]) + 1} días) · ${units(critical)} prendas. En ${groups.size} grupos sin exhibir · ${units(hiddenRisk)}` +
    (hiddenRisk.length ? ` (costo estimado ${capital(hiddenRisk)})` : '');
  lines.push(summary);
  const demandByGroup = new Map();
  const observations = new Map();
  for (const row of sales) demandByGroup.set(row.group, (demandByGroup.get(row.group) || 0) + row.qty);
  for (const day of history) {
    const displayed = day.items.filter(item => item.store === store).map(item => item.group);
    for (const group of new Set(displayed)) observations.set(group, (observations.get(group) || 0) + 1);
  }
  const value = items => items.reduce((n, row) => n + (row.cost || 0) * row.available, 0);
  for (const [group, items] of [...groups].sort((a, b) => value(b[1]) - value(a[1]))) {
    const { type, parent } = items[0];
    const reference = [[store + ':' + type, type + ' en ' + store], ['type:' + type, type], ['parent:' + parent, parent]]
      .find(([key]) => benchmarks[key]);
    const sample = reference && benchmarks[reference[0]];
    const demand = demandByGroup.get(group) || 0;
    const observed = observations.get(group) || 0;
    lines.push([`Grupo ${group} · ${type} · ${units(items)} críticas · ${capital(items)}`,
      `Mayor antigüedad · ${Math.max(...items.map(row => row.age))} días. En 30 días · ${demand} movimientos y ${history.length ? `${observed} de ${history.length} capturas en piso` : 'sin capturas de exhibición'}.`,
      sample && `${reference[1]} · mediana ${format.format(sample.median)} d · P90 ${format.format(sample.p90)} d (${sample.count} vendidos)`,
      demand ? 'Verificar reserva o promoción antes de exhibir un código.' : 'Verificar reserva o promoción antes de rotar.',
      ...items.map(row => `${row.code} · ${row.size} · ${row.sourceStore} · ${row.location}`)].filter(Boolean).join('\n'));
  }
  return { lines, summary };
}

module.exports = { prepareAging, agingReport, bucket };
