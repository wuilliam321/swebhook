const percent = new Intl.NumberFormat('es-VE', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const number = new Intl.NumberFormat('es-VE', { maximumFractionDigits: 1 });
const dateTime = new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', dateStyle: 'short', timeStyle: 'short' });

const shortDate = date => `${date.slice(8)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
const renderRank = ranked => ranked.map(row => `${row.name} (${row.units})`).join(', ');
const states = ({ direct, reserve, returned }) => `Directas: ${direct} · Apartadas: ${reserve} · Devoluciones aparte: ${returned}.`;

function comparisonText(label, { current, previous, percentage, comparable }) {
  const variation = percentage === null ? '' : ` (${percent.format(percentage)}%)`;
  const coverage = comparable ? '' : ' · comparación parcial';
  return `${label}: ${current.total ?? 'sin registros'} frente a ${previous.total ?? 'sin registros'}${variation}${coverage}\n` +
    `${shortDate(current.from)}–${shortDate(current.to)} vs ${shortDate(previous.from)}–${shortDate(previous.to)}`;
}

module.exports = { number, dateTime, shortDate, renderRank, states, comparisonText };
