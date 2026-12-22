import * as XLSX from 'xlsx';
import {
  Employee,
  MotifAbsenceReel,
  PlanningReelAnalysisSnapshotPayload,
  PlanningReelChartsSnapshot,
  PlanningReelCodeTarget,
  PlanningReelColumnConfig,
  PlanningReelDailyStat,
  PlanningReelDeviationReport,
  PlanningReelFormat,
  PlanningReelGroupDetailDailyRow,
  PlanningReelGroupDetailSummary,
  PlanningReelImport,
  PlanningReelLigne,
  PlanningReelRejet,
  PosteReel,
  ShiftDeviationDaySummary,
  ShiftDeviationEmployeeSummary,
  ShiftDeviationGroupSummary,
  ShiftType,
} from '../types';
import { getGroupShift } from './planning';
import { downloadFile, sanitizeCsvCell } from './export';

// ============================================================================
// 1. HASH SHA-256 DU FICHIER D'ORIGINE
// ============================================================================

function fallbackSha256Hex(bytes: Uint8Array): string {
  // Deterministic FNV/Murmur-style 256-bit fallback ONLY when SubtleCrypto is unavailable
  const parts: number[] = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f, 0x165667b1, 0xd3a2646c, 0xfd7046c5];
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    const p = i & 7;
    parts[p] = Math.imul(parts[p] ^ b, 0x01000193) >>> 0;
    parts[(p + 1) & 7] = (parts[(p + 1) & 7] + ((parts[p] << 5) | (parts[p] >>> 27))) >>> 0;
  }
  return parts.map((v) => v.toString(16).padStart(8, '0')).join('');
}

export async function computeBufferSha256(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return fallbackSha256Hex(new Uint8Array(buffer));
}

// ============================================================================
// 2. NORMALISATION DES MATRICULES & INDEXATION EMPLOYÉS
// ============================================================================

export function normalizeMatricule(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  let cleaned = String(raw)
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  if (!cleaned) return '';
  // Strip Excel float decimal ".0" on numeric badges (e.g. "123.0" -> "123")
  if (/^\d+\.0+$/.test(cleaned)) {
    cleaned = cleaned.replace(/\.0+$/, '');
  }
  cleaned = cleaned
    .replace(/^#/, '')
    .replace(/^(?:EMP|MAT)[-_]?/i, '');
  if (!cleaned) return '';
  // If purely numeric, strip leading zeros (e.g. "0123" -> "123", "0000" -> "0")
  if (/^\d+$/.test(cleaned)) {
    return cleaned.replace(/^0+(?=\d)/, '');
  }
  return cleaned;
}

function normalizeEmployeeNameKey(raw: unknown): string {
  const tokens = String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .sort();
  return tokens.join(' ');
}

export interface EmployeeMatriculeIndex {
  byExactUpper: Map<string, Employee>;
  byNormalized: Map<string, Employee>;
  byNormalizedName: Map<string, Employee | 'AMBIGUOUS'>;
}

export function buildEmployeeMatriculeIndex(employees: Employee[]): EmployeeMatriculeIndex {
  const byExactUpper = new Map<string, Employee>();
  const byNormalized = new Map<string, Employee>();
  const byNormalizedName = new Map<string, Employee | 'AMBIGUOUS'>();

  for (const emp of employees) {
    if (emp.badge) {
      const upper = emp.badge.trim().toUpperCase().replace(/\s+/g, '');
      if (upper && !byExactUpper.has(upper)) {
        byExactUpper.set(upper, emp);
      }
      const norm = normalizeMatricule(emp.badge);
      if (norm && !byNormalized.has(norm)) {
        byNormalized.set(norm, emp);
      }
    }
    if (emp.nom) {
      const nameKey = normalizeEmployeeNameKey(emp.nom);
      if (nameKey) {
        if (!byNormalizedName.has(nameKey)) {
          byNormalizedName.set(nameKey, emp);
        } else {
          byNormalizedName.set(nameKey, 'AMBIGUOUS');
        }
      }
    }
  }
  return { byExactUpper, byNormalized, byNormalizedName };
}

export function resolveEmployeeByRawMatricule(
  rawMatricule: unknown,
  index: EmployeeMatriculeIndex,
  rawNomPrenom?: unknown
): Employee | undefined {
  const rawMatStr = rawMatricule === null || rawMatricule === undefined ? '' : String(rawMatricule).trim();
  if (rawMatStr) {
    const upper = rawMatStr.toUpperCase().replace(/\s+/g, '');
    const direct = index.byExactUpper.get(upper);
    if (direct) return direct;
    const norm = normalizeMatricule(upper);
    if (norm) {
      const byNorm = index.byNormalized.get(norm);
      if (byNorm) return byNorm;
    }
    // Non-empty matricule did not match any known employee -> do not silently override
    return undefined;
  }

  // Only when matricule cell is completely blank, allow exact unambiguous full-name resolution
  if (rawNomPrenom !== null && rawNomPrenom !== undefined && String(rawNomPrenom).trim() !== '') {
    const nameKey = normalizeEmployeeNameKey(rawNomPrenom);
    if (nameKey) {
      const match = index.byNormalizedName.get(nameKey);
      if (match && match !== 'AMBIGUOUS') return match;
    }
  }
  return undefined;
}

// ============================================================================
// 3. ANALYSE FLEXIBLE DES DATES (jj/mm/aaaa, aaaa-mm-jj, DATES EXCEL NUMÉRIQUES)
// ============================================================================

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function buildValidIsoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/**
 * Convert Excel serial date number (1900 date system) to YYYY-MM-DD.
 * Excel serial 1 = 1900-01-01; Excel mistakenly considers 1900 a leap year (serial 60 = 1900-02-29),
 * so serials >= 61 correspond to UTC epoch 1899-12-30 + serial days.
 */
export function excelSerialToIsoDate(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 20000 || serial > 90000) return null;
  const wholeDays = Math.floor(serial);
  // Standard Excel epoch: Dec 30, 1899 UTC
  const utcMs = Date.UTC(1899, 11, 30) + wholeDays * 86400000;
  const dt = new Date(utcMs);
  return buildValidIsoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function parseFlexibleDate(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null;

  if (raw instanceof Date) {
    if (isNaN(raw.getTime())) return null;
    return buildValidIsoDate(raw.getUTCFullYear(), raw.getUTCMonth() + 1, raw.getUTCDate());
  }

  if (typeof raw === 'number') {
    return excelSerialToIsoDate(raw);
  }

  const str = String(raw).trim();
  if (!str) return null;

  // Numeric string representing Excel serial date (5 digits e.g. 46023)
  if (/^\d{5}(\.\d+)?$/.test(str)) {
    const num = Number(str);
    const fromExcel = excelSerialToIsoDate(num);
    if (fromExcel) return fromExcel;
  }

  // ISO format: YYYY-MM-DD or YYYY/MM/DD (with optional time suffix)
  const isoMatch = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    return buildValidIsoDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  // French / European format: DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const frMatch = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[T\s].*)?$/);
  if (frMatch) {
    return buildValidIsoDate(Number(frMatch[3]), Number(frMatch[2]), Number(frMatch[1]));
  }

  // Short 2-digit year DD/MM/YY
  const frShort = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})$/);
  if (frShort) {
    const y2 = Number(frShort[3]);
    const fullYear = y2 >= 70 ? 1900 + y2 : 2000 + y2;
    return buildValidIsoDate(fullYear, Number(frShort[2]), Number(frShort[1]));
  }

  // Textual French / English dates (e.g. "15 oct 2025", "15 octobre 2025", "03-mars-2026", "15-Oct-2025")
  const normalizedText = str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\./g, ' ');
  const textMatch = normalizedText.match(/^(\d{1,2})[\s\-/]+([a-z]+)[\s\-/]+(\d{2,4})(?:[\s,].*)?$/);
  if (textMatch) {
    const MONTH_MAP: Record<string, number> = {
      jan: 1, janv: 1, janvier: 1, january: 1,
      fev: 2, fevr: 2, fevrier: 2, feb: 2, february: 2,
      mar: 3, mars: 3, march: 3,
      avr: 4, avril: 4, apr: 4, april: 4,
      mai: 5, may: 5,
      juin: 6, jun: 6, june: 6,
      juil: 7, juill: 7, juillet: 7, jul: 7, july: 7,
      aou: 8, aout: 8, aug: 8, august: 8,
      sep: 9, sept: 9, septembre: 9, september: 9,
      oct: 10, octobre: 10, october: 10,
      nov: 11, novembre: 11, november: 11,
      dec: 12, decembre: 12, december: 12,
    };
    const monthNum = MONTH_MAP[textMatch[2]];
    if (monthNum) {
      let yr = Number(textMatch[3]);
      if (yr < 100) yr = yr >= 70 ? 1900 + yr : 2000 + yr;
      return buildValidIsoDate(yr, monthNum, Number(textMatch[1]));
    }
  }

  return null;
}

// ============================================================================
// 4. LECTURE FICHIERS .xlsx, .xls, .csv, .tsv (SheetJS + CSV MULTI-DÉLIMITEURS)
// ============================================================================

export interface ParsedWorkbookSheet {
  name: string;
  matrix: unknown[][];
}

function detectCsvDelimiter(sampleLines: string[]): string {
  const candidates = [';', ',', '\t', '|'];
  let best = ';';
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = sampleLines
      .filter((l) => l.trim().length > 0)
      .slice(0, 10)
      .map((line) => {
        let inQuotes = false;
        let c = 0;
        for (let i = 0; i < line.length; i++) {
          const ch = line[i];
          if (ch === '"') inQuotes = !inQuotes;
          else if (ch === delim && !inQuotes) c++;
        }
        return c;
      });
    if (counts.length === 0) continue;
    const min = Math.min(...counts);
    const avg = counts.reduce((a, b) => a + b, 0) / counts.length;
    const score = avg > 0 ? avg + (min > 0 ? 5 : 0) : 0;
    if (score > bestScore) {
      bestScore = score;
      best = delim;
    }
  }
  return best;
}

export function parseCsvTextToMatrix(text: string): unknown[][] {
  const cleanText = text.replace(/^\uFEFF/, '');
  const rawLines = cleanText.split(/\r?\n/);
  const nonEmpty = rawLines.filter((l) => l.trim().length > 0);
  if (nonEmpty.length === 0) return [];

  const delimiter = detectCsvDelimiter(nonEmpty);
  const rows: unknown[][] = [];

  for (const line of nonEmpty) {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    rows.push(cells);
  }
  return rows;
}

export function parsePlanningWorkbookBuffer(
  buffer: ArrayBuffer,
  fileName: string
): ParsedWorkbookSheet[] {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
    const decoder = new TextDecoder('utf-8');
    const text = decoder.decode(new Uint8Array(buffer));
    return [{ name: fileName, matrix: parseCsvTextToMatrix(text) }];
  }

  const wb = XLSX.read(buffer, { type: 'array', raw: true, cellDates: false });
  return wb.SheetNames.map((name) => {
    const ws = wb.Sheets[name];
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      defval: '',
      raw: true,
    });
    return { name, matrix };
  });
}

// ============================================================================
// 5. DÉTECTION AUTOMATIQUE DU FORMAT (LONG vs LARGE) & DES COLONNES
// ============================================================================

