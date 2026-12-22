import * as XLSX from 'xlsx';
import { Employee, LocationDataSource, Repere } from '../types';
import { SITE_TOSYALI } from '../config/site';
import { autoDetermineLocation, parseCoordinates, geocodeEmployee, calculateHaversineDistanceM } from './geo';
import { downloadFile, sanitizeCsvCell } from './export';
import { normalizeLocationDataSource } from './gpsPrecision';
import {
  parseAndValidateBirthYear,
  getEmployeeBirthYear,
  formatBirthYearDisplay,
} from './birthYear';

export type EmployeeImportFieldKey =
  | 'nom'
  | 'anneeNaissance'
  | 'telephone'
  | 'groupeId'
  | 'adresse'
  | 'commune'
  | 'daira'
  | 'wilaya'
  | 'gps'
  | 'modeRamassage'
  | 'sourceLocalisation';

export interface EmployeeFieldConflict {
  id: string;
  badge: string;
  employeeName: string;
  field: EmployeeImportFieldKey;
  fieldLabel: string;
  oldValueDisplay: string;
  newValueDisplay: string;
  newRawValue: any;
  gpsDeltaM?: number;
}

export interface ParsedEmployeeItem {
  rowNumber?: number;
  badge: string;
  nom: string;
  anneeNaissance?: number;
  birthYearWarning?: string;
  telephone?: string;
  groupeId: string;
  wilaya: string;
  daira: string;
  commune: string;
  region: string;
  adresse: string;
  gps?: { lat: number; lng: number };
  hasGps: boolean;
  sourceLocalisation?: LocationDataSource;
  modeRamassage: 'repere' | 'domicile';
  actif: boolean;
  status: 'nouveau' | 'mise_a_jour' | 'invalide';
  validationMessage?: string;
  /** Snapshots & diff flags when employee already exists in DB */
  existingAdresse?: string;
  existingCommune?: string;
  existingDaira?: string;
  existingWilaya?: string;
  existingGps?: { lat: number; lng: number };
  addressChanged?: boolean;
  gpsChanged?: boolean;
  gpsDeltaM?: number;
  hasAddressOrGpsConflict?: boolean;
  /** Granular field-level conflicts detected on existing employee */
  conflicts?: EmployeeFieldConflict[];
  hasConflict?: boolean;
  /** True when commune, daira, or wilaya were missing and auto-filled from GPS */
  autoFilledLocalityFromGps?: boolean;
  autoFilledFields?: ('commune' | 'daira' | 'wilaya')[];
  /** GPS-deduced locality when file supplied new GPS without explicit locality */
  gpsDeducedLocality?: {
    commune: string;
    daira: string;
    wilaya: string;
    region: string;
  };
}

export interface ParsedRepereItem {
  nom: string;
  commune: string;
  wilaya: string;
  daira: string;
  region: string;
  adresse: string;
  gps: { lat: number; lng: number };
  capaciteAttente: number;
  rayonMarcheM: number;
  type: string;
  status: 'nouveau' | 'mise_a_jour' | 'invalide';
  validationMessage?: string;
}

/**
 * Normalize header label for fuzzy matching (lowercase, no accents, no separators)
 */
function cleanHeader(header: string): string {
  return String(header || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Normalize free-text address/locality values for reliable equality comparison
 */
function normalizeCompareText(value?: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Normalize phone numbers for comparison (digits-only when digits exist)
 */
function normalizePhoneCompare(value?: string): string {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.length > 0) return digits;
  return normalizeCompareText(value);
}

/**
 * Detect empty or placeholder strings (e.g. "", "-", "N/A", "Inconnu")
 * so empty fields preserve existing data and GPS can auto-populate missing locality.
 */
function isMissingLocalityValue(value?: string): boolean {
  const cleaned = normalizeCompareText(value);
  if (!cleaned) return true;
  const placeholders = new Set([
    'na',
    'n a',
    'null',
    'none',
    'undefined',
    'inconnu',
    'inconnue',
    'non renseigne',
    'non renseignee',
    'non defini',
    'non definie',
    'aucun',
    'aucune',
    'vide',
    '0',
  ]);
  return placeholders.has(cleaned);
}

function formatGpsDisplay(coords?: { lat: number; lng: number }): string {
  if (!coords) return 'Sans GPS';
  return `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`;
}

function formatModeDisplay(mode?: 'repere' | 'domicile'): string {
  if (mode === 'domicile') return 'Domicile';
  if (mode === 'repere') return 'Repère partagé';
  return '—';
}

/**
 * Flexible extraction of Coordinates from string or numbers
 */
function extractCoords(
  val1?: any,
  val2?: any
): { lat: number; lng: number } | undefined {
  if (val1 !== undefined && val2 !== undefined && val2 !== '') {
    const lat = typeof val1 === 'number' ? val1 : parseFloat(String(val1).replace(',', '.').trim());
    const lng = typeof val2 === 'number' ? val2 : parseFloat(String(val2).replace(',', '.').trim());
    if (!isNaN(lat) && !isNaN(lng) && lat >= 33 && lat <= 38 && lng >= -3 && lng <= 3) {
      return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
    }
  }

  if (val1) {
    const parsed = parseCoordinates(String(val1));
    if (parsed) return parsed;
  }

  return undefined;
}

/**
 * Read a File as ArrayBuffer or UTF-8 text with real progress reporting via FileReader.
 */
function readFileWithProgress(
  file: File,
  mode: 'arrayBuffer' | 'text',
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal
): Promise<ArrayBuffer | string> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Analyse annulée par l’utilisateur.', 'AbortError'));
      return;
    }

    const reader = new FileReader();

    const handleAbort = () => {
      try {
        reader.abort();
      } catch {
        // ignore abort errors
      }
      reject(new DOMException('Analyse annulée par l’utilisateur.', 'AbortError'));
    };

    if (signal) {
      signal.addEventListener('abort', handleAbort, { once: true });
    }

    const cleanup = () => {
      if (signal) {
        signal.removeEventListener('abort', handleAbort);
      }
    };

    reader.onprogress = (event) => {
      if (onProgress && event.lengthComputable) {
        onProgress(event.loaded, event.total);
      }
    };

    reader.onerror = () => {
      cleanup();
      reject(new Error('Impossible de lire le fichier sélectionné.'));
    };

    reader.onabort = () => {
      cleanup();
      reject(new DOMException('Analyse annulée par l’utilisateur.', 'AbortError'));
    };

    reader.onload = () => {
      cleanup();
      if (onProgress) {
        onProgress(file.size || 1, file.size || 1);
      }
      resolve(reader.result as ArrayBuffer | string);
    };

    if (mode === 'arrayBuffer') {
      reader.readAsArrayBuffer(file);
    } else {
      reader.readAsText(file, 'utf-8');
    }
  });
}

export interface ParseFileProgress {
  stage: 'reading' | 'parsing';
  /** 0 to 100 within the file-parsing phase */
  percent: number;
  label: string;
}

