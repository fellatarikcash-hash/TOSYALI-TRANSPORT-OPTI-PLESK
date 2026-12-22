/**
 * TransportOptim - Tosyali Algérie
 * Core Data Models & Types (Specification v3.0 / v2.1)
 */

export type UserRole = 'admin' | 'planificateur' | 'lecteur';

export type ShiftType = 'NUIT' | 'JOUR' | 'SOIR' | 'REPOS';

export type PickupMode = 'repere' | 'domicile';

export type RepereOrigin = 'manuel' | 'genere';
export type RepereStatus = 'a_valider' | 'valide';

export type OptimizationStrategy = 'minimiser_bus' | 'remplissage_uniforme' | 'minimiser_km' | 'minimiser_cout' | 'groupement_commune' | 'circuits_fixes' | 'planning_reel' | 'circuits_nommes' | 'circuit_reel';
export type OptimizationDirection = 'aller' | 'retour' | 'aller_retour_couple';
export type ConstructionAlgorithm = 'sweep' | 'savings';

export interface OptimizationWeights {
  poidsVehicules: number; // 0..100 : priorité minimisation du nombre de véhicules
  poidsDistance: number;  // 0..100 : priorité minimisation de la distance totale (km depuis SITE_TOSYALI)
  poidsCout: number;      // 0..100 : priorité minimisation du coût estimé (DZD)
  poidsEquilibre: number; // 0..100 : priorité équilibrage du taux de remplissage
}

export type LocationDataSource = 'Dossier' | 'Saisi Manuel sur APP.' | 'GeoCode';

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface Employee {
  id: string;
  badge: string; // Unique matricule (e.g. EMP-1042)
  nom: string;
  telephone?: string;
  anneeNaissance?: number; // 4-digit birth year (e.g. 1988), validated in [1940, currentYear - 16]
  dateNaissance?: string; // e.g. "1988" or "1988-04-12" for backward compatibility
  adresse: string;
  wilaya: 'Oran' | 'Mostaganem' | 'Mascara' | string;
  daira: string;
  commune: string;
  region: string; // e.g. "Oran Est", "Mostaganem Littoral", etc. (EF-107)
  gps?: Coordinates;
  gpsPrecision?: number; // In meters
  gpsDate?: string;
  hasGps: boolean;
  repereId?: string; // Associated pickup stop if not isolated
  modeRamassage: PickupMode; // 'repere' or 'domicile' (EF-96)
  busHabituel?: string;
  dureeArretMin?: number; // Minutes required at stop (default 2)
  groupeId: string; // e.g. "G1", "G2", "G3", "G4", "ADM"
  actif: boolean;
  dateEntree: string;
  dateSortie?: string;
  distanceUsineKm?: number;
  consentementDonnees: boolean; // Algerian Law 18-07
  dateDerniereValidation?: string;
  gpsSource?: string;
  sourceLocalisation?: LocationDataSource;
  gpsNiveau?: string;
  gpsRevalidationRequise?: boolean;
  gpsRevalideLe?: string;
  gpsRevalidePar?: string;
  version?: number;
  updatedAt?: string;
}

export interface Repere {
  id: string;
  nom: string;
  adresse: string;
  wilaya: string;
  daira: string;
  commune: string;
  region: string;
  gps: Coordinates;
  rayonMarcheM: number; // default 700m
  type: 'arret_bus' | 'parking' | 'place_publique' | 'carrefour';
  capaciteAttente: number;
  voieSecurisee: boolean;
  verrouille: boolean;
  actif: boolean;
  origine: RepereOrigin; // 'manuel' | 'genere'
  statut: RepereStatus; // 'a_valider' | 'valide'
  localisationAuto: boolean; // EF-98
  effectifRattache?: number;
  estPermanent?: boolean;
  estDepartCircuit?: boolean;
  version?: number;
  updatedAt?: string;
}

export interface PropositionPosition {
  id: string;
  employeeId: string;
  badge: string;
  nom: string;
  anciennePosition?: Coordinates;
  nouvellePosition: Coordinates;
  precisionM: number;
  distanceDeplacementKm: number;
  statut: 'a_valider' | 'validee' | 'rejetee';
  changementImportant: boolean; // > 5km (EF-94)
  dateProposition: string;
  dateDecision?: string;
  decideur?: string;
  motifRejet?: string;
}

