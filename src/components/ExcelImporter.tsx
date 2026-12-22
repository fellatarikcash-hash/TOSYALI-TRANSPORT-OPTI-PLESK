import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Employee,
  MotifAbsenceReel,
  PlanningReelCodeTarget,
  PlanningReelColumnConfig,
  PlanningReelImport,
  PosteReel,
} from '../types';
import {
  parseFileToMatrix,
  parseTextToMatrix,
  processEmployeeImportMatrixAsync,
  applyEmployeeImportWithResolutions,
  downloadEmployeeTemplate,
  ParsedEmployeeItem,
  EmployeeFieldConflict,
  EmployeeImportAnalysisResult,
} from '../lib/importParser';
import {
  buildInitialCodeMappings,
  computeBufferSha256,
  detectPlanningFormat,
  downloadRealPlanningTemplate,
  exportPlanningRejectsToCsv,
  interpretPlanningMatrixAsync,
  InterpretPlanningResult,
  isLongRealPlanningMatrix,
  normalizeMatricule,
  normalizeRealPlanningShift,
  parseCsvTextToMatrix,
  parseFlexibleDate,
  parsePlanningWorkbookBuffer,
  resolveUnambiguousCodeTarget,
  scanDistinctCodesAndPeriod,
} from '../lib/realPlanning';
import {
  createPlanningReelImportRow,
  fetchPlanningReelImports,
  finaliserImportPlanningRpc,
  PLANNING_REEL_CHUNK_SIZE,
  replacePlanningReelRejetsChunked,
  updatePlanningReelImportRow,
  uploadOriginalPlanningFile,
  upsertPlanningReelLignesChunked,
} from '../lib/realPlanningSupabase';
import {
  batchUpsertEmployeesInSupabase,
  fetchEmployesFromSupabase,
} from '../lib/supabase';
import { clearGpsClassificationCache, resolveLocationDataSource } from '../lib/gpsPrecision';
import { BIRTH_YEAR_MIN, getBirthYearMax, getEmployeeBirthYear } from '../lib/birthYear';
import { downloadFile, sanitizeCsvCell } from '../lib/export';
import { ImportConflictModal } from './ImportConflictModal';
import {
  UploadCloud,
  X,
  Info,
  FileSpreadsheet,
  FileDown,
  AlertCircle,
  AlertTriangle,
  Compass,
  Check,
  RotateCw,
  Search,
  CheckSquare,
  Square,
  ArrowRight,
  GitCompare,
  Loader2,
  Calendar,
  Layers,
} from 'lucide-react';

export interface ExcelImporterProps {
  isOpen: boolean;
  employees: Employee[];
  actorName?: string;
  defaultMode?: 'employees' | 'planning_reel';
  onClose: () => void;
  onImportComplete: (
    updatedEmployees: Employee[],
    summaryMessage: string,
    auditDetails: string
  ) => void;
  onPlanningImportComplete?: (
    imp: PlanningReelImport,
    summaryMessage: string,
    auditDetails: string
  ) => void;
}

const PLANNING_TARGET_OPTIONS: Array<{
  value: string;
  label: string;
  posteReel: PosteReel;
  motifAbsence: MotifAbsenceReel | null;
}> = [
  { value: 'JOUR', label: 'JOUR / MATIN (08h–16h · 07:45)', posteReel: 'JOUR', motifAbsence: null },
  { value: 'SOIR', label: 'SOIR (16h–00h · 15:45)', posteReel: 'SOIR', motifAbsence: null },
  { value: 'NUIT', label: 'NUIT (00h–08h · 23:45)', posteReel: 'NUIT', motifAbsence: null },
  { value: 'REPOS', label: 'REPOS', posteReel: 'REPOS', motifAbsence: null },
  { value: 'ABSENT:conge', label: 'Absence — Congé', posteReel: 'ABSENT', motifAbsence: 'conge' },
  { value: 'ABSENT:maladie', label: 'Absence — Maladie', posteReel: 'ABSENT', motifAbsence: 'maladie' },
  { value: 'ABSENT:formation', label: 'Absence — Formation', posteReel: 'ABSENT', motifAbsence: 'formation' },
  { value: 'ABSENT:mission', label: 'Absence — Mission', posteReel: 'ABSENT', motifAbsence: 'mission' },
  { value: 'ABSENT:autre', label: 'Absence — Autre', posteReel: 'ABSENT', motifAbsence: 'autre' },
];

function planningTargetToSelectValue(target: PlanningReelCodeTarget | null | undefined): string {
  if (!target) return '';
  if (target.posteReel === 'ABSENT') return `ABSENT:${target.motifAbsence || 'autre'}`;
  return target.posteReel;
}

function selectValueToPlanningTarget(val: string): PlanningReelCodeTarget | null {
  if (!val) return null;
  const hit = PLANNING_TARGET_OPTIONS.find((o) => o.value === val);
  return hit ? { posteReel: hit.posteReel, motifAbsence: hit.motifAbsence } : null;
}

export interface MappedRealPlanningSourceRow {
  lineNumber: number;
  matricule: string;
  nom: string;
  prenom: string;
  nomComplet: string;
  dateJour: string | null;
  posteReel: PosteReel | null;
  motifAbsence: MotifAbsenceReel | null;
  codeOrigine: string;
  groupeReel: string | null;
}

export interface MappedRealPlanningResult {
  headerRowIndex: number;
  headers: string[];
  config: PlanningReelColumnConfig;
  rows: MappedRealPlanningSourceRow[];
}

function normalizeHeaderKey(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '');
}

/**
 * Normalise une valeur brute de colonne SHIFT vers la valeur interne attendue
 * par les tables de planning réel (`JOUR`, `SOIR`, `NUIT`, `REPOS`, `ABSENT`).
 * Toutes les occurrences de « MATIN » sont transformées en « JOUR » (planning 08h–16h).
 * Retourne `null` pour les codes ambigus (ex. « M ») ou inconnus afin d'éviter
 * toute valeur par défaut silencieuse.
 */
export { normalizeRealPlanningShift };

/**
 * Mappe automatiquement les en-têtes source `'MATRICULE'`, `'NOM'`, `'PRENOM'`,
 * `'DATE'` et `'SHIFT'` (ainsi que leurs variantes courantes) vers la structure
 * interne `PlanningReelColumnConfig` au format `'long'`.
 */
export function mapRealPlanningHeadersToConfig(
  headers: unknown[],
  headerRowIndex = 0
): PlanningReelColumnConfig {
  const tokens = headers.map((h) => normalizeHeaderKey(h));

  const findExactOrMatch = (exactKeys: string[], fallbackIncludes: string[], exclude: Set<number>): number => {
    for (let i = 0; i < tokens.length; i++) {
      if (exclude.has(i) || !tokens[i]) continue;
      if (exactKeys.includes(tokens[i])) return i;
    }
    for (let i = 0; i < tokens.length; i++) {
      if (exclude.has(i) || !tokens[i]) continue;
      if (fallbackIncludes.some((k) => tokens[i].includes(k))) return i;
    }
    return -1;
  };

  const used = new Set<number>();

  const matriculeColFound = findExactOrMatch(
    ['MATRICULE', 'MATRICUEL', 'BADGE', 'KELIO', 'MAT'],
    ['MATRICUL', 'BADGE', 'KELIO', 'IDEMPLOYE'],
    used
  );
  const matriculeCol = matriculeColFound >= 0 ? matriculeColFound : 0;
  used.add(matriculeCol);

  const prenomColFound = findExactOrMatch(
    ['PRENOM', 'FIRSTNAME', 'GIVENNAME'],
    ['PRENOM'],
    used
  );
  const isPurePrenom =
    prenomColFound >= 0 &&
    !tokens[prenomColFound].replace(/PRENOM/g, '').includes('NOM');
  if (isPurePrenom) {
    used.add(prenomColFound);
  }
  const prenomCol = isPurePrenom ? prenomColFound : undefined;

  const nomColFound = findExactOrMatch(
    ['NOM', 'NOMPRENOM', 'NOMETPRENOM', 'LASTNAME', 'SURNAME', 'FULLNAME'],
    ['NOM', 'EMPLOYE', 'SALARIE'],
    used
  );
  const nomPrenomCol = nomColFound >= 0 ? nomColFound : undefined;
  if (nomPrenomCol !== undefined) used.add(nomPrenomCol);

  const dateColFound = findExactOrMatch(
    ['DATE', 'DATEJOUR', 'JOUR', 'DAY'],
    ['DATE'],
    used
  );
  if (dateColFound >= 0) used.add(dateColFound);

  const shiftColFound = findExactOrMatch(
    ['SHIFT', 'SHIFTSUIVI', 'SHIFTH', 'SHIFTHSUIVI', 'POSTE', 'POSTEREEL', 'POSTESUIVI', 'CODE'],
    ['SHIFT', 'POSTE', 'QUART', 'ROULEMENT', 'HORAIRE', 'SUIVI'],
    used
  );
  if (shiftColFound >= 0) used.add(shiftColFound);

  const groupeColFound = findExactOrMatch(
    ['GROUPE', 'GROUPEREEL', 'EQUIPE', 'TEAM'],
    ['GROUPE', 'EQUIPE'],
    used
  );
  const groupeCol = groupeColFound >= 0 ? groupeColFound : undefined;
  if (groupeCol !== undefined) used.add(groupeCol);

  const pickFirstUnused = (): number => {
    for (let i = 0; i < headers.length; i++) {
      if (!used.has(i)) {
        used.add(i);
        return i;
      }
    }
    return Math.max(0, Math.min(headers.length - 1, 0));
  };

  return {
    format: 'long',
    matriculeCol,
    nomPrenomCol,
    prenomCol,
    dateCol: dateColFound >= 0 ? dateColFound : pickFirstUnused(),
    codeCol: shiftColFound >= 0 ? shiftColFound : pickFirstUnused(),
    groupeCol,
    headerRowIndex,
  };
}

/**
 * Helper complet mappant une matrice brute (`MATRICULE`, `NOM`, `PRENOM`, `DATE`, `SHIFT`)
 * vers la structure interne du planning réel (format `'long'`) avec normalisation des shifts
 * (`JOUR`, `SOIR`, `NUIT`, `REPOS`).
 */
export function mapSourceMatrixToRealPlanning(
  matrix: unknown[][],
  customConfig?: Partial<PlanningReelColumnConfig>
): MappedRealPlanningResult {
  if (!matrix || matrix.length === 0) {
    return {
      headerRowIndex: 0,
      headers: [],
      config: { format: 'long', matriculeCol: 0, dateCol: 1, codeCol: 2, headerRowIndex: 0 },
      rows: [],
    };
  }

  let headerRowIndex = customConfig?.headerRowIndex ?? 0;
  if (customConfig?.headerRowIndex === undefined) {
    for (let r = 0; r < Math.min(10, matrix.length); r++) {
      const row = matrix[r] || [];
      if (row.filter((c) => String(c ?? '').trim() !== '').length >= 2) {
        headerRowIndex = r;
        break;
      }
    }
  }

  const rawHeaders = matrix[headerRowIndex] || [];
  const headers = rawHeaders.map((h, i) => String(h ?? '').trim() || `Col ${i + 1}`);
  const autoConfig = mapRealPlanningHeadersToConfig(headers, headerRowIndex);
  const config: PlanningReelColumnConfig = {
    ...autoConfig,
    ...customConfig,
    format: 'long',
    headerRowIndex,
  };

  const rows: MappedRealPlanningSourceRow[] = [];
  const dCol = config.dateCol ?? 3;
  const cCol = config.codeCol ?? 4;

  for (let r = headerRowIndex + 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row || row.every((cell) => String(cell ?? '').trim() === '')) continue;

    const matricule = String(row[config.matriculeCol] ?? '').trim();
    const nom = config.nomPrenomCol !== undefined ? String(row[config.nomPrenomCol] ?? '').trim() : '';
    const prenom =
      config.prenomCol !== undefined && config.prenomCol !== config.nomPrenomCol
        ? String(row[config.prenomCol] ?? '').trim()
        : '';
    const nomComplet = [nom, prenom].filter(Boolean).join(' ').trim();
    const dateJour = parseFlexibleDate(row[dCol]);
    const codeOrigine = String(row[cCol] ?? '').trim();
    const target = resolveUnambiguousCodeTarget(codeOrigine);
    const posteReel = normalizeRealPlanningShift(codeOrigine);
    const motifAbsence =
      posteReel === 'ABSENT' ? (target?.motifAbsence ?? 'autre') : null;
    const groupeReel =
      config.groupeCol !== undefined && String(row[config.groupeCol] ?? '').trim() !== ''
        ? String(row[config.groupeCol]).trim()
        : null;

    rows.push({
      lineNumber: r + 1,
      matricule,
      nom,
      prenom,
      nomComplet,
      dateJour,
      posteReel,
      motifAbsence,
      codeOrigine,
      groupeReel,
    });
  }

  return {
    headerRowIndex,
    headers,
    config,
    rows,
  };
}

