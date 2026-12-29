const { shiftDate } = require('./dates');
const { days } = require('./inventorySignals');
const { rank, sum, compareRanks, volumeChanges } = require('./metrics');
const { number, signed } = require('./format');

const minimumCoverage = 0.85;

function trendLines(period, cut, fields) {
  const lines = [];
  for (const [length, limit] of [[7, 5], [14, 8], [30, 10], [90, 15]]) {
    const current = period(shiftDate(cut, 1 - length), cut);
    const prior = period(shiftDate(cut, 1 - 2 * length), shiftDate(cut, -length));
    const activeDays = days(current.source);
    const priorDays = days(prior.source);
    const complete = activeDays === length && priorDays === length;
    const comparable = Math.min(activeDays, priorDays) >= length * minimumCoverage;
    const total = sum(current.movements);
    const coverage = `registros ${activeDays}/${length} y ${priorDays}/${length}`;
    const label = complete ? `vs ${length} anteriores` : comparable ?
      'base parcial · ≈ variación estimada por día registrado' : 'base parcial · sin comparación';
    lines.push(`${length} días · ${activeDays ? total + ' unidades' : 'sin registros'}\n${coverage} · ${label}`);
    if (!total) continue;

    for (const [title, field] of fields) {
      const known = current.movements.filter(field);
      const ranked = rank(known, field);
      const previous = comparable ? prior.movements.filter(field) : [];
      const earlier = new Map(rank(previous, field).map(row => [row.name, row.units]));
      const section = [`${title} · ${length} días · ${total} unidades`];
      const share = units => `${units} (${number.format(100 * units / total)}%)`;
      for (const { name, units } of ranked.slice(0, limit)) {
        let line = `${name} · ${share(units)}`;
        if (comparable) {
          const before = earlier.get(name) || 0;
          line += ` vs ${before}`;
          if (before) {
            const change = 100 * (units * priorDays / (before * activeDays) - 1);
            line += ` · ${complete ? '' : '≈'}${signed.format(change)}%`;
          }
        }
        section.push(line);
      }
      const others = ranked.slice(limit).reduce((count, row) => count + row.units, 0);
      const missing = total - sum(known);
      if (others) section.push(`Otros · ${share(others)}`);
      if (missing) section.push(`Sin dato · ${share(missing)}`);
      if (complete && ['Categorías', 'Tipos'].includes(title)) {
        const { gain, loss } = volumeChanges(compareRanks(known, previous, field));
        if (gain) section.push(`Sube ${gain.name} · ${gain.units} vs ${gain.prior}`);
        if (loss) section.push(`Baja ${loss.name} · ${loss.units} vs ${loss.prior}`);
      }
      lines.push(section.join('\n'));
    }
  }
  return lines;
}

module.exports = { trendLines };