function cleanHeaderToken(val: unknown): string {
  return String(val ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const MATRICULE_HEADER_HINTS = [
  'matricule',
  'matricuel',
  'matricul',
  'badge',
  'kelio',
  'emp',
  'idemploye',
  'codeemploye',
  'numbadge',
  'numerobadge',
  'nmatricule',
  'mat',
];

const FIRST_NAME_HEADER_HINTS = ['prenom', 'firstname', 'givenname'];

const NAME_HEADER_HINTS = [
  'nomprenom',
  'nometprenom',
  'prenomnom',
  'nomcomplet',
  'nomdefamille',
  'lastname',
  'surname',
  'nom',
  'employe',
  'salarie',
  'collaborateur',
  'agent',
  'fullname',
  'name',
  'identite',
];

function extractFullNameFromRow(
  row: unknown[] | undefined,
  config: Pick<PlanningReelColumnConfig, 'nomPrenomCol' | 'prenomCol'>
): string {
  if (!row) return '';
  const nomPart =
    config.nomPrenomCol !== undefined ? String(row[config.nomPrenomCol] ?? '').trim() : '';
  const prenomPart =
    config.prenomCol !== undefined && config.prenomCol !== config.nomPrenomCol
      ? String(row[config.prenomCol] ?? '').trim()
      : '';
  return [nomPart, prenomPart].filter(Boolean).join(' ').trim();
}

const DATE_HEADER_HINTS = ['date', 'datejour', 'jour', 'day', 'datedutravail', 'dt'];
const CODE_HEADER_HINTS = [
  'shiftsuivi',
  'shifthsuivi',
  'shifth',
  'shift',
  'postesuivi',
  'postereel',
  'poste',
  'suivi',
  'quart',
  'roulement',
  'code',
  'horaire',
  'presence',
  'statut',
  'pointage',
  'vacation',
  'tranche',
];
const GROUPE_HEADER_HINTS = ['groupe', 'equipe', 'service', 'groupereel', 'grp', 'team'];

function extractDayNumberFromHeader(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 31) {
    return raw;
  }
  const str = String(raw ?? '').trim();
  if (/^\d{1,2}$/.test(str)) {
    const n = Number(str);
    return n >= 1 && n <= 31 ? n : null;
  }
  const jMatch = str.match(/^(?:J|DAY|JOUR)\s*0?(\d{1,2})$/i);
  if (jMatch) {
    const n = Number(jMatch[1]);
    return n >= 1 && n <= 31 ? n : null;
  }
  return null;
}

export interface FormatDetectionResult {
  config: PlanningReelColumnConfig;
  headers: string[];
  needsMonthYear: boolean;
  distinctCodes: Array<{ code: string; count: number }>;
  detectedPeriod: { debut: string | null; fin: string | null };
  sampleRowCount: number;
}

export function detectPlanningFormat(
  matrix: unknown[][],
  defaultMonth?: number,
  defaultYear?: number
): FormatDetectionResult {
  if (!matrix || matrix.length === 0) {
    return {
      config: { format: 'long', matriculeCol: 0, dateCol: 1, codeCol: 2, headerRowIndex: 0 },
      headers: [],
      needsMonthYear: false,
      distinctCodes: [],
      detectedPeriod: { debut: null, fin: null },
      sampleRowCount: 0,
    };
  }

  // Locate header row (first non-empty row within top 10 rows with at least 2 non-empty cells)
  let headerRowIndex = 0;
  for (let r = 0; r < Math.min(10, matrix.length); r++) {
    const row = matrix[r] || [];
    const nonEmptyCount = row.filter((c) => String(c ?? '').trim() !== '').length;
    if (nonEmptyCount >= 2) {
      headerRowIndex = r;
      break;
    }
  }

  const rawHeaderRow = matrix[headerRowIndex] || [];
  const maxCols = Math.max(
    rawHeaderRow.length,
    ...matrix.slice(headerRowIndex + 1, headerRowIndex + 20).map((r) => (r ? r.length : 0))
  );
  const headers: string[] = [];
  for (let c = 0; c < maxCols; c++) {
    headers.push(String(rawHeaderRow[c] ?? `Col ${c + 1}`).trim());
  }

  // Guess matricule, nom/nomPrenom, prenom, date, code/shift, groupe columns from headers
  let matriculeCol = -1;
  let nomPrenomCol = -1;
  let prenomCol = -1;
  let dateCol = -1;
  let codeCol = -1;
  let groupeCol = -1;

  for (let c = 0; c < headers.length; c++) {
    const token = cleanHeaderToken(headers[c]);
    if (!token) continue;
    if (matriculeCol === -1 && MATRICULE_HEADER_HINTS.some((h) => token === h || token.includes(h))) {
      matriculeCol = c;
      continue;
    }
    if (
      prenomCol === -1 &&
      !token.includes('nomprenom') &&
      !token.includes('nometprenom') &&
      !token.includes('prenomnom') &&
      FIRST_NAME_HEADER_HINTS.some((h) => token === h || token.startsWith(h))
    ) {
      prenomCol = c;
      continue;
    }
    if (
      nomPrenomCol === -1 &&
      !DATE_HEADER_HINTS.some((h) => token === h) &&
      !CODE_HEADER_HINTS.some((h) => token === h || token.includes(h)) &&
      NAME_HEADER_HINTS.some((h) => token === h || token.includes(h))
    ) {
      nomPrenomCol = c;
      continue;
    }
    if (dateCol === -1 && DATE_HEADER_HINTS.some((h) => token === h || token.startsWith(h))) {
      dateCol = c;
      continue;
    }
    if (codeCol === -1 && CODE_HEADER_HINTS.some((h) => token === h || token.includes(h))) {
      codeCol = c;
      continue;
    }
    if (groupeCol === -1 && GROUPE_HEADER_HINTS.some((h) => token === h || token.includes(h))) {
      groupeCol = c;
      continue;
    }
  }

  const sampleEnd = Math.min(matrix.length, headerRowIndex + 41);

  // Also check cell values if matriculeCol wasn't found by header (e.g. EMP-0123)
  if (matriculeCol === -1) {
    for (let c = 0; c < Math.min(5, headers.length); c++) {
      if (c === nomPrenomCol || c === prenomCol || c === dateCol || c === codeCol) continue;
      let empHits = 0;
      for (let r = headerRowIndex + 1; r < sampleEnd; r++) {
        const val = String(matrix[r]?.[c] ?? '').trim();
        if (/^(?:EMP[-_]?|MAT[-_]?)?\d{2,7}(?:\.0+)?$/i.test(val)) empHits++;
      }
      if (empHits >= 2) {
        matriculeCol = c;
        break;
      }
    }
  }
  if (matriculeCol === -1) matriculeCol = 0;

  // Detect wide day columns (headers that parse as dates OR day numbers 1..31)
  const dayCols: NonNullable<PlanningReelColumnConfig['dayCols']> = [];
  let dateHeaderCount = 0;
  let dayNumHeaderCount = 0;

  for (let c = 0; c < headers.length; c++) {
    if (c === matriculeCol || c === nomPrenomCol || c === prenomCol || c === groupeCol) continue;
    const rawH = rawHeaderRow[c];
    const parsedDate = parseFlexibleDate(rawH);
    if (parsedDate) {
      dateHeaderCount++;
      dayCols.push({ colIndex: c, header: headers[c], resolvedDate: parsedDate });
      continue;
    }
    const dayNum = extractDayNumberFromHeader(rawH);
    if (dayNum !== null) {
      dayNumHeaderCount++;
      dayCols.push({ colIndex: c, header: headers[c], dayNumber: dayNum });
    }
  }

  const isWide = dayCols.length >= 3 && (dateHeaderCount >= 3 || dayNumHeaderCount >= 3);
  const format: PlanningReelFormat = isWide ? 'large' : 'long';
  const needsMonthYear = isWide && dayNumHeaderCount > 0 && dateHeaderCount === 0;

  if (!isWide) {
    // Value-based detection for dateCol if not found by header
    if (dateCol === -1) {
      let bestDateCol = -1;
      let bestDateHits = 0;
      for (let c = 0; c < headers.length; c++) {
        if (c === matriculeCol || c === nomPrenomCol || c === prenomCol) continue;
        let hits = 0;
        for (let r = headerRowIndex + 1; r < sampleEnd; r++) {
          if (parseFlexibleDate(matrix[r]?.[c])) hits++;
        }
        if (hits > bestDateHits) {
          bestDateHits = hits;
          bestDateCol = c;
        }
      }
      if (bestDateHits >= 1) {
        dateCol = bestDateCol;
      }
    }

    // Value-based detection for codeCol (shift suivi: jour/matin/soir/nuit/repos/J/S/N/R/CP...)
    if (codeCol === -1) {
      let bestShiftCol = -1;
      let bestShiftHits = 0;
      for (let c = 0; c < headers.length; c++) {
        if (
          c === matriculeCol ||
          c === nomPrenomCol ||
          c === prenomCol ||
          c === dateCol ||
          c === groupeCol
        ) {
          continue;
        }
        let knownShiftHits = 0;
        for (let r = headerRowIndex + 1; r < sampleEnd; r++) {
          const val = matrix[r]?.[c];
          if (resolveUnambiguousCodeTarget(val) !== null) {
            knownShiftHits++;
          }
        }
        if (knownShiftHits > bestShiftHits) {
          bestShiftHits = knownShiftHits;
          bestShiftCol = c;
        }
      }
      if (bestShiftHits >= 1) {
        codeCol = bestShiftCol;
      }
    }

    // Fallback avoiding nomPrenomCol and prenomCol
    if (dateCol === -1) {
      for (let c = 0; c < headers.length; c++) {
        if (
          c !== matriculeCol &&
          c !== nomPrenomCol &&
          c !== prenomCol &&
          c !== codeCol &&
          c !== groupeCol
        ) {
          dateCol = c;
          break;
        }
      }
      if (dateCol === -1) dateCol = matriculeCol === 0 ? 1 : 0;
    }
    if (codeCol === -1) {
      for (let c = 0; c < headers.length; c++) {
        if (
          c !== matriculeCol &&
          c !== nomPrenomCol &&
          c !== prenomCol &&
          c !== dateCol &&
          c !== groupeCol
        ) {
          codeCol = c;
          break;
        }
      }
      if (codeCol === -1) codeCol = Math.min(2, Math.max(0, headers.length - 1));
    }
  }

  const config: PlanningReelColumnConfig = {
    format,
    matriculeCol,
    nomPrenomCol: nomPrenomCol >= 0 ? nomPrenomCol : undefined,
    prenomCol: prenomCol >= 0 ? prenomCol : undefined,
    dateCol: format === 'long' ? dateCol : undefined,
    codeCol: format === 'long' ? codeCol : undefined,
    groupeCol: groupeCol >= 0 ? groupeCol : undefined,
    dayCols: format === 'large' ? dayCols : undefined,
    month: needsMonthYear ? defaultMonth : undefined,
    year: needsMonthYear ? defaultYear : undefined,
    headerRowIndex,
  };

  const { distinctCodes, detectedPeriod } = scanDistinctCodesAndPeriod(matrix, config);

  return {
    config,
    headers,
    needsMonthYear,
    distinctCodes,
    detectedPeriod,
    sampleRowCount: Math.max(0, matrix.length - (headerRowIndex + 1)),
  };
}

export function scanDistinctCodesAndPeriod(
  matrix: unknown[][],
  config: PlanningReelColumnConfig
): {
  distinctCodes: Array<{ code: string; count: number }>;
  detectedPeriod: { debut: string | null; fin: string | null };
} {
  const codeCounts = new Map<string, number>();
  let minDate: string | null = null;
  let maxDate: string | null = null;

  const trackDate = (d: string | null) => {
    if (!d) return;
    if (!minDate || d < minDate) minDate = d;
    if (!maxDate || d > maxDate) maxDate = d;
  };

  const startRow = config.headerRowIndex + 1;

  if (config.format === 'long') {
    const dCol = config.dateCol ?? 1;
    const cCol = config.codeCol ?? 2;
    for (let r = startRow; r < matrix.length; r++) {
      const row = matrix[r];
      if (!row || row.length === 0) continue;
      const d = parseFlexibleDate(row[dCol]);
      trackDate(d);
      const rawCode = String(row[cCol] ?? '').trim();
      if (rawCode !== '') {
        const key = normalizeDisplayCodeKey(rawCode);
        codeCounts.set(key, (codeCounts.get(key) || 0) + 1);
      }
    }
  } else {
    const dayCols = config.dayCols || [];
    for (const dc of dayCols) {
      const d =
        dc.resolvedDate ||
        (dc.dayNumber && config.year && config.month
          ? buildValidIsoDate(config.year, config.month, dc.dayNumber)
          : null);
      trackDate(d);
    }
    for (let r = startRow; r < matrix.length; r++) {
      const row = matrix[r];
      if (!row || row.length === 0) continue;
      const mat = String(row[config.matriculeCol] ?? '').trim();
      const nomVal = extractFullNameFromRow(row, config);
      if (!mat && !nomVal) continue;
      for (const dc of dayCols) {
        const rawCode = String(row[dc.colIndex] ?? '').trim();
        if (rawCode !== '') {
          const key = normalizeDisplayCodeKey(rawCode);
          codeCounts.set(key, (codeCounts.get(key) || 0) + 1);
        }
      }
    }
  }

  const distinctCodes = Array.from(codeCounts.entries())
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));

  return { distinctCodes, detectedPeriod: { debut: minDate, fin: maxDate } };
}

// ============================================================================
// 6. CORRESPONDANCE DES CODES (PRÉ-REMPLISSAGE UNIQUEMENT SANS AMBIGUÏTÉ)
// ============================================================================

