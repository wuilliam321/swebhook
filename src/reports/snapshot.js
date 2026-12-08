const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { readSalesReportSnapshot } = require('../api/salesReportSheets');
const { businessDate } = require('./dates');

let pending;

async function readOrRefresh(date, refresh) {
  const directory = process.env.REPORT_CACHE_DIR || join(tmpdir(), '7db-sales-report');
  const file = join(directory, 'snapshot.json');
  if (!refresh) {
    try {
      const cached = JSON.parse(await fs.readFile(file, 'utf8'));
      if (cached.date === date && cached.snapshot?.capturedAt &&
          Array.isArray(cached.snapshot.sales) && Array.isArray(cached.snapshot.inventory)) return cached.snapshot;
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
  }
  const snapshot = await readSalesReportSnapshot();
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = join(directory, `${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, JSON.stringify({ date, snapshot }), { mode: 0o600 });
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true });
  }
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

module.exports = { getReportSnapshot };