export interface AutoMappedRealPlanningInjection {
  headerRowIndex: number;
  headers: string[];
  detectedColumns: {
    matricule: { index: number; header: string } | null;
    nom: { index: number; header: string } | null;
    prenom: { index: number; header: string } | null;
    date: { index: number; header: string } | null;
    shift: { index: number; header: string } | null;
    groupe: { index: number; header: string } | null;
  };
  config: PlanningReelColumnConfig;
  shiftCodeMappings: Record<string, PlanningReelCodeTarget | null>;
  rows: MappedRealPlanningSourceRow[];
}

/**
 * Helper de mappage automatique complet pour le planning réel (format `'long'`) :
 * 1. Détecte les en-têtes `'MATRICULE'`, `'NOM'`, `'PRENOM'`, `'DATE'` et `'SHIFT'`
 * 2. Normalise automatiquement les valeurs de shift en `'JOUR'`, `'SOIR'`, `'NUIT'` ou `'REPOS'`
 *    (sans inventer de valeur silencieuse pour les codes ambigus comme `'M'`)
 * 3. Prépare la configuration et les lignes normalisées prêtes à être injectées dans Supabase.
 */
export function autoMapRealPlanningForInjection(
  matrix: unknown[][],
  customConfig?: Partial<PlanningReelColumnConfig>
): AutoMappedRealPlanningInjection {
  const mapped = mapSourceMatrixToRealPlanning(matrix, customConfig);
  const pickCol = (idx: number | undefined): { index: number; header: string } | null => {
    if (idx === undefined || idx < 0 || idx >= mapped.headers.length) return null;
    return { index: idx, header: mapped.headers[idx] };
  };

  const shiftCodeMappings: Record<string, PlanningReelCodeTarget | null> = {};
  for (const row of mapped.rows) {
    const rawCode = row.codeOrigine;
    if (!rawCode || rawCode in shiftCodeMappings) continue;
    const normalizedShift = normalizeRealPlanningShift(rawCode);
    if (normalizedShift) {
      const unambiguous = resolveUnambiguousCodeTarget(rawCode);
      shiftCodeMappings[rawCode] = {
        posteReel: normalizedShift,
        motifAbsence: normalizedShift === 'ABSENT' ? (unambiguous?.motifAbsence ?? 'autre') : null,
      };
    } else {
      shiftCodeMappings[rawCode] = null;
    }
  }

  return {
    headerRowIndex: mapped.headerRowIndex,
    headers: mapped.headers,
    detectedColumns: {
      matricule: pickCol(mapped.config.matriculeCol),
      nom: pickCol(mapped.config.nomPrenomCol),
      prenom: pickCol(mapped.config.prenomCol),
      date: pickCol(mapped.config.dateCol),
      shift: pickCol(mapped.config.codeCol),
      groupe: pickCol(mapped.config.groupeCol),
    },
    config: mapped.config,
    shiftCodeMappings,
    rows: mapped.rows,
  };
}

function enforceLongPlanningConfig(
  detected: PlanningReelColumnConfig,
  headers: string[]
): PlanningReelColumnConfig {
  const headerMapped = mapRealPlanningHeadersToConfig(headers, detected.headerRowIndex);
  const hasExplicitHeaderMatch = headers.some((h) => {
    const k = normalizeHeaderKey(h);
    return k === 'DATE' || k === 'SHIFT' || k === 'SHIFTSUIVI' || k === 'POSTE';
  });
  if (hasExplicitHeaderMatch) {
    return headerMapped;
  }
  if (detected.format === 'long') return detected;
  return {
    ...headerMapped,
    matriculeCol: detected.matriculeCol ?? headerMapped.matriculeCol,
    nomPrenomCol: detected.nomPrenomCol ?? headerMapped.nomPrenomCol,
    prenomCol: detected.prenomCol ?? headerMapped.prenomCol,
    groupeCol: detected.groupeCol ?? headerMapped.groupeCol,
  };
}

interface ImportStatsSummary {
  created: number;
  updated: number;
  invalid: number;
  conflictCount: number;
  totalFieldConflicts: number;
  diffAddressCount: number;
  diffGpsCount: number;
  unchangedCount: number;
  autoFilledFromGpsCount: number;
  invalidBirthYearCount: number;
}

interface AnalysisProgressState {
  active: boolean;
  percent: number;
  stage: 'reading' | 'parsing' | 'analyzing' | 'finalizing';
  stageLabel: string;
  sourceLabel: string;
  fileSizeLabel?: string;
  processedRows: number;
  totalRows: number;
  createdCount: number;
  conflictCount: number;
  totalFieldConflicts: number;
  invalidCount: number;
}

const INITIAL_ANALYSIS_PROGRESS: AnalysisProgressState = {
  active: false,
  percent: 0,
  stage: 'reading',
  stageLabel: '',
  sourceLabel: '',
  fileSizeLabel: undefined,
  processedRows: 0,
  totalRows: 0,
  createdCount: 0,
  conflictCount: 0,
  totalFieldConflicts: 0,
  invalidCount: 0,
};

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 o';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace('.', ',')} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2).replace('.', ',')} Mo`;
}

