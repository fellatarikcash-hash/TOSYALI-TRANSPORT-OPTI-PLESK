import {
  Employee,
  Repere,
  Vehicule,
  PropositionPosition,
  AbsencePlanifiee,
  ScenarioOptimisation,
  ProjectionMensuelle,
  AuditLogEntry,
  OfflineAction,
  UserRole,
  AppUser,
  AuthSession,
  OptimizationStrategy,
  ConstructionAlgorithm,
  OptimizationWeights,
} from '../types';
import { cleanEmployeeData } from './geo';
import { DEFAULT_GPS_CONFIG, GpsClassificationConfig } from './gpsPrecision';
import { CAHIER_DES_CHARGES_DATA, CahierDesChargesData } from './cahierDesCharges';
import {
  ClusteringOptions,
  DEFAULT_CLUSTERING_OPTIONS,
  normalizeClusteringOptions,
} from './clustering';

export interface StoredOptimizationParams {
  dureeMaxTrajetMin: number;
  vitesseMoyenneKmH: number;
  coefficientDetour: number;
  dureeArretMin: number;
  strategie: OptimizationStrategy;
  algoConstruction: ConstructionAlgorithm;
  heureArriveeSite: string;
  allerRetourCouple: boolean;
  ponderations?: OptimizationWeights;
  pointDepartId?: string;
}

export const DEFAULT_OPTIM_WEIGHTS: OptimizationWeights = {
  poidsVehicules: 70,
  poidsDistance: 20,
  poidsCout: 10,
  poidsEquilibre: 0,
};

export const DEFAULT_OPTIM_PARAMS: StoredOptimizationParams = {
  dureeMaxTrajetMin: 60,
  vitesseMoyenneKmH: 45,
  coefficientDetour: 1.30,
  dureeArretMin: 2,
  strategie: 'minimiser_bus',
  algoConstruction: 'sweep',
  heureArriveeSite: '07:45',
  allerRetourCouple: false,
  ponderations: { ...DEFAULT_OPTIM_WEIGHTS },
};

export interface FleetSizingSpec {
  bus50Count: number;
  bus29Count: number;
  minibus15Count: number;
  van8Count: number;
}

/**
 * Bulk generate or resize the transport fleet in one operation
 */
export function generateFleetVehicles(specs: FleetSizingSpec): Vehicule[] {
  const result: Vehicule[] = [];
  let bus50Idx = 1;
  let bus29Idx = 1;
  let miniIdx = 1;
  let vanIdx = 1;

  // 1. Grands Bus 50 places
  for (let i = 0; i < (specs.bus50Count || 0); i++) {
    const num = String(bus50Idx).padStart(2, '0');
    result.push({
      id: `GBUS-${num}`,
      nom: `Grand Bus Tosyali ${num}`,
      numeroBus: `GB-${num}`,
      type: 'bus_50',
      capacite: 50,
      nombreDisponible: 1,
      couleur: '#1D4ED8',
      immatriculation: `01${String(500 + bus50Idx).padStart(3, '0')}-122-31`,
      statut: 'disponible',
      prestataire: i % 2 === 0 ? 'Transport Tosyali Interne' : 'SARL Trans Express Ouest',
      coutKmDzd: 110,
      coutFixeJourDzd: 3000,
    });
    bus50Idx++;
  }

  // 2. Bus Standard 29 places
  for (let i = 0; i < (specs.bus29Count || 0); i++) {
    const num = String(bus29Idx).padStart(2, '0');
    result.push({
      id: `BUS-${num}`,
      nom: `Bus Standard Tosyali ${num}`,
      numeroBus: `B-${num}`,
      type: 'bus_29',
      capacite: 29,
      nombreDisponible: 1,
      couleur: '#2563EB',
      immatriculation: `02${String(300 + bus29Idx).padStart(3, '0')}-121-31`,
      statut: 'disponible',
      prestataire: i % 2 === 0 ? 'Transport Tosyali Interne' : 'EURL Dahra Voyages',
      coutKmDzd: 85,
      coutFixeJourDzd: 2000,
    });
    bus29Idx++;
  }

  // 3. Minibus 15 places
  for (let i = 0; i < (specs.minibus15Count || 0); i++) {
    const num = String(miniIdx).padStart(2, '0');
    result.push({
      id: `MINI-${num}`,
      nom: `Minibus Relais ${num}`,
      numeroBus: `M-${num}`,
      type: 'minibus_15',
      capacite: 15,
      nombreDisponible: 1,
      couleur: '#0891B2',
      immatriculation: `03${String(100 + miniIdx).padStart(3, '0')}-120-27`,
      statut: 'disponible',
      prestataire: 'Trans Plaine Mascara',
      coutKmDzd: 60,
      coutFixeJourDzd: 1500,
    });
    miniIdx++;
  }

  // 4. Vans 8 places
  for (let i = 0; i < (specs.van8Count || 0); i++) {
    const num = String(vanIdx).padStart(2, '0');
    result.push({
      id: `VAN-${num}`,
      nom: `Navette Isolés ${num}`,
      numeroBus: `V-${num}`,
      type: 'van_8',
      capacite: 8,
      nombreDisponible: 1,
      couleur: '#E11D48',
      immatriculation: `04${String(50 + vanIdx).padStart(3, '0')}-122-31`,
      statut: 'disponible',
      prestataire: 'Transport Tosyali Interne',
      coutKmDzd: 45,
      coutFixeJourDzd: 1200,
    });
    vanIdx++;
  }

  return result;
}


const STORAGE_KEYS = {
  EMPLOYEES: 'transportoptim_employees_v3',
  REPERES: 'transportoptim_reperes_v3',
  VEHICULES: 'transportoptim_vehicules_v3',
  PROPOSITIONS: 'transportoptim_propositions_v3',
  ABSENCES: 'transportoptim_absences_v3',
  SCENARIOS: 'transportoptim_scenarios_v3',
  PROJECTIONS: 'transportoptim_projections_v3',
  AUDIT_LOG: 'transportoptim_audit_log_v3',
  OFFLINE_QUEUE: 'transportoptim_offline_queue_v3',
  OFFLINE_VERSION_SEQ: 'transportoptim_offline_seq_v3',
  OFFLINE_PROCESSED_KEYS: 'transportoptim_offline_processed_v3',
  USER_ROLE: 'transportoptim_active_role_v3',
  APP_PARAMS: 'transportoptim_params_v3',
  USERS: 'transportoptim_users_v3',
  AUTH_SESSION: 'transportoptim_auth_session_v3',
  USER_PASSWORD_HASHES: 'transportoptim_user_pwd_hashes_v3',
  GPS_CONFIG: 'transportoptim_gps_config_v3',
  CAHIER_DES_CHARGES: 'transportoptim_cahier_des_charges_v3',
  CLUSTERING_RULES: 'transportoptim_clustering_rules_v3',
  REAL_PLANNING_RETENTION: 'transportoptim_real_planning_retention_v1',
  DEPART_CIRCUIT_REPERE_ID: 'transportoptim_depart_circuit_repere_v1',
};

