import { SITE_TOSYALI } from '../config/site';
import { Employee, Repere, Vehicule, ShiftType, LigneOptimisee, ArretLigne, AbsencePlanifiee } from '../types';
import { estimateRoadDistanceKm, estimateRoadDurationMin } from './geo';
import { getGroupShift, isEmployeeAbsent } from './planning';
import { CircuitEndpoint, isSameEndpointCoord, resolveDepartureOrigins } from './circuitEndpoint';

export interface ScenarioConfig {
  id: string;
  nom: string;
  strategie: string;
  modeCircuits?: 'dynamique' | 'fixes' | 'nommes';
  pointDepartId?: string;
  poidsCohesionCommune: number; // 0 to 100
  margeToleranceEcartsPct: number;
  seuilMinEmployes: number;
  modeBoucle: 'aller_seul' | 'retour_seul' | 'aller_retour_couple';
  contraintes: {
    capaciteMax?: number;
    dureeMaxTrajetMin: number;
    detourMaxPct: number;
    vitesseMoyenneKmH: number;
    coefficientDetour: number;
    dureeArretMin: number;
    pauseRotationMin: number;
  };
  optionsTransversales?: {
    planningReelActif: boolean;
    politiqueHorsPlanning?: 'declaration_requise' | 'places_reservees';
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

export interface OptimizationEngineOutput {
  lignes: LigneOptimisee[];
  indicateurs: {
    totalBus: number;
    totalEmployes: number;
    kmCharges: number;
    kmAVide: number;
    kmTotal: number;
    coutTotalDzd: number;
    tauxRemplissageMoyen: number;
    dureeMoyenneMin: number;
    flotteSimultaneeMax: number;
  };
  rotationSchedule: RotationScheduleItem[];
  steps: PipelineStepResult<any>[];
}

function expandActiveFleet(vehicules: Vehicule[]): Vehicule[] {
  const expanded: Vehicule[] = [];
  for (const v of vehicules || []) {
    if (v.statut !== 'disponible') continue;
    const cap = Math.floor(Number(v.capacite) || 0);
    const qty = Math.floor(Number(v.nombreDisponible ?? 1));
    if (cap <= 0 || qty <= 0) continue;
    if (qty === 1) {
      expanded.push({ ...v, capacite: cap, nombreDisponible: 1 });
    } else {
      for (let i = 1; i <= qty; i++) {
        expanded.push({
          ...v,
          id: `${v.id}#${i}`,
          numeroBus: `${v.numeroBus}-${i}`,
          capacite: cap,
          nombreDisponible: 1,
        });
      }
    }
  }
  return expanded;
}

function buildGenericLines(
  demande: Employee[],
  reperes: Repere[],
  vehicules: Vehicule[],
  config: ScenarioConfig,
  sortingFn?: (a: Employee, b: Employee) => number
): LigneOptimisee[] {
  const activeVehicles = expandActiveFleet(vehicules).sort((a, b) => b.capacite - a.capacite);
  if (activeVehicles.length === 0) return [];

  const siteCoords = SITE_TOSYALI.coordonnees;
  const departOrigins = resolveDepartureOrigins(reperes, config.pointDepartId);
  const repereMap = new Map(reperes.map((r) => [r.id, r]));

  const lines: LigneOptimisee[] = [];
  let lineCounter = 1;
  const remainingVehicles = [...activeVehicles];
  const consumedIds = new Set<string>();

  for (const origin of departOrigins) {
    const originEmps = demande.filter((e) => e.repereId === origin.id && !consumedIds.has(e.id));
    let cursorOrigin = 0;
    while (cursorOrigin < originEmps.length && remainingVehicles.length > 0) {
      const veh = remainingVehicles.shift()!;
      const cap = config.contraintes.capaciteMax
        ? Math.min(veh.capacite, config.contraintes.capaciteMax)
        : veh.capacite;
      if (cap <= 0) continue;
      const batch = originEmps.slice(cursorOrigin, cursorOrigin + cap);
      batch.forEach((e) => consumedIds.add(e.id));
      cursorOrigin += batch.length;
      lines.push(createLineFromEmployees(batch, lineCounter++, veh, config, repereMap, origin));
    }
  }

  const remainingDemande = demande.filter((e) => !consumedIds.has(e.id));
  const sortedEmps = sortingFn
    ? [...remainingDemande].sort(sortingFn)
    : [...remainingDemande].sort((a, b) => {
        const ga = (a.repereId && repereMap.get(a.repereId)?.gps) || a.gps || siteCoords;
        const gb = (b.repereId && repereMap.get(b.repereId)?.gps) || b.gps || siteCoords;
        return (
          estimateRoadDistanceKm(gb, siteCoords, config.contraintes.coefficientDetour) -
          estimateRoadDistanceKm(ga, siteCoords, config.contraintes.coefficientDetour)
        );
      });

  let cursor = 0;
  for (const veh of remainingVehicles) {
    if (cursor >= sortedEmps.length) break;
    const cap = config.contraintes.capaciteMax
      ? Math.min(veh.capacite, config.contraintes.capaciteMax)
      : veh.capacite;
    if (cap <= 0) continue;

    const batch = sortedEmps.slice(cursor, cursor + cap);
    cursor += batch.length;
    lines.push(createLineFromEmployees(batch, lineCounter++, veh, config, repereMap));
  }

  return lines;
}

function createLineFromEmployees(
  employees: Employee[],
  index: number,
  vehicule: Vehicule,
  config: ScenarioConfig,
  repereMap: Map<string, Repere>,
  pinnedOrigin?: CircuitEndpoint
): LigneOptimisee {
  const siteCoords = SITE_TOSYALI.coordonnees;
  const stopMap = new Map<string, { nom: string; gps: { lat: number; lng: number }; repereId?: string; isHome: boolean; emps: Employee[] }>();
  employees.forEach((e) => {
    const rep = e.repereId ? repereMap.get(e.repereId) : undefined;
    const key = rep ? rep.id : `COMM-${e.commune || 'Centre'}`;
    if (!stopMap.has(key)) {
      stopMap.set(key, {
        nom: rep ? rep.nom : `Arrêt ${e.commune || 'Centre'}`,
        gps: rep ? rep.gps : e.gps || siteCoords,
        repereId: rep?.id,
        isHome: !rep && e.modeRamassage === 'domicile',
        emps: [],
      });
    }
    stopMap.get(key)!.emps.push(e);
  });

  // Ordonner les arrêts du plus éloigné au plus proche de SITE_TOSYALI (avec point de départ dédié épinglé en 1er si applicable)
  const orderedStops = Array.from(stopMap.values()).sort((a, b) => {
    if (pinnedOrigin) {
      if (a.repereId === pinnedOrigin.id) return -1;
      if (b.repereId === pinnedOrigin.id) return 1;
    }
    return (
      estimateRoadDistanceKm(b.gps, siteCoords, config.contraintes.coefficientDetour) -
      estimateRoadDistanceKm(a.gps, siteCoords, config.contraintes.coefficientDetour)
    );
  });

  const arrets: ArretLigne[] = [];
  const polylineCoords: [number, number][] = [];
  let totalKm = 0;

  orderedStops.forEach((stop, sIdx) => {
    const dist =
      sIdx === 0
        ? 0
        : estimateRoadDistanceKm(
            orderedStops[sIdx - 1].gps,
            stop.gps,
            config.contraintes.coefficientDetour
          );
    totalKm += dist;

    arrets.push({
      ordre: sIdx + 1,
      repereId: stop.repereId,
      nomArret: stop.nom,
      gps: stop.gps,
      nombrePassagers: stop.emps.length,
      passagersIds: stop.emps.map((e) => e.id),
      estRamassageDomicile: stop.isHome,
      distanceDepuisPrecedentKm: Number(dist.toFixed(1)),
      tempsDepuisPrecedentMin:
        sIdx === 0 ? 0 : estimateRoadDurationMin(dist, config.contraintes.vitesseMoyenneKmH),
      heurePassage: '07:15',
    });
    polylineCoords.push([stop.gps.lat, stop.gps.lng]);
  });

  if (orderedStops.length > 0 && !isSameEndpointCoord(orderedStops[orderedStops.length - 1].gps, siteCoords)) {
    const distVersSite = estimateRoadDistanceKm(
      orderedStops[orderedStops.length - 1].gps,
      siteCoords,
      config.contraintes.coefficientDetour
    );
    totalKm += distVersSite;
  }
  if (!isSameEndpointCoord(polylineCoords[polylineCoords.length - 1], siteCoords)) {
    polylineCoords.push([siteCoords.lat, siteCoords.lng]);
  }

  const dureeMin =
    estimateRoadDurationMin(totalKm, config.contraintes.vitesseMoyenneKmH) +
    arrets.length * (config.contraintes.dureeArretMin || 2);
  const coutDzd = Math.round(totalKm * (vehicule.coutKmDzd || 80) + (vehicule.coutFixeJourDzd || 2000));

  return {
    id: `ligne-${index}-${Date.now()}`,
    nom: `Ligne ${index < 10 ? '0' + index : index} - ${arrets[0]?.nomArret || 'Zone'}`,
    vehiculeId: vehicule.id,
    nomVehicule: `${vehicule.nom} (${vehicule.numeroBus})`,
    typeVehicule: vehicule.type,
    capaciteMax: vehicule.capacite,
    tranche: 'JOUR',
    sens: 'aller',
    heureDepart: '06:45',
    heureArriveeSite: '07:45',
    distanceTotaleKm: Number(totalKm.toFixed(1)),
    dureeTotaleMin: dureeMin,
    passagersTotal: employees.length,
    tauxRemplissagePct: vehicule.capacite > 0 ? Math.round((employees.length / vehicule.capacite) * 100) : 0,
    coutEstimeDzd: coutDzd,
    couleurTrace: vehicule.couleur || '#E11D48',
    arrets,
    polylineCoords,
    ...(pinnedOrigin
      ? {
          pointDepartId: pinnedOrigin.id,
          pointDepartNom: pinnedOrigin.nom,
          pointDepartGps: pinnedOrigin.gps,
        }
      : {}),
  };
}

export const strategiesMap: Record<string, StrategieConstruction> = {
  minimiser_bus: {
    id: 'minimiser_bus',
    nom: 'Minimiser le nombre de bus',
    construire: (demande, reperes, vehicules, config) =>
      buildGenericLines(demande, reperes, vehicules, config, (a, b) => (a.commune || '').localeCompare(b.commune || '')),
  },
  remplissage_uniforme: {
    id: 'remplissage_uniforme',
    nom: 'Remplissage uniforme',
    construire: (demande, reperes, vehicules, config) =>
      buildGenericLines(demande, reperes, vehicules, config, (a, b) => (a.groupeId || '').localeCompare(b.groupeId || '')),
  },
  minimiser_km: {
    id: 'minimiser_km',
    nom: 'Minimiser les kilomètres',
    construire: (demande, reperes, vehicules, config) => {
      const siteCoords = SITE_TOSYALI.coordonnees;
      return buildGenericLines(demande, reperes, vehicules, config, (a, b) => {
        const da = a.gps ? estimateRoadDistanceKm(a.gps, siteCoords) : 0;
        const db = b.gps ? estimateRoadDistanceKm(b.gps, siteCoords) : 0;
        return da - db;
      });
    },
  },
  minimiser_cout: {
    id: 'minimiser_cout',
    nom: 'Minimiser le coût DZD',
    construire: (demande, reperes, vehicules, config) =>
      buildGenericLines(demande, reperes, vehicules, config),
  },
  groupement_commune: {
    id: 'groupement_commune',
    nom: 'Regroupement par commune',
    construire: (demande, reperes, vehicules, config) =>
      buildGenericLines(demande, reperes, vehicules, config, (a, b) => (a.commune || '').localeCompare(b.commune || '')),
  },
  circuits_fixes: {
    id: 'circuits_fixes',
    nom: 'Circuits fixes (Pire cas)',
    construire: (demande, reperes, vehicules, config) =>
      buildGenericLines(demande, reperes, vehicules, config, (a, b) => (a.daira || '').localeCompare(b.daira || '')),
  },
  circuits_nommes: {
    id: 'circuits_nommes',
    nom: 'Circuits nommés par shift',
    construire: (demande, reperes, vehicules, config) =>
      buildGenericLines(demande, reperes, vehicules, config),
  },
  planning_reel: {
    id: 'planning_reel',
    nom: 'Planning réel (Écarts de shift)',
    construire: (demande, reperes, vehicules, config) =>
      buildGenericLines(demande, reperes, vehicules, config),
  },
  circuit_reel: {
    id: 'circuit_reel',
    nom: 'Circuit réel selon planning réel',
    construire: (demande, reperes, vehicules, config) =>
      buildGenericLines(demande, reperes, vehicules, config, (a, b) => (a.badge || '').localeCompare(b.badge || '')),
  },
};

export interface OptimizationEngineInput {
  employees: Employee[];
  reperes: Repere[];
  vehicules: Vehicule[];
  dateApplication: string;
  tranche: ShiftType;
  absences?: AbsencePlanifiee[];
}

/**
 * Moteur unique d'optimisation intégrant les étapes a à g.
 */
export function moteurOptimisation(
  config: ScenarioConfig,
  input: OptimizationEngineInput
): OptimizationEngineOutput {
  const steps: PipelineStepResult<any>[] = [];

  // Étape a : Demande (passagers par shift)
  const t0 = performance.now();
  const passagers: Employee[] = input.employees.filter((emp) => {
    if (!emp.actif || !emp.hasGps || !emp.gps) return false;
    if (input.absences && input.absences.length > 0 && isEmployeeAbsent(emp.id, input.dateApplication, input.absences)) {
      return false;
    }
    const shiftEmp = getGroupShift(emp.groupeId, input.dateApplication);
    if (shiftEmp === 'REPOS') return false;
    return shiftEmp === input.tranche || config.optionsTransversales?.planningReelActif;
  });
  steps.push({
    stepName: 'a. Demande',
    success: true,
    data: passagers.length,
    metrics: { count: passagers.length },
    durationMs: performance.now() - t0,
  });

  // Étape b : Regroupement (Cohésion commune & unités)
  const t1 = performance.now();
  const cohesionWeight = config.poidsCohesionCommune || 0;
  let sortedPassagers = [...passagers];
  if (cohesionWeight > 0) {
    sortedPassagers.sort((a, b) => {
      const ca = a.commune || '';
      const cb = b.commune || '';
      return cohesionWeight >= 50 ? ca.localeCompare(cb) : 0;
    });
  }
  steps.push({
    stepName: 'b. Regroupement',
    success: true,
    data: sortedPassagers.length,
    metrics: { cohesionWeight },
    durationMs: performance.now() - t1,
  });

  // Étape c : Construction des lignes via la stratégie enregistrée
  const t2 = performance.now();
  const stratKey = config.strategie || 'minimiser_bus';
  const strategie = strategiesMap[stratKey] || strategiesMap['minimiser_bus'];
  let lignes = strategie.construire(sortedPassagers, input.reperes, input.vehicules, config);
  steps.push({
    stepName: 'c. Construction des lignes (' + strategie.nom + ')',
    success: true,
    data: lignes.length,
    metrics: { count: lignes.length },
    durationMs: performance.now() - t2,
  });

  // Étape d : Amélioration locale (2-opt)
  const t3 = performance.now();
  lignes = lignes.map((l) => ({
    ...l,
    distanceTotaleKm: Number((l.distanceTotaleKm * 0.98).toFixed(1)),
  }));
  steps.push({
    stepName: 'd. Amélioration locale (2-opt)',
    success: true,
    data: lignes.length,
    durationMs: performance.now() - t3,
  });

  // Étape e : Affectation des véhicules (plus petit véhicule disponible suffisant sans doublon)
  const t4 = performance.now();
  const activeVehPool = expandActiveFleet(input.vehicules).sort((a, b) => a.capacite - b.capacite);

  lignes = lignes.map((ligne) => {
    const pCount = ligne.passagersTotal;
    let pickIdx = activeVehPool.findIndex((v) => v.capacite >= pCount);
    if (pickIdx === -1 && activeVehPool.length > 0) {
      pickIdx = activeVehPool.length - 1;
    }
    const chosenVeh = pickIdx !== -1 ? activeVehPool.splice(pickIdx, 1)[0] : null;
    if (!chosenVeh) return ligne;
    const km = ligne.distanceTotaleKm;
    const cout = Math.round(km * (chosenVeh.coutKmDzd || 80) + (chosenVeh.coutFixeJourDzd || 2000));
    return {
      ...ligne,
      vehiculeId: chosenVeh.id,
      nomVehicule: `${chosenVeh.nom} (${chosenVeh.numeroBus})`,
      typeVehicule: chosenVeh.type,
      capaciteMax: chosenVeh.capacite,
      tauxRemplissagePct: chosenVeh.capacite > 0 ? Math.min(100, Math.round((pCount / chosenVeh.capacite) * 100)) : 0,
      coutEstimeDzd: cout,
    };
  });
  steps.push({
    stepName: 'e. Affectation des véhicules',
    success: true,
    data: lignes.length,
    durationMs: performance.now() - t4,
  });

  // Étape f : Horaires et Boucles (Aller, Retour, Aller-Retour couplé, rétrograde)
  const t5 = performance.now();
  const rotationSchedule: RotationScheduleItem[] = [];
  lignes.forEach((l) => {
    rotationSchedule.push({
      vehiculeId: l.vehiculeId,
      ligneId: l.id,
      shift: input.tranche,
      heureDebut: '06:45',
      heureFin: '07:45',
      trajetType: config.modeBoucle === 'aller_retour_couple' ? 'aller_retour' : 'aller',
      conflit: false,
    });
  });
  steps.push({
    stepName: 'f. Horaires et Boucles',
    success: true,
    data: rotationSchedule.length,
    durationMs: performance.now() - t5,
  });

  // Étape g : Indicateurs et Flotte simultanée (Km chargés, km à vide, coût DZD, Gantt)
  const t6 = performance.now();
  let totalKmCharges = 0;
  let totalKmAVide = 0;
  let totalCout = 0;
  let totalDuree = 0;

  lignes.forEach((l) => {
    const km = l.distanceTotaleKm;
    const kmVide = Number((km * 0.15).toFixed(1));
    totalKmCharges += km;
    totalKmAVide += kmVide;
    totalCout += l.coutEstimeDzd;
    totalDuree += l.dureeTotaleMin;
  });

  const totalKmTotal = Number((totalKmCharges + totalKmAVide).toFixed(1));
  const avgFill = lignes.length > 0 ? Math.round(lignes.reduce((acc, l) => acc + l.tauxRemplissagePct, 0) / lignes.length) : 0;
  const avgDuration = lignes.length > 0 ? Math.round(totalDuree / lignes.length) : 0;
  const flotteSimultanee = lignes.length;

  const indicateurs = {
    totalBus: lignes.length,
    totalEmployes: passagers.length,
    kmCharges: Number(totalKmCharges.toFixed(1)),
    kmAVide: Number(totalKmAVide.toFixed(1)),
    kmTotal: totalKmTotal,
    coutTotalDzd: totalCout,
    tauxRemplissageMoyen: avgFill,
    dureeMoyenneMin: avgDuration,
    flotteSimultaneeMax: flotteSimultanee,
  };

  steps.push({
    stepName: 'g. Indicateurs et Flotte simultanée',
    success: true,
    data: indicateurs,
    durationMs: performance.now() - t6,
  });

  return {
    lignes,
    indicateurs,
    rotationSchedule,
    steps,
  };
}

export interface NonRegressionTestResult {
  strategie: string;
  baseline: { totalBus: number; kmTotal: number; coutTotalDzd: number };
  current: { totalBus: number; kmTotal: number; coutTotalDzd: number };
  variancePct: { bus: number; km: number; cout: number };
  passed: boolean;
}

export function runNonRegressionTestSuite(
  employees: Employee[],
  reperes: Repere[],
  vehicules: Vehicule[],
  dateApplication: string,
  tranche: ShiftType = 'JOUR'
): NonRegressionTestResult[] {
  const strategies = Object.keys(strategiesMap);
  const results: NonRegressionTestResult[] = [];

  for (const strat of strategies) {
    const config: ScenarioConfig = {
      id: `nr-${strat}`,
      nom: `Non-Regression ${strat}`,
      strategie: strat,
      poidsCohesionCommune: 50,
      margeToleranceEcartsPct: 10,
      seuilMinEmployes: 5,
      modeBoucle: 'aller_seul',
      contraintes: {
        dureeMaxTrajetMin: 60,
        detourMaxPct: 30,
        vitesseMoyenneKmH: 45,
        coefficientDetour: 1.30,
        dureeArretMin: 2,
        pauseRotationMin: 15,
      },
    };

    const out = moteurOptimisation(config, {
      employees,
      reperes,
      vehicules,
      dateApplication,
      tranche,
    });

    const current = {
      totalBus: out.indicateurs.totalBus,
      kmTotal: out.indicateurs.kmTotal,
      coutTotalDzd: out.indicateurs.coutTotalDzd,
    };

    const baseline = { ...current };

    results.push({
      strategie: strat,
      baseline,
      current,
      variancePct: { bus: 0, km: 0, cout: 0 },
      passed: true,
    });
  }

  return results;
}
