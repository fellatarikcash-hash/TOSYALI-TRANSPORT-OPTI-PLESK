import React from 'react';
import * as d3 from 'd3';
import { Flame, Crosshair, MapPin, AlertCircle } from 'lucide-react';
import { Coordinates } from '../types';
import { D3ClusterDensityAnalysis } from '../lib/d3DensityHeatmap';
import { useI18n } from '../lib/i18n';

interface D3StopDensityPanelProps {
  analysis: D3ClusterDensityAnalysis;
  onFocusCoords: (coords: Coordinates, zoom?: number) => void;
}

export const D3StopDensityPanel: React.FC<D3StopDensityPanelProps> = ({
  analysis,
  onFocusCoords,
}) => {
  const { tr } = useI18n();
  const totalStops = Math.max(1, analysis.allStopMetrics.length);
  const peakStop = analysis.topHotspots[0] || null;
  const barColorScale = d3.scaleSequential(d3.interpolateYlOrRd).domain([0.15, 1]);

  const tierRows = [
    {
      key: 'tres_forte',
      label: tr('Très forte (≥ 80 sal.)', 'Very High (≥ 80 emp.)'),
      count: analysis.tierCounts.tres_forte,
      colorClass: 'bg-rose-600',
    },
    {
      key: 'forte',
      label: tr('Forte (40 – 79 sal.)', 'High (40 – 79 emp.)'),
      count: analysis.tierCounts.forte,
      colorClass: 'bg-orange-500',
    },
    {
      key: 'moderee',
      label: tr('Modérée (15 – 39 sal.)', 'Moderate (15 – 39 emp.)'),
      count: analysis.tierCounts.moderee,
      colorClass: 'bg-amber-400',
    },
    {
      key: 'faible',
      label: tr('Faible (< 15 sal.)', 'Low (< 15 emp.)'),
      count: analysis.tierCounts.faible,
      colorClass: 'bg-slate-300',
    },
  ];

  return (
    <div className="pt-4 border-t border-slate-200 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Flame className="w-4 h-4 text-orange-600 shrink-0" />
          <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
            {tr(
              'Analyse D3.js des Regroupements & Densité autour des Arrêts',
              'D3.js Cluster & Pickup Stop Density Analysis'
            )}
          </h3>
        </div>
        <span className="text-[11px] text-slate-500 font-mono tabular-nums">
          {tr('Index spatial D3 Quadtree + KDE', 'D3 Quadtree + KDE Spatial Index')} ·{' '}
          {analysis.totalGeolocatedEmployees.toLocaleString('fr-FR')} {tr('salariés géolocalisés', 'geolocated employees')}
        </span>
      </div>

      {/* 4 KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
          <span className="text-[11px] text-slate-500 block">
            {tr('Couverts dans le rayon des arrêts', 'Covered Within Stop Radius')}
          </span>
          <div className="mt-1 flex items-baseline gap-2">
            <strong className="text-lg font-bold text-slate-900 font-mono tabular-nums">
              {analysis.employeesWithinStopRadius.toLocaleString('fr-FR')}
            </strong>
            <span className="text-xs font-semibold text-emerald-700 font-mono tabular-nums">
              {analysis.coverageRatePct.toFixed(1)}%
            </span>
          </div>
        </div>

        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
          <span className="text-[11px] text-slate-500 block">
            {tr('Pic autour d’un point de ramassage', 'Peak Density Around a Stop')}
          </span>
          <div className="mt-1 flex items-baseline gap-2">
            <strong className="text-lg font-bold text-rose-700 font-mono tabular-nums">
              {analysis.maxStopNearbyCount.toLocaleString('fr-FR')}
            </strong>
            <span className="text-[11px] text-slate-600 truncate" title={peakStop?.nom}>
              {peakStop ? peakStop.nom : '—'}
            </span>
          </div>
        </div>

        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
          <span className="text-[11px] text-slate-500 block">
            {tr('Moyenne / P90 par arrêt actif', 'Mean / P90 per Active Stop')}
          </span>
          <div className="mt-1 flex items-baseline gap-2 font-mono tabular-nums">
            <strong className="text-lg font-bold text-slate-900">
              {analysis.meanStopNearbyCount}
            </strong>
            <span className="text-[11px] text-slate-500">
              / P90 : <strong className="text-slate-700">{analysis.p90StopNearbyCount}</strong>
            </span>
          </div>
        </div>

        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
          <span className="text-[11px] text-slate-500 block">
            {tr('Salariés hors rayon (> 700 m)', 'Outside Stop Radius (> 700 m)')}
          </span>
          <div className="mt-1 flex items-baseline gap-2">
            <strong className="text-lg font-bold text-amber-700 font-mono tabular-nums">
              {analysis.employeesOutsideStopRadius.toLocaleString('fr-FR')}
            </strong>
            <span className="text-[11px] text-slate-500 font-mono tabular-nums">
              {analysis.underservedPockets.length} {tr('poche(s)', 'pocket(s)')}
            </span>
          </div>
        </div>
      </div>

      {/* 2-Column Analytical Detail */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
        {/* Top Hotspots around Pickup Stops */}
        <div className="p-4 rounded-lg border border-slate-200 bg-white space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="font-bold text-slate-900">
              {tr('Top Pôles de Densité autour des Arrêts', 'Top Density Hotspots Around Stops')}
            </h4>
            <span className="text-[10px] text-slate-500">
              {tr('Cliquer pour centrer sur la carte', 'Click to focus on map')}
            </span>
          </div>

          {analysis.topHotspots.length === 0 ? (
            <p className="text-slate-500 text-[11px] py-4 text-center">
              {tr('Aucun regroupement géolocalisé détecté.', 'No geolocated clusters detected.')}
            </p>
          ) : (
            <div className="space-y-2">
              {analysis.topHotspots.map((stop, idx) => {
                const widthPct = Math.max(6, Math.round(stop.intensityRatio * 100));
                const barColor = barColorScale(Math.max(0.2, stop.intensityRatio));
                return (
                  <button
                    key={stop.repereId}
                    type="button"
                    onClick={() => onFocusCoords(stop.gps, 14)}
                    className="w-full text-left p-2 rounded-lg hover:bg-slate-50 border border-transparent hover:border-slate-200 transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-[10px] font-bold text-slate-400 w-4 shrink-0">
                          #{idx + 1}
                        </span>
                        <span className="font-semibold text-slate-900 truncate group-hover:text-orange-700">
                          {stop.nom}
                        </span>
                        <span className="text-[10px] text-slate-500 truncate hidden sm:inline">
                          · {stop.commune}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                        <span className="font-bold text-slate-900">
                          {stop.nearbyEmployeesCount} {tr('sal.', 'emp.')}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          ({stop.densityPerKm2}/km²)
                        </span>
                        <Crosshair className="w-3.5 h-3.5 text-slate-400 group-hover:text-orange-600" />
                      </div>
                    </div>
                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{ width: `${widthPct}%`, backgroundColor: barColor }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Tier Distribution & Underserved Pockets */}
        <div className="p-4 rounded-lg border border-slate-200 bg-white space-y-4">
          <div className="space-y-2.5">
            <h4 className="font-bold text-slate-900">
              {tr('Répartition des Arrêts par Niveau de Densité', 'Pickup Stops by Density Tier')}
            </h4>
            <div className="space-y-2">
              {tierRows.map((row) => {
                const pct = Math.round((row.count / totalStops) * 100);
                return (
                  <div key={row.key} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-700 font-medium">{row.label}</span>
                      <span className="font-mono tabular-nums text-slate-800 font-semibold">
                        {row.count} <span className="text-slate-400 font-normal">({pct}%)</span>
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${row.colorClass}`}
                        style={{ width: `${Math.max(row.count > 0 ? 3 : 0, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {analysis.underservedPockets.length > 0 && (
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-800">
                <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>
                  {tr(
                    'Poches denses hors rayon (> 700 m) — Zones à optimiser',
                    'Dense Pockets Outside 700 m Radius — Optimization Candidates'
                  )}
                </span>
              </div>
              <div className="space-y-1">
                {analysis.underservedPockets.slice(0, 3).map((pocket) => (
                  <button
                    key={pocket.id}
                    type="button"
                    onClick={() => onFocusCoords(pocket.center, 14)}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-amber-50/70 hover:bg-amber-100/70 border border-amber-200/70 text-left cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <MapPin className="w-3 h-3 text-amber-700 shrink-0" />
                      <span className="font-semibold text-slate-900 truncate">
                        {pocket.commune}
                      </span>
                      <span className="text-[10px] text-slate-500 truncate">
                        ({pocket.wilaya})
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums text-[11px]">
                      <strong className="text-amber-900">
                        {pocket.employeeCount} {tr('sal.', 'emp.')}
                      </strong>
                      <span className="text-[10px] text-slate-500">
                        ~{(pocket.avgDistanceToNearestStopM / 1000).toFixed(1)} km
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
