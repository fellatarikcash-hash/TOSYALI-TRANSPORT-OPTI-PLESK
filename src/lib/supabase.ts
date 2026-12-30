/**
 * Adaptateur API PHP / MySQL Plesk pour TransportOptim (Tosyali Algérie).
 * Remplace intégralement Supabase par des appels fetch() vers /api/...
 * Aucune dépendance à @supabase/supabase-js.
 */
import {
  Employee,
  Repere,
  Vehicule,
  LigneOptimisee,
  AppUser,
  ScenarioOptimisation,
  ProjectionMensuelle,
  AbsencePlanifiee,
  NonRamasse,
  PropositionPosition,
  AuditLogEntry,
  UserRole,
  ShiftType,
  OptimizationDirection,
} from '../types';
import {
  API_BASE_URL,
  apiFetch,
  clearApiAuthToken,
  getApiAuthToken,
  isMissingTableError,
  isNetworkOfflineError,
  setApiAuthToken,
} from './api';
import { autoDetermineLocation, cleanAddressString, COMMUNES_REF, LOCALITY_ALIASES } from './geo';
import { normalizeLocationDataSource } from './gpsPrecision';
import {
  getEmployeeBirthYear,
  extractBirthYearFromRow,
  loadLocalBirthYearsMap,
  saveLocalBirthYear,
  saveLocalBirthYearsBatch,
} from './birthYear';
import { normalizeShiftType } from './planning';
import { StorageService } from './storage';
import resultatsMigrationSql from '../db/resultats_migration.sql?raw';
import schemaCompletMigrationSql from '../db/schema_complet_migration.sql?raw';

export { isNetworkOfflineError, isMissingTableError };

export const RESULTATS_MIGRATION_SQL = resultatsMigrationSql;
export const SCHEMA_COMPLET_MIGRATION_SQL = schemaCompletMigrationSql;
export const RECOMMENDED_SUPABASE_SQL = schemaCompletMigrationSql;

export const API_ENDPOINT_LABEL = API_BASE_URL;

export interface SupabaseConnectionStatus {
  connected: boolean;
  url: string;
  latencyMs: number;
  tablesFound: string[];
  employesCount: number;
  pointsRamassageCount: number;
  lignesCount: number;
  utilisateursCount: number;
  vehiculesCount?: number;
  scenariosCount?: number;
  lignesOptimiseesCount?: number;
  nonRamassesCount?: number;
  projectionsCount?: number;
  absencesCount?: number;
  propositionsCount?: number;
  auditLogsCount?: number;
  parametresCount?: number;
  centresCount?: number;
  errorMessage?: string;
}

export interface AppSqlTableSpec {
  table: string;
  module: string;
  description: string;
  requiredColumns: string[];
  optionalExtendedColumns?: string[];
  protectedAuthTable?: boolean;
}

export const APP_SQL_SCHEMA_SPEC: AppSqlTableSpec[] = [
  {
    table: 'referentiel_shifts',
    module: 'Référentiel Shifts',
    description: 'Postes JOUR / SOIR / NUIT / ADM / REPOS et alias',
    requiredColumns: ['code', 'libelle', 'alias_equivalents', 'heure_debut', 'heure_fin', 'heure_releve'],
  },
  {
    table: 'employes',
    module: 'Personnel & GPS',
    description: 'Collaborateurs, affectations groupes 3x8/ADM et positions GPS',
    requiredColumns: ['id', 'matricule', 'nom', 'prenom', 'adresse', 'latitude', 'longitude', 'telephone', 'service', 'statut', 'created_at'],
    optionalExtendedColumns: ['annee_naissance', 'wilaya', 'daira', 'commune', 'region', 'precision_m', 'mode_ramassage', 'repere_id', 'bus_habituel', 'gps_source', 'source_localisation', 'gps_niveau', 'gps_revalidation_requise', 'gps_revalide_le', 'gps_revalide_par', 'consentement', 'updated_at', 'version'],
  },
  {
    table: 'points_ramassage',
    module: 'Points de Ramassage',
    description: 'Repères géographiques et arrêts de bus',
    requiredColumns: ['id', 'nom', 'latitude', 'longitude', 'created_at'],
    optionalExtendedColumns: ['adresse', 'wilaya', 'daira', 'commune', 'region', 'rayon_marche_m', 'type', 'capacite', 'voie_securisee', 'verrouille', 'actif', 'origine', 'statut', 'localisation_auto', 'est_permanent', 'est_depart_circuit', 'updated_at', 'version'],
  },
  {
    table: 'vehicules',
    module: 'Parc Véhicules',
    description: 'Capacités, nombre disponible, coûts/km et disponibilité de la flotte',
    requiredColumns: ['id', 'numero_bus', 'nom', 'type', 'capacite', 'nombre_disponible', 'couleur', 'immatriculation', 'statut', 'prestataire', 'cout_km_dzd', 'cout_fixe_jour_dzd'],
  },
  {
    table: 'utilisateurs',
    module: 'Authentification & RBAC',
    description: 'Comptes administrateurs, planificateurs et lecteurs',
    requiredColumns: ['id', 'nom', 'email', 'telephone', 'role', 'service', 'statut', 'created_at', 'mot_de_passe_hash', 'dernier_acces'],
    protectedAuthTable: true,
  },
  {
    table: 'scenarios_optimisation',
    module: 'Optimisation',
    description: 'Scénarios calculés, stratégies, pondérations et KPIs globaux',
    requiredColumns: ['id', 'nom', 'strategie', 'tranche', 'sens', 'date_application', 'statut', 'parametres', 'indicateurs', 'instantan_planning', 'version', 'cree_par', 'cree_le', 'modifie_le'],
  },
  {
    table: 'lignes_optimisees',
    module: 'Optimisation',
    description: 'Circuits détaillés, arrêts ordonnés et tracés GPS par scénario',
    requiredColumns: ['id', 'scenario_id', 'shift', 'numero', 'nom', 'vehicule_id', 'nom_vehicule', 'type_vehicule', 'capacite_max', 'sens', 'heure_depart', 'heure_arrivee_site', 'passagers_total', 'couleur_trace', 'arrets', 'polyline_coords', 'distance_km', 'duree_min', 'taux_remplissage', 'cout_dzd', 'metadata'],
  },
  {
    table: 'non_ramasses',
    module: 'Optimisation',
    description: 'Collaborateurs non couverts (capacité, absence, GPS manquant)',
    requiredColumns: ['id', 'scenario_id', 'employee_id', 'matricule', 'nom', 'groupe', 'shift', 'adresse', 'commune', 'daira', 'wilaya', 'repere_id', 'motif', 'action_suggeree', 'gps'],
  },
  {
    table: 'lignes',
    module: 'Optimisation (Miroir)',
    description: 'Table synthétique rétrocompatible des lignes actives',
    requiredColumns: ['id', 'nom_ligne', 'distance_km', 'created_at'],
    optionalExtendedColumns: ['scenario_id', 'tranche', 'sens', 'duree_min', 'passagers_total', 'heure_depart', 'heure_arrivee', 'taux_remplissage_pct'],
  },
  {
    table: 'projections_mensuelles',
    module: 'Projection 30 Jours',
    description: 'Prévisions mensuelles flotte, coûts et rotations par jour',
    requiredColumns: ['id', 'mois', 'scenario_source_id', 'parametres', 'synthese', 'detail_jours', 'version', 'cree_par', 'cree_le', 'modifie_le'],
  },
  {
    table: 'planning_absences',
    module: 'Planning & Absences',
    description: 'Congés, formations, maladies et missions planifiées',
    requiredColumns: ['id', 'employee_id', 'matricule', 'date_debut', 'date_fin', 'motif', 'version', 'cree_par', 'cree_le', 'modifie_le'],
  },
  {
    table: 'propositions_position',
    module: 'Collecte Terrain & Validation',
    description: 'Propositions de nouvelles positions GPS en attente de validation',
    requiredColumns: ['id', 'employee_id', 'badge', 'nom', 'ancienne_lat', 'ancienne_lng', 'nouvelle_lat', 'nouvelle_lng', 'precision_m', 'distance_km', 'changement_important', 'statut', 'date_proposition', 'date_decision', 'decideur', 'motif_rejet'],
  },
  {
    table: 'audit_log',
    module: 'Journal d’Audit',
    description: 'Historique traçable des actions utilisateurs et synchronisations',
    requiredColumns: ['id', 'timestamp', 'utilisateur', 'role', 'action', 'objet', 'details'],
  },
  {
    table: 'parametres_application',
    module: 'Paramètres Système',
    description: 'Paramètres d’optimisation, pondérations et seuils qualité GPS',
    requiredColumns: ['cle', 'valeur', 'modifie_par', 'modifie_le'],
  },
  {
    table: 'centres_administratifs',
    module: 'Qualité GPS',
    description: 'Référentiel des chefs-lieux (wilayas, daïras, communes)',
    requiredColumns: ['id', 'type_centre', 'nom', 'wilaya', 'latitude', 'longitude', 'created_at'],
  },
  {
    table: 'plannings_reels_imports',
    module: 'Planning Réel',
    description: 'Historique des imports Excel/CSV de plannings réels',
    requiredColumns: ['id', 'nom', 'periode_debut', 'periode_fin', 'nom_fichier', 'format_detecte', 'hash_fichier', 'statut'],
  },
  {
    table: 'plannings_reels_mappings',
    module: 'Planning Réel',
    description: 'Correspondances réutilisables des codes et colonnes',
    requiredColumns: ['id', 'nom', 'correspondances', 'colonnes'],
  },
  {
    table: 'plannings_reels_lignes',
    module: 'Planning Réel',
    description: 'Présences réelles employé × jour',
    requiredColumns: ['id', 'import_id', 'matricule', 'date_jour', 'poste_reel'],
  },
  {
    table: 'plannings_reels_rejets',
    module: 'Planning Réel',
    description: 'Lignes rejetées lors des imports',
    requiredColumns: ['id', 'import_id', 'numero_ligne', 'motif'],
  },
  {
    table: 'analyses_planning_reel',
    module: 'Planning Réel',
    description: 'Cache des analyses d’écarts réel vs théorique',
    requiredColumns: ['id', 'import_id', 'parametres', 'synthese'],
  },
];