/**
 * Parse any uploaded File (Excel .xlsx, .xls or text .csv, .tsv, .txt) into a 2D matrix of strings.
 * Optionally reports reading/decoding progress and supports cancellation via AbortSignal.
 */
export async function parseFileToMatrix(
  file: File,
  options?: {
    onProgress?: (progress: ParseFileProgress) => void;
    signal?: AbortSignal;
  }
): Promise<string[][]> {
  const extension = file.name.split('.').pop()?.toLowerCase();
  const onProgress = options?.onProgress;
  const signal = options?.signal;

  const yieldToMain = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  if (extension === 'xlsx' || extension === 'xls') {
    onProgress?.({ stage: 'reading', percent: 5, label: 'Lecture du fichier Excel...' });
    const buffer = (await readFileWithProgress(
      file,
      'arrayBuffer',
      (loaded, total) => {
        const ratio = total > 0 ? loaded / total : 1;
        onProgress?.({
          stage: 'reading',
          percent: Math.min(55, Math.round(5 + ratio * 50)),
          label: 'Lecture du fichier Excel...',
        });
      },
      signal
    )) as ArrayBuffer;

    if (signal?.aborted) {
      throw new DOMException('Analyse annulée par l’utilisateur.', 'AbortError');
    }

    onProgress?.({ stage: 'parsing', percent: 65, label: 'Décodage du classeur Excel...' });
    await yieldToMain();

    const workbook = XLSX.read(buffer, { type: 'array' });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) return [];

    onProgress?.({ stage: 'parsing', percent: 85, label: `Extraction de la feuille « ${firstSheetName} »...` });
    await yieldToMain();

    if (signal?.aborted) {
      throw new DOMException('Analyse annulée par l’utilisateur.', 'AbortError');
    }

    const worksheet = workbook.Sheets[firstSheetName];
    const data: string[][] = XLSX.utils.sheet_to_json(worksheet, {
      header: 1,
      raw: false,
      defval: '',
    });
    const filtered = data.filter((row) => row.some((cell) => String(cell).trim() !== ''));
    onProgress?.({ stage: 'parsing', percent: 100, label: 'Fichier Excel décodé.' });
    return filtered;
  }

  // Text formats: CSV, TSV, TXT
  onProgress?.({ stage: 'reading', percent: 5, label: 'Lecture du fichier texte / CSV...' });
  const text = (await readFileWithProgress(
    file,
    'text',
    (loaded, total) => {
      const ratio = total > 0 ? loaded / total : 1;
      onProgress?.({
        stage: 'reading',
        percent: Math.min(60, Math.round(5 + ratio * 55)),
        label: 'Lecture du fichier texte / CSV...',
      });
    },
    signal
  )) as string;

  if (signal?.aborted) {
    throw new DOMException('Analyse annulée par l’utilisateur.', 'AbortError');
  }

  onProgress?.({ stage: 'parsing', percent: 75, label: 'Découpage des lignes et colonnes CSV...' });
  await yieldToMain();

  const matrix = parseTextToMatrix(text);
  onProgress?.({ stage: 'parsing', percent: 100, label: 'Fichier CSV décodé.' });
  return matrix;
}

/**
 * Parse raw text into a 2D matrix of strings
 */
