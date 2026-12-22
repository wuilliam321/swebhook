const { analysis } = require('./analyst');
const { interannual } = require('./inventorySignals');
const { commercialBrief } = require('./brief');
const { weeklyViews } = require('./weeklyViews');
const { businessDate, shiftDate } = require('./dates');
const { getReportSnapshot, getDisplayHistory } = require('./snapshot');
const { buildWeeklyReport, renderWeeklyReport } = require('./weekly');
const { storeComparison } = require('./storeComparison');
const { reportViews } = require('./reportViews');
const { stores } = require('./metrics');

async function generateWeeklyReport({ refresh = false, cut = businessDate() } = {}) {
  const snapshot = await getReportSnapshot(undefined, refresh);
  const history = await getDisplayHistory(shiftDate(cut, -29), cut);
  return buildWeeklyViews(snapshot, cut, history);
}

function buildWeeklyViews(snapshot, cut, history) {
  const report = buildWeeklyReport(snapshot, cut, history);
  const historical = cut < shiftDate(businessDate(snapshot.capturedAt), -1);
  const actions = historical ? [] : report.actions.fallback.map(row => row.brief || row.text);
  const trend = report.analysis.find(shop => shop.notes.length);
  const brief = commercialBrief(snapshot, historical ? '📊 7 días anteriores' : '📊 Últimos 7 días', report.week, actions,
    [interannual(snapshot, cut, 7), trend && `${trend.store} · 4 semanas · ${trend.notes[0]}`,
      `Mes al corte · ${report.month.current.total ?? 'sin registros'} · Últimos 30 días · ${report.rolling30.current.total ?? 'sin registros'}`]);
  if (historical) {
    const shops = stores.map(store => storeComparison(snapshot, store, report.week));
    return reportViews({ cut, capturedAt: snapshot.capturedAt, stores, summary: brief.summary, detail: brief.detail,
      sections: { 'Categorías y tipos': brief.sections, Grupos: shops.map(shop => shop.groups) } });
  }
  const views = weeklyViews(report, brief.summary, renderWeeklyReport(report, report.actions.fallback), brief.sections);
  const choices = [...report.actions.choices, ...report.analysis.flatMap(shop => shop.notes.slice(0, 2).map(text => ({
    type: 'tendencia-' + shop.store, text: `${shop.store} · 4 semanas · ${text}. Revisar surtido y tallas antes de invertir.`,
  })))];
  views.analyses = [analysis('Estrategia semanal', 'week',
    'Explica prioridades para la próxima semana y cómo evaluar el resultado. Distingue impulso estacional y variación semanal.',
    { cut, summary: brief.summary, stores: brief.sections.map(lines => lines.slice(0, 4)) }, snapshot.capturedAt, choices)].filter(Boolean);
  return views;
}

module.exports = { generateWeeklyReport, buildWeeklyViews };
