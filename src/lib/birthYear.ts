import { Employee } from '../types';

export const BIRTH_YEAR_MIN = 1940;

/**
 * Maximum valid birth year for an employee (minimum legal working age = 16).
 */
export function getBirthYearMax(referenceYear = new Date().getFullYear()): number {
  return referenceYear - 16;
}

export interface BirthYearParseResult {
  provided: boolean;
  valid: boolean;
  year?: number;
  errorMessage?: string;
}

const MISSING_PLACEHOLDERS = new Set([
  '',
  '-',
  '--',
  'na',
  'n/a',
  'n a',
  'null',
  'none',
  'undefined',
  'inconnu',
  'inconnue',
  'non renseigne',
  'non renseignee',
  'non renseignée',
  'vide',
  '0',
]);

/**
 * Normalize Arabic-Indic (٠-٩), Eastern Arabic/Persian (۰-۹), and Fullwidth (０-９) digits to ASCII 0-9.
 */
export function normalizeBirthYearDigits(input: string): string {
  return String(input || '').replace(/[\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]/g, (ch) => {
    const code = ch.charCodeAt(0);
    if (code >= 0x0660 && code <= 0x0669) return String(code - 0x0660);
    if (code >= 0x06f0 && code <= 0x06f9) return String(code - 0x06f0);
    return String(code - 0xff10);
  });
}

/**
 * Parse and validate an employee birth year from user input, Excel/CSV cell, or date string.
 * Accepts:
 *  - 4-digit year (e.g. 1988, "1988", "1988.0", "١٩٨٨")
 *  - ISO date or timestamp (e.g. "1988-04-12", "1988-04-12T00:00:00Z")
 *  - European / Algerian date (e.g. "12/04/1988", "12-04-1988", "12.04.1988", "12/04/1988 00:00")
 *  - JS Date objects & numeric Excel date serials (e.g. 32143)
 * Validates range [1940, currentYear - 16].
 */
export function parseAndValidateBirthYear(
  rawValue: unknown,
  referenceYear = new Date().getFullYear()
): BirthYearParseResult {
  if (rawValue === null || rawValue === undefined) {
    return { provided: false, valid: true };
  }

  const maxYear = getBirthYearMax(referenceYear);

  if (rawValue instanceof Date) {
    if (isNaN(rawValue.getTime())) {
      return { provided: false, valid: true };
    }
    const y = rawValue.getFullYear();
    if (y < BIRTH_YEAR_MIN || y > maxYear) {
      return {
        provided: true,
        valid: false,
        errorMessage: `Année de naissance hors plage (« ${y} ») : doit être comprise entre ${BIRTH_YEAR_MIN} et ${maxYear}.`,
      };
    }
    return { provided: true, valid: true, year: y };
  }

  // Handle numeric Excel date serials (e.g. 14611..45000) while preserving 4-digit years (1940..2100)
  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    const intVal = Math.floor(rawValue);
    if (intVal > 10000 && intVal < 65000) {
      const excelDate = new Date(Math.round((rawValue - 25569) * 86400 * 1000));
      if (!isNaN(excelDate.getTime())) {
        const y = excelDate.getUTCFullYear();
        if (y < BIRTH_YEAR_MIN || y > maxYear) {
          return {
            provided: true,
            valid: false,
            errorMessage: `Année de naissance hors plage (« ${y} ») : doit être comprise entre ${BIRTH_YEAR_MIN} et ${maxYear}.`,
          };
        }
        return { provided: true, valid: true, year: y };
      }
    }
  }

  const rawStr = normalizeBirthYearDigits(String(rawValue)).trim();
  const normalizedEmpty = rawStr
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

  if (!rawStr || MISSING_PLACEHOLDERS.has(normalizedEmpty)) {
    return { provided: false, valid: true };
  }

  let extractedYear: number | null = null;

  // Case 1: Pure 4-digit year (optionally with .0 from Excel float formatting)
  const pureYearMatch = rawStr.match(/^(\d{4})(?:[.,]0+)?$/);
  if (pureYearMatch) {
    extractedYear = parseInt(pureYearMatch[1], 10);
  } else {
    // Case 2: ISO date YYYY-MM-DD or YYYY/MM/DD (with optional time)
    const isoMatch = rawStr.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:\b|[T\s]|$)/);
    if (isoMatch) {
      const m = parseInt(isoMatch[2], 10);
      const d = parseInt(isoMatch[3], 10);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        extractedYear = parseInt(isoMatch[1], 10);
      }
    } else {
      // Case 3: DD/MM/YYYY, DD-MM-YYYY, or DD.MM.YYYY (with optional trailing time)
      const dmyMatch = rawStr.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[\sT].*)?$/);
      if (dmyMatch) {
        const d = parseInt(dmyMatch[1], 10);
        const m = parseInt(dmyMatch[2], 10);
        if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
          extractedYear = parseInt(dmyMatch[3], 10);
        }
      }
    }
  }

  if (extractedYear === null || !Number.isInteger(extractedYear)) {
    return {
      provided: true,
      valid: false,
      errorMessage: `Année de naissance invalide (« ${rawStr} ») : format attendu AAAA entre ${BIRTH_YEAR_MIN} et ${maxYear}.`,
    };
  }

  if (extractedYear < BIRTH_YEAR_MIN || extractedYear > maxYear) {
    return {
      provided: true,
      valid: false,
      errorMessage: `Année de naissance hors plage (« ${extractedYear} ») : doit être comprise entre ${BIRTH_YEAR_MIN} et ${maxYear}.`,
    };
  }

  return {
    provided: true,
    valid: true,
    year: extractedYear,
  };
}