export interface CollecteTerrain {
  id: string;
  badge: string;
  gps: Coordinates;
  precisionM: number;
  horodatage: string;
  source: 'web_mobile' | 'saisie_manuelle' | 'import';
  statut: 'reçue' | 'a_valider' | 'validee' | 'rejetee';
  motifValidation?: string;
}

export interface Vehicule {
  id: string;
  nom: string;
  numeroBus: string;
  type: 'bus_50' | 'bus_29' | 'minibus_15' | 'van_8' | string;
  capacite: number;
  nombreDisponible: number;
  couleur: string;
  immatriculation: string;
  statut: 'disponible' | 'maintenance';
  prestataire: string;
  coutKmDzd?: number; // Cost in Algerian Dinars per km (EF-42)
  coutFixeJourDzd?: number;
}

export interface IndisponibiliteVehicule {
  id: string;
  vehiculeId: string;
  dateDebut: string;
  dateFin: string;
  motif: string;
}

export interface GroupeTravail {
  id: string;
  nom: string; // "Groupe 01", "Groupe 02", "Groupe 03", "Groupe 04", "Administration"
  typeCycle: '6x2' | '5x2';
  couleur: string;
  dateReferenceRepos: string; // Reference date for cycle start
  decalageJours: number;
  actif: boolean;
}

export interface AbsencePlanifiee {
  id: string;
  employeeId: string;
  matricule?: string;
  dateDebut: string;
  dateFin: string;
  motif: 'conges' | 'formation' | 'maladie' | 'mission';
  version?: number;
  creePar?: string;
  creeLe?: string;
  modifieLe?: string;
}

export interface ArretLigne {
  ordre: number;
  repereId?: string;
  nomArret: string;
  gps: Coordinates;
  heurePassage: string; // e.g. "06:45"
  nombrePassagers: number;
  passagersIds: string[];
  estRamassageDomicile: boolean; // Isolated employee picked up at home (EF-96)
  distanceDepuisPrecedentKm: number;
  tempsDepuisPrecedentMin: number;
  busPartagesCount?: number; // > 1 when multiple buses serve the same pickup point
  lotPickupIndex?: number; // 1..N index among buses serving this pickup point
}

export interface LigneOptimisee {
  id: string;
  nom: string; // e.g. "Ligne 01 - Mostaganem Nord"
  vehiculeId: string;
  nomVehicule: string;
  typeVehicule: string;
  capaciteMax: number;
  tranche: ShiftType;
  sens: OptimizationDirection;
  heureDepart: string;
  heureArriveeSite: string;
  distanceTotaleKm: number;
  dureeTotaleMin: number;
  passagersTotal: number;
  tauxRemplissagePct: number;
  coutEstimeDzd: number;
  couleurTrace: string;
  arrets: ArretLigne[];
  polylineCoords: [number, number][]; // Line path
  // Aller-retour couple specifics (EF-116..120)
  estAllerRetourCouple?: boolean;
  passagersSortantsTotal?: number;
  tauxRemplissageRetourPct?: number;
  circuitRetourArrets?: ArretLigne[];
  communesDesservies?: string[];
  estLigneMixte?: boolean;
  pointDepartId?: string;
  pointDepartNom?: string;
  pointDepartGps?: Coordinates;
}

export interface NonRamasse {
  employeeId: string;
  badge: string;
  nom: string;
  groupe: string;
  shift: ShiftType;
  adresse: string;
  commune: string;
  daira: string;
  wilaya: string;
  gps?: Coordinates;
  pointPrevu: string;
  raison: 'capacite' | 'duree_max' | 'hors_zone' | 'sans_gps' | 'aucun_vehicule' | 'absent' | 'ecart_shift_sans_place';
  actionSuggeree: string;
}

