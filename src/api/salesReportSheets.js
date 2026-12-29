const { prepareAging } = require('../reports/aging');
const axios = require('axios').default;
const { accessToken } = require('./sheetsExpenses');

const spreadsheetId = '14emKnCtKU3emEEo1Vpdjyubvqw415JejY6fNK5uSIVk';
const columns = [
  ['Ventas_MASTER!A1:B', ['Codigo', 'Cant']],
  ['Ventas_MASTER!D1:G', ['Fecha', 'Tipo de Operacion', '# Doc', 'Tienda']],
  ['Ventas_MASTER!K1:K', ['Grupo']],
  ['Ventas_MASTER!R1:S', ['Categoria', 'Categoria_Padre']],
  ["'Inventario en Tienda'!A2:A", ['CODIGO']],
  ["'Inventario en Tienda'!C2:D", ['TIPO', 'GRUPO']],
  ["'Inventario en Tienda'!G2:J", ['TALLA', 'COLOR', 'CANTIDAD', 'DISPONIBLE']],
  ["'Inventario en Tienda'!R2:S", ['Vendido', 'Apartado']],
  ["'Inventario en Tienda'!U2:U", ['Tienda']],
  ["'Inventario en Tienda'!Z2:Z", ['Quitado']],
  ["'Inventario en Tienda'!AG2:AG", ['Ubic. Dep.']],
  ['Compras!A2:A', ['CODIGO']],
  ['Compras!M2:N', ['Proveedor', 'Codigo Proveedor']],
  ["'Inventario en Tienda'!M2:N", ['Precio Sugerido BCV', 'Precio Sugerido $']],
  ['CONFIG_INVENTARIO!A1:B5', ['CONFIG', 'VALUE']],
  ['STAGING_INVENTARIO!A1:D', ['CODIGO', 'GRUPO', 'Estado', 'Fecha_Ingreso']],
  ['STAGING_INVENTARIO!F1:G', ['Fecha_Venta', 'Costo_Total_Item']],
  ['STAGING_INVENTARIO!I1:I', ['Tienda']],
  ['STAGING_INVENTARIO!L1:M', ['Categoria', 'Categoria_Padre']],
];

const text = value => String(value ?? '').trim();
const isSheetError = value => /^#(?:N\/A|REF!|VALUE!|ERROR!|DIV\/0!|NUM!|NAME\?|NULL!)/.test(value);

function purchaseReferences(codes, values) {
  const byCode = new Map();
  for (let i = 1; i < codes.length; i++) {
    const code = text(codes[i]?.[0]);
    const [supplier, reference] = (values[i] || []).map(text);
    if (![code, supplier, reference].every(value => value && !isSheetError(value))) continue;
    if (!byCode.has(code)) byCode.set(code, new Map());
    byCode.get(code).set(JSON.stringify([supplier, reference]), { code, supplier, reference });
  }
  const references = [];
  const ambiguousCodes = [];
  for (const [code, matches] of byCode) {
    if (matches.size === 1) references.push(matches.values().next().value);
    else ambiguousCodes.push(code);
  }
  return { references, ambiguousCodes };
}

function pairSameDayApartados(sales) {
  const matches = new Map();
  for (const row of sales) {
    if (!row.doc || !row.store || !['Apartado', 'Retiro Apartado'].includes(row.op)) continue;
    const key = JSON.stringify([row.store, row.doc, row.code, row.date]);
    if (!matches.has(key)) matches.set(key, { apartados: [], retiros: [] });
    const match = matches.get(key);
    (row.op === 'Apartado' ? match.apartados : match.retiros).push(row.row);
  }
  let ambiguousPairs = 0;
  const pairs = new Map();
  for (const { apartados, retiros } of matches.values()) {
    if (!apartados.length || !retiros.length) continue;
    if (apartados.length === 1 && retiros.length === 1) pairs.set(apartados[0], retiros[0]);
    else ambiguousPairs++;
  }
  return { pairs, ambiguousPairs };
}