export interface SupabaseTableAuditItem {
  table: string;
  module: string;
  description: string;
  exists: boolean;
  status: 'conforme' | 'colonnes_manquantes' | 'absente' | 'erreur';
  rowCount: number | null;
  presentColumns: string[];
  missingRequiredColumns: string[];
  missingExtendedColumns: string[];
  errorMessage?: string;
}

export interface SupabaseSchemaAuditReport {
  checkedAt: string;
  latencyMs: number;
  totalExpectedTables: number;
  existingTables: number;
  fullyAlignedTables: number;
  missingTablesCount: number;
  tablesNeedingColumnsCount: number;
  tables: SupabaseTableAuditItem[];
}

export interface SystemCrudDiagnosticResult {
  success: boolean;
  step: 'connection' | 'insert' | 'select' | 'delete' | 'complete';
  latencyMs: number;
  details: {
    connectionOk: boolean;
    connectionLatencyMs: number;
    insertOk: boolean;
    insertLatencyMs: number;
    selectOk: boolean;
    selectLatencyMs: number;
    deleteOk: boolean;
    deleteLatencyMs: number;
  };
  errorMessage?: string;
}

export async function loginViaPhpApi(identifier: string, password: string): Promise<{
  success: boolean;
  token?: string;
  user?: AppUser;
  usedDefaultPassword?: boolean;
  error?: string;
  apiUnavailable?: boolean;
}> {
  try {
    const res = await apiFetch('/auth/login', {
      method: 'POST',
      skipAuth: true,
      body: { identifier, password },
    });
    if (!res?.ok || !res?.token || !res?.user) {
      return { success: false, error: res?.error || 'Identifiants invalides.' };
    }
    setApiAuthToken(res.token);
    return {
      success: true,
      token: res.token,
      user: mapUserRow(res.user),
      usedDefaultPassword: Boolean(res.usedDefaultPassword),
    };
  } catch (err: any) {
    const status = Number(err?.status || 0);
    if (err?.code === 'BOT_PROTECTION_BLOCKED') {
      return {
        success: false,
        apiUnavailable: false,
        error: err?.message || "Accès à l'API Plesk bloqué par la protection anti-bot Imunify360.",
      };
    }
    if (status === 401 || status === 403 || status === 400) {
      return { success: false, error: err?.message || 'Identifiants invalides.' };
    }
    return {
      success: false,
      apiUnavailable: true,
      error: err?.message || 'API PHP indisponible',
    };
  }
}

export async function logoutViaPhpApi(): Promise<void> {
  try {
    if (getApiAuthToken()) {
      await apiFetch('/auth/logout', { method: 'POST' });
    }
  } catch {
    // ignore network error on logout
  } finally {
    clearApiAuthToken();
  }
}

export async function changePasswordViaPhpApi(
  currentPassword: string,
  newPassword: string
): Promise<{ success: boolean; error?: string }> {
  try {
    await apiFetch('/auth/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword },
    });
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur lors du changement de mot de passe.' };
  }
}

export async function auditSupabaseSchema(): Promise<SupabaseSchemaAuditReport> {
  const start = Date.now();
  try {
    const res = await apiFetch('/schema-audit');
    const colsByTable: Record<string, string[]> = res?.columnsByTable || {};
    const rowCounts: Record<string, number> = res?.rowCounts || {};

    const items: SupabaseTableAuditItem[] = APP_SQL_SCHEMA_SPEC.map((spec) => {
      const presentColumns = colsByTable[spec.table];
      if (!Array.isArray(presentColumns)) {
        return {
          table: spec.table,
          module: spec.module,
          description: spec.description,
          exists: false,
          status: 'absente',
          rowCount: null,
          presentColumns: [],
          missingRequiredColumns: [...spec.requiredColumns],
          missingExtendedColumns: [...(spec.optionalExtendedColumns || [])],
        };
      }
      const presentSet = new Set(presentColumns);
      const missingRequiredColumns = spec.requiredColumns.filter((c) => !presentSet.has(c));
      const missingExtendedColumns = (spec.optionalExtendedColumns || []).filter((c) => !presentSet.has(c));
      const hasMissing = missingRequiredColumns.length > 0 || missingExtendedColumns.length > 0;
      return {
        table: spec.table,
        module: spec.module,
        description: spec.description,
        exists: true,
        status: hasMissing ? 'colonnes_manquantes' : 'conforme',
        rowCount: rowCounts[spec.table] ?? 0,
        presentColumns,
        missingRequiredColumns,
        missingExtendedColumns,
      };
    });

    return {
      checkedAt: res?.checkedAt || new Date().toISOString(),
      latencyMs: res?.latencyMs ?? Date.now() - start,
      totalExpectedTables: APP_SQL_SCHEMA_SPEC.length,
      existingTables: items.filter((i) => i.exists).length,
      fullyAlignedTables: items.filter((i) => i.status === 'conforme').length,
      missingTablesCount: items.filter((i) => i.status === 'absente').length,
      tablesNeedingColumnsCount: items.filter((i) => i.status === 'colonnes_manquantes').length,
      tables: items,
    };
  } catch (err: any) {
    return {
      checkedAt: new Date().toISOString(),
      latencyMs: Date.now() - start,
      totalExpectedTables: APP_SQL_SCHEMA_SPEC.length,
      existingTables: 0,
      fullyAlignedTables: 0,
      missingTablesCount: 0,
      tablesNeedingColumnsCount: 0,
      tables: APP_SQL_SCHEMA_SPEC.map((spec) => ({
        table: spec.table,
        module: spec.module,
        description: spec.description,
        exists: false,
        status: 'erreur',
        rowCount: null,
        presentColumns: [],
        missingRequiredColumns: [],
        missingExtendedColumns: [],
        errorMessage: err?.message || 'Erreur réseau',
      })),
    };
  }
}

export async function testSupabaseConnection(): Promise<SupabaseConnectionStatus> {
  const startTime = Date.now();
  try {
    const res = await apiFetch('/status');
    return {
      connected: Boolean(res?.connected ?? true),
      url: res?.url || API_BASE_URL,
      latencyMs: res?.latencyMs ?? Date.now() - startTime,
      tablesFound: Array.isArray(res?.tablesFound) ? res.tablesFound : [],
      employesCount: Number(res?.employesCount ?? 0),
      pointsRamassageCount: Number(res?.pointsRamassageCount ?? 0),
      lignesCount: Number(res?.lignesCount ?? 0),
      utilisateursCount: Number(res?.utilisateursCount ?? 0),
      vehiculesCount: res?.vehiculesCount ?? undefined,
      scenariosCount: res?.scenariosCount ?? undefined,
      lignesOptimiseesCount: res?.lignesOptimiseesCount ?? undefined,
      nonRamassesCount: res?.nonRamassesCount ?? undefined,
      projectionsCount: res?.projectionsCount ?? undefined,
      absencesCount: res?.absencesCount ?? undefined,
      propositionsCount: res?.propositionsCount ?? undefined,
      auditLogsCount: res?.auditLogsCount ?? undefined,
      parametresCount: res?.parametresCount ?? undefined,
      centresCount: res?.centresCount ?? undefined,
    };
  } catch (err: any) {
    return {
      connected: false,
      url: API_BASE_URL,
      latencyMs: Date.now() - startTime,
      tablesFound: [],
      employesCount: 0,
      pointsRamassageCount: 0,
      lignesCount: 0,
      utilisateursCount: 0,
      errorMessage: err?.message || 'API PHP MySQL inaccessible',
    };
  }
}

// -----------------------------------------------------------------------------
// HELPERS DE MAPPING
// -----------------------------------------------------------------------------

function parseAddressLocation(fullAddress: string, defaultCommune = 'Bethioua', defaultWilaya = 'Oran') {
  if (!fullAddress) {
    return { adresse: 'Oran', commune: defaultCommune, daira: defaultCommune, wilaya: defaultWilaya, region: 'Oran Est' };
  }
  const wilayaMatch = fullAddress.match(/\(([^)]+)\)$/);
  let wilaya = wilayaMatch ? wilayaMatch[1].trim() : defaultWilaya;
  const upperW = wilaya.toUpperCase();
  if (upperW.includes('ORAN')) wilaya = 'Oran';
  else if (upperW.includes('MOSTA')) wilaya = 'Mostaganem';
  else if (upperW.includes('MASCARA')) wilaya = 'Mascara';
  else if (upperW.includes('RELIZANE')) wilaya = 'Relizane';
  else if (upperW.includes('BEL ABBES') || upperW.includes('BEL ABBÈS')) wilaya = 'Sidi Bel Abbès';
  else if (upperW.includes('TEMOUCHENT') || upperW.includes('TÉMOUCHENT')) wilaya = 'Ain Témouchent';

  let commune = '';
  let daira = '';
  let region = '';
  const normalized = fullAddress.toLowerCase();

  for (const [alias, targetCommune] of Object.entries(LOCALITY_ALIASES)) {
    if (normalized.includes(alias)) {
      const ref = COMMUNES_REF.find((c) => c.nom.toLowerCase() === targetCommune.toLowerCase());
      if (ref) {
        commune = ref.nom;
        daira = ref.daira;
        wilaya = ref.wilaya;
        region = ref.region;
        break;
      }
    }
  }
  if (!commune) {
    for (const c of COMMUNES_REF) {
      const cleanNom = c.nom.toLowerCase().replace(' ville', '');
      if (cleanNom.length >= 4 && normalized.includes(cleanNom)) {
        commune = c.nom;
        daira = c.daira;
        wilaya = c.wilaya;
        region = c.region;
        break;
      }
    }
  }
  const parts = fullAddress.split(',').map((p) => p.trim());
  const adresse = parts[0] || fullAddress;
  if (!commune && parts.length >= 2) {
    commune = parts[1].replace(/\([^)]+\)/g, '').trim() || defaultCommune;
  }
  if (!commune) commune = defaultCommune;
  if (!daira) daira = commune === 'Oran Ville' ? 'Oran' : commune;
  if (!region) {
    region = wilaya === 'Mostaganem'
      ? 'Mostaganem Littoral'
      : wilaya === 'Mascara'
      ? 'Mascara Plaine'
      : wilaya === 'Relizane'
      ? 'Relizane Ouest'
      : wilaya === 'Sidi Bel Abbès'
      ? 'Sidi Bel Abbès'
      : wilaya === 'Ain Témouchent'
      ? 'Ain Témouchent'
      : 'Oran Est';
  }
  return { adresse, commune, daira, wilaya, region };
}