export interface ScenarioOptimisation {
  id: string;
  nom: string;
  dateCalcul: string;
  dateApplication: string;
  tranche: ShiftType;
  sens: OptimizationDirection;
  auteur: string;
  statut: 'brouillon' | 'valide' | 'publie';
  graine: number;
  versionAlgo: string;
  parametres: {
    heureArriveeSite: string;
    dureeMaxTrajetMin: number;
    vitesseMoyenneKmH: number;
    coefficientDetour: number;
    dureeArretMin: number;
    strategie: OptimizationStrategy;
    algoConstruction: ConstructionAlgorithm;
    minEmployesParRepere: number;
    allerRetourCouple: boolean;
    ponderations?: OptimizationWeights;
    distanceSource?: 'osrm' | 'geodesique_route';
    unite_regroupement?: 'repere' | 'commune' | 'daira';
    max_communes_par_ligne?: number;
    taux_remplissage_min?: number;
    surcout_max_accepte?: number;
    stabiliser_lignes?: boolean;
    circuits_adm_dedies?: boolean;
    heure_arrivee_adm?: string;
    reserve_flotte?: number;
    horizon_analyse_jours?: number;
    seuil_exploitation_min?: number;
    strategie_base?: OptimizationStrategy;
    marge_tolerance_pct?: number;
    politique_hors_planning?: 'declaration_requise' | 'places_reservees';
    vehicule_reserve_per_shift?: boolean;
    simuler_ecarts_pct?: number;
    seuil_min_employes?: number;
    sauter_arrets_vides?: boolean;
    seuilPresenceJours?: number;
    inclurePositionsParDefaut?: boolean;
    modeRecalcul?: 'jour_type' | 'dates_choisies';
    datesRecalcul?: string[];
    periodePlanningReel?: { debut: string; fin: string };
    pointDepartId?: string;
    pointDepartNom?: string;
    pointDepartGps?: Coordinates;
  };
  indicateurs: {
    totalEmployesConcernes: number;
    totalPassagersTransportes: number;
    totalNonRamasses: number;
    tauxRemplissageMoyenPct: number;
    nombreBusUtilises: number;
    distanceTotaleKm: number;
    dureeMoyenneTrajetMin: number;
    dureeMaxTrajetMin: number;
    distanceMarcheMoyenneM: number;
    coutTotalDzd: number;
    nombreLignesMixtes?: number;
    nombreArretsPartages?: number;
    pourcentageArretsUnSeulBus?: number;
    circuitReelStats?: CircuitReelIndicators;
  };
  lignes: LigneOptimisee[];
  nonRamasses: NonRamasse[];
  instantanPlanning: Record<string, ShiftType>; // Snapshot of shift assignments (EF-104)
  typeScenario?: 'standard' | 'circuit_reel';
  importPlanningId?: string | null;
  version?: number;
  modifieLe?: string;
}

export interface ProjectionJour {
  date: string;
  jourNom: string;
  groupeEnRepos: string;
  effectifRepos: number;
  effectifsShift: {
    NUIT: number;
    JOUR: number;
    SOIR: number;
    REPOS: number;
  };
  lignesRequises: number;
  passagersTotal: number;
  flotteParType: {
    bus_50?: number;
    bus_29: number;
    minibus_15: number;
    van_8: number;
  };
  kmTotal: number;
  coutJourDzd: number;
  nonRamassesCount: number;
  empreinteComposition: string; // Cache key (EF-65)
  utiliseCache: boolean;
}

export interface ProjectionMensuelle {
  id: string;
  mois: string; // e.g. "2026-11"
  scenarioSourceId: string;
  dateCalcul: string;
  auteur: string;
  synthese: {
    totalJours: number;
    passagersMoisTotal: number;
    kmMoisTotal: number;
    coutMoisTotalDzd: number;
    flotteMaxRequise: {
      bus_50?: number;
      bus_29: number;
      minibus_15: number;
      van_8: number;
      total: number;
    };
    tauxRemplissageMoyenMoisPct: number;
    joursCritiques: string[];
    effectifMoyenReposJour: number;
  };
  parametres?: Record<string, any>;
  jours: ProjectionJour[];
  version?: number;
  modifieLe?: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  utilisateur: string;
  role: UserRole;
  action: string;
  objet: string;
  details: string;
}

export type GlobalSyncStatus = 'synchronise' | 'en_attente' | 'erreur' | 'conflit';

export interface OfflineConflictInfo {
  entityType: 'employee' | 'repere' | 'scenario' | 'projection' | 'absence';
  entityId: string;
  entityLabel: string;
  localVersion: number;
  serverVersion: number;
  serverUpdatedAt?: string;
  localData: any;
  serverData: any;
  summaryLocal: string;
  summaryServer: string;
}

export interface OfflineAction {
  id: string;
  idempotencyKey: string;
  timestamp: string;
  version: number;
  baseVersion?: number;
  baseUpdatedAt?: string;
  baseSnapshot?: any;
  entityId?: string;
  entityLabel?: string;
  type:
    | 'collecte'
    | 'proposition_position'
    | 'employe_create'
    | 'employe_update'
    | 'repere_update'
    | 'scenario_save'
    | 'projection_save'
    | 'absence_save'
    | 'absence_delete'
    | 'ajustement_ligne';
  payload: any;
  statut: 'en_attente' | 'synchronise' | 'conflit' | 'erreur';
  errorMessage?: string;
  conflict?: OfflineConflictInfo;
}

