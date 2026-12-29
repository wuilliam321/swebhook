const { shiftDate } = require('./dates');
const { days } = require('./inventorySignals');
const { sum, compareRanks } = require('./metrics');
const { number, signed } = require('./format');

const minimumCoverage = 0.85;

function trendLines(period, cut, fields) {
  const lines = [];
  for (const [length, limit] of [[7, 5], [14, 8], [30, 10], [90, 15]]) {
    const from = shiftDate(cut, 1 - length);
    const current = period(from, cut);
    const prior = period(shiftDate(cut, 1 - 2 * length), shiftDate(cut, -length));
    const activeDays = days(current.source);
    const priorDays = days(prior.source);
    const complete = activeDays === length && priorDays === length;
    const comparable = Math.min(activeDays, priorDays) >= length * minimumCoverage;
    const total = sum(current.movements);
    const coverage = `registros ${activeDays}/${length} y ${priorDays}/${length}`;
    const label = complete ? `vs ${length} anteriores` : comparable ?
      'base parcial · ≈ variación estimada por día registrado' : 'base parcial · sin comparación';
    const basis = comparable ? 'Por cambio en unidades' : 'Por volumen';
    lines.push(`${length} días · ${activeDays ? total + ' unidades' : 'sin registros'}\n${coverage} · ${label}\n` +
      `${basis} · directas y apartados. Rotación acumulada sobre lo recibido. Stock actual, causa de caídas sin confirmar.`);
    if (!total && (!comparable || !prior.movements.length)) continue;

    for (const [title, field, detail] of fields) {
      const known = current.movements.filter(field);
      const previous = comparable ? prior.movements.filter(field) : [];
      const ranked = compareRanks(known, previous, field).map(row => ({
        ...row, change: comparable ? row.units - row.prior * activeDays / priorDays : null,
      })).sort((a, b) => Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0) || b.units - a.units);
      const heading = `${title} · ${length} días · ${total} unidades`;
      let section = heading;
      const share = units => total ? `${units} (${number.format(100 * units / total)}%)` : String(units);
      for (const row of ranked.slice(0, limit)) {
        const { name, units, prior: before, change } = row;
        let line = `${name} · ${share(units)}`;
        if (comparable) {
          line += ` vs ${before}`;
          const delta = signed.format(change);
          const percent = before ? signed.format(100 * change / (before * activeDays / priorDays)) + '%' : 'sin ventas en período anterior';
          line += ` · ${complete ? '' : '≈'}${percent} (${delta})`;
        }
        const evidence = detail?.(row, from);
        if (evidence) line += '\n' + evidence;
        if (section.length + line.length > 3000 && section !== heading) {
          lines.push(section);
          section = heading;
        }
        section += (evidence && section !== heading ? '\n\n' : '\n') + line;
      }
      const others = ranked.slice(limit).reduce((count, row) => count + row.units, 0);
      const missing = total - sum(known);
      if (others) section += `\nOtros · ${share(others)}`;
      if (missing) section += `\nSin dato · ${share(missing)}`;
      if (section !== heading) lines.push(section);
    }
  }
  return lines;
}

module.exports = { trendLines };
