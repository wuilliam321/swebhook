const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { readSalesReportSnapshot } = require('../api/salesReportSheets');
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
      if (!refresh && cached.date === date) return cached.snapshot;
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

async function getReportSnapshot(date = businessDate(), refresh = false) {
  while (pending && pending.date !== date) await pending.request.catch(() => {});
  if (!pending) {
    const request = readOrRefresh(date, refresh).finally(() => { pending = undefined; });
    pending = { date, request, refresh };
  } else if (refresh && !pending.refresh) {
    await pending.request.catch(() => {});
    return getReportSnapshot(date, true);
  }
  return pending.request;
}

const getDisplayHistory = (from, to) => readDisplayDays(cacheDirectory(), from, to);

module.exports = { getReportSnapshot, getDisplayHistory, cacheDirectory };
