const fs = require('node:fs/promises');
const { join } = require('node:path');
const { cacheDirectory } = require('./snapshot');
const { writeSnapshot } = require('./displayHistory');
const { businessDate, shiftDate } = require('./dates');
const { createPeriods, sum } = require('./metrics');
const { logEvent, errorDetails } = require('../conversations');

let queue = Promise.resolve();
const file = () => join(cacheDirectory(), 'recommendations.json');

async function readRecommendations() {
  try {
    return JSON.parse(await fs.readFile(file(), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') logEvent('recommendation_read_failed', errorDetails(error));
    return [];
  }
}

function recordRecommendations(capturedAt, items) {
  if (!items.length) return;
  const date = businessDate(capturedAt);
  queue = queue.then(async () => {
    const saved = (await readRecommendations()).filter(row => row.date >= shiftDate(date, -29));
    for (const { store, code, group, size } of items) {
      if (!saved.some(row => row.store === store && row.code === code)) saved.push({ date, store, code, group, size });
    }
    await fs.mkdir(cacheDirectory(), { recursive: true, mode: 0o700 });
    await writeSnapshot(file(), saved);
  }).catch(error => logEvent('recommendation_write_failed', errorDetails(error)));
  return queue;
}

function followUp(saved, store, cut, history, sales) {
  const period = createPeriods(sales.filter(row => row.store === store));
  return saved.filter(row => row.store === store && row.date >= shiftDate(cut, -29) && row.date < cut).map(row => {
    const first = history.find(day => day.date > row.date && day.date <= cut &&
      day.items.some(item => item.store === store && item.code === row.code && item.group === row.group));
    const label = `Grupo ${row.group} · código ${row.code} · ${row.size} · sugerido ${row.date}`;
    if (!first) return label + '\nSin captura posterior en piso.';
    const sold = period(shiftDate(first.date, 1), cut).movements.filter(item => item.code === row.code && item.group === row.group);
    const earliest = sold.map(item => item.date).sort()[0];
    const delay = earliest && (Date.parse(earliest) - Date.parse(first.date)) / 86400000;
    return `${label}\nEn piso el ${first.date}. ` + (earliest ?
      `Prendas posteriores · ${sum(sold)}. Días hasta el primer movimiento · ${delay}.` : 'Sin movimiento posterior registrado.');
  });
}

module.exports = { followUp, recordRecommendations, readRecommendations };
