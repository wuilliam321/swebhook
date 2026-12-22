const { reportViews } = require('./reportViews');
const { moveLabel } = require('./storedGroups');

function groupCard(card) {
  const lines = [`${card.store} · Grupo ${card.group} · ${card.type} · ${card.parent}`,
    `30 días · ${card.direct} directas y ${card.units - card.direct} apartadas${card.prior === null ? ' · base parcial' : ` · antes ${card.prior}`}`];
  if (card.units) lines.push(`${card.demand.join(', ')} · última ${card.latest}`);
  if (card.uncertain) lines.push('Verificar ubicación o saldo antes de actuar.');
  else lines.push(`Piso ${card.floor} · guardado ${card.available}`);
  if (card.move) {
    const suggested = new Map();
    for (const row of card.variants) {
      if (!row.display && (!row.priceStatus || row.priceStatus === 'defined') && row.match && !suggested.has(row.size) && (!card.floor || row === card.move)) suggested.set(row.size, `${row.code} ${row.size}`);
    }
    lines.push(`${moveLabel(card.move)} · ${[...suggested.values()].join(', ') || `${card.move.code} ${card.move.size}`}`);
  }
  for (const row of card.variants) {
    lines.push(`• ${row.code} ${row.size || '?'} ${row.color} ×${row.available} · ${row.sourceStore} / ${row.location}${row.reference ? ` · ${row.reference}` : ''}`);
  }
  return lines.join('\n');
}

function shortages(card) {
  if (card.uncertain) return `Grupo ${card.group} · verificar ubicación y saldo.`;
  return card.missing.map(({ size, units, frequency, other }) => {
    let action = 'Observar antes de comprar.';
    if (other) action = `Verificar traslado de ${other.code} desde ${other.sourceStore} / ${other.location}.`;
    else if (frequency >= 2) action = 'Revisar compra tras confirmar reservas, depósitos, otras tiendas, plazo, costo y presupuesto.';
    const remaining = [...new Set(card.variants.map(row => row.size).filter(Boolean))];
    return `${card.store} · ${card.group} ${card.type} · falta ${size}\n${units} en ${frequency === 1 ? 'una fecha' : `${frequency} fechas`} · ${remaining.length ? `quedan ${remaining.join(', ')}` : 'sin tallas confirmadas'}. ${action}`;
  }).join('\n');
}

function exposure(card) {
  const first = card.observed[0];
  const lines = [`${card.store} · ${card.group} ${card.type} · ${card.floor} en piso`];
  if (card.uncertain) lines.push('Verificar ubicación y saldo.');
  if (first) lines.push(`${card.observed.length} capturas en piso desde ${first}.`,
    card.followUp ? `Primer movimiento posterior registrado: ${card.followUp}.` : 'Seguimiento pendiente de movimiento posterior.');
  if (card.slow) lines.push('Sin movimiento registrado en 30 días. Verificar antigüedad y probar rotación.');
  if (card.campaign) lines.push(`Evaluar pauta · ${card.campaign.code} talla ${card.campaign.size}, ${card.campaign.available} en piso y demanda en ${card.campaign.frequency} fechas. Confirmar margen.`);
  return lines.join('\n');
}

function weeklyViews(report, summary, detail, types) {
  const sections = { ...(types && { 'Categorías y tipos': types }), Ventas: [], Grupos: [], 'Sacar a piso': [], Faltantes: [], 'Exhibición y pauta': [] };
  report.storedGroups.forEach(({ store, cards, candidates, days }, index) => {
    const sales = report.analysis[index];
    const header = `${store} · ${days || 0}/30 días con registros`;
    const follow = cards.filter(card => card.observed.length || card.campaign)
      .sort((a, b) => Number(Boolean(b.campaign || b.slow)) - Number(Boolean(a.campaign || a.slow)));
    sections['Ventas'].push(sales.sections);
    sections['Grupos'].push([header, ...cards.filter(card => card.units).map(groupCard)]);
    sections['Sacar a piso'].push([`${header} · ${candidates.length} grupos guardados`, ...candidates.map(groupCard)]);
    sections['Faltantes'].push(cards.filter(card => card.units && (card.missing.length || card.uncertain)).map(shortages));
    const slow = report.actions.slow.filter(row => row.store === store)
      .map(row => `${row.type} · ${row.units} expuestas sin movimiento registrado por tipo. Confirmar antigüedad.`);
    sections['Exhibición y pauta'].push([`${header} · exposición observada`, ...slow, ...follow.map(exposure)]);
  });
  return reportViews({ cut: report.cut, capturedAt: report.capturedAt, summary, detail, sections,
    stores: report.storedGroups.map(row => row.store) });
}

module.exports = { weeklyViews, groupCard, shortages, exposure };
