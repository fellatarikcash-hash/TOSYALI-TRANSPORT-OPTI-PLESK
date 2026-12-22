import { Employee, Coordinates, LocationDataSource, Repere } from '../types';
import {
  COMMUNES_REF,
  calculateHaversineDistanceM,
  geocodeEmployee,
  validateTerrestrialGps,
  isLocationInSea,
  adaptLocationToLand,
} from './geo';

export const LOCATION_DATA_SOURCES: readonly LocationDataSource[] = [
  'Dossier',
  'Saisi Manuel sur APP.',
  'GeoCode',
];

export function normalizeLocationDataSource(val?: string | null): LocationDataSource | undefined {
  if (!val) return undefined;
  const trimmed = String(val).trim();
  if (trimmed === 'Dossier' || trimmed === 'Saisi Manuel sur APP.' || trimmed === 'GeoCode') {
    return trimmed;
  }
  const lower = trimmed
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (lower.includes('geocode') || lower.includes('geoloc') || lower.includes('defaut')) {
    return 'GeoCode';
  }
  if (lower.includes('manuel') || lower.includes('app') || lower.includes('carte') || lower.includes('navigateur')) {
    return 'Saisi Manuel sur APP.';
  }
  if (lower.includes('dossier') || lower.includes('import') || lower.includes('rh')) {
    return 'Dossier';
  }
  return undefined;
}

export function resolveLocationDataSource(emp: Partial<Employee>): LocationDataSource {
  const explicit = normalizeLocationDataSource(emp.sourceLocalisation);
  const src = (emp.gpsSource || '').toLowerCase();
  const validatedBy = (emp.gpsRevalidePar || '').toLowerCase();

  // Toute donnée saisie ou confirmée sur le portail public par l'employé est "Saisi Manuel sur APP."
  if ((validatedBy.includes('portail') || src === 'collecte_gps') && explicit !== 'GeoCode') {
    return 'Saisi Manuel sur APP.';
  }

  if (explicit) return explicit;

  if (src === 'manuel' || src === 'navigateur' || src === 'carte' || src === 'collecte_gps') {
    return 'Saisi Manuel sur APP.';
  }
  if (
    src === 'geocodage_adresse' ||
    src === 'defaut_commune' ||
    src === 'defaut_daira' ||
    src === 'defaut_wilaya'
  ) {
    return 'GeoCode';
  }
  if (validatedBy.includes('portail') || validatedBy.includes('admin') || validatedBy.includes('planificateur')) {
    return 'Saisi Manuel sur APP.';
  }
  return 'Dossier';
}

/**
 * Détermine si la position GPS provient d'une saisie ou confirmation
 * effectuée par l'employé sur le portail public (« Saisi Manuel sur APP. »),
 * sans demande ultérieure de revalidation forcée.
 */
export function isPublicPortalValidatedGps(emp: Partial<Employee>): boolean {
  if (emp.gpsRevalidationRequise === true) return false;
  const locSource = normalizeLocationDataSource(emp.sourceLocalisation);
  const src = (emp.gpsSource || '').toLowerCase();
  const validatedBy = (emp.gpsRevalidePar || '').toLowerCase();

  if (validatedBy.includes('portail')) return true;
  if (src === 'collecte_gps') return true;
  if (
    locSource === 'Saisi Manuel sur APP.' &&
    !['defaut_commune', 'defaut_daira', 'defaut_wilaya', 'geocodage_adresse'].includes(src)
  ) {
    return true;
  }
  return false;
}

export function getLocationDataSourceMeta(source: LocationDataSource): {
  label: LocationDataSource;
  bgClass: string;
  textClass: string;
  borderClass: string;
} {
  switch (source) {
    case 'Saisi Manuel sur APP.':
      return {
        label: 'Saisi Manuel sur APP.',
        bgClass: 'bg-emerald-50',
        textClass: 'text-emerald-800',
        borderClass: 'border-emerald-300',
      };
    case 'GeoCode':
      return {
        label: 'GeoCode',
        bgClass: 'bg-blue-50',
        textClass: 'text-blue-800',
        borderClass: 'border-blue-300',
      };
    case 'Dossier':
    default:
      return {
        label: 'Dossier',
        bgClass: 'bg-slate-100',
        textClass: 'text-slate-700',
        borderClass: 'border-slate-300',
      };
  }
}

export type GpsNiveau =
  | 'precis'
  | 'approximatif'
  | 'defaut_commune'
  | 'defaut_daira'
  | 'defaut_wilaya'
  | 'suspect'
  | 'aucun';

export type GpsSource =
  | 'navigateur'
  | 'carte'
  | 'manuel'
  | 'import'
  | 'geocodage_adresse'
  | 'defaut_commune'
  | 'defaut_daira'
  | 'defaut_wilaya';

export interface GpsClassificationConfig {
  toleranceCentreAdminM: number; // default 100m
  seuilDoublonsGps: number; // default 10 employees
  seuilPrecisionMoyenneM: number; // default 100m
  seuilPrecisionBonneM: number; // default 30m
}

export const DEFAULT_GPS_CONFIG: GpsClassificationConfig = {
  toleranceCentreAdminM: 100,
  seuilDoublonsGps: 10,
  seuilPrecisionMoyenneM: 100,
  seuilPrecisionBonneM: 30,
};

