const fs = require('node:fs');
const path = require('node:path');
const { logEvent, errorDetails } = require('./conversations');

const directory = process.env.ATTENDANCE_DATA_DIR;

function store(key, value) {
  if (!directory) return;
  const file = path.join(directory, key);
  try {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (value === undefined) {
      fs.rmSync(file, { force: true });
      return;
    }
    fs.writeFileSync(file + '.tmp', JSON.stringify(value), { mode: 0o600, flush: true });
    fs.renameSync(file + '.tmp', file);
  } catch (error) {
    logEvent('attendance_storage_failed', errorDetails(error));
  }
}

function read(key) {
  if (!directory) return;
  try {
    return JSON.parse(fs.readFileSync(path.join(directory, key), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') logEvent('attendance_read_failed', errorDetails(error));
  }
}

function pendingConfirmations() {
  if (!directory || !fs.existsSync(directory)) return [];
  return fs.readdirSync(directory).filter(key => /^confirmation-[a-f0-9]+$/.test(key)).map(read).filter(Boolean);
}

function cacheList(key, load, timeoutMs = 15000) {
  let cached;
  let request;
  let fallback = read(key);
  if (!Array.isArray(fallback) || !fallback.every(item => typeof item === 'string')) fallback = undefined;

  async function refresh(arg) {
    const start = Date.now();
    let timer;
    try {
      const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Cache timeout')), timeoutMs);
      });
      const values = await Promise.race([load(arg), deadline]);
      if (!values.length && key === 'employees') throw new Error('Lista de empleados vacía');
      cached = Object.freeze(values);
      store(key, cached);
      logEvent('attendance_cache_loaded', { key, count: cached.length, durationMs: Date.now() - start });
      return cached;
    } catch (error) {
      logEvent('attendance_cache_failed', { key, fallback: !!fallback, ...errorDetails(error) });
      throw Object.assign(new Error('No se pudo cargar la lista', { cause: error }), { attendanceList: key });
    } finally {
      clearTimeout(timer);
    }
  }

  function warm(arg) {
    if (cached) return cached;
    request ||= refresh(arg).finally(() => { request = undefined; });
    return request;
  }

  async function get(arg) {
    if (cached) return cached;
    const loading = warm(arg);
    if (!fallback) return loading;
    loading.catch(() => {});
    return fallback;
  }
  get.warm = warm;
  return get;
}

module.exports = { cacheList, store, pendingConfirmations };
