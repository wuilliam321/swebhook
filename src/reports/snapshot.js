const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { readSalesReportSnapshot, isSheetError } = require('../api/salesReportSheets');
const { businessDate } = require('./dates');
const { writeSnapshot, recordDisplayDay, readDisplayDays } = require('./displayHistory');

let pending;
const cacheDirectory = () => process.env.REPORT_CACHE_DIR || join(tmpdir(), '7db-sales-report');

async function readOrRefresh(date, refresh) {
  const directory = cacheDirectory();
  const file = join(directory, 'snapshot.json');
  try {
    const cached = JSON.parse(await fs.readFile(file, 'utf8'));
    if (cached.snapshot?.capturedAt && Array.isArray(cached.snapshot.sales) && Array.isArray(cached.snapshot.inventory)) {
      await recordDisplayDay(directory, cached.snapshot, false);
      if (!refresh && cached.date === date && cached.snapshot.inventory.every(row => 'received' in row)) return cached.snapshot;
    }
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  const snapshot = await readSalesReportSnapshot();
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  await recordDisplayDay(directory, snapshot, true);
  await writeSnapshot(file, { date, snapshot });
  return snapshot;
}

function completeTypes(snapshot) {
  const catalog = new Map();
  for (const row of snapshot.inventory) catalog.set(row.code, catalog.has(row.code) ? null : row);
  const parents = new Map();
  for (const sale of snapshot.sales) {
    if (!sale.parent || isSheetError(sale.parent) || !sale.category || isSheetError(sale.category)) continue;
    const key = JSON.stringify([sale.group, sale.category]);
    if (!parents.has(key)) parents.set(key, sale.parent);
    else if (parents.get(key) !== sale.parent) parents.set(key, null);
  }
  const sales = snapshot.sales.map(row => {
    if (row.category && !isSheetError(row.category)) return row;
    const item = catalog.get(row.code);
    if (!item?.type || isSheetError(item.type) || !row.group || item.group !== row.group) return row;
    const parent = parents.get(JSON.stringify([row.group, item.type]));
    return { ...row, category: item.type, inferredType: true,
      parent: row.parent && !isSheetError(row.parent) ? row.parent : parent || row.parent };
  });
  return { ...snapshot, sales };
}

async function getReportSnapshot(date = businessDate(), refresh = false) {
  while (pending && pending.date !== date) await pending.request.catch(() => {});
  if (!pending) {
    const request = readOrRefresh(date, refresh).then(completeTypes).finally(() => { pending = undefined; });
    pending = { date, request, refresh };
  } else if (refresh && !pending.refresh) {
    await pending.request.catch(() => {});
    return getReportSnapshot(date, true);
  }
  return pending.request;
}

const getDisplayHistory = (from, to) => readDisplayDays(cacheDirectory(), from, to);

module.exports = { completeTypes, getReportSnapshot, getDisplayHistory, cacheDirectory };