export interface GpsBadgeMeta {
  niveau: GpsNiveau;
  label: string;
  shortLabel: string;
  bgClass: string;
  textClass: string;
  borderClass: string;
  dotClass: string;
  sortOrder: number;
}

export const GPS_BADGE_META: Record<GpsNiveau, GpsBadgeMeta> = {
  defaut_wilaya: {
    niveau: 'defaut_wilaya',
    label: 'Défaut wilaya',
    shortLabel: 'Défaut wilaya',
    bgClass: 'bg-rose-50',
    textClass: 'text-rose-800',
    borderClass: 'border-rose-300',
    dotClass: 'bg-rose-600',
    sortOrder: 1,
  },
  defaut_daira: {
    niveau: 'defaut_daira',
    label: 'Défaut daïra',
    shortLabel: 'Défaut daïra',
    bgClass: 'bg-rose-50',
    textClass: 'text-rose-800',
    borderClass: 'border-rose-300',
    dotClass: 'bg-rose-600',
    sortOrder: 2,
  },
  defaut_commune: {
    niveau: 'defaut_commune',
    label: 'Défaut commune',
    shortLabel: 'Défaut commune',
    bgClass: 'bg-rose-50',
    textClass: 'text-rose-800',
    borderClass: 'border-rose-300',
    dotClass: 'bg-rose-600',
    sortOrder: 3,
  },
  suspect: {
    niveau: 'suspect',
    label: 'Suspect',
    shortLabel: 'Suspect',
    bgClass: 'bg-purple-50',
    textClass: 'text-purple-800',
    borderClass: 'border-purple-300',
    dotClass: 'bg-purple-600',
    sortOrder: 4,
  },
  aucun: {
    niveau: 'aucun',
    label: 'Aucun GPS',
    shortLabel: 'Aucun GPS',
    bgClass: 'bg-slate-100',
    textClass: 'text-slate-700',
    borderClass: 'border-slate-300',
    dotClass: 'bg-slate-500',
    sortOrder: 5,
  },
  approximatif: {
    niveau: 'approximatif',
    label: 'Approximatif',
    shortLabel: 'Approximatif',
    bgClass: 'bg-amber-50',
    textClass: 'text-amber-800',
    borderClass: 'border-amber-300',
    dotClass: 'bg-amber-500',
    sortOrder: 6,
  },
  precis: {
    niveau: 'precis',
    label: 'Précis',
    shortLabel: 'Précis',
    bgClass: 'bg-emerald-50',
    textClass: 'text-emerald-800',
    borderClass: 'border-emerald-300',
    dotClass: 'bg-emerald-500',
    sortOrder: 7,
  },
};

export function getGpsBadgeMeta(niveau: GpsNiveau): GpsBadgeMeta {
  return GPS_BADGE_META[niveau] || GPS_BADGE_META.aucun;
}

export interface CentreAdministratif {
  type: 'wilaya' | 'daira' | 'commune';
  nom: string;
  wilaya: string;
  latitude: number;
  longitude: number;
}

// Runtime imported centers (optional CSV enrichment from OpenStreetMap / GADM)
let customAdminCenters: CentreAdministratif[] = [];

export function setCustomAdministrativeCenters(centers: CentreAdministratif[]) {
  customAdminCenters = centers;
  clearGpsClassificationCache();
}

export function getCustomAdministrativeCenters(): CentreAdministratif[] {
  return customAdminCenters;
}

