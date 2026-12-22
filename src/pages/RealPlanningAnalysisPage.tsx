import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  ActiveImportSyncIndicator,
  ConstructionAlgorithm,
  Employee,
  PlanningReelChartsSnapshot,
  PlanningReelDailyPivotedRow,
  PlanningReelDailyStat,
  PlanningReelDeviationReport,
  PlanningReelGroupDetailSummary,
  PlanningReelImport,
  PlanningReelLigne,
  PosteReel,
  Repere,
  ScenarioOptimisation,
  ShiftType,
  UserRole,
  Vehicule,
} from '../types';
import {
  buildAllGroupDetailSummaries,
  buildEmployeeMatriculeIndex,
  buildRealPlanningLinesCacheKey,
  computeGroupDetailCurveSeries,
  computeRealPlanningAnalysisFingerprint,
  exportPlanningDailyStatsToCsv,
  exportPresentEmployeesQualityToCsv,
  exportShiftDeviationsToCsv,
  getCachedRealPlanningLines,
  invalidateCachedRealPlanningLines,
  invalidateLocalRealPlanningSnapshots,
  isValidChartsSnapshot,
  loadLocalRealPlanningSnapshot,
  matchesRealPlanningGroupFilter,
  normalizeRealPlanningShift,
  REAL_PLANNING_ANALYSIS_SCHEMA_VERSION,
  REAL_PLANNING_DEFAULT_GROUP_KEYS,
  resolveEmployeeByRawMatricule,
  saveLocalRealPlanningSnapshot,
  setCachedRealPlanningLines,
} from '../lib/realPlanning';
import {
  runBuildCircuitReelInWorker,
  runDeviationAnalysisInWorker,
  WorkerRunHandle,
} from '../lib/realPlanningWorkerClient';
import {
  abandonFailedImport,
  deletePlanningReelImport,
  downloadOriginalPlanningFile,
  fetchCachedPlanningAnalysis,
  fetchPlanningReelImports,
  fetchPlanningReelLignesPaginated,
  fetchStatsPlanningReelRpc,
  saveCachedPlanningAnalysis,
} from '../lib/realPlanningSupabase';
import { classerPrecisionGps } from '../lib/gpsPrecision';
import { StorageService } from '../lib/storage';
import { RealPlanningImportWizard } from '../components/RealPlanningImportWizard';
import { MapViewer } from '../components/MapViewer';
import { useI18n } from '../lib/i18n';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import {
  Upload,
  FileSpreadsheet,
  Download,
  Trash2,
  BarChart3,
  AlertTriangle,
  MapPin,
  Route,
  Loader2,
  RefreshCw,
  X,
  Ban,
  ShieldAlert,
  Sparkles,
  Flame,
  ArrowRight,
  Clock,
  CheckCircle2,
  Users,
  HelpCircle,
  Flag,
} from 'lucide-react';
import {
  ALL_DESIGNATED_DEPARTS_ID,
  NO_CUSTOM_DEPART_ID,
  SITE_TOSYALI_ENDPOINT_ID,
  getDesignatedDepartReperes,
} from '../lib/circuitEndpoint';

interface RealPlanningAnalysisPageProps {
  employees: Employee[];
  reperes: Repere[];
  vehicules: Vehicule[];
  role: UserRole;
  actorName: string;
  imports: PlanningReelImport[];
  initialSelectedImportId?: string | null;
  onImportsChange: (imports: PlanningReelImport[]) => void;
  onSaveEmployees: (
    updated: Employee[],
    options?: { skipRemoteSync?: boolean }
  ) => Promise<{ success: boolean; error?: string }> | void;
  onSaveScenario: (
    scenario: ScenarioOptimisation
  ) => Promise<{ success: boolean; queued?: boolean; error?: string }> | void;
  onOpenScenarioInOptimization: (scenario: ScenarioOptimisation) => void;
  onLogAudit: (action: string, objet: string, details: string) => void;
  onSyncIndicatorChange?: (indicator: ActiveImportSyncIndicator | null) => void;
}

type DailyPivotedRow = PlanningReelDailyPivotedRow;

export { normalizeRealPlanningShift };

function normalizePlanningReelLinesShift(rows: PlanningReelLigne[]): PlanningReelLigne[] {
  return rows.map((row) => {
    const normalized =
      normalizeRealPlanningShift(row.posteReel) ??
      normalizeRealPlanningShift(row.codeOrigine) ??
      row.posteReel;
    if (normalized === row.posteReel) return row;
    return {
      ...row,
      posteReel: normalized,
      motifAbsence: normalized === 'ABSENT' ? (row.motifAbsence ?? 'autre') : null,
    };
  });
}

function normalizeDailyStatsShift(stats: PlanningReelDailyStat[]): PlanningReelDailyStat[] {
  const merged = new Map<string, PlanningReelDailyStat>();
  for (const s of stats) {
    const normalizedPoste = normalizeRealPlanningShift(s.posteReel) ?? s.posteReel;
    const key = `${s.dateJour}|${normalizedPoste}`;
    const prev = merged.get(key);
    if (prev) {
      prev.effectif += s.effectif;
    } else {
      merged.set(key, {
        dateJour: s.dateJour,
        posteReel: normalizedPoste,
        effectif: s.effectif,
      });
    }
  }
  return Array.from(merged.values());
}

function pivotDailyStats(stats: PlanningReelDailyStat[]): DailyPivotedRow[] {
  const byDate = new Map<string, DailyPivotedRow>();
  for (const s of normalizeDailyStatsShift(stats)) {
    const row = byDate.get(s.dateJour) || {
      dateJour: s.dateJour,
      jour: 0,
      soir: 0,
      nuit: 0,
      repos: 0,
      absent: 0,
      totalPresents: 0,
    };
    if (s.posteReel === 'JOUR') row.jour += s.effectif;
    else if (s.posteReel === 'SOIR') row.soir += s.effectif;
    else if (s.posteReel === 'NUIT') row.nuit += s.effectif;
    else if (s.posteReel === 'REPOS') row.repos += s.effectif;
    else if (s.posteReel === 'ABSENT') row.absent += s.effectif;
    row.totalPresents = row.jour + row.soir + row.nuit;
    byDate.set(s.dateJour, row);
  }
  return Array.from(byDate.values()).sort((a, b) => a.dateJour.localeCompare(b.dateJour));
}

function unpivotDailyRows(rows: DailyPivotedRow[]): PlanningReelDailyStat[] {
  const out: PlanningReelDailyStat[] = [];
  for (const r of rows) {
    const entries: Array<[PosteReel, number]> = [
      ['JOUR', r.jour],
      ['SOIR', r.soir],
      ['NUIT', r.nuit],
      ['REPOS', r.repos],
      ['ABSENT', r.absent],
    ];
    for (const [posteReel, effectif] of entries) {
      if (effectif > 0) out.push({ dateJour: r.dateJour, posteReel, effectif });
    }
  }
  return out;
}

function buildChartsSnapshotFromData(
  rawDailyStats: PlanningReelDailyStat[],
  fetchedLines: PlanningReelLigne[],
  employees: Employee[]
): PlanningReelChartsSnapshot {
  const dailyRows = pivotDailyStats(rawDailyStats);
  let peak: DailyPivotedRow | null = null;
  let trough: DailyPivotedRow | null = null;
  let sumPresents = 0;
  for (const d of dailyRows) {
    sumPresents += d.totalPresents;
    if (!peak || d.totalPresents > peak.totalPresents) peak = d;
    if (!trough || d.totalPresents < trough.totalPresents) trough = d;
  }
  const avgPresents = dailyRows.length > 0 ? Math.round(sumPresents / dailyRows.length) : 0;

  const empIndex = buildEmployeeMatriculeIndex(employees);
  const presentCounts = new Map<string, { employee: Employee; daysPresent: number }>();
  for (const l of fetchedLines) {
    if (l.posteReel === 'REPOS' || l.posteReel === 'ABSENT') continue;
    const emp = resolveEmployeeByRawMatricule(l.matricule, empIndex);
    if (!emp) continue;
    const prev = presentCounts.get(emp.id);
    if (prev) prev.daysPresent++;
    else presentCounts.set(emp.id, { employee: emp, daysPresent: 1 });
  }

  const levels = { exacte: 0, approximative: 0, commune_defaut: 0, absente: 0 };
  const pickupModes = { repere: 0, domicile: 0, nonRattache: 0 };
  const toRevalidateIds: string[] = [];
  const presentEmployeeDays: Array<{ employeeId: string; daysPresent: number }> = [];

  for (const { employee, daysPresent } of presentCounts.values()) {
    presentEmployeeDays.push({ employeeId: employee.id, daysPresent });
    const cls = classerPrecisionGps(employee, employees);
    if (cls.niveau === 'precis') {
      levels.exacte++;
    } else if (cls.niveau === 'approximatif') {
      levels.approximative++;
    } else if (
      cls.niveau === 'defaut_commune' ||
      cls.niveau === 'defaut_daira' ||
      cls.niveau === 'defaut_wilaya' ||
      cls.niveau === 'suspect'
    ) {
      levels.commune_defaut++;
      toRevalidateIds.push(employee.id);
    } else {
      levels.absente++;
      toRevalidateIds.push(employee.id);
    }

    if (employee.modeRamassage === 'domicile') pickupModes.domicile++;
    else if (employee.repereId) pickupModes.repere++;
    else pickupModes.nonRattache++;
  }

  const groupDetailByTeam = buildAllGroupDetailSummaries(fetchedLines, employees, empIndex);

  return {
    schemaVersion: REAL_PLANNING_ANALYSIS_SCHEMA_VERSION,
    rawDailyStats,
    dailyRows,
    peak,
    trough,
    avgPresents,
    presentEmployeeDays,
    gpsQualitySummary: {
      total: presentEmployeeDays.length,
      levels,
      pickupModes,
      toRevalidateIds,
    },
    groupDetailByTeam,
    savedAt: new Date().toISOString(),
  };
}

function formatSavedTime(iso: string | null): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

type CircuitModalHelpKey =
  | 'nom'
  | 'pointDepart'
  | 'algo'
  | 'seuilPresence'
  | 'seuilMinEmployes'
  | 'seed'
  | 'modeJourType'
  | 'modeDatesChoisies'
  | 'datesSelection'
  | 'gpsPrecheck'
  | 'inclureDefaut';

interface CircuitModalHelpContent {
  title: string;
  description: string;
  advice: string;
}

const FieldHelpBadge: React.FC<{
  help: CircuitModalHelpContent;
  align?: 'left' | 'right' | 'center';
  placement?: 'top' | 'bottom';
  onHover?: () => void;
}> = ({ help, align = 'left', placement = 'top', onHover }) => {
  const alignClass =
    align === 'right'
      ? 'right-0'
      : align === 'center'
      ? 'left-1/2 -translate-x-1/2'
      : 'left-0';
  const placementClass = placement === 'bottom' ? 'top-full mt-2' : 'bottom-full mb-2';

  return (
    <span
      className="relative inline-flex items-center group align-middle"
      onMouseEnter={onHover}
      onFocus={onHover}
    >
      <button
        type="button"
        tabIndex={0}
        aria-label={help.title}
        className="inline-flex items-center justify-center text-slate-400 hover:text-rose-600 focus:text-rose-600 focus:outline-none cursor-help transition-colors"
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>
      <span
        role="tooltip"
        className={`pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150 absolute z-40 ${placementClass} ${alignClass} w-64 sm:w-72 p-2.5 rounded-xl bg-slate-900 text-white shadow-xl border border-slate-700 text-[11px] leading-relaxed font-normal text-left whitespace-normal`}
      >
        <span className="font-bold text-white block mb-1">{help.title}</span>
        <span className="text-slate-200 block">{help.description}</span>
        <span className="mt-1.5 pt-1.5 border-t border-slate-700/80 text-emerald-300 font-semibold block">
          {help.advice}
        </span>
      </span>
    </span>
  );
};