export function normalizeDisplayCodeKey(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

function normalizeLookupCodeKey(raw: unknown): string {
  return normalizeDisplayCodeKey(raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[_/\\()\-–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * ONLY unambiguous codes are pre-filled (per BLOC 2 §2c + shift suivi matin/soir/nuit/repos).
 * Ambiguous codes like single-letter "M" (matin ou maladie), "A", "X", etc. MUST remain unassigned.
 * NB : « MATIN » et « JOUR » désignent le même poste 08:00 – 16:00 (arrivée bus 07:45).
 */
export const DEFAULT_UNAMBIGUOUS_CODE_MAP: Record<string, PlanningReelCodeTarget> = {
  // Poste JOUR / MATIN : planning 08:00 – 16:00 (relève bus 07:45)
  J: { posteReel: 'JOUR', motifAbsence: null },
  JOUR: { posteReel: 'JOUR', motifAbsence: null },
  JOURNEE: { posteReel: 'JOUR', motifAbsence: null },
  MATIN: { posteReel: 'JOUR', motifAbsence: null },
  MATINEE: { posteReel: 'JOUR', motifAbsence: null },
  MAT: { posteReel: 'JOUR', motifAbsence: null },
  'JOUR MATIN': { posteReel: 'JOUR', motifAbsence: null },
  'MATIN JOUR': { posteReel: 'JOUR', motifAbsence: null },
  'POSTE MATIN': { posteReel: 'JOUR', motifAbsence: null },
  'SHIFT MATIN': { posteReel: 'JOUR', motifAbsence: null },
  'POSTE JOUR': { posteReel: 'JOUR', motifAbsence: null },
  'SHIFT JOUR': { posteReel: 'JOUR', motifAbsence: null },
  MORNING: { posteReel: 'JOUR', motifAbsence: null },
  DAY: { posteReel: 'JOUR', motifAbsence: null },
  '07:45': { posteReel: 'JOUR', motifAbsence: null },
  '08:00': { posteReel: 'JOUR', motifAbsence: null },
  '8:00': { posteReel: 'JOUR', motifAbsence: null },
  '8H': { posteReel: 'JOUR', motifAbsence: null },
  '08H': { posteReel: 'JOUR', motifAbsence: null },
  '08H00': { posteReel: 'JOUR', motifAbsence: null },
  '8H 16H': { posteReel: 'JOUR', motifAbsence: null },
  '08H 16H': { posteReel: 'JOUR', motifAbsence: null },
  '8H A 16H': { posteReel: 'JOUR', motifAbsence: null },
  '08H A 16H': { posteReel: 'JOUR', motifAbsence: null },
  '08H00 16H00': { posteReel: 'JOUR', motifAbsence: null },
  '08H00 A 16H00': { posteReel: 'JOUR', motifAbsence: null },
  '08:00 16:00': { posteReel: 'JOUR', motifAbsence: null },
  '8:00 16:00': { posteReel: 'JOUR', motifAbsence: null },
  '08:00 A 16:00': { posteReel: 'JOUR', motifAbsence: null },
  '07:45 15:45': { posteReel: 'JOUR', motifAbsence: null },
  P1: { posteReel: 'JOUR', motifAbsence: null },
  // Poste SOIR : planning 16:00 – 00:00 (relève bus 15:45)
  S: { posteReel: 'SOIR', motifAbsence: null },
  SOIR: { posteReel: 'SOIR', motifAbsence: null },
  SOIREE: { posteReel: 'SOIR', motifAbsence: null },
  'APRES MIDI': { posteReel: 'SOIR', motifAbsence: null },
  APM: { posteReel: 'SOIR', motifAbsence: null },
  'POSTE SOIR': { posteReel: 'SOIR', motifAbsence: null },
  'SHIFT SOIR': { posteReel: 'SOIR', motifAbsence: null },
  EVENING: { posteReel: 'SOIR', motifAbsence: null },
  AFTERNOON: { posteReel: 'SOIR', motifAbsence: null },
  '15:45': { posteReel: 'SOIR', motifAbsence: null },
  '16:00': { posteReel: 'SOIR', motifAbsence: null },
  '16H': { posteReel: 'SOIR', motifAbsence: null },
  '16H 00H': { posteReel: 'SOIR', motifAbsence: null },
  '16H A 00H': { posteReel: 'SOIR', motifAbsence: null },
  '16H 24H': { posteReel: 'SOIR', motifAbsence: null },
  '16:00 00:00': { posteReel: 'SOIR', motifAbsence: null },
  '16:00 24:00': { posteReel: 'SOIR', motifAbsence: null },
  '15:45 23:45': { posteReel: 'SOIR', motifAbsence: null },
  P2: { posteReel: 'SOIR', motifAbsence: null },
  // Poste NUIT : planning 00:00 – 08:00 (relève bus 23:45)
  N: { posteReel: 'NUIT', motifAbsence: null },
  NUIT: { posteReel: 'NUIT', motifAbsence: null },
  NOCTURNE: { posteReel: 'NUIT', motifAbsence: null },
  'POSTE NUIT': { posteReel: 'NUIT', motifAbsence: null },
  'SHIFT NUIT': { posteReel: 'NUIT', motifAbsence: null },
  NIGHT: { posteReel: 'NUIT', motifAbsence: null },
  '23:45': { posteReel: 'NUIT', motifAbsence: null },
  '00:00': { posteReel: 'NUIT', motifAbsence: null },
  '00H': { posteReel: 'NUIT', motifAbsence: null },
  '00H 08H': { posteReel: 'NUIT', motifAbsence: null },
  '00H A 08H': { posteReel: 'NUIT', motifAbsence: null },
  '00:00 08:00': { posteReel: 'NUIT', motifAbsence: null },
  '23:45 07:45': { posteReel: 'NUIT', motifAbsence: null },
  P3: { posteReel: 'NUIT', motifAbsence: null },
  // Poste REPOS
  R: { posteReel: 'REPOS', motifAbsence: null },
  REPOS: { posteReel: 'REPOS', motifAbsence: null },
  REP: { posteReel: 'REPOS', motifAbsence: null },
  RECUP: { posteReel: 'REPOS', motifAbsence: null },
  RECUPERATION: { posteReel: 'REPOS', motifAbsence: null },
  OFF: { posteReel: 'REPOS', motifAbsence: null },
  REST: { posteReel: 'REPOS', motifAbsence: null },
  'WEEK END': { posteReel: 'REPOS', motifAbsence: null },
  WEEKEND: { posteReel: 'REPOS', motifAbsence: null },
  WE: { posteReel: 'REPOS', motifAbsence: null },
  'JOUR DE REPOS': { posteReel: 'REPOS', motifAbsence: null },
  // Absences sans ambiguïté
  CP: { posteReel: 'ABSENT', motifAbsence: 'conge' },
  CONGE: { posteReel: 'ABSENT', motifAbsence: 'conge' },
  CONGES: { posteReel: 'ABSENT', motifAbsence: 'conge' },
  'CONGE ANNUEL': { posteReel: 'ABSENT', motifAbsence: 'conge' },
  CA: { posteReel: 'ABSENT', motifAbsence: 'conge' },
  MALADIE: { posteReel: 'ABSENT', motifAbsence: 'maladie' },
  'ARRET MALADIE': { posteReel: 'ABSENT', motifAbsence: 'maladie' },
  CM: { posteReel: 'ABSENT', motifAbsence: 'maladie' },
  FORM: { posteReel: 'ABSENT', motifAbsence: 'formation' },
  FORMATION: { posteReel: 'ABSENT', motifAbsence: 'formation' },
  MISSION: { posteReel: 'ABSENT', motifAbsence: 'mission' },
  ABS: { posteReel: 'ABSENT', motifAbsence: 'autre' },
  ABSENT: { posteReel: 'ABSENT', motifAbsence: 'autre' },
  ABSENCE: { posteReel: 'ABSENT', motifAbsence: 'autre' },
};

export function resolveUnambiguousCodeTarget(raw: unknown): PlanningReelCodeTarget | null {
  const lookup = normalizeLookupCodeKey(raw);
  if (!lookup) return null;
  const hit = DEFAULT_UNAMBIGUOUS_CODE_MAP[lookup];
  if (hit) return { ...hit };

  // Reconnaître toute occurrence explicite de MATIN (ex. "Équipe Matin", "Matin 8h-16h", "Poste du Matin") -> JOUR (08h-16h)
  // tout en conservant le code isolé "M" non assigné pour éviter l'ambiguïté Matin / Maladie.
  const hasAbsenceKeyword = /\b(?:ABS|ABSENT|ABSENCE|CONGE|CONGES|MALADIE|MISSION|FORM|FORMATION)\b/.test(lookup);
  if (
    !hasAbsenceKeyword &&
    (/\bMATIN(?:EE|S)?\b/.test(lookup) ||
      /^(?:(?:POSTE|SHIFT)\s+)?(?:JOUR|MATIN|MATINEE|JOUR MATIN|MATIN JOUR|DAY|MORNING)?\s*0?8(?:H|H00|:00)?\s*(?:A|AU)?\s*16(?:H|H00|:00)?$/.test(
        lookup
      ) ||
      /^(?:(?:POSTE|SHIFT)\s+)?(?:JOUR|MATIN|MATINEE|DAY|MORNING)\s+07:45(?:\s+15:45)?$/.test(lookup))
  ) {
    return { posteReel: 'JOUR', motifAbsence: null };
  }
  if (
    /^(?:(?:POSTE|SHIFT)\s+)?(?:SOIR|SOIREE|EVENING|AFTERNOON)?\s*16(?:H|H00|:00)?\s*(?:A|AU)?\s*(?:00|24|0)(?:H|H00|:00)?$/.test(
      lookup
    ) ||
    /^(?:(?:POSTE|SHIFT)\s+)?(?:SOIR|SOIREE|EVENING)\s+15:45(?:\s+23:45)?$/.test(lookup)
  ) {
    return { posteReel: 'SOIR', motifAbsence: null };
  }
  if (
    /^(?:(?:POSTE|SHIFT)\s+)?(?:NUIT|NOCTURNE|NIGHT)?\s*0?0(?:H|H00|:00)?\s*(?:A|AU)?\s*0?8(?:H|H00|:00)?$/.test(
      lookup
    ) ||
    /^(?:(?:POSTE|SHIFT)\s+)?(?:NUIT|NOCTURNE|NIGHT)\s+23:45(?:\s+07:45)?$/.test(lookup)
  ) {
    return { posteReel: 'NUIT', motifAbsence: null };
  }

  return null;
}

/**
 * Normalise un libellé de poste réel vers le référentiel canonique (`JOUR`, `SOIR`, `NUIT`, `REPOS`, `ABSENT`).
 * Toutes les occurrences de « MATIN » (planning 08h–16h) sont explicitement transformées en `'JOUR'`,
 * tout en laissant le code isolé « M » à `null` (ambiguïté Matin vs Maladie).
 */
export function normalizeRealPlanningShift(rawShift: unknown): PosteReel | null {
  const cleaned = String(rawShift ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[_/\\()\-–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return null;

  const hasAbsenceKeyword = /\b(?:ABS|ABSENT|ABSENCE|CONGE|CONGES|MALADIE|MISSION|FORM|FORMATION)\b/.test(cleaned);

  if (
    cleaned === 'MATIN' ||
    (!hasAbsenceKeyword && /\bMATIN(?:EE|S)?\b/.test(cleaned)) ||
    cleaned === 'JOUR' ||
    cleaned === 'J' ||
    cleaned === 'JOURNEE' ||
    cleaned === 'MAT' ||
    cleaned === 'JOUR MATIN' ||
    cleaned === 'MATIN JOUR' ||
    cleaned === 'POSTE JOUR' ||
    cleaned === 'POSTE MATIN' ||
    cleaned === 'SHIFT JOUR' ||
    cleaned === 'SHIFT MATIN' ||
    cleaned === 'DAY' ||
    cleaned === 'MORNING' ||
    cleaned === '07:45' ||
    cleaned === '08:00' ||
    cleaned === '8H' ||
    cleaned === '08H' ||
    cleaned === '08H00' ||
    /^(?:(?:POSTE|SHIFT)\s+)?(?:JOUR|MATIN|MATINEE|JOUR MATIN|MATIN JOUR|DAY|MORNING)?\s*0?8(?:H|H00|:00)?\s*(?:A|AU)?\s*16(?:H|H00|:00)?$/.test(
      cleaned
    )
  ) {
    return 'JOUR';
  }
  if (
    cleaned === 'SOIR' ||
    cleaned === 'S' ||
    cleaned === 'SOIREE' ||
    cleaned === 'APRES MIDI' ||
    cleaned === 'APM' ||
    cleaned === 'POSTE SOIR' ||
    cleaned === 'SHIFT SOIR' ||
    cleaned === 'EVENING' ||
    cleaned === 'AFTERNOON' ||
    cleaned === '15:45' ||
    cleaned === '16:00' ||
    cleaned === '16H'
  ) {
    return 'SOIR';
  }
  if (
    cleaned === 'NUIT' ||
    cleaned === 'N' ||
    cleaned === 'NOCTURNE' ||
    cleaned === 'POSTE NUIT' ||
    cleaned === 'SHIFT NUIT' ||
    cleaned === 'NIGHT' ||
    cleaned === '23:45' ||
    cleaned === '00:00' ||
    cleaned === '00H'
  ) {
    return 'NUIT';
  }
  if (
    cleaned === 'REPOS' ||
    cleaned === 'R' ||
    cleaned === 'REP' ||
    cleaned === 'OFF' ||
    cleaned === 'REST' ||
    cleaned === 'RECUP' ||
    cleaned === 'RECUPERATION' ||
    cleaned === 'JOUR DE REPOS' ||
    cleaned === 'WEEKEND' ||
    cleaned === 'WE'
  ) {
    return 'REPOS';
  }

  const target = resolveUnambiguousCodeTarget(rawShift);
  return target ? target.posteReel : null;
}

export function buildInitialCodeMappings(
  distinctCodes: Array<{ code: string; count: number }>,
  savedMapping?: Record<string, PlanningReelCodeTarget>
): Record<string, PlanningReelCodeTarget | null> {
  const result: Record<string, PlanningReelCodeTarget | null> = {};
  const normalizedSaved = new Map<string, PlanningReelCodeTarget>();
  if (savedMapping) {
    for (const [k, v] of Object.entries(savedMapping)) {
      if (v) {
        normalizedSaved.set(normalizeDisplayCodeKey(k), v);
        normalizedSaved.set(normalizeLookupCodeKey(k), v);
      }
    }
  }

  for (const { code } of distinctCodes) {
    const displayKey = normalizeDisplayCodeKey(code);
    const lookupKey = normalizeLookupCodeKey(code);
    const fromSaved = normalizedSaved.get(displayKey) || normalizedSaved.get(lookupKey);
    if (fromSaved) {
      result[displayKey] = { ...fromSaved };
    } else {
      const unambiguous = resolveUnambiguousCodeTarget(displayKey);
      // Ambiguous or unknown code (e.g. single letter "M"): explicitly unassigned, never silently defaulted!
      result[displayKey] = unambiguous;
    }
  }
  return result;
}

// ============================================================================
// 7. INTERPRÉTATION & VALIDATION COMPLÈTE D'UNE MATRICE PLANNING RÉEL
// ============================================================================

export interface InterpretPlanningOptions {
  importId?: string;
  config: PlanningReelColumnConfig;
  codeMappings: Record<string, PlanningReelCodeTarget | null>;
  employees: Employee[];
  precomputedEmpIndex?: EmployeeMatriculeIndex;
  expectedPeriodeDebut?: string | null;
  expectedPeriodeFin?: string | null;
  onProgress?: (pct: number) => void;
  shouldCancel?: () => boolean;
}

export interface InterpretPlanningResult {
  validRows: PlanningReelLigne[];
  rejects: PlanningReelRejet[];
  previewRows: PlanningReelLigne[];
  unmappedCodes: string[];
  periodeDebut: string | null;
  periodeFin: string | null;
  stats: {
    totalCellsEvaluated: number;
    validCount: number;
    uniqueEmployeesCount: number;
    rejectsCount: number;
    rejectsByMotif: Record<PlanningReelRejet['motif'], number>;
  };
  cancelled?: boolean;
}

export function interpretPlanningMatrix(
  matrix: unknown[][],
  options: InterpretPlanningOptions
): InterpretPlanningResult {
  const {
    importId = 'preview',
    config,
    codeMappings,
    employees,
    expectedPeriodeDebut,
    expectedPeriodeFin,
    onProgress,
    shouldCancel,
  } = options;

  const empIndex = options.precomputedEmpIndex ?? buildEmployeeMatriculeIndex(employees);
  const validRows: PlanningReelLigne[] = [];
  const rejects: PlanningReelRejet[] = [];
  const seenKeys = new Set<string>();
  const uniqueMatricules = new Set<string>();
  const unmappedCodesSet = new Set<string>();

  const rejectsByMotif: Record<PlanningReelRejet['motif'], number> = {
    matricule_inconnu: 0,
    date_invalide: 0,
    code_inconnu: 0,
    doublon: 0,
    hors_periode: 0,
  };

  let minDate: string | null = null;
  let maxDate: string | null = null;
  let totalCellsEvaluated = 0;

  const addReject = (
    numeroLigne: number,
    matriculeBrut: string,
    motif: PlanningReelRejet['motif'],
    valeurBrute: string
  ) => {
    rejectsByMotif[motif]++;
    rejects.push({
      importId,
      numeroLigne,
      matriculeBrut,
      motif,
      valeurBrute,
    });
  };

  // Build normalized lookup map from user-confirmed codeMappings
  const normalizedMappings = new Map<string, PlanningReelCodeTarget>();
  for (const [k, v] of Object.entries(codeMappings)) {
    if (v) {
      normalizedMappings.set(normalizeDisplayCodeKey(k), v);
      normalizedMappings.set(normalizeLookupCodeKey(k), v);
    }
  }

  const processRecord = (
    lineNumber: number,
    rawMatricule: unknown,
    rawNomPrenom: unknown,
    resolvedDate: string | null,
    rawDateStr: string,
    rawCode: unknown,
    rawGroupe: unknown
  ) => {
    const codeStr = String(rawCode ?? '').trim();
    const matStr = String(rawMatricule ?? '').trim();
    const nomStr = String(rawNomPrenom ?? '').trim();

    if (!matStr && !nomStr && !codeStr) return;
    totalCellsEvaluated++;

    const matchedEmp = resolveEmployeeByRawMatricule(matStr, empIndex, nomStr);
    if (!matchedEmp) {
      addReject(
        lineNumber,
        matStr || nomStr,
        'matricule_inconnu',
        `${matStr || '(matricule vide)'}${nomStr ? ` (${nomStr})` : ''} | ${rawDateStr} | ${codeStr}`
      );
      return;
    }

    if (!resolvedDate) {
      addReject(lineNumber, matStr || matchedEmp.badge, 'date_invalide', rawDateStr || '(vide)');
      return;
    }

    if (
      (expectedPeriodeDebut && resolvedDate < expectedPeriodeDebut) ||
      (expectedPeriodeFin && resolvedDate > expectedPeriodeFin)
    ) {
      addReject(lineNumber, matStr || matchedEmp.badge, 'hors_periode', `${resolvedDate} (${codeStr})`);
      return;
    }

    const displayCode = normalizeDisplayCodeKey(codeStr);
    const lookupCode = normalizeLookupCodeKey(codeStr);
    const mapped = normalizedMappings.get(displayCode) || normalizedMappings.get(lookupCode);
    if (!displayCode || !mapped) {
      if (displayCode) unmappedCodesSet.add(displayCode);
      addReject(lineNumber, matStr || matchedEmp.badge, 'code_inconnu', codeStr || '(vide)');
      return;
    }

    const dedupKey = `${matchedEmp.badge}::${resolvedDate}`;
    if (seenKeys.has(dedupKey)) {
      addReject(
        lineNumber,
        matStr || matchedEmp.badge,
        'doublon',
        `${matchedEmp.badge} / ${resolvedDate} (${codeStr})`
      );
      return;
    }
    seenKeys.add(dedupKey);
    uniqueMatricules.add(matchedEmp.badge);

    if (!minDate || resolvedDate < minDate) minDate = resolvedDate;
    if (!maxDate || resolvedDate > maxDate) maxDate = resolvedDate;

    const groupeReel =
      rawGroupe !== undefined && String(rawGroupe).trim() !== '' ? String(rawGroupe).trim() : null;

    validRows.push({
      importId,
      matricule: matchedEmp.badge,
      dateJour: resolvedDate,
      posteReel: mapped.posteReel,
      motifAbsence: mapped.posteReel === 'ABSENT' ? mapped.motifAbsence ?? 'autre' : null,
      codeOrigine: codeStr,
      groupeReel,
    });
  };

  const startRow = config.headerRowIndex + 1;
  const totalRows = Math.max(1, matrix.length - startRow);

  if (config.format === 'long') {
    const mCol = config.matriculeCol;
    const dCol = config.dateCol ?? 1;
    const cCol = config.codeCol ?? 2;
    const gCol = config.groupeCol;

    for (let r = startRow; r < matrix.length; r++) {
      if (shouldCancel?.()) {
        return {
          validRows,
          rejects,
          previewRows: validRows.slice(0, 20),
          unmappedCodes: Array.from(unmappedCodesSet),
          periodeDebut: minDate,
          periodeFin: maxDate,
          stats: {
            totalCellsEvaluated,
            validCount: validRows.length,
            uniqueEmployeesCount: uniqueMatricules.size,
            rejectsCount: rejects.length,
            rejectsByMotif,
          },
          cancelled: true,
        };
      }
      const row = matrix[r];
      if (!row || row.every((c) => String(c ?? '').trim() === '')) continue;
      const rawDate = row[dCol];
      const parsedDate = parseFlexibleDate(rawDate);
      processRecord(
        r + 1,
        row[mCol],
        extractFullNameFromRow(row, config) || undefined,
        parsedDate,
        String(rawDate ?? ''),
        row[cCol],
        gCol !== undefined ? row[gCol] : undefined
      );
      if (onProgress && (r - startRow) % 500 === 0) {
        onProgress(Math.min(99, Math.round(((r - startRow) / totalRows) * 100)));
      }
    }
  } else {
    const mCol = config.matriculeCol;
    const gCol = config.groupeCol;
    const dayCols = (config.dayCols || []).map((dc) => {
      const resolvedDate =
        dc.resolvedDate ||
        (dc.dayNumber && config.year && config.month
          ? buildValidIsoDate(config.year, config.month, dc.dayNumber)
          : null);
      return { ...dc, resolvedDate };
    });

    for (let r = startRow; r < matrix.length; r++) {
      if (shouldCancel?.()) {
        return {
          validRows,
          rejects,
          previewRows: validRows.slice(0, 20),
          unmappedCodes: Array.from(unmappedCodesSet),
          periodeDebut: minDate,
          periodeFin: maxDate,
          stats: {
            totalCellsEvaluated,
            validCount: validRows.length,
            uniqueEmployeesCount: uniqueMatricules.size,
            rejectsCount: rejects.length,
            rejectsByMotif,
          },
          cancelled: true,
        };
      }
      const row = matrix[r];
      if (!row || row.every((c) => String(c ?? '').trim() === '')) continue;
      const rawMat = row[mCol];
      const rawNom = extractFullNameFromRow(row, config) || undefined;
      if (String(rawMat ?? '').trim() === '' && String(rawNom ?? '').trim() === '') continue;

      const rawGrp = gCol !== undefined ? row[gCol] : undefined;

      // Fast check: if employee unknown, still check if row has any non-empty day cell
      const hasAnyCell = dayCols.some((dc) => String(row[dc.colIndex] ?? '').trim() !== '');
      if (!hasAnyCell) continue;

      const matchedEmp = resolveEmployeeByRawMatricule(rawMat, empIndex, rawNom);
      if (!matchedEmp) {
        totalCellsEvaluated++;
        addReject(
          r + 1,
          String(rawMat ?? rawNom ?? ''),
          'matricule_inconnu',
          `Ligne entière ignorée (${String(rawMat ?? rawNom ?? '')})`
        );
        continue;
      }

      for (const dc of dayCols) {
        const cellVal = row[dc.colIndex];
        if (String(cellVal ?? '').trim() === '') continue;
        processRecord(
          r + 1,
          rawMat,
          rawNom,
          dc.resolvedDate,
          dc.header,
          cellVal,
          rawGrp
        );
      }

      if (onProgress && (r - startRow) % 200 === 0) {
        onProgress(Math.min(99, Math.round(((r - startRow) / totalRows) * 100)));
      }
    }
  }

  onProgress?.(100);

  return {
    validRows,
    rejects,
    previewRows: validRows.slice(0, 20),
    unmappedCodes: Array.from(unmappedCodesSet),
    periodeDebut: minDate,
    periodeFin: maxDate,
    stats: {
      totalCellsEvaluated,
      validCount: validRows.length,
      uniqueEmployeesCount: uniqueMatricules.size,
      rejectsCount: rejects.length,
      rejectsByMotif,
    },
  };
}

// ============================================================================
// 8. DÉTECTION DES CHEVAUCHEMENTS DE PÉRIODE
// ============================================================================

export function findOverlappingImports(
  existingImports: PlanningReelImport[],
  periodeDebut: string,
  periodeFin: string,
  excludeId?: string
): PlanningReelImport[] {
  return existingImports.filter((imp) => {
    if (imp.statut !== 'termine') return false;
    if (excludeId && imp.id === excludeId) return false;
    if (!imp.periodeDebut || !imp.periodeFin) return false;
    return imp.periodeDebut <= periodeFin && imp.periodeFin >= periodeDebut;
  });
}

// ============================================================================
// 9. COMPARAISON PLANNING RÉEL vs PLANNING THÉORIQUE (getGroupShift)
// ============================================================================

/**
 * Compare real shift vs theoretical cycle shift from PlanningPage (`getGroupShift`).
 * Note: For group ADM (5x2 Sunday-Thursday), real shift 'JOUR' (08h-16h) matches theoretical 'JOUR'.
 * Absences ('ABSENT') are counted in nbAbsences, while active-shift mismatches (e.g. scheduled JOUR, worked NUIT or REPOS) count as shift deviations.
 */
export function isShiftDeviation(
  _groupeId: string,
  theoreticalShift: ShiftType,
  realShift: PosteReel
): boolean {
  if (realShift === 'ABSENT') return false;
  return realShift !== theoreticalShift;
}

export function computeShiftDeviations(
  lignes: PlanningReelLigne[],
  employees: Employee[],
  options?: {
    periodeDebut?: string;
    periodeFin?: string;
    onProgress?: (pct: number) => void;
    shouldCancel?: () => boolean;
  }
): PlanningReelDeviationReport {
  const empIndex = buildEmployeeMatriculeIndex(employees);

  const dayMap = new Map<string, { total: number; ecarts: number; absences: number }>();
  const groupMap = new Map<string, { total: number; ecarts: number }>();
  const empMap = new Map<
    string,
    {
      employeeId?: string;
      nom: string;
      groupeId: string;
      jours: number;
      ecarts: number;
      exemples: Array<{ dateJour: string; theorique: ShiftType; reel: PosteReel }>;
    }
  >();

  let totalObservations = 0;
  let totalEcarts = 0;
  let minDate = options?.periodeDebut || '';
  let maxDate = options?.periodeFin || '';

  const len = lignes.length;
  for (let i = 0; i < len; i++) {
    if (options?.shouldCancel?.()) break;
    const row = lignes[i];
    if (options?.periodeDebut && row.dateJour < options.periodeDebut) continue;
    if (options?.periodeFin && row.dateJour > options.periodeFin) continue;

    if (!minDate || row.dateJour < minDate) minDate = row.dateJour;
    if (!maxDate || row.dateJour > maxDate) maxDate = row.dateJour;

    const emp = resolveEmployeeByRawMatricule(row.matricule, empIndex);
    const groupeId = emp?.groupeId || row.groupeReel || 'G1';
    const theoretical = getGroupShift(groupeId, row.dateJour);

    let dayEntry = dayMap.get(row.dateJour);
    if (!dayEntry) {
      dayEntry = { total: 0, ecarts: 0, absences: 0 };
      dayMap.set(row.dateJour, dayEntry);
    }

    if (row.posteReel === 'ABSENT') {
      dayEntry.absences++;
      continue;
    }

    totalObservations++;
    dayEntry.total++;

    let grpEntry = groupMap.get(groupeId);
    if (!grpEntry) {
      grpEntry = { total: 0, ecarts: 0 };
      groupMap.set(groupeId, grpEntry);
    }
    grpEntry.total++;

    let empEntry = empMap.get(row.matricule);
    if (!empEntry) {
      empEntry = {
        employeeId: emp?.id,
        nom: emp?.nom || row.matricule,
        groupeId,
        jours: 0,
        ecarts: 0,
        exemples: [],
      };
      empMap.set(row.matricule, empEntry);
    }
    empEntry.jours++;

    if (isShiftDeviation(groupeId, theoretical, row.posteReel)) {
      totalEcarts++;
      dayEntry.ecarts++;
      grpEntry.ecarts++;
      empEntry.ecarts++;
      if (empEntry.exemples.length < 5) {
        empEntry.exemples.push({
          dateJour: row.dateJour,
          theorique: theoretical,
          reel: row.posteReel,
        });
      }
    }

    if (options?.onProgress && i % 2000 === 0) {
      options.onProgress(Math.min(99, Math.round((i / Math.max(1, len)) * 100)));
    }
  }

  const parJour: ShiftDeviationDaySummary[] = Array.from(dayMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([dateJour, d]) => ({
      dateJour,
      totalEvalues: d.total,
      nbEcarts: d.ecarts,
      tauxEcartPct: d.total > 0 ? Number(((d.ecarts / d.total) * 100).toFixed(1)) : 0,
      nbAbsences: d.absences,
    }));

  const parGroupe: ShiftDeviationGroupSummary[] = Array.from(groupMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([groupeId, g]) => ({
      groupeId,
      totalEvalues: g.total,
      nbEcarts: g.ecarts,
      tauxEcartPct: g.total > 0 ? Number(((g.ecarts / g.total) * 100).toFixed(1)) : 0,
    }));

  const parEmploye: ShiftDeviationEmployeeSummary[] = Array.from(empMap.entries())
    .map(([matricule, e]) => ({
      matricule,
      employeeId: e.employeeId,
      nom: e.nom,
      groupeId: e.groupeId,
      joursEvalues: e.jours,
      nbEcarts: e.ecarts,
      tauxEcartPct: e.jours > 0 ? Number(((e.ecarts / e.jours) * 100).toFixed(1)) : 0,
      exemples: e.exemples,
    }))
    .filter((e) => e.nbEcarts > 0)
    .sort((a, b) => b.nbEcarts - a.nbEcarts || b.tauxEcartPct - a.tauxEcartPct || a.matricule.localeCompare(b.matricule));

  options?.onProgress?.(100);

  return {
    periodeDebut: minDate,
    periodeFin: maxDate,
    totalObservations,
    totalEcarts,
    tauxEcartGlobalPct:
      totalObservations > 0 ? Number(((totalEcarts / totalObservations) * 100).toFixed(1)) : 0,
    parJour,
    parGroupe,
    parEmploye,
    calculeLe: new Date().toISOString(),
  };
}

// ============================================================================
// 10. EXPORTS CSV SÉCURISÉS (UTF-8 BOM, ENF-24, MASQUAGE LECTEUR)
// ============================================================================

export function buildPlanningRejectsCsvContent(rejects: PlanningReelRejet[]): string {
  const headers = ['Numero_Ligne', 'Matricule_Brut', 'Motif', 'Valeur_Brute'];
  const rows = rejects.map((r) => [
    sanitizeCsvCell(r.numeroLigne),
    sanitizeCsvCell(r.matriculeBrut),
    sanitizeCsvCell(r.motif),
    sanitizeCsvCell(r.valeurBrute),
  ]);
  return '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

export function exportPlanningRejectsToCsv(
  rejects: PlanningReelRejet[],
  filename = 'rejets_planning_reel.csv'
): void {
  const csv = buildPlanningRejectsCsvContent(rejects);
  downloadFile(csv, filename, 'text/csv;charset=utf-8;');
}

export function exportPlanningDailyStatsToCsv(
  stats: PlanningReelDailyStat[],
  filename = 'effectifs_reels_par_jour.csv'
): void {
  const byDate = new Map<string, Record<PosteReel, number>>();
  for (const s of stats) {
    if (!byDate.has(s.dateJour)) {
      byDate.set(s.dateJour, { JOUR: 0, SOIR: 0, NUIT: 0, REPOS: 0, ABSENT: 0 });
    }
    const targetShift = normalizeRealPlanningShift(s.posteReel) ?? s.posteReel;
    if (targetShift in byDate.get(s.dateJour)!) {
      byDate.get(s.dateJour)![targetShift] += s.effectif;
    }
  }

  const headers = ['Date', 'JOUR', 'SOIR', 'NUIT', 'Total_Presents', 'REPOS', 'ABSENT'];
  const rows = Array.from(byDate.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, counts]) => {
      const totalPresents = counts.JOUR + counts.SOIR + counts.NUIT;
      return [
        sanitizeCsvCell(date),
        sanitizeCsvCell(counts.JOUR),
        sanitizeCsvCell(counts.SOIR),
        sanitizeCsvCell(counts.NUIT),
        sanitizeCsvCell(totalPresents),
        sanitizeCsvCell(counts.REPOS),
        sanitizeCsvCell(counts.ABSENT),
      ];
    });

  const csv = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  downloadFile(csv, filename, 'text/csv;charset=utf-8;');
}

export function exportShiftDeviationsToCsv(
  report: PlanningReelDeviationReport,
  filename = 'ecarts_shift_planning_reel.csv'
): void {
  const headers = [
    'Matricule',
    'Nom',
    'Groupe_Theorique',
    'Jours_Evalues',
    'Nb_Ecarts',
    'Taux_Ecart_Pct',
    'Exemples_Ecarts',
  ];
  const rows = report.parEmploye.map((e) => [
    sanitizeCsvCell(e.matricule),
    sanitizeCsvCell(e.nom),
    sanitizeCsvCell(e.groupeId),
    sanitizeCsvCell(e.joursEvalues),
    sanitizeCsvCell(e.nbEcarts),
    sanitizeCsvCell(e.tauxEcartPct),
    sanitizeCsvCell(
      e.exemples.map((ex) => `${ex.dateJour}: ${ex.theorique}->${ex.reel}`).join(' | ')
    ),
  ]);
  const csv = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  downloadFile(csv, filename, 'text/csv;charset=utf-8;');
}

export function exportPresentEmployeesQualityToCsv(
  rows: Array<{
    employee: Employee;
    niveauGps: string;
    raisonGps: string;
    joursPresents: number;
  }>,
  hideSensitive: boolean,
  filename = 'presents_qualite_gps_planning_reel.csv'
): void {
  const headers = [
    'Matricule',
    'Nom',
    'Groupe',
    'Jours_Presents',
    'Mode_Ramassage',
    'Commune',
    'Daira',
    'Wilaya',
    'Niveau_GPS',
    'Diagnostic_GPS',
    'Latitude',
    'Longitude',
    'Telephone',
  ];
  const csvRows = rows.map(({ employee: e, niveauGps, raisonGps, joursPresents }) => [
    sanitizeCsvCell(e.badge),
    sanitizeCsvCell(e.nom),
    sanitizeCsvCell(e.groupeId),
    sanitizeCsvCell(joursPresents),
    sanitizeCsvCell(e.modeRamassage === 'domicile' ? 'Domicile' : 'Repère'),
    sanitizeCsvCell(e.commune),
    sanitizeCsvCell(e.daira),
    sanitizeCsvCell(e.wilaya),
    sanitizeCsvCell(niveauGps),
    sanitizeCsvCell(raisonGps),
    sanitizeCsvCell(hideSensitive ? 'Masqué' : e.gps?.lat ?? ''),
    sanitizeCsvCell(hideSensitive ? 'Masqué' : e.gps?.lng ?? ''),
    sanitizeCsvCell(hideSensitive ? 'Masqué' : e.telephone ?? ''),
  ]);
  const csv = '\uFEFF' + [headers.join(','), ...csvRows.map((r) => r.join(','))].join('\n');
  downloadFile(csv, filename, 'text/csv;charset=utf-8;');
}

/**
 * Determines whether a raw tabular matrix (Excel/CSV/pasted text) represents a
 * long-format Real Planning file (MATRICULE, NOM, PRENOM, DATE, SHIFT) rather than
 * an employee master sheet.
 */
export function isLongRealPlanningMatrix(matrix: unknown[][]): boolean {
  if (!matrix || matrix.length < 2) return false;

  let headerRowIndex = 0;
  for (let r = 0; r < Math.min(10, matrix.length); r++) {
    const row = matrix[r] || [];
    if (row.filter((c) => String(c ?? '').trim() !== '').length >= 2) {
      headerRowIndex = r;
      break;
    }
  }

  const headerRow = matrix[headerRowIndex] || [];
  const tokens = headerRow.map((h) => cleanHeaderToken(h)).filter(Boolean);
  if (tokens.length < 3) return false;

  const hasDateHeader = tokens.some(
    (t) =>
      !t.includes('naissance') &&
      !t.includes('entree') &&
      !t.includes('recrutement') &&
      DATE_HEADER_HINTS.some((h) => t === h || t.startsWith(h))
  );
  const hasShiftHeader = tokens.some((t) =>
    CODE_HEADER_HINTS.some((h) => t === h || t.includes(h))
  );
  if (hasDateHeader && hasShiftHeader) return true;

  // Fallback check: inspect first 20 rows for both a date column and shift values (JOUR/MATIN/SOIR/NUIT/REPOS)
  const sampleEnd = Math.min(matrix.length, headerRowIndex + 21);
  let dateColIdx = -1;
  let shiftColIdx = -1;
  for (let c = 0; c < headerRow.length; c++) {
    const t = cleanHeaderToken(headerRow[c]);
    if (t.includes('naissance') || t.includes('entree') || t.includes('telephone')) continue;
    let dateHits = 0;
    let shiftHits = 0;
    for (let r = headerRowIndex + 1; r < sampleEnd; r++) {
      const cell = matrix[r]?.[c];
      if (parseFlexibleDate(cell)) dateHits++;
      if (resolveUnambiguousCodeTarget(cell) !== null) shiftHits++;
    }
    if (dateColIdx === -1 && dateHits >= 2) dateColIdx = c;
    if (shiftColIdx === -1 && shiftHits >= 2) shiftColIdx = c;
  }

  return dateColIdx !== -1 && shiftColIdx !== -1 && dateColIdx !== shiftColIdx;
}

export const REAL_PLANNING_GENERATOR_BATCH_SIZE = 500;

export interface AsyncRealPlanningProgress {
  processedRows: number;
  totalRows: number;
  validCount: number;
  rejectsCount: number;
  pct: number;
  batchIndex?: number;
  totalBatches?: number;
}

export interface ParsedPlanningBatch {
  batchIndex: number;
  totalBatches: number;
  processedRows: number;
  totalRows: number;
  pct: number;
  validRows: PlanningReelLigne[];
  rejects: PlanningReelRejet[];
  unmappedCodes: string[];
  totalCellsEvaluated: number;
}

/**
 * Taille de lot par défaut pour les générateurs asynchrones (`yield`).
 * Par défaut 500 lignes par lot (configurable) pour prévenir le blocage du thread
 * principal durant le parsing et l'insertion massive de fichiers volumineux (> 10 000 lignes).
 */
export function computeAdaptiveRealPlanningChunkSize(
  totalRows: number,
  requestedChunkSize?: number
): number {
  if (requestedChunkSize && requestedChunkSize > 0) {
    return Math.max(50, Math.min(requestedChunkSize, REAL_PLANNING_GENERATOR_BATCH_SIZE));
  }
  if (totalRows <= 0) return REAL_PLANNING_GENERATOR_BATCH_SIZE;
  return REAL_PLANNING_GENERATOR_BATCH_SIZE;
}

function yieldMacrotask(): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/**
 * Générateur asynchrone (`yield`) scannant les codes distincts et la période par lots de 500 lignes.
 */
export async function* scanDistinctCodesBatchGenerator(
  matrix: unknown[][],
  config: PlanningReelColumnConfig,
  options?: {
    batchSize?: number;
    shouldCancel?: () => boolean;
  }
): AsyncGenerator<
  {
    batchIndex: number;
    totalBatches: number;
    processedRows: number;
    totalRows: number;
    pct: number;
  },
  {
    distinctCodes: Array<{ code: string; count: number }>;
    detectedPeriod: { debut: string | null; fin: string | null };
  },
  void
> {
  const startRow = config.headerRowIndex + 1;
  const totalDataRows = Math.max(0, matrix.length - startRow);
  const batchSize = computeAdaptiveRealPlanningChunkSize(totalDataRows, options?.batchSize);
  const totalBatches = Math.max(1, Math.ceil(totalDataRows / batchSize));

  const codeCounts = new Map<string, number>();
  let minDate: string | null = null;
  let maxDate: string | null = null;
  const trackDate = (d: string | null) => {
    if (!d) return;
    if (!minDate || d < minDate) minDate = d;
    if (!maxDate || d > maxDate) maxDate = d;
  };

  const dayCols = config.dayCols || [];
  if (config.format === 'large') {
    for (const dc of dayCols) {
      const d =
        dc.resolvedDate ||
        (dc.dayNumber && config.year && config.month
          ? buildValidIsoDate(config.year, config.month, dc.dayNumber)
          : null);
      trackDate(d);
    }
  }

  let batchIndex = 0;
  for (let offset = 0; offset < totalDataRows; offset += batchSize) {
    if (options?.shouldCancel?.()) break;
    const end = Math.min(totalDataRows, offset + batchSize);

    if (config.format === 'long') {
      const dCol = config.dateCol ?? 1;
      const cCol = config.codeCol ?? 2;
      for (let r = startRow + offset; r < startRow + end; r++) {
        const row = matrix[r];
        if (!row || row.length === 0) continue;
        trackDate(parseFlexibleDate(row[dCol]));
        const rawCode = String(row[cCol] ?? '').trim();
        if (rawCode !== '') {
          const key = normalizeDisplayCodeKey(rawCode);
          codeCounts.set(key, (codeCounts.get(key) || 0) + 1);
        }
      }
    } else {
      for (let r = startRow + offset; r < startRow + end; r++) {
        const row = matrix[r];
        if (!row || row.length === 0) continue;
        const mat = String(row[config.matriculeCol] ?? '').trim();
        const nomVal = extractFullNameFromRow(row, config);
        if (!mat && !nomVal) continue;
        for (const dc of dayCols) {
          const rawCode = String(row[dc.colIndex] ?? '').trim();
          if (rawCode !== '') {
            const key = normalizeDisplayCodeKey(rawCode);
            codeCounts.set(key, (codeCounts.get(key) || 0) + 1);
          }
        }
      }
    }

    const pct = Math.min(100, Math.round((end / Math.max(1, totalDataRows)) * 100));
    yield {
      batchIndex,
      totalBatches,
      processedRows: end,
      totalRows: totalDataRows,
      pct,
    };
    batchIndex++;

    if (end < totalDataRows) {
      await yieldMacrotask();
    }
  }

  const distinctCodes = Array.from(codeCounts.entries())
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));

  return { distinctCodes, detectedPeriod: { debut: minDate, fin: maxDate } };
}

/**
 * Version asynchrone de `scanDistinctCodesAndPeriod` consommant le générateur 500 lignes/lot.
 */
export async function scanDistinctCodesAndPeriodAsync(
  matrix: unknown[][],
  config: PlanningReelColumnConfig,
  options?: {
    chunkSize?: number;
    shouldCancel?: () => boolean;
    onProgress?: (pct: number) => void;
  }
): Promise<{
  distinctCodes: Array<{ code: string; count: number }>;
  detectedPeriod: { debut: string | null; fin: string | null };
}> {
  const gen = scanDistinctCodesBatchGenerator(matrix, config, {
    batchSize: options?.chunkSize ?? REAL_PLANNING_GENERATOR_BATCH_SIZE,
    shouldCancel: options?.shouldCancel,
  });

  let lastReportTs = 0;
  while (true) {
    const next = await gen.next();
    if (next.done) {
      options?.onProgress?.(100);
      return next.value;
    }
    const now = Date.now();
    if (options?.onProgress && (now - lastReportTs >= 50 || next.value.pct === 100)) {
      lastReportTs = now;
      options.onProgress(next.value.pct);
    }
  }
}

/**
 * Générateur asynchrone (`async function*` + `yield`) qui découpe le parsing et la
 * validation d'un fichier volumineux de planning réel en lots de 500 lignes, cède la main
 * à la boucle d'événements entre chaque lot et maintient la déduplication inter-lots.
 */
export async function* parsePlanningMatrixBatchGenerator(
  matrix: unknown[][],
  options: Omit<InterpretPlanningOptions, 'onProgress' | 'shouldCancel'> & {
    batchSize?: number;
    signal?: AbortSignal;
    shouldCancel?: () => boolean;
  }
): AsyncGenerator<ParsedPlanningBatch, { cancelled: boolean }, void> {
  const { batchSize = REAL_PLANNING_GENERATOR_BATCH_SIZE, signal, shouldCancel, ...baseOptions } = options;
  const startRow = baseOptions.config.headerRowIndex + 1;
  const totalDataRows = Math.max(0, matrix.length - startRow);
  const effectiveBatchSize = Math.max(50, batchSize);
  const totalBatches = Math.max(1, Math.ceil(totalDataRows / effectiveBatchSize));

  const precomputedEmpIndex =
    baseOptions.precomputedEmpIndex ?? buildEmployeeMatriculeIndex(baseOptions.employees);
  const headerSlice = matrix.slice(0, startRow);
  const seenKeys = new Set<string>();

  if (totalDataRows === 0) {
    return { cancelled: Boolean(shouldCancel?.() || signal?.aborted) };
  }

  let batchIndex = 0;
  for (let offset = 0; offset < totalDataRows; offset += effectiveBatchSize) {
    if (signal?.aborted) {
      throw new DOMException('Analyse annulée', 'AbortError');
    }
    if (shouldCancel?.()) {
      return { cancelled: true };
    }

    const end = Math.min(totalDataRows, offset + effectiveBatchSize);
    const subMatrix = [...headerSlice, ...matrix.slice(startRow + offset, startRow + end)];
    const subRes = interpretPlanningMatrix(subMatrix, {
      ...baseOptions,
      precomputedEmpIndex,
      shouldCancel,
    });

    if (subRes.cancelled || shouldCancel?.()) {
      return { cancelled: true };
    }

    const batchValidRows: PlanningReelLigne[] = [];
    const batchRejects: PlanningReelRejet[] = [];

    for (const row of subRes.validRows) {
      const dedupKey = `${row.matricule}::${row.dateJour}`;
      if (seenKeys.has(dedupKey)) {
        batchRejects.push({
          importId: baseOptions.importId || 'preview',
          numeroLigne: startRow + offset + 1,
          matriculeBrut: row.matricule,
          motif: 'doublon',
          valeurBrute: `${row.matricule} / ${row.dateJour} (${row.codeOrigine || row.posteReel})`,
        });
        continue;
      }
      seenKeys.add(dedupKey);
      batchValidRows.push(row);
    }

    for (const rej of subRes.rejects) {
      batchRejects.push({
        ...rej,
        numeroLigne: rej.numeroLigne + offset,
      });
    }

    const pct = Math.min(100, Math.round((end / Math.max(1, totalDataRows)) * 100));

    yield {
      batchIndex,
      totalBatches,
      processedRows: end,
      totalRows: totalDataRows,
      pct,
      validRows: batchValidRows,
      rejects: batchRejects,
      unmappedCodes: subRes.unmappedCodes,
      totalCellsEvaluated: subRes.stats.totalCellsEvaluated,
    };

    batchIndex++;
    if (end < totalDataRows) {
      await yieldMacrotask();
    }
  }

  return { cancelled: false };
}

/**
 * Consomme le générateur asynchrone `parsePlanningMatrixBatchGenerator` (500 lignes/lot)
 * pour produire un `InterpretPlanningResult` consolidé sans jamais bloquer le thread principal.
 */
export async function interpretPlanningMatrixAsync(
  matrix: unknown[][],
  options: Omit<InterpretPlanningOptions, 'onProgress' | 'shouldCancel'> & {
    chunkSize?: number;
    signal?: AbortSignal;
    shouldCancel?: () => boolean;
    onBatch?: (batch: ParsedPlanningBatch) => void | Promise<void>;
    onProgress?: (progress: AsyncRealPlanningProgress) => void;
  }
): Promise<InterpretPlanningResult> {
  const { chunkSize, signal, shouldCancel, onBatch, onProgress, ...baseOptions } = options;
  const startRow = baseOptions.config.headerRowIndex + 1;
  const totalDataRows = Math.max(0, matrix.length - startRow);
  const batchSize = computeAdaptiveRealPlanningChunkSize(
    totalDataRows,
    chunkSize ?? REAL_PLANNING_GENERATOR_BATCH_SIZE
  );

  const validRows: PlanningReelLigne[] = [];
  const rejects: PlanningReelRejet[] = [];
  const unmappedCodesSet = new Set<string>();
  const uniqueMatricules = new Set<string>();
  const rejectsByMotif: Record<PlanningReelRejet['motif'], number> = {
    matricule_inconnu: 0,
    date_invalide: 0,
    code_inconnu: 0,
    doublon: 0,
    hors_periode: 0,
  };
  let minDate: string | null = null;
  let maxDate: string | null = null;
  let totalCellsEvaluated = 0;
  let cancelled = false;
  let lastProgressTs = 0;
  let lastProgressPct = -1;

  const gen = parsePlanningMatrixBatchGenerator(matrix, {
    ...baseOptions,
    batchSize,
    signal,
    shouldCancel,
  });

  while (true) {
    const step = await gen.next();
    if (step.done) {
      cancelled = Boolean(step.value?.cancelled);
      break;
    }

    const batch = step.value;
    totalCellsEvaluated += batch.totalCellsEvaluated;
    for (const code of batch.unmappedCodes) unmappedCodesSet.add(code);

    for (const row of batch.validRows) {
      uniqueMatricules.add(row.matricule);
      if (!minDate || row.dateJour < minDate) minDate = row.dateJour;
      if (!maxDate || row.dateJour > maxDate) maxDate = row.dateJour;
      validRows.push(row);
    }

    for (const rej of batch.rejects) {
      rejectsByMotif[rej.motif]++;
      rejects.push(rej);
    }

    if (onBatch) {
      await onBatch(batch);
    }

    const now = Date.now();
    if (
      onProgress &&
      (batch.processedRows === batch.totalRows ||
        now - lastProgressTs >= 40 ||
        batch.pct > lastProgressPct)
    ) {
      lastProgressTs = now;
      lastProgressPct = batch.pct;
      onProgress({
        processedRows: batch.processedRows,
        totalRows: batch.totalRows,
        validCount: validRows.length,
        rejectsCount: rejects.length,
        pct: batch.pct,
        batchIndex: batch.batchIndex,
        totalBatches: batch.totalBatches,
      });
    }
  }

  return {
    validRows,
    rejects,
    previewRows: validRows.slice(0, 20),
    unmappedCodes: Array.from(unmappedCodesSet),
    periodeDebut: minDate,
    periodeFin: maxDate,
    stats: {
      totalCellsEvaluated,
      validCount: validRows.length,
      uniqueEmployeesCount: uniqueMatricules.size,
      rejectsCount: rejects.length,
      rejectsByMotif,
    },
    cancelled,
  };
}

/**
 * Générateur asynchrone (`yield`) comparant les présences réelles au cycle théorique 3×8
 * par lots de 500 lignes sans bloquer la boucle d'événements.
 */
export async function* analyzeShiftDeviationsBatchGenerator(
  lignes: PlanningReelLigne[],
  employees: Employee[],
  options?: {
    periodeDebut?: string;
    periodeFin?: string;
    batchSize?: number;
    shouldCancel?: () => boolean;
  }
): AsyncGenerator<
  {
    batchIndex: number;
    totalBatches: number;
    processedRows: number;
    totalRows: number;
    pct: number;
  },
  PlanningReelDeviationReport,
  void
> {
  const empIndex = buildEmployeeMatriculeIndex(employees);

  const dayMap = new Map<string, { total: number; ecarts: number; absences: number }>();
  const groupMap = new Map<string, { total: number; ecarts: number }>();
  const empMap = new Map<
    string,
    {
      employeeId?: string;
      nom: string;
      groupeId: string;
      jours: number;
      ecarts: number;
      exemples: Array<{ dateJour: string; theorique: ShiftType; reel: PosteReel }>;
    }
  >();

  let totalObservations = 0;
  let totalEcarts = 0;
  let minDate = options?.periodeDebut || '';
  let maxDate = options?.periodeFin || '';

  const len = lignes.length;
  const batchSize = computeAdaptiveRealPlanningChunkSize(
    len,
    options?.batchSize ?? REAL_PLANNING_GENERATOR_BATCH_SIZE
  );
  const totalBatches = Math.max(1, Math.ceil(len / batchSize));

  let batchIndex = 0;
  for (let offset = 0; offset < len; offset += batchSize) {
    if (options?.shouldCancel?.()) break;
    const end = Math.min(len, offset + batchSize);

    for (let i = offset; i < end; i++) {
      const row = lignes[i];
      if (options?.periodeDebut && row.dateJour < options.periodeDebut) continue;
      if (options?.periodeFin && row.dateJour > options.periodeFin) continue;

      if (!minDate || row.dateJour < minDate) minDate = row.dateJour;
      if (!maxDate || row.dateJour > maxDate) maxDate = row.dateJour;

      const emp = resolveEmployeeByRawMatricule(row.matricule, empIndex);
      const groupeId = emp?.groupeId || row.groupeReel || 'G1';
      const theoretical = getGroupShift(groupeId, row.dateJour);

      let dayEntry = dayMap.get(row.dateJour);
      if (!dayEntry) {
        dayEntry = { total: 0, ecarts: 0, absences: 0 };
        dayMap.set(row.dateJour, dayEntry);
      }

      if (row.posteReel === 'ABSENT') {
        dayEntry.absences++;
        continue;
      }

      totalObservations++;
      dayEntry.total++;

      let grpEntry = groupMap.get(groupeId);
      if (!grpEntry) {
        grpEntry = { total: 0, ecarts: 0 };
        groupMap.set(groupeId, grpEntry);
      }
      grpEntry.total++;

      let empEntry = empMap.get(row.matricule);
      if (!empEntry) {
        empEntry = {
          employeeId: emp?.id,
          nom: emp?.nom || row.matricule,
          groupeId,
          jours: 0,
          ecarts: 0,
          exemples: [],
        };
        empMap.set(row.matricule, empEntry);
      }
      empEntry.jours++;

      if (isShiftDeviation(groupeId, theoretical, row.posteReel)) {
        totalEcarts++;
        dayEntry.ecarts++;
        grpEntry.ecarts++;
        empEntry.ecarts++;
        if (empEntry.exemples.length < 5) {
          empEntry.exemples.push({
            dateJour: row.dateJour,
            theorique: theoretical,
            reel: row.posteReel,
          });
        }
      }
    }

    const pct = Math.min(99, Math.round((end / Math.max(1, len)) * 100));
    yield {
      batchIndex,
      totalBatches,
      processedRows: end,
      totalRows: len,
      pct,
    };
    batchIndex++;

    if (end < len) {
      await yieldMacrotask();
    }
  }

  const parJour: ShiftDeviationDaySummary[] = Array.from(dayMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([dateJour, d]) => ({
      dateJour,
      totalEvalues: d.total,
      nbEcarts: d.ecarts,
      tauxEcartPct: d.total > 0 ? Number(((d.ecarts / d.total) * 100).toFixed(1)) : 0,
      nbAbsences: d.absences,
    }));

  const parGroupe: ShiftDeviationGroupSummary[] = Array.from(groupMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([groupeId, g]) => ({
      groupeId,
      totalEvalues: g.total,
      nbEcarts: g.ecarts,
      tauxEcartPct: g.total > 0 ? Number(((g.ecarts / g.total) * 100).toFixed(1)) : 0,
    }));

  const parEmploye: ShiftDeviationEmployeeSummary[] = Array.from(empMap.entries())
    .map(([matricule, e]) => ({
      matricule,
      employeeId: e.employeeId,
      nom: e.nom,
      groupeId: e.groupeId,
      joursEvalues: e.jours,
      nbEcarts: e.ecarts,
      tauxEcartPct: e.jours > 0 ? Number(((e.ecarts / e.jours) * 100).toFixed(1)) : 0,
      exemples: e.exemples,
    }))
    .filter((e) => e.nbEcarts > 0)
    .sort(
      (a, b) =>
        b.nbEcarts - a.nbEcarts ||
        b.tauxEcartPct - a.tauxEcartPct ||
        a.matricule.localeCompare(b.matricule)
    );

  return {
    periodeDebut: minDate,
    periodeFin: maxDate,
    totalObservations,
    totalEcarts,
    tauxEcartGlobalPct:
      totalObservations > 0 ? Number(((totalEcarts / totalObservations) * 100).toFixed(1)) : 0,
    parJour,
    parGroupe,
    parEmploye,
    calculeLe: new Date().toISOString(),
  };
}

/**
 * Consomme le générateur asynchrone `analyzeShiftDeviationsBatchGenerator` (500 lignes/lot).
 */
export async function computeShiftDeviationsAsync(
  lignes: PlanningReelLigne[],
  employees: Employee[],
  options?: {
    periodeDebut?: string;
    periodeFin?: string;
    chunkSize?: number;
    onProgress?: (pct: number, processedRows: number, totalRows: number) => void;
    shouldCancel?: () => boolean;
  }
): Promise<PlanningReelDeviationReport> {
  const gen = analyzeShiftDeviationsBatchGenerator(lignes, employees, {
    periodeDebut: options?.periodeDebut,
    periodeFin: options?.periodeFin,
    batchSize: options?.chunkSize ?? REAL_PLANNING_GENERATOR_BATCH_SIZE,
    shouldCancel: options?.shouldCancel,
  });

  let lastProgressTs = 0;
  while (true) {
    const step = await gen.next();
    if (step.done) {
      options?.onProgress?.(100, lignes.length, lignes.length);
      return step.value;
    }
    const now = Date.now();
    if (
      options?.onProgress &&
      (step.value.processedRows === step.value.totalRows || now - lastProgressTs >= 50)
    ) {
      lastProgressTs = now;
      options.onProgress(step.value.pct, step.value.processedRows, step.value.totalRows);
    }
  }
}

/**
 * Downloads a ready-to-use long-format Real Planning template with exact columns:
 * MATRICULE, NOM, PRENOM, DATE, SHIFT (JOUR, SOIR, NUIT, REPOS).
 */
export function downloadRealPlanningTemplate(format: 'xlsx' | 'csv' = 'xlsx'): void {
  const headers = ['MATRICULE', 'NOM', 'PRENOM', 'DATE', 'SHIFT'];
  const sampleRows = [
    ['EMP-0001', 'BENALI', 'Ahmed', '2026-10-01', 'JOUR'],
    ['EMP-0001', 'BENALI', 'Ahmed', '2026-10-02', 'SOIR'],
    ['EMP-0001', 'BENALI', 'Ahmed', '2026-10-03', 'NUIT'],
    ['EMP-0001', 'BENALI', 'Ahmed', '2026-10-04', 'REPOS'],
    ['EMP-0002', 'KADDOUR', 'Karim', '2026-10-01', 'SOIR'],
    ['EMP-0002', 'KADDOUR', 'Karim', '2026-10-02', 'NUIT'],
  ];

  if (format === 'csv') {
    const csv =
      '\uFEFF' +
      [headers.join(';'), ...sampleRows.map((r) => r.map((c) => sanitizeCsvCell(c)).join(';'))].join('\n');
    downloadFile(csv, 'modele_planning_reel_format_long.csv', 'text/csv;charset=utf-8;');
    return;
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
  ws['!cols'] = [{ wch: 14 }, { wch: 18 }, { wch: 18 }, { wch: 14 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, ws, 'Planning_Reel');
  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'modele_planning_reel_format_long.xlsx';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ============================================================================
// 11. EMPREINTE DÉTERMINISTE & CACHE PERSISTANT ANALYSE + GRAPHES PLANNING RÉEL
// ============================================================================

export const REAL_PLANNING_ANALYSIS_SCHEMA_VERSION = 3 as const;
const REAL_PLANNING_SNAPSHOT_STORAGE_KEY = 'transportoptim_real_planning_analysis_cache_v3';
const MAX_LOCAL_SNAPSHOTS = 10;
const MAX_MEMORY_LINES_CACHE = 3;

const memorySnapshotCache = new Map<string, PlanningReelAnalysisSnapshotPayload>();
const memoryLinesCache = new Map<string, PlanningReelLigne[]>();

function encodeUtf8Bytes(input: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(input);
  }
  const bytes = new Uint8Array(input.length * 2);
  let pos = 0;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    bytes[pos++] = code & 0xff;
    bytes[pos++] = (code >>> 8) & 0xff;
  }
  return bytes;
}

/**
 * Calcule une empreinte déterministe sur l'ensemble des entrées qui influencent
 * les calculs, KPI, tableaux d'écarts, qualité GPS et graphiques de la section
 * « Analyse selon planning réel ».
 *
 * Tant qu'aucun paramètre affectant les résultats ne change (import, période,
 * matricule, groupe 3×8/ADM, commune/wilaya/daïra, mode de ramassage, repère,
 * coordonnées/précision GPS ou statut actif), l'empreinte reste strictement identique.
 */
export function computeRealPlanningAnalysisFingerprint(params: {
  importRecord: PlanningReelImport;
  periodeDebut: string;
  periodeFin: string;
  employees: Employee[];
}): string {
  const { importRecord, periodeDebut, periodeFin, employees } = params;

  const importPart = [
    `v=${REAL_PLANNING_ANALYSIS_SCHEMA_VERSION}`,
    importRecord.id,
    String(importRecord.version ?? 1),
    importRecord.updatedAt ?? '',
    String(importRecord.nbLignes ?? 0),
    String(importRecord.nbEmployes ?? 0),
    String(importRecord.nbRejets ?? 0),
    importRecord.statut,
    importRecord.hashFichier ?? '',
    importRecord.periodeDebut,
    importRecord.periodeFin,
    periodeDebut,
    periodeFin,
  ].join('|');

  const sortedEmployees = [...employees].sort((a, b) =>
    (a.id || a.badge || '').localeCompare(b.id || b.badge || '')
  );

  const empParts = new Array<string>(sortedEmployees.length);
  for (let i = 0; i < sortedEmployees.length; i++) {
    const e = sortedEmployees[i];
    const gpsKey =
      e.gps && Number.isFinite(e.gps.lat) && Number.isFinite(e.gps.lng)
        ? `${e.gps.lat.toFixed(6)},${e.gps.lng.toFixed(6)}`
        : '';
    empParts[i] = [
      e.id,
      e.badge,
      e.nom,
      e.groupeId,
      e.wilaya,
      e.daira,
      e.commune,
      e.modeRamassage ?? '',
      e.repereId ?? '',
      e.hasGps ? '1' : '0',
      gpsKey,
      e.gpsSource ?? '',
      e.gpsNiveau ?? '',
      e.gpsRevalidationRequise ? '1' : '0',
      e.actif ? '1' : '0',
    ].join('~');
  }

  const canonical = `${importPart}##${empParts.join(';')}`;
  return `rp2_${fallbackSha256Hex(encodeUtf8Bytes(canonical))}`;
}

function buildSnapshotCacheKey(importId: string, periodeDebut: string, periodeFin: string): string {
  return `${importId}::${periodeDebut}::${periodeFin}`;
}

function readLocalStorageSnapshots(): Record<string, PlanningReelAnalysisSnapshotPayload> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(REAL_PLANNING_SNAPSHOT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalStorageSnapshots(store: Record<string, PlanningReelAnalysisSnapshotPayload>): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    // Keep only the N most recently saved snapshots to respect localStorage quota
    const entries = Object.entries(store).sort((a, b) =>
      (b[1]?.savedAt || '').localeCompare(a[1]?.savedAt || '')
    );
    const trimmed: Record<string, PlanningReelAnalysisSnapshotPayload> = {};
    for (const [k, v] of entries.slice(0, MAX_LOCAL_SNAPSHOTS)) {
      trimmed[k] = v;
    }
    window.localStorage.setItem(REAL_PLANNING_SNAPSHOT_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Quota exceeded or storage disabled: keep in-memory cache silently
  }
}

export function loadLocalRealPlanningSnapshot(
  importId: string,
  periodeDebut: string,
  periodeFin: string,
  expectedFingerprint: string
): PlanningReelAnalysisSnapshotPayload | null {
  const key = buildSnapshotCacheKey(importId, periodeDebut, periodeFin);

  const memHit = memorySnapshotCache.get(key);
  if (memHit) {
    if (
      memHit.fingerprint === expectedFingerprint &&
      memHit.chartsSnapshot?.schemaVersion === REAL_PLANNING_ANALYSIS_SCHEMA_VERSION
    ) {
      return memHit;
    }
    memorySnapshotCache.delete(key);
  }

  const store = readLocalStorageSnapshots();
  const lsHit = store[key];
  if (
    lsHit &&
    lsHit.fingerprint === expectedFingerprint &&
    lsHit.chartsSnapshot?.schemaVersion === REAL_PLANNING_ANALYSIS_SCHEMA_VERSION
  ) {
    memorySnapshotCache.set(key, lsHit);
    return lsHit;
  }

  if (lsHit) {
    delete store[key];
    writeLocalStorageSnapshots(store);
  }

  return null;
}

export function saveLocalRealPlanningSnapshot(
  payload: PlanningReelAnalysisSnapshotPayload
): void {
  const key = buildSnapshotCacheKey(payload.importId, payload.periodeDebut, payload.periodeFin);
  memorySnapshotCache.set(key, payload);
  const store = readLocalStorageSnapshots();
  store[key] = payload;
  writeLocalStorageSnapshots(store);
}

export function invalidateLocalRealPlanningSnapshots(importId?: string): void {
  if (!importId) {
    memorySnapshotCache.clear();
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.removeItem(REAL_PLANNING_SNAPSHOT_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
    return;
  }

  const prefix = `${importId}::`;
  for (const key of Array.from(memorySnapshotCache.keys())) {
    if (key.startsWith(prefix)) memorySnapshotCache.delete(key);
  }

  const store = readLocalStorageSnapshots();
  let changed = false;
  for (const key of Object.keys(store)) {
    if (key.startsWith(prefix)) {
      delete store[key];
      changed = true;
    }
  }
  if (changed) writeLocalStorageSnapshots(store);
}

export function buildRealPlanningLinesCacheKey(
  importRecord: PlanningReelImport,
  periodeDebut: string,
  periodeFin: string
): string {
  return `${importRecord.id}::${periodeDebut}::${periodeFin}::v${importRecord.version ?? 1}::${importRecord.updatedAt ?? ''}::${importRecord.nbLignes}`;
}

export function getCachedRealPlanningLines(cacheKey: string): PlanningReelLigne[] | null {
  return memoryLinesCache.get(cacheKey) ?? null;
}

export function setCachedRealPlanningLines(cacheKey: string, rows: PlanningReelLigne[]): void {
  if (memoryLinesCache.has(cacheKey)) {
    memoryLinesCache.delete(cacheKey);
  }
  memoryLinesCache.set(cacheKey, rows);
  while (memoryLinesCache.size > MAX_MEMORY_LINES_CACHE) {
    const oldestKey = memoryLinesCache.keys().next().value;
    if (oldestKey !== undefined) memoryLinesCache.delete(oldestKey);
    else break;
  }
}

export function invalidateCachedRealPlanningLines(importId?: string): void {
  if (!importId) {
    memoryLinesCache.clear();
    return;
  }
  const prefix = `${importId}::`;
  for (const key of Array.from(memoryLinesCache.keys())) {
    if (key.startsWith(prefix)) memoryLinesCache.delete(key);
  }
}

/**
 * Helper pure-data pour extraire le résumé des chartsSnapshot prêt à être persisté.
 */
export function isValidChartsSnapshot(
  candidate: unknown
): candidate is PlanningReelChartsSnapshot {
  if (!candidate || typeof candidate !== 'object') return false;
  const c = candidate as Partial<PlanningReelChartsSnapshot>;
  return (
    c.schemaVersion === REAL_PLANNING_ANALYSIS_SCHEMA_VERSION &&
    Array.isArray(c.rawDailyStats) &&
    Array.isArray(c.dailyRows) &&
    Array.isArray(c.presentEmployeeDays) &&
    Boolean(c.gpsQualitySummary)
  );
}

// ============================================================================
// 12. MODE « DÉTAIL PAR GROUPE » (ADM / 3x8 / G1–G4) & ÉCARTS PAR SHIFT
// ============================================================================

export const REAL_PLANNING_DEFAULT_GROUP_KEYS = ['3X8', 'ADM', 'G1', 'G2', 'G3', 'G4'] as const;

const THREE_BY_EIGHT_GROUPS = new Set(['G1', 'G2', 'G3', 'G4']);

/**
 * Vérifie si un identifiant de groupe d'employé correspond au filtre équipe sélectionné
 * ('TOUS', '3X8', 'ADM', 'G1', 'G2', 'G3', 'G4', ou groupe personnalisé).
 */
export function matchesRealPlanningGroupFilter(
  employeeGroupId: string | undefined | null,
  filterGroup: string
): boolean {
  const target = (filterGroup || 'TOUS').trim().toUpperCase();
  if (!target || target === 'TOUS') return true;
  const g = (employeeGroupId || '').trim().toUpperCase();
  if (!g) return false;
  if (target === '3X8' || target === '3×8') {
    return THREE_BY_EIGHT_GROUPS.has(g) || g === '3X8' || g === '3×8';
  }
  return g === target;
}

/**
 * Agrège les effectifs réels journaliers et les écarts face au cycle théorique
 * spécifiquement pour une équipe ou un groupe donné (ex: 'ADM', '3X8', 'G1'–'G4').
 */
export function computeGroupDetailCurveSeries(
  lines: PlanningReelLigne[],
  employees: Employee[],
  selectedGroup: string,
  precomputedEmpIndex?: EmployeeMatriculeIndex
): PlanningReelGroupDetailSummary {
  const normalizedTarget = (selectedGroup || '3X8').trim().toUpperCase();
  const is3x8Aggregate = normalizedTarget === '3X8' || normalizedTarget === '3×8';
  const empIndex = precomputedEmpIndex ?? buildEmployeeMatriculeIndex(employees);

  const byDate = new Map<string, PlanningReelGroupDetailDailyRow>();
  const ecartsParShiftReel: Record<PosteReel, number> = {
    JOUR: 0,
    SOIR: 0,
    NUIT: 0,
    REPOS: 0,
    ABSENT: 0,
  };

  let totalObservations = 0;
  let totalConformes = 0;
  let totalEcarts = 0;

  for (const l of lines) {
    const emp = resolveEmployeeByRawMatricule(l.matricule, empIndex);
    const empGroup = (emp?.groupeId || l.groupeReel || '').trim().toUpperCase();
    if (!matchesRealPlanningGroupFilter(empGroup, normalizedTarget)) continue;

    let entry = byDate.get(l.dateJour);
    if (!entry) {
      const posteTheorique: ShiftType | 'MIXTE_3X8' = is3x8Aggregate
        ? 'MIXTE_3X8'
        : getGroupShift(normalizedTarget, l.dateJour);
      entry = {
        dateJour: l.dateJour,
        jour: 0,
        soir: 0,
        nuit: 0,
        repos: 0,
        absent: 0,
        totalPresents: 0,
        posteTheorique,
        nbConformes: 0,
        nbEcartsShift: 0,
        tauxEcartPct: 0,
      };
      byDate.set(l.dateJour, entry);
    }

    if (l.posteReel === 'JOUR') entry.jour++;
    else if (l.posteReel === 'SOIR') entry.soir++;
    else if (l.posteReel === 'NUIT') entry.nuit++;
    else if (l.posteReel === 'REPOS') entry.repos++;
    else if (l.posteReel === 'ABSENT') entry.absent++;

    entry.totalPresents = entry.jour + entry.soir + entry.nuit;

    // Compare real shift against employee's theoretical 3x8 / 5x2 cycle (matching computeShiftDeviations)
    if (l.posteReel !== 'ABSENT') {
      const theoShift = getGroupShift(empGroup || 'G1', l.dateJour);
      const hasDeviation = isShiftDeviation(empGroup || 'G1', theoShift, l.posteReel);

      totalObservations++;
      if (!hasDeviation) {
        entry.nbConformes++;
        totalConformes++;
      } else {
        entry.nbEcartsShift++;
        totalEcarts++;
        ecartsParShiftReel[l.posteReel] = (ecartsParShiftReel[l.posteReel] || 0) + 1;
      }
    }
  }

  const rows = Array.from(byDate.values()).sort((a, b) => a.dateJour.localeCompare(b.dateJour));
  let peak: PlanningReelGroupDetailDailyRow | null = null;
  let trough: PlanningReelGroupDetailDailyRow | null = null;
  let sumPresents = 0;

  for (const r of rows) {
    const evaluatedDay = r.nbConformes + r.nbEcartsShift;
    r.tauxEcartPct =
      evaluatedDay > 0 ? Number(((r.nbEcartsShift / evaluatedDay) * 100).toFixed(1)) : 0;
    sumPresents += r.totalPresents;
    if (!peak || r.totalPresents > peak.totalPresents) peak = r;
    if (!trough || r.totalPresents < trough.totalPresents) trough = r;
  }

  return {
    groupKey: normalizedTarget,
    rows,
    totalObservations,
    totalConformes,
    totalEcarts,
    tauxEcartPct:
      totalObservations > 0 ? Number(((totalEcarts / totalObservations) * 100).toFixed(1)) : 0,
    ecartsParShiftReel,
    avgPresents: rows.length > 0 ? Math.round(sumPresents / rows.length) : 0,
    peak,
    trough,
  };
}

/**
 * Pré-calcule le détail par groupe pour les équipes principales (3X8, ADM, G1–G4)
 * afin qu'elles soient persistées dans le snapshot d'analyse sans recalcul ultérieur.
 */
export function buildAllGroupDetailSummaries(
  lines: PlanningReelLigne[],
  employees: Employee[],
  precomputedEmpIndex?: EmployeeMatriculeIndex
): Record<string, PlanningReelGroupDetailSummary> {
  const empIndex = precomputedEmpIndex ?? buildEmployeeMatriculeIndex(employees);
  const result: Record<string, PlanningReelGroupDetailSummary> = {};
  for (const groupKey of REAL_PLANNING_DEFAULT_GROUP_KEYS) {
    result[groupKey] = computeGroupDetailCurveSeries(lines, employees, groupKey, empIndex);
  }
  return result;
}