export function parseCentresAdministratifsCsv(csvText: string): CentreAdministratif[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const sep = lines[0].includes(';') ? ';' : ',';
  const result: CentreAdministratif[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(sep).map((c) => c.trim().replace(/^['"]|['"]$/g, ''));
    if (cols.length < 4) continue;
    const rawType = cols[0].toLowerCase();
    const type: 'wilaya' | 'daira' | 'commune' =
      rawType.includes('wilaya') ? 'wilaya' : rawType.includes('daira') || rawType.includes('daïra') ? 'daira' : 'commune';
    const nom = cols[1];
    const wilaya = cols.length >= 5 ? cols[2] : cols[1];
    const lat = parseFloat((cols.length >= 5 ? cols[3] : cols[2]).replace(',', '.'));
    const lng = parseFloat((cols.length >= 5 ? cols[4] : cols[3]).replace(',', '.'));
    if (nom && !isNaN(lat) && !isNaN(lng)) {
      result.push({ type, nom, wilaya, latitude: lat, longitude: lng });
    }
  }
  return result;
}

// Cache for memoization of classification results
const classificationCache = new Map<string, { niveau: GpsNiveau; raison: string; revalidationRequise: boolean }>();

/**
 * Reset cache when employee dataset or config changes
 */
export function clearGpsClassificationCache() {
  classificationCache.clear();
}

/**
 * Returns administrative center coordinates for a commune, daira, or wilaya from custom imports or COMMUNES_REF
 */
export function getAdministrativeCenter(nom: string, type: 'commune' | 'daira' | 'wilaya'): Coordinates | null {
  const cleanNom = (nom || '').trim().toLowerCase();
  if (!cleanNom) return null;

  const customMatch = customAdminCenters.find(
    (c) => c.type === type && c.nom.toLowerCase() === cleanNom
  );
  if (customMatch) {
    return { lat: customMatch.latitude, lng: customMatch.longitude };
  }

  if (type === 'commune') {
    const exact = COMMUNES_REF.find((c) => c.nom.toLowerCase() === cleanNom);
    if (exact) return exact.center;
    const villeMatch = COMMUNES_REF.find((c) => c.nom.toLowerCase() === `${cleanNom} ville`);
    return villeMatch ? villeMatch.center : null;
  }

  if (type === 'daira') {
    const chefLieu =
      COMMUNES_REF.find((c) => c.daira.toLowerCase() === cleanNom && c.nom.toLowerCase() === cleanNom) ||
      COMMUNES_REF.find((c) => c.daira.toLowerCase() === cleanNom && c.nom.toLowerCase() === `${cleanNom} ville`) ||
      COMMUNES_REF.find((c) => c.daira.toLowerCase() === cleanNom);
    return chefLieu ? chefLieu.center : null;
  }

  if (type === 'wilaya') {
    const chefLieu =
      COMMUNES_REF.find((c) => c.wilaya.toLowerCase() === cleanNom && c.nom.toLowerCase() === `${cleanNom} ville`) ||
      COMMUNES_REF.find((c) => c.wilaya.toLowerCase() === cleanNom && c.nom.toLowerCase() === cleanNom) ||
      COMMUNES_REF.find((c) => c.wilaya.toLowerCase() === cleanNom);
    return chefLieu ? chefLieu.center : null;
  }

  return null;
}

/**
 * Classify GPS precision for an employee according to rules a-e (memoized)
 */
export function classerPrecisionGps(
  emp: Employee,
  allEmployees: Employee[] = [],
  config: GpsClassificationConfig = DEFAULT_GPS_CONFIG
): { niveau: GpsNiveau; raison: string; revalidationRequise: boolean } {
  const cacheKey = [
    emp.id,
    emp.gps?.lat ?? 'none',
    emp.gps?.lng ?? 'none',
    emp.gpsPrecision ?? 'none',
    emp.gpsSource ?? 'none',
    emp.sourceLocalisation ?? 'none',
    emp.gpsRevalideLe ?? 'none',
    emp.gpsRevalidePar ?? 'none',
    emp.dateDerniereValidation ?? 'none',
    emp.gpsRevalidationRequise ? '1' : '0',
    emp.commune ?? '',
    emp.daira ?? '',
    emp.wilaya ?? '',
    emp.adresse ?? '',
    allEmployees.length,
    config.toleranceCentreAdminM,
    config.seuilDoublonsGps,
    config.seuilPrecisionMoyenneM,
    config.seuilPrecisionBonneM,
    customAdminCenters.length,
  ].join('|');

  if (classificationCache.has(cacheKey)) {
    return classificationCache.get(cacheKey)!;
  }

  // a. Aucun GPS ou GPS invalide
  if (
    !emp.hasGps ||
    !emp.gps ||
    typeof emp.gps.lat !== 'number' ||
    typeof emp.gps.lng !== 'number' ||
    isNaN(emp.gps.lat) ||
    isNaN(emp.gps.lng) ||
    (emp.gps.lat === 0 && emp.gps.lng === 0)
  ) {
    const res = {
      niveau: 'aucun' as GpsNiveau,
      raison: 'Aucune coordonnée GPS renseignée ou coordonnée invalide.',
      revalidationRequise: true,
    };
    classificationCache.set(cacheKey, res);
    return res;
  }

  // a bis. Données saisies/confirmées sur le portail public par l'employé ("Saisi Manuel sur APP.")
  if (isPublicPortalValidatedGps(emp) && validateTerrestrialGps(emp.gps).isValid) {
    const res = {
      niveau: 'precis' as GpsNiveau,
      raison: 'Position saisie et validée sur le portail public par l’employé (Saisi Manuel sur APP.).',
      revalidationRequise: false,
    };
    classificationCache.set(cacheKey, res);
    return res;
  }

  const source = (emp.gpsSource || 'import') as GpsSource;

  // b. Position par défaut (source defaut_* ou proche du centre administratif)
  if (source === 'defaut_commune' || source === 'defaut_daira' || source === 'defaut_wilaya') {
    const niveau: GpsNiveau = source;
    const adminLabel =
      source === 'defaut_commune'
        ? `commune (${emp.commune || 'non précisée'})`
        : source === 'defaut_daira'
        ? `daïra (${emp.daira || 'non précisée'})`
        : `wilaya (${emp.wilaya || 'non précisée'})`;
    const res = {
      niveau,
      raison: `Position par défaut attribuée au centre de la ${adminLabel}.`,
      revalidationRequise: true,
    };
    classificationCache.set(cacheKey, res);
    return res;
  }

  if (emp.commune) {
    const communeCenter = getAdministrativeCenter(emp.commune, 'commune');
    if (communeCenter) {
      const dist = calculateHaversineDistanceM(emp.gps, communeCenter);
      if (dist <= config.toleranceCentreAdminM) {
        const res = {
          niveau: 'defaut_commune' as GpsNiveau,
          raison: `À ${Math.round(dist)} m du centre de la commune de ${emp.commune} (≤ ${config.toleranceCentreAdminM} m).`,
          revalidationRequise: true,
        };
        classificationCache.set(cacheKey, res);
        return res;
      }
    }
  }

  if (emp.daira) {
    const dairaCenter = getAdministrativeCenter(emp.daira, 'daira');
    if (dairaCenter) {
      const dist = calculateHaversineDistanceM(emp.gps, dairaCenter);
      if (dist <= config.toleranceCentreAdminM) {
        const res = {
          niveau: 'defaut_daira' as GpsNiveau,
          raison: `À ${Math.round(dist)} m du centre de la daïra de ${emp.daira} (≤ ${config.toleranceCentreAdminM} m).`,
          revalidationRequise: true,
        };
        classificationCache.set(cacheKey, res);
        return res;
      }
    }
  }

  if (emp.wilaya) {
    const wilayaCenter = getAdministrativeCenter(emp.wilaya, 'wilaya');
    if (wilayaCenter) {
      const dist = calculateHaversineDistanceM(emp.gps, wilayaCenter);
      if (dist <= config.toleranceCentreAdminM) {
        const res = {
          niveau: 'defaut_wilaya' as GpsNiveau,
          raison: `À ${Math.round(dist)} m du centre de la wilaya de ${emp.wilaya} (≤ ${config.toleranceCentreAdminM} m).`,
          revalidationRequise: true,
        };
        classificationCache.set(cacheKey, res);
        return res;
      }
    }
  }

  // c. Position suspecte (mêmes coordonnées exactes partagées par >= seuil_doublons_gps employés ayant des adresses différentes)
  if (allEmployees.length > 0) {
    const coordKey = `${emp.gps.lat.toFixed(5)},${emp.gps.lng.toFixed(5)}`;
    const sameCoords = allEmployees.filter(
      (e) =>
        e.hasGps &&
        e.gps &&
        typeof e.gps.lat === 'number' &&
        typeof e.gps.lng === 'number' &&
        `${e.gps.lat.toFixed(5)},${e.gps.lng.toFixed(5)}` === coordKey
    );
    const myAddr = (emp.adresse || '').trim().toLowerCase();
    const hasDifferentAddresses = sameCoords.some(
      (e) => (e.adresse || '').trim().toLowerCase() !== myAddr
    );
    if (sameCoords.length >= config.seuilDoublonsGps && hasDifferentAddresses) {
      const res = {
        niveau: 'suspect' as GpsNiveau,
        raison: `Coordonnées exactes partagées par ${sameCoords.length} employés avec des adresses différentes (≥ ${config.seuilDoublonsGps}).`,
        revalidationRequise: true,
      };
      classificationCache.set(cacheKey, res);
      return res;
    }
  }

  // d. Approximatif : précision > seuil_precision_moyenne_m (défaut 100 m), ou source geocodage_adresse sans validation
  const precision = emp.gpsPrecision ?? 20;
  const isValidated = Boolean(emp.gpsRevalideLe) || emp.gpsRevalidationRequise === false;

  if (precision > config.seuilPrecisionMoyenneM || (source === 'geocodage_adresse' && !emp.gpsRevalideLe)) {
    const res = {
      niveau: 'approximatif' as GpsNiveau,
      raison:
        precision > config.seuilPrecisionMoyenneM
          ? `Précision GPS de ${precision} m (> ${config.seuilPrecisionMoyenneM} m).`
          : `Adresse géocodée automatiquement (${precision} m) sans validation terrain.`,
      revalidationRequise: true,
    };
    classificationCache.set(cacheKey, res);
    return res;
  }

  // e. Précis : précision <= seuil_precision_bonne_m (défaut 30 m) avec source navigateur, carte ou manuel validé
  if (
    precision <= config.seuilPrecisionBonneM &&
    (['navigateur', 'carte', 'manuel', 'collecte_gps'].includes(source) || Boolean(emp.gpsRevalideLe))
  ) {
    const res = {
      niveau: 'precis' as GpsNiveau,
      raison: `Précis (${precision} m, source : ${source}).`,
      revalidationRequise: Boolean(emp.gpsRevalidationRequise),
    };
    classificationCache.set(cacheKey, res);
    return res;
  }

  // Cas intermédiaire (import non validé ou précision entre 30m et 100m)
  const res = {
    niveau: 'approximatif' as GpsNiveau,
    raison:
      source === 'import' && !isValidated
        ? `Coordonnées importées (${precision} m) en attente de validation terrain.`
        : `Précision intermédiaire (${precision} m, seuil précis ≤ ${config.seuilPrecisionBonneM} m).`,
    revalidationRequise: Boolean(emp.gpsRevalidationRequise) || (source === 'import' && !emp.gpsRevalideLe),
  };
  classificationCache.set(cacheKey, res);
  return res;
}

/**
 * Neutralise formulas in CSV export to prevent CSV injection (=, +, -, @)
 */
export function neutraliserCelluleCsv(val: any): string {
  if (val === null || val === undefined) return '';
  const str = String(val).trim();
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export type MapGpsValidityStatus = 'valide' | 'non_valide' | 'invalide';

export interface GpsValidityResult {
  status: MapGpsValidityStatus;
  label: string;
  shortLabel: string;
  reason: string;
  colorHex: string;
  ringHex: string;
  niveau?: GpsNiveau;
}

export type GpsDuplicateIndex = Map<string, { count: number; addresses: Set<string> }>;

/**
 * Pre-computes exact coordinate frequency & distinct addresses in O(N)
 * so map layers can classify thousands of employees without O(N²) scans.
 */
export function buildGpsDuplicateIndex(employees: Employee[]): GpsDuplicateIndex {
  const index: GpsDuplicateIndex = new Map();
  for (const emp of employees) {
    if (
      !emp.gps ||
      typeof emp.gps.lat !== 'number' ||
      typeof emp.gps.lng !== 'number' ||
      !Number.isFinite(emp.gps.lat) ||
      !Number.isFinite(emp.gps.lng)
    ) {
      continue;
    }
    const key = `${emp.gps.lat.toFixed(5)},${emp.gps.lng.toFixed(5)}`;
    let entry = index.get(key);
    if (!entry) {
      entry = { count: 0, addresses: new Set<string>() };
      index.set(key, entry);
    }
    entry.count += 1;
    entry.addresses.add((emp.adresse || '').trim().toLowerCase());
  }
  return index;
}

/**
 * Evaluates an employee's GPS validity for visual display on the map:
 * - 'valide' (Emerald): Terrestrial GPS in authorized zone, precise and validated
 * - 'non_valide' (Amber): Terrestrial GPS in authorized zone, awaiting terrain validation / approximate
 * - 'invalide' (Rose): Out of zone, offshore/sea, default admin centroid, or duplicate suspect
 */
export function evaluateEmployeeGpsValidity(
  emp: Employee,
  duplicateIndex?: GpsDuplicateIndex,
  config: GpsClassificationConfig = DEFAULT_GPS_CONFIG
): GpsValidityResult {
  if (
    !emp.hasGps ||
    !emp.gps ||
    typeof emp.gps.lat !== 'number' ||
    typeof emp.gps.lng !== 'number' ||
    !Number.isFinite(emp.gps.lat) ||
    !Number.isFinite(emp.gps.lng) ||
    (emp.gps.lat === 0 && emp.gps.lng === 0)
  ) {
    return {
      status: 'invalide',
      label: 'GPS invalide / manquant',
      shortLabel: 'Invalide',
      reason: 'Aucune coordonnée GPS valide renseignée.',
      colorHex: '#E11D48',
      ringHex: '#FDA4AF',
      niveau: 'aucun',
    };
  }

  // 1. Marine check (coordinates drifting into the Mediterranean Sea)
  const sea = isLocationInSea(emp.gps);
  if (sea.inSea) {
    return {
      status: 'invalide',
      label: 'Position en mer (dérive GPS)',
      shortLabel: 'En mer',
      reason: `Coordonnées situées en mer Méditerranée (${Math.round(sea.distanceOffshoreM)} m au nord de la côte). Recalage sur la terre ferme nécessaire.`,
      colorHex: '#0284C7',
      ringHex: '#BAE6FD',
      niveau: 'suspect',
    };
  }

  // 1 bis. Terrestrial & regional zone check (detects out-of-zone points)
  const terrestrial = validateTerrestrialGps(emp.gps);
  if (!terrestrial.isValid) {
    return {
      status: 'invalide',
      label: 'GPS hors zone',
      shortLabel: 'Hors zone',
      reason: terrestrial.reason || 'Position GPS hors de la zone géographique autorisée.',
      colorHex: '#E11D48',
      ringHex: '#FDA4AF',
      niveau: 'suspect',
    };
  }

  // 1 bis. Données saisies/confirmées sur le portail public par l'employé ("Saisi Manuel sur APP.")
  if (isPublicPortalValidatedGps(emp)) {
    const precision = emp.gpsPrecision ?? 10;
    return {
      status: 'valide',
      label: 'GPS validé',
      shortLabel: 'Validé',
      reason: emp.gpsRevalideLe
        ? `Position saisie sur portail public (Saisi Manuel sur APP.) validée le ${emp.gpsRevalideLe.slice(0, 10)}.`
        : `Position précise (±${Math.round(precision)} m, Saisi Manuel sur APP.).`,
      colorHex: '#059669',
      ringHex: '#A7F3D0',
      niveau: 'precis',
    };
  }

  // 2. Fast classification consistent with classerPrecisionGps
  const source = (emp.gpsSource || 'import') as GpsSource;

  if (source === 'defaut_commune' || source === 'defaut_daira' || source === 'defaut_wilaya') {
    const adminLabel =
      source === 'defaut_commune'
        ? `commune (${emp.commune || 'non précisée'})`
        : source === 'defaut_daira'
        ? `daïra (${emp.daira || 'non précisée'})`
        : `wilaya (${emp.wilaya || 'non précisée'})`;
    return {
      status: 'invalide',
      label: 'GPS par défaut (non précis)',
      shortLabel: 'Défaut',
      reason: `Position par défaut au centre de la ${adminLabel}.`,
      colorHex: '#E11D48',
      ringHex: '#FDA4AF',
      niveau: source,
    };
  }

  if (emp.commune) {
    const center = getAdministrativeCenter(emp.commune, 'commune');
    if (center) {
      const dist = calculateHaversineDistanceM(emp.gps, center);
      if (dist <= config.toleranceCentreAdminM) {
        return {
          status: 'invalide',
          label: 'GPS centre commune',
          shortLabel: 'Défaut',
          reason: `À ${Math.round(dist)} m du centre de la commune ${emp.commune} (revalidation requise).`,
          colorHex: '#E11D48',
          ringHex: '#FDA4AF',
          niveau: 'defaut_commune',
        };
      }
    }
  }

  if (emp.daira) {
    const center = getAdministrativeCenter(emp.daira, 'daira');
    if (center) {
      const dist = calculateHaversineDistanceM(emp.gps, center);
      if (dist <= config.toleranceCentreAdminM) {
        return {
          status: 'invalide',
          label: 'GPS centre daïra',
          shortLabel: 'Défaut',
          reason: `À ${Math.round(dist)} m du centre de la daïra ${emp.daira} (revalidation requise).`,
          colorHex: '#E11D48',
          ringHex: '#FDA4AF',
          niveau: 'defaut_daira',
        };
      }
    }
  }

  if (emp.wilaya) {
    const center = getAdministrativeCenter(emp.wilaya, 'wilaya');
    if (center) {
      const dist = calculateHaversineDistanceM(emp.gps, center);
      if (dist <= config.toleranceCentreAdminM) {
        return {
          status: 'invalide',
          label: 'GPS centre wilaya',
          shortLabel: 'Défaut',
          reason: `À ${Math.round(dist)} m du centre de la wilaya ${emp.wilaya} (revalidation requise).`,
          colorHex: '#E11D48',
          ringHex: '#FDA4AF',
          niveau: 'defaut_wilaya',
        };
      }
    }
  }

  // 3. O(1) duplicate coordinate check via precomputed index
  if (duplicateIndex) {
    const coordKey = `${emp.gps.lat.toFixed(5)},${emp.gps.lng.toFixed(5)}`;
    const dup = duplicateIndex.get(coordKey);
    if (dup && dup.count >= config.seuilDoublonsGps && dup.addresses.size > 1) {
      return {
        status: 'invalide',
        label: 'GPS suspect (doublon)',
        shortLabel: 'Suspect',
        reason: `Coordonnées partagées par ${dup.count} employés avec des adresses distinctes.`,
        colorHex: '#E11D48',
        ringHex: '#FDA4AF',
        niveau: 'suspect',
      };
    }
  }

  const precision = emp.gpsPrecision ?? 20;
  const hasExplicitValidation =
    Boolean(emp.gpsRevalideLe) ||
    Boolean(emp.dateDerniereValidation) ||
    emp.gpsRevalidationRequise === false;

  // 4. Unvalidated / approximate GPS
  if (
    emp.gpsRevalidationRequise === true ||
    precision > config.seuilPrecisionMoyenneM ||
    (source === 'geocodage_adresse' && !emp.gpsRevalideLe)
  ) {
    return {
      status: 'non_valide',
      label: 'GPS non validé',
      shortLabel: 'Non validé',
      reason:
        emp.gpsRevalidationRequise === true
          ? 'Revalidation terrain demandée pour cette position GPS.'
          : precision > config.seuilPrecisionMoyenneM
          ? `Précision GPS approximative (±${Math.round(precision)} m > ${config.seuilPrecisionMoyenneM} m).`
          : `Position géocodée automatiquement (±${Math.round(precision)} m) non validée.`,
      colorHex: '#F59E0B',
      ringHex: '#FDE68A',
      niveau: 'approximatif',
    };
  }

  // 5. Validated & precise GPS
  if (
    precision <= config.seuilPrecisionBonneM &&
    (['navigateur', 'carte', 'manuel', 'collecte_gps'].includes(source) || hasExplicitValidation)
  ) {
    return {
      status: 'valide',
      label: 'GPS validé',
      shortLabel: 'Validé',
      reason: emp.gpsRevalideLe
        ? `Position précise (±${Math.round(precision)} m) validée le ${emp.gpsRevalideLe.slice(0, 10)}.`
        : `Position précise (±${Math.round(precision)} m, source : ${source}).`,
      colorHex: '#059669',
      ringHex: '#A7F3D0',
      niveau: 'precis',
    };
  }

  // Intermediate imported / unconfirmed coordinates -> non_valide
  return {
    status: 'non_valide',
    label: 'GPS à valider',
    shortLabel: 'Non validé',
    reason:
      source === 'import' && !hasExplicitValidation
        ? `Coordonnées importées (±${Math.round(precision)} m) en attente de validation terrain.`
        : `Précision intermédiaire (±${Math.round(precision)} m, seuil validé ≤ ${config.seuilPrecisionBonneM} m).`,
    colorHex: '#F59E0B',
    ringHex: '#FDE68A',
    niveau: 'approximatif',
  };
}

/**
 * Evaluates a pickup stop's (Repere) GPS & validation status for map display
 */
export function evaluateRepereGpsValidity(rep: Repere): GpsValidityResult {
  if (
    !rep.gps ||
    typeof rep.gps.lat !== 'number' ||
    typeof rep.gps.lng !== 'number' ||
    !Number.isFinite(rep.gps.lat) ||
    !Number.isFinite(rep.gps.lng)
  ) {
    return {
      status: 'invalide',
      label: 'GPS invalide',
      shortLabel: 'Invalide',
      reason: 'Coordonnées GPS du point de ramassage manquantes ou invalides.',
      colorHex: '#E11D48',
      ringHex: '#FDA4AF',
    };
  }

  const terrestrial = validateTerrestrialGps(rep.gps);
  if (!terrestrial.isValid) {
    return {
      status: 'invalide',
      label: 'GPS hors zone / mer',
      shortLabel: 'Hors zone',
      reason: terrestrial.reason || 'Point de ramassage situé hors de la zone autorisée.',
      colorHex: '#E11D48',
      ringHex: '#FDA4AF',
    };
  }

  if (rep.statut === 'a_valider') {
    return {
      status: 'non_valide',
      label: 'Point non validé',
      shortLabel: 'À valider',
      reason: 'Point de ramassage en attente de validation terrain.',
      colorHex: '#F59E0B',
      ringHex: '#FDE68A',
    };
  }

  return {
    status: 'valide',
    label: 'GPS validé',
    shortLabel: 'Validé',
    reason: `Point validé dans la zone autorisée (${terrestrial.wilaya || rep.wilaya}).`,
    colorHex: '#2563EB',
    ringHex: '#BFDBFE',
  };
}

/**
 * Evaluates raw GPS coordinates (e.g. interactive draggable marker)
 */
export function evaluateCoordsGpsValidity(coords: Coordinates): GpsValidityResult {
  const sea = isLocationInSea(coords);
  if (sea.inSea) {
    return {
      status: 'invalide',
      label: 'Position en mer Méditerranée',
      shortLabel: 'En mer',
      reason: `Coordonnées situées en mer (${Math.round(sea.distanceOffshoreM)} m au nord du littoral). Dérive GPS détectée.`,
      colorHex: '#0284C7',
      ringHex: '#BAE6FD',
    };
  }

  const terrestrial = validateTerrestrialGps(coords);
  if (!terrestrial.isValid) {
    return {
      status: 'invalide',
      label: 'Position hors zone',
      shortLabel: 'Invalide',
      reason: terrestrial.reason || 'Coordonnées situées en dehors du périmètre terrestre autorisé.',
      colorHex: '#E11D48',
      ringHex: '#FDA4AF',
    };
  }
  return {
    status: 'valide',
    label: 'Position GPS valide',
    shortLabel: 'Valide',
    reason: `Zone terrestre autorisée (${terrestrial.wilaya || 'Bassin Tosyali'}).`,
    colorHex: '#059669',
    ringHex: '#A7F3D0',
  };
}

export interface BatchGeocodeInvalidResult {
  updatedEmployees: Employee[];
  geocodedEmployees: Employee[];
  geocodedCount: number;
  skippedCount: number;
  failedCount: number;
  bySourceCount: {
    adresse: number;
    commune: number;
    daira: number;
    wilaya: number;
  };
  details: string[];
}

/**
 * Batch reverse-geocoding & coordinate estimation for invalid/unverified employee addresses
 * or an explicitly selected subset of employees (e.g. from the Map filter or table selection).
 */
export function batchGeocodeInvalidEmployees(
  employees: Employee[],
  specificIds?: Set<string>
): BatchGeocodeInvalidResult {
  const validGpsEmployees = employees.filter(
    (e) =>
      e.gps &&
      typeof e.gps.lat === 'number' &&
      typeof e.gps.lng === 'number' &&
      Number.isFinite(e.gps.lat) &&
      Number.isFinite(e.gps.lng)
  );
  const duplicateIndex = buildGpsDuplicateIndex(validGpsEmployees);

  let geocodedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  const bySourceCount = {
    adresse: 0,
    commune: 0,
    daira: 0,
    wilaya: 0,
  };
  const details: string[] = [];
  const geocodedEmployees: Employee[] = [];

  const updatedEmployees = employees.map((emp) => {
    const validity = evaluateEmployeeGpsValidity(emp, duplicateIndex);
    const hasSpecificIds = Boolean(specificIds && specificIds.size > 0);
    const isSelected = hasSpecificIds ? specificIds!.has(emp.id) : false;
    const isInvalidOrUnverified =
      !emp.hasGps ||
      !emp.gps ||
      validity.status === 'invalide' ||
      validity.status === 'non_valide';

    const isTarget = hasSpecificIds ? isSelected : isInvalidOrUnverified;
    if (!isTarget) {
      return emp;
    }

    if (hasSpecificIds && !isInvalidOrUnverified && emp.sourceLocalisation === 'Saisi Manuel sur APP.') {
      skippedCount++;
      return emp;
    }

    let geoResult = geocodeEmployee(emp);
    if (!geoResult && emp.gps && isLocationInSea(emp.gps).inSea) {
      const adapt = adaptLocationToLand(emp.gps, emp.commune);
      geoResult = {
        coords: adapt.coords,
        commune: emp.commune || 'Zone Littorale',
        daira: emp.daira || 'Oran',
        wilaya: emp.wilaya || 'Oran',
        region: emp.region || 'Oran Littoral',
        precisionM: Math.max(30, Math.round(adapt.distanceShiftedM)),
        source: 'adresse',
        matchedLocation: adapt.reason,
      };
    }
    if (!geoResult) {
      failedCount++;
      return emp;
    }

    // Ensure the final coordinates are securely on terra firma
    const effectiveCoords = isLocationInSea(geoResult.coords).inSea
      ? adaptLocationToLand(geoResult.coords, geoResult.commune).coords
      : geoResult.coords;

    geocodedCount++;
    if (geoResult.source === 'coordonnees_texte' || geoResult.source === 'adresse') {
      bySourceCount.adresse++;
    } else if (geoResult.source === 'commune') {
      bySourceCount.commune++;
    } else if (geoResult.source === 'daira') {
      bySourceCount.daira++;
    } else if (geoResult.source === 'wilaya') {
      bySourceCount.wilaya++;
    }

    const mappedSource =
      geoResult.source === 'commune'
        ? 'defaut_commune'
        : geoResult.source === 'daira'
        ? 'defaut_daira'
        : geoResult.source === 'wilaya'
        ? 'defaut_wilaya'
        : 'geocodage_adresse';

    const isPlaceholderLabel = (val?: string) => {
      const n = (val || '').trim().toLowerCase();
      return !n || n === 'inconnu' || n === 'inconnue' || n === 'n/a' || n === 'na' || n === 'non renseigné';
    };

    const nextEmp: Employee = {
      ...emp,
      gps: effectiveCoords,
      hasGps: true,
      gpsPrecision: geoResult.precisionM,
      gpsSource: mappedSource,
      sourceLocalisation: 'GeoCode',
      gpsNiveau: mappedSource.startsWith('defaut_') ? (mappedSource as Employee['gpsNiveau']) : 'approximatif',
      gpsRevalidationRequise: true,
      gpsDate: new Date().toISOString().split('T')[0],
      commune: isPlaceholderLabel(emp.commune) ? geoResult.commune : emp.commune,
      daira: isPlaceholderLabel(emp.daira) ? geoResult.daira : emp.daira,
      wilaya: isPlaceholderLabel(emp.wilaya) ? geoResult.wilaya : emp.wilaya,
      region: isPlaceholderLabel(emp.region) ? geoResult.region : emp.region,
    };

    details.push(
      `${emp.badge} (${emp.nom}) -> ${effectiveCoords.lat}, ${effectiveCoords.lng} (${geoResult.matchedLocation})`
    );
    geocodedEmployees.push(nextEmp);
    return nextEmp;
  });

  return {
    updatedEmployees,
    geocodedEmployees,
    geocodedCount,
    skippedCount,
    failedCount,
    bySourceCount,
    details,
  };
}

export interface BatchAdaptOffshoreResult {
  updatedEmployees: Employee[];
  adaptedEmployees: Employee[];
  adaptedCount: number;
  totalChecked: number;
  details: string[];
}

/**
 * Automatically adapts any employees whose GPS coordinates fall in the Mediterranean Sea
 * so that they are placed safely onto dry land (terra firma), correcting mobile GPS drift.
 */
export function batchAdaptOffshoreEmployees(
  employees: Employee[],
  specificIds?: Set<string>
): BatchAdaptOffshoreResult {
  const adaptedEmployees: Employee[] = [];
  const details: string[] = [];

  const updatedEmployees = employees.map((emp) => {
    const isTarget = specificIds && specificIds.size > 0 ? specificIds.has(emp.id) : true;
    if (!isTarget) return emp;

    if (
      !emp.hasGps ||
      !emp.gps ||
      typeof emp.gps.lat !== 'number' ||
      typeof emp.gps.lng !== 'number' ||
      !Number.isFinite(emp.gps.lat) ||
      !Number.isFinite(emp.gps.lng) ||
      (emp.gps.lat === 0 && emp.gps.lng === 0)
    ) {
      return emp;
    }

    const seaCheck = isLocationInSea(emp.gps);
    if (!seaCheck.inSea) {
      return emp;
    }

    const adaptRes = adaptLocationToLand(emp.gps, emp.commune);
    if (!adaptRes.wasInSea) {
      return emp;
    }

    const precisionM = Math.max(emp.gpsPrecision || 20, Math.min(80, Math.round(adaptRes.distanceShiftedM)));
    const nextEmp: Employee = {
      ...emp,
      gps: adaptRes.coords,
      hasGps: true,
      gpsPrecision: precisionM,
      gpsSource: 'collecte_gps',
      sourceLocalisation: 'GeoCode',
      gpsNiveau: 'approximatif',
      gpsRevalidationRequise: false,
      gpsDate: new Date().toISOString().split('T')[0],
    };

    details.push(
      `${emp.badge} (${emp.nom}) : ${emp.gps.lat}, ${emp.gps.lng} ➔ ${adaptRes.coords.lat}, ${adaptRes.coords.lng} (${adaptRes.reason})`
    );
    adaptedEmployees.push(nextEmp);
    return nextEmp;
  });

  return {
    updatedEmployees,
    adaptedEmployees,
    adaptedCount: adaptedEmployees.length,
    totalChecked: employees.length,
    details,
  };
}
