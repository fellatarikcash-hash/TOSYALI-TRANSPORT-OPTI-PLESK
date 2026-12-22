import { Employee, Repere, Vehicule, ShiftType, OptimizationDirection, OptimizationStrategy, ConstructionAlgorithm, LigneOptimisee } from '../types';

export type ModeBoucle = 'aller_seul' | 'retour_seul' | 'aller_retour_couple';

export interface ScenarioConfig {
  id: string;
  nom: string;
  strategie: OptimizationStrategy | string;
  modeCircuits?: 'dynamique' | 'fixes' | 'nommes';
  pointDepartId?: string;
  poidsObjectifs?: {
    bus: number;
    km: number;
    cout: number;
  };
  poidsCohesionCommune: number; // 0 to 100 (100 = full groupement_commune behavior)
  margeToleranceEcartsPct: number; // default 10%
  seuilMinEmployes: number; // default 5
  modeBoucle: ModeBoucle;
  contraintes: {
    capaciteMax?: number;
    dureeMaxTrajetMin: number;
    detourMaxPct: number;
    vitesseMoyenneKmH: number;
    coefficientDetour: number;
    dureeArretMin: number;
    pauseRotationMin: number; // default 15 min
  };
  optionsTransversales?: {
    planningReelActif: boolean;
    politiqueHorsPlanning?: 'declaration_requise' | 'places_reservees';
    vehiculeReservePerShift?: boolean;
    simulerEcartsPct?: number;
  };
}

export interface StrategieConstruction {
  id: string;
  nom: string;
  construire: (
    demande: Employee[],
    reperes: Repere[],
    vehicules: Vehicule[],
    config: ScenarioConfig
  ) => LigneOptimisee[];
}

export interface PipelineStepResult<T> {
  stepName: string;
  success: boolean;
  data: T;
  metrics?: Record<string, any>;
  durationMs: number;
}

export interface RotationScheduleItem {
  vehiculeId: string;
  ligneId: string;
  shift: ShiftType;
  heureDebut: string;
  heureFin: string;
  trajetType: 'aller' | 'retour' | 'aller_retour';
  conflit: boolean;
}