export function parseTextToMatrix(text: string): string[][] {
  const cleanedText = text.replace(/^\uFEFF/, '');
  const lines = cleanedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return [];

  // Detect delimiter
  const firstLine = lines[0];
  let delimiter = ',';
  if (firstLine.includes(';') && (firstLine.split(';').length > firstLine.split(',').length)) {
    delimiter = ';';
  } else if (firstLine.includes('\t')) {
    delimiter = '\t';
  } else if (firstLine.includes('|')) {
    delimiter = '|';
  }

  return lines.map((line) => {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') {
        if (inQuotes && line[i + 1] === '"') {
          // RFC 4180 escaped quote ""
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === delimiter && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    result.push(current.trim());
    return result;
  });
}

function inferRegionFromWilaya(wilaya: string): string {
  const w = (wilaya || '').toLowerCase();
  if (w.includes('mostaganem')) return 'Mostaganem Littoral';
  if (w.includes('mascara')) return 'Mascara Plaine';
  if (w.includes('relizane')) return 'Relizane Ouest';
  if (w.includes('bel abbes') || w.includes('bel abbès')) return 'Sidi Bel Abbès';
  if (w.includes('temouchen') || w.includes('témouchen')) return 'Ain Témouchent';
  return 'Oran Est';
}

/**
 * Process raw 2D matrix into structured employee import items.
 * Rules:
 * 1. Matricule (badge) is the ONLY strictly required field. Rows without matricule are flagged invalid & ignored.
 * 2. Empty/blank fields on existing employees preserve the existing database values intact.
 * 3. Any non-empty field differing from the existing database value generates a granular EmployeeFieldConflict.
 */
export interface EmployeeImportAnalysisResult {
  items: ParsedEmployeeItem[];
  allConflicts: EmployeeFieldConflict[];
  createdCount: number;
  updatedCount: number;
  invalidCount: number;
  conflictCount: number;
  totalFieldConflicts: number;
  diffAddressCount: number;
  diffGpsCount: number;
  unchangedCount: number;
  autoFilledFromGpsCount: number;
  invalidBirthYearCount: number;
}

export interface ImportAnalysisProgress {
  processedRows: number;
  totalRows: number;
  /** 0 to 100 within the row-analysis phase */
  percent: number;
  createdCount: number;
  conflictCount: number;
  totalFieldConflicts: number;
  invalidCount: number;
}

function emptyEmployeeImportResult(): EmployeeImportAnalysisResult {
  return {
    items: [],
    allConflicts: [],
    createdCount: 0,
    updatedCount: 0,
    invalidCount: 0,
    conflictCount: 0,
    totalFieldConflicts: 0,
    diffAddressCount: 0,
    diffGpsCount: 0,
    unchangedCount: 0,
    autoFilledFromGpsCount: 0,
    invalidBirthYearCount: 0,
  };
}

function createEmployeeImportProcessor(
  matrix: string[][],
  existingEmployees: Employee[]
) {
  const rawHeaders = matrix[0];
  const headers = rawHeaders.map(cleanHeader);

  // Column matching
  const idxBadge = headers.findIndex((h) => h.includes('badge') || h.includes('matricule') || h === 'id' || h === 'code');
  const idxNom = headers.findIndex((h) => (h.includes('nom') && !h.includes('prenom')) || h === 'name' || h === 'fullname');
  const idxPrenom = headers.findIndex((h) => h.includes('prenom') || h.includes('firstname'));
  const idxBirthYear = headers.findIndex(
    (h) =>
      h.includes('naissance') ||
      h.includes('birth') ||
      h === 'dob' ||
      h.includes('anneenaiss') ||
      h === 'annee' ||
      h === 'annais'
  );
  const idxPhone = headers.findIndex((h) => h.includes('tel') || h.includes('phone') || h.includes('mobile'));
  const idxGroupe = headers.findIndex((h) => h.includes('groupe') || h.includes('service') || h.includes('equipe') || h === 'group');
  const idxAdresse = headers.findIndex((h) => h.includes('adresse') || h.includes('address') || h.includes('rue') || h.includes('lieu'));
  const idxWilaya = headers.findIndex((h) => h.includes('wilaya') || h.includes('province'));
  const idxDaira = headers.findIndex((h) => h.includes('daira') || h.includes('district'));
  const idxCommune = headers.findIndex((h) => h.includes('commune') || h.includes('ville') || h.includes('city'));
  const idxGps = headers.findIndex((h) => h.includes('gps') || h.includes('coord') || h === 'position');
  const idxLat = headers.findIndex((h) => h === 'lat' || h.includes('latitude'));
  const idxLng = headers.findIndex((h) => h === 'lng' || h === 'lon' || h.includes('longitude'));
  const idxMode = headers.findIndex((h) => h.includes('mode') || h.includes('ramassage'));
  const idxSourceLoc = headers.findIndex(
    (h) =>
      h.includes('sourcelocalisation') ||
      h.includes('typedesaisi') ||
      h.includes('typedesaisie') ||
      h.includes('sourcedonnees') ||
      h === 'source'
  );

  const existingMap = new Map<string, Employee>();
  existingEmployees.forEach((e) => {
    existingMap.set(e.badge.trim().toUpperCase(), e);
  });

  const items: ParsedEmployeeItem[] = [];
  const allConflicts: EmployeeFieldConflict[] = [];
  let createdCount = 0;
  let updatedCount = 0;
  let invalidCount = 0;
  let conflictCount = 0;
  let diffAddressCount = 0;
  let diffGpsCount = 0;
  let unchangedCount = 0;
  let autoFilledFromGpsCount = 0;
  let invalidBirthYearCount = 0;

  const processRange = (startIdx: number, endIdx: number) => {
    const safeEnd = Math.min(endIdx, matrix.length);
    for (let i = startIdx; i < safeEnd; i++) {
    const row = matrix[i];
    if (row.length === 0 || !row.some((cell) => String(cell || '').trim() !== '')) continue;

    const rowNumber = i + 1;
    const rawBadge = idxBadge >= 0 ? String(row[idxBadge] || '').trim() : '';
    let rawNom = idxNom >= 0 ? String(row[idxNom] || '').trim() : '';
    const rawPrenom = idxPrenom >= 0 ? String(row[idxPrenom] || '').trim() : '';

    if (rawPrenom && rawNom && !rawNom.toLowerCase().includes(rawPrenom.toLowerCase())) {
      rawNom = `${rawPrenom} ${rawNom}`;
    } else if (rawPrenom && !rawNom) {
      rawNom = rawPrenom;
    }

    // Rule 1: Matricule is the ONLY strictly mandatory field
    if (!rawBadge) {
      items.push({
        rowNumber,
        badge: `LIGNE-${rowNumber}`,
        nom: rawNom || '—',
        groupeId: '—',
        wilaya: '—',
        daira: '—',
        commune: '—',
        region: '—',
        adresse: '—',
        hasGps: false,
        modeRamassage: 'repere',
        actif: true,
        status: 'invalide',
        validationMessage: `Ligne ${rowNumber} ignorée : Matricule obligatoire manquant`,
      });
      invalidCount++;
      continue;
    }

    const badge = rawBadge.toUpperCase();
    const existing = existingMap.get(badge);

    // Extract coordinates (only if present in file)
    let coords: { lat: number; lng: number } | undefined = undefined;
    if (idxLat >= 0 && idxLng >= 0) {
      coords = extractCoords(row[idxLat], row[idxLng]);
    }
    if (!coords && idxGps >= 0) {
      coords = extractCoords(row[idxGps]);
    }

    // Extract raw optional fields from file (empty / placeholder => treated as omitted)
    const birthYearRes =
      idxBirthYear >= 0
        ? parseAndValidateBirthYear(row[idxBirthYear])
        : { provided: false, valid: true };
    const birthYearWarning =
      birthYearRes.provided && !birthYearRes.valid ? birthYearRes.errorMessage : undefined;
    if (birthYearWarning) {
      invalidBirthYearCount++;
    }

    const rawPhoneCandidate = idxPhone >= 0 ? String(row[idxPhone] || '').trim() : '';
    const rawPhone = isMissingLocalityValue(rawPhoneCandidate) ? '' : rawPhoneCandidate;

    const rawGroupeCandidate = idxGroupe >= 0 ? String(row[idxGroupe] || '').trim().toUpperCase() : '';
    const rawGroupe = ['G1', 'G2', 'G3', 'G4', 'ADM'].includes(rawGroupeCandidate) ? rawGroupeCandidate : '';

    const rawWilayaCandidate = idxWilaya >= 0 ? String(row[idxWilaya] || '').trim() : '';
    const rawCommuneCandidate = idxCommune >= 0 ? String(row[idxCommune] || '').trim() : '';
    const rawDairaCandidate = idxDaira >= 0 ? String(row[idxDaira] || '').trim() : '';
    const rawAdresseCandidate = idxAdresse >= 0 ? String(row[idxAdresse] || '').trim() : '';

    const rawWilaya = isMissingLocalityValue(rawWilayaCandidate) ? '' : rawWilayaCandidate;
    const rawCommune = isMissingLocalityValue(rawCommuneCandidate) ? '' : rawCommuneCandidate;
    const rawDaira = isMissingLocalityValue(rawDairaCandidate) ? '' : rawDairaCandidate;
    const rawAdresse = isMissingLocalityValue(rawAdresseCandidate) ? '' : rawAdresseCandidate;

    const rawModeCandidate = idxMode >= 0 ? String(row[idxMode] || '').trim() : '';
    const parsedMode: 'repere' | 'domicile' | undefined = rawModeCandidate
      ? rawModeCandidate.toLowerCase().includes('domicile')
        ? 'domicile'
        : 'repere'
      : undefined;

    const rawSourceLocCandidate = idxSourceLoc >= 0 ? String(row[idxSourceLoc] || '').trim() : '';
    const parsedSourceLoc = rawSourceLocCandidate
      ? normalizeLocationDataSource(rawSourceLocCandidate)
      : undefined;

    const effectiveGps = coords || existing?.gps;
    const gpsLoc = effectiveGps ? autoDetermineLocation(effectiveGps) : null;
    const coordsOnlyLoc = coords ? autoDetermineLocation(coords) : null;

    if (existing) {
      // Rule 2 & 3: Existing employee -> preserve all empty fields, detect conflicts on all non-empty differing fields
      const conflicts: EmployeeFieldConflict[] = [];
      const employeeDisplayName = existing.nom || rawNom || badge;

      // Check Nom & Prénom
      if (rawNom && normalizeCompareText(rawNom) !== normalizeCompareText(existing.nom)) {
        conflicts.push({
          id: `${badge}::nom`,
          badge,
          employeeName: employeeDisplayName,
          field: 'nom',
          fieldLabel: 'Nom & Prénom',
          oldValueDisplay: existing.nom || 'Non renseigné',
          newValueDisplay: rawNom,
          newRawValue: rawNom,
        });
      }

      // Check Année de naissance (only when valid in file; invalid values are rejected by control check)
      const existingBirthYear = getEmployeeBirthYear(existing);
      if (
        birthYearRes.provided &&
        birthYearRes.valid &&
        birthYearRes.year !== undefined &&
        birthYearRes.year !== existingBirthYear
      ) {
        conflicts.push({
          id: `${badge}::anneeNaissance`,
          badge,
          employeeName: employeeDisplayName,
          field: 'anneeNaissance',
          fieldLabel: 'Année de naissance',
          oldValueDisplay: formatBirthYearDisplay(existingBirthYear),
          newValueDisplay: String(birthYearRes.year),
          newRawValue: birthYearRes.year,
        });
      }

      // Check Téléphone
      if (rawPhone && normalizePhoneCompare(rawPhone) !== normalizePhoneCompare(existing.telephone)) {
        conflicts.push({
          id: `${badge}::telephone`,
          badge,
          employeeName: employeeDisplayName,
          field: 'telephone',
          fieldLabel: 'Téléphone',
          oldValueDisplay: existing.telephone || 'Non renseigné',
          newValueDisplay: rawPhone,
          newRawValue: rawPhone,
        });
      }

      // Check Groupe / Service
      if (rawGroupe && rawGroupe !== (existing.groupeId || '').trim().toUpperCase()) {
        conflicts.push({
          id: `${badge}::groupeId`,
          badge,
          employeeName: employeeDisplayName,
          field: 'groupeId',
          fieldLabel: 'Groupe / Service',
          oldValueDisplay: existing.groupeId || 'Non renseigné',
          newValueDisplay: rawGroupe,
          newRawValue: rawGroupe,
        });
      }

      // Check Adresse
      const adresseFieldChanged = Boolean(
        rawAdresse && normalizeCompareText(rawAdresse) !== normalizeCompareText(existing.adresse)
      );
      if (adresseFieldChanged) {
        conflicts.push({
          id: `${badge}::adresse`,
          badge,
          employeeName: employeeDisplayName,
          field: 'adresse',
          fieldLabel: 'Adresse',
          oldValueDisplay: existing.adresse || 'Non renseignée',
          newValueDisplay: rawAdresse,
          newRawValue: rawAdresse,
        });
      }

      // Check Commune
      const communeFieldChanged = Boolean(
        rawCommune && normalizeCompareText(rawCommune) !== normalizeCompareText(existing.commune)
      );
      if (communeFieldChanged) {
        conflicts.push({
          id: `${badge}::commune`,
          badge,
          employeeName: employeeDisplayName,
          field: 'commune',
          fieldLabel: 'Commune',
          oldValueDisplay: existing.commune || 'Non renseignée',
          newValueDisplay: rawCommune,
          newRawValue: rawCommune,
        });
      }

      // Check Daïra
      const dairaFieldChanged = Boolean(
        rawDaira && normalizeCompareText(rawDaira) !== normalizeCompareText(existing.daira)
      );
      if (dairaFieldChanged) {
        conflicts.push({
          id: `${badge}::daira`,
          badge,
          employeeName: employeeDisplayName,
          field: 'daira',
          fieldLabel: 'Daïra',
          oldValueDisplay: existing.daira || 'Non renseignée',
          newValueDisplay: rawDaira,
          newRawValue: rawDaira,
        });
      }

      // Check Wilaya
      const wilayaFieldChanged = Boolean(
        rawWilaya && normalizeCompareText(rawWilaya) !== normalizeCompareText(existing.wilaya)
      );
      if (wilayaFieldChanged) {
        conflicts.push({
          id: `${badge}::wilaya`,
          badge,
          employeeName: employeeDisplayName,
          field: 'wilaya',
          fieldLabel: 'Wilaya',
          oldValueDisplay: existing.wilaya || 'Non renseignée',
          newValueDisplay: rawWilaya,
          newRawValue: rawWilaya,
        });
      }

      // Check GPS
      const gpsChanged = Boolean(
        coords &&
          (!existing.gps ||
            Math.abs(existing.gps.lat - coords.lat) > 0.00001 ||
            Math.abs(existing.gps.lng - coords.lng) > 0.00001)
      );
      const gpsDeltaM =
        coords && existing.gps
          ? Math.round(calculateHaversineDistanceM(existing.gps, coords))
          : undefined;
      if (gpsChanged && coords) {
        conflicts.push({
          id: `${badge}::gps`,
          badge,
          employeeName: employeeDisplayName,
          field: 'gps',
          fieldLabel: 'Coordonnées GPS',
          oldValueDisplay: formatGpsDisplay(existing.gps),
          newValueDisplay: formatGpsDisplay(coords),
          newRawValue: coords,
          gpsDeltaM,
        });
      }

      // Check Mode de ramassage
      if (parsedMode && parsedMode !== existing.modeRamassage) {
        conflicts.push({
          id: `${badge}::modeRamassage`,
          badge,
          employeeName: employeeDisplayName,
          field: 'modeRamassage',
          fieldLabel: 'Mode de ramassage',
          oldValueDisplay: formatModeDisplay(existing.modeRamassage),
          newValueDisplay: formatModeDisplay(parsedMode),
          newRawValue: parsedMode,
        });
      }

      // Check Source de localisation
      if (parsedSourceLoc && parsedSourceLoc !== (existing.sourceLocalisation || 'Dossier')) {
        conflicts.push({
          id: `${badge}::sourceLocalisation`,
          badge,
          employeeName: employeeDisplayName,
          field: 'sourceLocalisation',
          fieldLabel: 'Source localisation',
          oldValueDisplay: existing.sourceLocalisation || 'Dossier',
          newValueDisplay: parsedSourceLoc,
          newRawValue: parsedSourceLoc,
        });
      }

      // Auto-fill from GPS ONLY for locality fields that are missing in BOTH file AND existing DB
      const autoFilledFields: ('commune' | 'daira' | 'wilaya')[] = [];
      let wilaya = rawWilaya || existing.wilaya || '';
      if (!rawWilaya && isMissingLocalityValue(existing.wilaya) && gpsLoc?.wilaya) {
        wilaya = gpsLoc.wilaya;
        autoFilledFields.push('wilaya');
      }
      if (!wilaya) wilaya = 'Oran';

      let commune = rawCommune || existing.commune || '';
      if (!rawCommune && isMissingLocalityValue(existing.commune) && gpsLoc?.commune) {
        commune = gpsLoc.commune;
        autoFilledFields.push('commune');
      }
      if (!commune) commune = 'Bethioua';

      let daira = rawDaira || existing.daira || '';
      if (!rawDaira && isMissingLocalityValue(existing.daira) && gpsLoc?.daira) {
        daira = gpsLoc.daira;
        autoFilledFields.push('daira');
      }
      if (!daira) daira = commune;

      const autoFilledLocalityFromGps = autoFilledFields.length > 0;
      if (autoFilledLocalityFromGps) {
        autoFilledFromGpsCount++;
      }

      const addressChanged = adresseFieldChanged || communeFieldChanged || dairaFieldChanged || wilayaFieldChanged;
      const hasAddressOrGpsConflict = addressChanged || gpsChanged;
      const hasConflict = conflicts.length > 0;

      if (addressChanged) diffAddressCount++;
      if (gpsChanged) diffGpsCount++;
      if (hasConflict) {
        conflictCount++;
        allConflicts.push(...conflicts);
      } else {
        unchangedCount++;
      }

      const autoFillLabels = autoFilledFields.map((f) =>
        f === 'commune' ? 'Commune' : f === 'daira' ? 'Daïra' : 'Wilaya'
      );
      const autoFillNote = autoFilledLocalityFromGps
        ? `${autoFillLabels.join('/')} complété(es) via GPS`
        : '';

      let validationMessage = autoFillNote
        ? `Existant (champs vides conservés) — ${autoFillNote}`
        : 'Existant : aucune différence (données conservées)';
      if (hasConflict) {
        const fieldNames = conflicts.map((c) => c.fieldLabel).join(', ');
        validationMessage = `${conflicts.length} conflit(s) à valider : ${fieldNames}`;
      }
      if (birthYearWarning) {
        validationMessage = `${validationMessage} · ⚠️ ${birthYearWarning}`;
      }

      const previewAdresse = rawAdresse || existing.adresse || `${commune}, ${wilaya}`;
      const previewRegion =
        autoFilledLocalityFromGps && gpsLoc?.region
          ? gpsLoc.region
          : existing.region || gpsLoc?.region || inferRegionFromWilaya(wilaya);

      items.push({
        rowNumber,
        badge,
        nom: rawNom || existing.nom,
        anneeNaissance:
          birthYearRes.provided && birthYearRes.valid
            ? birthYearRes.year
            : getEmployeeBirthYear(existing),
        birthYearWarning,
        telephone: rawPhone || existing.telephone,
        groupeId: rawGroupe || existing.groupeId || 'G1',
        wilaya,
        daira,
        commune,
        region: previewRegion,
        adresse: previewAdresse,
        gps: coords || existing.gps,
        hasGps: Boolean(coords || existing.gps),
        sourceLocalisation: parsedSourceLoc || existing.sourceLocalisation || 'Dossier',
        modeRamassage: parsedMode || existing.modeRamassage || 'repere',
        actif: existing.actif !== false,
        status: 'mise_a_jour',
        validationMessage,
        existingAdresse: existing.adresse,
        existingCommune: existing.commune,
        existingDaira: existing.daira,
        existingWilaya: existing.wilaya,
        existingGps: existing.gps,
        addressChanged,
        gpsChanged,
        gpsDeltaM,
        hasAddressOrGpsConflict,
        conflicts,
        hasConflict,
        autoFilledLocalityFromGps,
        autoFilledFields,
        gpsDeducedLocality: coordsOnlyLoc
          ? {
              commune: coordsOnlyLoc.commune,
              daira: coordsOnlyLoc.daira,
              wilaya: coordsOnlyLoc.wilaya,
              region: coordsOnlyLoc.region,
            }
          : undefined,
      });
      updatedCount++;
    } else {
      // New employee: auto-created without blocking (Matricule alone is sufficient; missing locality auto-filled via GPS if available)
      const autoFilledFields: ('commune' | 'daira' | 'wilaya')[] = [];

      let wilaya = rawWilaya;
      if (!wilaya && gpsLoc?.wilaya) {
        wilaya = gpsLoc.wilaya;
        autoFilledFields.push('wilaya');
      }
      if (!wilaya) wilaya = 'Oran';

      let commune = rawCommune;
      if (!commune && gpsLoc?.commune) {
        commune = gpsLoc.commune;
        autoFilledFields.push('commune');
      }
      if (!commune) commune = 'Bethioua';

      let daira = rawDaira;
      if (!daira && gpsLoc?.daira) {
        daira = gpsLoc.daira;
        autoFilledFields.push('daira');
      }
      if (!daira) daira = commune;

      const autoFilledLocalityFromGps = autoFilledFields.length > 0;
      if (autoFilledLocalityFromGps) {
        autoFilledFromGpsCount++;
      }

      const adresse = rawAdresse || `${commune}, ${wilaya}`;
      const region = gpsLoc?.region || inferRegionFromWilaya(wilaya);

      const autoFillLabels = autoFilledFields.map((f) =>
        f === 'commune' ? 'Commune' : f === 'daira' ? 'Daïra' : 'Wilaya'
      );
      const autoFillNote = autoFilledLocalityFromGps
        ? `${autoFillLabels.join('/')} auto-rempli(es) via GPS`
        : '';

      let newValidationMessage = autoFillNote
        ? `Nouveau collaborateur (ajout auto) — ${autoFillNote}`
        : 'Nouveau collaborateur (ajout automatique)';
      if (birthYearWarning) {
        newValidationMessage = `${newValidationMessage} · ⚠️ ${birthYearWarning}`;
      }

      items.push({
        rowNumber,
        badge,
        nom: rawNom || `Collaborateur ${badge}`,
        anneeNaissance: birthYearRes.provided && birthYearRes.valid ? birthYearRes.year : undefined,
        birthYearWarning,
        telephone: rawPhone || undefined,
        groupeId: rawGroupe || 'G1',
        wilaya,
        daira,
        commune,
        region,
        adresse,
        gps: coords,
        hasGps: Boolean(coords),
        sourceLocalisation: parsedSourceLoc || 'Dossier',
        modeRamassage: parsedMode || 'repere',
        actif: true,
        status: 'nouveau',
        validationMessage: newValidationMessage,
        autoFilledLocalityFromGps,
        autoFilledFields,
        conflicts: [],
        hasConflict: false,
      });
      createdCount++;
    }
    }
  };

  return {
    totalRows: Math.max(0, matrix.length - 1),
    processRange,
    getSnapshot: (processedRows: number): ImportAnalysisProgress => {
      const totalRows = Math.max(1, matrix.length - 1);
      return {
        processedRows: Math.min(processedRows, matrix.length - 1),
        totalRows: matrix.length - 1,
        percent: Math.min(100, Math.round((processedRows / totalRows) * 100)),
        createdCount,
        conflictCount,
        totalFieldConflicts: allConflicts.length,
        invalidCount,
      };
    },
    getResult: (): EmployeeImportAnalysisResult => ({
      items,
      allConflicts,
      createdCount,
      updatedCount,
      invalidCount,
      conflictCount,
      totalFieldConflicts: allConflicts.length,
      diffAddressCount,
      diffGpsCount,
      unchangedCount,
      autoFilledFromGpsCount,
      invalidBirthYearCount,
    }),
  };
}

/**
 * Process raw 2D matrix into structured employee import items (synchronous).
 * Rules:
 * 1. Matricule (badge) is the ONLY strictly required field. Rows without matricule are flagged invalid & ignored.
 * 2. Empty/blank fields on existing employees preserve the existing database values intact.
 * 3. Any non-empty field differing from the existing database value generates a granular EmployeeFieldConflict.
 */
export function processEmployeeImportMatrix(
  matrix: string[][],
  existingEmployees: Employee[]
): EmployeeImportAnalysisResult {
  if (matrix.length < 2) {
    return emptyEmployeeImportResult();
  }
  const processor = createEmployeeImportProcessor(matrix, existingEmployees);
  processor.processRange(1, matrix.length);
  return processor.getResult();
}

/**
 * Non-blocking chunked version of processEmployeeImportMatrix that yields to the UI thread
 * so progress bars animate smoothly while analyzing large CSV/Excel files (thousands of rows).
 */
export async function processEmployeeImportMatrixAsync(
  matrix: string[][],
  existingEmployees: Employee[],
  options?: {
    chunkSize?: number;
    signal?: AbortSignal;
    onProgress?: (progress: ImportAnalysisProgress) => void;
  }
): Promise<EmployeeImportAnalysisResult> {
  if (matrix.length < 2) {
    return emptyEmployeeImportResult();
  }

  const chunkSize = Math.max(25, options?.chunkSize ?? 150);
  const signal = options?.signal;
  const onProgress = options?.onProgress;
  const processor = createEmployeeImportProcessor(matrix, existingEmployees);

  onProgress?.(processor.getSnapshot(0));

  for (let start = 1; start < matrix.length; start += chunkSize) {
    if (signal?.aborted) {
      throw new DOMException('Analyse annulée par l’utilisateur.', 'AbortError');
    }

    const end = Math.min(start + chunkSize, matrix.length);
    processor.processRange(start, end);
    onProgress?.(processor.getSnapshot(end - 1));

    // Yield to browser paint loop so the progress bar updates visibly
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }

  if (signal?.aborted) {
    throw new DOMException('Analyse annulée par l’utilisateur.', 'AbortError');
  }

  return processor.getResult();
}

/**
 * Pure resolution engine applying:
 * - Automatic creation of all new employees
 * - Automatic preservation of empty/blank fields on existing employees
 * - Selective application of ONLY the field-level conflicts approved by the user
 */
export function applyEmployeeImportWithResolutions(
  items: ParsedEmployeeItem[],
  existingEmployees: Employee[],
  acceptedConflictIds: Set<string>
): {
  employeesToUpsert: Employee[];
  createdCount: number;
  updatedEmployeesCount: number;
  appliedFieldChangesCount: number;
  ignoredConflictsCount: number;
  autoFilledGpsLocalityCount: number;
  skippedNoChangeCount: number;
} {
  const existingMap = new Map(
    existingEmployees.map((e) => [e.badge.trim().toUpperCase(), e])
  );

  const employeesToUpsert: Employee[] = [];
  let createdCount = 0;
  let updatedEmployeesCount = 0;
  let appliedFieldChangesCount = 0;
  let ignoredConflictsCount = 0;
  let autoFilledGpsLocalityCount = 0;
  let skippedNoChangeCount = 0;

  const validItems = items.filter((item) => item.status !== 'invalide');

  validItems.forEach((item, idx) => {
    const key = item.badge.trim().toUpperCase();
    const existing = existingMap.get(key);

    if (!existing) {
      createdCount++;
      if (item.autoFilledLocalityFromGps) {
        autoFilledGpsLocalityCount++;
      }
      employeesToUpsert.push({
        id: `emp-imp-${Date.now()}-${idx}`,
        badge: item.badge,
        nom: item.nom,
        telephone: item.telephone,
        anneeNaissance: item.anneeNaissance,
        dateNaissance: item.anneeNaissance ? `${item.anneeNaissance}-01-01` : undefined,
        adresse: item.adresse,
        wilaya: item.wilaya,
        daira: item.daira,
        commune: item.commune,
        region: item.region,
        gps: item.gps,
        hasGps: item.hasGps,
        gpsPrecision: item.gps ? 15 : undefined,
        gpsSource: item.gps ? 'import' : undefined,
        sourceLocalisation: item.sourceLocalisation || 'Dossier',
        gpsRevalidationRequise: true,
        modeRamassage: item.modeRamassage,
        groupeId: item.groupeId,
        actif: item.actif,
        dateEntree: new Date().toISOString().split('T')[0],
        consentementDonnees: true,
      });
      return;
    }

    // Start from existing employee verbatim so ALL empty or unaccepted fields stay 100% intact
    const nextEmp: Employee = { ...existing };
    let employeeModified = false;
    let acceptedGpsChange = false;
    let explicitCommuneAccepted = false;
    let explicitDairaAccepted = false;
    let explicitWilayaAccepted = false;

    const itemConflicts = item.conflicts || [];
    for (const conflict of itemConflicts) {
      if (!acceptedConflictIds.has(conflict.id)) {
        ignoredConflictsCount++;
        continue;
      }

      employeeModified = true;
      appliedFieldChangesCount++;

      switch (conflict.field) {
        case 'nom':
          nextEmp.nom = String(conflict.newRawValue);
          break;
        case 'anneeNaissance': {
          const parsedYear = Number(conflict.newRawValue);
          if (Number.isInteger(parsedYear)) {
            nextEmp.anneeNaissance = parsedYear;
            nextEmp.dateNaissance = `${parsedYear}-01-01`;
          }
          break;
        }
        case 'telephone':
          nextEmp.telephone = String(conflict.newRawValue);
          break;
        case 'groupeId':
          nextEmp.groupeId = String(conflict.newRawValue);
          break;
        case 'adresse':
          nextEmp.adresse = String(conflict.newRawValue);
          break;
        case 'commune':
          nextEmp.commune = String(conflict.newRawValue);
          explicitCommuneAccepted = true;
          break;
        case 'daira':
          nextEmp.daira = String(conflict.newRawValue);
          explicitDairaAccepted = true;
          break;
        case 'wilaya':
          nextEmp.wilaya = String(conflict.newRawValue);
          nextEmp.region = inferRegionFromWilaya(nextEmp.wilaya);
          explicitWilayaAccepted = true;
          break;
        case 'gps': {
          const newCoords = conflict.newRawValue as { lat: number; lng: number };
          nextEmp.gps = newCoords;
          nextEmp.hasGps = true;
          nextEmp.gpsSource = 'import';
          nextEmp.gpsPrecision = 15;
          acceptedGpsChange = true;
          if (conflict.gpsDeltaM === undefined || conflict.gpsDeltaM > 700) {
            nextEmp.repereId = undefined;
          }
          break;
        }
        case 'modeRamassage':
          nextEmp.modeRamassage = conflict.newRawValue as 'repere' | 'domicile';
          break;
        case 'sourceLocalisation':
          nextEmp.sourceLocalisation = conflict.newRawValue as LocationDataSource;
          break;
      }
    }

    // If user accepted a new GPS and file did NOT explicitly provide commune/daira/wilaya, fill any missing locality fields
    if (acceptedGpsChange && item.gpsDeducedLocality) {
      let enrichedFromAcceptedGps = false;
      if (!explicitCommuneAccepted && isMissingLocalityValue(existing.commune)) {
        nextEmp.commune = item.gpsDeducedLocality.commune;
        enrichedFromAcceptedGps = true;
      }
      if (!explicitDairaAccepted && isMissingLocalityValue(existing.daira)) {
        nextEmp.daira = item.gpsDeducedLocality.daira;
        enrichedFromAcceptedGps = true;
      }
      if (!explicitWilayaAccepted && isMissingLocalityValue(existing.wilaya)) {
        nextEmp.wilaya = item.gpsDeducedLocality.wilaya;
        nextEmp.region = item.gpsDeducedLocality.region;
        enrichedFromAcceptedGps = true;
      } else if (isMissingLocalityValue(existing.region)) {
        nextEmp.region = item.gpsDeducedLocality.region;
      }
      if (enrichedFromAcceptedGps) {
        autoFilledGpsLocalityCount++;
      }
    } else if (
      item.autoFilledLocalityFromGps &&
      item.autoFilledFields &&
      item.autoFilledFields.length > 0 &&
      (!item.gpsChanged || acceptedGpsChange)
    ) {
      // Non-destructive enrichment: fill DB fields that were previously empty/placeholder via unchanged/existing GPS
      let enriched = false;
      if (item.autoFilledFields.includes('commune') && !explicitCommuneAccepted) {
        nextEmp.commune = item.commune;
        enriched = true;
      }
      if (item.autoFilledFields.includes('daira') && !explicitDairaAccepted) {
        nextEmp.daira = item.daira;
        enriched = true;
      }
      if (item.autoFilledFields.includes('wilaya') && !explicitWilayaAccepted) {
        nextEmp.wilaya = item.wilaya;
        nextEmp.region = item.region;
        enriched = true;
      }
      if (enriched) {
        employeeModified = true;
        autoFilledGpsLocalityCount++;
      }
    }

    if (employeeModified) {
      updatedEmployeesCount++;
      employeesToUpsert.push(nextEmp);
    } else {
      skippedNoChangeCount++;
    }
  });

  return {
    employeesToUpsert,
    createdCount,
    updatedEmployeesCount,
    appliedFieldChangesCount,
    ignoredConflictsCount,
    autoFilledGpsLocalityCount,
    skippedNoChangeCount,
  };
}

/**
 * Process raw 2D matrix into structured pick-up point (repère) import items
 */
export function processRepereImportMatrix(
  matrix: string[][],
  existingReperes: Repere[]
): {
  items: ParsedRepereItem[];
  createdCount: number;
  updatedCount: number;
  invalidCount: number;
} {
  if (matrix.length < 2) {
    return { items: [], createdCount: 0, updatedCount: 0, invalidCount: 0 };
  }

  const rawHeaders = matrix[0];
  const headers = rawHeaders.map(cleanHeader);

  // Column matching
  const idxNom = headers.findIndex(
    (h) => h.includes('nom') || h.includes('arret') || h.includes('point') || h.includes('repere') || h.includes('libelle')
  );
  const idxCommune = headers.findIndex((h) => h.includes('commune') || h.includes('ville') || h.includes('city'));
  const idxWilaya = headers.findIndex((h) => h.includes('wilaya') || h.includes('province'));
  const idxDaira = headers.findIndex((h) => h.includes('daira') || h.includes('district'));
  const idxAdresse = headers.findIndex((h) => h.includes('adresse') || h.includes('address') || h.includes('lieu'));
  const idxLat = headers.findIndex((h) => h === 'lat' || h.includes('latitude'));
  const idxLng = headers.findIndex((h) => h === 'lng' || h === 'lon' || h.includes('longitude'));
  const idxGps = headers.findIndex((h) => h.includes('gps') || h.includes('coord') || h === 'position');
  const idxCapacite = headers.findIndex((h) => h.includes('capacite') || h.includes('places') || h.includes('capacity'));
  const idxRayon = headers.findIndex((h) => h.includes('rayon') || h.includes('radius') || h.includes('marche'));
  const idxType = headers.findIndex((h) => h.includes('type'));

  const existingMap = new Map<string, Repere>();
  existingReperes.forEach((r) => {
    existingMap.set(r.nom.trim().toLowerCase(), r);
  });

  const items: ParsedRepereItem[] = [];
  let createdCount = 0;
  let updatedCount = 0;
  let invalidCount = 0;

  for (let i = 1; i < matrix.length; i++) {
    const row = matrix[i];
    if (row.length === 0 || !row.some((cell) => cell.trim() !== '')) continue;

    const rawNom = idxNom >= 0 ? row[idxNom]?.trim() : '';

    if (!rawNom) {
      items.push({
        nom: `LIGNE-${i}`,
        commune: 'Inconnu',
        wilaya: 'Oran',
        daira: 'Inconnu',
        region: 'Oran Est',
        adresse: 'Inconnu',
        gps: SITE_TOSYALI.coordonnees,
        capaciteAttente: 50,
        rayonMarcheM: 700,
        type: 'arret_bus',
        status: 'invalide',
        validationMessage: 'Nom du point de ramassage manquant',
      });
      invalidCount++;
      continue;
    }

    // Extract coordinates
    let coords: { lat: number; lng: number } | undefined = undefined;
    if (idxLat >= 0 && idxLng >= 0) {
      coords = extractCoords(row[idxLat], row[idxLng]);
    }
    if (!coords && idxGps >= 0) {
      coords = extractCoords(row[idxGps]);
    }

    const existing = existingMap.get(rawNom.toLowerCase());

    if (!coords && !existing?.gps) {
      items.push({
        nom: rawNom,
        commune: 'Bethioua',
        wilaya: 'Oran',
        daira: 'Bethioua',
        region: 'Oran Est',
        adresse: rawNom,
        gps: SITE_TOSYALI.coordonnees,
        capaciteAttente: 50,
        rayonMarcheM: 700,
        type: 'arret_bus',
        status: 'invalide',
        validationMessage: 'Coordonnées GPS obligatoires (latitude, longitude)',
      });
      invalidCount++;
      continue;
    }

    const finalGps = coords || existing!.gps;
    const loc = autoDetermineLocation(finalGps);

    const wilaya = idxWilaya >= 0 && row[idxWilaya] ? row[idxWilaya].trim() : existing?.wilaya || loc.wilaya || 'Oran';
    const commune = idxCommune >= 0 && row[idxCommune] ? row[idxCommune].trim() : existing?.commune || loc.commune || 'Bethioua';
    const daira = idxDaira >= 0 && row[idxDaira] ? row[idxDaira].trim() : existing?.daira || loc.daira || commune;
    const adresse = idxAdresse >= 0 && row[idxAdresse] ? row[idxAdresse].trim() : existing?.adresse || `${rawNom}, ${commune}`;
    const capacite = idxCapacite >= 0 && parseInt(row[idxCapacite], 10) > 0 ? parseInt(row[idxCapacite], 10) : existing?.capaciteAttente || 50;
    const rayon = idxRayon >= 0 && parseInt(row[idxRayon], 10) > 0 ? parseInt(row[idxRayon], 10) : existing?.rayonMarcheM || 700;
    const type = idxType >= 0 && row[idxType] ? row[idxType].trim() : existing?.type || 'arret_bus';

    if (existing) {
      items.push({
        nom: rawNom,
        commune,
        wilaya,
        daira,
        region: loc.region,
        adresse,
        gps: finalGps,
        capaciteAttente: capacite,
        rayonMarcheM: rayon,
        type,
        status: 'mise_a_jour',
        validationMessage: 'Point existant : mise à jour des coordonnées et paramètres',
      });
      updatedCount++;
    } else {
      items.push({
        nom: rawNom,
        commune,
        wilaya,
        daira,
        region: loc.region,
        adresse,
        gps: finalGps,
        capaciteAttente: capacite,
        rayonMarcheM: rayon,
        type,
        status: 'nouveau',
        validationMessage: 'Nouveau point de ramassage à enregistrer',
      });
      createdCount++;
    }
  }

  return { items, createdCount, updatedCount, invalidCount };
}

/**
 * Generate and download sample Employee templates (CSV & Excel)
 */
export function downloadEmployeeTemplate(format: 'csv' | 'xlsx') {
  const sampleData = [
    {
      Matricule: 'EMP-5001',
      Nom: 'Benali',
      Prenom: 'Sofiane',
      Annee_Naissance: '1988',
      Telephone: '0550123456',
      Groupe: 'G2',
      Wilaya: 'Oran',
      Daira: 'Bethioua',
      Commune: 'Bethioua',
      Adresse: 'Cité 500 Logements, Bethioua',
      Latitude: '35.804250',
      Longitude: '-0.259420',
      Mode_Ramassage: 'repere',
      Source_Localisation: 'Dossier',
    },
    {
      Matricule: 'EMP-5002',
      Nom: 'Mansouri',
      Prenom: 'Amine',
      Annee_Naissance: '1991',
      Telephone: '0661987654',
      Groupe: 'G1',
      Wilaya: 'Oran',
      Daira: 'Arzew',
      Commune: 'Arzew',
      Adresse: 'Boulevard de la Révolution, Arzew',
      Latitude: '35.856900',
      Longitude: '-0.316700',
      Mode_Ramassage: 'repere',
      Source_Localisation: 'Saisi Manuel sur APP.',
    },
    {
      Matricule: 'EMP-5003',
      Nom: 'Cherif',
      Prenom: 'Karim',
      Annee_Naissance: '1985',
      Telephone: '0770456123',
      Groupe: 'ADM',
      Wilaya: 'Mostaganem',
      Daira: 'Hassi Mameche',
      Commune: 'Mazagran',
      Adresse: 'Entrée Plage, Mazagran',
      Latitude: '35.897200',
      Longitude: '0.072200',
      Mode_Ramassage: 'repere',
      Source_Localisation: 'GeoCode',
    },
    {
      Matricule: 'EMP-5004',
      Nom: 'Boudiaf',
      Prenom: 'Fouad',
      Annee_Naissance: '1993',
      Telephone: '0555789123',
      Groupe: 'G3',
      Wilaya: 'Mascara',
      Daira: 'Sig',
      Commune: 'Sig',
      Adresse: 'Place Emir Abdelkader, Sig',
      Latitude: '35.533300',
      Longitude: '-0.183300',
      Mode_Ramassage: 'repere',
      Source_Localisation: 'Dossier',
    },
  ];

  if (format === 'xlsx') {
    const ws = XLSX.utils.json_to_sheet(sampleData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Employes');
    XLSX.writeFile(wb, 'modele_import_employes_tosyali.xlsx');
  } else {
    const headers = Object.keys(sampleData[0]);
    const csvLines = [
      headers.join(';'),
      ...sampleData.map((row) =>
        headers.map((h) => sanitizeCsvCell((row as any)[h])).join(';')
      ),
    ];
    downloadFile('\uFEFF' + csvLines.join('\n'), 'modele_import_employes_tosyali.csv', 'text/csv;charset=utf-8');
  }
}

/**
 * Generate and download sample Pick-up Point (Repères) templates (CSV & Excel)
 */
export function downloadRepereTemplate(format: 'csv' | 'xlsx') {
  const sampleData = [
    {
      Nom_Arret: 'Arrêt Bethioua Centre - Mairie',
      Commune: 'Bethioua',
      Daira: 'Bethioua',
      Wilaya: 'Oran',
      Adresse: 'Place du 1er Novembre, Bethioua',
      Latitude: '35.804200',
      Longitude: '-0.259400',
      Capacite: 60,
      Rayon_Marche_M: 700,
      Type: 'place_publique',
    },
    {
      Nom_Arret: 'Arrêt Arzew - Gare Routière',
      Commune: 'Arzew',
      Daira: 'Arzew',
      Wilaya: 'Oran',
      Adresse: 'Boulevard de la Révolution, Arzew',
      Latitude: '35.856900',
      Longitude: '-0.316700',
      Capacite: 70,
      Rayon_Marche_M: 700,
      Type: 'arret_bus',
    },
    {
      Nom_Arret: 'Arrêt Ain El Bia - Cité 500 Logts',
      Commune: 'Ain El Bia',
      Daira: 'Bethioua',
      Wilaya: 'Oran',
      Adresse: 'Entrée Cité Nouvelle, Ain El Bia',
      Latitude: '35.802800',
      Longitude: '-0.297200',
      Capacite: 45,
      Rayon_Marche_M: 700,
      Type: 'parking',
    },
    {
      Nom_Arret: 'Arrêt Mostaganem - Kharouba',
      Commune: 'Mostaganem Ville',
      Daira: 'Mostaganem',
      Wilaya: 'Mostaganem',
      Adresse: 'Boulevard Maritime, Mostaganem',
      Latitude: '35.933300',
      Longitude: '0.083300',
      Capacite: 80,
      Rayon_Marche_M: 700,
      Type: 'arret_bus',
    },
    {
      Nom_Arret: 'Arrêt Sig - Place Emir Abdelkader',
      Commune: 'Sig',
      Daira: 'Sig',
      Wilaya: 'Mascara',
      Adresse: 'Centre Ville, Sig',
      Latitude: '35.533300',
      Longitude: '-0.183300',
      Capacite: 50,
      Rayon_Marche_M: 700,
      Type: 'place_publique',
    },
  ];

  if (format === 'xlsx') {
    const ws = XLSX.utils.json_to_sheet(sampleData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Points_Ramassage');
    XLSX.writeFile(wb, 'modele_import_points_ramassage.xlsx');
  } else {
    const headers = Object.keys(sampleData[0]);
    const csvLines = [
      headers.join(';'),
      ...sampleData.map((row) =>
        headers.map((h) => sanitizeCsvCell((row as any)[h])).join(';')
      ),
    ];
    downloadFile('\uFEFF' + csvLines.join('\n'), 'modele_import_points_ramassage.csv', 'text/csv;charset=utf-8');
  }
}