export interface AppUser {
  id: string;
  nom: string;
  email: string;
  telephone?: string;
  role: UserRole; // 'admin' | 'planificateur' | 'lecteur'
  service: string;
  statut: 'actif' | 'inactif';
  dateCreation: string;
  dernierAcces?: string;
  passwordHash?: string;
}

export interface AuthSession {
  userId: string;
  nom: string;
  email: string;
  role: UserRole;
  service: string;
  loggedInAt: string;
  usedDefaultPassword?: boolean;
}

// ============================================================================
// ANALYSE SELON PLANNING RÉEL & SCÉNARIO CIRCUIT RÉEL (v3.7)
// ============================================================================

export type PosteReel = 'JOUR' | 'SOIR' | 'NUIT' | 'REPOS' | 'ABSENT';
export type MotifAbsenceReel = 'conge' | 'maladie' | 'formation' | 'mission' | 'autre';
export type PlanningReelFormat = 'long' | 'large';
export type PlanningReelImportStatus = 'en_cours' | 'termine' | 'echec' | 'annule';
export type PlanningReelRejectMotif =
  | 'matricule_inconnu'
  | 'date_invalide'
  | 'code_inconnu'
  | 'doublon'
  | 'hors_periode';

export interface PlanningReelCodeTarget {
  posteReel: PosteReel;
  motifAbsence?: MotifAbsenceReel | null;
}

export interface PlanningReelImport {
  id: string;
  nom: string;
  periodeDebut: string; // YYYY-MM-DD
  periodeFin: string;   // YYYY-MM-DD
  nomFichier: string;
  formatDetecte: PlanningReelFormat;
  hashFichier: string;
  nbLignes: number;
  nbEmployes: number;
  nbRejets: number;
  statut: PlanningReelImportStatus;
  fichierChemin?: string | null;
  importePar?: string | null;
  importeLe: string;
  version?: number;
  updatedAt?: string;
}

export interface PlanningReelLigne {
  id?: number;
  importId: string;
  matricule: string;
  dateJour: string; // YYYY-MM-DD
  posteReel: PosteReel;
  motifAbsence?: MotifAbsenceReel | null;
  codeOrigine?: string | null;
  groupeReel?: string | null;
}

export interface PlanningReelRejet {
  id?: number;
  importId?: string;
  numeroLigne: number;
  matriculeBrut: string;
  motif: PlanningReelRejectMotif;
  valeurBrute: string;
}

export interface PlanningReelColumnConfig {
  format: PlanningReelFormat;
  matriculeCol: number;
  nomPrenomCol?: number;
  prenomCol?: number;
  dateCol?: number;
  codeCol?: number;
  groupeCol?: number;
  dayCols?: Array<{ colIndex: number; header: string; resolvedDate?: string; dayNumber?: number }>;
  month?: number; // 1..12 when headers are day numbers 1..31
  year?: number;  // YYYY when headers are day numbers 1..31
  headerRowIndex: number;
}

export interface PlanningReelMapping {
  id: string;
  nom: string;
  correspondances: Record<string, PlanningReelCodeTarget>;
  colonnes: Partial<PlanningReelColumnConfig>;
  creeLe: string;
  version?: number;
  updatedAt?: string;
}

export interface PlanningReelDailyStat {
  dateJour: string;
  posteReel: PosteReel;
  effectif: number;
}

export interface ShiftDeviationDaySummary {
  dateJour: string;
  totalEvalues: number;
  nbEcarts: number;
  tauxEcartPct: number;
  nbAbsences: number;
}

export interface ShiftDeviationGroupSummary {
  groupeId: string;
  totalEvalues: number;
  nbEcarts: number;
  tauxEcartPct: number;
}

export interface ShiftDeviationEmployeeSummary {
  matricule: string;
  employeeId?: string;
  nom: string;
  groupeId: string;
  joursEvalues: number;
  nbEcarts: number;
  tauxEcartPct: number;
  exemples: Array<{ dateJour: string; theorique: ShiftType; reel: PosteReel }>;
}

export interface PlanningReelDailyPivotedRow {
  dateJour: string;
  jour: number;
  soir: number;
  nuit: number;
  repos: number;
  absent: number;
  totalPresents: number;
}

export interface PlanningReelGpsQualitySnapshot {
  total: number;
  levels: {
    exacte: number;
    approximative: number;
    commune_defaut: number;
    absente: number;
  };
  pickupModes: {
    repere: number;
    domicile: number;
    nonRattache: number;
  };
  toRevalidateIds: string[];
}

