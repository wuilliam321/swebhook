const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

jest.mock('../../src/api/telegram', () => ({ sendAttendanceResult: jest.fn() }));
jest.mock('../../src/config', () => ({ BOT_TOKENS: { default: '123:test' } }));

const previous = process.env.ATTENDANCE_DATA_DIR;
let directory;

beforeEach(() => {
  jest.resetModules();
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'attendance-'));
  process.env.ATTENDANCE_DATA_DIR = directory;
});

afterEach(() => {
  jest.useRealTimers();
  if (previous === undefined) delete process.env.ATTENDANCE_DATA_DIR;
  else process.env.ATTENDANCE_DATA_DIR = previous;
  fs.rmSync(directory, { recursive: true, force: true });
});

test('empleados se consultan una vez hasta reiniciar y la copia local responde durante la recarga', async () => {
  const { cacheList } = require('../../src/attendanceStorage');
  const load = jest.fn().mockResolvedValue(['Ana']);
  const employees = cacheList('employees', load);
  await Promise.all([employees(), employees()]);
  jest.useFakeTimers();
  jest.advanceTimersByTime(365 * 86400000);
  expect(await employees()).toEqual(['Ana']);
  expect(load).toHaveBeenCalledTimes(1);
  let finish;
  const afterRestart = cacheList('employees', () => new Promise(resolve => { finish = resolve; }));
  expect(await afterRestart()).toEqual(['Ana']);
  finish(['Ana', 'María']);
  await jest.advanceTimersByTimeAsync(1);
  expect(await afterRestart()).toEqual(['Ana', 'María']);
  const offline = cacheList('employees', async () => { throw new Error('offline'); });
  expect(await offline()).toEqual(['Ana', 'María']);
});

test('una caída al iniciar no se guarda como lista vacía', async () => {
  const { cacheList } = require('../../src/attendanceStorage');
  const load = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([]);
  const reminders = cacheList('reminders', load);
  await expect(reminders()).rejects.toMatchObject({ attendanceList: 'reminders' });
  expect(await reminders()).toEqual([]);
  expect(await reminders()).toEqual([]);
  expect(load).toHaveBeenCalledTimes(2);
});

test('reinicio recupera confirmación pendiente sin guardar el token ni repetir la asistencia', async () => {
  jest.useFakeTimers();
  const telegram = require('../../src/api/telegram');
  const { confirmAttendance } = require('../../src/attendanceConfirmations');
  telegram.sendAttendanceResult.mockRejectedValueOnce(new Error('offline'));
  confirmAttendance({ operationId: 'abcd', chatId: 1, attendanceMessageId: 5, attendanceSummary: 'Guardado' }, {}, '123:test');
  await jest.advanceTimersByTimeAsync(1);
  expect(fs.readFileSync(path.join(directory, 'confirmation-abcd'), 'utf8')).not.toContain('123:test');
  jest.clearAllTimers();
  jest.resetModules();
  const restored = require('../../src/api/telegram');
  const { resumeConfirmations } = require('../../src/attendanceConfirmations');
  resumeConfirmations();
  await jest.advanceTimersByTimeAsync(1);
  expect(restored.sendAttendanceResult).toHaveBeenCalledWith(1, 'Guardado', '123:test', 5);
  expect(fs.readdirSync(directory)).toEqual([]);
});