function prepareSnapshot(valueRanges, capturedAt) {
  if (valueRanges?.length !== columns.length) throw new Error('Google Sheets devolvió columnas incompletas');
  const [codes, events, groups, categories, stockCodes, types, balances, flags, stores, removed, locations, purchaseCodes, purchaseValues, prices, ...agingRanges] =
    valueRanges.map(({ values }, index) => {
      if (JSON.stringify(values?.[0]) !== JSON.stringify(columns[index][1])) {
        if (/^(CONFIG|STAGING)_INVENTARIO!/.test(columns[index][0]) || columns[index][0].startsWith('Compras!') || columns[index][0].endsWith('!M2:N')) return null;
        throw new Error(`Encabezado inesperado en ${columns[index][0]}`);
      }
      return values;
    });
  let invalidSales = 0;
  const sales = codes.slice(1).flatMap(([rawCode, qty], i) => {
    const code = text(rawCode);
    const [serial, rawOp, doc, store] = events[i + 1] ?? [];
    const op = text(rawOp);
    if (!code && !op) return [];
    const date = Number.isInteger(serial) && serial > 0 && serial < 2958466
      ? new Date(Date.UTC(1899, 11, 30 + serial)).toISOString().slice(0, 10) : null;
    if (!code || isSheetError(code) || !date || !Number.isFinite(qty) || !op || isSheetError(op)) {
      invalidSales++;
      return [];
    }
    const [group] = groups[i + 1] ?? [];
    const [category, parent] = categories[i + 1] ?? [];
    return [{ row: i + 2, code, qty, date, op, doc: text(doc), store: text(store),
      group: text(group), category: text(category), parent: text(parent) }];
  });
  const inventory = stockCodes.slice(1).flatMap(([rawCode], i) => {
    const code = text(rawCode);
    if (!code || isSheetError(code)) return [];
    const [type, group] = types[i + 1] ?? [];
    const [size, color, received, available] = balances[i + 1] ?? [];
    const [sold, reserved] = flags[i + 1] ?? [];
    const amounts = [prices?.[i + 1]?.[0], prices?.[i + 1]?.[1]];
    const invalid = amounts.some(value => text(value) && !/sugerido/i.test(value) && (!Number.isFinite(value) || value < 0));
    const priceStatus = !prices || invalid ? 'verify' : amounts.every(value => value > 0) ? 'defined' : 'new';
    return [{ priceStatus, row: i + 3, code, type: text(type), group: text(group), size: text(size), color: text(color),
      received: Number.isInteger(received) && received > 0 ? received : null,
      available: Number.isFinite(available) ? available : null, sold: text(sold), reserved: text(reserved),
      sourceStore: text(stores[i + 1]?.[0]), removed: text(removed[i + 1]?.[0]), location: text(locations[i + 1]?.[0]) }];
  });
  const { pairs, ambiguousPairs } = pairSameDayApartados(sales);
  const aging = prepareAging(inventory, capturedAt, agingRanges);
  return { capturedAt, invalidSales, ambiguousPairs, inventory, aging,
    purchases: purchaseCodes && purchaseValues ? purchaseReferences(purchaseCodes, purchaseValues) : null,
    sales: sales.map(({ row, code, qty, date, op, store, group, category, parent }) => ({
      row, code, qty, date, op, store, group, category, parent, pairedWithdrawalRow: pairs.get(row) ?? null,
    })) };
}

async function readSalesReportSnapshot() {
  const token = await accessToken({ readOnly: true, timeout: 10000 });
  const params = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE', fields: 'valueRanges(values)' });
  for (const [range] of columns) params.append('ranges', range);
  const { data } = await axios.get(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet`, {
    params, headers: { Authorization: `Bearer ${token}` }, timeout: 20000,
  });
  return prepareSnapshot(data.valueRanges, new Date().toISOString());
}

module.exports = { readSalesReportSnapshot, isSheetError };
