const fs = require('node:fs/promises');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const { businessDate } = require('./dates');
const { stores, groupBy } = require('./metrics');

const warehouseStores = new Map([
  ['Deposito/Rodeo', 'Rodeo'], ['Deposito/History', 'History'], ['Mesanina/Rodeo', 'Rodeo'],
]);

function availableStock(inventory, byCode = groupBy(inventory, row => row.code)) {
  return inventory.filter(row => byCode.get(row.code).length === 1 && row.available > 0 &&
    row.sold === 'NO' && row.reserved === 'NO' && row.removed === 'NO');
}

function onDisplay(row) {
  return stores.includes(row.sourceStore) && row.location.toLowerCase() === 'en-display';
}

function storeStock(row) {
  return warehouseStores.get(row.sourceStore) ?? (stores.includes(row.sourceStore) ? row.sourceStore : null);
}

function stockAlerts(inventory, movements, byCode = groupBy(inventory, row => row.code)) {
  const key = row => JSON.stringify([row.store, row.code]);
  const demand = groupBy(movements, key);
  const eligible = new Set(availableStock(inventory, byCode));
  return inventory.flatMap(row => {
    const store = storeStock(row);
    if (!store || !row.location || row.removed !== 'NO' || byCode.get(row.code).length !== 1 ||
        !(row.available === 0 || eligible.has(row))) return [];
    const sales = demand.get(key({ store, code: row.code })) ?? [];
    const units = sales.reduce((total, sale) => total + sale.qty, 0);
    const latest = sales.reduce((date, sale) => sale.date > date ? sale.date : date, '');
    return units > row.available ? [{ ...row, store, units, latest }] : [];
  }).sort((a, b) => a.available / a.units - b.available / b.units || b.units - a.units || b.latest.localeCompare(a.latest)).slice(0, 3);
}

async function writeSnapshot(file, value) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify(value), { mode: 0o600 });
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

async function recordDisplayDay(directory, snapshot, refresh) {
  const date = businessDate(snapshot.capturedAt);
  const folder = join(directory, 'display');
  const file = join(folder, `${date}.json`);
  if (!refresh) {
    try {
      await fs.access(file);
      return;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  const items = availableStock(snapshot.inventory).filter(onDisplay).map(({ sourceStore, code, group, type, size, color, available }) => ({
    store: sourceStore, code, group, type, size, color, available,
  }));
  await writeSnapshot(file, { date, items });
}

async function readDisplayDays(directory, from, to) {
  const folder = join(directory, 'display');
  let files;
  try {
    files = await fs.readdir(folder);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const selected = files.filter(name => /^\d{4}-\d{2}-\d{2}\.json$/.test(name) && name.slice(0, 10) >= from && name.slice(0, 10) <= to).sort();
  return Promise.all(selected.map(async name => JSON.parse(await fs.readFile(join(folder, name), 'utf8'))));
}

module.exports = { warehouseStores, availableStock, onDisplay, storeStock, stockAlerts, writeSnapshot, recordDisplayDay, readDisplayDays };
