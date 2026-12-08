const businessDateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Caracas', year: 'numeric', month: '2-digit', day: '2-digit',
});

function businessDate(value = new Date()) {
  const parts = Object.fromEntries(businessDateFormat.formatToParts(new Date(value)).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function shiftDate(date, days) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function weekOffset(date) {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
}

module.exports = { businessDate, shiftDate, weekOffset };
