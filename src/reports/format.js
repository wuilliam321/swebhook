const percent = new Intl.NumberFormat('es-VE', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const number = new Intl.NumberFormat('es-VE', { maximumFractionDigits: 1 });
const signed = new Intl.NumberFormat('es-VE', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const dateTime = new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', dateStyle: 'short', timeStyle: 'short' });

const shortDate = date => `${date.slice(8)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
const renderRank = ranked => ranked.map(row => `${row.name} (${row.units})`).join(', ');
const states = ({ direct, reserve, returned }) => `Directas: ${direct} · Apartadas: ${reserve} · Devoluciones aparte: ${returned}.`;
const movementChange = row => `${row.name}: ${number.format(row.units)} vs ${number.format(row.prior)} (${signed.format(row.change)})`;

function changeLines({ gain, loss }) {
  return [gain ? `Sube ${movementChange(gain)}.` : '', loss ? `Baja ${movementChange(loss)}.` : ''];
}

function comparisonText(label, { current, previous, percentage, comparable }) {
  const variation = percentage === null ? '' : ` (${percent.format(percentage)}%)`;
  const coverage = comparable ? '' : ' · comparación parcial';
  return `${label}: ${current.total ?? 'sin registros'} frente a ${previous.total ?? 'sin registros'}${variation}${coverage}\n` +
    `${shortDate(current.from)}–${shortDate(current.to)} vs ${shortDate(previous.from)}–${shortDate(previous.to)}\n` +
    `Días con registros: ${Object.keys({ ...current.coverage, ...previous.coverage })
      .map(store => `${store} ${current.coverage[store] ?? 'sin registros'} vs ${previous.coverage[store] ?? 'sin registros'}`).join(' · ') || 'ninguno'}.`;
}

function compactComparison(label, { current, previous, comparable }) {
  const units = value => value === null ? 'sin registros' : number.format(value);
  const change = comparable && current.total !== null && previous.total !== null
    ? ` (${signed.format(current.total - previous.total)})` : '';
  return `${label}: ${units(current.total)} vs ${units(previous.total)}${change}${comparable ? '' : ' · base parcial'}`;
}

function reportSummary({ title, headline, highlight, context, capturedAt }) {
  return [title, headline.filter(Boolean).join('\n'), highlight ? `📌 ${highlight}` : '',
    context.filter(Boolean).join('\n'), `Captura ${dateTime.format(new Date(capturedAt))} (Caracas)`].filter(Boolean).join('\n\n');
}

module.exports = { number, signed, dateTime, shortDate, renderRank, states, movementChange, changeLines, comparisonText, compactComparison, reportSummary };
