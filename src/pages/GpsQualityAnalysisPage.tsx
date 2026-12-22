import React, { useEffect, useRef, useState, useMemo } from 'react';
import { Employee, UserRole } from '../types';
import { classerPrecisionGps, getGpsBadgeMeta } from '../lib/gpsPrecision';
import { StorageService } from '../lib/storage';
import { useI18n } from '../lib/i18n';
import * as d3 from 'd3';
import { BarChart3, TrendingUp, AlertTriangle, Compass, ArrowUpRight, Shield } from 'lucide-react';

interface GpsQualityAnalysisPageProps {
  employees: Employee[];
  role: UserRole;
  onNavigateTab: (tab: string, filterIntent?: string) => void;
}

interface MonthlyTrendPoint {
  month: string;
  label: string;
  precis: number;
  approximatif: number;
  defaut: number;
  suspect: number;
  aucun: number;
  total: number;
}

export const GpsQualityAnalysisPage: React.FC<GpsQualityAnalysisPageProps> = ({
  employees,
  role,
  onNavigateTab,
}) => {
  const { appLang, tr } = useI18n();
  const barChartRef = useRef<SVGSVGElement | null>(null);
  const trendChartRef = useRef<SVGSVGElement | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);

  const gpsConfig = useMemo(() => StorageService.getGpsConfig(), []);

  // Compute classifications and distribution
  const { distribution, classifications, monthlyTrends } = useMemo(() => {
    let precis = 0;
    let approximatif = 0;
    let defaut = 0;
    let suspect = 0;
    let aucun = 0;
    let revalidationCount = 0;

    const details: Record<string, Employee[]> = {
      precis: [],
      approximatif: [],
      defaut: [],
      suspect: [],
      aucun: [],
    };

    const classMap = new Map<string, ReturnType<typeof classerPrecisionGps>>();
    const byMonth = new Map<string, MonthlyTrendPoint>();

    employees.forEach((emp) => {
      const cls = classerPrecisionGps(emp, employees, gpsConfig);
      classMap.set(emp.id, cls);
      if (cls.revalidationRequise || emp.gpsRevalidationRequise) {
        revalidationCount++;
      }

      if (cls.niveau === 'precis') {
        precis++;
        details.precis.push(emp);
      } else if (cls.niveau === 'approximatif') {
        approximatif++;
        details.approximatif.push(emp);
      } else if (cls.niveau.includes('defaut')) {
        defaut++;
        details.defaut.push(emp);
      } else if (cls.niveau === 'suspect') {
        suspect++;
        details.suspect.push(emp);
      } else {
        aucun++;
        details.aucun.push(emp);
      }

      // Extract YYYY-MM chronological key from validation or entry date
      const rawDate = emp.gpsRevalideLe || emp.dateDerniereValidation || emp.gpsDate || emp.dateEntree || '2026-11-01';
      const monthKey = /^\d{4}-\d{2}/.test(rawDate) ? rawDate.slice(0, 7) : '2026-11';
      if (!byMonth.has(monthKey)) {
        const [y, m] = monthKey.split('-');
        byMonth.set(monthKey, {
          month: monthKey,
          label: `${m}/${y.slice(2)}`,
          precis: 0,
          approximatif: 0,
          defaut: 0,
          suspect: 0,
          aucun: 0,
          total: 0,
        });
      }
      const bucket = byMonth.get(monthKey)!;
      bucket.total++;
      if (cls.niveau === 'precis') bucket.precis++;
      else if (cls.niveau === 'approximatif') bucket.approximatif++;
      else if (cls.niveau.includes('defaut')) bucket.defaut++;
      else if (cls.niveau === 'suspect') bucket.suspect++;
      else bucket.aucun++;
    });

    const sortedMonths = Array.from(byMonth.values()).sort((a, b) => a.month.localeCompare(b.month));

    const total = employees.length || 1;
    return {
      distribution: {
        data: [
          { label: appLang === 'en' ? 'Precise' : 'Précis', count: precis, pct: Math.round((precis / total) * 100), color: '#10B981', key: 'precis' },
          { label: appLang === 'en' ? 'Approximate' : 'Approximatif', count: approximatif, pct: Math.round((approximatif / total) * 100), color: '#F59E0B', key: 'approximatif' },
          { label: appLang === 'en' ? 'Default' : 'Défaut', count: defaut, pct: Math.round((defaut / total) * 100), color: '#EF4444', key: 'defaut' },
          { label: appLang === 'en' ? 'Suspect' : 'Suspect', count: suspect, pct: Math.round((suspect / total) * 100), color: '#8B5CF6', key: 'suspect' },
          { label: appLang === 'en' ? 'No GPS' : 'Aucun GPS', count: aucun, pct: Math.round((aucun / total) * 100), color: '#64748B', key: 'aucun' },
        ],
        details,
        total: employees.length,
        revalidationCount,
        precisPct: Math.round((precis / total) * 100),
      },
      classifications: classMap,
      monthlyTrends: sortedMonths,
    };
  }, [employees, gpsConfig, appLang]);

  // 1. Render D3 Bar Chart: Current GPS Quality Distribution
  useEffect(() => {
    if (!barChartRef.current) return;

    const svg = d3.select(barChartRef.current);
    svg.selectAll('*').remove();

    const margin = { top: 32, right: 24, bottom: 52, left: 52 };
    const width = 620 - margin.left - margin.right;
    const height = 320 - margin.top - margin.bottom;

    const g = svg
      .attr('viewBox', `0 0 620 320`)
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const data = distribution.data;

    const x = d3
      .scaleBand()
      .domain(data.map((d) => d.label))
      .range([0, width])
      .padding(0.32);

    const maxCount = d3.max(data, (d) => d.count) || 10;
    const y = d3
      .scaleLinear()
      .domain([0, Math.max(5, maxCount)])
      .nice()
      .range([height, 0]);

    // Grid lines
    g.append('g')
      .attr('opacity', 0.12)
      .call(
        d3.axisLeft(y)
          .ticks(6)
          .tickSize(-width)
          .tickFormat(() => '')
      );

    // X Axis
    g.append('g')
      .attr('transform', `translate(0,${height})`)
      .call(d3.axisBottom(x))
      .selectAll('text')
      .attr('font-size', '11px')
      .attr('font-weight', '600')
      .attr('fill', '#334155');

    // Y Axis
    g.append('g')
      .call(d3.axisLeft(y).ticks(6))
      .attr('font-size', '11px')
      .attr('fill', '#475569');

    // Bars
    g.selectAll('.bar')
      .data(data)
      .enter()
      .append('rect')
      .attr('class', 'bar')
      .attr('x', (d) => x(d.label)!)
      .attr('y', height)
      .attr('width', x.bandwidth())
      .attr('height', 0)
      .attr('fill', (d) => d.color)
      .attr('rx', 6)
      .style('cursor', 'pointer')
      .on('click', (_e, d) => setSelectedCategory(d.key))
      .transition()
      .duration(650)
      .attr('y', (d) => y(d.count))
      .attr('height', (d) => height - y(d.count));

    // Value labels on top of bars
    g.selectAll('.bar-label')
      .data(data)
      .enter()
      .append('text')
      .attr('x', (d) => x(d.label)! + x.bandwidth() / 2)
      .attr('y', (d) => y(d.count) - 8)
      .attr('text-anchor', 'middle')
      .attr('font-size', '11px')
      .attr('font-weight', 'bold')
      .attr('fill', '#0F172A')
      .text((d) => `${d.count} (${d.pct}%)`);
  }, [distribution]);

  // 2. Render D3 Multi-Series / Stacked Trend Chart: Evolution over time
  useEffect(() => {
    if (!trendChartRef.current) return;

    const svg = d3.select(trendChartRef.current);
    svg.selectAll('*').remove();

    const margin = { top: 28, right: 24, bottom: 52, left: 52 };
    const width = 620 - margin.left - margin.right;
    const height = 320 - margin.top - margin.bottom;

    const g = svg
      .attr('viewBox', `0 0 620 320`)
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const series = monthlyTrends.slice(-12);
    if (series.length === 0) return;

    const keys = ['precis', 'approximatif', 'defaut', 'suspect'] as const;
    const colors: Record<(typeof keys)[number], string> = {
      precis: '#10B981',
      approximatif: '#F59E0B',
      defaut: '#EF4444',
      suspect: '#8B5CF6',
    };

    const x = d3
      .scaleBand()
      .domain(series.map((d) => d.label))
      .range([0, width])
      .padding(0.28);

    const maxVal = d3.max(series, (d) => Math.max(d.precis, d.approximatif, d.defaut, d.suspect)) || 10;
    const y = d3
      .scaleLinear()
      .domain([0, Math.max(5, maxVal)])
      .nice()
      .range([height, 0]);

    // Grid
    g.append('g')
      .attr('opacity', 0.12)
      .call(
        d3.axisLeft(y)
          .ticks(5)
          .tickSize(-width)
          .tickFormat(() => '')
      );

    // X Axis
    g.append('g')
      .attr('transform', `translate(0,${height})`)
      .call(d3.axisBottom(x))
      .selectAll('text')
      .attr('font-size', '10px')
      .attr('fill', '#334155');

    // Y Axis
    g.append('g')
      .call(d3.axisLeft(y).ticks(5))
      .attr('font-size', '11px')
      .attr('fill', '#475569');

    // Draw lines and points for each precision category
    keys.forEach((key) => {
      if (series.length > 1) {
        const lineGen = d3
          .line<MonthlyTrendPoint>()
          .x((d) => (x(d.label) || 0) + x.bandwidth() / 2)
          .y((d) => y(d[key]))
          .curve(d3.curveMonotoneX);

        g.append('path')
          .datum(series)
          .attr('fill', 'none')
          .attr('stroke', colors[key])
          .attr('stroke-width', 2.5)
          .attr('d', lineGen);
      }

      g.selectAll(`.dot-${key}`)
        .data(series)
        .enter()
        .append('circle')
        .attr('cx', (d) => (x(d.label) || 0) + x.bandwidth() / 2)
        .attr('cy', (d) => y(d[key]))
        .attr('r', 4.5)
        .attr('fill', colors[key])
        .attr('stroke', '#FFFFFF')
        .attr('stroke-width', 1.5);
    });
  }, [monthlyTrends]);

  const activeCategoryData = selectedCategory ? distribution.details[selectedCategory] : null;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-rose-600 text-xs font-semibold uppercase tracking-wide">
            <Compass className="w-4 h-4" />
            <span>{tr('Tosyali Algérie · Assurance Qualité Données SIG', 'Tosyali Algeria · GIS Data Quality Assurance')}</span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 mt-1">
            {tr('Analyse de la Qualité GPS', 'GPS Quality Analysis')}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {tr(
              `Distribution des niveaux de précision GPS et suivi à long terme sur ${distribution.total} collaborateurs (${distribution.precisPct}% précis · ${distribution.revalidationCount} à revalider).`,
              `Distribution of GPS precision levels and long-term trend tracking across ${distribution.total} employees (${distribution.precisPct}% precise · ${distribution.revalidationCount} to revalidate).`
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => onNavigateTab('employes', 'revalider')}
            className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded-xl shadow-sm transition-colors cursor-pointer flex items-center gap-1.5"
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>
              {tr('Revalider les positions', 'Revalidate Positions')} ({distribution.revalidationCount})
            </span>
          </button>
          <button
            onClick={() => onNavigateTab('employes')}
            className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-xl shadow-sm transition-colors cursor-pointer flex items-center gap-1.5"
          >
            <span>{tr('Gérer dans Employés', 'Manage in Employees')}</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        {distribution.data.map((item) => (
          <div
            key={item.key}
            onClick={() => setSelectedCategory(selectedCategory === item.key ? null : item.key)}
            className={`bg-white rounded-xl p-4 border shadow-sm cursor-pointer transition-all hover:shadow-md ${
              selectedCategory === item.key ? 'border-rose-500 ring-2 ring-rose-500/20' : 'border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700">{item.label}</span>
              <span className="w-3 h-3 rounded-full" style={{ backgroundColor: item.color }} />
            </div>
            <div className="text-2xl font-black text-slate-900 mt-2 font-mono">{item.count}</div>
            <div className="text-xs text-slate-500 mt-1 flex items-center justify-between">
              <span>{item.pct}% {tr('de la base', 'of database')}</span>
              <span className="text-[10px] text-rose-600 font-semibold underline">{tr('Détails', 'Details')}</span>
            </div>
          </div>
        ))}
      </div>

      {/* D3 Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* D3 Bar Chart Section */}
        <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-rose-600" />
                <span>{tr('Distribution des Niveaux GPS (D3.js)', 'GPS Precision Levels Distribution (D3.js)')}</span>
              </h2>
              <p className="text-xs text-slate-500">
                {tr(
                  'Cliquez sur une barre pour inspecter la liste des collaborateurs concernés.',
                  'Click any bar to inspect the list of matching employees.'
                )}
              </p>
            </div>
            {selectedCategory && (
              <button
                onClick={() => setSelectedCategory(null)}
                className="text-xs text-rose-600 hover:underline font-semibold cursor-pointer"
              >
                {tr('Réinitialiser', 'Reset')}
              </button>
            )}
          </div>

          <div className="w-full overflow-x-auto flex justify-center py-2">
            <svg ref={barChartRef} className="w-full h-auto" />
          </div>
        </div>

        {/* D3 Long-Term Trend Chart Section */}
        <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-blue-600" />
                <span>{tr('Évolution de la Qualité GPS dans le Temps (D3.js)', 'GPS Quality Trend Over Time (D3.js)')}</span>
              </h2>
              <p className="text-xs text-slate-500">
                {tr(
                  `Suivi chronologique par mois de validation ou d'intégration (${monthlyTrends.length} période(s)).`,
                  `Chronological tracking by validation or import month (${monthlyTrends.length} period(s)).`
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold">
              <span className="flex items-center gap-1 text-emerald-700">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> {tr('Précis', 'Precise')}
              </span>
              <span className="flex items-center gap-1 text-amber-700">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> {tr('Approx.', 'Approx.')}
              </span>
              <span className="flex items-center gap-1 text-rose-700">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500" /> {tr('Défaut', 'Default')}
              </span>
              <span className="flex items-center gap-1 text-purple-700">
                <span className="w-2.5 h-2.5 rounded-full bg-purple-500" /> {tr('Suspect', 'Suspect')}
              </span>
            </div>
          </div>

          <div className="w-full overflow-x-auto flex justify-center py-2">
            <svg ref={trendChartRef} className="w-full h-auto" />
          </div>
        </div>
      </div>

      {/* Role restriction notice for Lecteur */}
      {role === 'lecteur' && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs text-slate-600 flex items-center gap-2">
          <Shield className="w-4 h-4 text-slate-500 shrink-0" />
          <span>
            {tr(
              'Mode Lecteur actif : les coordonnées GPS exactes et téléphones restent masqués conformément au RBAC (Loi 18-07).',
              'Viewer mode active: exact GPS coordinates and phone numbers remain masked per RBAC (Law 18-07).'
            )}
          </span>
        </div>
      )}

      {/* Drill-down list for selected category */}
      {selectedCategory && activeCategoryData && (
        <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
              {tr('Collaborateurs dans la catégorie :', 'Employees in category:')}{' '}
              <span className="text-rose-600 font-bold">{selectedCategory.toUpperCase()}</span> ({activeCategoryData.length})
            </h3>
            <button
              onClick={() => setSelectedCategory(null)}
              className="text-xs text-slate-500 hover:text-slate-800 font-semibold cursor-pointer"
            >
              {tr('Fermer', 'Close')}
            </button>
          </div>

          <div className="max-h-96 overflow-y-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100 sticky top-0 text-slate-700 font-semibold">
                <tr>
                  <th className="p-3">{tr('Matricule', 'Badge ID')}</th>
                  <th className="p-3">{tr('Nom & Prénom', 'Full Name')}</th>
                  <th className="p-3">{tr('Commune (Wilaya)', 'Municipality (Wilaya)')}</th>
                  <th className="p-3">{tr('Précision GPS', 'GPS Precision')}</th>
                  {role !== 'lecteur' && <th className="p-3">{tr('Coordonnées GPS', 'GPS Coordinates')}</th>}
                  <th className="p-3">{tr('Source / Raison', 'Source / Reason')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeCategoryData.map((emp) => {
                  const cls = classifications.get(emp.id) || classerPrecisionGps(emp, employees, gpsConfig);
                  const meta = getGpsBadgeMeta(cls.niveau);
                  return (
                    <tr key={emp.id} className="hover:bg-slate-50">
                      <td className="p-3 font-mono font-bold text-slate-800">{emp.badge}</td>
                      <td className="p-3 font-medium text-slate-900">{emp.nom}</td>
                      <td className="p-3 text-slate-600">{emp.commune} ({emp.wilaya})</td>
                      <td className="p-3">
                        <span
                          title={cls.raison}
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${meta.bgClass} ${meta.textClass} ${meta.borderClass}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${meta.dotClass}`} />
                          <span>{meta.label}</span>
                        </span>
                      </td>
                      {role !== 'lecteur' && (
                        <td className="p-3 font-mono text-slate-700">
                          {emp.gps ? `${emp.gps.lat.toFixed(5)}, ${emp.gps.lng.toFixed(5)}` : tr('Non renseigné', 'Not set')}
                        </td>
                      )}
                      <td className="p-3 text-slate-600 text-[11px]">
                        <span className="font-mono text-slate-700 mr-1.5">{emp.gpsSource || 'import'}</span>
                        <span>· {cls.raison}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
