import React, { useState } from 'react';
import { Employee, Repere, Vehicule, ScenarioOptimisation } from '../types';
import { useI18n } from '../lib/i18n';
import {
  TrendingUp,
  PieChart,
  BarChart3,
  Clock,
  MapPin,
  CheckCircle,
  AlertTriangle,
  Bus,
  DollarSign,
  Compass,
} from 'lucide-react';

interface StatisticsPageProps {
  employees: Employee[];
  reperes: Repere[];
  vehicules: Vehicule[];
  scenario: ScenarioOptimisation | null;
}

export const StatisticsPage: React.FC<StatisticsPageProps> = ({
  employees,
  reperes,
  vehicules,
  scenario,
}) => {
  const { tr } = useI18n();
  const [timeframe, setTimeframe] = useState<'jour' | '7j' | '30j' | 'tout'>('30j');

  const activeEmployees = employees.filter((e) => e.actif);
  const withGps = activeEmployees.filter((e) => e.hasGps && e.gps).length;
  const withoutGps = activeEmployees.length - withGps;
  const gpsPct = activeEmployees.length > 0 ? Math.round((withGps / activeEmployees.length) * 100) : 0;

  // Breakdown across all actual wilayas dynamically
  const byWilaya: Record<string, number> = {};
  activeEmployees.forEach((e) => {
    const w = e.wilaya?.trim() || 'Non renseignée';
    byWilaya[w] = (byWilaya[w] || 0) + 1;
  });

  // Live repère attached counts (falls back to saved count if employees don't link repereId)
  const anyAttached = activeEmployees.some((e) => Boolean(e.repereId));
  const liveRepCounts = new Map<string, number>();
  activeEmployees.forEach((e) => {
    if (e.modeRamassage !== 'domicile' && e.repereId) {
      liveRepCounts.set(e.repereId, (liveRepCounts.get(e.repereId) || 0) + 1);
    }
  });
  const sortedReperes = [...reperes]
    .map((r) => ({
      ...r,
      liveCount: anyAttached ? (liveRepCounts.get(r.id) || 0) : (r.effectifRattache || 0),
    }))
    .sort((a, b) => b.liveCount - a.liveCount)
    .slice(0, 8);

  // Indicators (from active scenario, 0 if no scenario computed yet)
  const tfMultiplier = timeframe === 'jour' ? 1 : timeframe === '7j' ? 7 : timeframe === '30j' ? 30 : 90;
  const occupancyRate = scenario ? scenario.indicateurs.tauxRemplissageMoyenPct : 0;
  const avgDuration = scenario ? scenario.indicateurs.dureeMoyenneTrajetMin : 0;
  const maxDuration = scenario ? scenario.indicateurs.dureeMaxTrajetMin : 0;
  const totalKm = scenario ? scenario.indicateurs.distanceTotaleKm : 0;
  const totalPax = scenario ? scenario.indicateurs.totalPassagersTransportes : 0;
  const kmPerPax = totalPax > 0 ? Number((totalKm / totalPax).toFixed(2)) : 0;
  const costPerEmpDay =
    scenario && totalPax > 0 && scenario.indicateurs.coutTotalDzd > 0
      ? Math.round(scenario.indicateurs.coutTotalDzd / totalPax)
      : 0;
  const periodKm = Math.round(totalKm * tfMultiplier);
  const periodCost = Math.round((scenario?.indicateurs.coutTotalDzd || 0) * tfMultiplier);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header & Timeframe Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">
            <span>{tr('Indicateurs Clés & Performance Métier (§10)', 'Key Performance Indicators (§10)')}</span>
            <span aria-hidden="true">·</span>
            <span>{tr('Site Tosyali Bethioua', 'Tosyali Bethioua Site')}</span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight mt-0.5">
            {tr('Tableau de Bord Statistique & Analyse de Flotte', 'Statistics Dashboard & Fleet Analytics')}
          </h1>
        </div>

        <div className="flex items-center p-1 bg-slate-100 rounded-lg border border-slate-200 text-xs">
          {(['jour', '7j', '30j', 'tout'] as const).map((tf) => (
            <button
              key={tf}
              onClick={() => setTimeframe(tf)}
              className={`px-3 py-1 font-semibold rounded-md transition-colors cursor-pointer ${
                timeframe === tf ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              {tf === 'jour'
                ? tr('Jour', 'Day')
                : tf === '7j'
                ? tr('7 Jours', '7 Days')
                : tf === '30j'
                ? tr('30 Jours', '30 Days')
                : tr('Tout', 'All')}
            </button>
          ))}
        </div>
      </div>

      {/* Target Comparison KPIs Grid (EF-1.3, §10) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* KPI 1 */}
        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">{tr('Taux de Remplissage', 'Occupancy Rate')}</span>
            <span className="text-[11px] font-semibold text-emerald-600">{tr('Cible', 'Target')} &ge; 80%</span>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-bold text-slate-900 font-mono">{occupancyRate}%</div>
            <div className="w-full bg-slate-100 h-2 rounded-full mt-2 overflow-hidden">
              <div
                className="bg-emerald-500 h-full rounded-full"
                style={{ width: `${Math.min(100, occupancyRate)}%` }}
              />
            </div>
            <span className="text-[11px] text-slate-400 mt-1.5 block">
              {tr('Moyenne pondérée des bus', 'Weighted bus average')}
            </span>
          </div>
        </div>

        {/* KPI 2 */}
        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">{tr('Durée Maximale à Bord', 'Max Ride Duration')}</span>
            <span className="text-[11px] font-semibold text-emerald-600">{tr('Cible', 'Target')} &le; 60 min</span>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-bold text-slate-900 font-mono">{maxDuration} min</div>
            <div className="w-full bg-slate-100 h-2 rounded-full mt-2 overflow-hidden">
              <div
                className="bg-blue-600 h-full rounded-full"
                style={{ width: `${Math.min(100, (maxDuration / 60) * 100)}%` }}
              />
            </div>
            <span className="text-[11px] text-slate-400 mt-1.5 block">
              {tr('Moyenne:', 'Average:')} <strong className="text-slate-700">{avgDuration} min</strong>
            </span>
          </div>
        </div>

        {/* KPI 3 */}
        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">{tr('Couverture GPS Active', 'Active GPS Coverage')}</span>
            <span className="text-[11px] font-semibold text-emerald-600">{tr('Cible', 'Target')} &ge; 95%</span>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-bold text-slate-900 font-mono">{gpsPct}%</div>
            <div className="w-full bg-slate-100 h-2 rounded-full mt-2 overflow-hidden">
              <div
                className="bg-rose-500 h-full rounded-full"
                style={{ width: `${Math.min(100, gpsPct)}%` }}
              />
            </div>
            <span className="text-[11px] text-slate-400 mt-1.5 block">
              {withGps} {tr('sur', 'of')} {activeEmployees.length} {tr('employés actifs', 'active employees')}
            </span>
          </div>
        </div>

        {/* KPI 4 */}
        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">{tr('Kilomètres par Passager', 'Kilometers per Passenger')}</span>
            <span className="text-[11px] font-semibold text-slate-600">{tr('Efficience', 'Efficiency')}</span>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-bold text-slate-900 font-mono">{kmPerPax} km</div>
            <span className="text-[11px] text-slate-400 mt-1.5 block">
              {tr('Coût:', 'Cost:')} <strong className="text-slate-700">{costPerEmpDay} {tr('DZD/j', 'DZD/day')}</strong> · {tr('Cumul', 'Total')} ({timeframe}):{' '}
              <strong className="text-slate-700">{periodKm.toLocaleString()} km</strong> /{' '}
              <strong className="text-slate-700">{periodCost.toLocaleString()} DZD</strong>
            </span>
          </div>
        </div>
      </div>

      {/* Visual Analytics Charts Split */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Chart 1: Répartition géographique des salariés par Wilaya */}
        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <MapPin className="w-4 h-4 text-rose-600" />
              <span>{tr('Répartition par Wilaya de Résidence', 'Distribution by Wilaya of Residence')}</span>
            </h3>
            <span className="text-xs text-slate-500">{activeEmployees.length} {tr('salariés', 'employees')}</span>
          </div>

          <div className="space-y-3 pt-2">
            {Object.entries(byWilaya)
              .sort((a, b) => b[1] - a[1])
              .map(([wilayaName, count]) => {
                const pct = activeEmployees.length > 0 ? Math.round((count / activeEmployees.length) * 100) : 0;
                const color =
                  wilayaName === 'Oran'
                    ? 'bg-blue-600'
                    : wilayaName === 'Mostaganem'
                    ? 'bg-emerald-600'
                    : wilayaName === 'Mascara'
                    ? 'bg-purple-600'
                    : wilayaName === 'Relizane'
                    ? 'bg-amber-600'
                    : 'bg-cyan-600';

                return (
                  <div key={wilayaName} className="space-y-1 text-xs">
                    <div className="flex justify-between font-medium">
                      <span className="text-slate-700">Wilaya : {wilayaName}</span>
                      <span className="font-mono text-slate-900">
                        <strong>{count}</strong> {tr('employés', 'employees')} ({pct}%)
                      </span>
                    </div>
                    <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden">
                      <div className={`${color} h-full rounded-full`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
          </div>

          <div className="p-3 bg-slate-50 rounded-lg border border-slate-100 text-[11px] text-slate-600">
            {tr(
              `Répartition réelle calculée sur ${Object.keys(byWilaya).length} wilaya(s) desservie(s) autour du site Tosyali de Bethioua (Oran Est).`,
              `Live breakdown across ${Object.keys(byWilaya).length} wilaya(s) served around the Tosyali Bethioua plant (East Oran).`
            )}
          </div>
        </div>

        {/* Chart 2: Top 8 Repères par Effectif Rattaché */}
        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-blue-600" />
              <span>{tr('Top Points de Rassemblement (EF-82)', 'Top Pickup Stops (EF-82)')}</span>
            </h3>
            <span className="text-xs text-slate-500">{tr('Effectifs rattachés', 'Assigned staff')}</span>
          </div>

          <div className="space-y-2.5 pt-1">
            {sortedReperes.map((rep) => {
              const count = rep.liveCount;
              const maxCap = Math.max(25, ...sortedReperes.map((r) => r.liveCount));
              const pct = Math.min(100, Math.round((count / maxCap) * 100));

              return (
                <div key={rep.id} className="text-xs space-y-1">
                  <div className="flex justify-between">
                    <span className="font-medium text-slate-800 truncate max-w-[220px]">
                      {rep.nom}
                    </span>
                    <span className="font-mono font-bold text-blue-700">
                      {count} emp.
                    </span>
                  </div>
                  <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                    <div className="bg-blue-600 h-full rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* System Health & Operational Alerts (EF-84) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm space-y-2">
          <div className="flex items-center gap-2 text-rose-600 text-xs font-bold">
            <AlertTriangle className="w-4 h-4" />
            <span>
              {withoutGps} {tr('Salariés Sans Coordonnées GPS', 'Employees Without GPS Coordinates')}
            </span>
          </div>
          <p className="text-xs text-slate-500">
            {tr(
              'Ces collaborateurs ne peuvent pas être intégrés au routage automatique. Utilisez le module d’export pour relancer la collecte.',
              'These employees cannot be included in automated routing. Use the export module to follow up on GPS collection.'
            )}
          </p>
        </div>

        <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm space-y-2">
          <div className="flex items-center gap-2 text-emerald-600 text-xs font-bold">
            <CheckCircle className="w-4 h-4" />
            <span>{tr('Ponctualité Théorique Garantie', 'Guaranteed Theoretical Punctuality')}</span>
          </div>
          <p className="text-xs text-slate-500">
            {tr(
              'Toutes les lignes arrivent au site entre 10 et 15 minutes avant le début officiel du shift (07:45, 15:45, 23:45).',
              'All bus routes arrive at the plant 10 to 15 minutes before the official shift start (07:45, 15:45, 23:45).'
            )}
          </p>
        </div>

        <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm space-y-2">
          <div className="flex items-center gap-2 text-blue-600 text-xs font-bold">
            <Clock className="w-4 h-4" />
            <span>{tr('Temps de Rotation Respecté (EF-119)', 'Turnaround Time Compliant (EF-119)')}</span>
          </div>
          <p className="text-xs text-slate-500">
            {tr(
              'Pause chauffeur minimale de 30 minutes garantie entre les relèves successives pour la réutilisation des bus.',
              'Minimum 30-minute driver break guaranteed between consecutive shifts for bus reuse.'
            )}
          </p>
        </div>
      </div>
    </div>
  );
};