const IDB_NAME = 'transportoptim_db_v1';
const IDB_STORE = 'kv';

function openIDB(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(key: string, value: unknown): Promise<void> {
  try {
    const db = await openIDB();
    if (!db) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IDB errors
  }
}

async function idbGet<T>(key: string): Promise<T | null> {
  try {
    const db = await openIDB();
    if (!db) return null;
    return await new Promise<T | null>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014
  );
}

function safeSetItem(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (err) {
    if (!isQuotaError(err)) {
      console.warn(`Erreur localStorage.setItem(${key}):`, err);
      return false;
    }
    // Evict large/recomputable cache keys from localStorage to free quota (full copies live in IndexedDB)
    try {
      if (key !== STORAGE_KEYS.SCENARIOS) {
        localStorage.removeItem(STORAGE_KEYS.SCENARIOS);
      }
      if (key !== STORAGE_KEYS.PROJECTIONS) {
        localStorage.removeItem(STORAGE_KEYS.PROJECTIONS);
      }
      if (key !== STORAGE_KEYS.AUDIT_LOG) {
        const rawLog = localStorage.getItem(STORAGE_KEYS.AUDIT_LOG);
        if (rawLog && rawLog.length > 20000) {
          const parsed = JSON.parse(rawLog);
          if (Array.isArray(parsed)) {
            localStorage.setItem(STORAGE_KEYS.AUDIT_LOG, JSON.stringify(parsed.slice(0, 50)));
          }
        }
      }
      localStorage.setItem(key, value);
      return true;
    } catch {
      // If saving employees/scenarios still exceeds ~5MB localStorage limit, clear that localStorage mirror
      // so stale data isn't kept; full data remains persisted in IndexedDB + Supabase.
      if (key === STORAGE_KEYS.EMPLOYEES || key === STORAGE_KEYS.SCENARIOS) {
        try {
          localStorage.removeItem(key);
        } catch {
          // ignore
        }
      }
      return false;
    }
  }
}

// Seed sample pick-up points across Oran, Mostaganem, and Mascara
const INITIAL_REPERES: Repere[] = [
  {
    id: 'REP-01',
    nom: 'Arrêt Bethioua Centre - Mairie',
    adresse: 'Place du 1er Novembre, Bethioua',
    wilaya: 'Oran',
    daira: 'Bethioua',
    commune: 'Bethioua',
    region: 'Oran Est',
    gps: { lat: 35.8042, lng: -0.2594 },
    rayonMarcheM: 700,
    type: 'place_publique',
    capaciteAttente: 60,
    voieSecurisee: true,
    verrouille: true,
    actif: true,
    origine: 'manuel',
    statut: 'valide',
    localisationAuto: false,
    effectifRattache: 18,
    estPermanent: true,
  },
  {
    id: 'REP-02',
    nom: 'Arrêt Arzew - Gare Routière',
    adresse: 'Boulevard de la Révolution, Arzew',
    wilaya: 'Oran',
    daira: 'Arzew',
    commune: 'Arzew',
    region: 'Oran Est',
    gps: { lat: 35.8569, lng: -0.3167 },
    rayonMarcheM: 700,
    type: 'arret_bus',
    capaciteAttente: 80,
    voieSecurisee: true,
    verrouille: true,
    actif: true,
    origine: 'manuel',
    statut: 'valide',
    localisationAuto: false,
    effectifRattache: 22,
    estPermanent: true,
  },
  {
    id: 'REP-03',
    nom: 'Arrêt Ain El Bia - Cité 500 Logts',
    adresse: 'Entrée Cité Nouvelle, Ain El Bia',
    wilaya: 'Oran',
    daira: 'Bethioua',
    commune: 'Ain El Bia',
    region: 'Oran Est',
    gps: { lat: 35.8028, lng: -0.2972 },
    rayonMarcheM: 700,
    type: 'parking',
    capaciteAttente: 45,
    voieSecurisee: true,
    verrouille: true,
    actif: true,
    origine: 'manuel',
    statut: 'valide',
    localisationAuto: false,
    effectifRattache: 14,
    estPermanent: true,
  },
  {
    id: 'REP-04',
    nom: 'Arrêt Gdiel - Rond-point Central',
    adresse: 'Route Nationale 11, Gdiel',
    wilaya: 'Oran',
    daira: 'Gdiel',
    commune: 'Gdiel',
    region: 'Oran Est',
    gps: { lat: 35.7806, lng: -0.4333 },
    rayonMarcheM: 700,
    type: 'carrefour',
    capaciteAttente: 50,
    voieSecurisee: true,
    verrouille: true,
    actif: true,
    origine: 'manuel',
    statut: 'valide',
    localisationAuto: false,
    effectifRattache: 16,
    estPermanent: true,
  },
  {
    id: 'REP-05',
    nom: 'Arrêt Bir El Djir - Pépinière',
    adresse: 'Avenue de l ALN, Bir El Djir',
    wilaya: 'Oran',
    daira: 'Bir El Djir',
    commune: 'Bir El Djir',
    region: 'Oran Est',
    gps: { lat: 35.7194, lng: -0.5694 },
    rayonMarcheM: 700,
    type: 'arret_bus',
    capaciteAttente: 90,
    voieSecurisee: true,
    verrouille: true,
    actif: true,
    origine: 'manuel',
    statut: 'valide',
    localisationAuto: false,
    effectifRattache: 24,
    estPermanent: true,
  },
  {
    id: 'REP-06',
    nom: 'Arrêt Es Senia - Université',
    adresse: 'Boulevard de l Aéroport, Es Senia',
    wilaya: 'Oran',
    daira: 'Es Senia',
    commune: 'Es Senia',
    region: 'Oran Centre & Ouest',
    gps: { lat: 35.6500, lng: -0.6167 },
    rayonMarcheM: 700,
    type: 'place_publique',
    capaciteAttente: 50,
    voieSecurisee: true,
    verrouille: true,
    actif: true,
    origine: 'manuel',
    statut: 'valide',
    localisationAuto: false,
    effectifRattache: 15,
    estPermanent: true,
  },
  {
    id: 'REP-07',
    nom: 'Arrêt Mostaganem - Kharouba',
    adresse: 'Boulevard Maritime, Mostaganem',
    wilaya: 'Mostaganem',
    daira: 'Mostaganem',
    commune: 'Mostaganem Ville',
    region: 'Mostaganem Littoral',
    gps: { lat: 35.9333, lng: 0.0833 },
    rayonMarcheM: 700,
    type: 'arret_bus',
    capaciteAttente: 70,
    voieSecurisee: true,
    verrouille: true,
    actif: true,
    origine: 'manuel',
    statut: 'valide',
    localisationAuto: false,
    effectifRattache: 20,
    estPermanent: true,
  },
  {
    id: 'REP-08',
    nom: 'Arrêt Mazagran - Entrée Plage',
    adresse: 'RN 11, Mazagran',
    wilaya: 'Mostaganem',
    daira: 'Hassi Mameche',
    commune: 'Mazagran',
    region: 'Mostaganem Littoral',
    gps: { lat: 35.8972, lng: 0.0722 },
    rayonMarcheM: 700,
    type: 'parking',
    capaciteAttente: 40,
    voieSecurisee: true,
    verrouille: true,
    actif: true,
    origine: 'manuel',
    statut: 'valide',
    localisationAuto: false,
    effectifRattache: 12,
    estPermanent: true,
  },
  {
    id: 'REP-09',
    nom: 'Arrêt Hassi Mameche - Gare',
    adresse: 'Centre Bourg, Hassi Mameche',
    wilaya: 'Mostaganem',
    daira: 'Hassi Mameche',
    commune: 'Hassi Mameche',
    region: 'Mostaganem Littoral',
    gps: { lat: 35.8667, lng: 0.0667 },
    rayonMarcheM: 700,
    type: 'arret_bus',
    capaciteAttente: 45,
    voieSecurisee: true,
    verrouille: true,
    actif: true,
    origine: 'manuel',
    statut: 'valide',
    localisationAuto: false,
    effectifRattache: 11,
    estPermanent: true,
  },
  {
    id: 'REP-10',
    nom: 'Arrêt Sig - Place Emir Abdelkader',
    adresse: 'Centre Ville, Sig',
    wilaya: 'Mascara',
    daira: 'Sig',
    commune: 'Sig',
    region: 'Mascara Plaine',
    gps: { lat: 35.5333, lng: -0.1833 },
    rayonMarcheM: 700,
    type: 'place_publique',
    capaciteAttente: 50,
    voieSecurisee: true,
    verrouille: true,
    actif: true,
    origine: 'manuel',
    statut: 'valide',
    localisationAuto: false,
    effectifRattache: 14,
    estPermanent: true,
  },
  {
    id: 'REP-11',
    nom: 'Arrêt Mohammadia - Gare SNTF',
    adresse: 'Avenue de la République, Mohammadia',
    wilaya: 'Mascara',
    daira: 'Mohammadia',
    commune: 'Mohammadia',
    region: 'Mascara Plaine',
    gps: { lat: 35.5833, lng: 0.0667 },
    rayonMarcheM: 700,
    type: 'arret_bus',
    capaciteAttente: 55,
    voieSecurisee: true,
    verrouille: true,
    actif: true,
    origine: 'manuel',
    statut: 'valide',
    localisationAuto: false,
    effectifRattache: 13,
    estPermanent: true,
  },
];

// Seed 25 realistic transport vehicles (EF-40, EF-42)
const INITIAL_VEHICULES: Vehicule[] = [
  // 12 Bus 29 places
  { id: 'BUS-01', nom: 'Bus Tosyali Aciérie 01', numeroBus: 'B-01', type: 'bus_29', capacite: 29, nombreDisponible: 1, couleur: '#2563EB', immatriculation: '01428-116-31', statut: 'disponible', prestataire: 'Transport Tosyali Interne', coutKmDzd: 85, coutFixeJourDzd: 2000 },
  { id: 'BUS-02', nom: 'Bus Tosyali Aciérie 02', numeroBus: 'B-02', type: 'bus_29', capacite: 29, nombreDisponible: 1, couleur: '#2563EB', immatriculation: '02531-118-31', statut: 'disponible', prestataire: 'Transport Tosyali Interne', coutKmDzd: 85, coutFixeJourDzd: 2000 },
  { id: 'BUS-03', nom: 'Bus Tosyali Aciérie 03', numeroBus: 'B-03', type: 'bus_29', capacite: 29, nombreDisponible: 1, couleur: '#2563EB', immatriculation: '03612-119-31', statut: 'disponible', prestataire: 'Transport Tosyali Interne', coutKmDzd: 85, coutFixeJourDzd: 2000 },
  { id: 'BUS-04', nom: 'Bus Tosyali Aciérie 04', numeroBus: 'B-04', type: 'bus_29', capacite: 29, nombreDisponible: 1, couleur: '#2563EB', immatriculation: '04890-120-31', statut: 'disponible', prestataire: 'Transport Tosyali Interne', coutKmDzd: 85, coutFixeJourDzd: 2000 },
  { id: 'BUS-05', nom: 'Bus Tosyali Aciérie 05', numeroBus: 'B-05', type: 'bus_29', capacite: 29, nombreDisponible: 1, couleur: '#2563EB', immatriculation: '05124-121-31', statut: 'disponible', prestataire: 'Transport Tosyali Interne', coutKmDzd: 85, coutFixeJourDzd: 2000 },
  { id: 'BUS-06', nom: 'Bus Tosyali Aciérie 06', numeroBus: 'B-06', type: 'bus_29', capacite: 29, nombreDisponible: 1, couleur: '#2563EB', immatriculation: '06733-122-31', statut: 'disponible', prestataire: 'Transport Tosyali Interne', coutKmDzd: 85, coutFixeJourDzd: 2000 },
  { id: 'BUS-07', nom: 'Bus Prestataire Oran 07', numeroBus: 'B-07', type: 'bus_29', capacite: 29, nombreDisponible: 1, couleur: '#059669', immatriculation: '07841-119-31', statut: 'disponible', prestataire: 'SARL Trans Express Ouest', coutKmDzd: 95, coutFixeJourDzd: 2500 },
  { id: 'BUS-08', nom: 'Bus Prestataire Oran 08', numeroBus: 'B-08', type: 'bus_29', capacite: 29, nombreDisponible: 1, couleur: '#059669', immatriculation: '08920-120-31', statut: 'disponible', prestataire: 'SARL Trans Express Ouest', coutKmDzd: 95, coutFixeJourDzd: 2500 },
  { id: 'BUS-09', nom: 'Bus Mostaganem Ligne 09', numeroBus: 'B-09', type: 'bus_29', capacite: 29, nombreDisponible: 1, couleur: '#D97706', immatriculation: '09105-121-27', statut: 'disponible', prestataire: 'EURL Dahra Voyages', coutKmDzd: 95, coutFixeJourDzd: 2500 },
  { id: 'BUS-10', nom: 'Bus Mostaganem Ligne 10', numeroBus: 'B-10', type: 'bus_29', capacite: 29, nombreDisponible: 1, couleur: '#D97706', immatriculation: '10214-122-27', statut: 'disponible', prestataire: 'EURL Dahra Voyages', coutKmDzd: 95, coutFixeJourDzd: 2500 },
  { id: 'BUS-11', nom: 'Bus Mascara Ligne 11', numeroBus: 'B-11', type: 'bus_29', capacite: 29, nombreDisponible: 1, couleur: '#7C3AED', immatriculation: '11309-120-29', statut: 'disponible', prestataire: 'Trans Plaine Mascara', coutKmDzd: 95, coutFixeJourDzd: 2500 },
  { id: 'BUS-12', nom: 'Bus Réserve 12', numeroBus: 'B-12', type: 'bus_29', capacite: 29, nombreDisponible: 1, couleur: '#64748B', immatriculation: '12410-121-31', statut: 'maintenance', prestataire: 'Transport Tosyali Interne', coutKmDzd: 85, coutFixeJourDzd: 2000 },

  // 8 Minibus 15 places
  { id: 'MINI-01', nom: 'Minibus Bethioua 01', numeroBus: 'M-01', type: 'minibus_15', capacite: 15, nombreDisponible: 1, couleur: '#0891B2', immatriculation: '13511-122-31', statut: 'disponible', prestataire: 'Transport Tosyali Interne', coutKmDzd: 60, coutFixeJourDzd: 1500 },
  { id: 'MINI-02', nom: 'Minibus Arzew 02', numeroBus: 'M-02', type: 'minibus_15', capacite: 15, nombreDisponible: 1, couleur: '#0891B2', immatriculation: '14622-121-31', statut: 'disponible', prestataire: 'Transport Tosyali Interne', coutKmDzd: 60, coutFixeJourDzd: 1500 },
  { id: 'MINI-03', nom: 'Minibus Ain El Bia 03', numeroBus: 'M-03', type: 'minibus_15', capacite: 15, nombreDisponible: 1, couleur: '#0891B2', immatriculation: '15733-120-31', statut: 'disponible', prestataire: 'Transport Tosyali Interne', coutKmDzd: 60, coutFixeJourDzd: 1500 },
  { id: 'MINI-04', nom: 'Minibus Stidia-Mazagran 04', numeroBus: 'M-04', type: 'minibus_15', capacite: 15, nombreDisponible: 1, couleur: '#059669', immatriculation: '16844-122-27', statut: 'disponible', prestataire: 'EURL Dahra Voyages', coutKmDzd: 65, coutFixeJourDzd: 1800 },
  { id: 'MINI-05', nom: 'Minibus Fornaka 05', numeroBus: 'M-05', type: 'minibus_15', capacite: 15, nombreDisponible: 1, couleur: '#059669', immatriculation: '17955-121-27', statut: 'disponible', prestataire: 'EURL Dahra Voyages', coutKmDzd: 65, coutFixeJourDzd: 1800 },
  { id: 'MINI-06', nom: 'Minibus Sig-Oggaz 06', numeroBus: 'M-06', type: 'minibus_15', capacite: 15, nombreDisponible: 1, couleur: '#7C3AED', immatriculation: '18066-120-29', statut: 'disponible', prestataire: 'Trans Plaine Mascara', coutKmDzd: 65, coutFixeJourDzd: 1800 },
  { id: 'MINI-07', nom: 'Minibus Mohammadia 07', numeroBus: 'M-07', type: 'minibus_15', capacite: 15, nombreDisponible: 1, couleur: '#7C3AED', immatriculation: '19177-122-29', statut: 'disponible', prestataire: 'Trans Plaine Mascara', coutKmDzd: 65, coutFixeJourDzd: 1800 },
  { id: 'MINI-08', nom: 'Minibus Réserve 08', numeroBus: 'M-08', type: 'minibus_15', capacite: 15, nombreDisponible: 1, couleur: '#64748B', immatriculation: '20288-121-31', statut: 'disponible', prestataire: 'Transport Tosyali Interne', coutKmDzd: 60, coutFixeJourDzd: 1500 },

  // 5 Vans 8 places
  { id: 'VAN-01', nom: 'Van Cadres & Nuit 01', numeroBus: 'V-01', type: 'van_8', capacite: 8, nombreDisponible: 1, couleur: '#E11D48', immatriculation: '21399-122-31', statut: 'disponible', prestataire: 'Transport Tosyali Interne', coutKmDzd: 45, coutFixeJourDzd: 1200 },
  { id: 'VAN-02', nom: 'Van Cadres & Nuit 02', numeroBus: 'V-02', type: 'van_8', capacite: 8, nombreDisponible: 1, couleur: '#E11D48', immatriculation: '22411-121-31', statut: 'disponible', prestataire: 'Transport Tosyali Interne', coutKmDzd: 45, coutFixeJourDzd: 1200 },
  { id: 'VAN-03', nom: 'Van Navette Isolés 03', numeroBus: 'V-03', type: 'van_8', capacite: 8, nombreDisponible: 1, couleur: '#EA580C', immatriculation: '23522-120-31', statut: 'disponible', prestataire: 'Transport Tosyali Interne', coutKmDzd: 45, coutFixeJourDzd: 1200 },
  { id: 'VAN-04', nom: 'Van Navette Isolés 04', numeroBus: 'V-04', type: 'van_8', capacite: 8, nombreDisponible: 1, couleur: '#EA580C', immatriculation: '24633-122-27', statut: 'disponible', prestataire: 'Transport Tosyali Interne', coutKmDzd: 45, coutFixeJourDzd: 1200 },
  { id: 'VAN-05', nom: 'Van Réserve 05', numeroBus: 'V-05', type: 'van_8', capacite: 8, nombreDisponible: 1, couleur: '#64748B', immatriculation: '25744-121-31', statut: 'disponible', prestataire: 'Transport Tosyali Interne', coutKmDzd: 45, coutFixeJourDzd: 1200 },
];

/**
 * Procedurally generate realistic sample employees
 */
function generateSampleEmployees(): Employee[] {
  const employees: Employee[] = [];
  const algerianFirstNames = [
    'Mohamed', 'Karim', 'Amine', 'Yacine', 'Abdelkader', 'Sofiane', 'Rachid', 'Tarek', 'Mustapha', 'Hichem',
    'Fouad', 'Khaled', 'Nabil', 'Youcef', 'Farid', 'Bilal', 'Walid', 'Hamza', 'Djamel', 'Samir',
    'Fatima', 'Nadia', 'Amina', 'Samira', 'Leila', 'Souad', 'Meriem', 'Zineb', 'Imane', 'Asma',
  ];
  const algerianLastNames = [
    'Benali', 'Belkacem', 'Khelifi', 'Mansouri', 'Brahimi', 'Meziane', 'Bouzid', 'Cherif', 'Haddad', 'Saidi',
    'Boussaid', 'Larbi', 'Guerfi', 'Dahmani', 'Mokhtari', 'Slimani', 'Chaouch', 'Kadri', 'Boudiaf', 'Touati',
    'Amrani', 'Zerrouki', 'Hamidi', 'Ghazali', 'Beddiar', 'Boutaleb', 'Senoussi', 'Aissat', 'Mebarki', 'Benzerga',
  ];

  // Distribute employees across repères and generate isolated ones (EF-96)
  const repereIds = INITIAL_REPERES.map((r) => r.id);
  const groups = ['G1', 'G2', 'G3', 'G4', 'ADM'];

  let idCounter = 1001;

  INITIAL_REPERES.forEach((rep) => {
    // Generate 12 to 24 employees per repere
    const count = rep.effectifRattache || 15;
    for (let i = 0; i < count; i++) {
      const fn = algerianFirstNames[Math.floor(Math.random() * algerianFirstNames.length)];
      const ln = algerianLastNames[Math.floor(Math.random() * algerianLastNames.length)];
      const badge = `EMP-${idCounter}`;
      // Slight GPS jitter around stop center within 400m
      const latJitter = (Math.random() - 0.5) * 0.005;
      const lngJitter = (Math.random() - 0.5) * 0.005;
      const phoneEnd = String(1000 + (idCounter % 9000)).slice(-4);

      const seedBirthYear = 1978 + (idCounter % 22);
      employees.push({
        id: `emp-${idCounter}`,
        badge,
        nom: `${fn} ${ln}`,
        telephone: `0550${phoneEnd}${idCounter % 100}`,
        anneeNaissance: seedBirthYear,
        dateNaissance: `${seedBirthYear}-0${1 + (idCounter % 9)}-${10 + (idCounter % 18)}`,
        adresse: `${10 + (i * 3)} Rue de la Paix, ${rep.commune}`,
        wilaya: rep.wilaya,
        daira: rep.daira,
        commune: rep.commune,
        region: rep.region,
        gps: { lat: rep.gps.lat + latJitter, lng: rep.gps.lng + lngJitter },
        gpsPrecision: Math.floor(10 + Math.random() * 25), // 10m to 35m accuracy (EF-03)
        gpsDate: '2026-10-15',
        hasGps: true,
        repereId: rep.id,
        modeRamassage: 'repere',
        groupeId: groups[idCounter % groups.length],
        actif: true,
        dateEntree: '2022-01-15',
        consentementDonnees: true,
        dateDerniereValidation: '2026-10-20',
      });
      idCounter++;
    }
  });

  // Seed Isolated Employees (EF-96): employees without neighbor within 700m
  const isolatedLocations = [
    { commune: 'Marsat El Hadjadj', daira: 'Bethioua', wilaya: 'Oran', region: 'Oran Est', coords: { lat: 35.7917, lng: -0.1639 } },
    { commune: 'Ben Freha', daira: 'Gdiel', wilaya: 'Oran', region: 'Oran Est', coords: { lat: 35.7000, lng: -0.4333 } },
    { commune: 'Ain Nouissy', daira: 'Ain Nouissy', wilaya: 'Mostaganem', region: 'Mostaganem Littoral', coords: { lat: 35.7917, lng: 0.0167 } },
    { commune: 'Fornaka', daira: 'Ain Nouissy', wilaya: 'Mostaganem', region: 'Mostaganem Littoral', coords: { lat: 35.7500, lng: -0.0333 } },
    { commune: 'Oggaz', daira: 'Oggaz', wilaya: 'Mascara', region: 'Mascara Plaine', coords: { lat: 35.5667, lng: -0.2833 } },
    { commune: 'Mocta Douz', daira: 'Mohammadia', wilaya: 'Mascara', region: 'Mascara Plaine', coords: { lat: 35.6333, lng: 0.0167 } },
  ];

  isolatedLocations.forEach((loc, idx) => {
    const fn = algerianFirstNames[(idx * 7) % algerianFirstNames.length];
    const ln = algerianLastNames[(idx * 5) % algerianLastNames.length];
    const badge = `EMP-${idCounter}`;
    const phoneEnd = String(1000 + (idCounter % 9000)).slice(-4);

    employees.push({
      id: `emp-${idCounter}`,
      badge,
      nom: `${fn} ${ln}`,
      telephone: `0661${phoneEnd}${idCounter % 100}`,
      anneeNaissance: 1985,
      dateNaissance: `1985-06-15`,
      adresse: `Lieu-dit Ferme n°${idx + 4}, ${loc.commune}`,
      wilaya: loc.wilaya,
      daira: loc.daira,
      commune: loc.commune,
      region: loc.region,
      gps: loc.coords,
      gpsPrecision: 15,
      gpsDate: '2026-10-18',
      hasGps: true,
      repereId: undefined, // Isolated: no shared repere (EF-96)
      modeRamassage: 'domicile', // Picked up directly at home!
      groupeId: groups[idx % 4],
      actif: true,
      dateEntree: '2021-09-01',
      consentementDonnees: true,
      dateDerniereValidation: '2026-10-22',
    });
    idCounter++;
  });

  // A few employees without GPS to demonstrate data quality KPIs (EF-4.2.2, EF-54)
  for (let k = 0; k < 5; k++) {
    const fn = algerianFirstNames[(k * 3) % algerianFirstNames.length];
    const ln = algerianLastNames[(k * 4) % algerianLastNames.length];
    employees.push({
      id: `emp-${idCounter}`,
      badge: `EMP-${idCounter}`,
      nom: `${fn} ${ln}`,
      telephone: `0770${k}${k}${k}456`,
      anneeNaissance: 1992,
      dateNaissance: '1992-03-20',
      adresse: 'Adresse non géocodée',
      wilaya: 'Oran',
      daira: 'Bethioua',
      commune: 'Bethioua',
      region: 'Oran Est',
      hasGps: false,
      modeRamassage: 'repere',
      groupeId: 'G1',
      actif: true,
      dateEntree: '2024-02-01',
      consentementDonnees: false,
    });
    idCounter++;
  }

  return employees;
}

export const StorageService = {
  async hydrateFromIDB(): Promise<{
    employees: Employee[] | null;
    reperes: Repere[] | null;
    scenarios: ScenarioOptimisation[] | null;
    projections: ProjectionMensuelle[] | null;
  }> {
    const [rawEmployees, reperes, scenarios, projections] = await Promise.all([
      idbGet<Employee[]>(STORAGE_KEYS.EMPLOYEES),
      idbGet<Repere[]>(STORAGE_KEYS.REPERES),
      idbGet<ScenarioOptimisation[]>(STORAGE_KEYS.SCENARIOS),
      idbGet<ProjectionMensuelle[]>(STORAGE_KEYS.PROJECTIONS),
    ]);
    const employees = rawEmployees ? rawEmployees.map((e) => cleanEmployeeData(e)) : null;
    return { employees, reperes, scenarios, projections };
  },

  /**
   * Explicit administrator-only demo seed generator.
   * NEVER invoked automatically on startup — only on explicit admin action when target tables are empty.
   */
  generateExplicitAdminSeed(): {
    employees: Employee[];
    reperes: Repere[];
    vehicules: Vehicule[];
  } {
    return {
      employees: generateSampleEmployees().map((e) => cleanEmployeeData(e)),
      reperes: INITIAL_REPERES.map((r) => ({ ...r })),
      vehicules: INITIAL_VEHICULES.map((v) => ({ ...v })),
    };
  },

  getEmployees(): Employee[] {
    const data = localStorage.getItem(STORAGE_KEYS.EMPLOYEES);
    if (!data) return [];
    try {
      const parsed: Employee[] = JSON.parse(data);
      return Array.isArray(parsed) ? parsed.map((e) => cleanEmployeeData(e)) : [];
    } catch {
      return [];
    }
  },

  saveEmployees(employees: Employee[]) {
    // Cache local uniquement : IndexedDB + miroir localStorage
    idbPut(STORAGE_KEYS.EMPLOYEES, employees);
    safeSetItem(STORAGE_KEYS.EMPLOYEES, JSON.stringify(employees));
  },

  getReperes(): Repere[] {
    const data = localStorage.getItem(STORAGE_KEYS.REPERES);
    if (!data) return [];
    try {
      const parsed = JSON.parse(data);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  saveReperes(reperes: Repere[]) {
    const designatedIds = reperes.filter((r) => Boolean(r.estDepartCircuit)).map((r) => r.id);
    this.saveDepartCircuitRepereIds(designatedIds);
    idbPut(STORAGE_KEYS.REPERES, reperes);
    safeSetItem(STORAGE_KEYS.REPERES, JSON.stringify(reperes));
  },

  getDepartCircuitRepereIds(): string[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.DEPART_CIRCUIT_REPERE_ID);
      if (!raw || !raw.trim()) return [];
      const trimmed = raw.trim();
      if (trimmed.startsWith('[')) {
        const parsed = JSON.parse(trimmed);
        return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string' && x.trim()) : [];
      }
      return [trimmed];
    } catch {
      return [];
    }
  },

  saveDepartCircuitRepereIds(repereIds: string[]) {
    if (typeof localStorage === 'undefined') return;
    try {
      const clean = Array.from(new Set(repereIds.map((id) => id.trim()).filter(Boolean)));
      if (clean.length === 0) {
        localStorage.removeItem(STORAGE_KEYS.DEPART_CIRCUIT_REPERE_ID);
      } else if (clean.length === 1) {
        localStorage.setItem(STORAGE_KEYS.DEPART_CIRCUIT_REPERE_ID, clean[0]);
      } else {
        localStorage.setItem(STORAGE_KEYS.DEPART_CIRCUIT_REPERE_ID, JSON.stringify(clean));
      }
    } catch {
      // ignore storage quota errors
    }
  },

  getDepartCircuitRepereId(): string | null {
    return this.getDepartCircuitRepereIds()[0] || null;
  },

  saveDepartCircuitRepereId(repereId: string | null) {
    this.saveDepartCircuitRepereIds(repereId && repereId.trim() ? [repereId.trim()] : []);
  },

  hasSavedVehicules(): boolean {
    return localStorage.getItem(STORAGE_KEYS.VEHICULES) !== null;
  },

  getDefaultVehicules(): Vehicule[] {
    return INITIAL_VEHICULES.map((v) => ({ ...v }));
  },

  getVehicules(): Vehicule[] {
    const data = localStorage.getItem(STORAGE_KEYS.VEHICULES);
    if (!data) return [];
    try {
      const parsed = JSON.parse(data);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  saveVehicules(vehicules: Vehicule[]) {
    safeSetItem(STORAGE_KEYS.VEHICULES, JSON.stringify(vehicules));
  },

  getPropositions(): PropositionPosition[] {
    const data = localStorage.getItem(STORAGE_KEYS.PROPOSITIONS);
    if (!data) return [];
    try {
      const parsed = JSON.parse(data);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  savePropositions(propositions: PropositionPosition[]) {
    safeSetItem(STORAGE_KEYS.PROPOSITIONS, JSON.stringify(propositions));
  },

  getAbsences(): AbsencePlanifiee[] {
    const data = localStorage.getItem(STORAGE_KEYS.ABSENCES);
    if (!data) return [];
    try {
      const parsed = JSON.parse(data);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  saveAbsences(absences: AbsencePlanifiee[]) {
    idbPut(STORAGE_KEYS.ABSENCES, absences);
    safeSetItem(STORAGE_KEYS.ABSENCES, JSON.stringify(absences));
  },

  getScenarios(): ScenarioOptimisation[] {
    const data = localStorage.getItem(STORAGE_KEYS.SCENARIOS);
    if (!data) return [];
    try {
      return JSON.parse(data);
    } catch {
      return [];
    }
  },

  saveScenarios(scenarios: ScenarioOptimisation[]) {
    const limited = scenarios.slice(0, 30);
    idbPut(STORAGE_KEYS.SCENARIOS, limited);
    const compactMirror = limited.slice(0, 3).map((s) => ({
      ...s,
      nonRamasses: s.nonRamasses.length > 200 ? s.nonRamasses.slice(0, 200) : s.nonRamasses,
    }));
    safeSetItem(STORAGE_KEYS.SCENARIOS, JSON.stringify(compactMirror));
  },

  saveScenario(scenario: ScenarioOptimisation) {
    const existing = this.getScenarios();
    const updated = [scenario, ...existing.filter((s) => s.id !== scenario.id)].slice(0, 30);
    this.saveScenarios(updated);
  },

  deleteScenario(scenarioId: string) {
    const existing = this.getScenarios().filter((s) => s.id !== scenarioId);
    this.saveScenarios(existing);
  },

  getProjections(): ProjectionMensuelle[] {
    const data = localStorage.getItem(STORAGE_KEYS.PROJECTIONS);
    if (!data) return [];
    try {
      return JSON.parse(data);
    } catch {
      return [];
    }
  },

  saveProjections(projs: ProjectionMensuelle[]) {
    const limited = projs.slice(0, 24);
    idbPut(STORAGE_KEYS.PROJECTIONS, limited);
    safeSetItem(STORAGE_KEYS.PROJECTIONS, JSON.stringify(limited));
  },

  saveProjection(proj: ProjectionMensuelle) {
    const existing = this.getProjections();
    const updated = [proj, ...existing.filter((p) => p.id !== proj.id)].slice(0, 24);
    this.saveProjections(updated);
  },

  getAuditLog(): AuditLogEntry[] {
    const data = localStorage.getItem(STORAGE_KEYS.AUDIT_LOG);
    if (!data) return [];
    try {
      const parsed = JSON.parse(data);
      if (!Array.isArray(parsed)) return [];
      const seenIds = new Set<string>();
      return parsed.filter((entry: AuditLogEntry) => {
        if (!entry || !entry.id) return false;
        if (seenIds.has(entry.id)) {
          return false;
        }
        seenIds.add(entry.id);
        return true;
      });
    } catch {
      return [];
    }
  },

  logAction(action: string, objet: string, details: string, role: UserRole = 'admin', user = 'Utilisateur Connecté') {
    const nonce =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().slice(0, 8)
        : Math.random().toString(36).slice(2, 10);
    const entry: AuditLogEntry = {
      id: `AUD-${Date.now()}-${nonce}`,
      timestamp: new Date().toISOString(),
      utilisateur: user,
      role,
      action,
      objet,
      details,
    };
    const log = [entry, ...this.getAuditLog()];
    safeSetItem(STORAGE_KEYS.AUDIT_LOG, JSON.stringify(log.slice(0, 200)));
  },

  // Offline Sync Queue (idempotence + horodatage + numéro de version)
  getOfflineQueue(): OfflineAction[] {
    const data = localStorage.getItem(STORAGE_KEYS.OFFLINE_QUEUE);
    if (!data) return [];
    try {
      const parsed = JSON.parse(data);
      if (!Array.isArray(parsed)) return [];
      return parsed.map((item: any, idx: number) => ({
        ...item,
        idempotencyKey: item.idempotencyKey || item.id || `OP-${idx}`,
        version: typeof item.version === 'number' ? item.version : idx + 1,
        statut: item.statut || 'en_attente',
      }));
    } catch {
      return [];
    }
  },

  saveOfflineQueue(queue: OfflineAction[]) {
    safeSetItem(STORAGE_KEYS.OFFLINE_QUEUE, JSON.stringify(queue));
  },

  getNextOfflineVersion(): number {
    const current = parseInt(localStorage.getItem(STORAGE_KEYS.OFFLINE_VERSION_SEQ) || '0', 10);
    const next = (isNaN(current) ? 0 : current) + 1;
    safeSetItem(STORAGE_KEYS.OFFLINE_VERSION_SEQ, String(next));
    return next;
  },

  getProcessedIdempotencyKeys(): string[] {
    const raw = localStorage.getItem(STORAGE_KEYS.OFFLINE_PROCESSED_KEYS);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  markIdempotencyKeyProcessed(key: string) {
    const existing = this.getProcessedIdempotencyKeys();
    if (existing.includes(key)) return;
    const updated = [...existing, key].slice(-500);
    safeSetItem(STORAGE_KEYS.OFFLINE_PROCESSED_KEYS, JSON.stringify(updated));
  },

  enqueueOfflineAction(
    type: OfflineAction['type'],
    payload: any,
    meta?: {
      entityId?: string;
      entityLabel?: string;
      baseVersion?: number;
      baseUpdatedAt?: string;
      baseSnapshot?: any;
      idempotencyKey?: string;
    }
  ): OfflineAction {
    const queue = this.getOfflineQueue();
    const idempotencyKey =
      meta?.idempotencyKey ||
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `OP-${Date.now()}-${Math.random().toString(36).substring(2, 10)}`);

    // Idempotence : éviter tout doublon si la même clé est déjà présente dans la file
    const existing = queue.find((q) => q.idempotencyKey === idempotencyKey);
    if (existing) {
      return existing;
    }

    const version = this.getNextOfflineVersion();
    const action: OfflineAction = {
      id: `SYNC-${version}-${Date.now().toString(36)}`,
      idempotencyKey,
      timestamp: new Date().toISOString(),
      version,
      baseVersion: meta?.baseVersion,
      baseUpdatedAt: meta?.baseUpdatedAt,
      baseSnapshot: meta?.baseSnapshot,
      entityId: meta?.entityId,
      entityLabel: meta?.entityLabel,
      type,
      payload,
      statut: 'en_attente',
    };

    const nextQueue = [...queue, action];
    this.saveOfflineQueue(nextQueue);
    return action;
  },

  clearOfflineQueue() {
    safeSetItem(STORAGE_KEYS.OFFLINE_QUEUE, JSON.stringify([]));
  },

  getActiveRole(): UserRole {
    return (localStorage.getItem(STORAGE_KEYS.USER_ROLE) as UserRole) || 'admin';
  },

  setActiveRole(role: UserRole) {
    safeSetItem(STORAGE_KEYS.USER_ROLE, role);
  },

  // User Accounts & Role Management (RBAC)
  getUsers(): AppUser[] {
    const data = localStorage.getItem(STORAGE_KEYS.USERS);
    if (!data) {
      const initialUsers: AppUser[] = [
        {
          id: 'usr-01',
          nom: 'Fellah Tarik',
          email: 'fellatarik@gmail.com',
          telephone: '+213 550 12 34 56',
          role: 'admin',
          service: 'Direction des Transports & Logistique',
          statut: 'actif',
          dateCreation: '2026-11-01',
          dernierAcces: '2026-11-10 16:45',
        },
        {
          id: 'usr-02',
          nom: 'Karim Mansouri',
          email: 'k.mansouri@tosyali-algerie.com',
          telephone: '+213 555 98 76 54',
          role: 'planificateur',
          service: 'Exploitation & Planification 3x8',
          statut: 'actif',
          dateCreation: '2026-11-02',
          dernierAcces: '2026-11-10 14:20',
        },
        {
          id: 'usr-03',
          nom: 'Amine Bendeddouche',
          email: 'a.bendeddouche@tosyali-algerie.com',
          telephone: '+213 560 45 67 89',
          role: 'lecteur',
          service: 'Ressources Humaines & Audit',
          statut: 'actif',
          dateCreation: '2026-11-05',
          dernierAcces: '2026-11-09 11:15',
        },
      ];
      safeSetItem(STORAGE_KEYS.USERS, JSON.stringify(initialUsers));
      return initialUsers;
    }
    try {
      return JSON.parse(data);
    } catch {
      return [];
    }
  },

  saveUsers(users: AppUser[]) {
    safeSetItem(STORAGE_KEYS.USERS, JSON.stringify(users));
  },

  // Authenticated Management Session persistence
  getAuthSession(): AuthSession | null {
    const raw = localStorage.getItem(STORAGE_KEYS.AUTH_SESSION);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as AuthSession;
      if (parsed && parsed.email && parsed.role) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  },

  saveAuthSession(session: AuthSession | null) {
    if (!session) {
      try {
        localStorage.removeItem(STORAGE_KEYS.AUTH_SESSION);
      } catch {
        // ignore
      }
      return;
    }
    safeSetItem(STORAGE_KEYS.AUTH_SESSION, JSON.stringify(session));
    safeSetItem(STORAGE_KEYS.USER_ROLE, session.role);
  },

  // Local SHA-256 password hash mirror (used seamlessly alongside Supabase mot_de_passe_hash)
  getLocalPasswordHashes(): Record<string, string> {
    const raw = localStorage.getItem(STORAGE_KEYS.USER_PASSWORD_HASHES);
    if (!raw) return {};
    try {
      return JSON.parse(raw) || {};
    } catch {
      return {};
    }
  },

  setLocalPasswordHash(email: string, hash: string) {
    const map = this.getLocalPasswordHashes();
    map[email.trim().toLowerCase()] = hash;
    safeSetItem(STORAGE_KEYS.USER_PASSWORD_HASHES, JSON.stringify(map));
  },

  removeLocalPasswordHash(email: string) {
    const map = this.getLocalPasswordHashes();
    delete map[email.trim().toLowerCase()];
    safeSetItem(STORAGE_KEYS.USER_PASSWORD_HASHES, JSON.stringify(map));
  },

  // Optimization Parameters Persistence
  getOptimizationParams(): StoredOptimizationParams {
    const data = localStorage.getItem(STORAGE_KEYS.APP_PARAMS);
    if (!data) return { ...DEFAULT_OPTIM_PARAMS };
    try {
      const parsed = JSON.parse(data);
      return { ...DEFAULT_OPTIM_PARAMS, ...parsed };
    } catch {
      return { ...DEFAULT_OPTIM_PARAMS };
    }
  },

  saveOptimizationParams(params: Partial<StoredOptimizationParams>): StoredOptimizationParams {
    const current = this.getOptimizationParams();
    const updated: StoredOptimizationParams = { ...current, ...params };
    safeSetItem(STORAGE_KEYS.APP_PARAMS, JSON.stringify(updated));
    return updated;
  },

  getGpsConfig(): GpsClassificationConfig {
    const data = localStorage.getItem(STORAGE_KEYS.GPS_CONFIG);
    if (!data) return { ...DEFAULT_GPS_CONFIG };
    try {
      return { ...DEFAULT_GPS_CONFIG, ...JSON.parse(data) };
    } catch {
      return { ...DEFAULT_GPS_CONFIG };
    }
  },

  saveGpsConfig(cfg: Partial<GpsClassificationConfig>): GpsClassificationConfig {
    const updated = { ...this.getGpsConfig(), ...cfg };
    safeSetItem(STORAGE_KEYS.GPS_CONFIG, JSON.stringify(updated));
    return updated;
  },

  getCahierDesCharges(): CahierDesChargesData {
    const data = localStorage.getItem(STORAGE_KEYS.CAHIER_DES_CHARGES);
    if (!data) return { ...CAHIER_DES_CHARGES_DATA };
    try {
      const parsed = JSON.parse(data);
      return {
        ...CAHIER_DES_CHARGES_DATA,
        ...parsed,
        markdownComplet: CAHIER_DES_CHARGES_DATA.markdownComplet,
      };
    } catch {
      return { ...CAHIER_DES_CHARGES_DATA };
    }
  },

  saveCahierDesCharges(custom?: Partial<CahierDesChargesData>): CahierDesChargesData {
    const payload: CahierDesChargesData = {
      ...CAHIER_DES_CHARGES_DATA,
      ...custom,
      derniereSynchronisationDonnees: new Date().toISOString(),
    };
    safeSetItem(STORAGE_KEYS.CAHIER_DES_CHARGES, JSON.stringify(payload));
    void idbPut(STORAGE_KEYS.CAHIER_DES_CHARGES, payload);
    return payload;
  },

  // Clustering Rules Persistence (rayon de marche 700 m par défaut & nombre min. d'employés)
  getClusteringRules(): ClusteringOptions {
    if (typeof localStorage === 'undefined') {
      return { ...DEFAULT_CLUSTERING_OPTIONS };
    }
    const raw = localStorage.getItem(STORAGE_KEYS.CLUSTERING_RULES);
    if (!raw) return { ...DEFAULT_CLUSTERING_OPTIONS };
    try {
      return normalizeClusteringOptions(JSON.parse(raw));
    } catch {
      return { ...DEFAULT_CLUSTERING_OPTIONS };
    }
  },

  saveClusteringRules(rules: Partial<ClusteringOptions>): ClusteringOptions {
    const current = this.getClusteringRules();
    const updated = normalizeClusteringOptions({ ...current, ...rules });
    if (typeof localStorage !== 'undefined') {
      safeSetItem(STORAGE_KEYS.CLUSTERING_RULES, JSON.stringify(updated));
    }
    return updated;
  },

  /**
   * Real planning retention duration in months (null = "à définir" — never invented silently).
   */
  getRealPlanningRetentionMonths(): number | null {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(STORAGE_KEYS.REAL_PLANNING_RETENTION);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.retentionMonths === 'number' && parsed.retentionMonths > 0) {
        return Math.round(parsed.retentionMonths);
      }
      return null;
    } catch {
      return null;
    }
  },

  saveRealPlanningRetentionMonths(months: number | null): number | null {
    const normalized =
      typeof months === 'number' && Number.isFinite(months) && months > 0
        ? Math.round(months)
        : null;
    if (typeof localStorage !== 'undefined') {
      safeSetItem(
        STORAGE_KEYS.REAL_PLANNING_RETENTION,
        JSON.stringify({ retentionMonths: normalized })
      );
    }
    return normalized;
  },
};
