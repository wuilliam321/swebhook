const { shiftDate } = require('./dates');
const { createPeriods, groupBy, sum } = require('./metrics');
const { findStoredGroups, priority, moveLabel } = require('./storedGroups');
const { groupCard, shortages, exposure } = require('./weeklyViews');

function periodInventory(snapshot, cut, from, to, history = []) {
  const period = createPeriods(snapshot.sales);
  const recent = period(shiftDate(cut, -29), cut);
  const previous = period(shiftDate(cut, -59), shiftDate(cut, -30));
  const groups = findStoredGroups(snapshot, recent, previous, history.filter(day => day.date >= recent.summary.from && day.date <= cut));
  const selected = period(from, to).movements;
  return groups.map(({ store, cards, days }) => {
    const demand = groupBy(selected.filter(row => row.store === store), row => row.group);
    const active = cards.filter(card => demand.has(card.group) && card.units > 0);
    const moves = active.filter(card => card.move).sort((a, b) => priority(a.move, b.move));
    const gaps = active.filter(card => card.uncertain || card.missing.length);
    const focus = moves.find(card => card.move.match);
    const header = `Demanda del período · stock de la captura\nÚltimos 30 días al ${cut} · ${days || 0} días con registros`;
    const describe = card => `${sum(demand.get(card.group))} en el período · ${groupCard(card)}`;
    return { store,
      suggestion: focus ? `${moveLabel(focus.move)} en ${store} · grupo ${focus.group} ${focus.type} · ${focus.move.code} talla ${focus.move.size || '?'} en ${focus.move.location}. ${focus.move.demand} en 30 días.` : '',
      groups: [header, ...active.map(describe)],
      floor: moves.length ? [header, ...moves.map(describe)] : [],
      shortages: gaps.length ? [header, ...gaps.map(shortages)] : [],
      display: cards.filter(card => card.slow || (card.campaign && demand.has(card.group))).map(exposure),
    };
  });
}

module.exports = { periodInventory };
