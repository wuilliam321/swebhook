const { isSheetError } = require('../api/salesReportSheets');
const { shiftDate, weekOffset } = require('./dates');
const { categoryName, compareRanks, compareWeek, createPeriods, rank, sum, volumeChanges } = require('./metrics');
const { signed } = require('./format');

function weeklySales(snapshot, store, cut, week, previousWeek) {
  const period = createPeriods(snapshot.sales.filter(row => row.store === store));
  const current = period(week.summary.from, cut);
  const previous = period(previousWeek.summary.from, previousWeek.summary.to);
  const { comparable } = compareWeek(current, previous);
  const end = shiftDate(cut, -((weekOffset(cut) + 1) % 7));
  const weeks = [3, 2, 1, 0].map(offset => {
    const last = shiftDate(end, -7 * offset);
    return period(shiftDate(last, -6), last);
  });
  const parent = row => categoryName(row.parent);
  const categories = compareRanks(current.movements, previous.movements, parent);
  const changes = comparable ? volumeChanges(categories) : {};
  const delta = current.summary.total - previous.summary.total;
  const drivers = categories.filter(row => row.units > row.prior && row.name !== 'Sin categoría válida')
    .sort((a, b) => (b.units - b.prior) - (a.units - a.prior)).slice(0, 2);
  const highlights = [];
  if (comparable && drivers.length) {
    const contribution = drivers.reduce((total, row) => total + row.units - row.prior, 0);
    highlights.push(`${drivers.map(row => row.name).join(' y ')} ${drivers.length === 1 ? 'aporta' : 'aportan'} +${contribution} · cambio neto ${signed.format(delta)}.`);
  }
  if (changes.loss) highlights.push(`Baja ${changes.loss.name}: ${changes.loss.units} vs ${changes.loss.prior} (${changes.loss.change}).`);
  const group = row => row.group && !isSheetError(row.group) ? row.group : 'Sin grupo';
  const ranked = rank(current.movements, group);
  const leaders = ranked.filter(row => row.units === ranked[0].units);
  const lead = leaders.length > 3 ? `${leaders.length} grupos empatados con ${leaders[0].units} cada uno` :
    leaders.map(row => `${row.name} (${row.units})`).join(', ');
  const references = new Map((snapshot.purchases?.references || []).map(row => [row.code, `${row.supplier} · ${row.reference}`]));
  const reference = row => references.get(row.code) || 'Sin referencia verificada';
  const describe = field => compareRanks(current.movements, comparable ? previous.movements : [], field)
    .sort((a, b) => b.units - a.units || b.prior - a.prior)
    .map(row => {
      const comparison = comparable ? ` vs ${row.prior} (${signed.format(row.units - row.prior)})` : '';
      return `${row.name} · ${row.units}${comparison}`;
    });
  const groupChanges = comparable ? volumeChanges(compareRanks(current.movements, previous.movements, group)) : {};
  const swings = [groupChanges.gain, groupChanges.loss].filter(Boolean)
    .map(row => `Grupo ${row.name} · ${row.units} vs ${row.prior} (${signed.format(row.change)})`);
  const trends = rank(weeks.flatMap(item => item.movements), parent).map(({ name }) => {
    const series = weeks.map(item => item.movements.filter(row => parent(row) === name));
    const values = series.map(sum);
    let signal = 'cobertura parcial';
    if (weeks.every(item => item.summary.coverage[store] === 7 && !item.summary.startsBeforeRecords)) {
      const [, first, middle, last] = values;
      const repeated = new Set(series.slice(1).flat().map(row => row.date)).size >= 3;
      signal = 'sin dirección sostenida';
      if (first < middle && middle < last && repeated) signal = 'dos alzas seguidas';
      else if (first > middle && middle > last && repeated) signal = 'dos bajas seguidas';
      else if (middle < first && last > middle) signal = 'repunte';
      if (Math.max(...values) <= 2) signal = 'poco volumen';
    }
    return `${name} · ${values.join(' / ')} · ${signal}`;
  });
  const coverage = comparable ? '' : ` · base parcial (${current.summary.coverage[store] || 0} vs ${previous.summary.coverage[store] || 0} días, revisar fechas)`;
  const linked = sum(current.movements.filter(row => references.has(row.code)));
  const notes = trends.filter(line => /repunte|seguidas/.test(line));
  if (comparable && drivers.length) {
    const primary = drivers[0].name;
    notes.sort((a, b) => Number(b.startsWith(primary)) - Number(a.startsWith(primary)));
  }
  return { store, comparable, coverage, highlights, lead, notes,
    sections: [`Semana · ${current.summary.from} a ${cut}${coverage}`,
      ...highlights, ...swings,
      `Cuatro semanas completas hasta ${end} · de antigua a reciente`, ...trends,
      `Categorías · actual${comparable ? ' vs anterior' : ''}`, ...describe(parent),
      `Grupos · ${lead || 'sin movimientos'}`, ...describe(group),
      `Proveedor y referencia · ${linked}/${sum(current.movements)} vinculadas`, ...describe(reference)] };
}

module.exports = { weeklySales };