/**
 * Safely extract birth year from a raw database row checking annee_naissance first,
 * then falling back to date_naissance even when annee_naissance is "", 0, or placeholder.
 */
export function extractBirthYearFromRow(row?: Record<string, unknown> | null): number | undefined {
  if (!row || typeof row !== 'object') return undefined;
  const primary = parseAndValidateBirthYear(row.annee_naissance);
  if (primary.provided && primary.valid && primary.year !== undefined) {
    return primary.year;
  }
  const secondary = parseAndValidateBirthYear(row.date_naissance);
  if (secondary.provided && secondary.valid && secondary.year !== undefined) {
    return secondary.year;
  }
  return undefined;
}

/**
 * Extract normalized birth year from an Employee object.
 */
export function getEmployeeBirthYear(
  emp?: Pick<Employee, 'anneeNaissance' | 'dateNaissance'> | null
): number | undefined {
  if (!emp) return undefined;
  if (typeof emp.anneeNaissance === 'number' && Number.isInteger(emp.anneeNaissance)) {
    const check = parseAndValidateBirthYear(emp.anneeNaissance);
    if (check.valid && check.year) return check.year;
  }
  if (emp.dateNaissance) {
    const check = parseAndValidateBirthYear(emp.dateNaissance);
    if (check.valid && check.year) return check.year;
  }
  return undefined;
}

export function formatBirthYearDisplay(year?: number): string {
  return year !== undefined ? String(year) : 'Non renseignée';
}

// Local browser fallback mirror so birth years persist seamlessly even before running the optional SQL column migration
const LOCAL_BIRTH_YEARS_STORAGE_KEY = 'tosyali_employee_birth_years_v1';

export function loadLocalBirthYearsMap(): Map<string, number> {
  const map = new Map<string, number>();
  if (typeof window === 'undefined' || !window.localStorage) return map;
  try {
    const raw = window.localStorage.getItem(LOCAL_BIRTH_YEARS_STORAGE_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        const res = parseAndValidateBirthYear(v);
        if (res.valid && res.year) {
          map.set(k.trim().toUpperCase(), res.year);
        }
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return map;
}

export function saveLocalBirthYear(badge: string, year?: number): void {
  if (typeof window === 'undefined' || !window.localStorage || !badge) return;
  try {
    const key = badge.trim().toUpperCase();
    const map = loadLocalBirthYearsMap();
    if (year !== undefined) {
      map.set(key, year);
    } else {
      map.delete(key);
    }
    const obj: Record<string, number> = {};
    map.forEach((v, k) => {
      obj[k] = v;
    });
    window.localStorage.setItem(LOCAL_BIRTH_YEARS_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // Ignore quota errors
  }
}

export function saveLocalBirthYearsBatch(entries: { badge: string; year?: number }[]): void {
  if (typeof window === 'undefined' || !window.localStorage || entries.length === 0) return;
  try {
    const map = loadLocalBirthYearsMap();
    for (const entry of entries) {
      if (!entry.badge) continue;
      const key = entry.badge.trim().toUpperCase();
      if (entry.year !== undefined) {
        map.set(key, entry.year);
      } else {
        map.delete(key);
      }
    }
    const obj: Record<string, number> = {};
    map.forEach((v, k) => {
      obj[k] = v;
    });
    window.localStorage.setItem(LOCAL_BIRTH_YEARS_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // Ignore quota errors
  }
}