export interface PlanningReelGroupDetailDailyRow extends PlanningReelDailyPivotedRow {
  posteTheorique: ShiftType | 'MIXTE_3X8';
  nbConformes: number;
  nbEcartsShift: number;
  tauxEcartPct: number;
}

export interface PlanningReelGroupDetailSummary {
  groupKey: string;
  rows: PlanningReelGroupDetailDailyRow[];
  totalObservations: number;
  totalConformes: number;
  totalEcarts: number;
  tauxEcartPct: number;
  ecartsParShiftReel: Record<PosteReel, number>;
  avgPresents: number;
  peak: PlanningReelGroupDetailDailyRow | null;
  trough: PlanningReelGroupDetailDailyRow | null;
}

export interface PlanningReelChartsSnapshot {
  schemaVersion: 3;
  rawDailyStats: PlanningReelDailyStat[];
  dailyRows: PlanningReelDailyPivotedRow[];
  peak: PlanningReelDailyPivotedRow | null;
  trough: PlanningReelDailyPivotedRow | null;
  avgPresents: number;
  presentEmployeeDays: Array<{ employeeId: string; daysPresent: number }>;
  gpsQualitySummary: PlanningReelGpsQualitySnapshot;
  groupDetailByTeam?: Record<string, PlanningReelGroupDetailSummary>;
  savedAt: string;
}

export interface PlanningReelDeviationReport {
  periodeDebut: string;
  periodeFin: string;
  totalObservations: number;
  totalEcarts: number;
  tauxEcartGlobalPct: number;
  parJour: ShiftDeviationDaySummary[];
  parGroupe: ShiftDeviationGroupSummary[];
  parEmploye: ShiftDeviationEmployeeSummary[];
  calculeLe: string;
  fingerprint?: string;
  chartsSnapshot?: PlanningReelChartsSnapshot;
}

export interface PlanningReelAnalysisSnapshotPayload {
  importId: string;
  periodeDebut: string;
  periodeFin: string;
  fingerprint: string;
  deviationReport: PlanningReelDeviationReport;
  chartsSnapshot: PlanningReelChartsSnapshot;
  savedAt: string;
}

export interface PlanningReelAnalyseCache {
  id: string;
  importId: string;
  parametres: Record<string, any>;
  synthese: PlanningReelDeviationReport;
  creeLe: string;
}

export interface CircuitReelDateComparison {
  dateJour: string;
  label: string; // e.g. 'Jour le plus chargé', 'Jour médian', 'Jour le plus faible'
  shiftFocus?: ShiftType;
  busJourType: number;
  busRecalcule: number;
  ecartBus: number;
  kmJourType: number;
  kmRecalcule: number;
  ecartKm: number;
  coutJourTypeDzd: number;
  coutRecalculeDzd: number;
  ecartCoutDzd: number;
}

export interface CircuitReelDayReplay {
  dateJour: string;
  poste: ShiftType;
  presentsTotal: number;
  busNecessaires: number;
  tauxRemplissageMoyenPct: number;
  circuitsEnDepassement: number;
  circuitsPresqueVides: number;
  ecartsShiftReaffectes: number;
  ecartsShiftSansPlace: number;
  kmEstime: number;
  coutEstimeDzd: number;
}

export interface CircuitReelIndicators {
  periodeDebut: string;
  periodeFin: string;
  seuilPresenceJours: number;
  circuitsParPoste: Record<string, number>;
  remplissageMoyenPct: number;
  remplissageMinPct: number;
  remplissageMaxPct: number;
  joursDepassementCapacite: number;
  joursCircuitPresqueVide: number;
  kmMoyenJour: number;
  coutMoyenJourDzd: number;
  busNecessairesAuPic: number;
  datePicBus?: string;
  ecartsShiftReaffectesTotal: number;
  ecartsShiftSansPlaceTotal: number;
  circuitsSousSeuilMin: Array<{ ligneId: string; nom: string; poste: ShiftType; passagers: number; seuilMin: number }>;
  rejeuJours: CircuitReelDayReplay[];
  comparaisonsDatesChoisies?: CircuitReelDateComparison[];
}

export interface ActiveImportSyncIndicator {
  active: boolean;
  phase: 'upload' | 'parsing' | 'inserting' | 'finalizing' | 'en_attente' | 'erreur';
  progressPct: number;
  label: string;
  errorMessage?: string;
}