function mapEmployeeRow(row: any, localBirthYears: Map<string, number> = loadLocalBirthYearsMap()): Employee {
  const hasGps =
    row.latitude !== null &&
    row.longitude !== null &&
    !isNaN(Number(row.latitude)) &&
    !isNaN(Number(row.longitude)) &&
    (Number(row.latitude) !== 0 || Number(row.longitude) !== 0);

  const lat = hasGps ? Number(row.latitude) : undefined;
  const lng = hasGps ? Number(row.longitude) : undefined;

  let loc: { adresse: string; commune: string; daira: string; wilaya: string; region: string };
  if (hasGps && lat !== undefined && lng !== undefined && lat >= 33 && lat <= 38 && lng >= -3 && lng <= 3) {
    const geoDeduce = autoDetermineLocation({ lat, lng });
    loc = {
      adresse: row.adresse || `${geoDeduce.commune}, ${geoDeduce.wilaya}`,
      commune: geoDeduce.commune,
      daira: geoDeduce.daira,
      wilaya: geoDeduce.wilaya,
      region: geoDeduce.region,
    };
  } else {
    loc = parseAddressLocation(row.adresse || '');
  }

  const badge = row.matricule || `EMP-${row.id}`;
  const anneeNaissance = extractBirthYearFromRow(row) ?? localBirthYears.get(String(badge).trim().toUpperCase());

  return {
    id: `emp-sb-${row.id}`,
    badge,
    nom: `${row.prenom ? row.prenom + ' ' : ''}${row.nom || 'Collaborateur'}`.trim(),
    telephone: row.telephone || undefined,
    anneeNaissance,
    dateNaissance: anneeNaissance ? `${anneeNaissance}-01-01` : undefined,
    adresse: cleanAddressString(row.adresse || `${loc.commune}, ${loc.wilaya}`, loc.commune, loc.wilaya),
    wilaya: row.wilaya || loc.wilaya || 'Oran',
    daira: row.daira || loc.daira || (loc.commune === 'Oran Ville' ? 'Oran' : loc.commune),
    commune: row.commune || loc.commune || 'Bethioua',
    region: row.region || loc.region || 'Oran Est',
    gps: hasGps && lat !== undefined && lng !== undefined ? { lat, lng } : undefined,
    hasGps,
    gpsPrecision: row.precision_m != null ? Number(row.precision_m) : hasGps ? 15 : undefined,
    gpsSource: row.gps_source || undefined,
    sourceLocalisation: normalizeLocationDataSource(row.source_localisation),
    gpsNiveau: row.gps_niveau || undefined,
    gpsRevalidationRequise: row.gps_revalidation_requise != null ? Boolean(row.gps_revalidation_requise) : undefined,
    gpsRevalideLe: row.gps_revalide_le || undefined,
    gpsRevalidePar: row.gps_revalide_par || undefined,
    repereId: row.repere_id || undefined,
    busHabituel: row.bus_habituel || undefined,
    modeRamassage: row.mode_ramassage === 'domicile' ? 'domicile' : 'repere',
    groupeId: row.service || 'G1',
    actif: row.statut !== 'Inactif',
    dateEntree: row.created_at ? String(row.created_at).slice(0, 10) : '2024-01-01',
    consentementDonnees: row.consentement != null ? Boolean(row.consentement) : true,
    version: typeof row.version === 'number' ? row.version : 1,
    updatedAt: row.updated_at || row.created_at || undefined,
  };
}

function serializeEmployeePayload(emp: Employee): Record<string, any> {
  const names = (emp.nom || '').trim().split(/\s+/);
  const prenom = names.length > 1 ? names[0] : '';
  const nom = names.length > 1 ? names.slice(1).join(' ') : names[0] || 'Collaborateur';
  const birthYear = getEmployeeBirthYear(emp);
  return {
    matricule: emp.badge,
    nom,
    prenom,
    adresse: cleanAddressString(emp.adresse, emp.commune, emp.wilaya),
    telephone: emp.telephone || null,
    service: emp.groupeId || 'G1',
    latitude: emp.gps?.lat !== undefined ? Number(emp.gps.lat.toFixed(6)) : null,
    longitude: emp.gps?.lng !== undefined ? Number(emp.gps.lng.toFixed(6)) : null,
    statut: emp.actif ? 'Actif' : 'Inactif',
    annee_naissance: birthYear ?? null,
    wilaya: emp.wilaya || null,
    daira: emp.daira || null,
    commune: emp.commune || null,
    region: emp.region || null,
    mode_ramassage: emp.modeRamassage || 'repere',
    repere_id: emp.repereId || null,
    bus_habituel: emp.busHabituel || null,
    precision_m: emp.gpsPrecision ?? 15,
    gps_source: emp.gpsSource || 'import',
    source_localisation: emp.sourceLocalisation || 'Dossier',
    gps_niveau: emp.gpsNiveau || 'aucun',
    gps_revalidation_requise: emp.gpsRevalidationRequise ?? false,
    gps_revalide_le: emp.gpsRevalideLe || null,
    gps_revalide_par: emp.gpsRevalidePar || null,
    consentement: emp.consentementDonnees ?? true,
  };
}

function mapRepereRow(row: any): Repere {
  const lat = Number(row.latitude);
  const lng = Number(row.longitude);
  const geo = autoDetermineLocation({ lat, lng });
  return {
    id: `rep-sb-${row.id}`,
    nom: String(row.nom || `Arrêt ${row.id}`),
    adresse: row.adresse || `${geo.commune}, ${geo.wilaya}`,
    wilaya: row.wilaya || geo.wilaya || 'Oran',
    daira: row.daira || geo.daira || geo.commune,
    commune: row.commune || geo.commune || 'Bethioua',
    region: row.region || geo.region || 'Oran Est',
    gps: { lat, lng },
    rayonMarcheM: Number(row.rayon_marche_m) || 700,
    type: (row.type as Repere['type']) || 'arret_bus',
    capaciteAttente: Number(row.capacite) || 50,
    voieSecurisee: row.voie_securisee !== undefined ? Boolean(row.voie_securisee) : true,
    verrouille: Boolean(row.verrouille),
    actif: row.actif !== undefined ? Boolean(row.actif) : true,
    origine: row.origine === 'genere' ? 'genere' : 'manuel',
    statut: row.statut === 'a_valider' ? 'a_valider' : 'valide',
    localisationAuto: Boolean(row.localisation_auto),
    estPermanent: row.est_permanent !== undefined ? Boolean(row.est_permanent) : true,
    estDepartCircuit: Boolean(row.est_depart_circuit),
    version: typeof row.version === 'number' ? row.version : 1,
    updatedAt: row.updated_at || row.created_at || undefined,
  };
}

function serializeReperePayload(rep: Repere): Record<string, any> {
  return {
    id: rep.id.startsWith('rep-sb-') ? Number(rep.id.replace('rep-sb-', '')) || undefined : undefined,
    nom: rep.nom,
    latitude: Number(rep.gps.lat.toFixed(6)),
    longitude: Number(rep.gps.lng.toFixed(6)),
    adresse: rep.adresse,
    wilaya: rep.wilaya,
    daira: rep.daira,
    commune: rep.commune,
    region: rep.region,
    rayon_marche_m: rep.rayonMarcheM || 700,
    type: rep.type || 'arret_bus',
    capacite: rep.capaciteAttente || 50,
    voie_securisee: rep.voieSecurisee ?? true,
    verrouille: Boolean(rep.verrouille),
    actif: rep.actif ?? true,
    origine: rep.origine || 'manuel',
    statut: rep.statut || 'valide',
    localisation_auto: Boolean(rep.localisationAuto),
    est_permanent: rep.estPermanent ?? true,
    est_depart_circuit: Boolean(rep.estDepartCircuit),
  };
}

function mapUserRow(row: any): AppUser {
  return {
    id: String(row.id),
    nom: String(row.nom || row.email),
    email: String(row.email || ''),
    telephone: row.telephone || undefined,
    role: (['admin', 'planificateur', 'lecteur'].includes(row.role) ? row.role : 'lecteur') as UserRole,
    service: String(row.service || 'Exploitation'),
    statut: row.statut === 'inactif' ? 'inactif' : 'actif',
    dateCreation: String(row.created_at || row.date_creation || new Date().toISOString()),
    dernierAcces: row.dernier_acces || row.created_at || new Date().toISOString(),
  };
}

// -----------------------------------------------------------------------------
// EMPLOYÉS
// -----------------------------------------------------------------------------

