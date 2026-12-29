const { clean, size, validLocation, days } = require('./inventorySignals');
const { storeStock, onDisplay } = require('./displayHistory');
const { groupBy, sum } = require('./metrics');
const { number, shortDate } = require('./format');

const groupName = row => clean(row.group);
const typeColor = row => clean(row?.type) && clean(row?.color) && `${clean(row.type)} · ${clean(row.color)}`;
const balance = rows => rows.reduce((total, row) => total + row.available, 0);

function saleHistory(events, cut) {
  const paired = new Set(events.map(row => row.pairedWithdrawalRow).filter(Boolean));
  const sales = events.filter(row => row.op === 'Venta Directa' || row.pairedWithdrawalRow ||
    (row.op === 'Retiro Apartado' && !paired.has(row.row)));
  const returned = events.filter(row => row.op === 'Devolución').reduce((total, row) => total + Math.abs(row.qty), 0);
  const sold = sum(sales) - returned;
  const first = sales.filter(row => row.qty > 0).reduce((date, row) => row.date < date ? row.date : date, cut);
  const elapsed = 1 + (Date.parse(cut) - Date.parse(first)) / 86400000;
  return { sold, first, elapsed, saleDays: days(sales.filter(row => row.qty > 0)) };
}

function trendInventory({ snapshot, store, cut, catalog, stock, references, history }) {
  const local = snapshot.inventory.filter(row => storeStock(row) === store);
  const events = snapshot.sales.filter(row => row.store === store && row.date <= cut);
  const usable = new Set(stock.filter(row => !row.checkState));
  const reference = row => references.get(row.code);
  const groups = groupBy(local, groupName);
  const byReference = groupBy(local, reference);
  const byTypeColor = groupBy(local, typeColor);
  const salesByGroup = groupBy(events, groupName);
  const salesByReference = groupBy(events, reference);
  const displayed = new Set(local.filter(row => usable.has(row) && onDisplay(row)).map(groupName));
  const canDisplay = row => usable.has(row) && groupName(row) && !displayed.has(groupName(row)) &&
    validLocation(row) && row.priceStatus === 'defined';
  const exposure = history.map(day => ({
    date: day.date, groups: new Set(day.items.filter(item => item.store === store).map(groupName)),
  }));

  function profile(items, records) {
    const available = items.filter(row => usable.has(row));
    const { sold, first, elapsed, saleDays } = saleHistory(records, cut);
    const received = items.reduce((total, row) => total + row.received, 0);
    const byCode = groupBy(records, row => row.code);
    const reliable = items.length > 0 && items.every(row => {
      if (!catalog.has(row.code) || row.checkState || row.removed !== 'NO' ||
          !(row.received > 0) || !Number.isFinite(row.available) || row.available < 0) return false;
      const net = saleHistory(byCode.get(row.code) || [], cut).sold;
      return net >= 0 && net + row.available <= row.received;
    }) && records.every(row => {
      const item = catalog.get(row.code);
      return item && storeStock(item) === store && groupName(item) === groupName(row);
    });
    const exhausted = reliable && sold === received && items.every(row => row.available === 0 && row.reserved === 'NO');
    const rotation = reliable ? `${sold}/${received} vendidas (${number.format(100 * sold / received)}%)` : '';
    const speed = sold > 0 && reliable ? `${sold / elapsed < 0.05 ? '<0,1' : number.format(sold / elapsed)} vendidas/día desde ${shortDate(first)}` : '';
    return { available, exhausted, rotation, speed, saleDays };
  }

  function group({ name, change, units }, from) {
    const items = groups.get(name);
    if (!items) return 'Sin inventario local vinculado';
    const records = salesByGroup.get(name) || [];
    const { available, exhausted, rotation, speed, saleDays } = profile(items, records);
    const product = items[0];
    const ref = reference(product);
    const similar = typeColor(product);
    const visible = displayed.has(name);
    const snapshots = exposure.filter(day => day.date >= from && day.date <= cut);
    const seen = snapshots.filter(day => day.groups.has(name)).length;
    const status = available.length ? `${balance(available)} disponibles · ${visible ? 'en piso' : 'guardado'}` :
      exhausted ? 'agotado' : 'sin saldo confirmado';
    const facts = [similar, ref, status, rotation, speed];
    if (exhausted && ref) {
      const rest = byReference.get(ref).filter(row => usable.has(row));
      if (rest.length) facts.push(`${balance(rest)} disponibles en otros colores`);
    }
    if (snapshots.length) facts.push(`en piso en ${seen}/${snapshots.length} capturas`);
    const currentSizes = new Set(available.map(size));
    const missingSizes = new Set(records.filter(row => row.op === 'Venta Directa' || row.op === 'Apartado')
        .map(row => size(catalog.get(row.code) || {})).filter(label => label && !currentSizes.has(label)));
    if (change < 0 && available.length && missingSizes.size) facts.push(`tallas con demanda histórica sin saldo · ${[...missingSizes].join(', ')}`);
    const candidate = available.find(canDisplay);
    let action;
    if (candidate) {
      action = `Sacar ${candidate.code} · talla ${size(candidate) || '?'} · ${candidate.location}`;
    } else if (available.length && !visible) {
      action = 'Verificar ubicación y precio antes de sacar';
    } else if (visible && change < 0) {
      action = snapshots.length >= 2 && seen === snapshots.length && !missingSizes.size ?
        'Posible menor interés. Revisar tallas antes de reponer' : 'Revisar tallas y exposición antes de reponer';
    } else if (exhausted) {
      const alternative = (similar && byTypeColor.get(similar).find(canDisplay)) ||
        (ref && byReference.get(ref).find(canDisplay));
      const elsewhere = stock.find(row => usable.has(row) && storeStock(row) && storeStock(row) !== store &&
        (groupName(row) === name || (similar && typeColor(row) === similar)));
      if (alternative) {
        action = `Probar grupo ${alternative.group} · ${alternative.color} · ${alternative.location}`;
      } else if (elsewhere) {
        action = `Evaluar traslado de ${elsewhere.group} desde ${storeStock(elsewhere)}`;
      } else if (similar && byTypeColor.get(similar).some(row => usable.has(row))) {
        action = 'Revisar opciones del mismo tipo y color en tienda';
      } else if (similar && saleDays >= 2) {
        action = `Evaluar compra similar · ${similar}`;
      }
    } else if (!available.length) {
      action = 'Verificar saldo, apartados y traslados';
    } else if (change > 0 && units > balance(available)) {
      action = 'Revisar cobertura antes de reponer';
    }
    return [facts.filter(Boolean).join(' · '), action].filter(Boolean).join('\n');
  }

  function referenceDetail({ name }) {
    const items = byReference.get(name);
    if (!items) return 'Sin inventario local vinculado';
    const { exhausted, rotation, speed } = profile(items, salesByReference.get(name) || []);
    const colors = [...groupBy(items, groupName)].map(([group, rows]) => {
      const stock = rows.filter(row => usable.has(row));
      const color = rows[0].color || group;
      if (stock.length) return `${color} ×${balance(stock)} ${displayed.has(group) ? 'en piso' : 'guardado'}`;
      const state = profile(rows, salesByGroup.get(group) || []);
      return `${color} ${state.exhausted ? 'agotado' : 'sin saldo confirmado'}`;
    });
    const status = exhausted ? 'referencia agotada' : colors.slice(0, 4).join(', ') || 'sin saldo confirmado';
    return [rotation, speed, status, !exhausted && colors.length > 4 && `+${colors.length - 4} grupos`].filter(Boolean).join(' · ');
  }

  function similar({ name, change }) {
    const rows = (byTypeColor.get(name) || []).filter(row => usable.has(row));
    if (!rows.length) return 'Sin saldo local confirmado';
    const candidate = rows.find(canDisplay);
    const suggestion = candidate && change > 0 ? ` · probar grupo ${candidate.group} · ${candidate.location}` : '';
    return `${balance(rows)} disponibles${suggestion}`;
  }

  return { group, reference: referenceDetail, similar };
}

module.exports = { trendInventory, typeColor };
