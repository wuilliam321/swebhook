jest.mock('axios', () => ({ default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('../../src/api/sheetsExpenses', () => ({ accessToken: jest.fn().mockResolvedValue('test-token') }));
jest.mock('../../src/api/firebase', () => ({ initializeFirebase: jest.fn() }));

const axios = require('axios').default;
const { initializeFirebase } = require('../../src/api/firebase');
const { lookupCoupon, redeemCoupon } = require('../../src/api/coupons');
const { localDateTime } = require('../../src/coupons');
const { createHash } = require('crypto');
const { COUPONS_SPREADSHEET_ID } = require('../../src/config');
const headers = ['FECHA_CREACION', 'CUPON', 'TIPO', 'VALOR', 'CLIENTE', 'USADO', 'FECHA_USO', 'FECHA_VENCIMIENTO', 'AUTORIZADO_POR'];
let rows;
let claims;
let writeMode;

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(new Date('2026-11-17T15:00:00Z'));
  rows = [headers, ['', 'SDB-OCT26', 'PORCENTAJE', 8, '04165028307', 'NO', '', '28/12/2026', '']];
  claims = new Map(); writeMode = 'success';
  initializeFirebase.mockReturnValue({ ref: key => ({ transaction: async update => {
    const initial = update(null);
    if (initial === undefined) return { committed: false };
    const current = claims.get(key) || null;
    const next = current === null ? initial : update(current);
    if (next === undefined) return { committed: false };
    if (next === null) claims.delete(key); else claims.set(key, next);
    return { committed: true, snapshot: { val: () => next } };
  } }) });
  axios.get.mockImplementation(async url => ({ data: url.includes('/values/') ? { values: structuredClone(rows) }
    : { sheets: [{ properties: { title: 'Cupones', sheetId: 1793037417 } }] } }));
  axios.post.mockImplementation(async (url, body) => {
    if (writeMode === 'fail') throw new Error('timeout');
    const changes = body.requests.map(request => request.updateCells).filter(Boolean);
    for (const change of changes) {
      change.rows[0].values.forEach((cell, index) => {
        const value = cell.userEnteredValue;
        rows[change.start.rowIndex][change.start.columnIndex + index] = value.stringValue ?? value.numberValue;
      });
    }
    if (writeMode === 'timeoutAfterSave') throw new Error('timeout');
    return { data: {} };
  });
});

afterEach(() => jest.useRealTimers());
const lookup = () => lookupCoupon('SDB-OCT26', '04165028307');

test('escribe solo F:G e I y registra fecha venezolana e ID', async () => {
  const expected = await lookup();
  const result = await redeemCoupon(expected, 123);
  expect(result.usedAt).toBe('17/11/2026 11:00:00');
  expect(rows[1][5]).toBe('SI');
  expect(rows[1][6]).toBe(localDateTime(new Date(), 'America/Caracas').serial);
  expect(rows[1][8]).toBe('123');
  expect(rows[1][7]).toBe('28/12/2026');
  expect(rows[1].slice(0, 5)).toEqual(['', 'SDB-OCT26', 'PORCENTAJE', 8, '04165028307']);
  expect(axios.post).toHaveBeenCalledTimes(1);
  expect([...claims.values()][0].status).toBe('saved');
  expect([...claims.values()][0]).toMatchObject({ code: 'SDB-OCT26', phone: '04165028307', userId: '123' });
});

test('dos canjes simultáneos, una sola escritura compartida', async () => {
  const expected = await lookup();
  const results = await Promise.allSettled([redeemCoupon(expected, 123), redeemCoupon(expected, 456)]);
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(axios.post).toHaveBeenCalledTimes(1);
});

test('internacional conserva el + y bloquea doble canje incluso con timeout tras guardar', async () => {
  rows[1][4] = '+51930929572'; writeMode = 'timeoutAfterSave';
  const expected = await lookupCoupon('SDB-OCT26', '+51930929572');
  const results = await Promise.allSettled([redeemCoupon(expected, 123), redeemCoupon(expected, 456)]);
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(axios.post).toHaveBeenCalledTimes(1);
  expect(rows[1][4]).toBe('+51930929572');
  expect(rows[1][5]).toBe('SI');
  expect([...claims.values()][0]).toMatchObject({ phone: '+51930929572', status: 'saved' });
});

test.each(['51930929572', 51930929572, '+51 (930) 929-572'])('mismos cliente y bloqueo con y sin +; Sheets contiene %s', async stored => {
  rows[1][4] = stored; writeMode = 'timeoutAfterSave';
  const bare = await lookupCoupon('SDB-OCT26', '51930929572');
  const prefixed = await lookupCoupon('SDB-OCT26', '+51930929572');
  expect(bare).toEqual(prefixed);
  expect(bare.phone).toBe('+51930929572');
  const results = await Promise.allSettled([redeemCoupon(bare, 123), redeemCoupon(prefixed, 456)]);
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(axios.post).toHaveBeenCalledTimes(1);
  expect(rows[1][4]).toBe(stored);
  expect(rows[1][5]).toBe('SI');
  expect([...claims.values()]).toHaveLength(1);
  expect([...claims.values()][0]).toMatchObject({ phone: '+51930929572', status: 'saved' });
});

test('entrada sin + respeta reserva guardada con la clave internacional anterior', async () => {
  rows[1][4] = '51930929572';
  const key = createHash('sha256').update(JSON.stringify([COUPONS_SPREADSHEET_ID, 'SDB-OCT26', '+51930929572'])).digest('hex');
  claims.set(`7db-adm/couponRedemptions/${key}`, { operationId: 'previous-operation', status: 'saved' });
  const expected = await lookupCoupon('SDB-OCT26', '51930929572');
  await expect(redeemCoupon(expected, 123)).rejects.toThrow('registrado');
  expect(axios.post).not.toHaveBeenCalled();
});

test('mismo código para teléfonos distintos permite ambos canjes', async () => {
  const other = [...rows[1]]; other[4] = '04125028307'; rows.push(other);
  const first = await lookup();
  const second = await lookupCoupon('SDB-OCT26', '04125028307');
  await Promise.all([redeemCoupon(first, 123), redeemCoupon(second, 456)]);
  expect(axios.post).toHaveBeenCalledTimes(2);
  expect(rows.slice(1).map(row => row[5])).toEqual(['SI', 'SI']);
});

test('duplicado introducido antes de confirmar bloquea sin escribir', async () => {
  const expected = await lookup(); rows.push([...rows[1]]);
  await expect(redeemCoupon(expected, 123)).rejects.toThrow('duplicada');
  expect(axios.post).not.toHaveBeenCalled();
  expect(claims.size).toBe(0);
});

test('fallo de lectura antes de escribir libera reserva', async () => {
  const expected = await lookup(); axios.get.mockRejectedValueOnce(new Error('timeout'));
  await expect(redeemCoupon(expected, 123)).rejects.toThrow('timeout');
  expect(axios.post).not.toHaveBeenCalled();
  expect(claims.size).toBe(0);
});

test('cambio de descuento exige nueva confirmación y libera reserva', async () => {
  const expected = await lookup(); rows[1][3] = 12;
  expect(await redeemCoupon(expected, 123)).toMatchObject({ changed: true, coupon: { value: 12 } });
  expect(axios.post).not.toHaveBeenCalled();
  expect(claims.size).toBe(0);
});

test.each([[5, 'SI'], [7, '16/11/2026'], [4, '04125028307']])('revalida cambio en columna %s', async (column, value) => {
  const expected = await lookup(); rows[1][column] = value;
  await expect(redeemCoupon(expected, 123)).rejects.toThrow();
  expect(axios.post).not.toHaveBeenCalled();
  expect(claims.size).toBe(0);
});

test('actualiza ubicación actual si la fila fue movida antes de confirmar', async () => {
  const expected = await lookup(); rows.splice(1, 0, ['', 'SDB-OTHER', 'FIJO', 5, '04125028307', 'NO', '', '28/12/2026']);
  await redeemCoupon(expected, 123);
  expect(rows[1][5]).toBe('NO'); expect(rows[2][5]).toBe('SI');
});

test('timeout tras guardar se verifica sin repetir escritura', async () => {
  const expected = await lookup(); writeMode = 'timeoutAfterSave';
  expect(await redeemCoupon(expected, 123)).toMatchObject({ userId: '123' });
  expect(axios.post).toHaveBeenCalledTimes(1);
  await expect(redeemCoupon(expected, 123)).rejects.toThrow('pendiente');
  expect(axios.post).toHaveBeenCalledTimes(1);
});

test('verificación tras timeout normaliza también código almacenado', async () => {
  rows[1][1] = ' oct26 ';
  const expected = await lookup(); writeMode = 'timeoutAfterSave';
  expect(await redeemCoupon(expected, 123)).toMatchObject({ userId: '123' });
  expect(axios.post).toHaveBeenCalledTimes(1);
});

test('resultado incierto queda bloqueado sin reenvío automático', async () => {
  const expected = await lookup(); writeMode = 'fail';
  await expect(redeemCoupon(expected, 123)).rejects.toThrow('bloqueado');
  await expect(redeemCoupon(expected, 456)).rejects.toThrow('pendiente');
  expect(axios.post).toHaveBeenCalledTimes(1);
  expect([...claims.values()][0].status).toBe('pending');
  expect([...claims.values()][0]).toMatchObject({ code: 'SDB-OCT26', phone: '04165028307', userId: '123' });
});

test('no escribe sin protección distribuida', async () => {
  const expected = await lookup(); initializeFirebase.mockReturnValue(null);
  await expect(redeemCoupon(expected, 123)).rejects.toThrow('doble canje');
  expect(axios.post).not.toHaveBeenCalled();
});

test('finalización no sobrescribe reserva de otra operación', async () => {
  const expected = await lookup();
  const write = axios.post.getMockImplementation();
  axios.post.mockImplementation(async (...args) => {
    const result = await write(...args);
    for (const claim of claims.values()) claim.operationId = 'other-operation';
    return result;
  });
  await redeemCoupon(expected, 123);
  expect(rows[1][5]).toBe('SI');
  expect([...claims.values()][0]).toMatchObject({ operationId: 'other-operation', status: 'pending' });
});

test('liberación no elimina reserva de otra operación', async () => {
  const expected = await lookup();
  axios.get.mockImplementation(async () => {
    for (const claim of claims.values()) claim.operationId = 'other-operation';
    throw new Error('timeout');
  });
  await expect(redeemCoupon(expected, 123)).rejects.toThrow('timeout');
  expect([...claims.values()][0]).toMatchObject({ operationId: 'other-operation', status: 'pending' });
  expect(axios.post).not.toHaveBeenCalled();
});