export const ExcelImporter: React.FC<ExcelImporterProps> = ({
  isOpen,
  employees,
  actorName = 'Administrateur',
  defaultMode = 'employees',
  onClose,
  onImportComplete,
  onPlanningImportComplete,
}) => {
  const [importMode, setImportMode] = useState<'employees' | 'planning_reel'>(defaultMode);
  const [autoDetectedPlanningNotice, setAutoDetectedPlanningNotice] = useState(false);

  const [importTab, setImportTab] = useState<'file' | 'text'>('file');
  const [dragActive, setDragActive] = useState(false);
  const [importText, setImportText] = useState('');
  const [fileName, setFileName] = useState('');

  const [parsedItems, setParsedItems] = useState<ParsedEmployeeItem[] | null>(null);
  const [allConflicts, setAllConflicts] = useState<EmployeeFieldConflict[]>([]);
  const [acceptedConflictIds, setAcceptedConflictIds] = useState<Set<string>>(new Set());
  const [stats, setStats] = useState<ImportStatsSummary | null>(null);

  // Real Planning ('long' format: MATRICULE, NOM, PRENOM, DATE, SHIFT) state
  const [planningMatrix, setPlanningMatrix] = useState<unknown[][] | null>(null);
  const [planningRawBuffer, setPlanningRawBuffer] = useState<ArrayBuffer | null>(null);
  const [planningHeaders, setPlanningHeaders] = useState<string[]>([]);
  const [planningColumnConfig, setPlanningColumnConfig] = useState<PlanningReelColumnConfig | null>(null);
  const [planningCodeCounts, setPlanningCodeCounts] = useState<Array<{ code: string; count: number }>>([]);
  const [planningCodeMappings, setPlanningCodeMappings] = useState<
    Record<string, PlanningReelCodeTarget | null>
  >({});
  const [planningResult, setPlanningResult] = useState<InterpretPlanningResult | null>(null);
  const [planningPreviewTab, setPlanningPreviewTab] = useState<'valid' | 'rejects'>('valid');
  const [planningShiftFilter, setPlanningShiftFilter] = useState<'ALL' | PosteReel>('ALL');
  const [planningImportName, setPlanningImportName] = useState('');
  const [planningStorageWarning, setPlanningStorageWarning] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<'preview' | 'comparison'>('preview');
  const [filterStatus, setFilterStatus] = useState<
    'all' | 'nouveau' | 'mise_a_jour' | 'conflits' | 'invalide'
  >('all');
  const [conflictSearch, setConflictSearch] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{ processed: number; total: number } | null>(null);
  const [analysisProgress, setAnalysisProgress] = useState<AnalysisProgressState>(
    INITIAL_ANALYSIS_PROGRESS
  );
  const analysisAbortRef = useRef<AbortController | null>(null);

  const abortOngoingAnalysis = () => {
    if (analysisAbortRef.current) {
      analysisAbortRef.current.abort();
      analysisAbortRef.current = null;
    }
    setAnalysisProgress(INITIAL_ANALYSIS_PROGRESS);
  };

  useEffect(() => {
    return () => {
      if (analysisAbortRef.current) {
        analysisAbortRef.current.abort();
        analysisAbortRef.current = null;
      }
    };
  }, []);

  const resetState = () => {
    abortOngoingAnalysis();
    setParsedItems(null);
    setAllConflicts([]);
    setAcceptedConflictIds(new Set());
    setStats(null);
    setPlanningMatrix(null);
    setPlanningRawBuffer(null);
    setPlanningHeaders([]);
    setPlanningColumnConfig(null);
    setPlanningCodeCounts([]);
    setPlanningCodeMappings({});
    setPlanningResult(null);
    setPlanningPreviewTab('valid');
    setPlanningShiftFilter('ALL');
    setPlanningImportName('');
    setPlanningStorageWarning(null);
    setAutoDetectedPlanningNotice(false);
    setFileName('');
    setImportText('');
    setActiveView('preview');
    setFilterStatus('all');
    setConflictSearch('');
    setError(null);
    setIsConfirmModalOpen(false);
    setSyncProgress(null);
  };

  const handleClose = () => {
    if (isSyncing) return;
    resetState();
    onClose();
  };

  const applyAnalysisResult = (result: EmployeeImportAnalysisResult, sourceLabel: string) => {
    setFileName(sourceLabel);
    setParsedItems(result.items);
    setAllConflicts(result.allConflicts);
    // Zero automatic overwrites by default — user explicitly chooses which conflicts to accept
    setAcceptedConflictIds(new Set());
    setStats({
      created: result.createdCount,
      updated: result.updatedCount,
      invalid: result.invalidCount,
      conflictCount: result.conflictCount,
      totalFieldConflicts: result.totalFieldConflicts,
      diffAddressCount: result.diffAddressCount,
      diffGpsCount: result.diffGpsCount,
      unchangedCount: result.unchangedCount,
      autoFilledFromGpsCount: result.autoFilledFromGpsCount,
      invalidBirthYearCount: result.invalidBirthYearCount,
    });
    // Jump directly to comparison view if conflicts are detected so user sees Old vs New immediately
    setActiveView(result.allConflicts.length > 0 ? 'comparison' : 'preview');
    setFilterStatus('all');
    setConflictSearch('');
    setIsConfirmModalOpen(false);
  };

  const employeeByBadge = useMemo(() => {
    const map = new Map<string, Employee>();
    for (const emp of employees) {
      if (emp.badge) map.set(emp.badge, emp);
    }
    return map;
  }, [employees]);

  // Extract file NOM / PRENOM indexed by both raw & normalized matricule so preview reflects the exact source columns
  const planningRowNames = useMemo(() => {
    const map = new Map<string, { nom: string; prenom: string }>();
    if (!planningMatrix || !planningColumnConfig || !planningResult) return map;
    const { headerRowIndex, nomPrenomCol, prenomCol } = planningColumnConfig;
    if (nomPrenomCol === undefined && prenomCol === undefined) return map;

    const startRow = headerRowIndex + 1;
    for (let r = startRow; r < planningMatrix.length; r++) {
      const row = planningMatrix[r];
      if (!row) continue;
      const rawMat = String(row[planningColumnConfig.matriculeCol] ?? '').trim().toUpperCase();
      const normMat = normalizeMatricule(rawMat);
      const nomVal = nomPrenomCol !== undefined ? String(row[nomPrenomCol] ?? '').trim() : '';
      const prenomVal =
        prenomCol !== undefined && prenomCol !== nomPrenomCol
          ? String(row[prenomCol] ?? '').trim()
          : '';
      if ((rawMat || normMat) && (nomVal || prenomVal)) {
        if (rawMat) map.set(rawMat, { nom: nomVal, prenom: prenomVal });
        if (normMat) map.set(normMat, { nom: nomVal, prenom: prenomVal });
      }
    }
    return map;
  }, [planningMatrix, planningColumnConfig, planningResult]);

  const unmappedPlanningCodes = useMemo(() => {
    return planningCodeCounts.filter((c) => !planningCodeMappings[c.code]);
  }, [planningCodeCounts, planningCodeMappings]);

  const planningShiftBreakdown = useMemo(() => {
    const counts: Record<PosteReel, number> = {
      JOUR: 0,
      SOIR: 0,
      NUIT: 0,
      REPOS: 0,
      ABSENT: 0,
    };
    if (!planningResult) return counts;
    for (const row of planningResult.validRows) {
      counts[row.posteReel] = (counts[row.posteReel] || 0) + 1;
    }
    return counts;
  }, [planningResult]);

  const analyzeLongRealPlanning = async (
    matrix: unknown[][],
    rawBuffer: ArrayBuffer,
    sourceLabel: string,
    controller: AbortController,
    wasAutoDetected: boolean,
    customConfig?: PlanningReelColumnConfig,
    customMappings?: Record<string, PlanningReelCodeTarget | null>
  ) => {
    const detected = detectPlanningFormat(matrix);
    const autoMapped = autoMapRealPlanningForInjection(
      matrix,
      customConfig ? { ...customConfig, format: 'long' } : undefined
    );
    const config = customConfig
      ? { ...customConfig, format: 'long' as const }
      : enforceLongPlanningConfig(detected.config, detected.headers);

    const scan = scanDistinctCodesAndPeriod(matrix, config);
    const initialMappings = buildInitialCodeMappings(scan.distinctCodes);
    for (const item of scan.distinctCodes) {
      if (!initialMappings[item.code]) {
        const autoTarget = autoMapped.shiftCodeMappings[item.code];
        if (autoTarget) {
          initialMappings[item.code] = autoTarget;
        } else {
          const normalizedShift = normalizeRealPlanningShift(item.code);
          if (normalizedShift) {
            const unambiguous = resolveUnambiguousCodeTarget(item.code);
            initialMappings[item.code] = {
              posteReel: normalizedShift,
              motifAbsence:
                normalizedShift === 'ABSENT' ? (unambiguous?.motifAbsence ?? 'autre') : null,
            };
          }
        }
      }
    }
    const mergedMappings: Record<string, PlanningReelCodeTarget | null> = { ...initialMappings };
    if (customMappings) {
      for (const item of scan.distinctCodes) {
        if (customMappings[item.code] !== undefined) {
          mergedMappings[item.code] = customMappings[item.code];
        }
      }
    }

    const totalDataRows = Math.max(0, matrix.length - (config.headerRowIndex + 1));
    setAnalysisProgress((prev) => ({
      ...prev,
      active: true,
      percent: 0,
      stage: 'analyzing',
      stageLabel: `Analyse planning réel (${totalDataRows.toLocaleString('fr-FR')} ligne(s) — format long)...`,
      processedRows: 0,
      totalRows: totalDataRows,
    }));

    const adaptiveChunkSize = totalDataRows > 3000 ? 400 : totalDataRows > 800 ? 200 : 100;
    const result = await interpretPlanningMatrixAsync(matrix, {
      importId: 'preview',
      config,
      codeMappings: mergedMappings,
      employees,
      chunkSize: adaptiveChunkSize,
      signal: controller.signal,
      onProgress: (p) => {
        const pct =
          p.totalRows > 0 ? Math.min(100, Math.round((p.processedRows / p.totalRows) * 100)) : 0;
        setAnalysisProgress((prev) => ({
          ...prev,
          percent: pct,
          stage: 'analyzing',
          stageLabel: 'Validation des matricules, dates et shifts (format long)...',
          processedRows: p.processedRows,
          totalRows: p.totalRows,
          createdCount: p.validCount,
          invalidCount: p.rejectsCount,
        }));
      },
    });

    if (controller.signal.aborted) return;

    setAnalysisProgress((prev) => ({
      ...prev,
      percent: 100,
      processedRows: totalDataRows,
      totalRows: totalDataRows,
      stage: 'finalizing',
      stageLabel: 'Analyse planning réel terminée...',
    }));

    setImportMode('planning_reel');
    setAutoDetectedPlanningNotice(wasAutoDetected);
    setFileName(sourceLabel);
    setPlanningMatrix(matrix);
    setPlanningRawBuffer(rawBuffer);
    setPlanningHeaders(detected.headers);
    setPlanningColumnConfig(config);
    setPlanningCodeCounts(scan.distinctCodes);
    setPlanningCodeMappings(mergedMappings);
    setPlanningResult(result);
    setPlanningPreviewTab(result.validRows.length > 0 ? 'valid' : 'rejects');
    setPlanningShiftFilter('ALL');
    setPlanningStorageWarning(null);
    const cleanBase = sourceLabel.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    setPlanningImportName((prev) => prev || cleanBase || 'Planning réel');
  };

  const handlePlanningConfigOrMappingChange = async (
    nextConfig: PlanningReelColumnConfig,
    nextMappings?: Record<string, PlanningReelCodeTarget | null>
  ) => {
    if (!planningMatrix || !planningRawBuffer) return;
    const controller = new AbortController();
    analysisAbortRef.current = controller;
    setError(null);
    try {
      await analyzeLongRealPlanning(
        planningMatrix,
        planningRawBuffer,
        fileName,
        controller,
        autoDetectedPlanningNotice,
        nextConfig,
        nextMappings ?? planningCodeMappings
      );
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setError(`Erreur lors de la ré-analyse du planning réel : ${err?.message || 'Format invalide'}`);
      }
    } finally {
      if (analysisAbortRef.current === controller) {
        analysisAbortRef.current = null;
        setAnalysisProgress(INITIAL_ANALYSIS_PROGRESS);
      }
    }
  };

  const handleFileSelect = async (file: File) => {
    if (analysisProgress.active || isSyncing) return;

    const controller = new AbortController();
    analysisAbortRef.current = controller;
    const sizeLabel = formatFileSize(file.size);

    setError(null);
    setAnalysisProgress({
      active: true,
      percent: 0,
      stage: 'reading',
      stageLabel: 'Ouverture et lecture du fichier...',
      sourceLabel: file.name,
      fileSizeLabel: sizeLabel,
      processedRows: 0,
      totalRows: 0,
      createdCount: 0,
      conflictCount: 0,
      totalFieldConflicts: 0,
      invalidCount: 0,
    });

    try {
      // Read raw ArrayBuffer first so Excel dates stay exact (serial numbers) for real planning detection & Storage archive
      const rawBuffer = await file.arrayBuffer();
      if (controller.signal.aborted) return;

      setAnalysisProgress((prev) => ({
        ...prev,
        stage: 'parsing',
        stageLabel: 'Décodage des colonnes du fichier...',
      }));

      const rawSheets = parsePlanningWorkbookBuffer(rawBuffer, file.name);
      const rawPlanningMatrix = rawSheets[0]?.matrix || [];

      if (rawPlanningMatrix.length < 2) {
        setError('Le fichier semble vide ou ne contient aucune ligne de données.');
        return;
      }

      const detectedAsRealPlanning = isLongRealPlanningMatrix(rawPlanningMatrix);
      const shouldParseAsRealPlanning =
        importMode === 'planning_reel' || detectedAsRealPlanning;

      if (shouldParseAsRealPlanning) {
        await analyzeLongRealPlanning(
          rawPlanningMatrix,
          rawBuffer,
          file.name,
          controller,
          importMode !== 'planning_reel' && detectedAsRealPlanning
        );
        return;
      }

      const matrix = await parseFileToMatrix(file, {
        signal: controller.signal,
        onProgress: (p) => {
          setAnalysisProgress((prev) => ({
            ...prev,
            active: true,
            percent: 0,
            stage: p.stage,
            stageLabel: p.label,
          }));
        },
      });

      if (controller.signal.aborted) return;

      if (matrix.length < 2) {
        setError('Le fichier semble vide ou ne contient aucune ligne de données.');
        return;
      }

      const totalDataRows = Math.max(0, matrix.length - 1);
      setAnalysisProgress((prev) => ({
        ...prev,
        percent: 0,
        stage: 'analyzing',
        stageLabel: `Analyse de ${totalDataRows.toLocaleString('fr-FR')} ligne(s)...`,
        processedRows: 0,
        totalRows: totalDataRows,
      }));

      // Adaptive chunk size so both medium and very large files animate smoothly
      const adaptiveChunkSize = totalDataRows > 2000 ? 180 : totalDataRows > 500 ? 100 : 50;

      const result = await processEmployeeImportMatrixAsync(matrix, employees, {
        chunkSize: adaptiveChunkSize,
        signal: controller.signal,
        onProgress: (p) => {
          const rowPercent =
            p.totalRows > 0
              ? Math.min(100, Math.round((p.processedRows / p.totalRows) * 100))
              : 0;
          setAnalysisProgress((prev) => ({
            ...prev,
            percent: rowPercent,
            stage: 'analyzing',
            stageLabel: 'Analyse des lignes et comparaison avec la base...',
            processedRows: p.processedRows,
            totalRows: p.totalRows,
            createdCount: p.createdCount,
            conflictCount: p.conflictCount,
            totalFieldConflicts: p.totalFieldConflicts,
            invalidCount: p.invalidCount,
          }));
        },
      });

      if (controller.signal.aborted) return;

      setAnalysisProgress((prev) => ({
        ...prev,
        percent: 100,
        processedRows: totalDataRows,
        totalRows: totalDataRows,
        stage: 'finalizing',
        stageLabel: 'Analyse terminée — préparation des résultats...',
      }));

      applyAnalysisResult(result, file.name);
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        return;
      }
      setError(`Erreur de lecture du fichier : ${err?.message || 'Format non reconnu'}`);
    } finally {
      if (analysisAbortRef.current === controller) {
        analysisAbortRef.current = null;
        setAnalysisProgress(INITIAL_ANALYSIS_PROGRESS);
      }
    }
  };

  const handleTextAnalyze = async () => {
    if (!importText.trim() || analysisProgress.active || isSyncing) return;

    const controller = new AbortController();
    analysisAbortRef.current = controller;

    setError(null);
    setAnalysisProgress({
      active: true,
      percent: 0,
      stage: 'parsing',
      stageLabel: 'Découpage du texte collé...',
      sourceLabel: 'Collage texte',
      processedRows: 0,
      totalRows: 0,
      createdCount: 0,
      conflictCount: 0,
      totalFieldConflicts: 0,
      invalidCount: 0,
    });

    try {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (controller.signal.aborted) return;

      const csvMatrix = parseCsvTextToMatrix(importText);
      if (csvMatrix.length < 2) {
        setError('Veuillez fournir un en-tête et au moins une ligne de données.');
        return;
      }

      const detectedAsRealPlanning = isLongRealPlanningMatrix(csvMatrix);
      const shouldParseAsRealPlanning =
        importMode === 'planning_reel' || detectedAsRealPlanning;

      if (shouldParseAsRealPlanning) {
        const textBuf = new TextEncoder().encode(importText).buffer as ArrayBuffer;
        await analyzeLongRealPlanning(
          csvMatrix,
          textBuf,
          'planning_reel_colle.csv',
          controller,
          importMode !== 'planning_reel' && detectedAsRealPlanning
        );
        return;
      }

      const matrix = parseTextToMatrix(importText);
      if (matrix.length < 2) {
        setError('Veuillez fournir un en-tête et au moins une ligne de données.');
        return;
      }

      const totalDataRows = Math.max(0, matrix.length - 1);
      const adaptiveChunkSize = totalDataRows > 2000 ? 180 : totalDataRows > 500 ? 100 : 50;

      setAnalysisProgress((prev) => ({
        ...prev,
        percent: 0,
        stage: 'analyzing',
        stageLabel: `Analyse de ${totalDataRows.toLocaleString('fr-FR')} ligne(s)...`,
        processedRows: 0,
        totalRows: totalDataRows,
      }));

      const result = await processEmployeeImportMatrixAsync(matrix, employees, {
        chunkSize: adaptiveChunkSize,
        signal: controller.signal,
        onProgress: (p) => {
          const rowPercent =
            p.totalRows > 0
              ? Math.min(100, Math.round((p.processedRows / p.totalRows) * 100))
              : 0;
          setAnalysisProgress((prev) => ({
            ...prev,
            percent: rowPercent,
            stage: 'analyzing',
            stageLabel: 'Analyse des lignes et comparaison avec la base...',
            processedRows: p.processedRows,
            totalRows: p.totalRows,
            createdCount: p.createdCount,
            conflictCount: p.conflictCount,
            totalFieldConflicts: p.totalFieldConflicts,
            invalidCount: p.invalidCount,
          }));
        },
      });

      if (controller.signal.aborted) return;

      setAnalysisProgress((prev) => ({
        ...prev,
        percent: 100,
        processedRows: totalDataRows,
        totalRows: totalDataRows,
        stage: 'finalizing',
        stageLabel: 'Analyse terminée — préparation des résultats...',
      }));

      applyAnalysisResult(result, 'Collage texte');
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        return;
      }
      setError(`Erreur lors de l’analyse du texte : ${err?.message || 'Format non reconnu'}`);
    } finally {
      if (analysisAbortRef.current === controller) {
        analysisAbortRef.current = null;
        setAnalysisProgress(INITIAL_ANALYSIS_PROGRESS);
      }
    }
  };

  /**
   * Export current employees list as an import-ready CSV (including Annee_Naissance)
   * so admins can fill or update birth years in Excel and re-import directly.
   */
  const handleExportCurrentEmployeesCsv = () => {
    const headers = [
      'Matricule',
      'Nom',
      'Annee_Naissance',
      'Telephone',
      'Groupe',
      'Wilaya',
      'Daira',
      'Commune',
      'Adresse',
      'Latitude',
      'Longitude',
      'Mode_Ramassage',
      'Source_Localisation',
    ];
    const rows = employees.map((emp) => {
      const birthYear = getEmployeeBirthYear(emp);
      return [
        sanitizeCsvCell(emp.badge),
        sanitizeCsvCell(emp.nom),
        sanitizeCsvCell(birthYear ?? ''),
        sanitizeCsvCell(emp.telephone ?? ''),
        sanitizeCsvCell(emp.groupeId),
        sanitizeCsvCell(emp.wilaya),
        sanitizeCsvCell(emp.daira),
        sanitizeCsvCell(emp.commune),
        sanitizeCsvCell(emp.adresse),
        sanitizeCsvCell(emp.gps?.lat !== undefined ? emp.gps.lat.toFixed(6) : ''),
        sanitizeCsvCell(emp.gps?.lng !== undefined ? emp.gps.lng.toFixed(6) : ''),
        sanitizeCsvCell(emp.modeRamassage || 'repere'),
        sanitizeCsvCell(resolveLocationDataSource(emp)),
      ].join(';');
    });
    const csvContent = '\uFEFF' + [headers.join(';'), ...rows].join('\n');
    const dateTag = new Date().toISOString().slice(0, 10);
    downloadFile(csvContent, `employes_export_import_${dateTag}.csv`, 'text/csv;charset=utf-8;');
  };

  /**
   * Export the analyzed preview (including Annee_Naissance and validation warnings) to CSV.
   */
  const handleExportPreviewCsv = () => {
    if (!parsedItems || parsedItems.length === 0) return;
    const headers = [
      'Statut',
      'Matricule',
      'Nom',
      'Annee_Naissance',
      'Anomalie_Naissance',
      'Telephone',
      'Groupe',
      'Wilaya',
      'Daira',
      'Commune',
      'Adresse',
      'Latitude',
      'Longitude',
      'Analyse',
    ];
    const rows = parsedItems.map((item) =>
      [
        sanitizeCsvCell(item.status),
        sanitizeCsvCell(item.badge),
        sanitizeCsvCell(item.nom),
        sanitizeCsvCell(item.anneeNaissance ?? ''),
        sanitizeCsvCell(item.birthYearWarning ?? ''),
        sanitizeCsvCell(item.telephone ?? ''),
        sanitizeCsvCell(item.groupeId),
        sanitizeCsvCell(item.wilaya),
        sanitizeCsvCell(item.daira),
        sanitizeCsvCell(item.commune),
        sanitizeCsvCell(item.adresse),
        sanitizeCsvCell(item.gps?.lat !== undefined ? item.gps.lat.toFixed(6) : ''),
        sanitizeCsvCell(item.gps?.lng !== undefined ? item.gps.lng.toFixed(6) : ''),
        sanitizeCsvCell(item.validationMessage ?? ''),
      ].join(';')
    );
    const csvContent = '\uFEFF' + [headers.join(';'), ...rows].join('\n');
    const dateTag = new Date().toISOString().slice(0, 10);
    downloadFile(csvContent, `rapport_analyse_import_${dateTag}.csv`, 'text/csv;charset=utf-8;');
  };

  const toggleConflict = (conflictId: string) => {
    setAcceptedConflictIds((prev) => {
      const next = new Set(prev);
      if (next.has(conflictId)) {
        next.delete(conflictId);
      } else {
        next.add(conflictId);
      }
      return next;
    });
  };

  const acceptAllConflicts = () => {
    setAcceptedConflictIds(new Set(allConflicts.map((c) => c.id)));
  };

  const ignoreAllConflicts = () => {
    setAcceptedConflictIds(new Set());
  };

  const filteredConflicts = useMemo(() => {
    const q = conflictSearch.trim().toLowerCase();
    if (!q) return allConflicts;
    return allConflicts.filter(
      (c) =>
        c.badge.toLowerCase().includes(q) ||
        c.employeeName.toLowerCase().includes(q) ||
        c.fieldLabel.toLowerCase().includes(q) ||
        c.oldValueDisplay.toLowerCase().includes(q) ||
        c.newValueDisplay.toLowerCase().includes(q)
    );
  }, [allConflicts, conflictSearch]);

  const acceptedCount = useMemo(
    () => allConflicts.filter((c) => acceptedConflictIds.has(c.id)).length,
    [allConflicts, acceptedConflictIds]
  );
  const allConflictsSelected = allConflicts.length > 0 && acceptedCount === allConflicts.length;

  // Step 1: Open final conflict validation modal if conflicts exist; otherwise run directly without blocking
  const handlePrimaryImportAction = () => {
    if (!parsedItems || parsedItems.length === 0) return;
    const validItems = parsedItems.filter((item) => item.status !== 'invalide');
    if (validItems.length === 0) {
      setError('Aucune ligne valide avec matricule à importer.');
      return;
    }
    setError(null);

    if (allConflicts.length > 0) {
      setIsConfirmModalOpen(true);
      return;
    }

    void executeImport(new Set());
  };

  // Step 2: Apply approved resolutions & persist to Supabase
  const executeImport = async (approvedIds: Set<string>) => {
    if (!parsedItems || parsedItems.length === 0) return;

    const validItems = parsedItems.filter((item) => item.status !== 'invalide');
    if (validItems.length === 0) {
      setError('Aucune ligne valide avec matricule à importer.');
      return;
    }
    setError(null);
    setIsSyncing(true);

    try {
      const resolution = applyEmployeeImportWithResolutions(
        parsedItems,
        employees,
        approvedIds
      );
      const {
        employeesToUpsert,
        createdCount,
        updatedEmployeesCount,
        appliedFieldChangesCount,
        ignoredConflictsCount,
        autoFilledGpsLocalityCount,
      } = resolution;

      const invalidRowsCount = stats?.invalid || 0;

      if (employeesToUpsert.length === 0) {
        const auditDetails = `Import sans écriture : 0 création, 0 mise à jour (${ignoredConflictsCount} conflit(s) ignoré(s), ${invalidRowsCount} ligne(s) sans matricule ignorée(s)). Données existantes conservées intactes.`;
        const summaryMsg =
          ignoredConflictsCount > 0
            ? `0 nouvel employé ajouté, 0 employé mis à jour (${ignoredConflictsCount} conflit(s) ignoré(s) — données existantes conservées intactes).`
            : 'Aucune modification à enregistrer : toutes les données existantes sont déjà à jour.';

        onImportComplete(employees, summaryMsg, auditDetails);
        resetState();
        onClose();
        return;
      }

      clearGpsClassificationCache();
      setSyncProgress({ processed: 0, total: employeesToUpsert.length });

      const sbResult = await batchUpsertEmployeesInSupabase(employeesToUpsert, {
        onProgress: (processed, total) => {
          setSyncProgress({ processed, total });
        },
      });
      if (!sbResult.success) {
        setError(`Erreur SQL Supabase lors de la mise à jour : ${sbResult.error || 'Connexion perdue'}`);
        setIsConfirmModalOpen(false);
        return;
      }

      const mergedMap = new Map(employees.map((e) => [e.badge.trim().toUpperCase(), e]));
      for (const emp of employeesToUpsert) {
        mergedMap.set(emp.badge.trim().toUpperCase(), emp);
      }
      let finalEmployees = Array.from(mergedMap.values());

      try {
        const refreshedFromDb = await fetchEmployesFromSupabase();
        if (refreshedFromDb && refreshedFromDb.length > 0) {
          finalEmployees = refreshedFromDb;
        }
      } catch (refreshErr) {
        console.warn('Actualisation post-import depuis Supabase non disponible, utilisation du jeu fusionné local:', refreshErr);
      }

      clearGpsClassificationCache();

      const extraDetails: string[] = [];
      if (appliedFieldChangesCount > 0) {
        extraDetails.push(`${appliedFieldChangesCount} champ(s) modifié(s)`);
      }
      if (ignoredConflictsCount > 0) {
        extraDetails.push(`${ignoredConflictsCount} conflit(s) ignoré(s)`);
      }
      if (autoFilledGpsLocalityCount > 0) {
        extraDetails.push(`${autoFilledGpsLocalityCount} commune/daïra/wilaya complétée(s) via GPS`);
      }
      if (invalidRowsCount > 0) {
        extraDetails.push(`${invalidRowsCount} ligne(s) sans matricule ignorée(s)`);
      }
      if ((stats?.invalidBirthYearCount || 0) > 0) {
        extraDetails.push(`${stats?.invalidBirthYearCount} année(s) de naissance invalide(s) ignorée(s)`);
      }

      const summaryBase =
        allConflicts.length > 0
          ? `${createdCount} nouvel(aux) employé(s) ajouté(s), ${updatedEmployeesCount} employé(s) mis à jour après validation`
          : `${createdCount} nouvel(aux) employé(s) ajouté(s), ${updatedEmployeesCount} employé(s) mis à jour`;

      const summaryMessage =
        extraDetails.length > 0 ? `${summaryBase} (${extraDetails.join(' · ')}).` : `${summaryBase}.`;
      const auditDetails = `${summaryBase}${extraDetails.length > 0 ? ` (${extraDetails.join(' · ')})` : ''}. ${sbResult.count} enregistrements Supabase confirmés et liste actualisée.`;

      onImportComplete(finalEmployees, summaryMessage, auditDetails);
      resetState();
      onClose();
    } catch (err: any) {
      setError(`Erreur lors de l'import Supabase : ${err?.message || 'Erreur inconnue'}`);
      setIsConfirmModalOpen(false);
    } finally {
      setIsSyncing(false);
      setSyncProgress(null);
    }
  };

  // Persist analyzed long-format Real Planning into plannings_reels_imports / plannings_reels_lignes / plannings_reels_rejets
  const executePlanningImport = async () => {
    if (!planningResult || !planningRawBuffer) return;
    if (planningResult.validRows.length === 0) {
      setError('Aucune ligne valide de planning réel à enregistrer.');
      return;
    }

    setError(null);
    setPlanningStorageWarning(null);
    setIsSyncing(true);
    setSyncProgress({ processed: 0, total: planningResult.validRows.length });

    let createdImportId: string | null = null;
    try {
      const hash = await computeBufferSha256(planningRawBuffer);
      const periodeDebut = planningResult.periodeDebut || new Date().toISOString().slice(0, 10);
      const periodeFin = planningResult.periodeFin || periodeDebut;
      const safeImportName = planningImportName.trim() || fileName || 'Planning réel';

      const created = await createPlanningReelImportRow({
        nom: safeImportName,
        periodeDebut,
        periodeFin,
        nomFichier: fileName || 'planning_reel.csv',
        formatDetecte: 'long',
        hashFichier: hash,
        importePar: actorName,
      });

      if (!created.success || !created.data) {
        setError(created.error || 'Impossible de créer l’enregistrement d’import planning réel.');
        return;
      }
      createdImportId = created.data.id;

      // Best-effort archive of original file to Supabase Storage bucket 'planning-reel'
      const uploadRes = await uploadOriginalPlanningFile(
        createdImportId,
        fileName || 'planning_reel.csv',
        planningRawBuffer
      );
      if (!uploadRes.success) {
        setPlanningStorageWarning(
          `Fichier d'origine non archivé dans Storage (${uploadRes.error}). Les lignes de planning continuent d'être enregistrées.`
        );
      }

      // Normalisation finale des shifts (JOUR / SOIR / NUIT / REPOS) avant injection SQL
      const normalizedRowsForInjection = planningResult.validRows.map((row) => {
        const normalizedShift =
          normalizeRealPlanningShift(row.posteReel) ??
          normalizeRealPlanningShift(row.codeOrigine) ??
          row.posteReel;
        return {
          ...row,
          posteReel: normalizedShift,
          motifAbsence: normalizedShift === 'ABSENT' ? (row.motifAbsence ?? 'autre') : null,
        };
      });

      const upsertRes = await upsertPlanningReelLignesChunked(
        createdImportId,
        normalizedRowsForInjection,
        {
          chunkSize: PLANNING_REEL_CHUNK_SIZE,
          onProgress: (_doneChunks, _totalChunks, rowsDone) => {
            setSyncProgress({ processed: rowsDone, total: normalizedRowsForInjection.length });
          },
        }
      );

      if (!upsertRes.success) {
        await updatePlanningReelImportRow(createdImportId, { statut: 'echec' });
        setError(`Erreur SQL Supabase lors de l'insertion des lignes de planning réel : ${upsertRes.error || 'Connexion perdue'}`);
        return;
      }

      const rejRes = await replacePlanningReelRejetsChunked(createdImportId, planningResult.rejects);
      if (!rejRes.success) {
        await updatePlanningReelImportRow(createdImportId, { statut: 'echec' });
        setError(`Erreur lors de l'enregistrement des rejets : ${rejRes.error}`);
        return;
      }

      const finRes = await finaliserImportPlanningRpc(createdImportId);
      if (!finRes.success) {
        await updatePlanningReelImportRow(createdImportId, { statut: 'echec' });
        setError(`Erreur RPC finaliser_import_planning : ${finRes.error}`);
        return;
      }

      const allImportsRes = await fetchPlanningReelImports();
      const finalizedImp: PlanningReelImport =
        allImportsRes.data.find((i) => i.id === createdImportId) || {
          id: createdImportId,
          nom: safeImportName,
          periodeDebut,
          periodeFin,
          nomFichier: fileName || 'planning_reel.csv',
          formatDetecte: 'long',
          hashFichier: hash,
          nbLignes: planningResult.stats.validCount,
          nbEmployes: planningResult.stats.uniqueEmployeesCount,
          nbRejets: planningResult.stats.rejectsCount,
          statut: 'termine',
          fichierChemin: uploadRes.path || null,
          importePar: actorName,
          importeLe: new Date().toISOString(),
        };

      const summaryMessage = `Planning réel « ${finalizedImp.nom} » importé (format long · ${finalizedImp.periodeDebut} → ${finalizedImp.periodeFin}) : ${finalizedImp.nbLignes} ligne(s) validée(s) pour ${finalizedImp.nbEmployes} employé(s)${
        finalizedImp.nbRejets > 0 ? ` (${finalizedImp.nbRejets} rejet(s))` : ''
      }.`;
      const auditDetails = `Import planning réel format long (${finalizedImp.nomFichier}) : ${finalizedImp.nbLignes} lignes (${planningShiftBreakdown.JOUR} JOUR, ${planningShiftBreakdown.SOIR} SOIR, ${planningShiftBreakdown.NUIT} NUIT, ${planningShiftBreakdown.REPOS} REPOS), ${finalizedImp.nbEmployes} employés, ${finalizedImp.nbRejets} rejets. Confirmé Supabase.`;

      onPlanningImportComplete?.(finalizedImp, summaryMessage, auditDetails);
      onImportComplete(employees, summaryMessage, auditDetails);
      resetState();
      onClose();
    } catch (err: any) {
      if (createdImportId) {
        await updatePlanningReelImportRow(createdImportId, { statut: 'echec' });
      }
      setError(`Erreur lors de l'import planning réel Supabase : ${err?.message || 'Erreur inconnue'}`);
    } finally {
      setIsSyncing(false);
      setSyncProgress(null);
    }
  };

  if (!isOpen) return null;

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto animate-in fade-in duration-150">
        <div className="bg-white rounded-2xl max-w-5xl w-full p-6 space-y-5 shadow-2xl border border-slate-200 my-8">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div className="flex items-center gap-3">
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                importMode === 'planning_reel' ? 'bg-rose-50 text-rose-700' : 'bg-blue-50 text-blue-700'
              }`}>
                {importMode === 'planning_reel' ? (
                  <Calendar className="w-5 h-5" />
                ) : (
                  <UploadCloud className="w-5 h-5" />
                )}
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {importMode === 'planning_reel'
                    ? 'Importation Planning Réel (Format long : MATRICULE, NOM, PRENOM, DATE, SHIFT)'
                    : 'Importation Excel / CSV & Comparaison des Conflits'}
                </h3>
                <p className="text-xs text-slate-500">
                  {importMode === 'planning_reel' ? (
                    <>
                      Parse les colonnes <strong>MATRICULE</strong>, <strong>NOM</strong>, <strong>PRENOM</strong>, <strong>DATE</strong> et <strong>SHIFT</strong> (<strong>JOUR</strong>, <strong>SOIR</strong>, <strong>NUIT</strong>, <strong>REPOS</strong>) au format <strong>long</strong> pour les tables de planning réel.
                    </>
                  ) : (
                    <>
                      Seul le <strong>Matricule</strong> est obligatoire. Les fichiers contenant <strong>DATE</strong> et <strong>SHIFT</strong> sont détectés automatiquement comme <strong>Planning Réel (format long)</strong>.
                    </>
                  )}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {!parsedItems && !planningResult && !analysisProgress.active && (
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setImportMode('employees')}
                    className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                      importMode === 'employees'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Base Employés
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportMode('planning_reel')}
                    data-testid="excel-importer-mode-planning"
                    className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                      importMode === 'planning_reel'
                        ? 'bg-rose-600 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Planning Réel (Long)
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={handleClose}
                disabled={isSyncing}
                className="text-slate-400 hover:text-slate-700 p-1 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Template Download Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs">
            <div className="flex items-center gap-2 text-slate-600">
              <Info className={`w-4 h-4 shrink-0 ${importMode === 'planning_reel' ? 'text-rose-600' : 'text-blue-600'}`} />
              <span>
                {importMode === 'planning_reel'
                  ? 'Modèle format long (MATRICULE, NOM, PRENOM, DATE, SHIFT : JOUR / SOIR / NUIT / REPOS) :'
                  : 'Téléchargez un modèle préformaté avec colonnes et coordonnées exemples :'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {importMode === 'planning_reel' ? (
                <>
                  <button
                    type="button"
                    onClick={() => downloadRealPlanningTemplate('xlsx')}
                    className="px-2.5 py-1.5 bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300 rounded-lg font-semibold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Modèle Planning (.xlsx)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadRealPlanningTemplate('csv')}
                    className="px-2.5 py-1.5 bg-white hover:bg-rose-50 text-rose-800 border border-rose-300 rounded-lg font-semibold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                  >
                    <FileDown className="w-3.5 h-3.5 text-rose-600" />
                    <span>Modèle Planning (.csv)</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => downloadEmployeeTemplate('xlsx')}
                    className="px-2.5 py-1.5 bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300 rounded-lg font-semibold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Modèle Excel (.xlsx)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadEmployeeTemplate('csv')}
                    className="px-2.5 py-1.5 bg-white hover:bg-blue-50 text-blue-800 border border-blue-300 rounded-lg font-semibold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                  >
                    <FileDown className="w-3.5 h-3.5 text-blue-600" />
                    <span>Modèle CSV (.csv)</span>
                  </button>
                  {employees.length > 0 && (
                    <button
                      type="button"
                      onClick={handleExportCurrentEmployeesCsv}
                      className="px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-lg font-semibold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                      title="Exporter la base actuelle des employés au format CSV (avec Année de naissance) prête pour mise à jour et ré-importation"
                    >
                      <FileDown className="w-3.5 h-3.5 text-slate-600" />
                      <span>Exporter base CSV ({employees.length})</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Error Banner */}
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs font-medium flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => setError(null)}
                className="text-rose-500 hover:text-rose-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Step 1: Upload / Paste Zone OR Live Analysis Progress */}
          {!parsedItems && !planningResult ? (
            analysisProgress.active ? (
              <div className="p-6 rounded-xl border border-blue-200 bg-blue-50/40 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                      <Loader2 className="w-5 h-5 animate-spin" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="text-sm font-bold text-slate-900 truncate max-w-[360px]" title={analysisProgress.sourceLabel}>
                          Analyse en cours : {analysisProgress.sourceLabel}
                        </h4>
                        {analysisProgress.fileSizeLabel && (
                          <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-mono text-slate-600">
                            {analysisProgress.fileSizeLabel}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">{analysisProgress.stageLabel}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-lg font-extrabold font-mono tabular-nums text-blue-700">
                      {analysisProgress.totalRows > 0 ? `${analysisProgress.percent}%` : '…'}
                    </span>
                    <button
                      type="button"
                      onClick={abortOngoingAnalysis}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      Annuler l’analyse
                    </button>
                  </div>
                </div>

                {/* Progress Bar (percentage strictly computed from processedRows / totalRows) */}
                <div
                  role="progressbar"
                  aria-valuenow={analysisProgress.percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Progression de l'analyse du fichier importé"
                  className="w-full h-3 rounded-full bg-slate-200/90 overflow-hidden shadow-inner"
                >
                  <div
                    className={`h-full rounded-full bg-gradient-to-r from-blue-600 via-blue-500 to-sky-500 transition-all duration-150 ease-out ${
                      analysisProgress.totalRows === 0 ? 'animate-pulse' : ''
                    }`}
                    style={{
                      width:
                        analysisProgress.totalRows > 0
                          ? `${Math.max(0, Math.min(100, analysisProgress.percent))}%`
                          : '15%',
                    }}
                  />
                </div>

                {/* Step indicators + Live Row & Conflict Counters */}
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-md font-semibold ${
                        analysisProgress.stage === 'reading'
                          ? 'bg-blue-600 text-white'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      1. Lecture
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md font-semibold ${
                        analysisProgress.stage === 'parsing'
                          ? 'bg-blue-600 text-white'
                          : analysisProgress.stage === 'reading'
                          ? 'bg-slate-200 text-slate-500'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      2. Décodage
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md font-semibold ${
                        analysisProgress.stage === 'analyzing'
                          ? 'bg-blue-600 text-white'
                          : analysisProgress.stage === 'finalizing'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-200 text-slate-500'
                      }`}
                    >
                      3. Analyse & Conflits
                    </span>
                  </div>

                  {analysisProgress.totalRows > 0 && (
                    <div className="flex flex-wrap items-center gap-2 font-medium text-slate-700">
                      <span className="font-mono tabular-nums font-bold text-slate-900">
                        {analysisProgress.processedRows.toLocaleString('fr-FR')} /{' '}
                        {analysisProgress.totalRows.toLocaleString('fr-FR')} lignes
                      </span>
                      {analysisProgress.createdCount > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-semibold">
                          {analysisProgress.createdCount} nouveau(x)
                        </span>
                      )}
                      {analysisProgress.totalFieldConflicts > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-semibold">
                          {analysisProgress.totalFieldConflicts} conflit(s)
                        </span>
                      )}
                      {analysisProgress.invalidCount > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[11px] font-semibold">
                          {analysisProgress.invalidCount} sans matricule
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex border-b border-slate-200">
                  <button
                    type="button"
                    onClick={() => setImportTab('file')}
                    className={`px-4 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                      importTab === 'file'
                        ? 'border-blue-600 text-blue-700'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Fichier Excel / CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportTab('text')}
                    className={`px-4 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                      importTab === 'text'
                        ? 'border-blue-600 text-blue-700'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Copier-Coller Brut
                  </button>
                </div>

                {importTab === 'file' ? (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragActive(true);
                    }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragActive(false);
                      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                        void handleFileSelect(e.dataTransfer.files[0]);
                      }
                    }}
                    className={`p-8 border-2 border-dashed rounded-xl flex flex-col items-center justify-center text-center transition-all ${
                      dragActive
                        ? 'border-blue-600 bg-blue-50/50'
                        : 'border-slate-300 bg-slate-50/50 hover:bg-slate-50 hover:border-slate-400'
                    }`}
                  >
                    <div className="w-14 h-14 rounded-2xl bg-blue-100/70 text-blue-600 flex items-center justify-center mb-3">
                      <UploadCloud className="w-7 h-7" />
                    </div>
                    <p className="text-sm font-bold text-slate-800">
                      Glissez-déposez votre fichier Excel ou CSV ici
                    </p>
                    <p className="text-xs text-slate-500 mt-1 mb-4">
                      Formats supportés : Microsoft Excel (.xlsx, .xls), CSV (.csv), TSV (.tsv), Texte (.txt)
                    </p>
                    <label className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg shadow-sm cursor-pointer transition-colors">
                      <span>Parcourir mes fichiers</span>
                      <input
                        type="file"
                        accept=".xlsx,.xls,.csv,.tsv,.txt"
                        className="hidden"
                        onChange={(e) => {
                          const selectedFile = e.target.files?.[0];
                          e.currentTarget.value = '';
                          if (selectedFile) {
                            void handleFileSelect(selectedFile);
                          }
                        }}
                      />
                    </label>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs text-slate-600">
                      Collez vos lignes depuis Excel ou un fichier texte (séparateur virgule, point-virgule ou tabulation) :
                    </p>
                    <textarea
                      rows={8}
                      value={importText}
                      onChange={(e) => setImportText(e.target.value)}
                      placeholder={
                        importMode === 'planning_reel'
                          ? 'MATRICULE;NOM;PRENOM;DATE;SHIFT\nEMP-0001;BENALI;Ahmed;2026-10-01;JOUR\nEMP-0001;BENALI;Ahmed;2026-10-02;SOIR\nEMP-0001;BENALI;Ahmed;2026-10-03;NUIT\nEMP-0001;BENALI;Ahmed;2026-10-04;REPOS'
                          : 'Matricule,Nom,Prenom,Annee_Naissance,Telephone,Groupe,Wilaya,Commune,Latitude,Longitude\nEMP-5001,Benali,Sofiane,1988,0550123456,G2,Oran,Bethioua,35.80425,-0.25942\nEMP-5002,Mansouri,Amine,1991,0661987654,G1,Oran,Arzew,35.8569,-0.3167'
                      }
                      className="w-full p-3 text-xs bg-slate-50 border border-slate-300 rounded-xl font-mono focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => void handleTextAnalyze()}
                        disabled={!importText.trim()}
                        className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg shadow-sm transition-colors cursor-pointer"
                      >
                        {importMode === 'planning_reel' ? 'Analyser le planning réel' : 'Analyser et Comparer'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )
          ) : planningResult && planningColumnConfig ? (
            /* Step 2 (Planning Réel — format long) */
            <div className="space-y-4" data-testid="excel-importer-planning-preview">
              {autoDetectedPlanningNotice && (
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-xs flex items-center gap-2">
                  <Layers className="w-4 h-4 text-blue-600 shrink-0" />
                  <span>
                    Fichier détecté automatiquement en <strong>Planning Réel (format long)</strong> grâce aux colonnes <strong>DATE</strong> et <strong>SHIFT</strong>.
                  </span>
                </div>
              )}

              {/* Import Name & Summary Strip */}
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Nom de l’import planning réel
                    </label>
                    <input
                      type="text"
                      value={planningImportName}
                      onChange={(e) => setPlanningImportName(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-900"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="px-2.5 py-1 rounded-lg bg-slate-900 text-white font-semibold">
                      Format : LONG
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-mono text-slate-800">
                      Période :{' '}
                      {planningResult.periodeDebut && planningResult.periodeFin
                        ? `${planningResult.periodeDebut} → ${planningResult.periodeFin}`
                        : '—'}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 font-bold">
                      {planningResult.stats.validCount.toLocaleString('fr-FR')} ligne(s) valide(s)
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-blue-100 text-blue-800 font-bold">
                      {planningResult.stats.uniqueEmployeesCount} employé(s)
                    </span>
                    {planningResult.stats.rejectsCount > 0 && (
                      <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 font-bold">
                        {planningResult.stats.rejectsCount} rejet(s)
                      </span>
                    )}
                  </div>
                </div>

                {/* Shift distribution summary */}
                <div className="flex flex-wrap items-center gap-2 text-[11px] pt-1 border-t border-slate-200">
                  <span className="font-semibold text-slate-600">Répartition par shift :</span>
                  <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-900 font-semibold">
                    JOUR : {planningShiftBreakdown.JOUR}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold">
                    SOIR : {planningShiftBreakdown.SOIR}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-900 font-semibold">
                    NUIT : {planningShiftBreakdown.NUIT}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-800 font-semibold">
                    REPOS : {planningShiftBreakdown.REPOS}
                  </span>
                  {planningShiftBreakdown.ABSENT > 0 && (
                    <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-900 font-semibold">
                      ABSENT : {planningShiftBreakdown.ABSENT}
                    </span>
                  )}
                </div>
              </div>

              {/* Column mapping confirmation bar */}
              <div className="p-3 bg-white border border-slate-200 rounded-xl space-y-2">
                <div className="text-[11px] font-bold text-slate-700">
                  Correspondance des colonnes (format long)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 text-xs">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">MATRICULE</label>
                    <select
                      value={planningColumnConfig.matriculeCol}
                      onChange={(e) =>
                        void handlePlanningConfigOrMappingChange({
                          ...planningColumnConfig,
                          matriculeCol: Number(e.target.value),
                        })
                      }
                      className="w-full px-2 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
                    >
                      {planningHeaders.map((h, i) => (
                        <option key={i} value={i}>
                          {i + 1}. {h}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">NOM</label>
                    <select
                      value={planningColumnConfig.nomPrenomCol ?? -1}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        void handlePlanningConfigOrMappingChange({
                          ...planningColumnConfig,
                          nomPrenomCol: v < 0 ? undefined : v,
                        });
                      }}
                      className="w-full px-2 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
                    >
                      <option value={-1}>— Aucune —</option>
                      {planningHeaders.map((h, i) => (
                        <option key={i} value={i}>
                          {i + 1}. {h}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">PRENOM</label>
                    <select
                      value={planningColumnConfig.prenomCol ?? -1}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        void handlePlanningConfigOrMappingChange({
                          ...planningColumnConfig,
                          prenomCol: v < 0 ? undefined : v,
                        });
                      }}
                      className="w-full px-2 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
                    >
                      <option value={-1}>— Aucune —</option>
                      {planningHeaders.map((h, i) => (
                        <option key={i} value={i}>
                          {i + 1}. {h}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">DATE</label>
                    <select
                      value={planningColumnConfig.dateCol ?? 0}
                      onChange={(e) =>
                        void handlePlanningConfigOrMappingChange({
                          ...planningColumnConfig,
                          dateCol: Number(e.target.value),
                        })
                      }
                      className="w-full px-2 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
                    >
                      {planningHeaders.map((h, i) => (
                        <option key={i} value={i}>
                          {i + 1}. {h}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">SHIFT</label>
                    <select
                      value={planningColumnConfig.codeCol ?? 0}
                      onChange={(e) =>
                        void handlePlanningConfigOrMappingChange({
                          ...planningColumnConfig,
                          codeCol: Number(e.target.value),
                        })
                      }
                      className="w-full px-2 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
                    >
                      {planningHeaders.map((h, i) => (
                        <option key={i} value={i}>
                          {i + 1}. {h}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Inline ambiguous/unknown code mapping if any */}
              {unmappedPlanningCodes.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2 text-xs">
                  <div className="flex items-center gap-2 text-amber-900 font-bold">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      {unmappedPlanningCodes.length} code(s) SHIFT non reconnu(s) ou ambigu(s) à associer (ex. « M ») :
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {unmappedPlanningCodes.map((item) => (
                      <div
                        key={item.code}
                        className="flex items-center justify-between gap-2 p-2 bg-white rounded-lg border border-amber-200"
                      >
                        <span className="font-mono font-bold text-slate-900">
                          {item.code} <span className="text-slate-500 font-normal">({item.count}×)</span>
                        </span>
                        <select
                          value={planningTargetToSelectValue(planningCodeMappings[item.code])}
                          onChange={(e) => {
                            const nextMappings = {
                              ...planningCodeMappings,
                              [item.code]: selectValueToPlanningTarget(e.target.value),
                            };
                            void handlePlanningConfigOrMappingChange(planningColumnConfig, nextMappings);
                          }}
                          className="px-2 py-1 border border-amber-300 rounded-md bg-white text-xs font-medium"
                        >
                          <option value="">— Choisir shift —</option>
                          {PLANNING_TARGET_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {planningStorageWarning && (
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                  {planningStorageWarning}
                </div>
              )}

              {/* Preview Tabs: Valid rows vs Rejects */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setPlanningPreviewTab('valid')}
                    className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
                      planningPreviewTab === 'valid'
                        ? 'border-rose-600 text-rose-700 bg-rose-50/40'
                        : 'border-transparent text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Lignes valides ({planningResult.validRows.length.toLocaleString('fr-FR')})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlanningPreviewTab('rejects')}
                    className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
                      planningPreviewTab === 'rejects'
                        ? 'border-amber-600 text-amber-800 bg-amber-50/40'
                        : 'border-transparent text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Rejets ({planningResult.rejects.length.toLocaleString('fr-FR')})
                  </button>
                </div>

                {planningPreviewTab === 'valid' ? (
                  <div className="flex flex-wrap items-center gap-1 pb-1 text-[11px]">
                    {(['ALL', 'JOUR', 'SOIR', 'NUIT', 'REPOS'] as const).map((sh) => (
                      <button
                        key={sh}
                        type="button"
                        onClick={() => setPlanningShiftFilter(sh)}
                        className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                          planningShiftFilter === sh
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {sh === 'ALL' ? 'Tous' : sh}
                      </button>
                    ))}
                  </div>
                ) : (
                  planningResult.rejects.length > 0 && (
                    <button
                      type="button"
                      onClick={() => exportPlanningRejectsToCsv(planningResult.rejects)}
                      className="mb-1 px-2.5 py-1 bg-white hover:bg-amber-50 text-amber-900 border border-amber-300 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileDown className="w-3.5 h-3.5" />
                      <span>Exporter rejets CSV</span>
                    </button>
                  )
                )}
              </div>

              {planningPreviewTab === 'valid' ? (
                <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 sticky top-0 text-slate-700 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="p-2.5">Matricule</th>
                        <th className="p-2.5">Nom</th>
                        <th className="p-2.5">Prénom</th>
                        <th className="p-2.5">Date</th>
                        <th className="p-2.5">Shift (poste_reel)</th>
                        <th className="p-2.5">Code origine</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {planningResult.validRows
                        .filter((r) => planningShiftFilter === 'ALL' || r.posteReel === planningShiftFilter)
                        .slice(0, 100)
                        .map((row, idx) => {
                          const emp = employeeByBadge.get(row.matricule);
                          const fileNameParts =
                            planningRowNames.get(row.matricule.toUpperCase()) ||
                            planningRowNames.get(normalizeMatricule(row.matricule));
                          const nomDisplay = fileNameParts?.nom || emp?.nom || '—';
                          const prenomDisplay = fileNameParts?.prenom || '—';
                          const shiftBadgeCls =
                            row.posteReel === 'JOUR'
                              ? 'bg-sky-100 text-sky-900'
                              : row.posteReel === 'SOIR'
                              ? 'bg-amber-100 text-amber-900'
                              : row.posteReel === 'NUIT'
                              ? 'bg-indigo-100 text-indigo-900'
                              : row.posteReel === 'REPOS'
                              ? 'bg-slate-200 text-slate-800'
                              : 'bg-rose-100 text-rose-900';
                          return (
                            <tr key={`${row.matricule}-${row.dateJour}-${idx}`} className="hover:bg-slate-50">
                              <td className="p-2.5 font-mono font-bold text-slate-900">{row.matricule}</td>
                              <td className="p-2.5 font-medium text-slate-900">{nomDisplay}</td>
                              <td className="p-2.5 text-slate-700">{prenomDisplay}</td>
                              <td className="p-2.5 font-mono text-slate-700">{row.dateJour}</td>
                              <td className="p-2.5">
                                <span className={`px-2 py-0.5 rounded font-bold text-[11px] ${shiftBadgeCls}`}>
                                  {row.posteReel}
                                </span>
                              </td>
                              <td className="p-2.5 font-mono text-slate-500">{row.codeOrigine || '—'}</td>
                            </tr>
                          );
                        })}
                      {planningResult.validRows.length === 0 && (
                        <tr>
                          <td colSpan={6} className="p-6 text-center text-slate-500">
                            Aucune ligne valide. Vérifiez les colonnes ou consultez l’onglet Rejets.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-amber-50 sticky top-0 text-amber-900 font-semibold border-b border-amber-200">
                      <tr>
                        <th className="p-2.5">Ligne</th>
                        <th className="p-2.5">Matricule brut</th>
                        <th className="p-2.5">Motif</th>
                        <th className="p-2.5">Valeur brute</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {planningResult.rejects.slice(0, 100).map((rej, idx) => (
                        <tr key={`${rej.numeroLigne}-${idx}`} className="hover:bg-amber-50/40">
                          <td className="p-2.5 font-mono text-slate-700">#{rej.numeroLigne}</td>
                          <td className="p-2.5 font-mono font-semibold text-slate-900">{rej.matriculeBrut || '—'}</td>
                          <td className="p-2.5">
                            <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-semibold text-[11px]">
                              {rej.motif}
                            </span>
                          </td>
                          <td className="p-2.5 text-slate-600">{rej.valeurBrute}</td>
                        </tr>
                      ))}
                      {planningResult.rejects.length === 0 && (
                        <tr>
                          <td colSpan={4} className="p-6 text-center text-emerald-700 font-medium">
                            Aucun rejet détecté sur ce fichier.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : parsedItems ? (
            /* Step 2 (Base Employés): Analysis, Comparison Table (Old vs New) & Preview */
            <div className="space-y-4">
              {/* Summary Stats Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-slate-50 border border-slate-200 rounded-xl">
                <div className="flex items-center gap-3">
                  <span className="text-xs font-bold text-slate-700">
                    Source : <span className="font-mono text-blue-700">{fileName}</span>
                  </span>
                  <span className="text-slate-300">|</span>
                  <span className="text-xs text-slate-600">
                    Total : <strong>{parsedItems.length}</strong> ligne(s)
                  </span>
                </div>

                {stats && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-emerald-500" />
                      <span>{stats.created} nouveau(x)</span>
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-amber-500" />
                      <span>{stats.conflictCount} en conflit ({stats.totalFieldConflicts} champ(s))</span>
                    </span>
                    {stats.unchangedCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 font-semibold">
                        {stats.unchangedCount} conservé(s)
                      </span>
                    )}
                    {stats.invalid > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-semibold flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-rose-500" />
                        <span>{stats.invalid} sans matricule</span>
                      </span>
                    )}
                    {stats.invalidBirthYearCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-900 border border-rose-200 font-semibold flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-rose-600" />
                        <span>{stats.invalidBirthYearCount} année(s) naissance invalide(s)</span>
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Birth Year Validation Control Warning Banner */}
              {stats && stats.invalidBirthYearCount > 0 && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-950 text-xs flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <strong className="font-bold block">
                      Contrôle Année de naissance : {stats.invalidBirthYearCount} valeur(s) non conforme(s) détectée(s)
                    </strong>
                    <span className="text-[11px] text-rose-900">
                      Seules les années valides comprises entre <strong>{BIRTH_YEAR_MIN}</strong> et <strong>{getBirthYearMax()}</strong> (format AAAA ou date complète) sont acceptées. Les valeurs invalides sont automatiquement rejetées sans écraser les données existantes.
                    </span>
                  </div>
                </div>
              )}

              {/* Auto-filled GPS Locality Info Banner */}
              {stats && stats.autoFilledFromGpsCount > 0 && (
                <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-sky-950 text-xs flex items-start gap-2.5">
                  <Compass className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                  <div>
                    <strong className="font-bold block">
                      {stats.autoFilledFromGpsCount} employé(s) : Commune, Daïra ou Wilaya complétée(s) automatiquement via GPS
                    </strong>
                    <span className="text-[11px] text-sky-900">
                      Les champs géographiques non renseignés ont été déduits à partir des coordonnées GPS.
                    </span>
                  </div>
                </div>
              )}

              {/* Primary View Switcher: Comparison Table (Old vs New) vs Full Preview */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200">
                <div className="flex items-center gap-1">
                  {allConflicts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveView('comparison')}
                      className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer ${
                        activeView === 'comparison'
                          ? 'border-amber-600 text-amber-800 bg-amber-50/50'
                          : 'border-transparent text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <GitCompare className="w-3.5 h-3.5" />
                      <span>
                        Comparaison Ancienne vs Nouvelle ({acceptedCount}/{allConflicts.length} sélectionnée(s))
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveView('preview')}
                    className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors cursor-pointer ${
                      activeView === 'preview'
                        ? 'border-blue-600 text-blue-700 bg-blue-50/40'
                        : 'border-transparent text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Aperçu complet du fichier ({parsedItems.length})
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleExportPreviewCsv}
                  className="mb-1 px-2.5 py-1 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
                  title="Télécharger le rapport d'analyse au format CSV (avec Année de naissance et contrôles)"
                >
                  <FileDown className="w-3.5 h-3.5 text-slate-600" />
                  <span>Exporter aperçu CSV</span>
                </button>
              </div>

              {/* VIEW A: Side-by-Side Comparison Table (Old vs New) with Individual Selection */}
              {activeView === 'comparison' && allConflicts.length > 0 ? (
                <div className="space-y-3">
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <strong className="font-bold block">
                        Sélectionnez les modifications à appliquer ({allConflicts.length} conflit(s) sur {stats?.conflictCount || 0} employé(s))
                      </strong>
                      <span className="text-[11px] text-amber-900">
                        Les champs non cochés restent inchangés. Les {stats?.created || 0} nouveau(x) matricule(s) et les champs vides sont traités automatiquement.
                      </span>
                    </div>
                  </div>

                  {/* Comparison Search & Bulk Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="relative flex-1 min-w-[200px] max-w-sm">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={conflictSearch}
                        onChange={(e) => setConflictSearch(e.target.value)}
                        placeholder="Filtrer par matricule, nom ou champ..."
                        className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={acceptAllConflicts}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <CheckSquare className="w-3.5 h-3.5" />
                        <span>Tout accepter ({allConflicts.length})</span>
                      </button>
                      <button
                        type="button"
                        onClick={ignoreAllConflicts}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Square className="w-3.5 h-3.5" />
                        <span>Tout ignorer</span>
                      </button>
                    </div>
                  </div>

                  {/* Comparison Table */}
                  <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-900 text-white sticky top-0 z-10 text-[11px]">
                        <tr>
                          <th className="p-2.5 w-10 text-center">
                            <input
                              type="checkbox"
                              checked={allConflictsSelected}
                              onChange={() =>
                                allConflictsSelected ? ignoreAllConflicts() : acceptAllConflicts()
                              }
                              aria-label="Tout sélectionner"
                              className="rounded border-slate-400 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                            />
                          </th>
                          <th className="p-2.5">Matricule</th>
                          <th className="p-2.5">Nom du champ</th>
                          <th className="p-2.5">Ancienne valeur (Actuelle)</th>
                          <th className="p-2.5">Nouvelle valeur (Fichier)</th>
                          <th className="p-2.5 text-right">Décision</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredConflicts.map((conflict) => {
                          const isAccepted = acceptedConflictIds.has(conflict.id);
                          return (
                            <tr
                              key={conflict.id}
                              className={`transition-colors ${
                                isAccepted
                                  ? 'bg-emerald-50/45 hover:bg-emerald-50/70'
                                  : 'bg-white hover:bg-slate-50'
                              }`}
                            >
                              <td className="p-2.5 text-center">
                                <input
                                  type="checkbox"
                                  checked={isAccepted}
                                  onChange={() => toggleConflict(conflict.id)}
                                  aria-label={`Modifier ${conflict.fieldLabel} pour ${conflict.badge}`}
                                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                                />
                              </td>
                              <td className="p-2.5 whitespace-nowrap">
                                <div className="font-mono font-bold text-slate-900">{conflict.badge}</div>
                                <div
                                  className="text-[10px] text-slate-500 truncate max-w-[150px]"
                                  title={conflict.employeeName}
                                >
                                  {conflict.employeeName}
                                </div>
                              </td>
                              <td className="p-2.5 whitespace-nowrap">
                                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200 font-semibold text-[11px]">
                                  {conflict.fieldLabel}
                                </span>
                              </td>
                              <td className="p-2.5 max-w-[220px]">
                                <span
                                  className={`block truncate text-[11px] ${
                                    isAccepted
                                      ? 'text-slate-400 line-through'
                                      : 'text-slate-800 font-medium'
                                  } ${conflict.field === 'gps' ? 'font-mono' : ''}`}
                                  title={conflict.oldValueDisplay}
                                >
                                  {conflict.oldValueDisplay}
                                </span>
                              </td>
                              <td className="p-2.5 max-w-[240px]">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <ArrowRight
                                    className={`w-3 h-3 shrink-0 ${
                                      isAccepted ? 'text-emerald-600' : 'text-slate-300'
                                    }`}
                                  />
                                  <span
                                    className={`truncate text-[11px] ${
                                      isAccepted ? 'text-emerald-900 font-bold' : 'text-slate-500'
                                    } ${conflict.field === 'gps' ? 'font-mono' : ''}`}
                                    title={conflict.newValueDisplay}
                                  >
                                    {conflict.newValueDisplay}
                                  </span>
                                  {conflict.gpsDeltaM !== undefined && (
                                    <span className="px-1.5 py-0.5 rounded bg-orange-100 text-orange-900 text-[10px] font-mono font-semibold shrink-0">
                                      Δ{' '}
                                      {conflict.gpsDeltaM >= 1000
                                        ? `${(conflict.gpsDeltaM / 1000).toFixed(2)} km`
                                        : `${conflict.gpsDeltaM} m`}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="p-2.5 text-right whitespace-nowrap">
                                <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden text-[11px] font-semibold">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (!isAccepted) toggleConflict(conflict.id);
                                    }}
                                    className={`px-2 py-1 transition-colors cursor-pointer ${
                                      isAccepted
                                        ? 'bg-emerald-600 text-white'
                                        : 'bg-white text-slate-600 hover:bg-emerald-50 hover:text-emerald-700'
                                    }`}
                                  >
                                    Accepter
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isAccepted) toggleConflict(conflict.id);
                                    }}
                                    className={`px-2 py-1 border-l border-slate-200 transition-colors cursor-pointer ${
                                      !isAccepted
                                        ? 'bg-slate-700 text-white'
                                        : 'bg-white text-slate-600 hover:bg-slate-100'
                                    }`}
                                  >
                                    Ignorer
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        {filteredConflicts.length === 0 && (
                          <tr>
                            <td colSpan={6} className="p-6 text-center text-slate-500 text-xs">
                              Aucun conflit ne correspond à votre filtre.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                /* VIEW B: Full File Preview with Row Status Filters */
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-1 text-xs">
                    <button
                      type="button"
                      onClick={() => setFilterStatus('all')}
                      className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                        filterStatus === 'all'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      Tous ({parsedItems.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setFilterStatus('nouveau')}
                      className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                        filterStatus === 'nouveau'
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      Nouveaux ({stats?.created || 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setFilterStatus('mise_a_jour')}
                      className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                        filterStatus === 'mise_a_jour'
                          ? 'bg-amber-600 text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      Existants ({stats?.updated || 0})
                    </button>
                    {stats && stats.conflictCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setFilterStatus('conflits')}
                        className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                          filterStatus === 'conflits'
                            ? 'bg-orange-600 text-white'
                            : 'bg-orange-50 text-orange-800 hover:bg-orange-100 border border-orange-200'
                        }`}
                      >
                        Conflits ({stats.conflictCount})
                      </button>
                    )}
                    {stats && stats.invalid > 0 && (
                      <button
                        type="button"
                        onClick={() => setFilterStatus('invalide')}
                        className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                          filterStatus === 'invalide'
                            ? 'bg-rose-600 text-white'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        Ignorées ({stats.invalid})
                      </button>
                    )}
                  </div>

                  <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-100 sticky top-0 text-slate-700 font-semibold border-b border-slate-200">
                        <tr>
                          <th className="p-2.5">Statut</th>
                          <th className="p-2.5">Matricule</th>
                          <th className="p-2.5">Nom & Prénom</th>
                          <th className="p-2.5">Année Nais.</th>
                          <th className="p-2.5">Groupe</th>
                          <th className="p-2.5">Adresse & Commune</th>
                          <th className="p-2.5">GPS WGS84</th>
                          <th className="p-2.5">Analyse / Conflits</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {parsedItems
                          .filter((item) => {
                            if (filterStatus === 'all') return true;
                            if (filterStatus === 'conflits') return Boolean(item.hasConflict);
                            return item.status === filterStatus;
                          })
                          .map((item, idx) => (
                            <tr
                              key={idx}
                              className={`hover:bg-slate-50 transition-colors ${
                                item.status === 'invalide'
                                  ? 'bg-rose-50/40'
                                  : item.hasConflict
                                  ? 'bg-amber-50/50'
                                  : item.status === 'mise_a_jour'
                                  ? 'bg-slate-50/40'
                                  : ''
                              }`}
                            >
                              <td className="p-2.5 whitespace-nowrap">
                                {item.status === 'nouveau' && (
                                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800">
                                    Nouveau
                                  </span>
                                )}
                                {item.status === 'mise_a_jour' && item.hasConflict && (
                                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-orange-100 text-orange-900 border border-orange-300">
                                    Conflit ({item.conflicts?.length || 1})
                                  </span>
                                )}
                                {item.status === 'mise_a_jour' && !item.hasConflict && (
                                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700">
                                    Conservé
                                  </span>
                                )}
                                {item.status === 'invalide' && (
                                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800">
                                    Ignoré
                                  </span>
                                )}
                              </td>
                              <td className="p-2.5 font-mono font-bold text-slate-800">{item.badge}</td>
                              <td className="p-2.5 font-medium text-slate-900">{item.nom}</td>
                              <td className="p-2.5 whitespace-nowrap font-mono text-[11px]">
                                {item.birthYearWarning ? (
                                  <span
                                    title={item.birthYearWarning}
                                    className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-200 font-semibold text-[10px] cursor-help"
                                  >
                                    ⚠️ Invalide
                                  </span>
                                ) : item.anneeNaissance ? (
                                  <span className="text-slate-700 font-semibold">{item.anneeNaissance}</span>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                              <td className="p-2.5">
                                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold font-mono text-[11px]">
                                  {item.groupeId}
                                </span>
                              </td>
                              <td className="p-2.5 text-slate-600 max-w-[240px]">
                                <div className="truncate" title={item.adresse}>
                                  {item.adresse}
                                </div>
                                <div className="text-[10px] text-slate-500 flex items-center gap-1 flex-wrap">
                                  <span>
                                    {item.commune} · {item.daira} · {item.wilaya}
                                  </span>
                                  {item.autoFilledLocalityFromGps && (
                                    <span
                                      className="px-1.5 py-0.2 rounded bg-sky-100 text-sky-800 font-semibold text-[9px]"
                                      title={`Déduit automatiquement du GPS : ${(item.autoFilledFields || []).join(', ')}`}
                                    >
                                      Auto GPS
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="p-2.5 font-mono text-[11px]">
                                {item.gps ? (
                                  <span className="text-emerald-700 font-medium">
                                    {item.gps.lat.toFixed(5)}, {item.gps.lng.toFixed(5)}
                                  </span>
                                ) : (
                                  <span className="text-amber-600 italic">Sans GPS</span>
                                )}
                              </td>
                              <td className="p-2.5 text-slate-600 text-[11px]">
                                {item.validationMessage || 'Prêt pour import'}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          ) : null}

          {/* Supabase Batch Sync Progress Bar */}
          {isSyncing && syncProgress && syncProgress.total > 0 && (
            <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-blue-900 flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                  <span>Enregistrement dans Supabase...</span>
                </span>
                <span className="font-mono font-bold tabular-nums text-blue-800">
                  {syncProgress.processed.toLocaleString('fr-FR')} / {syncProgress.total.toLocaleString('fr-FR')} (
                  {Math.min(100, Math.round((syncProgress.processed / syncProgress.total) * 100))}%)
                </span>
              </div>
              <div
                role="progressbar"
                aria-valuenow={Math.min(100, Math.round((syncProgress.processed / syncProgress.total) * 100))}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Progression de l'enregistrement dans Supabase"
                className="w-full h-2 rounded-full bg-blue-100 overflow-hidden"
              >
                <div
                  className="h-full rounded-full bg-blue-600 transition-all duration-150 ease-out"
                  style={{
                    width: `${Math.max(
                      3,
                      Math.min(100, Math.round((syncProgress.processed / syncProgress.total) * 100))
                    )}%`,
                  }}
                />
              </div>
            </div>
          )}

          {/* Footer Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
            {parsedItems || planningResult ? (
              <button
                type="button"
                onClick={resetState}
                disabled={isSyncing}
                className="px-3 py-1.5 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
              >
                Charger un autre fichier
              </button>
            ) : (
              <div />
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleClose}
                disabled={isSyncing}
                className="px-4 py-2 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
              >
                Annuler
              </button>

              {planningResult ? (
                <button
                  type="button"
                  onClick={() => void executePlanningImport()}
                  disabled={
                    isSyncing ||
                    planningResult.validRows.length === 0 ||
                    unmappedPlanningCodes.length > 0
                  }
                  data-testid="excel-importer-confirm-planning"
                  className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg shadow-sm transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSyncing ? (
                    <>
                      <RotateCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Enregistrement planning réel...</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>
                        Enregistrer le planning réel dans Supabase ({planningResult.validRows.length.toLocaleString('fr-FR')} ligne(s))
                      </span>
                    </>
                  )}
                </button>
              ) : parsedItems && allConflicts.length > 0 && activeView === 'comparison' ? (
                <>
                  <button
                    type="button"
                    onClick={() => void executeImport(acceptedConflictIds)}
                    disabled={isSyncing || (stats !== null && stats.created + stats.updated === 0)}
                    className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-lg shadow-sm flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {isSyncing ? (
                      <>
                        <RotateCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Enregistrement...</span>
                      </>
                    ) : (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>
                          Valider la sélection ({acceptedCount} modif.
                          {stats && stats.created > 0 ? ` + ${stats.created} nouv.` : ''})
                        </span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsConfirmModalOpen(true)}
                    disabled={isSyncing}
                    className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-lg shadow-sm flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Récapitulatif / Tout écraser</span>
                  </button>
                </>
              ) : (
                parsedItems && (
                  <button
                    type="button"
                    onClick={handlePrimaryImportAction}
                    disabled={Boolean(
                      isSyncing || (stats && stats.created + stats.updated === 0)
                    )}
                    className={`px-5 py-2 text-white text-xs font-bold rounded-lg shadow-sm transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50 ${
                      stats && stats.conflictCount > 0
                        ? 'bg-amber-600 hover:bg-amber-700'
                        : 'bg-blue-600 hover:bg-blue-700'
                    }`}
                  >
                    {isSyncing ? (
                      <>
                        <RotateCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Synchronisation dans Supabase...</span>
                      </>
                    ) : stats && stats.conflictCount > 0 ? (
                      <>
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>
                          Valider les conflits ({stats.totalFieldConflicts} champ(s) · {stats.conflictCount} employé(s))
                        </span>
                      </>
                    ) : (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>
                          Valider l’import & Enregistrer dans Supabase ({(stats?.created || 0) + (stats?.updated || 0)})
                        </span>
                      </>
                    )}
                  </button>
                )
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Final Confirmation Modal for Granular Conflict Validation */}
      <ImportConflictModal
        isOpen={Boolean(isConfirmModalOpen && parsedItems && stats && allConflicts.length > 0)}
        conflicts={allConflicts}
        createdCount={stats?.created || 0}
        unchangedCount={stats?.unchangedCount || 0}
        invalidCount={stats?.invalid || 0}
        acceptedConflictIds={acceptedConflictIds}
        isSubmitting={isSyncing}
        onToggleConflict={toggleConflict}
        onAcceptAll={acceptAllConflicts}
        onIgnoreAll={ignoreAllConflicts}
        onConfirmSelection={() => void executeImport(acceptedConflictIds)}
        onAcceptAllAndConfirm={() =>
          void executeImport(new Set(allConflicts.map((c) => c.id)))
        }
        onCancel={() => setIsConfirmModalOpen(false)}
      />
    </>
  );
};