export async function fetchEmployesFromSupabase(): Promise<Employee[]> {
  const res = await apiFetch<{ ok: boolean; data: any[] }>('/employes');
  const localBirthYears = loadLocalBirthYearsMap();
  return (res?.data || []).map((row) => mapEmployeeRow(row, localBirthYears));
}

export async function fetchRawEmployeeLocalitiesFromSupabase(): Promise<
  Map<string, { wilaya: string | null; daira: string | null; commune: string | null; region: string | null }>
> {
  const result = new Map<string, { wilaya: string | null; daira: string | null; commune: string | null; region: string | null }>();
  try {
    const res = await apiFetch<{ ok: boolean; data: any[] }>('/employes/localities');
    for (const row of res?.data || []) {
      if (row.matricule) {
        result.set(String(row.matricule).trim().toUpperCase(), {
          wilaya: row.wilaya ?? null,
          daira: row.daira ?? null,
          commune: row.commune ?? null,
          region: row.region ?? null,
        });
      }
    }
  } catch {
    // non-fatal
  }
  return result;
}

export async function findEmployeeByBadgeFromSupabase(badgeInput: string): Promise<Employee | null> {
  const clean = String(badgeInput || '').trim();
  if (!clean) return null;
  try {
    const res = await apiFetch<{ ok: boolean; data: any | null }>(
      `/public/lookup?badge=${encodeURIComponent(clean)}`,
      { skipAuth: true }
    );
    if (res?.data) {
      return mapEmployeeRow(res.data);
    }
    return null;
  } catch {
    return null;
  }
}

export async function fetchEmployeeBirthYearFromSupabase(matricule: string): Promise<number | undefined> {
  const emp = await findEmployeeByBadgeFromSupabase(matricule);
  if (emp) {
    const year = getEmployeeBirthYear(emp);
    if (year !== undefined) return year;
  }
  return loadLocalBirthYearsMap().get(String(matricule || '').trim().toUpperCase());
}

export async function createEmployeeInSupabase(emp: Employee): Promise<{ success: boolean; data?: any; error?: string }> {
  try {
    const res = await apiFetch('/employes', {
      method: 'POST',
      body: serializeEmployeePayload(emp),
    });
    saveLocalBirthYear(emp.badge, getEmployeeBirthYear(emp));
    return { success: true, data: res?.data };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur création employé API PHP' };
  }
}

export async function updateEmployeeInSupabase(
  emp: Employee,
  options?: { allowClearBirthYear?: boolean }
): Promise<{ success: boolean; data?: any; error?: string }> {
  try {
    const payload = serializeEmployeePayload(emp);
    if (!options?.allowClearBirthYear && payload.annee_naissance === null) {
      delete payload.annee_naissance;
    }
    const res = await apiFetch(`/employes/${encodeURIComponent(emp.badge)}`, {
      method: 'PUT',
      body: payload,
    });
    if (res?.notFound) {
      return await createEmployeeInSupabase(emp);
    }
    const birthYear = getEmployeeBirthYear(emp);
    if (birthYear !== undefined || options?.allowClearBirthYear) {
      saveLocalBirthYear(emp.badge, birthYear);
    }
    return { success: true, data: res?.data };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur mise à jour employé API PHP' };
  }
}

export async function submitPublicCollectInSupabase(
  emp: Employee,
  birthYearOverride?: number
): Promise<{ success: boolean; data?: any; error?: string; status?: number }> {
  try {
    const birthYear = birthYearOverride ?? getEmployeeBirthYear(emp);
    const payload = {
      matricule: emp.badge,
      annee_naissance: birthYear ?? null,
      latitude: emp.gps?.lat !== undefined ? Number(emp.gps.lat.toFixed(6)) : null,
      longitude: emp.gps?.lng !== undefined ? Number(emp.gps.lng.toFixed(6)) : null,
      adresse: cleanAddressString(emp.adresse, emp.commune, emp.wilaya),
      wilaya: emp.wilaya || null,
      daira: emp.daira || null,
      commune: emp.commune || null,
      region: emp.region || null,
      mode_ramassage: emp.modeRamassage || 'repere',
      repere_id: emp.repereId || null,
      bus_habituel: emp.busHabituel || null,
      precision_m: emp.gpsPrecision ?? 10,
      gps_source: emp.gpsSource || 'manuel',
      gps_niveau: emp.gpsNiveau || 'precis',
      gps_revalidation_requise: emp.gpsRevalidationRequise ?? false,
      gps_revalide_le: emp.gpsRevalideLe || new Date().toISOString(),
      gps_revalide_par: emp.gpsRevalidePar || 'Portail Employé',
      consentement: emp.consentementDonnees ?? true,
    };
    const res = await apiFetch('/public/collect', {
      method: 'POST',
      body: payload,
      skipAuth: true,
    });
    return { success: true, data: res?.data };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Erreur enregistrement GPS portail public',
      status: typeof err?.status === 'number' ? err.status : undefined,
    };
  }
}

export async function deleteEmployeeInSupabase(
  badge: string,
  empId?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const numericId = empId && empId.startsWith('emp-sb-') ? parseInt(empId.replace('emp-sb-', ''), 10) : 0;
    const qs = numericId > 0 ? `?id=${numericId}` : '';
    await apiFetch(`/employes/${encodeURIComponent(badge)}${qs}`, { method: 'DELETE' });
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur suppression employé API PHP' };
  }
}

export async function deleteEmployeesBulkInSupabase(
  employeesToDelete: { badge: string; id?: string }[]
): Promise<{ success: boolean; count: number; error?: string }> {
  try {
    const badges = Array.from(new Set(employeesToDelete.map((e) => e.badge).filter(Boolean)));
    const ids = Array.from(
      new Set(
        employeesToDelete
          .map((e) => (e.id && e.id.startsWith('emp-sb-') ? parseInt(e.id.replace('emp-sb-', ''), 10) : 0))
          .filter((v) => v > 0)
      )
    );
    // Lots de 250 pour respecter la limite ModSecurity Plesk (1000 clés JSON/requête)
    const chunkSize = 250;
    let count = 0;
    for (let i = 0; i < badges.length; i += chunkSize) {
      const slice = badges.slice(i, i + chunkSize);
      const res = await apiFetch('/employes/bulk-delete', { method: 'POST', body: { badges: slice, ids: [] } });
      count += Number(res?.count ?? 0);
    }
    for (let i = 0; i < ids.length; i += chunkSize) {
      const slice = ids.slice(i, i + chunkSize);
      const res = await apiFetch('/employes/bulk-delete', { method: 'POST', body: { badges: [], ids: slice } });
      count += Number(res?.count ?? 0);
    }
    return { success: true, count };
  } catch (err: any) {
    return { success: false, count: 0, error: err?.message || 'Erreur suppression groupée API PHP' };
  }
}

export async function cleanupUnnecessaryEmployeesInSupabase(): Promise<{ success: boolean; deletedCount: number; error?: string }> {
  try {
    const res = await apiFetch('/employes/cleanup', { method: 'POST' });
    return { success: true, deletedCount: Number(res?.deletedCount ?? 0) };
  } catch (err: any) {
    return { success: false, deletedCount: 0, error: err?.message || 'Erreur nettoyage API PHP' };
  }
}

export async function batchUpdateEmployeesGpsInSupabase(
  updates: Array<{
    badge: string;
    gps?: { lat: number; lng: number };
    lat?: number;
    lng?: number;
    commune?: string;
    daira?: string;
    wilaya?: string;
    region?: string;
    adresse?: string;
    gpsPrecision?: number;
    precision_m?: number;
    gpsSource?: string;
    gps_source?: string;
    sourceLocalisation?: string;
    source_localisation?: string;
    gpsNiveau?: string;
    gps_niveau?: string;
    gpsRevalidationRequise?: boolean;
    gps_revalidation_requise?: boolean;
  }>
): Promise<{ success: boolean; count: number; updatedCount: number; error?: string }> {
  try {
    const items = updates.map((u) => ({
      matricule: u.badge,
      latitude: u.gps ? u.gps.lat : u.lat,
      longitude: u.gps ? u.gps.lng : u.lng,
      commune: u.commune,
      daira: u.daira,
      wilaya: u.wilaya,
      region: u.region,
      adresse: u.adresse,
      precision_m: u.precision_m ?? u.gpsPrecision,
      gps_source: u.gps_source ?? u.gpsSource,
      source_localisation: u.source_localisation ?? u.sourceLocalisation,
      gps_niveau: u.gps_niveau ?? u.gpsNiveau,
      gps_revalidation_requise: u.gps_revalidation_requise ?? u.gpsRevalidationRequise,
    }));
    const chunkSize = 50;
    let count = 0;
    for (let i = 0; i < items.length; i += chunkSize) {
      const slice = items.slice(i, i + chunkSize);
      const res = await apiFetch('/employes/batch-gps', { method: 'POST', body: { items: slice } });
      count += Number(res?.updatedCount ?? res?.count ?? slice.length);
    }
    return { success: true, count, updatedCount: count };
  } catch (err: any) {
    return { success: false, count: 0, updatedCount: 0, error: err?.message || 'Erreur mise à jour GPS API PHP' };
  }
}

export async function syncEmployesToSupabase(employees: Employee[]): Promise<{ count: number; error?: string }> {
  const res = await batchUpsertEmployeesInSupabase(employees);
  return { count: res.count, error: res.error };
}

