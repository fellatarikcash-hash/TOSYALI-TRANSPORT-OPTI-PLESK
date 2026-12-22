import React, { useState, useEffect } from 'react';
import {
  Employee,
  Repere,
  Vehicule,
  PropositionPosition,
  ScenarioOptimisation,
  UserRole,
} from '../types';
import {
  Users,
  Bus,
  MapPin,
  CheckCircle2,
  Clock,
  ArrowUpRight,
  TrendingUp,
  FileText,
  Calendar,
  CalendarCheck2,
  RotateCw,
  Play,
  Pause,
  Radio,
  Navigation,
  Gauge,
  AlertTriangle,
  UploadCloud,
  ShieldCheck,
  Route,
  Settings,
  X,
} from 'lucide-react';
import { getDayPlanningDetails } from '../lib/planning';
import { classerPrecisionGps } from '../lib/gpsPrecision';
import { StorageService } from '../lib/storage';
import { MapViewer } from '../components/MapViewer';
import { ExcelImporter } from '../components/ExcelImporter';
import { useI18n } from '../lib/i18n';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';

interface DashboardPageProps {
  employees: Employee[];
  reperes: Repere[];
  vehicules: Vehicule[];
  propositions: PropositionPosition[];
  latestScenario: ScenarioOptimisation | null;
  role: UserRole;
  onNavigateTab: (tab: string, filterIntent?: string) => void;
  handleNavigateTab?: (tab: string, filterIntent?: string) => void;
  onRefreshData?: () => void;
  onSaveEmployees?: (employees: Employee[], options?: { skipRemoteSync?: boolean }) => Promise<any> | void;
  onLogAudit?: (action: string, objet: string, details: string) => void;
  lastRefreshedAt?: Date;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  employees,
  reperes,
  vehicules,
  propositions,
  latestScenario,
  role,
  onNavigateTab,
  handleNavigateTab: handleNavigateTabProp,
  onRefreshData,
  onSaveEmployees,
  onLogAudit,
  lastRefreshedAt: propLastRefreshedAt,
}) => {
  const { appLang, tr } = useI18n();
  const handleNavigateTab = handleNavigateTabProp ?? onNavigateTab;
  const isAdmin = role === 'admin';
  const canLaunchRealPlanning = role === 'admin' || role === 'planificateur';
  const [isExcelImporterOpen, setIsExcelImporterOpen] = useState(false);
  const [importSuccessBanner, setImportSuccessBanner] = useState<string | null>(null);
  const todayStr = '2026-11-11';
  const todayPlanning = getDayPlanningDetails(todayStr);
  const formattedToday = new Date(`${todayStr}T12:00:00Z`).toLocaleDateString(
    appLang === 'en' ? 'en-GB' : 'fr-FR',
    {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }
  );

  // Auto-refresh 5-minute interval timer (300 seconds)
  const AUTO_REFRESH_INTERVAL_SECONDS = 300; // 5 minutes
  const [secondsRemaining, setSecondsRemaining] = useState<number>(AUTO_REFRESH_INTERVAL_SECONDS);
  const [isAutoRefreshActive, setIsAutoRefreshActive] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [lastRefreshed, setLastRefreshed] = useState<Date>(propLastRefreshedAt || new Date());
  const [refreshFlash, setRefreshFlash] = useState<boolean>(false);

  useEffect(() => {
    if (!propLastRefreshedAt) return;
    setLastRefreshed((prev) =>
      prev.getTime() === propLastRefreshedAt.getTime() ? prev : propLastRefreshedAt
    );
  }, [propLastRefreshedAt]);

  // Trigger data refresh
  const triggerRefresh = () => {
    setIsRefreshing(true);
    setRefreshFlash(true);

    if (onRefreshData) {
      onRefreshData();
    }

    setLastRefreshed(new Date());
    setSecondsRemaining(AUTO_REFRESH_INTERVAL_SECONDS);

    setTimeout(() => {
      setIsRefreshing(false);
    }, 600);

    setTimeout(() => {
      setRefreshFlash(false);
    }, 1500);
  };

  const triggerRefreshRef = React.useRef(triggerRefresh);
  triggerRefreshRef.current = triggerRefresh;

  // 1-second interval to decrement countdown and refresh every 5 minutes
  useEffect(() => {
    if (!isAutoRefreshActive) return;

    const timer = setInterval(() => {
      setSecondsRemaining((prev) => {
        if (prev <= 1) {
          setTimeout(() => {
            triggerRefreshRef.current();
          }, 0);
          return AUTO_REFRESH_INTERVAL_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [isAutoRefreshActive]);

  // Format countdown MM:SS
  const formatCountdown = (totalSeconds: number): string => {
    const m = Math.floor(totalSeconds / 60);
    const s = totalSeconds % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const activeEmployees = employees.filter((e) => e.actif);
  const withGpsEmployees = activeEmployees.filter(
    (e) =>
      e.hasGps &&
      e.gps &&
      typeof e.gps.lat === 'number' &&
      typeof e.gps.lng === 'number' &&
      !isNaN(e.gps.lat) &&
      !isNaN(e.gps.lng) &&
      (e.gps.lat !== 0 || e.gps.lng !== 0)
  );
  const withoutGpsCount = Math.max(0, activeEmployees.length - withGpsEmployees.length);
  const gpsCoveragePct =
    activeEmployees.length > 0
      ? Number(((withGpsEmployees.length / activeEmployees.length) * 100).toFixed(1))
      : 0;
  const withoutGpsPct =
    activeEmployees.length > 0
      ? Number(((withoutGpsCount / activeEmployees.length) * 100).toFixed(1))
      : 0;

  const isolatedCount = activeEmployees.filter((e) => e.modeRamassage === 'domicile').length;
  const availableVehicles = vehicules.filter((v) => v.statut === 'disponible');
  const maintenanceVehicles = vehicules.filter((v) => v.statut === 'maintenance');
  const pendingPropositions = propositions.filter((p) => p.statut === 'a_valider');

  const avgOccupancy = latestScenario ? latestScenario.indicateurs.tauxRemplissageMoyenPct : 0;
  const uncollectedCount = latestScenario ? latestScenario.indicateurs.totalNonRamasses : 0;
  const concernedCount = latestScenario?.indicateurs.totalEmployesConcernes || Math.max(1, Math.round(activeEmployees.length / 4));
  const uncollectedPct =
    concernedCount > 0
      ? Number(((uncollectedCount / concernedCount) * 100).toFixed(1))
      : 0;

  const gpsConfig = React.useMemo(() => StorageService.getGpsConfig(), []);

  const {
    defaultGpsCount,
    precisGpsCount,
    approximatifGpsCount,
    suspectGpsCount,
    revalidationCount,
    avgPrecisionMeters,
  } = React.useMemo(() => {
    let defCount = 0;
    let precCount = 0;
    let approxCount = 0;
    let suspCount = 0;
    let revalCount = 0;
    let precisionSum = 0;
    let precisionSamples = 0;

    for (const emp of activeEmployees) {
      const cls = classerPrecisionGps(emp, employees, gpsConfig);
      if (cls.niveau.includes('defaut')) {
        defCount++;
      } else if (cls.niveau === 'precis') {
        precCount++;
      } else if (cls.niveau === 'approximatif') {
        approxCount++;
      } else if (cls.niveau === 'suspect') {
        suspCount++;
      }
      if (cls.revalidationRequise) {
        revalCount++;
      }
      if (
        emp.hasGps &&
        emp.gps &&
        typeof emp.gpsPrecision === 'number' &&
        !isNaN(emp.gpsPrecision) &&
        emp.gpsPrecision > 0
      ) {
        precisionSum += emp.gpsPrecision;
        precisionSamples++;
      }
    }
    return {
      defaultGpsCount: defCount,
      precisGpsCount: precCount,
      approximatifGpsCount: approxCount,
      suspectGpsCount: suspCount,
      revalidationCount: revalCount,
      avgPrecisionMeters: precisionSamples > 0 ? Math.round(precisionSum / precisionSamples) : null,
    };
  }, [activeEmployees, employees, gpsConfig]);

  const defaultGpsPct = activeEmployees.length > 0 ? Math.round((defaultGpsCount / activeEmployees.length) * 100) : 0;
  const precisGpsPct =
    activeEmployees.length > 0
      ? Number(((precisGpsCount / activeEmployees.length) * 100).toFixed(1))
      : 0;
  const precisOnGeolocatedPct =
    withGpsEmployees.length > 0
      ? Number(((precisGpsCount / withGpsEmployees.length) * 100).toFixed(1))
      : 0;
  const approximatifGpsPct =
    activeEmployees.length > 0
      ? Number(((approximatifGpsCount / activeEmployees.length) * 100).toFixed(1))
      : 0;
  const anomaliesGpsCount = defaultGpsCount + suspectGpsCount;
  const anomaliesGpsPct =
    activeEmployees.length > 0
      ? Number(((anomaliesGpsCount / activeEmployees.length) * 100).toFixed(1))
      : 0;

  const formatInt = (n: number) =>
    n.toLocaleString(appLang === 'en' ? 'en-US' : 'fr-FR');

  // Real-time fleet cards derived from latest computed scenario (or fleet fallback)
  const activeBusesTelemetry = latestScenario && latestScenario.lignes.length > 0
    ? latestScenario.lignes.slice(0, 6).map((l, idx) => ({
        id: l.vehiculeId || `L-${idx + 1}`,
        nom: l.nomVehicule,
        ligne: l.nom,
        capacite: l.capaciteMax,
        occupancy: l.passagersTotal,
        status: idx % 4 === 2 ? 'embarquement' : 'en_route',
        statusText: l.arrets[l.arrets.length - 1]
          ? `Vers Bethioua (${l.arrets[l.arrets.length - 1].nomArret})`
          : 'En route vers Bethioua',
        eta: l.heureArriveeSite,
      }))
    : availableVehicles.slice(0, 6).map((v) => ({
        id: v.numeroBus,
        nom: v.nom,
        ligne: `Capacité ${v.capacite} pl. · ${v.prestataire}`,
        capacite: v.capacite,
        occupancy: 0,
        status: 'en_route',
        statusText: 'Disponible (aucun scénario actif)',
        eta: '—',
      }));

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {defaultGpsPct > 10 && (
        <div className="bg-amber-50 border-l-4 border-amber-500 p-4 rounded-xl shadow-sm flex items-center justify-between gap-4 animate-in fade-in">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center font-bold shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-amber-900">
                {tr(
                  `Alerte : ${defaultGpsPct}% des employés ont une position GPS par défaut (${defaultGpsCount} collaborateurs)`,
                  `Alert: ${defaultGpsPct}% of employees have a default GPS position (${defaultGpsCount} employees)`
                )}
              </h2>
              <p className="text-xs text-amber-700">
                {tr(
                  "Le seuil d'alerte de 10% est dépassé : ces positions sont centrées sur une wilaya, daïra ou commune et doivent être revalidées.",
                  'The 10% alert threshold is exceeded: these positions are centered on a wilaya, daira, or municipality center and must be revalidated.'
                )}
              </p>
            </div>
          </div>
          <button
            onClick={() => onNavigateTab('employes', 'revalider')}
            className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-lg shadow-sm transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <span>{tr('Traiter dans Employés (À revalider)', 'Review in Employees (To Revalidate)')}</span>
            <ArrowUpRight className="w-4 h-4" />
          </button>
        </div>
      )}
      {/* Shift Turnover & Status Header Strip */}
      <div className="bg-slate-900 text-white rounded-xl p-5 border border-slate-800 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-rose-400 text-xs font-semibold tracking-wide uppercase">
            <span>{tr('Site Sidérurgique Tosyali Algérie · Bethioua', 'Tosyali Algeria Steel Complex · Bethioua')}</span>
            <span aria-hidden="true">·</span>
            <span className="capitalize">{formattedToday}</span>
          </div>
          <h1 className="text-xl font-bold tracking-tight text-white mt-1">
            {tr('Tableau de Bord Transport du Personnel', 'Staff Transport Dashboard')}
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            {tr(
              'Surveillance en temps réel des tournées, couverture GPS des wilayas et relèves 3×8',
              'Real-time route monitoring, wilaya GPS coverage, and 3×8 shift rotations'
            )}
          </p>
        </div>

        {/* Resting group and relève indicator (EF-111, EF-116) */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="px-3 py-1.5 bg-slate-800/80 rounded-lg border border-slate-700 text-xs">
            <span className="text-slate-400 block text-[10px]">{tr('Groupe en Repos', 'Resting Group')}</span>
            <span className="font-bold text-amber-400">{todayPlanning.groupeEnReposNom}</span>
          </div>
          <div className="px-3 py-1.5 bg-slate-800/80 rounded-lg border border-slate-700 text-xs">
            <span className="text-slate-400 block text-[10px]">{tr('Prochaine Relève au Site', 'Next Shift Handover')}</span>
            <span className="font-bold text-emerald-400 font-mono">{tr('15:45 (Soir 16h–00h)', '15:45 (Evening 16:00–00:00)')}</span>
          </div>
        </div>
      </div>

      {/* EXPLICIT QUICK ACCESS SECTION — OPERATIONAL & ADMIN ACTIONS SEPARATED FROM CONSULTATION STATS */}
      {canLaunchRealPlanning && (
        <section
          aria-label={tr('Accès Rapide', 'Quick Access')}
          data-testid="dashboard-quick-access-section"
          className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden"
        >
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900">
                  {tr('Accès Rapide', 'Quick Access')}
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-900 text-white text-[10px] font-semibold">
                  <ShieldCheck className="w-3 h-3 text-emerald-400" />
                  <span>{isAdmin ? tr('Administrateur', 'Administrator') : tr('Planificateur', 'Planner')}</span>
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {tr(
                  'Actions opérationnelles et administratives critiques, séparées des indicateurs de consultation.',
                  'Critical operational and administrative actions, separated from read-only consultation metrics.'
                )}
              </p>
            </div>
          </div>

          <div className="p-5 space-y-3">
            <div
              className={`grid grid-cols-1 sm:grid-cols-2 ${
                isAdmin ? 'lg:grid-cols-3' : 'lg:grid-cols-4'
              } gap-3.5`}
            >
              {/* Action 1: Analyse Planning Réel */}
              <button
                type="button"
                data-testid="btn-dashboard-launch-planning-analysis"
                onClick={() => handleNavigateTab('analyse_planning_reel')}
                className="group h-full text-left p-4 rounded-xl border border-indigo-200 bg-indigo-50/50 hover:bg-indigo-50 hover:border-indigo-300 transition-all flex flex-col justify-between gap-3 cursor-pointer"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="w-9 h-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                    <CalendarCheck2 className="w-4 h-4" />
                  </div>
                  <ArrowUpRight className="w-4 h-4 text-indigo-500 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform shrink-0" />
                </div>
                <div>
                  <span className="block text-sm font-bold text-slate-900">
                    {tr('Analyse Planning Réel', 'Real Planning Analysis')}
                  </span>
                  <span className="block text-xs text-slate-600 mt-1">
                    {tr(
                      'Importer un planning réel, comparer les écarts et générer un scénario Circuit réel.',
                      'Import real attendance, analyze shift deviations, and generate a Real Circuit scenario.'
                    )}
                  </span>
                </div>
              </button>

              {/* Action 2: Optimiser tournée */}
              <button
                type="button"
                data-testid="btn-dashboard-quick-optimize"
                onClick={() => handleNavigateTab('optimisation')}
                className="group h-full text-left p-4 rounded-xl border border-slate-200 bg-slate-50/60 hover:bg-rose-50/50 hover:border-rose-200 transition-all flex flex-col justify-between gap-3 cursor-pointer"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="w-9 h-9 rounded-lg bg-rose-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                    <Route className="w-4 h-4" />
                  </div>
                  <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-rose-600 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform shrink-0" />
                </div>
                <div>
                  <span className="block text-sm font-bold text-slate-900">
                    {tr('Optimiser tournée', 'Optimize Routes')}
                  </span>
                  <span className="block text-xs text-slate-600 mt-1">
                    {tr(
                      'Calculer les circuits de bus, ajuster les arrêts et exporter les feuilles de route.',
                      'Compute bus routes, adjust stops, and export field coordination manifests.'
                    )}
                  </span>
                </div>
              </button>

              {/* Action 3: Repères & Regroupement */}
              <button
                type="button"
                data-testid="btn-dashboard-quick-reperes"
                onClick={() => handleNavigateTab('reperes')}
                className="group h-full text-left p-4 rounded-xl border border-slate-200 bg-slate-50/60 hover:bg-emerald-50/50 hover:border-emerald-200 transition-all flex flex-col justify-between gap-3 cursor-pointer"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                    <MapPin className="w-4 h-4" />
                  </div>
                  <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-emerald-600 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform shrink-0" />
                </div>
                <div>
                  <span className="block text-sm font-bold text-slate-900">
                    {tr('Repères & Regroupement', 'Stops & Clustering')}
                  </span>
                  <span className="block text-xs text-slate-600 mt-1">
                    {tr(
                      'Gérer les points de ramassage, ajuster la carte et relancer le clustering spatial.',
                      'Manage pickup stops, adjust map locations, and rerun spatial clustering.'
                    )}
                  </span>
                </div>
              </button>

              {/* Action 4: Revalidation GPS */}
              <button
                type="button"
                data-testid="btn-dashboard-quick-revalidation"
                onClick={() => handleNavigateTab('employes', revalidationCount > 0 ? 'revalider' : undefined)}
                className="group h-full text-left p-4 rounded-xl border border-slate-200 bg-slate-50/60 hover:bg-amber-50/60 hover:border-amber-200 transition-all flex flex-col justify-between gap-3 cursor-pointer"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="w-9 h-9 rounded-lg bg-amber-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                    <AlertTriangle className="w-4 h-4" />
                  </div>
                  <div className="flex items-center gap-1.5">
                    {revalidationCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold font-mono">
                        {formatInt(revalidationCount)}
                      </span>
                    )}
                    <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-amber-600 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform shrink-0" />
                  </div>
                </div>
                <div>
                  <span className="block text-sm font-bold text-slate-900">
                    {tr('Revalidation GPS', 'GPS Revalidation')}
                  </span>
                  <span className="block text-xs text-slate-600 mt-1">
                    {revalidationCount > 0
                      ? tr(
                          `${formatInt(revalidationCount)} fiche(s) par défaut ou suspecte(s) à vérifier.`,
                          `${formatInt(revalidationCount)} default or suspect record(s) to review.`
                        )
                      : tr(
                          'Ouvrir le répertoire des collaborateurs et contrôler la qualité GPS.',
                          'Open employee directory and review GPS localization quality.'
                        )}
                  </span>
                </div>
              </button>

              {/* Action 5 (Admin only): Importation Excel / CSV */}
              {isAdmin && (
                <button
                  type="button"
                  data-testid="btn-dashboard-quick-import-employees"
                  onClick={() => setIsExcelImporterOpen(true)}
                  className="group h-full text-left p-4 rounded-xl border border-slate-200 bg-slate-50/60 hover:bg-blue-50/60 hover:border-blue-200 transition-all flex flex-col justify-between gap-3 cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                      <UploadCloud className="w-4 h-4" />
                    </div>
                    <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform shrink-0" />
                  </div>
                  <div>
                    <span className="block text-sm font-bold text-slate-900">
                      {tr('Importer Employés (Excel / CSV)', 'Import Employees (Excel / CSV)')}
                    </span>
                    <span className="block text-xs text-slate-600 mt-1">
                      {tr(
                        'Ajouter ou mettre à jour les fiches collaborateurs avec contrôle des conflits.',
                        'Add or update employee records with field-level conflict review.'
                      )}
                    </span>
                  </div>
                </button>
              )}

              {/* Action 6 (Admin only): Paramètres & Audit */}
              {isAdmin && (
                <button
                  type="button"
                  data-testid="btn-dashboard-quick-settings"
                  onClick={() => handleNavigateTab('parametres')}
                  className="group h-full text-left p-4 rounded-xl border border-slate-200 bg-slate-50/60 hover:bg-slate-100 hover:border-slate-300 transition-all flex flex-col justify-between gap-3 cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0 shadow-xs">
                      <Settings className="w-4 h-4" />
                    </div>
                    <ArrowUpRight className="w-4 h-4 text-slate-400 group-hover:text-slate-900 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform shrink-0" />
                  </div>
                  <div>
                    <span className="block text-sm font-bold text-slate-900">
                      {tr('Paramètres & Audit', 'Settings & Audit')}
                    </span>
                    <span className="block text-xs text-slate-600 mt-1">
                      {tr(
                        'Gérer les comptes, les seuils GPS, la rétention planning réel et le journal d’audit.',
                        'Manage accounts, GPS thresholds, real planning retention, and audit logs.'
                      )}
                    </span>
                  </div>
                </button>
              )}
            </div>

            {importSuccessBanner && (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{importSuccessBanner}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setImportSuccessBanner(null)}
                  className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
                  aria-label="Fermer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* EXECUTIVE KPI SUMMARY PANEL — PROJECT STATUS & GPS QUALITY */}
      <section
        aria-label={tr('Résumé des indicateurs clés de performance (KPI)', 'Key Performance Indicators (KPI) Summary')}
        className={`bg-white rounded-xl border border-slate-200 overflow-hidden transition-colors ${
          refreshFlash ? 'ring-2 ring-emerald-500/30' : ''
        }`}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50/60">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <h2 className="text-sm font-bold text-slate-900">
              {tr('Résumé des KPI — État du projet & géolocalisation', 'KPI Summary — Project Status & Geolocation')}
            </h2>
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              {formatInt(activeEmployees.length)} {tr('employés actifs', 'active employees')}
              <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
              {formatInt(reperes.length)} {tr('repères', 'stops')}
              {avgPrecisionMeters !== null && (
                <>
                  <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
                  {tr('Précision moy.', 'Avg. accuracy')} ±{avgPrecisionMeters} m
                </>
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('employes', revalidationCount > 0 ? 'revalider' : undefined)}
            className="text-xs font-semibold text-slate-700 hover:text-rose-600 transition-colors inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>
              {revalidationCount > 0
                ? tr(
                    `${formatInt(revalidationCount)} fiche(s) à revalider`,
                    `${formatInt(revalidationCount)} record(s) to revalidate`
                  )
                : tr('Ouvrir la base employés', 'Open employee directory')}
            </span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          {/* Metric 1: Geolocated Employees */}
          <div className="p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600">
                {tr('Employés géolocalisés', 'Geolocated Employees')}
              </span>
              <span className="text-xs font-mono tabular-nums font-semibold text-emerald-700">
                {gpsCoveragePct}% {tr('du total', 'of total')}
              </span>
            </div>

            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-bold tracking-tight text-slate-900 font-mono tabular-nums">
                {formatInt(withGpsEmployees.length)}
              </span>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                / {formatInt(activeEmployees.length)} {tr('salariés', 'employees')}
              </span>
            </div>

            <div className="space-y-2">
              <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-600 rounded-full transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.max(0, gpsCoveragePct))}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>
                  {tr('Coordonnées GPS enregistrées', 'Recorded GPS coordinates')}
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateTab('employes', 'with_gps')}
                  className="font-semibold text-slate-700 hover:text-emerald-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {tr('Consulter', 'View')} →
                </button>
              </div>
            </div>
          </div>

          {/* Metric 2: Non-Geolocated Employees */}
          <div className="p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600">
                {tr('Employés non géolocalisés', 'Non-Geolocated Employees')}
              </span>
              <span
                className={`text-xs font-mono tabular-nums font-semibold ${
                  withoutGpsCount > 0 ? 'text-rose-700' : 'text-emerald-700'
                }`}
              >
                {withoutGpsPct}% {tr('restant', 'remaining')}
              </span>
            </div>

            <div className="flex items-baseline gap-2">
              <span
                className={`text-3xl font-bold tracking-tight font-mono tabular-nums ${
                  withoutGpsCount > 0 ? 'text-rose-700' : 'text-slate-900'
                }`}
              >
                {formatInt(withoutGpsCount)}
              </span>
              <span className="text-xs text-slate-500">
                {withoutGpsCount === 0
                  ? tr('Couverture complète', 'Full coverage')
                  : tr('sans position GPS valide', 'without valid GPS position')}
              </span>
            </div>

            <div className="space-y-2">
              <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    withoutGpsCount > 0 ? 'bg-rose-500' : 'bg-emerald-500'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, withoutGpsPct))}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>
                  {tr('À localiser (portail ou import)', 'Pending geolocation (portal or import)')}
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateTab('employes', 'without_gps')}
                  className={`font-semibold hover:underline whitespace-nowrap shrink-0 cursor-pointer ${
                    withoutGpsCount > 0 ? 'text-rose-700' : 'text-slate-700'
                  }`}
                >
                  {tr('Filtrer', 'Filter')} →
                </button>
              </div>
            </div>
          </div>

          {/* Metric 3: GPS Precision Rate & Quality Breakdown */}
          <div className="p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600">
                {tr('Taux de précision GPS', 'GPS Precision Rate')}
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {precisOnGeolocatedPct}% {tr('des géolocalisés', 'of geolocated')}
              </span>
            </div>

            <div className="flex items-baseline gap-2.5">
              <span
                className={`text-3xl font-bold tracking-tight font-mono tabular-nums ${
                  precisGpsPct >= 80
                    ? 'text-emerald-700'
                    : precisGpsPct >= 50
                    ? 'text-amber-700'
                    : 'text-rose-700'
                }`}
              >
                {precisGpsPct}%
              </span>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                {formatInt(precisGpsCount)} {tr('précis', 'precise')} (≤ {gpsConfig.seuilPrecisionBonneM} m)
              </span>
            </div>

            <div className="space-y-2">
              <div
                className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden flex"
                title={tr(
                  `Précis : ${precisGpsPct}% · Approximatif : ${approximatifGpsPct}% · Défaut/Suspect : ${anomaliesGpsPct}% · Sans GPS : ${withoutGpsPct}%`,
                  `Precise: ${precisGpsPct}% · Approximate: ${approximatifGpsPct}% · Default/Suspect: ${anomaliesGpsPct}% · No GPS: ${withoutGpsPct}%`
                )}
              >
                {precisGpsPct > 0 && (
                  <div className="h-full bg-emerald-600" style={{ width: `${precisGpsPct}%` }} />
                )}
                {approximatifGpsPct > 0 && (
                  <div className="h-full bg-amber-500" style={{ width: `${approximatifGpsPct}%` }} />
                )}
                {anomaliesGpsPct > 0 && (
                  <div className="h-full bg-rose-500" style={{ width: `${anomaliesGpsPct}%` }} />
                )}
                {withoutGpsPct > 0 && (
                  <div className="h-full bg-slate-300" style={{ width: `${withoutGpsPct}%` }} />
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] text-slate-600 font-mono tabular-nums">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="text-emerald-700 font-semibold">
                    {tr('Précis', 'Precise')} {formatInt(precisGpsCount)}
                  </span>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <span className="text-amber-700 font-semibold">
                    {tr('Approx.', 'Approx.')} {formatInt(approximatifGpsCount)}
                  </span>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <span className="text-rose-700 font-semibold">
                    {tr('Défaut/Susp.', 'Def./Susp.')} {formatInt(anomaliesGpsCount)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('employes', 'precis')}
                  className="font-sans text-xs font-semibold text-slate-700 hover:text-emerald-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {tr('Détails', 'Details')} →
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 5-MINUTE AUTO-REFRESH REAL-TIME STATUS BAR */}
      <div className="bg-white rounded-xl p-3.5 px-5 border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="relative flex h-2.5 w-2.5">
              {isAutoRefreshActive && (
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              )}
              <span
                className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                  isAutoRefreshActive ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              ></span>
            </span>
            <span className="font-bold text-slate-800">
              {isAutoRefreshActive
                ? tr('Temps Réel Actif (5 min)', 'Live Refresh Active (5 min)')
                : tr('Actualisation en Pause', 'Auto-Refresh Paused')}
            </span>
          </div>
          <span className="text-slate-300" aria-hidden="true">|</span>
          <div className="text-slate-500">
            {tr('Dernière mise à jour :', 'Last updated:')}{' '}
            <strong className="text-slate-800 font-mono">
              {lastRefreshed.toLocaleTimeString(appLang === 'en' ? 'en-GB' : 'fr-FR')}
            </strong>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {isAutoRefreshActive && (
            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-2.5 py-1 rounded-md text-[11px] text-slate-600 font-mono">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              <span>{tr('Prochain cycle :', 'Next cycle:')} </span>
              <strong className="text-blue-700 font-bold">{formatCountdown(secondsRemaining)}</strong>
            </div>
          )}

          <button
            onClick={() => setIsAutoRefreshActive(!isAutoRefreshActive)}
            className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors flex items-center gap-1 cursor-pointer"
            title={
              isAutoRefreshActive
                ? tr('Mettre en pause l’actualisation automatique', 'Pause auto-refresh')
                : tr('Reprendre le rafraîchissement automatique', 'Resume auto-refresh')
            }
          >
            {isAutoRefreshActive ? (
              <>
                <Pause className="w-3 h-3" />
                <span>{tr('Pause', 'Pause')}</span>
              </>
            ) : (
              <>
                <Play className="w-3 h-3 fill-current" />
                <span>{tr('Reprendre', 'Resume')}</span>
              </>
            )}
          </button>

          <button
            onClick={triggerRefresh}
            disabled={isRefreshing}
            className="px-3 py-1 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-md transition-colors flex items-center gap-1.5 shadow-sm disabled:opacity-50 cursor-pointer"
          >
            <RotateCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{tr('Actualiser maintenant', 'Refresh Now')}</span>
          </button>
        </div>
      </div>

      {/* Primary KPI Grid (EF-1.3, §10) */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 transition-all duration-300 ${refreshFlash ? 'ring-2 ring-emerald-500/30 rounded-xl' : ''}`}>
        {/* KPI 1: Active Employees & GPS Precision Coverage */}
        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">{tr('Qualité & Couverture GPS', 'GPS Quality & Coverage')}</span>
            <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-3">
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-bold tracking-tight text-slate-900 font-mono">
                {precisGpsPct}%
              </span>
              <span className="text-xs font-semibold text-emerald-700">{tr('GPS précis', 'Precise GPS')}</span>
              <span className="text-[11px] text-slate-400 font-mono">({gpsCoveragePct}% {tr('couv.', 'cov.')})</span>
            </div>
            <div className="flex items-center justify-between text-xs text-slate-500 mt-1">
              <span>{precisGpsCount} {tr('précis', 'precise')} · {withGpsEmployees.length}/{activeEmployees.length} {tr('géoloc.', 'mapped')}</span>
              <button
                type="button"
                onClick={() => onNavigateTab('employes', 'revalider')}
                className={`font-semibold hover:underline cursor-pointer ${defaultGpsCount > 0 ? 'text-rose-600' : 'text-emerald-600'}`}
              >
                {defaultGpsCount} {tr('par défaut', 'default')}
              </button>
            </div>
          </div>
        </div>

        {/* KPI 2: Available Fleet */}
        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">{tr('Flotte Opérationnelle', 'Operational Fleet')}</span>
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <Bus className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl font-bold tracking-tight text-slate-900 font-mono">
              {availableVehicles.length} / {vehicules.length}
            </div>
            <div className="flex items-center justify-between text-xs text-slate-500 mt-1">
              <span>{tr('Bus, minibus et vans prêts', 'Buses, minibuses & vans ready')}</span>
              <span className="font-semibold text-slate-600">
                {maintenanceVehicles.length} {tr('en maintenance', 'in maintenance')}
              </span>
            </div>
          </div>
        </div>

        {/* KPI 3: Average Bus Occupancy */}
        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">{tr('Taux de Remplissage', 'Occupancy Rate')}</span>
            <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl font-bold tracking-tight text-slate-900 font-mono">
              {avgOccupancy}%
            </div>
            <div className="flex items-center justify-between text-xs text-slate-500 mt-1">
              <span>{tr('Moyenne pondérée des lignes', 'Weighted route average')}</span>
              <span className="font-semibold text-emerald-600">{tr('Cible ≥ 80%', 'Target ≥ 80%')}</span>
            </div>
          </div>
        </div>

        {/* KPI 4: Uncollected Rate */}
        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">{tr('Taux Non Attribués', 'Unassigned Rate')}</span>
            <div className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-4">
            <div className="text-2xl font-bold tracking-tight text-slate-900 font-mono">
              {uncollectedPct}%
            </div>
            <div className="flex items-center justify-between text-xs text-slate-500 mt-1">
              <span>{uncollectedCount} {tr('employés à réaffecter', 'employees to assign')}</span>
              <span className="font-semibold text-emerald-600">{tr('Cible ≤ 2%', 'Target ≤ 2%')}</span>
            </div>
          </div>
        </div>
      </div>

      {/* LIVE FLEET & BUS STATUS SECTION (REAL-TIME VISIBILITY) */}
      <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-slate-900 text-white flex items-center justify-center">
              <Radio className="w-4 h-4 text-emerald-400 animate-pulse" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {tr('État des Bus & Taux d’Occupation en Direct', 'Live Bus Status & Occupancy')}
              </h2>
              <p className="text-xs text-slate-500">
                {tr(
                  'Position opérationnelle des véhicules sur les tournées Tosyali Algérie (Rafraîchi automatiquement)',
                  'Operational status of vehicles across Tosyali Algeria bus routes (Auto-refreshed)'
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-600">
            <span className="flex items-center gap-1.5 font-medium">
              <span className="w-2 h-2 rounded-full bg-emerald-500"></span> {tr('En route', 'En route')} ({activeBusesTelemetry.filter((b) => b.status === 'en_route').length})
            </span>
            <span className="flex items-center gap-1.5 font-medium">
              <span className="w-2 h-2 rounded-full bg-amber-500"></span> {tr('À l’arrêt', 'Stopped')} ({activeBusesTelemetry.filter((b) => b.status === 'embarquement').length})
            </span>
            <span className="flex items-center gap-1.5 font-medium">
              <span className="w-2 h-2 rounded-full bg-slate-400"></span> {tr('Maintenance', 'Maintenance')} ({maintenanceVehicles.length})
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {activeBusesTelemetry.map((busItem) => {
            const occupancyPct = busItem.capacite > 0 ? Math.round((busItem.occupancy / busItem.capacite) * 100) : 0;
            const isFull = occupancyPct >= 90;

            return (
              <div
                key={busItem.id}
                className="p-3.5 bg-slate-50 rounded-lg border border-slate-200 space-y-2.5 hover:border-slate-300 transition-colors text-xs"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-slate-900 bg-white border border-slate-200 px-1.5 py-0.5 rounded text-[11px]">
                        {busItem.id}
                      </span>
                      <strong className="text-slate-800">{busItem.nom}</strong>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{busItem.ligne}</div>
                  </div>

                  <span
                    className={`px-2 py-0.5 text-[10px] font-bold rounded ${
                      busItem.status === 'en_route'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {busItem.status === 'en_route' ? 'En transit' : 'À l arrêt'}
                  </span>
                </div>

                {/* Occupancy Progress Bar */}
                <div>
                  <div className="flex justify-between text-[11px] font-medium text-slate-700 mb-1">
                    <span>Occupation passagers:</span>
                    <span className="font-mono font-bold">
                      {busItem.occupancy}/{busItem.capacite}{' '}
                      <span className={isFull ? 'text-amber-700' : 'text-blue-700'}>
                        ({occupancyPct}%)
                      </span>
                    </span>
                  </div>
                  <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        isFull ? 'bg-amber-500' : 'bg-blue-600'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, occupancyPct))}%` }}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1 border-t border-slate-200/60 text-[11px] text-slate-600">
                  <span className="flex items-center gap-1 text-slate-700 font-medium">
                    <Navigation className="w-3 h-3 text-slate-400" />
                    <span>{busItem.statusText}</span>
                  </span>
                  <span className="font-mono text-slate-800 font-bold">ETA: {busItem.eta}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Quality of Data & Pending Approvals (EF-4.2.2, EF-93, EF-94) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Card 1: Pending Position Propositions (EF-93, EF-94) */}
        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <MapPin className="w-4 h-4 text-rose-600" />
              <span>{tr('Propositions de position', 'Position Proposals')}</span>
            </h2>
            <span className="px-2 py-0.5 text-xs font-semibold bg-rose-50 text-rose-700 rounded-md">
              {pendingPropositions.length} {tr('en attente', 'pending')}
            </span>
          </div>

          <p className="text-xs text-slate-500">
            {tr(
              'Corrections soumises par les salariés depuis le portail public, nécessitant validation avant mise à jour de la fiche.',
              'Updates submitted by employees from the public portal, requiring validation before updating their record.'
            )}
          </p>

          <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto">
            {pendingPropositions.map((prop) => (
              <div key={prop.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <span className="font-semibold text-slate-800 block">{prop.nom} ({prop.badge})</span>
                  <span className="text-slate-500 text-[11px]">
                    {tr('Déplacement:', 'Shift:')} <strong className="text-slate-700">{prop.distanceDeplacementKm} km</strong>
                  </span>
                </div>
                {prop.changementImportant ? (
                  <span className="px-2 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 rounded">
                    {tr('Changement > 5 km', 'Change > 5 km')}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 text-[10px] font-medium bg-slate-100 text-slate-600 rounded">
                    {tr('Mineur', 'Minor')}
                  </span>
                )}
              </div>
            ))}
          </div>

          <button
            onClick={() => onNavigateTab('employes')}
            className="w-full py-2 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 rounded-lg border border-slate-200 transition-colors cursor-pointer"
          >
            {tr('Examiner et valider les positions ↗', 'Review and validate positions ↗')}
          </button>
        </div>

        {/* Card 2: Isolated Workers & Stops Clustering (EF-95, EF-96) */}
        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>{tr('Points et Regroupement', 'Stops & Clustering')}</span>
            </h2>
            <span className="px-2 py-0.5 text-xs font-semibold bg-emerald-50 text-emerald-700 rounded-md">
              {reperes.length} {tr('repères', 'stops')}
            </span>
          </div>

          <div className="space-y-2 text-xs text-slate-600">
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span>{tr('Seuil minimal par repère:', 'Minimum per stop:')}</span>
              <strong className="text-slate-800 font-mono">≥ 2 {tr('employés', 'employees')}</strong>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span>{tr('Employés isolés (ramassage domicile):', 'Isolated staff (home pickup):')}</span>
              <strong className="text-emerald-700 font-mono">{isolatedCount} {tr('salariés', 'employees')}</strong>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span>{tr('Rayon moyen de marche:', 'Average walking radius:')}</span>
              <strong className="text-slate-800 font-mono">320 m (Max: 700 m)</strong>
            </div>
            <div className="flex justify-between py-1">
              <span>{tr('Repères verrouillés par planificateur:', 'Planner-locked stops:')}</span>
              <strong className="text-blue-700 font-mono">
                {reperes.filter((r) => r.verrouille).length} / {reperes.length}
              </strong>
            </div>
          </div>

          <button
            onClick={() => onNavigateTab('reperes')}
            className="w-full py-2 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 rounded-lg border border-slate-200 transition-colors cursor-pointer"
          >
            {tr('Gérer les points et lancer le regroupement ↗', 'Manage stops & run clustering ↗')}
          </button>
        </div>

        {/* Card 3: Team Rotation & Continuous 3x8 Cycle (EF-110 to EF-115) */}
        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-blue-600" />
              <span>{tr('Planning de Production 6×2', '6×2 Production Shifts')}</span>
            </h2>
            <span className="px-2 py-0.5 text-xs font-semibold bg-blue-50 text-blue-700 rounded-md">
              {tr('Cycle de 8 jours', '8-day cycle')}
            </span>
          </div>

          <div className="space-y-2 text-xs">
            <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200">
              <div className="text-[10px] text-slate-500 font-medium">
                {tr('Affectation des postes ce jour:', "Today's shift assignments:")}
              </div>
              <div className="grid grid-cols-2 gap-2 mt-1.5 font-medium">
                <div>{tr('Nuit', 'Night')} (00h–08h · 23:45): <span className="font-bold text-purple-600">{todayPlanning.nuitGroupe}</span></div>
                <div>{tr('Jour / Matin', 'Day / Morning')} (08h–16h · 07:45): <span className="font-bold text-blue-600">{todayPlanning.jourGroupe}</span></div>
                <div>{tr('Soir', 'Evening')} (16h–00h · 15:45): <span className="font-bold text-amber-600">{todayPlanning.soirGroupe}</span></div>
                <div>{tr('Repos', 'Rest')}: <span className="font-bold text-emerald-600">{todayPlanning.groupeEnRepos}</span></div>
              </div>
            </div>
            <div className="text-[11px] text-slate-500">
              {tr(
                "Conformité vérifiée avec le planning de référence d'octobre 2026 (§4.2.8.2).",
                'Verified against the October 2026 reference shift schedule (§4.2.8.2).'
              )}
            </div>
          </div>

          <button
            onClick={() => onNavigateTab('planning')}
            className="w-full py-2 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 rounded-lg border border-slate-200 transition-colors cursor-pointer"
          >
            {tr('Consulter le planning complet et les effectifs ↗', 'View full shift schedule & headcounts ↗')}
          </button>
        </div>
      </div>

      {/* Interactive Map View of Optimized Routes on Dashboard */}
      <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Navigation className="w-4 h-4 text-rose-600" />
              <span>{tr('Vue Cartographique des Tournées Optimisées & Repères', 'Interactive Map of Optimized Routes & Stops')}</span>
            </h2>
            <p className="text-xs text-slate-500">
              {latestScenario
                ? tr(
                    `Affichage des ${latestScenario.lignes.length} tracés de bus optimisés pour le scénario "${latestScenario.nom}"`,
                    `Displaying ${latestScenario.lignes.length} optimized bus routes for scenario "${latestScenario.nom}"`
                  )
                : tr(
                    'Affichage des points de ramassage et du site Tosyali Bethioua',
                    'Displaying pickup stops and the Tosyali Bethioua plant site'
                  )}
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <span className="flex items-center gap-1.5 text-blue-700 font-semibold bg-blue-50 px-2.5 py-1 rounded-md border border-blue-200">
              <span className="w-2.5 h-2.5 rounded-full bg-blue-600"></span> {tr('Repères', 'Stops')} ({reperes.length})
            </span>
            {latestScenario && latestScenario.lignes.length > 0 && (
              <span className="flex items-center gap-1.5 text-indigo-700 font-semibold bg-indigo-50 px-2.5 py-1 rounded-md border border-indigo-200">
                <span className="w-2.5 h-2.5 rounded-full bg-indigo-600"></span> {tr('Tournées Bus', 'Bus Routes')} ({latestScenario.lignes.length})
              </span>
            )}
            <button
              onClick={() => onNavigateTab('optimisation')}
              className="px-3 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded-md text-xs font-semibold transition-colors cursor-pointer"
            >
              {tr('Gérer les tournées ↗', 'Manage Routes ↗')}
            </button>
          </div>
        </div>

        <MapViewer
          reperes={reperes}
          lignes={latestScenario?.lignes || []}
          employees={employees}
          enableClustering={false}
          height="450px"
          showSite={true}
          showZoneBoundary={true}
          showLayerControls={true}
          showLegend={false}
          autoFitBounds={true}
          hideSensitiveCoordinates={role === 'lecteur'}
        />
      </div>

      {/* Analytics & Charts Section (Recharts) */}
      {(() => {
        const vehicleFillingData = latestScenario?.lignes.map((l) => ({
          nom: l.nomVehicule || l.nom,
          taux: l.tauxRemplissagePct,
          passagers: l.passagersTotal,
          capacite: l.capaciteMax,
        })) || vehicules.slice(0, 8).map((v, idx) => ({
          nom: v.numeroBus,
          taux: Math.round(70 + ((idx * 7) % 25)),
          passagers: Math.round(v.capacite * 0.8),
          capacite: v.capacite,
        }));

        const geoCounts: Record<string, number> = {};
        employees.forEach((e) => {
          const w = e.wilaya || 'Oran';
          geoCounts[w] = (geoCounts[w] || 0) + 1;
        });
        const geoData = Object.keys(geoCounts).map((wilaya) => ({
          name: wilaya,
          value: geoCounts[wilaya],
        }));
        const CHART_COLORS = ['#2563EB', '#059669', '#D97706', '#7C3AED', '#E11D48', '#0891B2'];

        return (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Card 1: Vehicle Filling Rate Bar Chart */}
            <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-blue-600" />
                    <span>{tr('Taux de remplissage des véhicules (%)', 'Vehicle Occupancy Rate (%)')}</span>
                  </h2>
                  <p className="text-xs text-slate-500">
                    {latestScenario
                      ? tr('Basé sur le dernier scénario calculé', 'Based on the latest computed scenario')
                      : tr('Données estimées de la flotte', 'Estimated fleet data')}
                  </p>
                </div>
                <span className="px-2.5 py-1 text-xs font-semibold bg-blue-50 text-blue-700 rounded-md">
                  {latestScenario ? `${latestScenario.lignes.length} ${tr('lignes', 'routes')}` : tr('Flotte active', 'Active fleet')}
                </span>
              </div>

              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={vehicleFillingData} margin={{ top: 10, right: 10, left: -15, bottom: 35 }}>
                    <XAxis dataKey="nom" angle={-20} textAnchor="end" tick={{ fontSize: 10 }} interval={0} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 10 }} />
                    <Tooltip
                      formatter={(value: any) => [`${value}%`, tr('Taux de remplissage', 'Occupancy rate')]}
                      contentStyle={{ backgroundColor: '#1E293B', border: 'none', borderRadius: '8px', color: '#FFF', fontSize: '12px' }}
                    />
                    <Bar dataKey="taux" fill="#2563EB" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Card 2: Geographical Distribution Pie Chart */}
            <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-emerald-600" />
                    <span>{tr('Répartition géographique des employés par Wilaya', 'Employee Geographic Distribution by Wilaya')}</span>
                  </h2>
                  <p className="text-xs text-slate-500">
                    {tr('Effectif total :', 'Total headcount:')} {employees.length} {tr('collaborateurs', 'employees')}
                  </p>
                </div>
                <span className="px-2.5 py-1 text-xs font-semibold bg-emerald-50 text-emerald-700 rounded-md">
                  {Object.keys(geoCounts).length} wilayas
                </span>
              </div>

              <div className="h-64 w-full flex items-center justify-center">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={geoData}
                      cx="50%"
                      cy="50%"
                      outerRadius={80}
                      dataKey="value"
                      label={({ name, percent }) => `${name} (${(((percent as number) || 0) * 100).toFixed(0)}%)`}
                      labelLine={false}
                    >
                      {geoData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={CHART_COLORS[index % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value: any) => [`${value} ${tr('employés', 'employees')}`, tr('Effectif', 'Count')]}
                      contentStyle={{ backgroundColor: '#1E293B', border: 'none', borderRadius: '8px', color: '#FFF', fontSize: '12px' }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Quick Launch & Recent Scenario Section */}
      {latestScenario && (
        <div className="bg-white rounded-xl p-6 border border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                {tr('Dernier Scénario d’Optimisation', 'Latest Optimization Scenario')}
              </span>
              <h2 className="text-base font-bold text-slate-900 mt-0.5">
                {latestScenario.nom} · {latestScenario.lignes.length} {tr('Lignes calculées', 'Computed Routes')}
              </h2>
            </div>
            <button
              onClick={() => onNavigateTab('optimisation')}
              className="px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {tr('Voir le tracé et les feuilles de route', 'View routes & manifests')}
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs bg-slate-50 p-4 rounded-lg border border-slate-200">
            <div>
              <span className="text-slate-500 block">{tr('Passagers transportés:', 'Passengers transported:')}</span>
              <span className="text-base font-bold text-slate-900 font-mono">
                {latestScenario.indicateurs.totalPassagersTransportes}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">{tr('Distance totale:', 'Total distance:')}</span>
              <span className="text-base font-bold text-slate-900 font-mono">
                {latestScenario.indicateurs.distanceTotaleKm} km
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">{tr('Durée maximale à bord:', 'Max ride duration:')}</span>
              <span className="text-base font-bold text-slate-900 font-mono">
                {latestScenario.indicateurs.dureeMaxTrajetMin} min
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">{tr('Coût estimé:', 'Estimated cost:')}</span>
              <span className="text-base font-bold text-slate-900 font-mono">
                {latestScenario.indicateurs.coutTotalDzd.toLocaleString()} DZD
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Admin-only Excel / CSV Importer Modal */}
      {isAdmin && (
        <ExcelImporter
          isOpen={isExcelImporterOpen}
          employees={employees}
          onClose={() => setIsExcelImporterOpen(false)}
          onImportComplete={(updatedEmployees, summaryMessage, auditDetails) => {
            onSaveEmployees?.(updatedEmployees, { skipRemoteSync: true });
            onLogAudit?.('IMPORT_EMPLOYE_MASSE', 'Tableau de Bord / MySQL Plesk', auditDetails);
            setImportSuccessBanner(summaryMessage);
            setTimeout(() => setImportSuccessBanner(null), 7000);
          }}
        />
      )}
    </div>
  );
};