export const RealPlanningAnalysisPage: React.FC<RealPlanningAnalysisPageProps> = ({
  employees,
  reperes,
  vehicules,
  role,
  actorName,
  imports,
  initialSelectedImportId,
  onImportsChange,
  onSaveEmployees,
  onSaveScenario,
  onOpenScenarioInOptimization,
  onLogAudit,
  onSyncIndicatorChange,
}) => {
  const { tr } = useI18n();
  const canWrite = role === 'admin' || role === 'planificateur';
  const hideSensitive = role === 'lecteur';

  const [selectedImportId, setSelectedImportId] = useState<string | null>(
    initialSelectedImportId || imports.find((i) => i.statut === 'termine')?.id || imports[0]?.id || null
  );
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const [isRefreshingImports, setIsRefreshingImports] = useState(false);
  const [pageFeedback, setPageFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Delete confirmation modal
  const [importToDelete, setImportToDelete] = useState<PlanningReelImport | null>(null);
  const [isDeletingImport, setIsDeletingImport] = useState(false);

  // Analysis filters
  const [dateDebut, setDateDebut] = useState<string>('');
  const [dateFin, setDateFin] = useState<string>('');
  const [filterShift, setFilterShift] = useState<'TOUS' | PosteReel>('TOUS');
  const [filterGroupe, setFilterGroupe] = useState<string>('TOUS');
  const [filterWilaya, setFilterWilaya] = useState<string>('TOUS');
  const [filterDaira, setFilterDaira] = useState<string>('TOUS');
  const [filterCommune, setFilterCommune] = useState<string>('TOUS');
  const [mapSpecificDate, setMapSpecificDate] = useState<string>('');
  const [showHeatmap, setShowHeatmap] = useState<boolean>(false);

  // Loaded data for selected import
  const [rawDailyStats, setRawDailyStats] = useState<PlanningReelDailyStat[]>([]);
  const [lines, setLines] = useState<PlanningReelLigne[]>([]);
  const [deviationReport, setDeviationReport] = useState<PlanningReelDeviationReport | null>(null);
  const [cachedSnapshot, setCachedSnapshot] = useState<PlanningReelChartsSnapshot | null>(null);
  const [cacheSource, setCacheSource] = useState<'local' | 'supabase' | 'computed' | null>(null);
  const [cacheSavedAt, setCacheSavedAt] = useState<string | null>(null);
  const [isLoadingAnalysis, setIsLoadingAnalysis] = useState<boolean>(false);
  const [isLoadingRawLines, setIsLoadingRawLines] = useState<boolean>(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [activeSubTab, setActiveSubTab] = useState<'courbes' | 'ecarts' | 'gps' | 'carte'>('courbes');
  const [curvesViewMode, setCurvesViewMode] = useState<'global' | 'group_detail'>('global');
  const [selectedDetailGroup, setSelectedDetailGroup] = useState<string>('3X8');

  const [isMarkingRevalidate, setIsMarkingRevalidate] = useState(false);

  // BLOC 4: Create Circuit Réel Scenario Modal
  const [isCircuitModalOpen, setIsCircuitModalOpen] = useState(false);
  const savedOptParams = useMemo(() => StorageService.getOptimizationParams(), []);
  const designatedDepartReperes = useMemo(() => getDesignatedDepartReperes(reperes), [reperes]);
  const getDefaultDepartSelection = useCallback((list: Repere[]): string => {
    const designated = getDesignatedDepartReperes(list);
    if (designated.length === 0) return NO_CUSTOM_DEPART_ID;
    if (designated.length === 1) return designated[0].id;
    return ALL_DESIGNATED_DEPARTS_ID;
  }, []);
  const [crNom, setCrNom] = useState<string>('');
  const [crPointDepartId, setCrPointDepartId] = useState<string>(() => getDefaultDepartSelection(reperes));
  const [crAlgo, setCrAlgo] = useState<ConstructionAlgorithm>(savedOptParams.algoConstruction || 'sweep');
  const [crSeuilPresence, setCrSeuilPresence] = useState<number>(3);
  const [crSeuilMinEmployes, setCrSeuilMinEmployes] = useState<number>(5);
  const [crInclureDefaut, setCrInclureDefaut] = useState<boolean>(false);
  const [crModeRecalcul, setCrModeRecalcul] = useState<'jour_type' | 'dates_choisies'>('jour_type');
  const [crDatesChoisies, setCrDatesChoisies] = useState<string[]>([]);
  const [crSeed, setCrSeed] = useState<number>(42);
  const [isBuildingScenario, setIsBuildingScenario] = useState<boolean>(false);
  const [buildProgressPct, setBuildProgressPct] = useState<number>(0);
  const [buildStage, setBuildStage] = useState<string>('');
  const [buildError, setBuildError] = useState<string | null>(null);
  const [hoveredCircuitHelp, setHoveredCircuitHelp] = useState<CircuitModalHelpKey | null>(null);

  const circuitModalHelp = useMemo<Record<CircuitModalHelpKey, CircuitModalHelpContent>>(
    () => ({
      nom: {
        title: tr('Nom du scénario', 'Scenario name'),
        description: tr(
          'Libellé utilisé pour identifier ce scénario dans l’historique, l’onglet Optimisation et le comparateur.',
          'Label used to identify this scenario in history, the Optimization tab, and comparisons.'
        ),
        advice: tr(
          'Conseil : indiquez la période et vos paramètres clés (ex. « Oct 2026 · Seuil 3j · Sweep ») pour comparer facilement vos essais.',
          'Tip: include the period and key settings (e.g., "Oct 2026 · 3d · Sweep") to easily compare runs.'
        ),
      },
      pointDepart: {
        title: tr('Départ de ligne dédiée (Convergence Tosyali)', 'Dedicated line origin (Tosyali Hub)'),
        description: tr(
          'Désigne le(s) point(s) de ramassage servant de 1er arrêt (Aller) et de terminus final (Retour) pour une ou plusieurs lignes dédiées. Toutes les lignes convergent toujours vers TOSYALI ALGÉRIE et le reste de la flotte garde le routage normal.',
          'Sets pickup point(s) acting as stop #1 (Inbound) and final terminus (Outbound) for 1+ dedicated bus routes. All routes still converge on TOSYALI ALGERIE while other buses keep standard routing.'
        ),
        advice: tr(
          'Conseil : par défaut, les repères marqués « Départ ligne dédiée » dans Repères sont activés automatiquement (1 ou plusieurs lignes si capacité dépassée).',
          'Tip: stops flagged as Dedicated Line Origin in Stops are automatically selected here (spawning multiple buses if capacity requires).'
        ),
      },
      algo: {
        title: tr('Algorithme de construction (Sweep vs Savings)', 'Routing algorithm (Sweep vs Savings)'),
        description: tr(
          'Sweep (Balayage) regroupe les arrêts par secteur angulaire autour du site Tosyali (tournées lisibles par axe). Savings (Clarke & Wright) fusionne les trajets qui économisent le plus de kilomètres.',
          'Sweep clusters stops by angular corridor around Tosyali (clean axis-based routes). Savings (Clarke & Wright) merges routes maximizing km savings.'
        ),
        advice: tr(
          'Conseil : choisissez Sweep pour des lignes géographiques simples par corridor, ou Savings pour minimiser la distance totale.',
          'Tip: pick Sweep for clean corridor routes, or Savings to minimize total mileage.'
        ),
      },
      seuilPresence: {
        title: tr('Seuil de présence minimale (jours)', 'Minimum presence threshold (days)'),
        description: tr(
          'Nombre minimal de jours de présence réelle sur la période pour inclure un employé dans le dimensionnement des circuits.',
          'Minimum real attendance days in the period required to include an employee in circuit sizing.'
        ),
        advice: tr(
          'Conseil : 3 jours (recommandé sur 1 mois) écarte les remplacements isolés. Mettez 1 pour inclure tout le monde, ou 5–8 pour ne cibler que les réguliers.',
          'Tip: 3 days (recommended for a month) filters one-off visits. Use 1 for everyone, or 5–8 for regulars only.'
        ),
      },
      seuilMinEmployes: {
        title: tr('Effectif minimum par circuit', 'Minimum employees per circuit'),
        description: tr(
          'Nombre minimal de passagers requis pour ouvrir une ligne dédiée dans une zone. En dessous, le moteur rattache au circuit voisin ou classe en non ramassés.',
          'Minimum passengers required to create a dedicated route in a zone. Below this, passengers are merged nearby or listed as uncollected.'
        ),
        advice: tr(
          'Conseil : 5 passagers offre un bon équilibre remplissage / couverture. Baissez à 2–3 pour les zones isolées, ou montez à 8–10 pour éviter les bus peu remplis.',
          'Tip: 5 balances fill rate and coverage. Lower to 2–3 for remote areas, or raise to 8–10 to avoid low-occupancy buses.'
        ),
      },
      seed: {
        title: tr('Graine aléatoire (reproductibilité)', 'Random seed (reproducibility)'),
        description: tr(
          'Garantit un calcul 100 % déterministe : mêmes données + même graine produisent exactement les mêmes circuits.',
          'Ensures 100% deterministic optimization: identical inputs + same seed produce identical routes.'
        ),
        advice: tr(
          'Conseil : conservez 42 par défaut. Modifiez-la (ex. 101) uniquement pour tester une variante sur les mêmes données.',
          'Tip: keep 42 by default. Change it (e.g. 101) only to explore an alternative initialization.'
        ),
      },
      modeJourType: {
        title: tr('Jour-type + rejeu quotidien des écarts', 'Typical day + daily deviation replay'),
        description: tr(
          'Calcule un réseau fixe de circuits basé sur le jour-type réel (JOUR/MATIN 08h–16h · SOIR 16h–00h · NUIT 00h–08h), puis rejoue chaque journée du mois pour détecter saturations, bus presque vides et écarts de shift.',
          'Builds a stable typical-day network (DAY / EVENING / NIGHT), then replays every day to flag overflows, underfilled buses, and shift deviations.'
        ),
        advice: tr(
          'Conseil : mode recommandé pour l’exploitation quotidienne (lignes stables faciles à suivre par les chauffeurs et employés).',
          'Tip: recommended for daily operations where drivers and staff need stable fixed routes.'
        ),
      },
      modeDatesChoisies: {
        title: tr('Comparer 3 à 5 dates choisies', 'Compare 3 to 5 selected dates'),
        description: tr(
          'En plus du jour-type, recalcule des circuits optimisés séparément pour 3 à 5 journées précises afin de comparer bus, kilomètres et coûts.',
          'In addition to the typical day, recalculates dedicated routes for 3 to 5 specific dates to compare buses, km, and costs.'
        ),
        advice: tr(
          'Conseil : idéal pour mesurer la sensibilité entre un jour de pic, un jour moyen et un jour de creux.',
          'Tip: ideal for sensitivity studies comparing peak, median, and trough attendance days.'
        ),
      },
      datesSelection: {
        title: tr('Sélection des dates de comparaison', 'Comparison date selection'),
        description: tr(
          'Choisissez jusqu’à 5 journées du planning réel qui seront recalculées et comparées au réseau jour-type.',
          'Pick up to 5 real-planning dates to recalculate and benchmark against the typical-day network.'
        ),
        advice: tr(
          'Conseil : combinez au minimum 1 jour de pic, 1 jour médian et 1 jour de creux pour encadrer le besoin réel en flotte.',
          'Tip: pick at least 1 peak, 1 median, and 1 trough day to bracket your fleet requirements.'
        ),
      },
      gpsPrecheck: {
        title: tr('Pré-contrôle qualité GPS', 'GPS quality pre-check'),
        description: tr(
          'Indique combien d’employés éligibles (≥ seuil de présence) n’ont pas de GPS (exclus en « sans_gps ») ou ont une position par défaut/commune.',
          'Shows how many eligible employees (≥ threshold) lack GPS (excluded as "sans_gps") or only have a default commune position.'
        ),
        advice: tr(
          'Conseil : si le nombre de positions par défaut est élevé, décidez ci-dessous de les inclure ou non dans ce calcul.',
          'Tip: if many employees have default coordinates, use the checkbox below to decide whether to include them.'
        ),
      },
      inclureDefaut: {
        title: tr('Inclure les positions GPS par défaut', 'Include default GPS positions'),
        description: tr(
          'Intègre ou exclut les employés localisés uniquement au centre de leur commune/daïra/wilaya (ou jugés suspects) lors du tracé des circuits.',
          'Includes or excludes employees whose coordinates only point to their commune/daira/wilaya center (or flagged suspect) when routing.'
        ),
        advice: tr(
          'Conseil : cochez pour estimer le nombre réel total de bus à prévoir ; décochez pour un tracé strict basé uniquement sur les GPS fiables.',
          'Tip: check to avoid underestimating total bus count; uncheck for strict routing using only verified GPS points.'
        ),
      },
    }),
    [tr]
  );

  const [analysisProgressPct, setAnalysisProgressPct] = useState<number>(0);
  const [analysisStageLabel, setAnalysisStageLabel] = useState<string>('');
  const buildWorkerRef = useRef<WorkerRunHandle<ScenarioOptimisation> | null>(null);
  const deviationWorkerRef = useRef<WorkerRunHandle<PlanningReelDeviationReport> | null>(null);
  const analysisRequestIdRef = useRef<number>(0);
  const loadedLinesKeyRef = useRef<string | null>(null);
  const employeesRef = useRef<Employee[]>(employees);
  employeesRef.current = employees;

  useEffect(() => {
    return () => {
      buildWorkerRef.current?.cancel();
      deviationWorkerRef.current?.cancel();
    };
  }, []);

  const selectedImport = useMemo(
    () => imports.find((i) => i.id === selectedImportId) || null,
    [imports, selectedImportId]
  );

  useEffect(() => {
    if (initialSelectedImportId && imports.some((i) => i.id === initialSelectedImportId)) {
      setSelectedImportId(initialSelectedImportId);
    } else if (!selectedImportId && imports.length > 0) {
      const preferred = imports.find((i) => i.statut === 'termine') || imports[0];
      setSelectedImportId(preferred.id);
    }
  }, [initialSelectedImportId, imports, selectedImportId]);

  useEffect(() => {
    if (selectedImport) {
      setDateDebut(selectedImport.periodeDebut);
      setDateFin(selectedImport.periodeFin);
      setMapSpecificDate('');
    } else {
      setDateDebut('');
      setDateFin('');
      setRawDailyStats([]);
      setLines([]);
      loadedLinesKeyRef.current = null;
      setDeviationReport(null);
      setCachedSnapshot(null);
      setCacheSource(null);
      setCacheSavedAt(null);
    }
  }, [selectedImport?.id]);

  const showFeedback = (type: 'success' | 'error', message: string) => {
    setPageFeedback({ type, message });
    setTimeout(() => setPageFeedback(null), 5000);
  };

  const analysisFingerprint = useMemo(() => {
    if (!selectedImport || !dateDebut || !dateFin) return '';
    return computeRealPlanningAnalysisFingerprint({
      importRecord: selectedImport,
      periodeDebut: dateDebut,
      periodeFin: dateFin,
      employees,
    });
  }, [selectedImport, dateDebut, dateFin, employees]);

  const currentLinesCacheKey = useMemo(() => {
    if (!selectedImport || !dateDebut || !dateFin) return '';
    return buildRealPlanningLinesCacheKey(selectedImport, dateDebut, dateFin);
  }, [selectedImport, dateDebut, dateFin]);

  const ensureRawLinesLoaded = useCallback(
    async (forceFetch = false): Promise<PlanningReelLigne[]> => {
      if (!selectedImport || !dateDebut || !dateFin || !currentLinesCacheKey) return [];
      if (!forceFetch && loadedLinesKeyRef.current === currentLinesCacheKey && lines.length > 0) {
        return lines;
      }
      if (!forceFetch) {
        const memLines = getCachedRealPlanningLines(currentLinesCacheKey);
        if (memLines) {
          const normalizedMemLines = normalizePlanningReelLinesShift(memLines);
          loadedLinesKeyRef.current = currentLinesCacheKey;
          setLines(normalizedMemLines);
          return normalizedMemLines;
        }
      }
      setIsLoadingRawLines(true);
      try {
        const linesRes = await fetchPlanningReelLignesPaginated(selectedImport.id, dateDebut, dateFin);
        if (linesRes.error) {
          setAnalysisError(linesRes.error);
          return [];
        }
        const normalizedFetched = normalizePlanningReelLinesShift(linesRes.data);
        setCachedRealPlanningLines(currentLinesCacheKey, normalizedFetched);
        loadedLinesKeyRef.current = currentLinesCacheKey;
        setLines(normalizedFetched);
        return normalizedFetched;
      } finally {
        setIsLoadingRawLines(false);
      }
    },
    [selectedImport, dateDebut, dateFin, currentLinesCacheKey, lines]
  );

  const loadAnalysisForSelected = useCallback(
    async (forceRecalculate = false) => {
      if (!selectedImport || !dateDebut || !dateFin || !analysisFingerprint) return;

      const reqId = ++analysisRequestIdRef.current;
      deviationWorkerRef.current?.cancel();
      deviationWorkerRef.current = null;
      setAnalysisError(null);

      // 1) Instant local snapshot restore (memory + localStorage) when inputs are unchanged
      if (!forceRecalculate) {
        const localHit = loadLocalRealPlanningSnapshot(
          selectedImport.id,
          dateDebut,
          dateFin,
          analysisFingerprint
        );
        if (localHit && isValidChartsSnapshot(localHit.chartsSnapshot)) {
          setRawDailyStats(normalizeDailyStatsShift(localHit.chartsSnapshot.rawDailyStats));
          setDeviationReport(localHit.deviationReport);
          setCachedSnapshot(localHit.chartsSnapshot);
          setCacheSource('local');
          setCacheSavedAt(localHit.savedAt || localHit.chartsSnapshot.savedAt);
          const memLines = currentLinesCacheKey ? getCachedRealPlanningLines(currentLinesCacheKey) : null;
          if (memLines) {
            loadedLinesKeyRef.current = currentLinesCacheKey;
            setLines(normalizePlanningReelLinesShift(memLines));
          } else {
            loadedLinesKeyRef.current = null;
            setLines([]);
          }
          setIsLoadingAnalysis(false);
          return;
        }
      }

      setIsLoadingAnalysis(true);
      setAnalysisProgressPct(0);
      setAnalysisStageLabel('');

      try {
        // 2) Persistent Supabase cache check (analyses_planning_reel) for (importId, dateDebut, dateFin)
        if (!forceRecalculate) {
          setAnalysisStageLabel(
            tr(
              'Vérification du cache analyses_planning_reel…',
              'Checking analyses_planning_reel cache…'
            )
          );
          const cacheRes = await fetchCachedPlanningAnalysis(
            selectedImport.id,
            dateDebut,
            dateFin,
            analysisFingerprint
          );
          if (reqId !== analysisRequestIdRef.current) return;

          if (cacheRes.data?.synthese) {
            const cachedReport = cacheRes.data.synthese;
            const memLines = currentLinesCacheKey ? getCachedRealPlanningLines(currentLinesCacheKey) : null;

            if (isValidChartsSnapshot(cachedReport.chartsSnapshot)) {
              const snap = cachedReport.chartsSnapshot;
              const savedAt = snap.savedAt || cacheRes.data.creeLe;
              setRawDailyStats(normalizeDailyStatsShift(snap.rawDailyStats));
              setDeviationReport(cachedReport);
              setCachedSnapshot(snap);
              setCacheSource('supabase');
              setCacheSavedAt(savedAt);

              saveLocalRealPlanningSnapshot({
                importId: selectedImport.id,
                periodeDebut: dateDebut,
                periodeFin: dateFin,
                fingerprint: analysisFingerprint,
                deviationReport: cachedReport,
                chartsSnapshot: snap,
                savedAt,
              });

              if (memLines) {
                loadedLinesKeyRef.current = currentLinesCacheKey;
                setLines(normalizePlanningReelLinesShift(memLines));
              } else {
                loadedLinesKeyRef.current = null;
                setLines([]);
              }
              return;
            }

            // Legacy cached entry in analyses_planning_reel (already computed for this importId + date range):
            // Display cached deviation report immediately without re-running the heavy Worker calculation.
            setDeviationReport(cachedReport);
            setCachedSnapshot(null);
            setCacheSource('supabase');
            setCacheSavedAt(cacheRes.data.creeLe);

            const normalizedMemLines = memLines ? normalizePlanningReelLinesShift(memLines) : null;
            const statsRes = await fetchStatsPlanningReelRpc(selectedImport.id, dateDebut, dateFin);
            if (reqId !== analysisRequestIdRef.current) return;
            if (!statsRes.error && statsRes.data.length > 0) {
              setRawDailyStats(normalizeDailyStatsShift(statsRes.data));
            } else if (normalizedMemLines) {
              const counts = new Map<string, PlanningReelDailyStat>();
              for (const l of normalizedMemLines) {
                const key = `${l.dateJour}|${l.posteReel}`;
                const prev = counts.get(key);
                if (prev) prev.effectif++;
                else counts.set(key, { dateJour: l.dateJour, posteReel: l.posteReel, effectif: 1 });
              }
              setRawDailyStats(Array.from(counts.values()));
            } else {
              setRawDailyStats([]);
            }

            if (normalizedMemLines) {
              loadedLinesKeyRef.current = currentLinesCacheKey;
              setLines(normalizedMemLines);
            } else {
              loadedLinesKeyRef.current = null;
              setLines([]);
            }
            return;
          }
        }

        // 3) Cache miss or inputs changed or manual recalculation -> compute full analysis + charts and persist
        setAnalysisStageLabel(
          tr('Chargement des données du planning réel…', 'Loading real planning data…')
        );

        const cachedMemLines =
          !forceRecalculate && currentLinesCacheKey
            ? getCachedRealPlanningLines(currentLinesCacheKey)
            : null;

        const [statsRes, linesRes] = await Promise.all([
          fetchStatsPlanningReelRpc(selectedImport.id, dateDebut, dateFin),
          cachedMemLines
            ? Promise.resolve({ data: cachedMemLines, error: undefined })
            : fetchPlanningReelLignesPaginated(selectedImport.id, dateDebut, dateFin),
        ]);

        if (reqId !== analysisRequestIdRef.current) return;

        if (linesRes.error) {
          setAnalysisError(linesRes.error);
          return;
        }

        const fetchedLines = normalizePlanningReelLinesShift(linesRes.data);
        if (currentLinesCacheKey) {
          setCachedRealPlanningLines(currentLinesCacheKey, fetchedLines);
          loadedLinesKeyRef.current = currentLinesCacheKey;
        }
        setLines(fetchedLines);

        let resolvedDailyStats: PlanningReelDailyStat[];
        if (!statsRes.error && statsRes.data.length > 0) {
          resolvedDailyStats = normalizeDailyStatsShift(statsRes.data);
        } else {
          const counts = new Map<string, PlanningReelDailyStat>();
          for (const l of fetchedLines) {
            const key = `${l.dateJour}|${l.posteReel}`;
            const prev = counts.get(key);
            if (prev) prev.effectif++;
            else counts.set(key, { dateJour: l.dateJour, posteReel: l.posteReel, effectif: 1 });
          }
          resolvedDailyStats = Array.from(counts.values());
        }
        setRawDailyStats(resolvedDailyStats);

        const currentEmployees = employeesRef.current;
        const devHandle = runDeviationAnalysisInWorker(
          fetchedLines,
          currentEmployees,
          dateDebut,
          dateFin,
          (pct, label) => {
            setAnalysisProgressPct(pct);
            if (label) setAnalysisStageLabel(label);
          }
        );
        deviationWorkerRef.current = devHandle;
        const computed = await devHandle.promise;
        deviationWorkerRef.current = null;

        if (reqId !== analysisRequestIdRef.current) return;

        const chartsSnapshot = buildChartsSnapshotFromData(
          resolvedDailyStats,
          fetchedLines,
          currentEmployees
        );
        const reportWithSnapshot: PlanningReelDeviationReport = {
          ...computed,
          fingerprint: analysisFingerprint,
          chartsSnapshot,
        };

        setDeviationReport(reportWithSnapshot);
        setCachedSnapshot(chartsSnapshot);
        setCacheSource('computed');
        setCacheSavedAt(chartsSnapshot.savedAt);

        // Save locally for instant restoration across reloads / navigation
        saveLocalRealPlanningSnapshot({
          importId: selectedImport.id,
          periodeDebut: dateDebut,
          periodeFin: dateFin,
          fingerprint: analysisFingerprint,
          deviationReport: reportWithSnapshot,
          chartsSnapshot,
          savedAt: chartsSnapshot.savedAt,
        });

        // Persist in Supabase analyses_planning_reel for shared cross-session / cross-device reuse
        if (canWrite && fetchedLines.length > 0) {
          void saveCachedPlanningAnalysis(
            selectedImport.id,
            {
              periodeDebut: dateDebut,
              periodeFin: dateFin,
              fingerprint: analysisFingerprint,
              schemaVersion: REAL_PLANNING_ANALYSIS_SCHEMA_VERSION,
            },
            reportWithSnapshot
          );
        }
      } catch (err: any) {
        if (reqId === analysisRequestIdRef.current && !/annul/i.test(String(err?.message || ''))) {
          setAnalysisError(
            err?.message || tr('Erreur de chargement de l’analyse.', 'Failed to load analysis.')
          );
        }
      } finally {
        if (reqId === analysisRequestIdRef.current) {
          setIsLoadingAnalysis(false);
          setAnalysisProgressPct(0);
          setAnalysisStageLabel('');
        }
      }
    },
    [selectedImport, dateDebut, dateFin, analysisFingerprint, currentLinesCacheKey, canWrite, tr]
  );

  useEffect(() => {
    void loadAnalysisForSelected(false);
  }, [loadAnalysisForSelected]);

  const handleRefreshImports = async () => {
    setIsRefreshingImports(true);
    const res = await fetchPlanningReelImports();
    if (!res.error) {
      onImportsChange(res.data);
    } else {
      showFeedback('error', res.error);
    }
    setIsRefreshingImports(false);
  };

  const handleDownloadOriginalFile = async (imp: PlanningReelImport) => {
    if (!imp.fichierChemin) {
      showFeedback(
        'error',
        tr(
          'Aucun fichier d’origine archivé dans Supabase Storage pour cet import.',
          'No original file archived in Supabase Storage for this import.'
        )
      );
      return;
    }
    const res = await downloadOriginalPlanningFile(imp.fichierChemin);
    if (!res.success || !res.blob) {
      showFeedback('error', res.error || tr('Impossible de télécharger le fichier.', 'Unable to download file.'));
      return;
    }
    const url = URL.createObjectURL(res.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = imp.nomFichier || 'planning_reel.xlsx';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    onLogAudit(
      'TELECHARGEMENT_FICHIER_PLANNING',
      imp.nom,
      `Téléchargement du fichier d'origine ${imp.nomFichier} (${imp.fichierChemin}).`
    );
    showFeedback('success', tr(`Fichier « ${imp.nomFichier} » téléchargé.`, `File "${imp.nomFichier}" downloaded.`));
  };

  const handleConfirmDeleteImport = async () => {
    if (!importToDelete) return;
    setIsDeletingImport(true);
    const target = importToDelete;
    const res = await deletePlanningReelImport(target);
    setIsDeletingImport(false);
    setImportToDelete(null);

    if (!res.success) {
      showFeedback('error', res.error || tr('Erreur suppression import.', 'Failed to delete import.'));
      return;
    }
    invalidateLocalRealPlanningSnapshots(target.id);
    invalidateCachedRealPlanningLines(target.id);
    const remaining = imports.filter((i) => i.id !== target.id);
    onImportsChange(remaining);
    if (selectedImportId === target.id) {
      setSelectedImportId(remaining[0]?.id || null);
    }
    onLogAudit(
      'SUPPRESSION_IMPORT_PLANNING_REEL',
      target.nom,
      `Suppression de l'import ${target.nomFichier} (${target.periodeDebut} → ${target.periodeFin}, ${target.nbLignes} lignes).`
    );
    showFeedback('success', tr(`Import « ${target.nom} » supprimé.`, `Import "${target.nom}" deleted.`));
  };

  const handleAbandonImport = async (imp: PlanningReelImport) => {
    const res = await abandonFailedImport(imp.id, imp.fichierChemin);
    if (!res.success) {
      showFeedback('error', res.error || tr('Erreur abandon import.', 'Failed to abandon import.'));
      return;
    }
    onImportsChange(imports.map((i) => (i.id === imp.id ? { ...i, statut: 'annule' } : i)));
    showFeedback('success', tr(`Import « ${imp.nom} » marqué comme annulé.`, `Import "${imp.nom}" marked cancelled.`));
  };

  const empIndex = useMemo(() => buildEmployeeMatriculeIndex(employees), [employees]);
  const employeeByIdMap = useMemo(() => {
    const map = new Map<string, Employee>();
    for (const e of employees) map.set(e.id, e);
    return map;
  }, [employees]);

  const hasGeoOrShiftFilter =
    filterShift !== 'TOUS' ||
    filterWilaya !== 'TOUS' ||
    filterDaira !== 'TOUS' ||
    filterCommune !== 'TOUS';

  const hasDynamicLineFilter =
    hasGeoOrShiftFilter ||
    filterGroupe !== 'TOUS' ||
    Boolean(mapSpecificDate);

  const hasPrecomputedGroupDetail = Boolean(
    !hasGeoOrShiftFilter && cachedSnapshot?.groupDetailByTeam?.[selectedDetailGroup]
  );

  useEffect(() => {
    const needsRawLinesForLegacySubTab =
      !cachedSnapshot && (activeSubTab === 'gps' || activeSubTab === 'carte');
    const needsRawLinesForGroupDetail =
      activeSubTab === 'courbes' && curvesViewMode === 'group_detail' && !hasPrecomputedGroupDetail;

    if (
      (hasDynamicLineFilter || needsRawLinesForLegacySubTab || needsRawLinesForGroupDetail) &&
      selectedImport &&
      dateDebut &&
      dateFin &&
      currentLinesCacheKey &&
      loadedLinesKeyRef.current !== currentLinesCacheKey &&
      !isLoadingAnalysis &&
      !isLoadingRawLines
    ) {
      void ensureRawLinesLoaded(false);
    }
  }, [
    hasDynamicLineFilter,
    hasPrecomputedGroupDetail,
    cachedSnapshot,
    activeSubTab,
    curvesViewMode,
    selectedImport,
    dateDebut,
    dateFin,
    currentLinesCacheKey,
    isLoadingAnalysis,
    isLoadingRawLines,
    ensureRawLinesLoaded,
  ]);

  const availableDetailGroups = useMemo(() => {
    const base: string[] = [...REAL_PLANNING_DEFAULT_GROUP_KEYS];
    const seen = new Set(base);
    for (const e of employees) {
      const g = (e.groupeId || '').trim().toUpperCase();
      if (g && !seen.has(g)) {
        seen.add(g);
        base.push(g);
      }
    }
    return base;
  }, [employees]);

  const filterOptions = useMemo(() => {
    const wilayas = new Set<string>();
    const dairas = new Set<string>();
    const communes = new Set<string>();
    for (const e of employees) {
      if (e.wilaya) wilayas.add(e.wilaya);
      if (e.daira && (filterWilaya === 'TOUS' || e.wilaya === filterWilaya)) dairas.add(e.daira);
      if (
        e.commune &&
        (filterWilaya === 'TOUS' || e.wilaya === filterWilaya) &&
        (filterDaira === 'TOUS' || e.daira === filterDaira)
      ) {
        communes.add(e.commune);
      }
    }
    return {
      wilayas: Array.from(wilayas).sort(),
      dairas: Array.from(dairas).sort(),
      communes: Array.from(communes).sort(),
    };
  }, [employees, filterWilaya, filterDaira]);

  const filteredLines = useMemo(() => {
    return lines.filter((l) => {
      const normalizedPoste = normalizeRealPlanningShift(l.posteReel) ?? l.posteReel;
      if (filterShift !== 'TOUS' && normalizedPoste !== filterShift) return false;
      const emp = resolveEmployeeByRawMatricule(l.matricule, empIndex);
      if (!matchesRealPlanningGroupFilter(emp?.groupeId || l.groupeReel, filterGroupe)) return false;
      if (filterWilaya !== 'TOUS' && emp?.wilaya !== filterWilaya) return false;
      if (filterDaira !== 'TOUS' && emp?.daira !== filterDaira) return false;
      if (filterCommune !== 'TOUS' && emp?.commune !== filterCommune) return false;
      return true;
    });
  }, [lines, empIndex, filterShift, filterGroupe, filterWilaya, filterDaira, filterCommune]);

  const activeGroupDetailSummary: PlanningReelGroupDetailSummary | null = useMemo(() => {
    if (curvesViewMode !== 'group_detail') return null;
    if (!hasGeoOrShiftFilter && cachedSnapshot?.groupDetailByTeam?.[selectedDetailGroup]) {
      return cachedSnapshot.groupDetailByTeam[selectedDetailGroup];
    }
    const baseLines = hasGeoOrShiftFilter
      ? lines.filter((l) => {
          const normalizedPoste = normalizeRealPlanningShift(l.posteReel) ?? l.posteReel;
          if (filterShift !== 'TOUS' && normalizedPoste !== filterShift) return false;
          const emp = resolveEmployeeByRawMatricule(l.matricule, empIndex);
          if (filterWilaya !== 'TOUS' && emp?.wilaya !== filterWilaya) return false;
          if (filterDaira !== 'TOUS' && emp?.daira !== filterDaira) return false;
          if (filterCommune !== 'TOUS' && emp?.commune !== filterCommune) return false;
          return true;
        })
      : lines;

    return computeGroupDetailCurveSeries(baseLines, employees, selectedDetailGroup, empIndex);
  }, [
    curvesViewMode,
    hasGeoOrShiftFilter,
    cachedSnapshot,
    selectedDetailGroup,
    lines,
    filterShift,
    filterWilaya,
    filterDaira,
    filterCommune,
    employees,
    empIndex,
  ]);

  const effectiveDailyRows: DailyPivotedRow[] = useMemo(() => {
    const hasGeoOrGroupFilter =
      filterGroupe !== 'TOUS' ||
      filterWilaya !== 'TOUS' ||
      filterDaira !== 'TOUS' ||
      filterCommune !== 'TOUS';
    if (!hasGeoOrGroupFilter && filterShift === 'TOUS' && cachedSnapshot && cachedSnapshot.dailyRows.length > 0) {
      return cachedSnapshot.dailyRows;
    }
    if (!hasGeoOrGroupFilter && filterShift === 'TOUS' && rawDailyStats.length > 0) {
      return pivotDailyStats(rawDailyStats);
    }
    const agg = new Map<string, DailyPivotedRow>();
    for (const l of filteredLines) {
      const normalizedPoste = normalizeRealPlanningShift(l.posteReel) ?? l.posteReel;
      const entry = agg.get(l.dateJour) || {
        dateJour: l.dateJour,
        jour: 0,
        soir: 0,
        nuit: 0,
        repos: 0,
        absent: 0,
        totalPresents: 0,
      };
      if (normalizedPoste === 'JOUR') entry.jour++;
      else if (normalizedPoste === 'SOIR') entry.soir++;
      else if (normalizedPoste === 'NUIT') entry.nuit++;
      else if (normalizedPoste === 'REPOS') entry.repos++;
      else if (normalizedPoste === 'ABSENT') entry.absent++;
      entry.totalPresents = entry.jour + entry.soir + entry.nuit;
      agg.set(l.dateJour, entry);
    }
    return Array.from(agg.values()).sort((a, b) => a.dateJour.localeCompare(b.dateJour));
  }, [cachedSnapshot, rawDailyStats, filteredLines, filterShift, filterGroupe, filterWilaya, filterDaira, filterCommune]);

  const peakAndTrough = useMemo(() => {
    if (
      !hasDynamicLineFilter &&
      cachedSnapshot &&
      cachedSnapshot.dailyRows.length > 0
    ) {
      return {
        peak: cachedSnapshot.peak,
        trough: cachedSnapshot.trough,
        avgPresents: cachedSnapshot.avgPresents,
      };
    }
    if (effectiveDailyRows.length === 0) return { peak: null, trough: null, avgPresents: 0 };
    let peak = effectiveDailyRows[0];
    let trough = effectiveDailyRows[0];
    let sum = 0;
    for (const d of effectiveDailyRows) {
      sum += d.totalPresents;
      if (d.totalPresents > peak.totalPresents) peak = d;
      if (d.totalPresents < trough.totalPresents) trough = d;
    }
    return {
      peak,
      trough,
      avgPresents: Math.round(sum / effectiveDailyRows.length),
    };
  }, [hasDynamicLineFilter, cachedSnapshot, effectiveDailyRows]);

  const presentEmployeesInfo = useMemo(() => {
    if (!hasDynamicLineFilter && lines.length === 0 && cachedSnapshot) {
      const hydrated: Array<{ employee: Employee; daysPresent: number }> = [];
      for (const entry of cachedSnapshot.presentEmployeeDays) {
        const emp = employeeByIdMap.get(entry.employeeId);
        if (emp) hydrated.push({ employee: emp, daysPresent: entry.daysPresent });
      }
      return hydrated;
    }
    const counts = new Map<string, { employee: Employee; daysPresent: number }>();
    for (const l of filteredLines) {
      const normalizedPoste = normalizeRealPlanningShift(l.posteReel);
      if (!normalizedPoste || normalizedPoste === 'REPOS' || normalizedPoste === 'ABSENT') continue;
      if (mapSpecificDate && l.dateJour !== mapSpecificDate) continue;
      const emp = resolveEmployeeByRawMatricule(l.matricule, empIndex);
      if (!emp) continue;
      const existing = counts.get(emp.id);
      if (existing) {
        existing.daysPresent++;
      } else {
        counts.set(emp.id, { employee: emp, daysPresent: 1 });
      }
    }
    return Array.from(counts.values());
  }, [hasDynamicLineFilter, lines.length, cachedSnapshot, employeeByIdMap, filteredLines, empIndex, mapSpecificDate]);

  const gpsQualityStats = useMemo(() => {
    const levels = { exacte: 0, approximative: 0, commune_defaut: 0, absente: 0 };
    const pickupModes = { repere: 0, domicile: 0, nonRattache: 0 };
    const toRevalidate: Employee[] = [];
    const exportRows: Array<{
      employee: Employee;
      niveauGps: string;
      raisonGps: string;
      joursPresents: number;
    }> = [];

    for (const item of presentEmployeesInfo) {
      const emp = item.employee;
      const cls = classerPrecisionGps(emp, employees);
      exportRows.push({
        employee: emp,
        niveauGps: cls.niveau,
        raisonGps: cls.raison || '',
        joursPresents: item.daysPresent,
      });

      if (cls.niveau === 'precis') {
        levels.exacte++;
      } else if (cls.niveau === 'approximatif') {
        levels.approximative++;
      } else if (
        cls.niveau === 'defaut_commune' ||
        cls.niveau === 'defaut_daira' ||
        cls.niveau === 'defaut_wilaya' ||
        cls.niveau === 'suspect'
      ) {
        levels.commune_defaut++;
        toRevalidate.push(emp);
      } else {
        levels.absente++;
        toRevalidate.push(emp);
      }

      if (emp.modeRamassage === 'domicile') pickupModes.domicile++;
      else if (emp.repereId) pickupModes.repere++;
      else pickupModes.nonRattache++;
    }

    return {
      total: presentEmployeesInfo.length,
      levels,
      pickupModes,
      toRevalidate,
      exportRows,
    };
  }, [presentEmployeesInfo, employees]);

  const handleBulkMarkRevalidate = async () => {
    if (!canWrite || gpsQualityStats.toRevalidate.length === 0) return;
    setIsMarkingRevalidate(true);
    const ids = new Set(gpsQualityStats.toRevalidate.map((e) => e.id));
    let count = 0;
    const updatedAll = employees.map((e) => {
      if (ids.has(e.id)) {
        count++;
        return { ...e, gpsRevalidationRequise: true };
      }
      return e;
    });
    const res = await onSaveEmployees(updatedAll);
    setIsMarkingRevalidate(false);
    if (res && !res.success) {
      showFeedback('error', res.error || tr('Erreur mise à jour des employés.', 'Failed to update employees.'));
    } else {
      onLogAudit(
        'MARQUAGE_GPS_REVALIDATION_PLANNING',
        selectedImport?.nom || 'Planning réel',
        `${count} employé(s) présents dans le planning réel marqués à revalider GPS.`
      );
      showFeedback(
        'success',
        tr(`${count} employé(s) marqués « À revalider » dans la base.`, `${count} employee(s) marked "To revalidate".`)
      );
    }
  };

  // BLOC 4: Open Circuit Réel creation modal
  const handleOpenCircuitModal = () => {
    if (!selectedImport) return;
    setCrNom(`Circuit réel selon planning réel — ${dateDebut} → ${dateFin}`);
    setCrPointDepartId(getDefaultDepartSelection(reperes));
    setCrAlgo(savedOptParams.algoConstruction || 'sweep');
    setCrSeuilPresence(3);
    setCrSeuilMinEmployes(5);
    setCrInclureDefaut(true);
    setCrModeRecalcul('jour_type');
    const dates = effectiveDailyRows.map((d) => d.dateJour);
    if (dates.length >= 3) {
      setCrDatesChoisies([dates[0], dates[Math.floor(dates.length / 2)], dates[dates.length - 1]]);
    } else {
      setCrDatesChoisies(dates);
    }
    setBuildError(null);
    setBuildProgressPct(0);
    setHoveredCircuitHelp(null);
    setIsCircuitModalOpen(true);
    if (lines.length === 0) {
      void ensureRawLinesLoaded(false);
    }
  };

  const modalGpsPrecheck = useMemo(() => {
    if (!isCircuitModalOpen) return { defaultPos: [] as Employee[], noGps: [] as Employee[], eligible: 0 };
    const countsByEmp = new Map<string, number>();
    if (lines.length > 0) {
      const countsByEmpShift = new Map<string, Map<string, number>>();
      for (const l of lines) {
        const normalizedPoste = normalizeRealPlanningShift(l.posteReel);
        if (
          normalizedPoste !== 'JOUR' &&
          normalizedPoste !== 'SOIR' &&
          normalizedPoste !== 'NUIT'
        ) {
          continue;
        }
        const emp = resolveEmployeeByRawMatricule(l.matricule, empIndex);
        if (!emp || !emp.actif) continue;
        let shiftMap = countsByEmpShift.get(emp.id);
        if (!shiftMap) {
          shiftMap = new Map<string, number>();
          countsByEmpShift.set(emp.id, shiftMap);
        }
        shiftMap.set(normalizedPoste, (shiftMap.get(normalizedPoste) || 0) + 1);
      }
      for (const [empId, shiftMap] of countsByEmpShift.entries()) {
        let maxShiftDays = 0;
        for (const days of shiftMap.values()) {
          if (days > maxShiftDays) maxShiftDays = days;
        }
        countsByEmp.set(empId, maxShiftDays);
      }
    } else if (cachedSnapshot) {
      for (const entry of cachedSnapshot.presentEmployeeDays) {
        const emp = employeeByIdMap.get(entry.employeeId);
        if (!emp || !emp.actif) continue;
        countsByEmp.set(emp.id, entry.daysPresent);
      }
    }
    const defaultPos: Employee[] = [];
    const noGps: Employee[] = [];
    let eligible = 0;
    for (const [empId, days] of countsByEmp.entries()) {
      if (days < crSeuilPresence) continue;
      const emp = employeeByIdMap.get(empId);
      if (!emp) continue;
      eligible++;
      const cls = classerPrecisionGps(emp, employees);
      if (!emp.gps || cls.niveau === 'aucun') {
        noGps.push(emp);
      } else if (
        cls.niveau === 'defaut_commune' ||
        cls.niveau === 'defaut_daira' ||
        cls.niveau === 'defaut_wilaya' ||
        cls.niveau === 'suspect'
      ) {
        defaultPos.push(emp);
      }
    }
    return { defaultPos, noGps, eligible };
  }, [isCircuitModalOpen, lines, cachedSnapshot, crSeuilPresence, empIndex, employeeByIdMap, employees]);

  const handleLaunchCircuitReel = async () => {
    if (!selectedImport) return;
    setIsBuildingScenario(true);
    setBuildError(null);
    setBuildProgressPct(5);
    setBuildStage(tr('Initialisation du calcul Circuit réel…', 'Initializing real circuit optimization…'));

    const activeLines = lines.length > 0 ? lines : await ensureRawLinesLoaded(false);
    if (activeLines.length === 0) {
      setBuildError(
        tr(
          'Impossible de charger les lignes de planning réel pour générer le scénario.',
          'Unable to load real planning rows to build the scenario.'
        )
      );
      setIsBuildingScenario(false);
      return;
    }

    const handle = runBuildCircuitReelInWorker(
      {
        importRecord: selectedImport,
        lignesPlanning: activeLines,
        employees,
        reperes,
        vehicules,
        auteur: actorName,
        scenarioName: crNom.trim() || `Circuit réel selon planning réel — ${dateDebut} → ${dateFin}`,
        periodeDebut: dateDebut,
        periodeFin: dateFin,
        seuilPresenceJours: crSeuilPresence,
        algoConstruction: crAlgo,
        inclurePositionsParDefaut: crInclureDefaut,
        modeRecalcul: crModeRecalcul,
        datesRecalcul: crModeRecalcul === 'dates_choisies' ? crDatesChoisies : undefined,
        graine: crSeed,
        dureeMaxTrajetMin: savedOptParams.dureeMaxTrajetMin ?? 60,
        vitesseMoyenneKmH: savedOptParams.vitesseMoyenneKmH ?? 45,
        coefficientDetour: savedOptParams.coefficientDetour ?? 1.3,
        dureeArretMin: savedOptParams.dureeArretMin ?? 2,
        seuilMinEmployes: crSeuilMinEmployes,
        pointDepartId: crPointDepartId,
      },
      (pct, stage) => {
        setBuildProgressPct(pct);
        if (stage) setBuildStage(stage);
      }
    );
    buildWorkerRef.current = handle;

    try {
      const scenario = await handle.promise;

      setBuildStage(tr('Enregistrement confirmé dans Supabase…', 'Saving confirmed scenario to Supabase…'));
      setBuildProgressPct(95);

      const saveRes = await onSaveScenario(scenario);
      if (saveRes && !saveRes.success) {
        throw new Error(
          saveRes.error || tr('Échec de l’enregistrement du scénario dans Supabase.', 'Failed to save scenario to Supabase.')
        );
      }

      onLogAudit(
        'CREATION_SCENARIO_CIRCUIT_REEL',
        scenario.nom,
        `Scénario Circuit réel créé depuis ${selectedImport.nom} (${dateDebut} → ${dateFin}, seuil ${crSeuilPresence}j) : ${scenario.lignes.length} lignes, ${scenario.indicateurs.totalPassagersTransportes} passagers.`
      );

      setIsCircuitModalOpen(false);
      setIsBuildingScenario(false);
      onOpenScenarioInOptimization(scenario);
    } catch (err: any) {
      setBuildError(err?.message || tr('Erreur lors du calcul du scénario Circuit réel.', 'Error building real circuit scenario.'));
      setIsBuildingScenario(false);
    } finally {
      buildWorkerRef.current = null;
    }
  };

  const toggleDateChoisie = (dateStr: string) => {
    setCrDatesChoisies((prev) => {
      if (prev.includes(dateStr)) {
        return prev.filter((d) => d !== dateStr);
      }
      if (prev.length >= 5) return prev;
      return [...prev, dateStr].sort();
    });
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">
            <span>{tr('Exploitation · Planning historique', 'Operations · Historical Attendance')}</span>
            <span aria-hidden="true">·</span>
            <span>{tr('Tosyali Bethioua', 'Tosyali Bethioua')}</span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight mt-0.5">
            {tr('Analyse selon planning réel', 'Real planning analysis')}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {tr(
              'Importez les pointages/plannings réels des mois passés, mesurez les écarts face au cycle 3×8 théorique et générez un scénario « Circuit réel ».',
              'Import historical real attendance schedules, measure deviations against the 3×8 theoretical cycle, and generate a "Real Circuit" scenario.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleRefreshImports()}
            disabled={isRefreshingImports}
            className="px-3 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingImports ? 'animate-spin' : ''}`} />
            <span>{tr('Actualiser', 'Refresh')}</span>
          </button>

          {canWrite && (
            <button
              type="button"
              onClick={() => setIsWizardOpen(true)}
              data-testid="btn-open-import-wizard"
              className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold flex items-center gap-2 shadow-sm cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>{tr('Importer un planning réel', 'Import real planning')}</span>
            </button>
          )}
        </div>
      </div>

      {pageFeedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-3 ${
            pageFeedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{pageFeedback.message}</span>
          <button type="button" onClick={() => setPageFeedback(null)} className="font-bold cursor-pointer">
            ×
          </button>
        </div>
      )}

      {/* Imports History List */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-rose-600" />
            <h2 className="text-sm font-bold text-slate-900">
              {tr('Plannings réels importés', 'Imported real plannings')} ({imports.length})
            </h2>
          </div>
          {hideSensitive && (
            <span className="px-2.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[11px] font-semibold">
              {tr('Mode Lecteur · Coordonnées GPS & téléphones masqués', 'Reader mode · GPS coordinates & phones masked')}
            </span>
          )}
        </div>

        {imports.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 space-y-2">
            <FileSpreadsheet className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="font-semibold text-slate-700">
              {tr('Aucun planning réel importé pour le moment.', 'No real planning imported yet.')}
            </p>
            <p>
              {canWrite
                ? tr(
                    'Cliquez sur « Importer un planning réel » pour charger un fichier Excel ou CSV (format long ou large).',
                    'Click "Import real planning" to upload an Excel or CSV file (long or wide format).'
                  )
                : tr(
                    'Un administrateur ou planificateur doit d’abord importer un fichier de planning réel.',
                    'An administrator or planner must first import a real planning file.'
                  )}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="px-4 py-2.5 font-semibold">{tr('Nom / Fichier', 'Name / File')}</th>
                  <th className="px-4 py-2.5 font-semibold">{tr('Période', 'Period')}</th>
                  <th className="px-4 py-2.5 font-semibold">{tr('Format', 'Layout')}</th>
                  <th className="px-4 py-2.5 font-semibold text-right">{tr('Lignes', 'Rows')}</th>
                  <th className="px-4 py-2.5 font-semibold text-right">{tr('Employés', 'Employees')}</th>
                  <th className="px-4 py-2.5 font-semibold text-right">{tr('Rejets', 'Rejects')}</th>
                  <th className="px-4 py-2.5 font-semibold">{tr('Statut', 'Status')}</th>
                  <th className="px-4 py-2.5 font-semibold text-right">{tr('Actions', 'Actions')}</th>
                </tr>
              </thead>
              <tbody>
                {imports.map((imp) => {
                  const isSelected = imp.id === selectedImportId;
                  return (
                    <tr
                      key={imp.id}
                      data-testid={`planning-import-row-${imp.id}`}
                      className={`border-b border-slate-100 transition-colors ${
                        isSelected ? 'bg-rose-50/50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => setSelectedImportId(imp.id)}
                          className="text-left group cursor-pointer"
                        >
                          <div className="font-bold text-slate-900 group-hover:text-rose-700">{imp.nom}</div>
                          <div className="text-[11px] text-slate-500 font-mono">{imp.nomFichier}</div>
                        </button>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-700 whitespace-nowrap">
                        {imp.periodeDebut} → {imp.periodeFin}
                      </td>
                      <td className="px-4 py-2.5 uppercase font-mono text-[11px] text-slate-600">
                        {imp.formatDetecte}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-800">
                        {imp.nbLignes.toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-slate-700">
                        {imp.nbEmployes.toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-amber-700">
                        {imp.nbRejets.toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            imp.statut === 'termine'
                              ? 'bg-emerald-100 text-emerald-800'
                              : imp.statut === 'echec'
                              ? 'bg-rose-100 text-rose-800'
                              : imp.statut === 'en_cours'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {imp.statut}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedImportId(imp.id)}
                            className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                              isSelected
                                ? 'bg-slate-900 text-white'
                                : 'bg-slate-100 hover:bg-slate-200 text-slate-800'
                            }`}
                          >
                            {tr('Analyser', 'Analyze')}
                          </button>

                          {imp.fichierChemin && (
                            <button
                              type="button"
                              onClick={() => void handleDownloadOriginalFile(imp)}
                              title={tr('Télécharger le fichier d’origine', 'Download original file')}
                              data-testid={`btn-download-import-${imp.id}`}
                              className="p-1.5 rounded border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {canWrite && (imp.statut === 'echec' || imp.statut === 'en_cours') && (
                            <button
                              type="button"
                              onClick={() => void handleAbandonImport(imp)}
                              title={tr('Abandonner cet import', 'Abandon this import')}
                              className="p-1.5 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 cursor-pointer"
                            >
                              <Ban className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {canWrite && (
                            <button
                              type="button"
                              onClick={() => setImportToDelete(imp)}
                              title={tr('Supprimer cet import', 'Delete this import')}
                              className="p-1.5 rounded border border-rose-200 hover:bg-rose-50 text-rose-700 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Selected Import Analysis Workspace */}
      {selectedImport && (
        <div className="space-y-5" data-testid="real-planning-analysis-workspace">
          <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-semibold text-rose-600 uppercase">
                    {tr('Analyse active', 'Active analysis')}
                  </span>
                  {cacheSource && !isLoadingAnalysis && (
                    <span
                      data-testid="analysis-saved-badge"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold"
                    >
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>
                        {cacheSource === 'computed'
                          ? tr('Analyse & graphes enregistrés', 'Analysis & charts saved')
                          : tr('Restauré sans recalcul', 'Restored without recalculation')}
                        {cacheSavedAt ? ` · ${formatSavedTime(cacheSavedAt)}` : ''}
                      </span>
                    </span>
                  )}
                  {isLoadingRawLines && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>{tr('Chargement des filtres détaillés…', 'Loading detailed filter rows…')}</span>
                    </span>
                  )}
                </div>
                <h2 className="text-base font-bold text-slate-900 mt-0.5">{selectedImport.nom}</h2>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadAnalysisForSelected(true)}
                  disabled={isLoadingAnalysis}
                  data-testid="btn-recalculate-analysis"
                  title={tr(
                    'Forcer un nouveau calcul complet et mettre à jour la sauvegarde',
                    'Force a fresh full recalculation and update saved results'
                  )}
                  className="px-3 py-2 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-40 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingAnalysis ? 'animate-spin' : ''}`} />
                  <span>{tr('Recalculer', 'Recalculate')}</span>
                </button>

                {canWrite && (
                  <button
                    type="button"
                    onClick={handleOpenCircuitModal}
                    disabled={(lines.length === 0 && !cachedSnapshot && !deviationReport) || isLoadingAnalysis}
                    data-testid="btn-create-circuit-reel"
                    className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white rounded-lg text-xs font-bold flex items-center gap-2 shadow-sm cursor-pointer"
                  >
                    <Route className="w-4 h-4 text-rose-400" />
                    <span>{tr('Créer le scénario Circuit réel', 'Create Real Circuit scenario')}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Filter Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {tr('Date début', 'Start date')}
                </label>
                <input
                  type="date"
                  value={dateDebut}
                  onChange={(e) => setDateDebut(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {tr('Date fin', 'End date')}
                </label>
                <input
                  type="date"
                  value={dateFin}
                  onChange={(e) => setDateFin(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {tr('Poste réel', 'Real shift')}
                </label>
                <select
                  value={filterShift}
                  onChange={(e) => setFilterShift(e.target.value as 'TOUS' | PosteReel)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="TOUS">{tr('Tous postes', 'All shifts')}</option>
                  <option value="JOUR">{tr('JOUR / MATIN (08h–16h)', 'DAY / MORNING (08:00–16:00)')}</option>
                  <option value="SOIR">{tr('SOIR (16h–00h)', 'EVENING (16:00–00:00)')}</option>
                  <option value="NUIT">{tr('NUIT (00h–08h)', 'NIGHT (00:00–08:00)')}</option>
                  <option value="REPOS">REPOS</option>
                  <option value="ABSENT">ABSENT</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {tr('Groupe', 'Group')}
                </label>
                <select
                  value={filterGroupe}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setFilterGroupe(nextVal);
                    if (nextVal !== 'TOUS') {
                      setSelectedDetailGroup(nextVal);
                    }
                  }}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="TOUS">{tr('Tous', 'All')}</option>
                  <option value="3X8">{tr('Équipes 3×8 (G1–G4)', '3×8 Teams (G1–G4)')}</option>
                  <option value="ADM">ADM (5×2)</option>
                  <option value="G1">G1</option>
                  <option value="G2">G2</option>
                  <option value="G3">G3</option>
                  <option value="G4">G4</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Wilaya</label>
                <select
                  value={filterWilaya}
                  onChange={(e) => {
                    setFilterWilaya(e.target.value);
                    setFilterDaira('TOUS');
                    setFilterCommune('TOUS');
                  }}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="TOUS">{tr('Toutes', 'All')}</option>
                  {filterOptions.wilayas.map((w) => (
                    <option key={w} value={w}>
                      {w}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Daïra</label>
                <select
                  value={filterDaira}
                  onChange={(e) => {
                    setFilterDaira(e.target.value);
                    setFilterCommune('TOUS');
                  }}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="TOUS">{tr('Toutes', 'All')}</option>
                  {filterOptions.dairas.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Commune</label>
                <select
                  value={filterCommune}
                  onChange={(e) => setFilterCommune(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="TOUS">{tr('Toutes', 'All')}</option>
                  {filterOptions.communes.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {analysisError && (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{analysisError}</span>
            </div>
          )}

          {isLoadingAnalysis ? (
            <div className="bg-white rounded-xl p-10 border border-slate-200 text-center space-y-3 text-xs text-slate-600">
              <Loader2 className="w-6 h-6 animate-spin text-rose-600 mx-auto" />
              <p className="font-semibold">
                {analysisStageLabel ||
                  tr('Calcul des courbes et des écarts au cycle 3×8 théorique…', 'Computing curves and theoretical 3×8 shift deviations…')}
              </p>
              {analysisProgressPct > 0 && (
                <div className="w-full max-w-sm mx-auto h-2 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-rose-600 transition-all"
                    style={{ width: `${analysisProgressPct}%` }}
                  />
                </div>
              )}
            </div>
          ) : (
            <>
              {/* KPI Summary Cards */}
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
                  <span className="text-[11px] text-slate-500 block">
                    {tr('Employés présents (période)', 'Present employees (period)')}
                  </span>
                  <span className="text-xl font-bold font-mono text-slate-900">
                    {presentEmployeesInfo.length.toLocaleString()}
                  </span>
                </div>
                <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
                  <span className="text-[11px] text-slate-500 block">
                    {tr('Moyenne présents / jour', 'Avg. present / day')}
                  </span>
                  <span className="text-xl font-bold font-mono text-blue-700">
                    {peakAndTrough.avgPresents.toLocaleString()}
                  </span>
                </div>
                <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
                  <span className="text-[11px] text-slate-500 block">{tr('Pic journalier', 'Daily peak')}</span>
                  <span className="text-xl font-bold font-mono text-emerald-700">
                    {peakAndTrough.peak ? peakAndTrough.peak.totalPresents : '—'}
                  </span>
                  <span className="text-[10px] text-slate-400 font-mono block">
                    {peakAndTrough.peak?.dateJour || ''}
                  </span>
                </div>
                <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
                  <span className="text-[11px] text-slate-500 block">{tr('Creux journalier', 'Daily trough')}</span>
                  <span className="text-xl font-bold font-mono text-amber-700">
                    {peakAndTrough.trough ? peakAndTrough.trough.totalPresents : '—'}
                  </span>
                  <span className="text-[10px] text-slate-400 font-mono block">
                    {peakAndTrough.trough?.dateJour || ''}
                  </span>
                </div>
                <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
                  <span className="text-[11px] text-slate-500 block">
                    {tr('Écarts réel vs théorique', 'Real vs theoretical deviations')}
                  </span>
                  <span className="text-xl font-bold font-mono text-rose-700">
                    {deviationReport ? `${deviationReport.tauxEcartGlobalPct}%` : '—'}
                  </span>
                  <span className="text-[10px] text-slate-400 font-mono block">
                    {deviationReport
                      ? `${deviationReport.totalEcarts.toLocaleString()} / ${deviationReport.totalObservations.toLocaleString()}`
                      : ''}
                  </span>
                </div>
                <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-xs">
                  <span className="text-[11px] text-slate-500 block">
                    {tr('GPS précis', 'Precise GPS')}
                  </span>
                  <span className="text-xl font-bold font-mono text-slate-900">
                    {gpsQualityStats.total > 0
                      ? `${Math.round((gpsQualityStats.levels.exacte / gpsQualityStats.total) * 100)}%`
                      : '—'}
                  </span>
                  <span className="text-[10px] text-slate-400 font-mono block">
                    {gpsQualityStats.toRevalidate.length} {tr('à revalider', 'to revalidate')}
                  </span>
                </div>
              </div>

              {/* Analysis Sub-tabs */}
              <div className="flex flex-wrap items-center gap-1.5 bg-white p-1.5 rounded-xl border border-slate-200 text-xs">
                {[
                  { id: 'courbes' as const, label: tr('Effectifs par jour & shift', 'Daily headcounts by shift'), icon: BarChart3 },
                  { id: 'ecarts' as const, label: tr('Écarts réel vs 3×8 théorique', 'Real vs 3×8 theoretical'), icon: Clock },
                  { id: 'gps' as const, label: tr('Qualité GPS & mode ramassage', 'GPS quality & pickup mode'), icon: ShieldAlert },
                  { id: 'carte' as const, label: tr('Carte & chaleur KDE', 'Map & KDE heatmap'), icon: MapPin },
                ].map((tab) => {
                  const Icon = tab.icon;
                  const active = activeSubTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      data-testid={`analysis-subtab-${tab.id}`}
                      onClick={() => setActiveSubTab(tab.id)}
                      className={`px-3 py-2 rounded-lg font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                        active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* SUB-TAB 1: Recharts Daily Curves (Global + Détail par groupe) */}
              {activeSubTab === 'courbes' && (
                <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {curvesViewMode === 'group_detail'
                          ? tr(
                              `Détail par groupe · Équipe ${selectedDetailGroup === '3X8' ? '3×8 (G1–G4)' : selectedDetailGroup}`,
                              `Group detail · Team ${selectedDetailGroup === '3X8' ? '3×8 (G1–G4)' : selectedDetailGroup}`
                            )
                          : tr(
                              'Effectifs journaliers réels par poste (JOUR/MATIN 08h–16h · SOIR 16h–00h · NUIT 00h–08h)',
                              'Real daily headcounts by shift (DAY/MORNING 08:00–16:00 · EVENING 16:00–00:00 · NIGHT 00:00–08:00)'
                            )}
                      </h3>
                      <p className="text-slate-500 text-[11px]">
                        {curvesViewMode === 'group_detail'
                          ? tr(
                              'Courbes d’effectifs réels filtrées sur l’équipe sélectionnée avec suivi des écarts de shift face au cycle théorique.',
                              'Real headcount curves filtered to the selected team with daily shift deviations against the theoretical cycle.'
                            )
                          : tr(
                              'Agrégation SQL stats_planning_reel. Les pics et creux sont mis en évidence ci-dessous.',
                              'Aggregated via stats_planning_reel RPC. Daily peaks and troughs highlighted below.'
                            )}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {/* View Mode Switcher: Vue globale vs Détail par groupe */}
                      <div
                        className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 border border-slate-200"
                        role="group"
                        aria-label={tr('Mode d’affichage des courbes', 'Curves display mode')}
                      >
                        <button
                          type="button"
                          data-testid="btn-curves-mode-global"
                          onClick={() => setCurvesViewMode('global')}
                          className={`px-2.5 py-1.5 rounded-md font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                            curvesViewMode === 'global'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <BarChart3 className="w-3.5 h-3.5" />
                          <span>{tr('Vue globale', 'Global view')}</span>
                        </button>
                        <button
                          type="button"
                          data-testid="btn-curves-mode-group"
                          onClick={() => {
                            setCurvesViewMode('group_detail');
                            if (filterGroupe !== 'TOUS') {
                              setSelectedDetailGroup(filterGroupe);
                            }
                          }}
                          className={`px-2.5 py-1.5 rounded-md font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                            curvesViewMode === 'group_detail'
                              ? 'bg-slate-900 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Users className="w-3.5 h-3.5" />
                          <span>{tr('Détail par groupe', 'Group detail')}</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          exportPlanningDailyStatsToCsv(
                            unpivotDailyRows(
                              curvesViewMode === 'group_detail' && activeGroupDetailSummary
                                ? activeGroupDetailSummary.rows
                                : effectiveDailyRows
                            )
                          )
                        }
                        className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{tr('Exporter CSV', 'Export CSV')}</span>
                      </button>
                    </div>
                  </div>

                  {/* Group Detail Team Selector & Shift Deviation Summary */}
                  {curvesViewMode === 'group_detail' && (
                    <div className="space-y-3" data-testid="group-detail-panel">
                      <div className="flex flex-wrap items-center gap-1.5 p-2 rounded-xl bg-slate-50 border border-slate-200">
                        <span className="text-[11px] font-semibold text-slate-600 px-1.5">
                          {tr('Équipe / Groupe :', 'Team / Group:')}
                        </span>
                        {availableDetailGroups.map((grpKey) => {
                          const isActive = selectedDetailGroup === grpKey;
                          const label =
                            grpKey === '3X8'
                              ? tr('3×8 (G1–G4)', '3×8 (G1–G4)')
                              : grpKey === 'ADM'
                              ? 'ADM (5×2)'
                              : grpKey;
                          return (
                            <button
                              key={grpKey}
                              type="button"
                              data-testid={`btn-detail-group-${grpKey}`}
                              onClick={() => setSelectedDetailGroup(grpKey)}
                              className={`px-3 py-1.5 rounded-lg font-semibold text-xs transition-colors cursor-pointer ${
                                isActive
                                  ? 'bg-rose-600 text-white shadow-xs'
                                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>

                      {isLoadingRawLines && !hasPrecomputedGroupDetail ? (
                        <div className="p-6 rounded-xl border border-slate-200 bg-slate-50 text-center text-slate-600 flex items-center justify-center gap-2">
                          <Loader2 className="w-4 h-4 animate-spin text-rose-600" />
                          <span>
                            {tr(
                              'Chargement du détail des effectifs pour cette équipe…',
                              'Loading detailed headcounts for this team…'
                            )}
                          </span>
                        </div>
                      ) : activeGroupDetailSummary ? (
                        <>
                          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                              <span className="text-[11px] text-slate-500 block">
                                {tr('Présents moy. / jour', 'Avg. present / day')}
                              </span>
                              <span className="text-lg font-bold font-mono text-slate-900">
                                {activeGroupDetailSummary.avgPresents.toLocaleString()}
                              </span>
                              <span className="text-[10px] text-slate-500 font-mono block">
                                {activeGroupDetailSummary.peak
                                  ? `Pic ${activeGroupDetailSummary.peak.totalPresents} (${activeGroupDetailSummary.peak.dateJour})`
                                  : '—'}
                              </span>
                            </div>

                            <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200">
                              <span className="text-[11px] text-rose-700 font-semibold block">
                                {tr('Taux d’écarts de shift', 'Shift deviation rate')}
                              </span>
                              <span className="text-lg font-bold font-mono text-rose-800">
                                {activeGroupDetailSummary.tauxEcartPct}%
                              </span>
                              <span className="text-[10px] text-rose-700/80 font-mono block">
                                {activeGroupDetailSummary.totalEcarts.toLocaleString()} /{' '}
                                {activeGroupDetailSummary.totalObservations.toLocaleString()}{' '}
                                {tr('obs.', 'obs.')}
                              </span>
                            </div>

                            <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
                              <span className="text-[11px] text-emerald-800 font-semibold block">
                                {tr('Conformes au cycle théorique', 'Matching theoretical cycle')}
                              </span>
                              <span className="text-lg font-bold font-mono text-emerald-900">
                                {activeGroupDetailSummary.totalConformes.toLocaleString()}
                              </span>
                              <span className="text-[10px] text-emerald-700 font-mono block">
                                {activeGroupDetailSummary.totalObservations > 0
                                  ? `${(100 - activeGroupDetailSummary.tauxEcartPct).toFixed(1)}% ${tr('conformité', 'compliance')}`
                                  : '—'}
                              </span>
                            </div>

                            <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200">
                              <span className="text-[11px] text-amber-900 font-semibold block">
                                {tr('Répartition des écarts par shift réel', 'Deviations by real shift')}
                              </span>
                              <div className="flex flex-wrap gap-x-2 gap-y-0.5 mt-1 font-mono text-[11px] text-amber-950">
                                {(['JOUR', 'SOIR', 'NUIT', 'REPOS'] as PosteReel[]).map((sh) => {
                                  const cnt = activeGroupDetailSummary.ecartsParShiftReel[sh] || 0;
                                  if (cnt === 0) return null;
                                  return (
                                    <span key={sh} className="font-semibold">
                                      {sh === 'JOUR' ? 'JOUR/MATIN (08h–16h)' : sh}: {cnt}
                                    </span>
                                  );
                                })}
                                {activeGroupDetailSummary.totalEcarts === 0 && (
                                  <span className="text-emerald-700 font-semibold">
                                    {tr('Aucun écart détecté', 'No deviations detected')}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="h-72 w-full">
                            <ResponsiveContainer width="100%" height="100%">
                              <LineChart data={activeGroupDetailSummary.rows}>
                                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                                <XAxis dataKey="dateJour" tick={{ fontSize: 11 }} />
                                <YAxis tick={{ fontSize: 11 }} />
                                <Tooltip />
                                <Legend />
                                <Line type="monotone" dataKey="jour" name={tr('JOUR / MATIN (08h–16h)', 'DAY / MORNING (08:00–16:00)')} stroke="#2563eb" strokeWidth={2} dot={false} />
                                <Line type="monotone" dataKey="soir" name={tr('SOIR (16h–00h)', 'EVENING (16:00–00:00)')} stroke="#d97706" strokeWidth={2} dot={false} />
                                <Line type="monotone" dataKey="nuit" name={tr('NUIT (00h–08h)', 'NIGHT (00:00–08:00)')} stroke="#7c3aed" strokeWidth={2} dot={false} />
                                <Line
                                  type="monotone"
                                  dataKey="repos"
                                  name="REPOS"
                                  stroke="#64748b"
                                  strokeWidth={1.5}
                                  strokeDasharray="4 4"
                                  dot={false}
                                />
                                <Line
                                  type="monotone"
                                  dataKey="nbEcartsShift"
                                  name={tr('Écarts shift', 'Shift deviations')}
                                  stroke="#e11d48"
                                  strokeWidth={2.2}
                                  strokeDasharray="6 3"
                                  dot={false}
                                />
                              </LineChart>
                            </ResponsiveContainer>
                          </div>

                          <div className="overflow-x-auto max-h-64 border border-slate-200 rounded-lg">
                            <table className="w-full text-left border-collapse text-[11px]">
                              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200">
                                <tr>
                                  <th className="px-3 py-2 font-semibold">{tr('Date', 'Date')}</th>
                                  <th className="px-3 py-2 font-semibold">{tr('Théorique', 'Theoretical')}</th>
                                  <th className="px-3 py-2 font-semibold text-right">{tr('JOUR / MATIN (08h–16h)', 'DAY / MORNING (08h–16h)')}</th>
                                  <th className="px-3 py-2 font-semibold text-right">{tr('SOIR (16h–00h)', 'EVENING (16h–00h)')}</th>
                                  <th className="px-3 py-2 font-semibold text-right">{tr('NUIT (00h–08h)', 'NIGHT (00h–08h)')}</th>
                                  <th className="px-3 py-2 font-semibold text-right">REPOS</th>
                                  <th className="px-3 py-2 font-semibold text-right">ABSENT</th>
                                  <th className="px-3 py-2 font-semibold text-right">{tr('Conformes', 'Matched')}</th>
                                  <th className="px-3 py-2 font-semibold text-right text-rose-700">{tr('Écarts', 'Deviations')}</th>
                                </tr>
                              </thead>
                              <tbody>
                                {activeGroupDetailSummary.rows.map((d) => {
                                  const hasDev = d.nbEcartsShift > 0;
                                  return (
                                    <tr
                                      key={d.dateJour}
                                      className={`border-b border-slate-100 ${hasDev ? 'bg-rose-50/40' : ''}`}
                                    >
                                      <td className="px-3 py-1.5 font-mono font-semibold text-slate-900">
                                        {d.dateJour}
                                      </td>
                                      <td className="px-3 py-1.5 font-mono font-semibold text-slate-700">
                                        {d.posteTheorique === 'MIXTE_3X8' ? '3×8 (J/S/N/R)' : d.posteTheorique}
                                      </td>
                                      <td className="px-3 py-1.5 text-right font-mono">{d.jour}</td>
                                      <td className="px-3 py-1.5 text-right font-mono">{d.soir}</td>
                                      <td className="px-3 py-1.5 text-right font-mono">{d.nuit}</td>
                                      <td className="px-3 py-1.5 text-right font-mono text-slate-500">{d.repos}</td>
                                      <td className="px-3 py-1.5 text-right font-mono text-amber-700">{d.absent}</td>
                                      <td className="px-3 py-1.5 text-right font-mono text-emerald-700 font-semibold">
                                        {d.nbConformes}
                                      </td>
                                      <td className="px-3 py-1.5 text-right font-mono font-bold text-rose-700">
                                        {d.nbEcartsShift}
                                        {hasDev ? ` (${d.tauxEcartPct}%)` : ''}
                                      </td>
                                    </tr>
                                  );
                                })}
                                {activeGroupDetailSummary.rows.length === 0 && (
                                  <tr>
                                    <td colSpan={9} className="px-3 py-5 text-center text-slate-500">
                                      {tr(
                                        'Aucune ligne de planning réel trouvée pour cette équipe sur la période sélectionnée.',
                                        'No real planning rows found for this team on the selected period.'
                                      )}
                                    </td>
                                  </tr>
                                )}
                              </tbody>
                            </table>
                          </div>
                        </>
                      ) : null}
                    </div>
                  )}

                  {/* Global View Chart & Table */}
                  {curvesViewMode === 'global' && (
                    <>
                      <div className="h-72 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart data={effectiveDailyRows}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis dataKey="dateJour" tick={{ fontSize: 11 }} />
                            <YAxis tick={{ fontSize: 11 }} />
                            <Tooltip />
                            <Legend />
                            <Line type="monotone" dataKey="jour" name={tr('JOUR / MATIN (08h–16h)', 'DAY / MORNING (08:00–16:00)')} stroke="#2563eb" strokeWidth={2} dot={false} />
                            <Line type="monotone" dataKey="soir" name={tr('SOIR (16h–00h)', 'EVENING (16:00–00:00)')} stroke="#d97706" strokeWidth={2} dot={false} />
                            <Line type="monotone" dataKey="nuit" name={tr('NUIT (00h–08h)', 'NIGHT (00:00–08:00)')} stroke="#7c3aed" strokeWidth={2} dot={false} />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>

                      <div className="overflow-x-auto max-h-64 border border-slate-200 rounded-lg">
                        <table className="w-full text-left border-collapse text-[11px]">
                          <thead className="sticky top-0 bg-slate-50 border-b border-slate-200">
                            <tr>
                              <th className="px-3 py-2 font-semibold">{tr('Date', 'Date')}</th>
                              <th className="px-3 py-2 font-semibold text-right">{tr('JOUR / MATIN (08h–16h)', 'DAY / MORNING (08h–16h)')}</th>
                              <th className="px-3 py-2 font-semibold text-right">{tr('SOIR (16h–00h)', 'EVENING (16h–00h)')}</th>
                              <th className="px-3 py-2 font-semibold text-right">{tr('NUIT (00h–08h)', 'NIGHT (00h–08h)')}</th>
                              <th className="px-3 py-2 font-semibold text-right">REPOS</th>
                              <th className="px-3 py-2 font-semibold text-right">ABSENT</th>
                              <th className="px-3 py-2 font-semibold text-right">{tr('Présents', 'Present')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {effectiveDailyRows.map((d) => {
                              const isPeak = peakAndTrough.peak?.dateJour === d.dateJour;
                              const isTrough = peakAndTrough.trough?.dateJour === d.dateJour;
                              return (
                                <tr
                                  key={d.dateJour}
                                  className={`border-b border-slate-100 ${
                                    isPeak ? 'bg-emerald-50/70' : isTrough ? 'bg-amber-50/70' : ''
                                  }`}
                                >
                                  <td className="px-3 py-1.5 font-mono font-semibold text-slate-900">
                                    {d.dateJour}
                                    {isPeak && (
                                      <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9px] font-bold">
                                        PIC
                                      </span>
                                    )}
                                    {isTrough && (
                                      <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9px] font-bold">
                                        CREUX
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-3 py-1.5 text-right font-mono">{d.jour}</td>
                                  <td className="px-3 py-1.5 text-right font-mono">{d.soir}</td>
                                  <td className="px-3 py-1.5 text-right font-mono">{d.nuit}</td>
                                  <td className="px-3 py-1.5 text-right font-mono text-slate-500">{d.repos}</td>
                                  <td className="px-3 py-1.5 text-right font-mono text-rose-700">{d.absent}</td>
                                  <td className="px-3 py-1.5 text-right font-mono font-bold text-slate-900">
                                    {d.totalPresents}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* SUB-TAB 2: Real vs Theoretical Deviations */}
              {activeSubTab === 'ecarts' && deviationReport && (
                <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {tr('Écarts entre planning réel et cycle 3×8 / 5×2 théorique', 'Real vs theoretical 3×8 / 5×2 schedule deviations')}
                      </h3>
                      <p className="text-slate-500 text-[11px]">
                        {tr(
                          'Calculé en Web Worker via getGroupShift (calibré sur 2026-11-11) et mis en cache dans analyses_planning_reel.',
                          'Computed in Web Worker via getGroupShift (calibrated on 2026-11-11) and cached in analyses_planning_reel.'
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => exportShiftDeviationsToCsv(deviationReport)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{tr('Exporter écarts CSV', 'Export deviations CSV')}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                    {deviationReport.parGroupe.map((g) => (
                      <div key={g.groupeId} className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="font-bold text-slate-900">{g.groupeId}</div>
                        <div className="text-lg font-bold font-mono text-rose-700">{g.tauxEcartPct}%</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {g.nbEcarts} / {g.totalEvalues} {tr('obs.', 'obs.')}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <div className="px-3 py-2 bg-slate-100 font-semibold text-slate-700">
                      {tr('Employés présentant le plus d’écarts de poste', 'Top employees with shift deviations')}
                    </div>
                    <div className="overflow-x-auto max-h-64">
                      <table className="w-full text-left border-collapse text-[11px]">
                        <thead className="sticky top-0 bg-slate-50 border-b border-slate-200">
                          <tr>
                            <th className="px-3 py-2 font-semibold">{tr('Matricule', 'Badge')}</th>
                            <th className="px-3 py-2 font-semibold">{tr('Nom', 'Name')}</th>
                            <th className="px-3 py-2 font-semibold">{tr('Groupe', 'Group')}</th>
                            <th className="px-3 py-2 font-semibold text-right">{tr('Jours évalués', 'Evaluated days')}</th>
                            <th className="px-3 py-2 font-semibold text-right">{tr('Écarts', 'Deviations')}</th>
                            <th className="px-3 py-2 font-semibold text-right">{tr('Taux (%)', 'Rate (%)')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {deviationReport.parEmploye.slice(0, 50).map((emp) => (
                            <tr key={emp.matricule} className="border-b border-slate-100">
                              <td className="px-3 py-1.5 font-mono font-semibold text-slate-900">{emp.matricule}</td>
                              <td className="px-3 py-1.5 text-slate-800">{emp.nom}</td>
                              <td className="px-3 py-1.5 font-mono text-slate-600">{emp.groupeId}</td>
                              <td className="px-3 py-1.5 text-right font-mono">{emp.joursEvalues}</td>
                              <td className="px-3 py-1.5 text-right font-mono font-bold text-rose-700">{emp.nbEcarts}</td>
                              <td className="px-3 py-1.5 text-right font-mono">{emp.tauxEcartPct}%</td>
                            </tr>
                          ))}
                          {deviationReport.parEmploye.length === 0 && (
                            <tr>
                              <td colSpan={6} className="px-3 py-4 text-center text-slate-500">
                                {tr('Aucun écart entre le planning réel et le cycle théorique sur cette période.', 'No shift deviations detected on this period.')}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* SUB-TAB 3: GPS Quality & Pickup Mode */}
              {activeSubTab === 'gps' && (
                <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {tr('Qualité GPS & mode de ramassage des employés présents', 'GPS quality & pickup mode of present employees')}
                      </h3>
                      <p className="text-slate-500 text-[11px]">
                        {tr(
                          'Classification via classerPrecisionGps. Marquez en masse les positions par défaut ou absentes à revalider.',
                          'Classified via classerPrecisionGps. Bulk flag default or missing GPS positions for revalidation.'
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          exportPresentEmployeesQualityToCsv(gpsQualityStats.exportRows, hideSensitive)
                        }
                        className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{tr('Exporter CSV', 'Export CSV')}</span>
                      </button>

                      {canWrite && gpsQualityStats.toRevalidate.length > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleBulkMarkRevalidate()}
                          disabled={isMarkingRevalidate}
                          className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <ShieldAlert className="w-3.5 h-3.5" />
                          <span>
                            {tr(
                              `Marquer à revalider (${gpsQualityStats.toRevalidate.length})`,
                              `Mark to revalidate (${gpsQualityStats.toRevalidate.length})`
                            )}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200">
                      <span className="text-[11px] font-semibold text-emerald-800 block">
                        {tr('GPS Précis', 'Precise GPS')}
                      </span>
                      <span className="text-xl font-bold font-mono text-emerald-900">
                        {gpsQualityStats.levels.exacte}
                      </span>
                    </div>
                    <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200">
                      <span className="text-[11px] font-semibold text-blue-800 block">
                        {tr('GPS Approximatif', 'Approximate GPS')}
                      </span>
                      <span className="text-xl font-bold font-mono text-blue-900">
                        {gpsQualityStats.levels.approximative}
                      </span>
                    </div>
                    <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200">
                      <span className="text-[11px] font-semibold text-amber-800 block">
                        {tr('Position par défaut / suspect', 'Default / suspect position')}
                      </span>
                      <span className="text-xl font-bold font-mono text-amber-900">
                        {gpsQualityStats.levels.commune_defaut}
                      </span>
                    </div>
                    <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200">
                      <span className="text-[11px] font-semibold text-rose-800 block">
                        {tr('GPS Absent', 'Missing GPS')}
                      </span>
                      <span className="text-xl font-bold font-mono text-rose-900">
                        {gpsQualityStats.levels.absente}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <span className="text-slate-500 block">{tr('Rattachés à un point de ramassage', 'Linked to pickup point')}</span>
                      <span className="text-lg font-bold font-mono text-slate-900">{gpsQualityStats.pickupModes.repere}</span>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <span className="text-slate-500 block">{tr('Mode Domicile', 'Home pickup mode')}</span>
                      <span className="text-lg font-bold font-mono text-slate-900">{gpsQualityStats.pickupModes.domicile}</span>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <span className="text-slate-500 block">{tr('Sans repère attribué', 'Without assigned stop')}</span>
                      <span className="text-lg font-bold font-mono text-amber-700">{gpsQualityStats.pickupModes.nonRattache}</span>
                    </div>
                  </div>

                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <div className="overflow-x-auto max-h-64">
                      <table className="w-full text-left border-collapse text-[11px]">
                        <thead className="sticky top-0 bg-slate-50 border-b border-slate-200">
                          <tr>
                            <th className="px-3 py-2 font-semibold">{tr('Badge', 'Badge')}</th>
                            <th className="px-3 py-2 font-semibold">{tr('Nom', 'Name')}</th>
                            <th className="px-3 py-2 font-semibold">{tr('Commune', 'Commune')}</th>
                            <th className="px-3 py-2 font-semibold text-right">{tr('Jours présents', 'Days present')}</th>
                            <th className="px-3 py-2 font-semibold">{tr('Niveau GPS', 'GPS level')}</th>
                            <th className="px-3 py-2 font-semibold">{tr('Coordonnées', 'Coordinates')}</th>
                            <th className="px-3 py-2 font-semibold">{tr('Téléphone', 'Phone')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {presentEmployeesInfo.slice(0, 100).map(({ employee, daysPresent }) => {
                            const cls = classerPrecisionGps(employee, employees);
                            return (
                              <tr key={employee.id} className="border-b border-slate-100">
                                <td className="px-3 py-1.5 font-mono font-semibold text-slate-900">{employee.badge}</td>
                                <td className="px-3 py-1.5 text-slate-800">{employee.nom}</td>
                                <td className="px-3 py-1.5 text-slate-600">{employee.commune}</td>
                                <td className="px-3 py-1.5 text-right font-mono">{daysPresent}</td>
                                <td className="px-3 py-1.5 font-semibold text-slate-700">{cls.niveau}</td>
                                <td className="px-3 py-1.5 font-mono text-slate-600" data-testid="present-emp-gps-cell">
                                  {hideSensitive
                                    ? tr('Masqué', 'Masked')
                                    : employee.gps
                                    ? `${employee.gps.lat.toFixed(5)}, ${employee.gps.lng.toFixed(5)}`
                                    : '—'}
                                </td>
                                <td className="px-3 py-1.5 font-mono text-slate-600" data-testid="present-emp-phone-cell">
                                  {hideSensitive ? tr('Masqué', 'Masked') : employee.telephone || '—'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* SUB-TAB 4: Map + Supercluster + D3 KDE Heatmap */}
              {activeSubTab === 'carte' && (
                <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {tr('Carte des employés présents & densité thermique KDE', 'Present employees map & KDE heatmap')}
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        {presentEmployeesInfo.length}{' '}
                        {tr('employé(s) affichés selon les filtres actifs', 'employee(s) shown for active filters')}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={mapSpecificDate}
                        onChange={(e) => setMapSpecificDate(e.target.value)}
                        className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
                      >
                        <option value="">{tr('Toute la période', 'Entire period')}</option>
                        {effectiveDailyRows.map((d) => (
                          <option key={d.dateJour} value={d.dateJour}>
                            {d.dateJour} ({d.totalPresents} {tr('présents', 'present')})
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => setShowHeatmap((v) => !v)}
                        className={`px-3 py-1.5 rounded-lg border font-semibold flex items-center gap-1.5 cursor-pointer ${
                          showHeatmap
                            ? 'bg-orange-600 text-white border-orange-600'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <Flame className="w-3.5 h-3.5" />
                        <span>{tr('Couche thermique D3 KDE', 'D3 KDE Heatmap')}</span>
                      </button>
                    </div>
                  </div>

                  <MapViewer
                    employees={presentEmployeesInfo.map((p) => p.employee)}
                    reperes={reperes}
                    enableClustering={true}
                    enableHeatmap={true}
                    showHeatmap={showHeatmap}
                    onToggleHeatmap={setShowHeatmap}
                    hideSensitiveCoordinates={hideSensitive}
                    showSite={true}
                    showLayerControls={true}
                    showLegend={true}
                    height="520px"
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Import Wizard Modal */}
      {isWizardOpen && (
        <RealPlanningImportWizard
          employees={employees}
          existingImports={imports}
          actorName={actorName}
          onClose={() => setIsWizardOpen(false)}
          onImportCompleted={(imp) => {
            setIsWizardOpen(false);
            invalidateLocalRealPlanningSnapshots(imp.id);
            invalidateCachedRealPlanningLines(imp.id);
            const next = [imp, ...imports.filter((x) => x.id !== imp.id)];
            onImportsChange(next);
            setSelectedImportId(imp.id);
            showFeedback(
              'success',
              tr(
                `Import « ${imp.nom} » finalisé (${imp.nbLignes.toLocaleString()} lignes, ${imp.nbEmployes.toLocaleString()} employés).`,
                `Import "${imp.nom}" finalized (${imp.nbLignes.toLocaleString()} rows, ${imp.nbEmployes.toLocaleString()} employees).`
              )
            );
          }}
          onLogAudit={onLogAudit}
          onSyncIndicatorChange={onSyncIndicatorChange}
        />
      )}

      {/* Delete Import Confirmation Modal */}
      {importToDelete && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xl max-w-md w-full p-6 space-y-4 text-xs">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {tr('Supprimer cet import de planning réel ?', 'Delete this real planning import?')}
                </h3>
                <p className="text-slate-600 mt-1">
                  {tr(
                    `L'import « ${importToDelete.nom} » (${importToDelete.nbLignes} lignes), son fichier archivé et ses analyses en cache seront supprimés définitivement. Les scénarios déjà générés seront conservés sans lien source.`,
                    `Import "${importToDelete.nom}" (${importToDelete.nbLignes} rows), its archived file and cached analyses will be permanently deleted. Existing generated scenarios will be kept.`
                  )}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={isDeletingImport}
                onClick={() => setImportToDelete(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer"
              >
                {tr('Annuler', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={isDeletingImport}
                onClick={() => void handleConfirmDeleteImport()}
                className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white font-bold cursor-pointer"
              >
                {isDeletingImport ? tr('Suppression…', 'Deleting…') : tr('Supprimer définitivement', 'Delete permanently')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* BLOC 4: Create Scenario "Circuit réel" Modal */}
      {isCircuitModalOpen && selectedImport && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          data-testid="create-circuit-reel-modal"
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden text-xs">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5">
                <Route className="w-5 h-5 text-rose-400" />
                <div>
                  <h3 className="text-sm font-bold">
                    {tr('Créer le scénario « Circuit réel »', 'Create "Real Circuit" scenario')}
                  </h3>
                  <p className="text-[11px] text-slate-300">
                    {tr(
                      'Stratégie dédiée circuit_reel · Multi-postes (JOUR/MATIN 08h–16h · 07:45 / SOIR 16h–00h · 15:45 / NUIT 00h–08h · 23:45) · Brouillon',
                      'Dedicated circuit_reel strategy · Multi-shift (DAY/MORNING 08:00–16:00 · 07:45 / EVENING 16:00–00:00 · 15:45 / NIGHT 00:00–08:00 · 23:45) · Draft'
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isBuildingScenario}
                onClick={() => setIsCircuitModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div
                  onMouseEnter={() => setHoveredCircuitHelp('nom')}
                  onFocus={() => setHoveredCircuitHelp('nom')}
                >
                  <label className="flex items-center gap-1.5 font-semibold text-slate-700 mb-1">
                    <span>{tr('Nom du scénario', 'Scenario name')}</span>
                    <FieldHelpBadge
                      help={circuitModalHelp.nom}
                      placement="bottom"
                      onHover={() => setHoveredCircuitHelp('nom')}
                    />
                  </label>
                  <input
                    type="text"
                    value={crNom}
                    onChange={(e) => setCrNom(e.target.value)}
                    data-testid="circuit-reel-name-input"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-slate-900 font-semibold focus:border-rose-500 focus:outline-none"
                  />
                </div>

                <div
                  onMouseEnter={() => setHoveredCircuitHelp('pointDepart')}
                  onFocus={() => setHoveredCircuitHelp('pointDepart')}
                >
                  <label className="flex items-center gap-1.5 font-semibold text-slate-700 mb-1">
                    <Flag className="w-3.5 h-3.5 text-emerald-700" />
                    <span>{tr('Départ ligne dédiée (Aller → Tosyali)', 'Dedicated line origin (→ Tosyali)')}</span>
                    <FieldHelpBadge
                      help={circuitModalHelp.pointDepart}
                      align="right"
                      placement="bottom"
                      onHover={() => setHoveredCircuitHelp('pointDepart')}
                    />
                  </label>
                  <select
                    value={crPointDepartId === SITE_TOSYALI_ENDPOINT_ID ? NO_CUSTOM_DEPART_ID : crPointDepartId}
                    onChange={(e) => setCrPointDepartId(e.target.value)}
                    data-testid="circuit-reel-point-depart-select"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white text-slate-900 font-medium focus:border-rose-500 focus:outline-none"
                  >
                    <option value={NO_CUSTOM_DEPART_ID}>
                      {tr(
                        'Aucune ligne dédiée — Optimisation standard (Convergence Tosyali)',
                        'No dedicated line — Standard optimization (Tosyali Hub)'
                      )}
                    </option>
                    {designatedDepartReperes.length >= 2 && (
                      <option value={ALL_DESIGNATED_DEPARTS_ID}>
                        ★{' '}
                        {tr(
                          `Tous les départs désignés (${designatedDepartReperes.length} points) → Tosyali`,
                          `All designated origins (${designatedDepartReperes.length} stops) → Tosyali`
                        )}
                      </option>
                    )}
                    {reperes
                      .filter((r) => r.actif !== false && r.gps)
                      .slice()
                      .sort((a, b) => Number(Boolean(b.estDepartCircuit)) - Number(Boolean(a.estDepartCircuit)) || a.nom.localeCompare(b.nom))
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.estDepartCircuit ? '★ ' : ''}
                          {tr('Départ ligne :', 'Line origin:')} {r.nom} ({r.commune}) → Tosyali
                          {r.estDepartCircuit ? tr(' [Désigné]', ' [Designated]') : ''}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div
                  onMouseEnter={() => setHoveredCircuitHelp('algo')}
                  onFocus={() => setHoveredCircuitHelp('algo')}
                >
                  <label className="flex items-center gap-1.5 font-semibold text-slate-700 mb-1">
                    <span>{tr('Algorithme', 'Algorithm')}</span>
                    <FieldHelpBadge
                      help={circuitModalHelp.algo}
                      align="left"
                      placement="bottom"
                      onHover={() => setHoveredCircuitHelp('algo')}
                    />
                  </label>
                  <select
                    value={crAlgo}
                    onChange={(e) => setCrAlgo(e.target.value as ConstructionAlgorithm)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white focus:border-rose-500 focus:outline-none"
                  >
                    <option value="sweep">Sweep (Balayage)</option>
                    <option value="savings">Savings (Clarke &amp; Wright)</option>
                  </select>
                </div>
                <div
                  onMouseEnter={() => setHoveredCircuitHelp('seuilPresence')}
                  onFocus={() => setHoveredCircuitHelp('seuilPresence')}
                >
                  <label className="flex items-center gap-1.5 font-semibold text-slate-700 mb-1">
                    <span>{tr('Seuil présence (j)', 'Presence threshold (d)')}</span>
                    <FieldHelpBadge
                      help={circuitModalHelp.seuilPresence}
                      align="center"
                      placement="bottom"
                      onHover={() => setHoveredCircuitHelp('seuilPresence')}
                    />
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={90}
                    value={crSeuilPresence}
                    onChange={(e) => setCrSeuilPresence(Math.max(1, Number(e.target.value) || 1))}
                    data-testid="circuit-reel-seuil-input"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg focus:border-rose-500 focus:outline-none"
                  />
                </div>
                <div
                  onMouseEnter={() => setHoveredCircuitHelp('seuilMinEmployes')}
                  onFocus={() => setHoveredCircuitHelp('seuilMinEmployes')}
                >
                  <label className="flex items-center gap-1.5 font-semibold text-slate-700 mb-1">
                    <span>{tr('Min / circuit', 'Min / circuit')}</span>
                    <FieldHelpBadge
                      help={circuitModalHelp.seuilMinEmployes}
                      align="center"
                      placement="bottom"
                      onHover={() => setHoveredCircuitHelp('seuilMinEmployes')}
                    />
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={crSeuilMinEmployes}
                    onChange={(e) => setCrSeuilMinEmployes(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg focus:border-rose-500 focus:outline-none"
                  />
                </div>
                <div
                  onMouseEnter={() => setHoveredCircuitHelp('seed')}
                  onFocus={() => setHoveredCircuitHelp('seed')}
                >
                  <label className="flex items-center gap-1.5 font-semibold text-slate-700 mb-1">
                    <span>{tr('Graine', 'Seed')}</span>
                    <FieldHelpBadge
                      help={circuitModalHelp.seed}
                      align="right"
                      placement="bottom"
                      onHover={() => setHoveredCircuitHelp('seed')}
                    />
                  </label>
                  <input
                    type="number"
                    value={crSeed}
                    onChange={(e) => setCrSeed(Number(e.target.value) || 42)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono focus:border-rose-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Mode: Jour type vs Dates choisies */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                <span className="font-bold text-slate-800 block">
                  {tr('Mode de simulation de la période', 'Period evaluation mode')}
                </span>
                <div className="flex flex-wrap items-center gap-3">
                  <label
                    className="flex items-center gap-1.5 cursor-pointer"
                    onMouseEnter={() => setHoveredCircuitHelp('modeJourType')}
                    onFocus={() => setHoveredCircuitHelp('modeJourType')}
                  >
                    <input
                      type="radio"
                      checked={crModeRecalcul === 'jour_type'}
                      onChange={() => setCrModeRecalcul('jour_type')}
                    />
                    <span className="font-medium">
                      {tr('Jour-type + rejeu quotidien des écarts (recommandé)', 'Typical day + daily deviation replay (recommended)')}
                    </span>
                    <FieldHelpBadge
                      help={circuitModalHelp.modeJourType}
                      align="left"
                      onHover={() => setHoveredCircuitHelp('modeJourType')}
                    />
                  </label>
                  <label
                    className="flex items-center gap-1.5 cursor-pointer"
                    onMouseEnter={() => setHoveredCircuitHelp('modeDatesChoisies')}
                    onFocus={() => setHoveredCircuitHelp('modeDatesChoisies')}
                  >
                    <input
                      type="radio"
                      checked={crModeRecalcul === 'dates_choisies'}
                      onChange={() => setCrModeRecalcul('dates_choisies')}
                    />
                    <span className="font-medium">
                      {tr('Comparer 3 à 5 dates choisies', 'Compare 3 to 5 selected dates')}
                    </span>
                    <FieldHelpBadge
                      help={circuitModalHelp.modeDatesChoisies}
                      align="right"
                      onHover={() => setHoveredCircuitHelp('modeDatesChoisies')}
                    />
                  </label>
                </div>

                {crModeRecalcul === 'dates_choisies' && (
                  <div
                    className="pt-1 space-y-1.5"
                    onMouseEnter={() => setHoveredCircuitHelp('datesSelection')}
                    onFocus={() => setHoveredCircuitHelp('datesSelection')}
                  >
                    <span className="text-[11px] text-slate-500 flex items-center gap-1.5">
                      <span>
                        {tr(
                          `Sélectionnez 3 à 5 dates (${crDatesChoisies.length}/5) :`,
                          `Select 3 to 5 dates (${crDatesChoisies.length}/5):`
                        )}
                      </span>
                      <FieldHelpBadge
                        help={circuitModalHelp.datesSelection}
                        align="left"
                        onHover={() => setHoveredCircuitHelp('datesSelection')}
                      />
                    </span>
                    <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                      {effectiveDailyRows.map((d) => {
                        const checked = crDatesChoisies.includes(d.dateJour);
                        return (
                          <button
                            key={d.dateJour}
                            type="button"
                            onClick={() => toggleDateChoisie(d.dateJour)}
                            className={`px-2 py-1 rounded font-mono text-[11px] border cursor-pointer ${
                              checked
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            {d.dateJour}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Pre-check GPS quality warning */}
              <div
                className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-2"
                onMouseEnter={() => setHoveredCircuitHelp('gpsPrecheck')}
              >
                <div className="font-bold text-amber-900 flex items-center gap-1.5">
                  <span>
                    {tr('Pré-contrôle qualité GPS', 'GPS quality pre-check')} · {modalGpsPrecheck.eligible}{' '}
                    {tr('employés éligibles (≥ seuil)', 'eligible employees (≥ threshold)')}
                  </span>
                  <FieldHelpBadge
                    help={circuitModalHelp.gpsPrecheck}
                    align="left"
                    onHover={() => setHoveredCircuitHelp('gpsPrecheck')}
                  />
                </div>
                <div className="text-[11px] text-amber-800 space-y-1">
                  <div>
                    {tr('Sans coordonnées GPS (placés en non ramassés « sans_gps ») :', 'Without GPS coordinates (placed in uncollected "sans_gps"):')}{' '}
                    <strong>{modalGpsPrecheck.noGps.length}</strong>
                  </div>
                  <div>
                    {tr('Positions par défaut / suspectes détectées :', 'Default / suspect positions detected:')}{' '}
                    <strong>{modalGpsPrecheck.defaultPos.length}</strong>
                    {modalGpsPrecheck.defaultPos.length > 0 && (
                      <span className="ml-1 text-amber-700">
                        ({modalGpsPrecheck.defaultPos.slice(0, 5).map((e) => e.nom).join(', ')}
                        {modalGpsPrecheck.defaultPos.length > 5 ? '…' : ''})
                      </span>
                    )}
                  </div>
                </div>
                <label
                  className="flex items-center gap-2 pt-1 cursor-pointer text-amber-950 font-semibold"
                  onMouseEnter={(e) => {
                    e.stopPropagation();
                    setHoveredCircuitHelp('inclureDefaut');
                  }}
                  onFocus={() => setHoveredCircuitHelp('inclureDefaut')}
                >
                  <input
                    type="checkbox"
                    checked={crInclureDefaut}
                    onChange={(e) => setCrInclureDefaut(e.target.checked)}
                  />
                  <span>
                    {tr(
                      'Inclure les employés à position par défaut dans le calcul (inclure_positions_par_defaut)',
                      'Include default-position employees in route calculation (inclure_positions_par_defaut)'
                    )}
                  </span>
                  <FieldHelpBadge
                    help={circuitModalHelp.inclureDefaut}
                    align="right"
                    onHover={() => setHoveredCircuitHelp('inclureDefaut')}
                  />
                </label>
              </div>

              {isBuildingScenario && (
                <div className="p-4 rounded-xl bg-slate-900 text-white space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-rose-400" />
                      <span className="font-semibold">{buildStage}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold">{buildProgressPct}%</span>
                      <button
                        type="button"
                        onClick={() => buildWorkerRef.current?.cancel()}
                        className="px-2 py-0.5 rounded bg-slate-800 hover:bg-rose-600 text-[11px] cursor-pointer"
                      >
                        {tr('Annuler', 'Cancel')}
                      </button>
                    </div>
                  </div>
                  <div className="w-full h-2 bg-slate-700 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-rose-500 transition-all"
                      style={{ width: `${buildProgressPct}%` }}
                    />
                  </div>
                </div>
              )}

              {buildError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-semibold">
                  {buildError}
                </div>
              )}
            </div>

            {/* Live Hover Contextual Help Bar */}
            <div
              data-testid="circuit-reel-hover-help-bar"
              className="px-6 py-3 bg-slate-900/95 text-slate-100 border-t border-slate-800 shrink-0 min-h-[70px] flex items-start gap-2.5"
            >
              <HelpCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              {hoveredCircuitHelp ? (
                <div className="text-[11px] leading-relaxed space-y-0.5">
                  <div className="font-bold text-white">
                    {circuitModalHelp[hoveredCircuitHelp].title}
                  </div>
                  <p className="text-slate-200">{circuitModalHelp[hoveredCircuitHelp].description}</p>
                  <p className="text-emerald-300 font-semibold">
                    {circuitModalHelp[hoveredCircuitHelp].advice}
                  </p>
                </div>
              ) : (
                <div className="text-[11px] text-slate-300 leading-relaxed">
                  <span className="font-semibold text-white">
                    {tr('Aide au choix des filtres et conditions :', 'Filter & condition guidance:')}
                  </span>{' '}
                  {tr(
                    'posez le curseur sur n’importe quel paramètre, mode de simulation ou icône « ? » ci-dessus pour comprendre son impact et obtenir une recommandation.',
                    'hover over any parameter, simulation mode, or "?" icon above to see its impact and recommended setting.'
                  )}
                </div>
              )}
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={isBuildingScenario}
                onClick={() => setIsCircuitModalOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
              >
                {tr('Annuler', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={isBuildingScenario || modalGpsPrecheck.eligible === 0}
                onClick={() => void handleLaunchCircuitReel()}
                data-testid="btn-confirm-build-circuit-reel"
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white font-bold flex items-center gap-2 cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                <span>{tr('Calculer et enregistrer le scénario', 'Compute and save scenario')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