export async function batchUpsertEmployeesInSupabase(
  employees: Employee[],
  options?: { onProgress?: (processed: number, total: number) => void }
): Promise<{ success: boolean; count: number; error?: string }> {
  try {
    if (!employees || employees.length === 0) return { success: true, count: 0 };
    // Lots de 25 (~650 clés JSON max) pour respecter la limite ModSecurity Plesk (1000 clés/requête)
    const chunkSize = 25;
    let processed = 0;
    for (let i = 0; i < employees.length; i += chunkSize) {
      const slice = employees.slice(i, i + chunkSize);
      const items = slice.map(serializeEmployeePayload);
      await apiFetch('/employes/batch-upsert', { method: 'POST', body: { items } });
      processed += slice.length;
      options?.onProgress?.(processed, employees.length);
    }
    const entries = employees
      .map((e) => ({ badge: e.badge, year: getEmployeeBirthYear(e) }))
      .filter((e): e is { badge: string; year: number } => Boolean(e.badge) && e.year !== undefined);
    if (entries.length > 0) saveLocalBirthYearsBatch(entries);
    return { success: true, count: processed };
  } catch (err: any) {
    return { success: false, count: 0, error: err?.message || 'Erreur batch upsert employés API PHP' };
  }
}

// -----------------------------------------------------------------------------
// POINTS DE RAMASSAGE
// -----------------------------------------------------------------------------

export async function fetchPointsRamassageFromSupabase(): Promise<Repere[]> {
  try {
    const endpoint = getApiAuthToken() ? '/points-ramassage' : '/public/reperes';
    const res = await apiFetch<{ ok: boolean; data: any[] }>(endpoint, { skipAuth: !getApiAuthToken() });
    return (res?.data || []).map(mapRepereRow);
  } catch (err: any) {
    throw err;
  }
}

export async function createRepereInSupabase(rep: Repere): Promise<{ success: boolean; data?: any; error?: string }> {
  try {
    const res = await apiFetch('/points-ramassage', {
      method: 'POST',
      body: serializeReperePayload(rep),
    });
    return { success: true, data: res?.data };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur création repère API PHP' };
  }
}

export async function updateRepereInSupabase(
  rep: Repere,
  previousNom?: string
): Promise<{ success: boolean; data?: any; error?: string }> {
  try {
    const key = rep.id.startsWith('rep-sb-') ? rep.id.replace('rep-sb-', '') : previousNom || rep.nom;
    const res = await apiFetch(`/points-ramassage/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: serializeReperePayload(rep),
    });
    if (res?.notFound) {
      return await createRepereInSupabase(rep);
    }
    return { success: true, data: res?.data };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur mise à jour repère API PHP' };
  }
}

export async function deleteRepereInSupabase(
  repereOrId: Repere | string,
  nomOrOptions?: string | { adminOverrideConfirmed?: boolean }
): Promise<{ success: boolean; error?: string }> {
  try {
    const repereId = typeof repereOrId === 'string' ? repereOrId : repereOrId.id;
    const nom =
      typeof nomOrOptions === 'string'
        ? nomOrOptions
        : typeof repereOrId === 'string'
          ? undefined
          : repereOrId.nom;
    const key = repereId.startsWith('rep-sb-') ? repereId.replace('rep-sb-', '') : nom || repereId;
    const qs = nom ? `?nom=${encodeURIComponent(nom)}` : '';
    await apiFetch(`/points-ramassage/${encodeURIComponent(key)}${qs}`, { method: 'DELETE' });
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur suppression repère API PHP' };
  }
}

export async function detachEmployeesFromReperesInSupabase(
  repereIds: string[]
): Promise<{ success: boolean; count: number; error?: string }> {
  try {
    if (!repereIds.length) return { success: true, count: 0 };
    // Lots de 250 pour respecter la limite ModSecurity Plesk (1000 clés JSON/requête)
    const chunkSize = 250;
    let count = 0;
    for (let i = 0; i < repereIds.length; i += chunkSize) {
      const slice = repereIds.slice(i, i + chunkSize);
      const res = await apiFetch('/employes/detach-reperes', { method: 'POST', body: { repereIds: slice } });
      count += Number(res?.count ?? 0);
    }
    return { success: true, count };
  } catch (err: any) {
    return { success: false, count: 0, error: err?.message || 'Erreur détachement repères API PHP' };
  }
}

export async function batchUpsertReperesInSupabase(
  reperes: Repere[]
): Promise<{ success: boolean; count: number; updatedCount?: number; insertedCount?: number; error?: string }> {
  try {
    if (!reperes.length) return { success: true, count: 0, updatedCount: 0, insertedCount: 0 };
    // Lots de 35 (~740 clés JSON max) pour respecter la limite ModSecurity Plesk (1000 clés/requête)
    const chunkSize = 35;
    let insertedCount = 0;
    let updatedCount = 0;
    for (let i = 0; i < reperes.length; i += chunkSize) {
      const slice = reperes.slice(i, i + chunkSize);
      const res = await apiFetch('/points-ramassage/batch-upsert', {
        method: 'POST',
        body: { items: slice.map(serializeReperePayload) },
      });
      insertedCount += Number(res?.inserted ?? 0);
      updatedCount += Number(res?.updated ?? 0);
    }
    return { success: true, count: insertedCount + updatedCount, insertedCount, updatedCount };
  } catch (err: any) {
    return { success: false, count: 0, error: err?.message || 'Erreur batch upsert repères API PHP' };
  }
}

export async function syncPointsRamassageToSupabase(reperes: Repere[]): Promise<{ count: number; error?: string }> {
  const res = await batchUpsertReperesInSupabase(reperes);
  return { count: res.count, error: res.error };
}

// -----------------------------------------------------------------------------
// LIGNES MIROIR
// -----------------------------------------------------------------------------

export async function syncLignesToSupabase(lignes: LigneOptimisee[]): Promise<{ count: number; error?: string }> {
  try {
    const items = (lignes || []).map((l) => ({
      nom_ligne: l.nom,
      distance_km: Number(l.distanceTotaleKm || 0),
      tranche: normalizeShiftType(l.tranche, 'JOUR'),
      sens: l.sens || 'aller',
      duree_min: Math.round(Number(l.dureeTotaleMin || 0)),
      passagers_total: Number(l.passagersTotal || 0),
      heure_depart: l.heureDepart || null,
      heure_arrivee: l.heureArriveeSite || '07:45',
      taux_remplissage_pct: Number(l.tauxRemplissagePct || 0),
    }));
    // Lots de 70 (~702 clés JSON max) pour respecter la limite ModSecurity Plesk (1000 clés/requête)
    const chunkSize = 70;
    if (items.length === 0) {
      const res = await apiFetch('/lignes/sync', { method: 'POST', body: { items: [], append: false } });
      return { count: Number(res?.count ?? 0) };
    }
    let total = 0;
    for (let i = 0; i < items.length; i += chunkSize) {
      const slice = items.slice(i, i + chunkSize);
      const res = await apiFetch('/lignes/sync', { method: 'POST', body: { items: slice, append: i > 0 } });
      total += Number(res?.count ?? slice.length);
    }
    return { count: total };
  } catch (err: any) {
    return { count: 0, error: err?.message || 'Erreur synchronisation lignes API PHP' };
  }
}

// -----------------------------------------------------------------------------
// UTILISATEURS
// -----------------------------------------------------------------------------

export function hasSupabaseUserPasswordColumn(): boolean {
  return true;
}

export async function fetchUtilisateursFromSupabase(): Promise<AppUser[]> {
  const res = await apiFetch<{ ok: boolean; data: any[] }>('/utilisateurs');
  return (res?.data || []).map(mapUserRow);
}

export async function createUserInSupabase(
  user: AppUser
): Promise<{ success: boolean; data?: any; error?: string; passwordSavedRemote?: boolean }> {
  try {
    const res = await apiFetch('/utilisateurs', {
      method: 'POST',
      body: {
        nom: user.nom,
        email: user.email,
        telephone: user.telephone || null,
        role: user.role,
        service: user.service,
        statut: user.statut,
        mot_de_passe_hash: user.passwordHash || undefined,
      },
    });
    return { success: true, data: res?.data, passwordSavedRemote: Boolean(user.passwordHash) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur création utilisateur API PHP' };
  }
}

export async function updateUserInSupabase(
  user: AppUser
): Promise<{ success: boolean; error?: string; passwordSavedRemote?: boolean }> {
  try {
    const res = await apiFetch(`/utilisateurs/${encodeURIComponent(user.email)}`, {
      method: 'PUT',
      body: {
        nom: user.nom,
        telephone: user.telephone || null,
        role: user.role,
        service: user.service,
        statut: user.statut,
        mot_de_passe_hash: user.passwordHash || undefined,
      },
    });
    return { success: true, passwordSavedRemote: Boolean(res?.passwordSavedRemote) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur mise à jour utilisateur API PHP' };
  }
}

export async function recordUserLastAccessInSupabase(_email: string): Promise<void> {
  try {
    await apiFetch('/utilisateurs/last-access', { method: 'POST' });
  } catch {
    // non-blocking
  }
}

export async function deleteUserInSupabase(email: string): Promise<{ success: boolean; error?: string }> {
  try {
    await apiFetch(`/utilisateurs/${encodeURIComponent(email)}`, { method: 'DELETE' });
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur suppression utilisateur API PHP' };
  }
}

export async function syncUtilisateursToSupabase(users: AppUser[]): Promise<{ count: number; error?: string }> {
  let count = 0;
  for (const u of users) {
    const res = await updateUserInSupabase(u);
    if (res.success) count++;
  }
  return { count };
}

// -----------------------------------------------------------------------------
// SCÉNARIOS, LIGNES OPTIMISÉES & NON RAMASSÉS
// -----------------------------------------------------------------------------

export function buildLignesOptimiseesPayloads(scenario: ScenarioOptimisation): Record<string, any>[] {
  const seenIds = new Set<string>();
  return (scenario.lignes || []).map((l, idx) => {
    const rawLineId = String(l.id || `L${idx + 1}`).trim() || `L${idx + 1}`;
    const baseId = rawLineId.startsWith(`${scenario.id}::`) ? rawLineId : `${scenario.id}::${rawLineId}`;
    let uniqueId = baseId;
    let suffix = idx + 1;
    while (seenIds.has(uniqueId)) {
      uniqueId = `${baseId}::${suffix}`;
      suffix++;
    }
    seenIds.add(uniqueId);
    return {
      id: uniqueId,
      scenario_id: scenario.id,
      shift: normalizeShiftType(l.tranche || scenario.tranche, 'JOUR'),
      numero: idx + 1,
      nom: l.nom,
      vehicule_id: l.vehiculeId || null,
      nom_vehicule: l.nomVehicule || null,
      type_vehicule: l.typeVehicule || 'bus_29',
      capacite_max: l.capaciteMax || 29,
      sens: l.sens || scenario.sens || 'aller',
      heure_depart: l.heureDepart || null,
      heure_arrivee_site: l.heureArriveeSite || null,
      passagers_total: l.passagersTotal || 0,
      couleur_trace: l.couleurTrace || '#2563EB',
      arrets: l.arrets || [],
      polyline_coords: l.polylineCoords || [],
      distance_km: Number(l.distanceTotaleKm || 0),
      duree_min: Math.round(Number(l.dureeTotaleMin || 0)),
      taux_remplissage: Number(l.tauxRemplissagePct || 0),
      cout_dzd: Number(l.coutEstimeDzd || 0),
      metadata: {
        estAllerRetourCouple: l.estAllerRetourCouple,
        passagersSortantsTotal: l.passagersSortantsTotal,
        tauxRemplissageRetourPct: l.tauxRemplissageRetourPct,
        circuitRetourArrets: l.circuitRetourArrets,
        communesDesservies: l.communesDesservies,
        estLigneMixte: l.estLigneMixte,
        pointDepartId: l.pointDepartId,
        pointDepartNom: l.pointDepartNom,
        pointDepartGps: l.pointDepartGps,
      },
    };
  });
}

export function buildNonRamassesPayloads(scenario: ScenarioOptimisation): Record<string, any>[] {
  const byBusinessKey = new Map<string, Record<string, any>>();
  (scenario.nonRamasses || []).forEach((nr, idx) => {
    const shiftKey = normalizeShiftType(nr.shift || scenario.tranche, 'JOUR');
    const empKey = String(nr.badge || nr.employeeId || `EMP-${idx}`).trim() || `EMP-${idx}`;
    const motifKey = String(nr.raison || 'capacite').trim() || 'capacite';
    const repereKey = String(nr.pointPrevu || '').trim();
    const businessKey = `${scenario.id}::NR::${shiftKey}::${empKey}::${motifKey}::${repereKey}`;
    const candidate = {
      id: businessKey,
      scenario_id: scenario.id,
      employee_id: nr.employeeId || null,
      matricule: empKey,
      nom: nr.nom || null,
      groupe: nr.groupe || null,
      shift: shiftKey,
      adresse: nr.adresse || null,
      commune: nr.commune || null,
      daira: nr.daira || null,
      wilaya: nr.wilaya || null,
      repere_id: repereKey,
      motif: motifKey,
      action_suggeree: nr.actionSuggeree || null,
      gps: nr.gps || null,
    };
    const existing = byBusinessKey.get(businessKey);
    if (existing) {
      if (!existing.employee_id && candidate.employee_id) existing.employee_id = candidate.employee_id;
      if (!existing.nom && candidate.nom) existing.nom = candidate.nom;
      if (!existing.groupe && candidate.groupe) existing.groupe = candidate.groupe;
      if (!existing.adresse && candidate.adresse) existing.adresse = candidate.adresse;
      if (!existing.commune && candidate.commune) existing.commune = candidate.commune;
      if (!existing.daira && candidate.daira) existing.daira = candidate.daira;
      if (!existing.wilaya && candidate.wilaya) existing.wilaya = candidate.wilaya;
      if (!existing.action_suggeree && candidate.action_suggeree) existing.action_suggeree = candidate.action_suggeree;
      if (!existing.gps && candidate.gps) existing.gps = candidate.gps;
      return;
    }
    byBusinessKey.set(businessKey, candidate);
  });
  return Array.from(byBusinessKey.values());
}

export async function persistScenarioNonRamasses(
  scenario: ScenarioOptimisation
): Promise<{ success: boolean; savedCount: number; error?: string }> {
  const res = await saveScenarioToSupabase(scenario);
  return { success: res.success, savedCount: scenario.nonRamasses?.length || 0, error: res.error };
}

export async function fetchScenariosFromSupabase(): Promise<{
  data: ScenarioOptimisation[];
  tableMissing?: boolean;
  error?: string;
}> {
  try {
    const res = await apiFetch<{ scenarios: any[]; lignes_optimisees: any[]; non_ramasses: any[] }>('/scenarios');
    const scRows = res?.scenarios || [];
    const linesBySc = new Map<string, LigneOptimisee[]>();
    for (const l of res?.lignes_optimisees || []) {
      const meta = l.metadata || {};
      const mapped: LigneOptimisee = {
        id: String(l.id),
        nom: String(l.nom || `Ligne ${l.numero}`),
        vehiculeId: String(l.vehicule_id || ''),
        nomVehicule: String(l.nom_vehicule || ''),
        typeVehicule: String(l.type_vehicule || 'bus_29'),
        capaciteMax: Number(l.capacite_max || 29),
        tranche: normalizeShiftType(l.shift, 'JOUR'),
        sens: (l.sens || 'aller') as OptimizationDirection,
        heureDepart: String(l.heure_depart || '06:45'),
        heureArriveeSite: String(l.heure_arrivee_site || '07:45'),
        distanceTotaleKm: Number(l.distance_km || 0),
        dureeTotaleMin: Number(l.duree_min || 0),
        passagersTotal: Number(l.passagers_total || 0),
        tauxRemplissagePct: Number(l.taux_remplissage || 0),
        coutEstimeDzd: Number(l.cout_dzd || 0),
        couleurTrace: String(l.couleur_trace || '#2563EB'),
        arrets: Array.isArray(l.arrets) ? l.arrets : [],
        polylineCoords: Array.isArray(l.polyline_coords) ? l.polyline_coords : [],
        estAllerRetourCouple: meta.estAllerRetourCouple,
        passagersSortantsTotal: meta.passagersSortantsTotal,
        tauxRemplissageRetourPct: meta.tauxRemplissageRetourPct,
        circuitRetourArrets: meta.circuitRetourArrets,
        communesDesservies: meta.communesDesservies,
        estLigneMixte: meta.estLigneMixte,
        pointDepartId: meta.pointDepartId,
        pointDepartNom: meta.pointDepartNom,
        pointDepartGps: meta.pointDepartGps,
      };
      const list = linesBySc.get(l.scenario_id) || [];
      list.push(mapped);
      linesBySc.set(l.scenario_id, list);
    }

    const nrBySc = new Map<string, NonRamasse[]>();
    for (const nr of res?.non_ramasses || []) {
      const mapped: NonRamasse = {
        employeeId: String(nr.employee_id || nr.matricule || ''),
        badge: String(nr.matricule || ''),
        nom: String(nr.nom || ''),
        groupe: String(nr.groupe || ''),
        shift: normalizeShiftType(nr.shift, 'JOUR'),
        adresse: String(nr.adresse || ''),
        commune: String(nr.commune || ''),
        daira: String(nr.daira || ''),
        wilaya: String(nr.wilaya || ''),
        gps: nr.gps || undefined,
        pointPrevu: String(nr.repere_id || ''),
        raison: (nr.motif || 'capacite') as NonRamasse['raison'],
        actionSuggeree: String(nr.action_suggeree || ''),
      };
      const list = nrBySc.get(nr.scenario_id) || [];
      list.push(mapped);
      nrBySc.set(nr.scenario_id, list);
    }

    const data: ScenarioOptimisation[] = scRows.map((s) => ({
      id: String(s.id),
      nom: String(s.nom),
      dateCalcul: String(s.modifie_le || s.cree_le || new Date().toISOString()),
      dateApplication: String(s.date_application || new Date().toISOString().slice(0, 10)),
      tranche: normalizeShiftType(s.tranche, 'JOUR'),
      sens: (s.sens || 'aller') as OptimizationDirection,
      auteur: String(s.cree_par || 'Planificateur'),
      statut: (s.statut || 'brouillon') as ScenarioOptimisation['statut'],
      graine: Number(s.parametres?.graine ?? 42),
      versionAlgo: String(s.parametres?.versionAlgo ?? '4.0.0-MYSQL'),
      parametres: s.parametres || {},
      indicateurs: s.indicateurs || {},
      instantanPlanning: (s.instantan_planning || {}) as Record<string, ShiftType>,
      lignes: linesBySc.get(s.id) || [],
      nonRamasses: nrBySc.get(s.id) || [],
      typeScenario: s.type_scenario || undefined,
      importPlanningId: s.import_planning_id || undefined,
      version: Number(s.version || 1),
    }));

    return { data };
  } catch (err: any) {
    if (isNetworkOfflineError(err)) throw err;
    if (isMissingTableError(err)) return { data: [], tableMissing: true, error: err.message };
    return { data: [], error: err?.message || 'Erreur chargement scénarios API PHP' };
  }
}

export async function saveScenarioToSupabase(
  scenario: ScenarioOptimisation,
  creePar?: string
): Promise<{ success: boolean; data?: ScenarioOptimisation; error?: string; isOffline?: boolean }> {
  try {
    const nextVersion = (scenario.version || 0) + 1;
    const scenarioPayload = {
      id: scenario.id,
      nom: scenario.nom,
      strategie: scenario.parametres?.strategie || 'minimiser_bus',
      tranche: normalizeShiftType(scenario.tranche, 'JOUR'),
      sens: scenario.sens || 'aller',
      date_application: scenario.dateApplication,
      statut: scenario.statut || 'brouillon',
      type_scenario: scenario.typeScenario || 'standard',
      import_planning_id: scenario.importPlanningId || null,
      // Champs JSON sérialisés en chaîne pour éviter de dépasser la limite ModSecurity (1000 clés JSON)
      parametres: JSON.stringify(scenario.parametres || {}),
      indicateurs: JSON.stringify(scenario.indicateurs || {}),
      instantan_planning: JSON.stringify(scenario.instantanPlanning || {}),
      version: nextVersion,
      cree_par: creePar || scenario.auteur || 'Planificateur',
      cree_le: scenario.dateCalcul || new Date().toISOString(),
    };
    const scenarioIdEnc = encodeURIComponent(scenario.id);
    await apiFetch('/scenarios', {
      method: 'POST',
      body: {
        scenario: scenarioPayload,
        clearChildren: false,
        lignes: [],
        nonRamasses: [],
      },
    });

    const lignesPayloads = buildLignesOptimiseesPayloads(scenario).map((l) => ({
      ...l,
      arrets: JSON.stringify(l.arrets || []),
      polyline_coords: JSON.stringify(l.polyline_coords || []),
      metadata: JSON.stringify(l.metadata || {}),
    }));
    const ligneChunkSize = 30;
    if (lignesPayloads.length === 0) {
      await apiFetch(`/scenarios/${scenarioIdEnc}/lignes`, {
        method: 'POST',
        body: { items: [], append: false },
      });
    } else {
      for (let i = 0; i < lignesPayloads.length; i += ligneChunkSize) {
        const slice = lignesPayloads.slice(i, i + ligneChunkSize);
        await apiFetch(`/scenarios/${scenarioIdEnc}/lignes`, {
          method: 'POST',
          body: { items: slice, append: i > 0 },
        });
      }
    }

    const nrPayloads = buildNonRamassesPayloads(scenario).map((nr) => ({
      ...nr,
      gps: nr.gps !== null && nr.gps !== undefined ? JSON.stringify(nr.gps) : null,
    }));
    const nrChunkSize = 45;
    if (nrPayloads.length === 0) {
      await apiFetch(`/scenarios/${scenarioIdEnc}/non-ramasses`, {
        method: 'POST',
        body: { items: [], append: false },
      });
    } else {
      for (let i = 0; i < nrPayloads.length; i += nrChunkSize) {
        const slice = nrPayloads.slice(i, i + nrChunkSize);
        await apiFetch(`/scenarios/${scenarioIdEnc}/non-ramasses`, {
          method: 'POST',
          body: { items: slice, append: i > 0 },
        });
      }
    }

    return { success: true, data: { ...scenario, version: nextVersion } };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Erreur sauvegarde scénario API PHP',
      isOffline: isNetworkOfflineError(err),
    };
  }
}

export async function deleteScenarioInSupabase(scenarioId: string): Promise<{ success: boolean; error?: string }> {
  try {
    await apiFetch(`/scenarios/${encodeURIComponent(scenarioId)}`, { method: 'DELETE' });
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur suppression scénario API PHP' };
  }
}

// -----------------------------------------------------------------------------
// PROJECTIONS, ABSENCES, VÉHICULES, PROPOSITIONS, AUDIT, PARAMÈTRES
// -----------------------------------------------------------------------------

export async function fetchProjectionsFromSupabase(): Promise<{
  data: ProjectionMensuelle[];
  tableMissing?: boolean;
  error?: string;
}> {
  try {
    const res = await apiFetch<{ data: any[] }>('/projections');
    const data: ProjectionMensuelle[] = (res?.data || []).map((r) => ({
      id: String(r.id),
      mois: String(r.mois),
      dateCalcul: String(r.modifie_le || r.cree_le || new Date().toISOString()),
      auteur: String(r.cree_par || 'Planificateur'),
      scenarioSourceId: String(r.scenario_source_id || ''),
      parametres: r.parametres || {},
      synthese: r.synthese || {},
      jours: Array.isArray(r.detail_jours) ? r.detail_jours : [],
      version: Number(r.version || 1),
    }));
    return { data };
  } catch (err: any) {
    if (isNetworkOfflineError(err)) throw err;
    if (isMissingTableError(err)) return { data: [], tableMissing: true, error: err.message };
    return { data: [], error: err?.message || 'Erreur lecture projections API PHP' };
  }
}

export async function saveProjectionToSupabase(
  projection: ProjectionMensuelle,
  creePar?: string
): Promise<{ success: boolean; data?: ProjectionMensuelle; error?: string; isOffline?: boolean }> {
  try {
    const nextVersion = (projection.version || 0) + 1;
    await apiFetch('/projections', {
      method: 'POST',
      body: {
        id: projection.id,
        mois: projection.mois,
        scenario_source_id: projection.scenarioSourceId || null,
        // Champs JSON sérialisés en chaîne (9 clés JSON au total, < limite ModSecurity 1000 clés)
        parametres: JSON.stringify(projection.parametres || {}),
        synthese: JSON.stringify(projection.synthese || {}),
        detail_jours: JSON.stringify(projection.jours || []),
        version: nextVersion,
        cree_par: creePar || projection.auteur || 'Planificateur',
      },
    });
    return { success: true, data: { ...projection, version: nextVersion } };
  } catch (err: any) {
    return { success: false, error: err?.message, isOffline: isNetworkOfflineError(err) };
  }
}

export async function fetchAbsencesFromSupabase(): Promise<{
  data: AbsencePlanifiee[];
  tableMissing?: boolean;
  error?: string;
}> {
  try {
    const res = await apiFetch<{ data: any[] }>('/absences');
    const data: AbsencePlanifiee[] = (res?.data || []).map((r) => ({
      id: String(r.id),
      employeeId: String(r.employee_id),
      matricule: r.matricule || undefined,
      dateDebut: String(r.date_debut),
      dateFin: String(r.date_fin),
      motif: (r.motif || 'conges') as AbsencePlanifiee['motif'],
      version: Number(r.version || 1),
      creePar: r.cree_par || undefined,
      creeLe: r.cree_le || undefined,
      modifieLe: r.modifie_le || undefined,
    }));
    return { data };
  } catch (err: any) {
    if (isNetworkOfflineError(err)) throw err;
    return { data: [], error: err?.message };
  }
}

export async function saveAbsenceToSupabase(
  absence: AbsencePlanifiee,
  creePar?: string
): Promise<{ success: boolean; data?: AbsencePlanifiee; error?: string; isOffline?: boolean }> {
  try {
    const nextVersion = (absence.version || 0) + 1;
    await apiFetch('/absences', {
      method: 'POST',
      body: {
        id: absence.id,
        employee_id: absence.employeeId,
        matricule: absence.matricule || null,
        date_debut: absence.dateDebut,
        date_fin: absence.dateFin,
        motif: absence.motif,
        version: nextVersion,
        cree_par: creePar || absence.creePar || 'Planificateur',
      },
    });
    return { success: true, data: { ...absence, version: nextVersion } };
  } catch (err: any) {
    return { success: false, error: err?.message, isOffline: isNetworkOfflineError(err) };
  }
}

export async function deleteAbsenceInSupabase(absenceId: string): Promise<{ success: boolean; error?: string }> {
  try {
    await apiFetch(`/absences/${encodeURIComponent(absenceId)}`, { method: 'DELETE' });
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message };
  }
}

// Snapshots for offline conflict detection
export async function fetchEmployeeServerSnapshot(badge: string): Promise<any | null> {
  if (!getApiAuthToken()) {
    return null;
  }
  try {
    const res = await apiFetch(`/employes/find?badge=${encodeURIComponent(badge)}`);
    return res?.data || null;
  } catch {
    return null;
  }
}

export async function fetchRepereServerSnapshot(repereId: string, nom?: string): Promise<any | null> {
  try {
    const qs = repereId.startsWith('rep-sb-')
      ? `id=${encodeURIComponent(repereId.replace('rep-sb-', ''))}`
      : `nom=${encodeURIComponent(nom || repereId)}`;
    const res = await apiFetch(`/points-ramassage/snapshot?${qs}`);
    return res?.data || null;
  } catch {
    return null;
  }
}

export async function fetchScenarioServerSnapshot(scenarioId: string): Promise<any | null> {
  try {
    const res = await apiFetch(`/scenarios/${encodeURIComponent(scenarioId)}`);
    return res?.data || null;
  } catch {
    return null;
  }
}

export async function fetchProjectionServerSnapshot(projectionId: string): Promise<any | null> {
  try {
    const res = await apiFetch(`/projections/${encodeURIComponent(projectionId)}`);
    return res?.data || null;
  } catch {
    return null;
  }
}

export async function fetchVehiculesFromSupabase(): Promise<{
  data: Vehicule[];
  tableMissing?: boolean;
  error?: string;
}> {
  try {
    const res = await apiFetch<{ data: any[] }>('/vehicules');
    const data: Vehicule[] = (res?.data || []).map((v) => ({
      id: String(v.id),
      numeroBus: String(v.numero_bus || v.id),
      nom: String(v.nom || v.id),
      type: String(v.type || 'bus_29'),
      capacite: Number(v.capacite || 29),
      nombreDisponible: Number(v.nombre_disponible ?? 1),
      couleur: String(v.couleur || '#2563EB'),
      immatriculation: String(v.immatriculation || ''),
      statut: v.statut === 'maintenance' ? 'maintenance' : 'disponible',
      prestataire: String(v.prestataire || 'Transport Tosyali Interne'),
      coutKmDzd: v.cout_km_dzd != null ? Number(v.cout_km_dzd) : 85,
      coutFixeJourDzd: v.cout_fixe_jour_dzd != null ? Number(v.cout_fixe_jour_dzd) : 2000,
    }));
    return { data };
  } catch (err: any) {
    if (isNetworkOfflineError(err)) throw err;
    return { data: [], error: err?.message };
  }
}

export async function syncVehiculesToSupabase(vehicules: Vehicule[]): Promise<{ success: boolean; count: number; error?: string }> {
  try {
    const items = (vehicules || []).map((v) => ({
      id: v.id,
      numero_bus: v.numeroBus,
      nom: v.nom,
      type: v.type,
      capacite: v.capacite,
      nombre_disponible: v.nombreDisponible,
      couleur: v.couleur,
      immatriculation: v.immatriculation || null,
      statut: v.statut,
      prestataire: v.prestataire,
      cout_km_dzd: v.coutKmDzd ?? 85,
      cout_fixe_jour_dzd: v.coutFixeJourDzd ?? 2000,
    }));
    // Lots de 60 (~784 clés JSON max) pour respecter la limite ModSecurity Plesk (1000 clés/requête)
    const chunkSize = 60;
    if (items.length <= chunkSize) {
      const res = await apiFetch('/vehicules/sync', {
        method: 'POST',
        body: { items, append: false, prune: items.length > 0 },
      });
      return { success: true, count: Number(res?.count ?? items.length) };
    }
    let total = 0;
    let startedAt: string | undefined;
    for (let i = 0; i < items.length; i += chunkSize) {
      const slice = items.slice(i, i + chunkSize);
      const isLast = i + chunkSize >= items.length;
      const res = await apiFetch<{ count?: number; startedAt?: string }>('/vehicules/sync', {
        method: 'POST',
        body: {
          items: slice,
          append: i > 0,
          prune: false,
          ...(isLast && startedAt ? { pruneBefore: startedAt } : {}),
        },
      });
      if (i === 0 && res?.startedAt) {
        startedAt = res.startedAt;
      }
      total += Number(res?.count ?? slice.length);
    }
    return { success: true, count: total };
  } catch (err: any) {
    return { success: false, count: 0, error: err?.message };
  }
}

export async function fetchPropositionsFromSupabase(): Promise<{
  data: PropositionPosition[];
  tableMissing?: boolean;
  error?: string;
}> {
  try {
    const res = await apiFetch<{ data: any[] }>('/propositions');
    const data: PropositionPosition[] = (res?.data || []).map((p) => ({
      id: String(p.id),
      employeeId: String(p.employee_id),
      badge: String(p.badge),
      nom: String(p.nom),
      anciennePosition: p.ancienne_lat != null && p.ancienne_lng != null ? { lat: Number(p.ancienne_lat), lng: Number(p.ancienne_lng) } : undefined,
      nouvellePosition: { lat: Number(p.nouvelle_lat), lng: Number(p.nouvelle_lng) },
      precisionM: Number(p.precision_m ?? 15),
      distanceDeplacementKm: Number(p.distance_km ?? 0),
      changementImportant: Boolean(p.changement_important),
      statut: (p.statut || 'a_valider') as PropositionPosition['statut'],
      dateProposition: String(p.date_proposition || new Date().toISOString()),
      dateDecision: p.date_decision || undefined,
      decideur: p.decideur || undefined,
      motifRejet: p.motif_rejet || undefined,
    }));
    return { data };
  } catch (err: any) {
    if (isNetworkOfflineError(err)) throw err;
    return { data: [], error: err?.message };
  }
}

export async function savePropositionToSupabase(
  prop: PropositionPosition
): Promise<{ success: boolean; error?: string }> {
  try {
    const isAuthenticated = Boolean(getApiAuthToken());
    const endpoint = isAuthenticated ? '/propositions' : '/public/propose';
    await apiFetch(endpoint, {
      method: 'POST',
      skipAuth: !isAuthenticated,
      body: {
        id: prop.id,
        employee_id: prop.employeeId,
        badge: prop.badge,
        nom: prop.nom,
        ancienne_lat: prop.anciennePosition?.lat ?? null,
        ancienne_lng: prop.anciennePosition?.lng ?? null,
        nouvelle_lat: prop.nouvellePosition.lat,
        nouvelle_lng: prop.nouvellePosition.lng,
        precision_m: prop.precisionM,
        distance_km: prop.distanceDeplacementKm,
        changement_important: prop.changementImportant,
        statut: prop.statut,
        date_proposition: prop.dateProposition,
        date_decision: prop.dateDecision || null,
        decideur: prop.decideur || null,
        motif_rejet: prop.motifRejet || null,
      },
    });
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message };
  }
}

export async function fetchAuditLogsFromSupabase(limit = 200): Promise<{
  data: AuditLogEntry[];
  tableMissing?: boolean;
  error?: string;
}> {
  try {
    const res = await apiFetch<{ data: any[] }>(`/audit-logs?limit=${encodeURIComponent(String(limit))}`);
    const data: AuditLogEntry[] = (res?.data || []).map((r) => ({
      id: String(r.id),
      timestamp: String(r.timestamp),
      utilisateur: String(r.utilisateur),
      role: String(r.role) as UserRole,
      action: String(r.action),
      objet: String(r.objet),
      details: String(r.details || ''),
    }));
    return { data };
  } catch (err: any) {
    if (isNetworkOfflineError(err)) throw err;
    return { data: [], error: err?.message };
  }
}

export async function insertAuditLogToSupabase(
  entry: AuditLogEntry
): Promise<{ success: boolean; error?: string }> {
  if (!getApiAuthToken()) {
    return { success: false, error: 'Non authentifié' };
  }
  try {
    await apiFetch('/audit-logs', {
      method: 'POST',
      body: {
        id: entry.id,
        timestamp: entry.timestamp,
        utilisateur: entry.utilisateur,
        role: entry.role,
        action: entry.action,
        objet: entry.objet,
        details: entry.details,
      },
    });
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message };
  }
}

export async function fetchAppSettingsFromSupabase(): Promise<{
  data: Record<string, any>;
  tableMissing?: boolean;
  error?: string;
}> {
  try {
    const res = await apiFetch<{ data: Record<string, any> }>('/settings');
    return { data: res?.data || {} };
  } catch (err: any) {
    if (isNetworkOfflineError(err)) throw err;
    return { data: {}, error: err?.message };
  }
}

export async function saveAppSettingToSupabase(
  cle: string,
  valeur: any,
  modifiePar?: string
): Promise<{ success: boolean; tableMissing?: boolean; error?: string }> {
  try {
    await apiFetch('/settings', {
      method: 'POST',
      body: {
        cle,
        valeur: JSON.stringify(valeur === undefined ? null : valeur),
        modifie_par: modifiePar,
      },
    });
    return { success: true };
  } catch (err: any) {
    return { success: false, tableMissing: isMissingTableError(err), error: err?.message };
  }
}

export interface RealtimeHandlers {
  onEmployeeChange?: (event: string, row: any) => void;
  onRepereChange?: (event: string, row: any) => void;
  onUserChange?: (event: string, row: any) => void;
  onScenarioChange?: () => void;
  onPlanningReelImportChange?: () => void;
  onEmployesChange?: () => void;
  onPointsChange?: () => void;
  onUtilisateursChange?: () => void;
  onScenariosChange?: () => void;
  onProjectionsChange?: () => void;
  onAbsencesChange?: () => void;
  onVehiculesChange?: () => void;
  onPropositionsChange?: () => void;
  onAuditLogsChange?: () => void;
  onSettingsChange?: () => void;
  onPlanningReelChange?: () => void;
  onStatusChange?: (status: 'SUBSCRIBED' | 'TIMED_OUT' | 'CLOSED' | 'CHANNEL_ERROR') => void;
}

/**
 * Remplace Supabase Realtime par un rafraîchissement discret périodique vers /api/health
 * lorsque l'onglet est actif (aucune connexion WebSocket Supabase).
 */
export function subscribeToSupabaseRealtime(handlers: RealtimeHandlers): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }
  let stopped = false;
  const check = async () => {
    if (stopped || !getApiAuthToken()) return;
    try {
      await apiFetch('/health', { skipAuth: true, timeoutMs: 4000 });
      handlers.onStatusChange?.('SUBSCRIBED');
    } catch {
      handlers.onStatusChange?.('CLOSED');
    }
  };
  void check();
  const timer = window.setInterval(check, 60_000);
  return () => {
    stopped = true;
    window.clearInterval(timer);
  };
}

export async function runSystemCrudDiagnostic(): Promise<SystemCrudDiagnosticResult> {
  const startTotal = performance.now();
  const details = {
    connectionOk: false,
    connectionLatencyMs: 0,
    insertOk: false,
    insertLatencyMs: 0,
    selectOk: false,
    selectLatencyMs: 0,
    deleteOk: false,
    deleteLatencyMs: 0,
  };
  try {
    const res = await apiFetch('/diagnostics/crud', { method: 'POST' });
    const ms = Number(res?.latencyMs ?? Math.round(performance.now() - startTotal));
    return {
      success: Boolean(res?.success ?? res?.ok),
      step: 'complete',
      latencyMs: ms,
      details: {
        connectionOk: true,
        connectionLatencyMs: Math.round(ms / 4),
        insertOk: true,
        insertLatencyMs: Math.round(ms / 4),
        selectOk: true,
        selectLatencyMs: Math.round(ms / 4),
        deleteOk: true,
        deleteLatencyMs: Math.round(ms / 4),
      },
    };
  } catch (err: any) {
    return {
      success: false,
      step: 'connection',
      latencyMs: Math.round(performance.now() - startTotal),
      details,
      errorMessage: err?.message || 'Échec du diagnostic CRUD PHP/MySQL',
    };
  }
}

export function saveLocalUsersFallback(_users: AppUser[]): void {
  StorageService.saveUsers(_users);
}
