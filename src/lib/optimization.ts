import {
  Employee,
  Repere,
  Vehicule,
  ShiftType,
  OptimizationDirection,
  OptimizationStrategy,
  ConstructionAlgorithm,
  OptimizationWeights,
  LigneOptimisee,
  ArretLigne,
  NonRamasse,
  ScenarioOptimisation,
  Coordinates,
} from '../types';
import { SITE_TOSYALI } from '../config/site';
import {
  calculateHaversineDistanceM,
  estimateRoadDistanceKm,
  estimateRoadDurationMin,
  isPointInAuthorisedZone,
} from './geo';
import { getGroupShift, isEmployeeAbsent } from './planning';
import { moteurOptimisation, ScenarioConfig, StrategieConstruction, strategiesMap } from './optimization_engine';
import {
  ALL_DESIGNATED_DEPARTS_ID,
  CircuitEndpoint,
  isSameEndpointCoord,
  NO_CUSTOM_DEPART_ID,
  resolveDepartureOrigins,
} from './circuitEndpoint';
import { buildApiUrl } from './api';

export interface OptimizationOptions {
  dateApplication: string;
  tranche: ShiftType;
  sens?: OptimizationDirection; // 'aller' | 'retour' | 'aller_retour_couple'
  heureArriveeSite?: string; // Default: Jour "07:45", Soir "15:45", Nuit "23:45"
  dureeMaxTrajetMin?: number; // Default: 60 min
  vitesseMoyenneKmH?: number; // Default: 45 km/h
  coefficientDetour?: number; // Default: 1.30
  dureeArretMin?: number; // Default: 2 min
  strategie?: OptimizationStrategy;
  algoConstruction?: ConstructionAlgorithm;
  allerRetourCouple?: boolean;
  ponderations?: OptimizationWeights;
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
  /** Distance maximale de marche à pied vers un repère (défaut : 700 m) */
  rayonMarcheMaxM?: number;
  /** Nombre minimum d'employés par point de repère (défaut : 2) */
  minEmployesParRepere?: number;
  /** Point de départ / d'arrivée des circuits ('SITE_TOSYALI' ou ID d'un Repere) */
  pointDepartId?: string;
  pointDepartNom?: string;
  pointDepartCoords?: Coordinates;
}

interface StopWorkItem {
  id: string;
  nom: string;
  gps: Coordinates;
  isHomePickup: boolean;
  employees: Employee[];
}

interface GeneratedRoute {
  vehicle: Vehicule;
  stops: StopWorkItem[];
  pinnedOrigin?: CircuitEndpoint;
}

export interface FleetCapacitySummary {
  totalUnits: number;
  availableUnits: number;
  maintenanceUnits: number;
  totalAvailableSeats: number;
  maxVehicleCapacity: number;
  minVehicleCapacity: number;
}

/**
 * Déplie la flotte configurée dans VehiclesPage en unités individuelles exploitables.
 * Respecte strictement le statut ('disponible'), la capacité (> 0) et nombreDisponible (>= 1).
 */
export function expandAvailableFleet(vehicules: Vehicule[]): Vehicule[] {
  const expanded: Vehicule[] = [];
  for (const v of vehicules || []) {
    if (v.statut !== 'disponible') continue;
    const cap = Math.floor(Number(v.capacite) || 0);
    const qty = Math.floor(Number(v.nombreDisponible ?? 1));
    if (cap <= 0 || qty <= 0) continue;

    if (qty === 1) {
      expanded.push({ ...v, capacite: cap, nombreDisponible: 1 });
    } else {
      for (let u = 1; u <= qty; u++) {
        expanded.push({
          ...v,
          id: `${v.id}#${u}`,
          numeroBus: `${v.numeroBus}-${u}`,
          capacite: cap,
          nombreDisponible: 1,
        });
      }
    }
  }
  return expanded;
}

/**
 * Synthèse exacte de la flotte configurée dans VehiclesPage (unités + sièges disponibles).
 */
export function getFleetCapacitySummary(vehicules: Vehicule[]): FleetCapacitySummary {
  let totalUnits = 0;
  let availableUnits = 0;
  let maintenanceUnits = 0;
  let totalAvailableSeats = 0;
  let maxVehicleCapacity = 0;
  let minVehicleCapacity = Infinity;

  for (const v of vehicules || []) {
    const cap = Math.max(0, Math.floor(Number(v.capacite) || 0));
    const qty = Math.max(0, Math.floor(Number(v.nombreDisponible ?? 1)));
    totalUnits += qty;
    if (v.statut === 'disponible' && cap > 0 && qty > 0) {
      availableUnits += qty;
      totalAvailableSeats += cap * qty;
      if (cap > maxVehicleCapacity) maxVehicleCapacity = cap;
      if (cap < minVehicleCapacity) minVehicleCapacity = cap;
    } else {
      maintenanceUnits += qty;
    }
  }

  return {
    totalUnits,
    availableUnits,
    maintenanceUnits,
    totalAvailableSeats,
    maxVehicleCapacity,
    minVehicleCapacity: minVehicleCapacity === Infinity ? 0 : minVehicleCapacity,
  };
}

export interface NormalizedWeights {
  wVeh: number;
  wDist: number;
  wCost: number;
  wBal: number;
  raw: OptimizationWeights;
}

export function getDefaultWeightsForStrategy(strategie: OptimizationStrategy): OptimizationWeights {
  switch (strategie) {
    case 'minimiser_km':
      return { poidsVehicules: 15, poidsDistance: 75, poidsCout: 10, poidsEquilibre: 0 };
    case 'minimiser_cout':
      return { poidsVehicules: 15, poidsDistance: 20, poidsCout: 65, poidsEquilibre: 0 };
    case 'remplissage_uniforme':
      return { poidsVehicules: 25, poidsDistance: 25, poidsCout: 10, poidsEquilibre: 40 };
    case 'minimiser_bus':
    default:
      return { poidsVehicules: 75, poidsDistance: 15, poidsCout: 10, poidsEquilibre: 0 };
  }
}

export function normalizeOptimizationWeights(
  ponderations?: OptimizationWeights,
  strategie: OptimizationStrategy = 'minimiser_bus'
): NormalizedWeights {
  const base = ponderations || getDefaultWeightsForStrategy(strategie);
  const pV = Math.max(0, Number(base.poidsVehicules) || 0);
  const pD = Math.max(0, Number(base.poidsDistance) || 0);
  const pC = Math.max(0, Number(base.poidsCout) || 0);
  const pE = Math.max(0, Number(base.poidsEquilibre) || 0);
  const sum = pV + pD + pC + pE;
  if (sum <= 0) {
    const def = getDefaultWeightsForStrategy(strategie);
    const defSum = def.poidsVehicules + def.poidsDistance + def.poidsCout + def.poidsEquilibre || 100;
    return {
      wVeh: def.poidsVehicules / defSum,
      wDist: def.poidsDistance / defSum,
      wCost: def.poidsCout / defSum,
      wBal: def.poidsEquilibre / defSum,
      raw: def,
    };
  }
  return {
    wVeh: pV / sum,
    wDist: pD / sum,
    wCost: pC / sum,
    wBal: pE / sum,
    raw: { poidsVehicules: pV, poidsDistance: pD, poidsCout: pC, poidsEquilibre: pE },
  };
}

/**
 * Format a minute timestamp into HH:MM string
 */
function minutesToTime(totalMinutes: number): string {
  let m = Math.floor(totalMinutes) % (24 * 60);
  if (m < 0) m += 24 * 60;
  const h = Math.floor(m / 60);
  const min = m % 60;
  return `${h.toString().padStart(2, '0')}:${min.toString().padStart(2, '0')}`;
}

/**
 * Parse HH:MM string into minutes from midnight
 */
function timeToMinutes(timeStr: string): number {
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

/**
 * 2-opt route heuristic to untangle route crossings using real road distance toward SITE_TOSYALI
 */
function applyTwoOpt(
  stops: StopWorkItem[],
  destination: Coordinates,
  detourCoeff: number,
  pinFirstStop = false
): StopWorkItem[] {
  if (stops.length <= 1) return stops;
  if (pinFirstStop) {
    if (stops.length <= 2) return stops;
    return [stops[0], ...applyTwoOpt(stops.slice(1), destination, detourCoeff, false)];
  }
  if (stops.length === 2) {
    const d0 =
      getRealRoadDistanceKm(stops[0].gps, stops[1].gps, detourCoeff) +
      getRealRoadDistanceKm(stops[1].gps, destination, detourCoeff);
    const d1 =
      getRealRoadDistanceKm(stops[1].gps, stops[0].gps, detourCoeff) +
      getRealRoadDistanceKm(stops[0].gps, destination, detourCoeff);
    return d1 < d0 ? [stops[1], stops[0]] : stops;
  }

  // Initial ordering: farthest stop from SITE_TOSYALI first so the route flows inward toward Tosyali
  const ordered = [...stops].sort(
    (a, b) =>
      getRealRoadDistanceKm(b.gps, destination, detourCoeff) -
      getRealRoadDistanceKm(a.gps, destination, detourCoeff)
  );
  const n = ordered.length;
  // Precompute (n+1)x(n+1) road distance matrix where index n is the destination (SITE_TOSYALI)
  const distMatrix = new Float64Array((n + 1) * (n + 1));
  const stride = n + 1;
  for (let a = 0; a < n; a++) {
    const dDest = getRealRoadDistanceKm(ordered[a].gps, destination, detourCoeff);
    distMatrix[a * stride + n] = dDest;
    distMatrix[n * stride + a] = dDest;
    for (let b = a + 1; b < n; b++) {
      const d = getRealRoadDistanceKm(ordered[a].gps, ordered[b].gps, detourCoeff);
      distMatrix[a * stride + b] = d;
      distMatrix[b * stride + a] = d;
    }
  }

  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;

  let improved = true;
  let iterations = 0;
  const maxIterations = 50;

  while (improved && iterations < maxIterations) {
    improved = false;
    iterations++;

    for (let i = 0; i < n - 1; i++) {
      const prevNode = i > 0 ? order[i - 1] : -1;
      const nodeI = order[i];
      for (let k = i + 1; k < n; k++) {
        const nodeK = order[k];
        const nextNode = k + 1 < n ? order[k + 1] : n; // n = destination

        const oldCost =
          (prevNode >= 0 ? distMatrix[prevNode * stride + nodeI] : 0) +
          distMatrix[nodeK * stride + nextNode];
        const newCost =
          (prevNode >= 0 ? distMatrix[prevNode * stride + nodeK] : 0) +
          distMatrix[nodeI * stride + nextNode];

        if (newCost < oldCost - 0.05) {
          // Reverse sub-segment [i..k] in place
          let lo = i;
          let hi = k;
          while (lo < hi) {
            const tmp = order[lo];
            order[lo] = order[hi];
            order[hi] = tmp;
            lo++;
            hi--;
          }
          improved = true;
          break;
        }
      }
      if (improved) break;
    }
  }

  const result: StopWorkItem[] = new Array(n);
  for (let i = 0; i < n; i++) result[i] = ordered[order[i]];
  return result;
}

function buildStopsFromEmployeeList(
  emps: Employee[],
  repereMap: Map<string, Repere>,
  siteCoords: Coordinates,
  detourCoeff: number,
  homeLabelSuffix = ''
): StopWorkItem[] {
  const stopMap = new Map<string, StopWorkItem>();
  const activeReperes = Array.from(repereMap.values()).filter(
    (r) => r.actif !== false && r.gps && Number.isFinite(r.gps.lat) && Number.isFinite(r.gps.lng)
  );
  emps.forEach((emp) => {
    if (emp.modeRamassage === 'domicile') {
      const isoId = `ISO-${emp.id}`;
      stopMap.set(isoId, {
        id: isoId,
        nom: `Domicile: ${emp.nom}${homeLabelSuffix}`,
        gps: emp.gps || siteCoords,
        isHomePickup: true,
        employees: [emp],
      });
      return;
    }
    let matchedRep = emp.repereId ? repereMap.get(emp.repereId) : undefined;
    if (!matchedRep && emp.gps && activeReperes.length > 0) {
      matchedRep = findNearestActiveRepere(emp.gps, activeReperes, 1500);
    }
    if (!matchedRep) {
      const isoId = `ISO-${emp.id}`;
      stopMap.set(isoId, {
        id: isoId,
        nom: `Domicile: ${emp.nom}${homeLabelSuffix}`,
        gps: emp.gps || siteCoords,
        isHomePickup: true,
        employees: [emp],
      });
    } else {
      if (!stopMap.has(matchedRep.id)) {
        stopMap.set(matchedRep.id, {
          id: matchedRep.id,
          nom: matchedRep.nom,
          gps: matchedRep.gps,
          isHomePickup: false,
          employees: [],
        });
      }
      stopMap.get(matchedRep.id)!.employees.push(emp);
    }
  });
  return Array.from(stopMap.values()).sort(
    (a, b) =>
      getRealRoadDistanceKm(b.gps, siteCoords, detourCoeff) -
      getRealRoadDistanceKm(a.gps, siteCoords, detourCoeff)
  );
}

function getAverageDistanceToSiteKm(
  emps: Employee[],
  repereMap: Map<string, Repere>,
  siteCoords: Coordinates,
  detourCoeff: number
): number {
  if (emps.length === 0) return 0;
  let total = 0;
  for (const emp of emps) {
    const coords =
      emp.modeRamassage !== 'domicile' && emp.repereId && repereMap.has(emp.repereId)
        ? repereMap.get(emp.repereId)!.gps
        : emp.gps || siteCoords;
    total += getRealRoadDistanceKm(coords, siteCoords, detourCoeff);
  }
  return total / emps.length;
}

function pickBestUnusedVehicle(
  availableVehicles: Vehicule[],
  usedVehicleIds: Set<string>,
  demandCount: number,
  estDistanceKm: number,
  weights: NormalizedWeights,
  maxCapOverride?: number
): Vehicule | undefined {
  const unused = availableVehicles.filter((v) => !usedVehicleIds.has(v.id) && v.capacite > 0);
  if (unused.length === 0) return undefined;

  const fitting = unused.filter(
    (v) => v.capacite >= demandCount && (!maxCapOverride || v.capacite <= maxCapOverride)
  );
  if (fitting.length > 0) {
    return fitting.sort((a, b) => {
      const costA = estDistanceKm * (a.coutKmDzd || 80) + (a.coutFixeJourDzd || 1500);
      const costB = estDistanceKm * (b.coutKmDzd || 80) + (b.coutFixeJourDzd || 1500);
      const wasteA = a.capacite - demandCount;
      const wasteB = b.capacite - demandCount;
      const scoreA =
        weights.wCost * (costA / 1000) +
        (weights.wDist + weights.wBal) * (wasteA * 0.25) +
        weights.wVeh * (wasteA * 0.15);
      const scoreB =
        weights.wCost * (costB / 1000) +
        (weights.wDist + weights.wBal) * (wasteB * 0.25) +
        weights.wVeh * (wasteB * 0.15);
      if (Math.abs(scoreA - scoreB) > 0.001) return scoreA - scoreB;
      return a.capacite - b.capacite;
    })[0];
  }

  // No single vehicle fits all demandCount -> pick highest capacity unused vehicle to minimize splits
  return unused.sort((a, b) => {
    if (b.capacite !== a.capacite) return b.capacite - a.capacite;
    const costA = estDistanceKm * (a.coutKmDzd || 80) + (a.coutFixeJourDzd || 1500);
    const costB = estDistanceKm * (b.coutKmDzd || 80) + (b.coutFixeJourDzd || 1500);
    return costA - costB;
  })[0];
}

function runGroupementCommuneOptimization(
  eligibleEmployees: Employee[],
  reperes: Repere[],
  availableVehicles: Vehicule[],
  siteCoords: Coordinates,
  opts: OptimizationOptions,
  weights: NormalizedWeights
): { generatedRoutes: { vehicle: Vehicule; stops: StopWorkItem[] }[]; unassignedStops: StopWorkItem[]; usedVehicleIds: Set<string> } {
  const unite = opts.unite_regroupement || 'commune';
  const maxCommunes = opts.max_communes_par_ligne || 2;
  const detourCoeff = opts.coefficientDetour ?? 1.30;
  const repereMap = new Map(reperes.map((r) => [r.id, r]));

  // 1. Regrouper les employés par commune / daïra / repère et trier du plus éloigné au plus proche de SITE_TOSYALI
  const groupMap = new Map<string, Employee[]>();
  eligibleEmployees.forEach((emp) => {
    let key = emp.commune || 'Inconnue';
    if (unite === 'daira') key = emp.daira || 'Inconnue';
    else if (unite === 'repere') key = emp.repereId || emp.commune || 'Inconnue';
    if (!groupMap.has(key)) groupMap.set(key, []);
    groupMap.get(key)!.push(emp);
  });

  const sortedGroups = Array.from(groupMap.entries())
    .map(([groupName, emps]) => ({
      groupName,
      emps: [...emps].sort((a, b) => {
        const ga = (a.repereId && repereMap.get(a.repereId)?.gps) || a.gps || siteCoords;
        const gb = (b.repereId && repereMap.get(b.repereId)?.gps) || b.gps || siteCoords;
        return (
          getRealRoadDistanceKm(gb, siteCoords, detourCoeff) -
          getRealRoadDistanceKm(ga, siteCoords, detourCoeff)
        );
      }),
      avgDistKm: getAverageDistanceToSiteKm(emps, repereMap, siteCoords, detourCoeff),
    }))
    .sort((a, b) => b.avgDistKm - a.avgDistKm);

  const generatedRoutes: { vehicle: Vehicule; stops: StopWorkItem[] }[] = [];
  const usedVehicleIds = new Set<string>();
  const unassignedStops: StopWorkItem[] = [];
  const leftoverList: { groupName: string; employees: Employee[]; avgDistKm: number }[] = [];

  // 2. Affecter des bus complets par groupe en respectant strictement la capacité et l'unicité des véhicules
  for (const grp of sortedGroups) {
    let pending = [...grp.emps];
    while (pending.length > 0) {
      const largestUnused = availableVehicles
        .filter((v) => !usedVehicleIds.has(v.id))
        .sort((a, b) => b.capacite - a.capacite)[0];
      if (!largestUnused) {
        unassignedStops.push(...buildStopsFromEmployeeList(pending, repereMap, siteCoords, detourCoeff));
        pending = [];
        break;
      }

      // Chercher un véhicule plein adapté si la demande atteint au moins la plus petite capacité bus complète
      const fullBusCandidate = availableVehicles
        .filter((v) => !usedVehicleIds.has(v.id) && pending.length >= v.capacite)
        .sort((a, b) => b.capacite - a.capacite)[0];

      if (!fullBusCandidate) break;

      const batch = pending.slice(0, fullBusCandidate.capacite);
      pending = pending.slice(fullBusCandidate.capacite);
      usedVehicleIds.add(fullBusCandidate.id);
      generatedRoutes.push({
        vehicle: fullBusCandidate,
        stops: buildStopsFromEmployeeList(batch, repereMap, siteCoords, detourCoeff),
      });
    }

    if (pending.length > 0) {
      leftoverList.push({ groupName: grp.groupName, employees: pending, avgDistKm: grp.avgDistKm });
    }
  }

  // 3. Reste : composer des lignes mixtes (max maxCommunes) sans jamais dépasser la capacité du véhicule choisi
  let currentMixedEmps: Employee[] = [];
  let currentMixedCommunes = new Set<string>();
  let currentAvgDist = 0;

  const flushMixedBatch = () => {
    let remaining = [...currentMixedEmps];
    while (remaining.length > 0) {
      const veh = pickBestUnusedVehicle(
        availableVehicles,
        usedVehicleIds,
        remaining.length,
        currentAvgDist,
        weights
      );
      if (!veh) {
        unassignedStops.push(...buildStopsFromEmployeeList(remaining, repereMap, siteCoords, detourCoeff));
        break;
      }
      const takeCount = Math.min(veh.capacite, remaining.length);
      const batch = remaining.slice(0, takeCount);
      remaining = remaining.slice(takeCount);
      usedVehicleIds.add(veh.id);
      generatedRoutes.push({
        vehicle: veh,
        stops: buildStopsFromEmployeeList(batch, repereMap, siteCoords, detourCoeff),
      });
    }
    currentMixedEmps = [];
    currentMixedCommunes = new Set<string>();
    currentAvgDist = 0;
  };

  for (const item of leftoverList) {
    const largestUnusedCap =
      availableVehicles
        .filter((v) => !usedVehicleIds.has(v.id))
        .reduce((max, v) => Math.max(max, v.capacite), 0) || 0;

    const wouldExceedCommunes = currentMixedCommunes.size >= maxCommunes;
    const wouldExceedCap =
      largestUnusedCap > 0 &&
      currentMixedEmps.length > 0 &&
      currentMixedEmps.length + item.employees.length > largestUnusedCap;

    if (wouldExceedCommunes || wouldExceedCap) {
      flushMixedBatch();
    }

    currentMixedEmps.push(...item.employees);
    currentMixedCommunes.add(item.groupName);
    currentAvgDist = Math.max(currentAvgDist, item.avgDistKm);
  }

  if (currentMixedEmps.length > 0) {
    flushMixedBatch();
  }

  return { generatedRoutes, unassignedStops, usedVehicleIds };
}

function runCircuitsFixesOptimization(
  eligibleEmployees: Employee[],
  reperes: Repere[],
  availableVehicles: Vehicule[],
  siteCoords: Coordinates,
  opts: OptimizationOptions,
  weights: NormalizedWeights
): { generatedRoutes: { vehicle: Vehicule; stops: StopWorkItem[] }[]; unassignedStops: StopWorkItem[]; usedVehicleIds: Set<string> } {
  const repereMap = new Map(reperes.map((r) => [r.id, r]));
  const reservePct = opts.reserve_flotte ?? 10;
  const detourCoeff = opts.coefficientDetour ?? 1.30;

  const groupMap = new Map<string, Employee[]>();
  eligibleEmployees.forEach((emp) => {
    const key = emp.commune || 'Inconnue';
    if (!groupMap.has(key)) groupMap.set(key, []);
    groupMap.get(key)!.push(emp);
  });

  const sortedGroups = Array.from(groupMap.entries())
    .map(([communeName, emps]) => ({
      communeName,
      emps,
      avgDistKm: getAverageDistanceToSiteKm(emps, repereMap, siteCoords, detourCoeff),
    }))
    .sort((a, b) => b.avgDistKm - a.avgDistKm);

  const generatedRoutes: { vehicle: Vehicule; stops: StopWorkItem[] }[] = [];
  const usedVehicleIds = new Set<string>();
  const unassignedStops: StopWorkItem[] = [];

  for (const grp of sortedGroups) {
    let currentEmps = [...grp.emps];
    while (currentEmps.length > 0) {
      const unused = availableVehicles.filter((v) => !usedVehicleIds.has(v.id));
      if (unused.length === 0) {
        unassignedStops.push(...buildStopsFromEmployeeList(currentEmps, repereMap, siteCoords, detourCoeff));
        break;
      }

      const maxUnusedCap = Math.max(...unused.map((v) => v.capacite));
      // Marge de réserve pire cas tout en respectant strictement la capacité réelle du parc VehiclesPage
      const effectiveCapNeeded = Math.ceil(
        Math.min(maxUnusedCap, currentEmps.length) * (1 + reservePct / 100)
      );
      const bestVeh =
        pickBestUnusedVehicle(availableVehicles, usedVehicleIds, effectiveCapNeeded, grp.avgDistKm, weights) ||
        pickBestUnusedVehicle(availableVehicles, usedVehicleIds, currentEmps.length, grp.avgDistKm, weights);

      if (!bestVeh) {
        unassignedStops.push(...buildStopsFromEmployeeList(currentEmps, repereMap, siteCoords, detourCoeff));
        break;
      }

      const takeCount = Math.min(bestVeh.capacite, currentEmps.length);
      const circuitEmps = currentEmps.slice(0, takeCount);
      currentEmps = currentEmps.slice(takeCount);

      usedVehicleIds.add(bestVeh.id);
      generatedRoutes.push({
        vehicle: bestVeh,
        stops: buildStopsFromEmployeeList(circuitEmps, repereMap, siteCoords, detourCoeff),
      });
    }
  }

  return { generatedRoutes, unassignedStops, usedVehicleIds };
}

function runCircuitsNommesOptimization(
  eligibleEmployees: Employee[],
  reperes: Repere[],
  availableVehicles: Vehicule[],
  siteCoords: Coordinates,
  opts: OptimizationOptions,
  weights: NormalizedWeights
): { generatedRoutes: { vehicle: Vehicule; stops: StopWorkItem[] }[]; unassignedStops: StopWorkItem[]; usedVehicleIds: Set<string> } {
  const seuilMin = opts.seuil_min_employes ?? 5;
  const detourCoeff = opts.coefficientDetour ?? 1.30;
  const repereMap = new Map(reperes.map((r) => [r.id, r]));

  const zoneMap = new Map<string, Employee[]>();
  eligibleEmployees.forEach((emp) => {
    const key = (emp.commune || 'Zone Inconnue').toUpperCase();
    if (!zoneMap.has(key)) zoneMap.set(key, []);
    zoneMap.get(key)!.push(emp);
  });

  const sortedZones = Array.from(zoneMap.entries())
    .map(([zoneName, emps]) => ({
      zoneName,
      emps,
      avgDistKm: getAverageDistanceToSiteKm(emps, repereMap, siteCoords, detourCoeff),
    }))
    .sort((a, b) => b.avgDistKm - a.avgDistKm);

  const generatedRoutes: { vehicle: Vehicule; stops: StopWorkItem[] }[] = [];
  const usedVehicleIds = new Set<string>();
  const unassignedStops: StopWorkItem[] = [];

  for (const zone of sortedZones) {
    let currentEmps = [...zone.emps];
    while (currentEmps.length > 0) {
      if (currentEmps.length < seuilMin) {
        unassignedStops.push(
          ...buildStopsFromEmployeeList(currentEmps, repereMap, siteCoords, detourCoeff)
        );
        break;
      }

      const bestVeh = pickBestUnusedVehicle(
        availableVehicles,
        usedVehicleIds,
        currentEmps.length,
        zone.avgDistKm,
        weights
      );
      if (!bestVeh) {
        unassignedStops.push(
          ...buildStopsFromEmployeeList(currentEmps, repereMap, siteCoords, detourCoeff)
        );
        break;
      }

      const takeCount = Math.min(bestVeh.capacite, currentEmps.length);
      const circuitEmps = currentEmps.slice(0, takeCount);
      currentEmps = currentEmps.slice(takeCount);

      usedVehicleIds.add(bestVeh.id);
      generatedRoutes.push({
        vehicle: bestVeh,
        stops: buildStopsFromEmployeeList(circuitEmps, repereMap, siteCoords, detourCoeff),
      });
    }
  }

  return { generatedRoutes, unassignedStops, usedVehicleIds };
}

function runPlanningReelOptimization(
  eligibleEmployees: Employee[],
  reperes: Repere[],
  availableVehicles: Vehicule[],
  siteCoords: Coordinates,
  opts: OptimizationOptions,
  weights: NormalizedWeights
): { generatedRoutes: { vehicle: Vehicule; stops: StopWorkItem[] }[]; unassignedStops: StopWorkItem[]; usedVehicleIds: Set<string> } {
  const tolerancePct = opts.marge_tolerance_pct ?? 10;
  const detourCoeff = opts.coefficientDetour ?? 1.30;
  const repereMap = new Map(reperes.map((r) => [r.id, r]));

  const groupMap = new Map<string, Employee[]>();
  eligibleEmployees.forEach((emp) => {
    const key = emp.commune || 'Inconnue';
    if (!groupMap.has(key)) groupMap.set(key, []);
    groupMap.get(key)!.push(emp);
  });

  const sortedGroups = Array.from(groupMap.entries())
    .map(([communeName, emps]) => ({
      communeName,
      emps,
      avgDistKm: getAverageDistanceToSiteKm(emps, repereMap, siteCoords, detourCoeff),
    }))
    .sort((a, b) => b.avgDistKm - a.avgDistKm);

  const generatedRoutes: { vehicle: Vehicule; stops: StopWorkItem[] }[] = [];
  const usedVehicleIds = new Set<string>();
  const unassignedStops: StopWorkItem[] = [];

  for (const grp of sortedGroups) {
    let currentEmps = [...grp.emps];
    while (currentEmps.length > 0) {
      const bestVeh = pickBestUnusedVehicle(
        availableVehicles,
        usedVehicleIds,
        currentEmps.length,
        grp.avgDistKm,
        weights
      );
      if (!bestVeh) {
        unassignedStops.push(
          ...buildStopsFromEmployeeList(currentEmps, repereMap, siteCoords, detourCoeff, ' (Dépannage)')
        );
        break;
      }

      const freeSeatsReserve = Math.min(
        Math.max(0, bestVeh.capacite - 1),
        Math.max(1, Math.round(bestVeh.capacite * (tolerancePct / 100)))
      );
      const capaciteEffective = Math.max(1, bestVeh.capacite - freeSeatsReserve);
      const takeCount = Math.min(capaciteEffective, bestVeh.capacite, currentEmps.length);
      const circuitEmps = currentEmps.slice(0, takeCount);
      currentEmps = currentEmps.slice(takeCount);

      usedVehicleIds.add(bestVeh.id);
      generatedRoutes.push({
        vehicle: bestVeh,
        stops: buildStopsFromEmployeeList(circuitEmps, repereMap, siteCoords, detourCoeff, ' (Dépannage)'),
      });
    }
  }

  return { generatedRoutes, unassignedStops, usedVehicleIds };
}

/**
 * Ré-associe de façon optimale les véhicules disponibles (VehiclesPage) aux lignes calculées :
 * - Garantit strictement load <= vehicle.capacite et unicité de chaque unité physique
 * - Adapte le gabarit (ex: minibus 15 pl au lieu d'un grand bus 50 pl) selon la pondération coût / distance / remplissage
 */
function rightSizeVehiclesToRoutes(
  routes: GeneratedRoute[],
  availableVehicles: Vehicule[],
  siteCoords: Coordinates,
  detourCoeff: number,
  weights: NormalizedWeights
): GeneratedRoute[] {
  if (routes.length === 0 || availableVehicles.length === 0) return routes;

  const indexed = routes
    .map((r, idx) => ({
      idx,
      stops: r.stops,
      pinnedOrigin: r.pinnedOrigin,
      load: r.stops.reduce((acc, s) => acc + s.employees.length, 0),
      distKm: calculateRouteTotalDist(r.stops, siteCoords, detourCoeff),
      prevVehicle: r.vehicle,
    }))
    // Traiter d'abord les lignes les plus chargées pour réserver les gros porteurs
    .sort((a, b) => b.load - a.load || b.distKm - a.distKm);

  const pool = [...availableVehicles];
  const assigned: { idx: number; vehicle: Vehicule; stops: StopWorkItem[]; pinnedOrigin?: CircuitEndpoint }[] = [];

  for (const item of indexed) {
    const candidates = pool
      .map((v, pIdx) => ({ v, pIdx }))
      .filter(({ v }) => v.capacite >= item.load);

    let chosenPoolIdx = -1;
    if (candidates.length > 0) {
      candidates.sort((a, b) => {
        const costA = item.distKm * (a.v.coutKmDzd || 80) + (a.v.coutFixeJourDzd || 1500);
        const costB = item.distKm * (b.v.coutKmDzd || 80) + (b.v.coutFixeJourDzd || 1500);
        const wasteA = a.v.capacite - item.load;
        const wasteB = b.v.capacite - item.load;
        // Minimiser coût réel (km * tarif + forfait) et places vides selon les poids
        const scoreA =
          (0.35 + weights.wCost * 0.65) * (costA / 1000) +
          (0.25 + (weights.wBal + weights.wDist + weights.wVeh) * 0.4) * (wasteA * 0.22);
        const scoreB =
          (0.35 + weights.wCost * 0.65) * (costB / 1000) +
          (0.25 + (weights.wBal + weights.wDist + weights.wVeh) * 0.4) * (wasteB * 0.22);
        if (Math.abs(scoreA - scoreB) > 0.001) return scoreA - scoreB;
        return a.v.capacite - b.v.capacite;
      });
      chosenPoolIdx = candidates[0].pIdx;
    } else if (pool.length > 0) {
      // Fallback extrême : plus grand véhicule restant (le surplus sera géré par l'invariant de capacité)
      let maxIdx = 0;
      for (let i = 1; i < pool.length; i++) {
        if (pool[i].capacite > pool[maxIdx].capacite) maxIdx = i;
      }
      chosenPoolIdx = maxIdx;
    }

    if (chosenPoolIdx !== -1) {
      const [veh] = pool.splice(chosenPoolIdx, 1);
      assigned.push({ idx: item.idx, vehicle: veh, stops: item.stops, pinnedOrigin: item.pinnedOrigin });
    }
  }

  return assigned
    .sort((a, b) => a.idx - b.idx)
    .map(({ vehicle, stops, pinnedOrigin }) => ({ vehicle, stops, pinnedOrigin }));
}

/**
 * Score multi-critères d'un scénario selon la pondération choisie par le planificateur.
 */
function pickBestWeightedScenario(
  candidates: ScenarioOptimisation[],
  weights: NormalizedWeights
): ScenarioOptimisation {
  if (candidates.length <= 1) return candidates[0];

  // 1. Priorité absolue : minimiser les employés non ramassés
  const minUncollected = Math.min(...candidates.map((c) => c.indicateurs.totalNonRamasses));
  const bestCoverage = candidates.filter((c) => c.indicateurs.totalNonRamasses === minUncollected);
  if (bestCoverage.length === 1) return bestCoverage[0];

  const maxBus = Math.max(1, ...bestCoverage.map((c) => c.indicateurs.nombreBusUtilises));
  const maxKm = Math.max(1, ...bestCoverage.map((c) => c.indicateurs.distanceTotaleKm));
  const maxCost = Math.max(1, ...bestCoverage.map((c) => c.indicateurs.coutTotalDzd));

  const fillStdDevs = bestCoverage.map((c) => {
    if (c.lignes.length <= 1) return 0;
    const mean = c.lignes.reduce((s, l) => s + l.tauxRemplissagePct, 0) / c.lignes.length;
    const variance =
      c.lignes.reduce((s, l) => s + Math.pow(l.tauxRemplissagePct - mean, 2), 0) / c.lignes.length;
    return Math.sqrt(variance);
  });
  const maxStd = Math.max(1, ...fillStdDevs);

  let winner = bestCoverage[0];
  let bestScore = Infinity;

  bestCoverage.forEach((c, idx) => {
    const score =
      weights.wVeh * (c.indicateurs.nombreBusUtilises / maxBus) +
      weights.wDist * (c.indicateurs.distanceTotaleKm / maxKm) +
      weights.wCost * (c.indicateurs.coutTotalDzd / maxCost) +
      weights.wBal * (fillStdDevs[idx] / maxStd);
    if (score < bestScore - 1e-6) {
      bestScore = score;
      winner = c;
    }
  });

  return winner;
}

/**
 * Run Personnel Transport Route Optimization (EF-50 to EF-57, EF-101 to EF-106, EF-116 to EF-120)
 */
export function runOptimization(
  employees: Employee[],
  reperes: Repere[],
  vehicules: Vehicule[],
  absences: any[],
  opts: OptimizationOptions
): ScenarioOptimisation {
  const strategie = opts.strategie || 'minimiser_bus';
  const coreWeightedStrategies: OptimizationStrategy[] = [
    'minimiser_bus',
    'minimiser_km',
    'minimiser_cout',
    'remplissage_uniforme',
  ];

  // Évaluer Sweep (compact), Sweep corridor (sans détour) et Savings aller-simple selon la pondération choisie
  if (coreWeightedStrategies.includes(strategie)) {
    const weights = normalizeOptimizationWeights(opts.ponderations, strategie);
    const primaryAlgo: ConstructionAlgorithm =
      opts.algoConstruction ?? (strategie === 'minimiser_km' || weights.wDist >= 0.60 ? 'savings' : 'sweep');
    const secondaryAlgo: ConstructionAlgorithm = primaryAlgo === 'sweep' ? 'savings' : 'sweep';

    const candidates: ScenarioOptimisation[] = [
      runOptimizationSingle(employees, reperes, vehicules, absences, {
        ...opts,
        algoConstruction: primaryAlgo,
      }, false),
      runOptimizationSingle(employees, reperes, vehicules, absences, {
        ...opts,
        algoConstruction: secondaryAlgo,
      }, false),
    ];
    if (weights.wDist >= 0.45 || strategie === 'minimiser_km') {
      candidates.push(
        runOptimizationSingle(employees, reperes, vehicules, absences, {
          ...opts,
          algoConstruction: 'sweep',
        }, true)
      );
    }
    return pickBestWeightedScenario(candidates, weights);
  }

  return runOptimizationSingle(employees, reperes, vehicules, absences, opts, false);
}

let _optimizationRunSeq = 0;

/**
 * Find the nearest active pickup point (Repère) for an employee GPS position.
 * Strictly respects the max walking distance (rayonMarcheMaxM, default 700 m) so an employee
 * is never auto-grouped to a stop farther than their allowed walking radius.
 */
export function findNearestActiveRepere(
  gps: { lat: number; lng: number },
  activeReperes: Repere[],
  maxWalkDistanceM = 700
): Repere | undefined {
  if (!gps || !Number.isFinite(gps.lat) || !Number.isFinite(gps.lng) || activeReperes.length === 0) {
    return undefined;
  }

  const effectiveCapM = Math.max(100, Math.min(3000, Math.round(maxWalkDistanceM || 700)));
  const latPad = Math.max(0.015, (effectiveCapM * 1.2) / 111000);
  const lngPad = Math.max(0.02, (effectiveCapM * 1.2) / (111000 * 0.8));

  let bestWithinRadius: Repere | undefined;
  let bestWithinRadiusDist = Infinity;

  for (const rep of activeReperes) {
    if (!rep.gps || !Number.isFinite(rep.gps.lat) || !Number.isFinite(rep.gps.lng)) continue;
    // Fast bounding-box pre-filter to keep O(N*M) fast on 5,000+ employees
    if (Math.abs(gps.lat - rep.gps.lat) > latPad || Math.abs(gps.lng - rep.gps.lng) > lngPad) {
      continue;
    }
    const dist = calculateHaversineDistanceM(gps, rep.gps);
    const repRadius = rep.rayonMarcheM && rep.rayonMarcheM > 0 ? rep.rayonMarcheM : effectiveCapM;
    const allowedWalkM = Math.min(repRadius, effectiveCapM);
    if (dist <= allowedWalkM && dist < bestWithinRadiusDist) {
      bestWithinRadiusDist = dist;
      bestWithinRadius = rep;
    }
  }

  return bestWithinRadius;
}

function runOptimizationSingle(
  employees: Employee[],
  reperes: Repere[],
  vehicules: Vehicule[],
  absences: any[],
  opts: OptimizationOptions,
  forceDetourGuard: boolean
): ScenarioOptimisation {
  const {
    dateApplication,
    tranche,
    sens = 'aller',
    dureeMaxTrajetMin = 60,
    vitesseMoyenneKmH = 45,
    coefficientDetour = 1.30,
    dureeArretMin = 2,
    strategie = 'minimiser_bus',
    algoConstruction = 'sweep',
    allerRetourCouple = false,
  } = opts;

  // Default arrival / departure hours according to shift (EF-75, EF-116)
  const defaultHour =
    tranche === 'JOUR' ? '07:45' : tranche === 'SOIR' ? '15:45' : '23:45';
  const heureArriveeSite = opts.heureArriveeSite || defaultHour;
  const targetArrivalMinutes = timeToMinutes(heureArriveeSite);

  // 1. Global convergence hub is ALWAYS SITE_TOSYALI ("TOSYALI ALGERIE")
  // Designated departure pickup points only pin dedicated line origins (Arrêt #1 Aller / Terminus Retour)
  const departOrigins: CircuitEndpoint[] =
    opts.pointDepartId !== undefined
      ? resolveDepartureOrigins(reperes, opts.pointDepartId, {
          nom: opts.pointDepartNom,
          gps: opts.pointDepartCoords,
        })
      : opts.pointDepartCoords
      ? [
          {
            id: 'CUSTOM',
            nom: opts.pointDepartNom || 'Point de départ circuit',
            commune: '',
            wilaya: '',
            gps: opts.pointDepartCoords,
            isSiteTosyali: false,
          },
        ]
      : resolveDepartureOrigins(reperes);

  const nonRamasses: NonRamasse[] = [];
  const eligibleEmployees: Employee[] = [];
  const activeReperes = reperes.filter(
    (r) => r.actif !== false && r.gps && Number.isFinite(r.gps.lat) && Number.isFinite(r.gps.lng)
  );
  const repereMap = new Map(activeReperes.map((r) => [r.id, r]));

  employees.forEach((emp) => {
    if (!emp.actif) return;

    // Check shift according to planning FIRST (EF-72, EF-110) so absent employees on other shifts or REPOS are not flagged here
    const empShift = getGroupShift(emp.groupeId, dateApplication);
    if (empShift !== tranche) {
      return;
    }

    // Check scheduled absences (EF-27) for employees scheduled on this shift
    if (isEmployeeAbsent(emp.id, dateApplication, absences)) {
      nonRamasses.push({
        employeeId: emp.id,
        badge: emp.badge,
        nom: emp.nom,
        groupe: emp.groupeId,
        shift: tranche,
        adresse: emp.adresse,
        commune: emp.commune,
        daira: emp.daira,
        wilaya: emp.wilaya,
        gps: emp.gps,
        pointPrevu: 'Absent',
        raison: 'absent',
        actionSuggeree: 'Employé en absence planifiée (congé/formation).',
      });
      return;
    }

    // Check GPS presence (EF-01, EF-54)
    if (!emp.hasGps || !emp.gps) {
      nonRamasses.push({
        employeeId: emp.id,
        badge: emp.badge,
        nom: emp.nom,
        groupe: emp.groupeId,
        shift: tranche,
        adresse: emp.adresse,
        commune: emp.commune,
        daira: emp.daira,
        wilaya: emp.wilaya,
        pointPrevu: 'Inconnu',
        raison: 'sans_gps',
        actionSuggeree: 'Envoyer lien de collecte GPS par SMS / notification.',
      });
      return;
    }

    // Check geographical validity (EF-05)
    if (!isPointInAuthorisedZone(emp.gps)) {
      nonRamasses.push({
        employeeId: emp.id,
        badge: emp.badge,
        nom: emp.nom,
        groupe: emp.groupeId,
        shift: tranche,
        adresse: emp.adresse,
        commune: emp.commune,
        daira: emp.daira,
        wilaya: emp.wilaya,
        gps: emp.gps,
        pointPrevu: 'Hors zone',
        raison: 'hors_zone',
        actionSuggeree: 'Vérifier résidence hors du bassin étendu (Oran, Mostaganem, Mascara, Relizane, Sidi Bel Abbès, Aïn Témouchent).',
      });
      return;
    }

    eligibleEmployees.push(emp);
  });

  // 2. Group employees into stops (Shared Repères vs Isolated Employee Home Pickups EF-96)
  // Auto-snap eligible non-domicile employees without a linked repereId to the nearest active Repère
  const stopMap = new Map<string, StopWorkItem>();
  const effectiveRepereByEmpId = new Map<string, Repere>();
  const isolatedEmployees: Employee[] = [];

  const resolvedMaxWalkM =
    opts.rayonMarcheMaxM && opts.rayonMarcheMaxM > 0 ? Math.round(opts.rayonMarcheMaxM) : 700;
  const resolvedMinEmployesParRepere =
    opts.minEmployesParRepere && opts.minEmployesParRepere >= 1
      ? Math.floor(opts.minEmployesParRepere)
      : 2;

  eligibleEmployees.forEach((emp) => {
    if (emp.modeRamassage === 'domicile') {
      isolatedEmployees.push(emp);
      return;
    }

    let matchedRepere: Repere | undefined = emp.repereId ? repereMap.get(emp.repereId) : undefined;
    if (!matchedRepere && emp.gps && activeReperes.length > 0) {
      matchedRepere = findNearestActiveRepere(emp.gps, activeReperes, resolvedMaxWalkM);
    }

    if (!matchedRepere) {
      // Isolated employee (EF-96)
      isolatedEmployees.push(emp);
    } else {
      // Shared pickup point (EF-95)
      effectiveRepereByEmpId.set(emp.id, matchedRepere);
      if (!stopMap.has(matchedRepere.id)) {
        stopMap.set(matchedRepere.id, {
          id: matchedRepere.id,
          nom: matchedRepere.nom,
          gps: matchedRepere.gps,
          isHomePickup: false,
          employees: [],
        });
      }
      stopMap.get(matchedRepere.id)!.employees.push(emp);
    }
  });

  // Flotte disponible réelle configurée dans VehiclesPage (statut === 'disponible', capacite > 0, nombreDisponible déplié)
  const availableVehicles = expandAvailableFleet(vehicules).sort((a, b) => b.capacite - a.capacite);
  const weights = normalizeOptimizationWeights(opts.ponderations, strategie);

  if (availableVehicles.length === 0) {
    eligibleEmployees.forEach((emp) => {
      nonRamasses.push({
        employeeId: emp.id,
        badge: emp.badge,
        nom: emp.nom,
        groupe: emp.groupeId,
        shift: tranche,
        adresse: emp.adresse,
        commune: emp.commune,
        daira: emp.daira,
        wilaya: emp.wilaya,
        gps: emp.gps,
        pointPrevu: 'Aucun véhicule',
        raison: 'aucun_vehicule',
        actionSuggeree: 'Ajouter ou réactiver des véhicules disponibles dans la page Parc Véhicules (VehiclesPage).',
      });
    });

    return createEmptyScenario(tranche, sens, dateApplication, nonRamasses, departOrigins);
  }

  // 3. Construction Heuristic: Dedicated departure lines (pinned origin -> Tosyali) + Standard fleet (Sweep/Savings -> Tosyali)
  const siteCoords: Coordinates = SITE_TOSYALI.coordonnees;
  const discreteStopItems: StopWorkItem[] = Array.from(stopMap.values());
  const avgDistToSiteKm =
    discreteStopItems.length > 0
      ? discreteStopItems.reduce(
          (acc, s) => acc + getRealRoadDistanceKm(s.gps, siteCoords, coefficientDetour),
          0
        ) / discreteStopItems.length
      : 20;

  const getRouteLoad = (stops: StopWorkItem[]): number =>
    stops.reduce((acc, s) => acc + s.employees.length, 0);

  const addOrMergeStop = (stops: StopWorkItem[], item: StopWorkItem): void => {
    if (!item.isHomePickup) {
      const existing = stops.find((s) => !s.isHomePickup && s.id === item.id);
      if (existing) {
        const existingIds = new Set(existing.employees.map((e) => e.id));
        const toAdd = item.employees.filter((e) => !existingIds.has(e.id));
        if (toAdd.length > 0) {
          existing.employees = [...existing.employees, ...toAdd];
        }
        return;
      }
    }
    stops.push({ ...item, employees: [...item.employees] });
  };

  // Classement des véhicules de la flotte VehiclesPage selon la pondération (coût/siège vs capacité)
  const orderedVehicles = [...availableVehicles].sort((a, b) => {
    const costPerSeatA =
      (avgDistToSiteKm * (a.coutKmDzd || 80) + (a.coutFixeJourDzd || 1500)) / Math.max(1, a.capacite);
    const costPerSeatB =
      (avgDistToSiteKm * (b.coutKmDzd || 80) + (b.coutFixeJourDzd || 1500)) / Math.max(1, b.capacite);

    if (weights.wCost >= 0.45 || strategie === 'minimiser_cout') {
      if (Math.abs(costPerSeatA - costPerSeatB) > 1) return costPerSeatA - costPerSeatB;
    }
    return b.capacite - a.capacite;
  });

  // Taux de remplissage cible piloté par la pondération équilibre / stratégie
  const totalNeededSeats =
    discreteStopItems.reduce((acc, s) => acc + s.employees.length, 0) + isolatedEmployees.length;
  const totalAvailSeats = availableVehicles.reduce((acc, v) => acc + v.capacite, 0);
  let targetLoadRatio = 1.0;

  if (strategie === 'remplissage_uniforme' || weights.wBal >= 0.25) {
    if (totalAvailSeats > 0 && totalNeededSeats > 0) {
      const balanceStrength = strategie === 'remplissage_uniforme' ? Math.max(0.45, weights.wBal) : weights.wBal;
      const desiredRatio = Math.min(
        0.96,
        Math.max(0.68, totalNeededSeats / Math.min(totalAvailSeats, totalNeededSeats * (1 + 0.35 * balanceStrength)))
      );
      // Ne jamais baisser le ratio au point de créer une pénurie artificielle de places
      const minSafeRatio = Math.min(1.0, (totalNeededSeats * 1.05) / Math.max(1, totalAvailSeats));
      targetLoadRatio = Math.max(desiredRatio, minSafeRatio);
    }
  }

  let generatedRoutes: GeneratedRoute[] = [];
  let unassignedStops: StopWorkItem[] = [];
  const usedVehicleIds = new Set<string>();
  const preAllocatedEmpIds = new Set<string>();

  // 3A. Pre-allocate dedicated circuit(s) originating from each designated departure pickup point (e.g. Bousfer)
  // Overflow at the departure point spawns multiple circuits as needed; spare seats on the bus collect aligned stops toward SITE_TOSYALI.
  const workingStopItems: StopWorkItem[] = discreteStopItems.map((s) => ({
    ...s,
    employees: [...s.employees],
  }));

  if (departOrigins.length > 0 && workingStopItems.length > 0) {
    const originIdSet = new Set(departOrigins.map((o) => o.id));

    const appendAlignedCorridorStops = (
      routeStops: StopWorkItem[],
      originGps: Coordinates,
      vehCapacity: number,
      currentLoadInit: number
    ): number => {
      let currentLoad = currentLoadInit;
      while (currentLoad < vehCapacity) {
        const lastGps = routeStops[routeStops.length - 1].gps;
        const originToSiteKm = getRealRoadDistanceKm(originGps, siteCoords, coefficientDetour);
        const lastToSiteKm = getRealRoadDistanceKm(lastGps, siteCoords, coefficientDetour);

        let bestIdx = -1;
        let bestScore = Infinity;

        for (let idx = 0; idx < workingStopItems.length; idx++) {
          const cand = workingStopItems[idx];
          if (cand.employees.length === 0) continue;
          if (!cand.isHomePickup && originIdSet.has(cand.id)) continue;

          const candToSiteKm = getRealRoadDistanceKm(cand.gps, siteCoords, coefficientDetour);
          // Must lie along or between the departure origin corridor and SITE_TOSYALI
          if (candToSiteKm > Math.max(originToSiteKm, lastToSiteKm) + 4) continue;

          const legFromLastKm = getRealRoadDistanceKm(lastGps, cand.gps, coefficientDetour);
          const detourKm = legFromLastKm + candToSiteKm - lastToSiteKm;
          const maxDetourAllowed = Math.max(6, originToSiteKm * 0.4);
          if (detourKm > maxDetourAllowed) continue;

          const dur = calculateRouteDuration(
            [...routeStops, cand],
            siteCoords,
            dureeArretMin,
            vitesseMoyenneKmH,
            coefficientDetour
          );
          if (dur > dureeMaxTrajetMin) continue;

          const score = detourKm * 2 + legFromLastKm * 0.5;
          if (score < bestScore) {
            bestScore = score;
            bestIdx = idx;
          }
        }

        if (bestIdx === -1) break;
        const chosen = workingStopItems[bestIdx];
        const seatsLeft = vehCapacity - currentLoad;
        const take = Math.min(seatsLeft, chosen.employees.length);
        const takenEmps = chosen.employees.slice(0, take);
        takenEmps.forEach((e) => preAllocatedEmpIds.add(e.id));

        addOrMergeStop(routeStops, {
          ...chosen,
          employees: takenEmps,
        });
        currentLoad += take;

        if (take >= chosen.employees.length) {
          workingStopItems.splice(bestIdx, 1);
        } else {
          chosen.employees = chosen.employees.slice(take);
        }
      }
      return currentLoad;
    };

    for (const origin of departOrigins) {
      const originStopIdx = workingStopItems.findIndex(
        (s) => !s.isHomePickup && s.id === origin.id
      );
      const originStop =
        originStopIdx !== -1 ? workingStopItems.splice(originStopIdx, 1)[0] : undefined;
      const originDistKm = getRealRoadDistanceKm(origin.gps, siteCoords, coefficientDetour);

      if (originStop && originStop.employees.length > 0) {
        let pendingOriginEmps = [...originStop.employees];
        while (pendingOriginEmps.length > 0) {
          const bestVeh = pickBestUnusedVehicle(
            orderedVehicles,
            usedVehicleIds,
            pendingOriginEmps.length,
            originDistKm,
            weights
          );
          if (!bestVeh) {
            // Re-inject overflow into workingStopItems so normal non-ramasses / spare logic tracks it accurately
            workingStopItems.push({
              ...originStop,
              employees: pendingOriginEmps,
            });
            break;
          }

          const takeCount = Math.min(bestVeh.capacite, pendingOriginEmps.length);
          const boarded = pendingOriginEmps.slice(0, takeCount);
          boarded.forEach((e) => preAllocatedEmpIds.add(e.id));
          pendingOriginEmps = pendingOriginEmps.slice(takeCount);

          const routeStops: StopWorkItem[] = [
            {
              id: origin.id,
              nom: origin.nom,
              gps: origin.gps,
              isHomePickup: false,
              employees: boarded,
            },
          ];

          if (pendingOriginEmps.length === 0 && takeCount < bestVeh.capacite) {
            appendAlignedCorridorStops(routeStops, origin.gps, bestVeh.capacite, takeCount);
          }

          usedVehicleIds.add(bestVeh.id);
          generatedRoutes.push({
            vehicle: bestVeh,
            stops: routeStops,
            pinnedOrigin: origin,
          });
        }
      } else {
        // 0 employees directly attached to origin: start 1 corridor line at origin only if aligned passengers can board en route to SITE_TOSYALI
        const unused = orderedVehicles.filter((v) => !usedVehicleIds.has(v.id) && v.capacite > 0);
        if (unused.length > 0) {
          const corridorVehicle =
            pickBestUnusedVehicle(
              unused,
              usedVehicleIds,
              Math.min(unused[0].capacite, 25),
              originDistKm,
              weights
            ) || unused[0];
          const anchorStops: StopWorkItem[] = [
            {
              id: origin.id,
              nom: origin.nom,
              gps: origin.gps,
              isHomePickup: false,
              employees: [],
            },
          ];
          const pickedLoad = appendAlignedCorridorStops(
            anchorStops,
            origin.gps,
            corridorVehicle.capacite,
            0
          );
          if (pickedLoad > 0) {
            usedVehicleIds.add(corridorVehicle.id);
            generatedRoutes.push({
              vehicle: corridorVehicle,
              stops: anchorStops,
              pinnedOrigin: origin,
            });
          }
        }
      }
    }
  }

  // Remaining fleet & stops/employees proceed with standard optimization converging on SITE_TOSYALI
  const remainingVehiclesPool = availableVehicles.filter((v) => !usedVehicleIds.has(v.id));
  const remainingOrderedVehicles = orderedVehicles.filter((v) => !usedVehicleIds.has(v.id));
  const remainingEligibleEmployees =
    preAllocatedEmpIds.size > 0
      ? eligibleEmployees.filter((e) => !preAllocatedEmpIds.has(e.id))
      : eligibleEmployees;
  const maxBusCap =
    remainingVehiclesPool.length > 0
      ? Math.max(...remainingVehiclesPool.map((v) => v.capacite))
      : 0;

  // Lorsque la priorité distance (km) est forte, privilégier Clarke-Wright (Savings) basé sur SITE_TOSYALI
  const effectiveAlgo: ConstructionAlgorithm =
    (strategie === 'minimiser_km' || weights.wDist >= 0.60) && opts.algoConstruction === undefined
      ? 'savings'
      : algoConstruction;

  if (strategie === 'groupement_commune') {
    const res = runGroupementCommuneOptimization(
      remainingEligibleEmployees,
      reperes,
      remainingVehiclesPool,
      siteCoords,
      opts,
      weights
    );
    generatedRoutes.push(...res.generatedRoutes);
    unassignedStops = res.unassignedStops;
    for (const id of res.usedVehicleIds) usedVehicleIds.add(id);
  } else if (strategie === 'circuits_fixes') {
    const res = runCircuitsFixesOptimization(
      remainingEligibleEmployees,
      reperes,
      remainingVehiclesPool,
      siteCoords,
      opts,
      weights
    );
    generatedRoutes.push(...res.generatedRoutes);
    unassignedStops = res.unassignedStops;
    for (const id of res.usedVehicleIds) usedVehicleIds.add(id);
  } else if (strategie === 'planning_reel') {
    const res = runPlanningReelOptimization(
      remainingEligibleEmployees,
      reperes,
      remainingVehiclesPool,
      siteCoords,
      opts,
      weights
    );
    generatedRoutes.push(...res.generatedRoutes);
    unassignedStops = res.unassignedStops;
    for (const id of res.usedVehicleIds) usedVehicleIds.add(id);
  } else if (strategie === 'circuits_nommes') {
    const res = runCircuitsNommesOptimization(
      remainingEligibleEmployees,
      reperes,
      remainingVehiclesPool,
      siteCoords,
      opts,
      weights
    );
    generatedRoutes.push(...res.generatedRoutes);
    unassignedStops = res.unassignedStops;
    for (const id of res.usedVehicleIds) usedVehicleIds.add(id);
  } else if (effectiveAlgo === 'savings' && workingStopItems.length > 0 && remainingVehiclesPool.length > 0) {
    // Capacités réelles triées par ordre décroissant issues de VehiclesPage
    const fleetCapsDesc = remainingVehiclesPool
      .map((v) => Math.max(1, Math.floor(v.capacite * targetLoadRatio)))
      .sort((a, b) => b - a);
    const maxCapAllowed = fleetCapsDesc[0] || maxBusCap;

    // Découper tout arrêt dépassant la capacité max d'un véhicule disponible (VehiclesPage)
    const savingsInputs: StopWorkItem[] = [];
    workingStopItems.forEach((stop) => {
      if (stop.employees.length <= maxCapAllowed) {
        savingsInputs.push(stop);
      } else {
        for (let i = 0; i < stop.employees.length; i += maxCapAllowed) {
          savingsInputs.push({
            ...stop,
            employees: stop.employees.slice(i, i + maxCapAllowed),
          });
        }
      }
    });

    // Clarke & Wright Savings aller simple ancré sur la distance réelle vers SITE_TOSYALI :
    // 2 trajets séparés = d(i, S) + d(j, S) ; 1 trajet fusionné = d(i, j) + min(d(i, S), d(j, S))
    // Gain réel (km) = max(d(i, S), d(j, S)) - d(i, j)
    interface SavingsRoute {
      stops: StopWorkItem[];
      load: number;
    }
    const routes: SavingsRoute[] = savingsInputs.map((s) => ({
      stops: [s],
      load: s.employees.length,
    }));

    const canFleetCoverLoads = (loads: number[]): boolean => {
      const sortedLoads = [...loads].sort((a, b) => b - a);
      for (let idx = 0; idx < sortedLoads.length; idx++) {
        if (idx >= fleetCapsDesc.length) {
          // Au-delà du nombre de véhicules, les arrêts peuvent encore être fusionnés tant que les plus gros rentrent
          return true;
        }
        if (sortedLoads[idx] > fleetCapsDesc[idx]) return false;
      }
      return true;
    };

    interface SavingPair {
      i: number;
      j: number;
      savingKm: number;
      dIJ: number;
    }
    const savingsList: SavingPair[] = [];
    const distancePriorityFactor = Math.max(0, weights.wDist - weights.wVeh);

    for (let i = 0; i < savingsInputs.length; i++) {
      const dIS = getRealRoadDistanceKm(savingsInputs[i].gps, siteCoords, coefficientDetour);
      for (let j = i + 1; j < savingsInputs.length; j++) {
        const dJS = getRealRoadDistanceKm(savingsInputs[j].gps, siteCoords, coefficientDetour);
        const dIJ = getRealRoadDistanceKm(savingsInputs[i].gps, savingsInputs[j].gps, coefficientDetour);
        const savingKm = Math.max(dIS, dJS) - dIJ;
        const minSavingThreshold = distancePriorityFactor > 0.15 ? 0 : -Math.max(2, dIJ * 0.25);
        if (savingKm > minSavingThreshold) {
          savingsList.push({ i, j, savingKm, dIJ });
        }
      }
    }
    // Trier par gain kilométrique réel décroissant vers SITE_TOSYALI (limiter aux 2500 meilleurs couples pour garantir la réactivité)
    savingsList.sort((a, b) => b.savingKm - a.savingKm);
    const topSavings = savingsList.length > 2500 ? savingsList.slice(0, 2500) : savingsList;

    const stopToRoute = new Map<number, number>();
    savingsInputs.forEach((_, idx) => stopToRoute.set(idx, idx));

    for (const pair of topSavings) {
      const rIdxA = stopToRoute.get(pair.i)!;
      const rIdxB = stopToRoute.get(pair.j)!;
      if (rIdxA === rIdxB) continue;

      const rA = routes[rIdxA];
      const rB = routes[rIdxB];
      if (!rA || !rB) continue;

      const combinedLoad = rA.load + rB.load;
      if (combinedLoad > maxCapAllowed) continue;

      // Pré-filtre O(1) : rejeter immédiatement si le temps d'arrêt seul dépasse la durée max autorisée
      const approxStopCount = rA.stops.length + rB.stops.length;
      if (approxStopCount * dureeArretMin >= dureeMaxTrajetMin) continue;

      // Vérifier la faisabilité par rapport à la composition réelle de la flotte VehiclesPage
      const candidateLoads: number[] = [];
      routes.forEach((rt, idx) => {
        if (rt.stops.length === 0 || idx === rIdxA || idx === rIdxB) return;
        candidateLoads.push(rt.load);
      });
      candidateLoads.push(combinedLoad);
      if (!canFleetCoverLoads(candidateLoads)) continue;

      const mergedStops: StopWorkItem[] = [];
      rA.stops.forEach((s) => addOrMergeStop(mergedStops, s));
      rB.stops.forEach((s) => addOrMergeStop(mergedStops, s));

      const estDuration = calculateOptimalRouteDuration(
        mergedStops,
        siteCoords,
        dureeArretMin,
        vitesseMoyenneKmH,
        coefficientDetour
      );
      if (estDuration > dureeMaxTrajetMin) continue;

      // En mode priorité distance, ne fusionner que si la distance réelle aller vers SITE_TOSYALI baisse réellement
      if (distancePriorityFactor > 0.15) {
        const distBefore =
          calculateRouteTotalDist(rA.stops, siteCoords, coefficientDetour) +
          calculateRouteTotalDist(rB.stops, siteCoords, coefficientDetour);
        const distAfter = calculateRouteTotalDist(mergedStops, siteCoords, coefficientDetour);
        if (distAfter > distBefore + 0.5) continue;
      }

      // Fusionner rB dans rA
      rA.stops = mergedStops;
      rA.load = combinedLoad;
      for (const [sIdx, rIdx] of stopToRoute.entries()) {
        if (rIdx === rIdxB) stopToRoute.set(sIdx, rIdxA);
      }
      routes[rIdxB] = { stops: [], load: 0 };
    }

    const finalSavingsRoutes = routes
      .filter((r) => r.stops.length > 0)
      .sort((a, b) => b.load - a.load);

    const remainingVehicles = [...remainingOrderedVehicles];
    for (const sr of finalSavingsRoutes) {
      const routeDistKm = calculateRouteTotalDist(sr.stops, siteCoords, coefficientDetour);
      let pickedIdx = -1;
      let bestScore = Infinity;

      remainingVehicles.forEach((v, idx) => {
        if (v.capacite < sr.load) return;
        const routeCost = routeDistKm * (v.coutKmDzd || 80) + (v.coutFixeJourDzd || 1500);
        const waste = v.capacite - sr.load;
        const score =
          (0.25 + weights.wCost * 0.75) * (routeCost / 1000) +
          (0.25 + (weights.wVeh + weights.wDist + weights.wBal) * 0.5) * (waste * 0.20);
        if (score < bestScore) {
          bestScore = score;
          pickedIdx = idx;
        }
      });

      if (pickedIdx !== -1) {
        const [veh] = remainingVehicles.splice(pickedIdx, 1);
        usedVehicleIds.add(veh.id);
        generatedRoutes.push({ vehicle: veh, stops: sr.stops });
      } else {
        unassignedStops.push(...sr.stops);
      }
    }
  } else {
    // Sweep Algorithm ancré sur SITE_TOSYALI (angle polaire + distance réelle décroissante depuis SITE_TOSYALI)
    const sortedPending = [...workingStopItems].sort((a, b) => {
      const angleA = Math.atan2(a.gps.lat - siteCoords.lat, a.gps.lng - siteCoords.lng);
      const angleB = Math.atan2(b.gps.lat - siteCoords.lat, b.gps.lng - siteCoords.lng);
      const sectorWidth = forceDetourGuard ? 0.05 : 0.08;
      if (Math.abs(angleA - angleB) > sectorWidth) return angleA - angleB;
      return (
        getRealRoadDistanceKm(b.gps, siteCoords, coefficientDetour) -
        getRealRoadDistanceKm(a.gps, siteCoords, coefficientDetour)
      );
    });

    const fleetHeadroomRatio = totalAvailSeats / Math.max(1, totalNeededSeats);
    const enforceDetourGuard = forceDetourGuard && fleetHeadroomRatio > 1.15;

    let currentVehicleIdx = 0;
    let pendingStops = sortedPending;

    while (pendingStops.length > 0 && currentVehicleIdx < remainingOrderedVehicles.length) {
      const vehicle = remainingOrderedVehicles[currentVehicleIdx];
      const effectiveCap =
        strategie === 'remplissage_uniforme' || weights.wBal >= 0.25
          ? Math.max(1, Math.min(vehicle.capacite, Math.floor(vehicle.capacite * targetLoadRatio)))
          : vehicle.capacite;
      const routeStops: StopWorkItem[] = [];
      let currentCapacity = 0;
      const remainingStops: StopWorkItem[] = [];

      for (const stop of pendingStops) {
        const seatsLeft = effectiveCap - currentCapacity;
        if (seatsLeft <= 0) {
          remainingStops.push(stop);
          continue;
        }

        const alreadyOnRoute = routeStops.some((s) => !stop.isHomePickup && s.id === stop.id);

        // En mode priorité distance, rejeter uniquement un détour net > trajet direct depuis SITE_TOSYALI
        if (!alreadyOnRoute && routeStops.length > 0 && enforceDetourGuard) {
          const distBefore = calculateRouteTotalDist(routeStops, siteCoords, coefficientDetour);
          const distStopDirect = getRealRoadDistanceKm(stop.gps, siteCoords, coefficientDetour);
          const distAfter = calculateRouteTotalDist([...routeStops, stop], siteCoords, coefficientDetour);
          if (distAfter > distBefore + distStopDirect + 0.5) {
            remainingStops.push(stop);
            continue;
          }
        }

        let durationOk = alreadyOnRoute || routeStops.length === 0;
        if (!durationOk) {
          const tentativeStops = [...routeStops, stop];
          const estDuration = calculateOptimalRouteDuration(
            tentativeStops,
            siteCoords,
            dureeArretMin,
            vitesseMoyenneKmH,
            coefficientDetour
          );
          durationOk = estDuration <= dureeMaxTrajetMin;
        }

        if (!durationOk) {
          remainingStops.push(stop);
          continue;
        }

        if (stop.employees.length <= seatsLeft) {
          addOrMergeStop(routeStops, stop);
          currentCapacity += stop.employees.length;
        } else {
          // Multi-bus split: embarquer autant que la capacité du véhicule le permet
          addOrMergeStop(routeStops, {
            ...stop,
            employees: stop.employees.slice(0, seatsLeft),
          });
          currentCapacity += seatsLeft;
          remainingStops.push({
            ...stop,
            employees: stop.employees.slice(seatsLeft),
          });
        }
      }

      if (routeStops.length > 0) {
        usedVehicleIds.add(vehicle.id);
        generatedRoutes.push({ vehicle, stops: routeStops });
        currentVehicleIdx++;
        pendingStops = remainingStops;
      } else {
        break;
      }
    }
    unassignedStops = pendingStops;
  }

  // Pass 2: Residual Multi-Bus Completion (Top-off free seats on existing buses + dispatch unused spare vehicles)
  if (unassignedStops.length > 0) {
    // 2A. Merge leftover employees sharing the same repereId
    const residualByRepere = new Map<string, StopWorkItem>();
    unassignedStops.forEach((s) => {
      const existing = residualByRepere.get(s.id);
      if (existing) {
        const ids = new Set(existing.employees.map((e) => e.id));
        existing.employees.push(...s.employees.filter((e) => !ids.has(e.id)));
      } else {
        residualByRepere.set(s.id, { ...s, employees: [...s.employees] });
      }
    });

    const stillUnassigned: StopWorkItem[] = [];

    // 2B. Top-off existing buses up to full vehicle capacity (shares pickup point with another bus if needed)
    for (const uStop of residualByRepere.values()) {
      let leftoverEmployees = [...uStop.employees];

      while (leftoverEmployees.length > 0) {
        let bestRouteIdx = -1;
        let bestDist = Infinity;

        generatedRoutes.forEach((route, idx) => {
          const load = getRouteLoad(route.stops);
          const freeSeats = route.vehicle.capacite - load;
          if (freeSeats <= 0) return;

          const alreadyVisits = route.stops.some((s) => !s.isHomePickup && s.id === uStop.id);
          if (alreadyVisits) {
            bestDist = -1;
            bestRouteIdx = idx;
            return;
          }

          const minStopDist =
            route.stops.length > 0
              ? Math.min(...route.stops.map((s) => calculateHaversineDistanceM(uStop.gps, s.gps)))
              : 0;
          if (minStopDist < bestDist) {
            const dur = calculateOptimalRouteDuration(
              [...route.stops, uStop],
              siteCoords,
              dureeArretMin,
              vitesseMoyenneKmH,
              coefficientDetour
            );
            if (dur <= dureeMaxTrajetMin) {
              bestDist = minStopDist;
              bestRouteIdx = idx;
            }
          }
        });

        if (bestRouteIdx === -1) break;

        const targetRoute = generatedRoutes[bestRouteIdx];
        const freeSeats = targetRoute.vehicle.capacite - getRouteLoad(targetRoute.stops);
        const takeCount = Math.min(freeSeats, leftoverEmployees.length);
        addOrMergeStop(targetRoute.stops, {
          ...uStop,
          employees: leftoverEmployees.slice(0, takeCount),
        });
        leftoverEmployees = leftoverEmployees.slice(takeCount);
      }

      if (leftoverEmployees.length > 0) {
        stillUnassigned.push({ ...uStop, employees: leftoverEmployees });
      }
    }

    // 2C. Dispatch unused spare vehicles using Split-Pickup Sweep to complete remaining employees
    let pendingAfterTopOff = stillUnassigned.sort((a, b) => {
      const angleA = Math.atan2(a.gps.lat - siteCoords.lat, a.gps.lng - siteCoords.lng);
      const angleB = Math.atan2(b.gps.lat - siteCoords.lat, b.gps.lng - siteCoords.lng);
      if (Math.abs(angleA - angleB) > 0.08) return angleA - angleB;
      return (
        getRealRoadDistanceKm(b.gps, siteCoords, coefficientDetour) -
        getRealRoadDistanceKm(a.gps, siteCoords, coefficientDetour)
      );
    });

    const spareForShared = orderedVehicles.filter((v) => !usedVehicleIds.has(v.id));
    for (const spareVeh of spareForShared) {
      if (pendingAfterTopOff.length === 0) break;

      const routeStops: StopWorkItem[] = [];
      let currentCapacity = 0;
      const nextPending: StopWorkItem[] = [];

      for (const stop of pendingAfterTopOff) {
        const seatsLeft = spareVeh.capacite - currentCapacity;
        if (seatsLeft <= 0) {
          nextPending.push(stop);
          continue;
        }

        const alreadyOnRoute = routeStops.some((s) => !stop.isHomePickup && s.id === stop.id);
        let durationOk = alreadyOnRoute || routeStops.length === 0;
        if (!durationOk) {
          const estDuration = calculateOptimalRouteDuration(
            [...routeStops, stop],
            siteCoords,
            dureeArretMin,
            vitesseMoyenneKmH,
            coefficientDetour
          );
          durationOk = estDuration <= dureeMaxTrajetMin;
        }

        if (!durationOk) {
          nextPending.push(stop);
          continue;
        }

        if (stop.employees.length <= seatsLeft) {
          addOrMergeStop(routeStops, stop);
          currentCapacity += stop.employees.length;
        } else {
          addOrMergeStop(routeStops, {
            ...stop,
            employees: stop.employees.slice(0, seatsLeft),
          });
          currentCapacity += seatsLeft;
          nextPending.push({
            ...stop,
            employees: stop.employees.slice(seatsLeft),
          });
        }
      }

      if (routeStops.length > 0) {
        usedVehicleIds.add(spareVeh.id);
        generatedRoutes.push({ vehicle: spareVeh, stops: routeStops });
        pendingAfterTopOff = nextPending;
      }
    }

    // 2D. Dernier comblement de places libres sur l'ensemble des lignes actives si des résidus subsistent
    const finalUnassigned: StopWorkItem[] = [];
    for (const uStop of pendingAfterTopOff) {
      let leftover = [...uStop.employees];
      while (leftover.length > 0) {
        let bestIdx = -1;
        let bestKm = Infinity;
        generatedRoutes.forEach((route, idx) => {
          const free = route.vehicle.capacite - getRouteLoad(route.stops);
          if (free <= 0) return;
          const distKm =
            route.stops.length > 0
              ? Math.min(...route.stops.map((s) => getRealRoadDistanceKm(uStop.gps, s.gps, coefficientDetour)))
              : 0;
          if (distKm < bestKm) {
            bestKm = distKm;
            bestIdx = idx;
          }
        });
        if (bestIdx === -1) break;
        const target = generatedRoutes[bestIdx];
        const free = target.vehicle.capacite - getRouteLoad(target.stops);
        const take = Math.min(free, leftover.length);
        addOrMergeStop(target.stops, { ...uStop, employees: leftover.slice(0, take) });
        leftover = leftover.slice(take);
      }
      if (leftover.length > 0) {
        finalUnassigned.push({ ...uStop, employees: leftover });
      }
    }

    unassignedStops = finalUnassigned;
  } else {
    unassignedStops = [];
  }

  // Ensure existing routes are ordered toward site before attaching isolated employees
  generatedRoutes.forEach((route) => {
    route.stops = applyTwoOpt(route.stops, siteCoords, coefficientDetour, Boolean(route.pinnedOrigin));
  });

  // 5. Integrate Isolated Employees (EF-96):
  // "Un employé isolé est ramassé à son domicile, comme premier arrêt au départ de la ligne qui l'accueille"
  // Exception : si la ligne a un point de départ dédié épinglé (pinnedOrigin), celui-ci reste Arrêt #1 et l'isolé s'insère juste après (index 1).
  const unseatedIsolated: Employee[] = [];
  isolatedEmployees.forEach((isolatedEmp) => {
    let bestRouteIdx = -1;
    let minDistance = Infinity;

    generatedRoutes.forEach((route, idx) => {
      const currentLoad = getRouteLoad(route.stops);
      if (currentLoad + 1 <= route.vehicle.capacite && route.stops.length > 0) {
        const anchorIdx = route.pinnedOrigin && route.stops.length > 1 ? 1 : 0;
        const anchorStopGps = route.stops[anchorIdx].gps;
        const dist = calculateHaversineDistanceM(isolatedEmp.gps!, anchorStopGps);

        if (dist < minDistance) {
          const isoItem: StopWorkItem = {
            id: `ISO-${isolatedEmp.id}`,
            nom: `Domicile: ${isolatedEmp.nom} (Ramassage individuel)`,
            gps: isolatedEmp.gps!,
            isHomePickup: true,
            employees: [isolatedEmp],
          };
          const tentativeStops = route.pinnedOrigin
            ? [route.stops[0], isoItem, ...route.stops.slice(1)]
            : [isoItem, ...route.stops];
          const dur = calculateRouteDuration(
            tentativeStops,
            siteCoords,
            dureeArretMin,
            vitesseMoyenneKmH,
            coefficientDetour
          );
          if (dur <= dureeMaxTrajetMin + 5) {
            minDistance = dist;
            bestRouteIdx = idx;
          }
        }
      }
    });

    if (bestRouteIdx !== -1) {
      const targetRoute = generatedRoutes[bestRouteIdx];
      const isoItem: StopWorkItem = {
        id: `ISO-${isolatedEmp.id}`,
        nom: `Domicile: ${isolatedEmp.nom} (Ramassage individuel)`,
        gps: isolatedEmp.gps!,
        isHomePickup: true,
        employees: [isolatedEmp],
      };
      if (targetRoute.pinnedOrigin) {
        targetRoute.stops.splice(1, 0, isoItem);
      } else {
        targetRoute.stops.unshift(isoItem);
      }
    } else {
      unseatedIsolated.push(isolatedEmp);
    }
  });

  // 5B. Dispatch spare vehicles (preferring smaller vans/minibuses first) for remaining isolated employees
  if (unseatedIsolated.length > 0) {
    let pendingIsolated = [...unseatedIsolated].sort((a, b) => {
      const angleA = Math.atan2(a.gps!.lat - siteCoords.lat, a.gps!.lng - siteCoords.lng);
      const angleB = Math.atan2(b.gps!.lat - siteCoords.lat, b.gps!.lng - siteCoords.lng);
      return angleA - angleB;
    });

    const spareForIsolated = availableVehicles
      .filter((v) => !usedVehicleIds.has(v.id))
      .sort((a, b) => a.capacite - b.capacite);

    for (const spareVeh of spareForIsolated) {
      if (pendingIsolated.length === 0) break;
      const routeStops: StopWorkItem[] = [];
      const remainingIso: Employee[] = [];

      for (const emp of pendingIsolated) {
        if (routeStops.length >= spareVeh.capacite) {
          remainingIso.push(emp);
          continue;
        }
        const isoStop: StopWorkItem = {
          id: `ISO-${emp.id}`,
          nom: `Domicile: ${emp.nom} (Ramassage individuel)`,
          gps: emp.gps!,
          isHomePickup: true,
          employees: [emp],
        };
        if (routeStops.length === 0) {
          routeStops.push(isoStop);
        } else {
          const dur = calculateRouteDuration(
            [...routeStops, isoStop],
            siteCoords,
            dureeArretMin,
            vitesseMoyenneKmH,
            coefficientDetour
          );
          if (dur <= dureeMaxTrajetMin + 5) {
            routeStops.push(isoStop);
          } else {
            remainingIso.push(emp);
          }
        }
      }

      if (routeStops.length > 0) {
        usedVehicleIds.add(spareVeh.id);
        generatedRoutes.push({ vehicle: spareVeh, stops: routeStops });
        pendingIsolated = remainingIso;
      }
    }

    pendingIsolated.forEach((isolatedEmp) => {
      nonRamasses.push({
        employeeId: isolatedEmp.id,
        badge: isolatedEmp.badge,
        nom: isolatedEmp.nom,
        groupe: isolatedEmp.groupeId,
        shift: tranche,
        adresse: isolatedEmp.adresse,
        commune: isolatedEmp.commune,
        daira: isolatedEmp.daira,
        wilaya: isolatedEmp.wilaya,
        gps: isolatedEmp.gps,
        pointPrevu: 'Domicile (Isolé)',
        raison: 'capacite',
        actionSuggeree: 'Ajouter un véhicule ou relever la durée maximale autorisée.',
      });
    });
  }

  // Any remaining unassigned shared stops after full multi-bus completion:
  unassignedStops.forEach((stop) => {
    stop.employees.forEach((emp) => {
      nonRamasses.push({
        employeeId: emp.id,
        badge: emp.badge,
        nom: emp.nom,
        groupe: emp.groupeId,
        shift: tranche,
        adresse: emp.adresse,
        commune: emp.commune,
        daira: emp.daira,
        wilaya: emp.wilaya,
        gps: emp.gps,
        pointPrevu: stop.nom,
        raison: 'capacite',
        actionSuggeree: 'Capacité insuffisante: affecter un bus supplémentaire.',
      });
    });
  });

  // 5.5 Improvement: Or-opt Inter-Route Stop Exchange (distance réelle vers SITE_TOSYALI)
  generatedRoutes = applyOrOptBetweenRoutes(
    generatedRoutes,
    siteCoords,
    coefficientDetour,
    dureeMaxTrajetMin,
    vitesseMoyenneKmH,
    dureeArretMin
  );

  // 5.6 Optimisation d'affectation flotte (VehiclesPage) : adapter le gabarit des véhicules aux charges finales
  generatedRoutes = rightSizeVehiclesToRoutes(
    generatedRoutes,
    availableVehicles,
    siteCoords,
    coefficientDetour,
    weights
  );

  // 5.7 Invariant strict de capacité VehiclesPage : aucune ligne ne doit dépasser vehicle.capacite
  const alreadyNonRamasseIds = new Set(nonRamasses.map((nr) => nr.employeeId));
  generatedRoutes.forEach((gr) => {
    const cap = Math.max(1, gr.vehicle.capacite);
    let runningLoad = 0;
    const trimmedStops: StopWorkItem[] = [];
    for (const stop of gr.stops) {
      const remainingCap = cap - runningLoad;
      if (remainingCap <= 0) {
        stop.employees.forEach((emp) => {
          if (!alreadyNonRamasseIds.has(emp.id)) {
            alreadyNonRamasseIds.add(emp.id);
            nonRamasses.push({
              employeeId: emp.id,
              badge: emp.badge,
              nom: emp.nom,
              groupe: emp.groupeId,
              shift: tranche,
              adresse: emp.adresse,
              commune: emp.commune,
              daira: emp.daira,
              wilaya: emp.wilaya,
              gps: emp.gps,
              pointPrevu: stop.nom,
              raison: 'capacite',
              actionSuggeree: 'Capacité véhicule atteinte : augmenter la flotte ou la capacité dans Parc Véhicules.',
            });
          }
        });
        continue;
      }
      if (stop.employees.length <= remainingCap) {
        trimmedStops.push(stop);
        runningLoad += stop.employees.length;
      } else {
        trimmedStops.push({ ...stop, employees: stop.employees.slice(0, remainingCap) });
        runningLoad += remainingCap;
        stop.employees.slice(remainingCap).forEach((emp) => {
          if (!alreadyNonRamasseIds.has(emp.id)) {
            alreadyNonRamasseIds.add(emp.id);
            nonRamasses.push({
              employeeId: emp.id,
              badge: emp.badge,
              nom: emp.nom,
              groupe: emp.groupeId,
              shift: tranche,
              adresse: emp.adresse,
              commune: emp.commune,
              daira: emp.daira,
              wilaya: emp.wilaya,
              gps: emp.gps,
              pointPrevu: stop.nom,
              raison: 'capacite',
              actionSuggeree: 'Capacité véhicule atteinte : augmenter la flotte ou la capacité dans Parc Véhicules.',
            });
          }
        });
      }
    }
    gr.stops = trimmedStops;
  });
  generatedRoutes = generatedRoutes.filter((gr) => gr.stops.length > 0);

  // 6. Improvement: 2-opt & Timetable calculation (distance & durée réelles vers SITE_TOSYALI)
  const lignesOptimisees: LigneOptimisee[] = [];
  const routeColors = ['#2563EB', '#DC2626', '#059669', '#D97706', '#7C3AED', '#0891B2', '#E11D48', '#4F46E5', '#16A34A'];

  // Count how many distinct buses share each pickup point (repère)
  const repereSharedTotal = new Map<string, number>();
  generatedRoutes.forEach((gr) => {
    const seenOnRoute = new Set<string>();
    gr.stops.forEach((s) => {
      if (!s.isHomePickup && !seenOnRoute.has(s.id)) {
        seenOnRoute.add(s.id);
        repereSharedTotal.set(s.id, (repereSharedTotal.get(s.id) || 0) + 1);
      }
    });
  });
  const repereRunningLot = new Map<string, number>();

  generatedRoutes.forEach((gr, idx) => {
    const optimizedStops = applyTwoOpt(
      gr.stops,
      siteCoords,
      coefficientDetour,
      Boolean(gr.pinnedOrigin)
    );

    let currentMinutes = targetArrivalMinutes;
    const arrets: ArretLigne[] = [];
    const polylineCoords: [number, number][] = [];

    let totalDistKm = 0;
    const lastStop = optimizedStops[optimizedStops.length - 1];
    const lastIsEndpoint = isSameEndpointCoord(lastStop.gps, siteCoords);
    const finalLegDist = lastIsEndpoint ? 0 : getRealRoadDistanceKm(lastStop.gps, siteCoords, coefficientDetour);
    const finalLegTime = lastIsEndpoint
      ? 0
      : getRealRoadDurationMin(lastStop.gps, siteCoords, vitesseMoyenneKmH, coefficientDetour);

    totalDistKm += finalLegDist;
    currentMinutes -= finalLegTime;

    for (let sIdx = optimizedStops.length - 1; sIdx >= 0; sIdx--) {
      const stop = optimizedStops[sIdx];
      const arrivalAtStop = currentMinutes - dureeArretMin;
      const sharedCount = !stop.isHomePickup ? repereSharedTotal.get(stop.id) || 1 : 1;

      arrets.unshift({
        ordre: sIdx + 1,
        repereId: stop.isHomePickup ? undefined : stop.id,
        nomArret: stop.nom,
        gps: stop.gps,
        heurePassage: minutesToTime(arrivalAtStop),
        nombrePassagers: stop.employees.length,
        passagersIds: stop.employees.map((e) => e.id),
        estRamassageDomicile: stop.isHomePickup,
        distanceDepuisPrecedentKm: 0,
        tempsDepuisPrecedentMin: 0,
        busPartagesCount: sharedCount > 1 ? sharedCount : undefined,
      });

      if (sIdx > 0) {
        const prevStop = optimizedStops[sIdx - 1];
        const legDist = getRealRoadDistanceKm(prevStop.gps, stop.gps, coefficientDetour);
        const legTime = getRealRoadDurationMin(prevStop.gps, stop.gps, vitesseMoyenneKmH, coefficientDetour);
        totalDistKm += legDist;
        currentMinutes = arrivalAtStop - legTime;
      } else {
        currentMinutes = arrivalAtStop;
      }
    }

    // Assign lotPickupIndex in forward route order for multi-bus shared pickup points
    arrets.forEach((a) => {
      if (a.repereId && (a.busPartagesCount || 1) > 1) {
        const nextIdx = (repereRunningLot.get(a.repereId) || 0) + 1;
        repereRunningLot.set(a.repereId, nextIdx);
        a.lotPickupIndex = nextIdx;
      }
    });

    for (let k = 0; k < arrets.length; k++) {
      if (k === 0) {
        arrets[k].distanceDepuisPrecedentKm = 0;
        arrets[k].tempsDepuisPrecedentMin = 0;
      } else {
        const d = Number(getRealRoadDistanceKm(arrets[k - 1].gps, arrets[k].gps, coefficientDetour).toFixed(1));
        const t = getRealRoadDurationMin(arrets[k - 1].gps, arrets[k].gps, vitesseMoyenneKmH, coefficientDetour);
        arrets[k].distanceDepuisPrecedentKm = d;
        arrets[k].tempsDepuisPrecedentMin = t;
      }
      polylineCoords.push([arrets[k].gps.lat, arrets[k].gps.lng]);
    }
    if (!isSameEndpointCoord(polylineCoords[polylineCoords.length - 1], siteCoords)) {
      polylineCoords.push([siteCoords.lat, siteCoords.lng]);
    }

    const totalPassengers = arrets.reduce((acc, a) => acc + a.nombrePassagers, 0);
    const occupancyRate = gr.vehicle.capacite > 0 ? Math.round((totalPassengers / gr.vehicle.capacite) * 100) : 0;
    const totalDuration = Math.max(1, targetArrivalMinutes - currentMinutes);
    const costDzd = Math.round(
      totalDistKm * (gr.vehicle.coutKmDzd || 80) + (gr.vehicle.coutFixeJourDzd || 1500)
    );

    const ligneNom = `Ligne ${String(idx + 1).padStart(2, '0')} - ${arrets[0].nomArret.replace('Arrêt ', '').split('-')[0].trim()}`;

    let circuitRetourArrets: ArretLigne[] | undefined = undefined;
    let passagersSortantsTotal = 0;
    let tauxRemplissageRetourPct = 0;

    if (allerRetourCouple || sens === 'retour') {
      passagersSortantsTotal = Math.min(gr.vehicle.capacite, Math.round(totalPassengers * 0.95));
      tauxRemplissageRetourPct =
        gr.vehicle.capacite > 0 ? Math.round((passagersSortantsTotal / gr.vehicle.capacite) * 100) : 0;
      let retourTimeMin = targetArrivalMinutes + 15; // 15 min turnover pause (EF-119)

      const reversed = [...arrets].reverse();
      circuitRetourArrets = reversed.map((a, rIdx) => {
        const legDist =
          rIdx === 0
            ? Number(finalLegDist.toFixed(1))
            : reversed[rIdx - 1].distanceDepuisPrecedentKm;
        const legDur =
          rIdx === 0
            ? finalLegTime
            : reversed[rIdx - 1].tempsDepuisPrecedentMin || 8;
        retourTimeMin += legDur + dureeArretMin;
        return {
          ...a,
          ordre: rIdx + 1,
          heurePassage: minutesToTime(retourTimeMin),
          distanceDepuisPrecedentKm: legDist,
          tempsDepuisPrecedentMin: legDur,
        };
      });
    }

    const runTag = ++_optimizationRunSeq;
    lignesOptimisees.push({
      id: `LIGNE-${Date.now().toString().slice(-4)}-${runTag}-${idx + 1}`,
      nom: ligneNom,
      vehiculeId: gr.vehicle.id,
      nomVehicule: `${gr.vehicle.nom} (${gr.vehicle.numeroBus})`,
      typeVehicule: gr.vehicle.type,
      capaciteMax: gr.vehicle.capacite,
      tranche,
      sens,
      heureDepart: sens === 'retour' ? minutesToTime(targetArrivalMinutes + 15) : minutesToTime(currentMinutes),
      heureArriveeSite,
      distanceTotaleKm: Number(totalDistKm.toFixed(1)),
      dureeTotaleMin: totalDuration,
      passagersTotal: totalPassengers,
      tauxRemplissagePct: occupancyRate,
      coutEstimeDzd: costDzd,
      couleurTrace: routeColors[idx % routeColors.length],
      arrets: sens === 'retour' && circuitRetourArrets ? circuitRetourArrets : arrets,
      polylineCoords: sens === 'retour' ? [...polylineCoords].reverse() : polylineCoords,
      estAllerRetourCouple: allerRetourCouple,
      passagersSortantsTotal,
      tauxRemplissageRetourPct,
      circuitRetourArrets,
      ...(gr.pinnedOrigin
        ? {
            pointDepartId: gr.pinnedOrigin.id,
            pointDepartNom: gr.pinnedOrigin.nom,
            pointDepartGps: gr.pinnedOrigin.gps,
          }
        : {}),
    });
  });

  // Compute true average walking distance from attached employees to their matched repère
  const walkDists: number[] = [];
  eligibleEmployees.forEach((emp) => {
    const matchedRep = effectiveRepereByEmpId.get(emp.id);
    if (matchedRep && emp.gps) {
      walkDists.push(calculateHaversineDistanceM(emp.gps, matchedRep.gps));
    }
  });
  const avgWalkDistanceM =
    walkDists.length > 0 ? Math.round(walkDists.reduce((a, b) => a + b, 0) / walkDists.length) : 0;

  const totalTransportes = lignesOptimisees.reduce((acc, l) => acc + l.passagersTotal, 0);
  const totalCapacity = lignesOptimisees.reduce((acc, l) => acc + l.capaciteMax, 0);
  const avgOccupancy = totalCapacity > 0 ? Math.round((totalTransportes / totalCapacity) * 100) : 0;
  const totalKm = Number(lignesOptimisees.reduce((acc, l) => acc + l.distanceTotaleKm, 0).toFixed(1));
  const avgDuration =
    lignesOptimisees.length > 0
      ? Math.round(lignesOptimisees.reduce((acc, l) => acc + l.dureeTotaleMin, 0) / lignesOptimisees.length)
      : 0;
  const maxDuration = lignesOptimisees.length > 0 ? Math.max(...lignesOptimisees.map((l) => l.dureeTotaleMin)) : 0;
  const totalCost = lignesOptimisees.reduce((acc, l) => acc + l.coutEstimeDzd, 0);

  const instantanPlanning: Record<string, ShiftType> = {};
  ['G1', 'G2', 'G3', 'G4', 'ADM'].forEach((g) => {
    instantanPlanning[g] = getGroupShift(g, dateApplication);
  });

  const activeLineOrigins = departOrigins.filter((o) =>
    lignesOptimisees.some((l) => l.pointDepartId === o.id)
  );
  const paramPointDepartId =
    activeLineOrigins.length === 1
      ? activeLineOrigins[0].id
      : activeLineOrigins.length > 1
      ? ALL_DESIGNATED_DEPARTS_ID
      : NO_CUSTOM_DEPART_ID;
  const paramPointDepartNom =
    activeLineOrigins.length > 0 ? activeLineOrigins.map((o) => o.nom).join(', ') : undefined;
  const paramPointDepartGps = activeLineOrigins[0]?.gps;

  return {
    id: `SCEN-${Date.now().toString().slice(-6)}-${++_optimizationRunSeq}`,
    nom: `Optimisation ${tranche} - ${dateApplication}`,
    dateCalcul: new Date().toISOString(),
    dateApplication,
    tranche,
    sens,
    auteur: 'Planificateur Transport',
    statut: 'brouillon',
    graine: 42,
    versionAlgo: '3.6.0-PROD',
    parametres: {
      heureArriveeSite,
      dureeMaxTrajetMin,
      vitesseMoyenneKmH,
      coefficientDetour,
      dureeArretMin,
      strategie,
      algoConstruction: effectiveAlgo,
      minEmployesParRepere: resolvedMinEmployesParRepere,
      allerRetourCouple,
      ponderations: weights.raw,
      distanceSource: hasCachedOsrmDistancesForPoints(
        discreteStopItems.map((s) => s.gps),
        siteCoords
      )
        ? 'osrm'
        : 'geodesique_route',
      pointDepartId: paramPointDepartId,
      pointDepartNom: paramPointDepartNom,
      pointDepartGps: paramPointDepartGps,
    },
    indicateurs: {
      totalEmployesConcernes: eligibleEmployees.length,
      totalPassagersTransportes: totalTransportes,
      totalNonRamasses: nonRamasses.length,
      tauxRemplissageMoyenPct: avgOccupancy,
      nombreBusUtilises: lignesOptimisees.length,
      distanceTotaleKm: totalKm,
      dureeMoyenneTrajetMin: avgDuration,
      dureeMaxTrajetMin: maxDuration,
      distanceMarcheMoyenneM: avgWalkDistanceM,
      coutTotalDzd: totalCost,
    },
    lignes: lignesOptimisees,
    nonRamasses,
    instantanPlanning,
  };
}

/**
 * Recalculate route distances, polylines, passage timings, costs, and overall KPIs
 * after manual stop transfers or manual passenger reassignments (EF-55, EF-103).
 */
export function recalculateScenarioFromLignes(
  scenario: ScenarioOptimisation,
  rawLignes: LigneOptimisee[],
  updatedNonRamasses?: NonRamasse[],
  vehicules?: Vehicule[]
): ScenarioOptimisation {
  const siteCoords: Coordinates = SITE_TOSYALI.coordonnees;
  const {
    vitesseMoyenneKmH = 45,
    coefficientDetour = 1.30,
    dureeArretMin = 2,
    heureArriveeSite = '07:45',
  } = scenario.parametres;

  const targetArrivalMinutes = timeToMinutes(heureArriveeSite);
  const vehMap = new Map((vehicules || []).map((v) => [v.id, v]));

  const filteredRawLignes = rawLignes.filter((l) => l.arrets.length > 0);

  // Recount shared repère appearances across lines after manual edits
  const sharedCountMap = new Map<string, number>();
  filteredRawLignes.forEach((l) => {
    const seen = new Set<string>();
    l.arrets.forEach((a) => {
      if (!a.estRamassageDomicile && a.repereId && !seen.has(a.repereId)) {
        seen.add(a.repereId);
        sharedCountMap.set(a.repereId, (sharedCountMap.get(a.repereId) || 0) + 1);
      }
    });
  });
  const runningLotMap = new Map<string, number>();

  const recalculatedLignes: LigneOptimisee[] = filteredRawLignes.map((l) => {
    let totalDistKm = 0;

    const arrets = l.arrets.map((a, idx) => {
      const count = !a.estRamassageDomicile && a.repereId ? sharedCountMap.get(a.repereId) || 1 : 1;
      let lotIdx: number | undefined;
      if (a.repereId && count > 1) {
        lotIdx = (runningLotMap.get(a.repereId) || 0) + 1;
        runningLotMap.set(a.repereId, lotIdx);
      }
      return {
        ...a,
        ordre: idx + 1,
        busPartagesCount: count > 1 ? count : undefined,
        lotPickupIndex: lotIdx,
      };
    });

    const isRetourOnly = l.sens === 'retour';
    let heureDepartCalc = l.heureDepart || '06:45';
    let dureeTotaleMin = 1;
    let polylineCoords: [number, number][] = [];
    let circuitRetourArrets = l.circuitRetourArrets;
    let passagersSortantsTotal = l.passagersSortantsTotal;
    let tauxRemplissageRetourPct = l.tauxRemplissageRetourPct;

    if (isRetourOnly) {
      // Sur une ligne RETOUR, départ depuis SITE_TOSYALI -> arrets[0] -> ... -> arrets[last] (terminus)
      const startMin = targetArrivalMinutes + 15;
      let cursorMin = startMin;
      polylineCoords = [[siteCoords.lat, siteCoords.lng]];

      arrets.forEach((a, i) => {
        const prevGps = i === 0 ? siteCoords : arrets[i - 1].gps;
        const same = isSameEndpointCoord(prevGps, a.gps);
        const legD = same ? 0 : Number(getRealRoadDistanceKm(prevGps, a.gps, coefficientDetour).toFixed(1));
        const legT = same ? 0 : getRealRoadDurationMin(prevGps, a.gps, vitesseMoyenneKmH, coefficientDetour);
        totalDistKm += legD;
        cursorMin += legT + dureeArretMin;
        a.distanceDepuisPrecedentKm = legD;
        a.tempsDepuisPrecedentMin = legT;
        a.heurePassage = minutesToTime(cursorMin);
        polylineCoords.push([a.gps.lat, a.gps.lng]);
      });

      heureDepartCalc = minutesToTime(startMin);
      dureeTotaleMin = Math.max(1, cursorMin - startMin);
      circuitRetourArrets = arrets.map((a) => ({ ...a }));
    } else {
      let currentMinutes = targetArrivalMinutes;
      const lastStop = arrets[arrets.length - 1];
      const lastIsEndpoint = isSameEndpointCoord(lastStop.gps, siteCoords);
      const finalLegDist = lastIsEndpoint ? 0 : getRealRoadDistanceKm(lastStop.gps, siteCoords, coefficientDetour);
      const finalLegTime = lastIsEndpoint
        ? 0
        : getRealRoadDurationMin(lastStop.gps, siteCoords, vitesseMoyenneKmH, coefficientDetour);
      totalDistKm += finalLegDist;
      currentMinutes -= finalLegTime;

      for (let i = arrets.length - 1; i >= 0; i--) {
        const arrivalAtStop = currentMinutes - dureeArretMin;
        arrets[i].heurePassage = minutesToTime(arrivalAtStop);
        if (i > 0) {
          const d = Number(getRealRoadDistanceKm(arrets[i - 1].gps, arrets[i].gps, coefficientDetour).toFixed(1));
          const t = getRealRoadDurationMin(arrets[i - 1].gps, arrets[i].gps, vitesseMoyenneKmH, coefficientDetour);
          totalDistKm += d;
          arrets[i].distanceDepuisPrecedentKm = d;
          arrets[i].tempsDepuisPrecedentMin = t;
          currentMinutes = arrivalAtStop - t;
        } else {
          arrets[0].distanceDepuisPrecedentKm = 0;
          arrets[0].tempsDepuisPrecedentMin = 0;
          currentMinutes = arrivalAtStop;
        }
      }

      const forwardCoords: [number, number][] = arrets.map((a): [number, number] => [a.gps.lat, a.gps.lng]);
      if (!isSameEndpointCoord(forwardCoords[forwardCoords.length - 1], siteCoords)) {
        forwardCoords.push([siteCoords.lat, siteCoords.lng]);
      }
      polylineCoords = forwardCoords;
      heureDepartCalc = minutesToTime(currentMinutes);
      dureeTotaleMin = Math.max(1, targetArrivalMinutes - currentMinutes);

      if (l.estAllerRetourCouple) {
        let retourTimeMin = targetArrivalMinutes + 15;
        const reversed = [...arrets].reverse();
        circuitRetourArrets = reversed.map((a, rIdx) => {
          const legDist =
            rIdx === 0 ? Number(finalLegDist.toFixed(1)) : reversed[rIdx - 1].distanceDepuisPrecedentKm;
          const legDur =
            rIdx === 0 ? finalLegTime : reversed[rIdx - 1].tempsDepuisPrecedentMin || 8;
          retourTimeMin += legDur + dureeArretMin;
          return {
            ...a,
            ordre: rIdx + 1,
            heurePassage: minutesToTime(retourTimeMin),
            distanceDepuisPrecedentKm: legDist,
            tempsDepuisPrecedentMin: legDur,
          };
        });
      }
    }

    const passagersTotal = arrets.reduce((acc, a) => acc + a.nombrePassagers, 0);
    const baseVehId = (l.vehiculeId || '').split('#')[0];
    const veh = vehMap.get(l.vehiculeId) || vehMap.get(baseVehId);
    const effectiveCapMax = veh?.capacite && veh.capacite > 0 ? veh.capacite : l.capaciteMax;
    const tauxRemplissagePct = effectiveCapMax > 0 ? Math.round((passagersTotal / effectiveCapMax) * 100) : 0;
    const costPerKm = veh?.coutKmDzd || 80;
    const costFixe = veh?.coutFixeJourDzd || 1500;
    const coutEstimeDzd = Math.round(totalDistKm * costPerKm + costFixe);

    if (l.estAllerRetourCouple || isRetourOnly) {
      passagersSortantsTotal = Math.min(effectiveCapMax || passagersTotal, Math.round(passagersTotal * 0.95));
      tauxRemplissageRetourPct =
        effectiveCapMax > 0 ? Math.round((passagersSortantsTotal / effectiveCapMax) * 100) : 0;
    }

    const hasPinnedDepart =
      Boolean(l.pointDepartId) &&
      arrets.some((a) => !a.estRamassageDomicile && a.repereId === l.pointDepartId);

    return {
      ...l,
      arrets,
      polylineCoords,
      heureDepart: heureDepartCalc,
      distanceTotaleKm: Number(totalDistKm.toFixed(1)),
      dureeTotaleMin,
      passagersTotal,
      tauxRemplissagePct,
      coutEstimeDzd,
      circuitRetourArrets,
      passagersSortantsTotal,
      tauxRemplissageRetourPct,
      pointDepartId: hasPinnedDepart ? l.pointDepartId : undefined,
      pointDepartNom: hasPinnedDepart ? l.pointDepartNom : undefined,
      pointDepartGps: hasPinnedDepart ? l.pointDepartGps : undefined,
    };
  });

  const nonRamasses = updatedNonRamasses !== undefined ? updatedNonRamasses : scenario.nonRamasses;
  const totalTransportes = recalculatedLignes.reduce((acc, l) => acc + l.passagersTotal, 0);
  const totalCapacity = recalculatedLignes.reduce((acc, l) => acc + l.capaciteMax, 0);
  const avgOccupancy = totalCapacity > 0 ? Math.round((totalTransportes / totalCapacity) * 100) : 0;
  const totalKm = Number(recalculatedLignes.reduce((acc, l) => acc + l.distanceTotaleKm, 0).toFixed(1));
  const avgDuration =
    recalculatedLignes.length > 0
      ? Math.round(recalculatedLignes.reduce((acc, l) => acc + l.dureeTotaleMin, 0) / recalculatedLignes.length)
      : 0;
  const maxDuration =
    recalculatedLignes.length > 0 ? Math.max(...recalculatedLignes.map((l) => l.dureeTotaleMin)) : 0;
  const totalCost = recalculatedLignes.reduce((acc, l) => acc + l.coutEstimeDzd, 0);

  return {
    ...scenario,
    lignes: recalculatedLignes,
    nonRamasses,
    indicateurs: {
      ...scenario.indicateurs,
      totalPassagersTransportes: totalTransportes,
      totalNonRamasses: nonRamasses.length,
      tauxRemplissageMoyenPct: avgOccupancy,
      nombreBusUtilises: recalculatedLignes.length,
      distanceTotaleKm: totalKm,
      dureeMoyenneTrajetMin: avgDuration,
      dureeMaxTrajetMin: maxDuration,
      coutTotalDzd: totalCost,
    },
  };
}

function calculateOptimalRouteDuration(
  stops: StopWorkItem[],
  destination: Coordinates,
  dureeArretMin: number,
  speedKmH: number,
  detourCoeff: number
): number {
  const ordered = stops.length >= 2 ? applyTwoOpt(stops, destination, detourCoeff) : stops;
  return calculateRouteDuration(ordered, destination, dureeArretMin, speedKmH, detourCoeff);
}

function calculateRouteDuration(
  stops: StopWorkItem[],
  destination: Coordinates,
  dureeArretMin: number,
  speedKmH: number,
  detourCoeff: number
): number {
  if (stops.length === 0) return 0;
  let transitMin = 0;
  for (let i = 0; i < stops.length - 1; i++) {
    transitMin += getRealRoadDurationMin(stops[i].gps, stops[i + 1].gps, speedKmH, detourCoeff);
  }
  transitMin += getRealRoadDurationMin(stops[stops.length - 1].gps, destination, speedKmH, detourCoeff);
  const dwellMin = stops.length * dureeArretMin;
  return transitMin + dwellMin;
}

function createEmptyScenario(
  tranche: ShiftType,
  sens: OptimizationDirection,
  dateApplication: string,
  nonRamasses: NonRamasse[],
  departOrigins: CircuitEndpoint[] = []
): ScenarioOptimisation {
  const paramPointDepartId =
    departOrigins.length === 1
      ? departOrigins[0].id
      : departOrigins.length > 1
      ? ALL_DESIGNATED_DEPARTS_ID
      : NO_CUSTOM_DEPART_ID;
  const paramPointDepartNom =
    departOrigins.length > 0 ? departOrigins.map((o) => o.nom).join(', ') : undefined;
  const paramPointDepartGps = departOrigins[0]?.gps;

  return {
    id: `SCEN-${Date.now().toString().slice(-6)}`,
    nom: `Optimisation ${tranche} - ${dateApplication} (Sans flotte)`,
    dateCalcul: new Date().toISOString(),
    dateApplication,
    tranche,
    sens,
    auteur: 'Planificateur Transport',
    statut: 'brouillon',
    graine: 42,
    versionAlgo: '3.6.0-PROD',
    parametres: {
      heureArriveeSite: '07:45',
      dureeMaxTrajetMin: 60,
      vitesseMoyenneKmH: 45,
      coefficientDetour: 1.30,
      dureeArretMin: 2,
      strategie: 'minimiser_bus',
      algoConstruction: 'sweep',
      minEmployesParRepere: 2,
      allerRetourCouple: false,
      pointDepartId: paramPointDepartId,
      pointDepartNom: paramPointDepartNom,
      pointDepartGps: paramPointDepartGps,
    },
    indicateurs: {
      totalEmployesConcernes: 0,
      totalPassagersTransportes: 0,
      totalNonRamasses: nonRamasses.length,
      tauxRemplissageMoyenPct: 0,
      nombreBusUtilises: 0,
      distanceTotaleKm: 0,
      dureeMoyenneTrajetMin: 0,
      dureeMaxTrajetMin: 0,
      distanceMarcheMoyenneM: 0,
      coutTotalDzd: 0,
    },
    lignes: [],
    nonRamasses,
    instantanPlanning: {},
  };
}

/**
 * Distance routière réelle d'une ligne (stop[0] -> ... -> stop[last] -> SITE_TOSYALI)
 * Sans trajet à vide fictif depuis l'usine vers le 1er arrêt.
 */
function calculateRouteTotalDist(
  stops: StopWorkItem[],
  siteCoords: Coordinates,
  coefDetour: number
): number {
  if (stops.length === 0) return 0;
  let dist = 0;
  for (let i = 1; i < stops.length; i++) {
    dist += getRealRoadDistanceKm(stops[i - 1].gps, stops[i].gps, coefDetour);
  }
  dist += getRealRoadDistanceKm(stops[stops.length - 1].gps, siteCoords, coefDetour);
  return dist;
}

function applyOrOptBetweenRoutes(
  routes: GeneratedRoute[],
  siteCoords: Coordinates,
  coefDetour: number,
  maxDurationMin: number,
  vitesseKmH: number,
  arretMin: number
): GeneratedRoute[] {
  let improved = true;
  let iterations = 0;
  const maxIterations = 20;
  const startMs = Date.now();
  const maxBudgetMs = 250;

  while (improved && iterations < maxIterations) {
    if (Date.now() - startMs > maxBudgetMs) break;
    improved = false;
    iterations++;

    for (let i = 0; i < routes.length; i++) {
      if (Date.now() - startMs > maxBudgetMs) break;
      const routeA = routes[i];
      if (routeA.stops.length <= 1) continue;

      for (let j = 0; j < routes.length; j++) {
        if (Date.now() - startMs > maxBudgetMs) break;
        const routeB = routes[j];
        const isInterRoute = i !== j;
        const minStartIdx = routeA.pinnedOrigin ? 1 : 0;

        for (let k = 1; k <= Math.min(2, routeA.stops.length - 1); k++) {
          for (let sIdx = minStartIdx; sIdx <= routeA.stops.length - k; sIdx++) {
            const stopsToMove = routeA.stops.slice(sIdx, sIdx + k);
            const loadMoved = stopsToMove.reduce((acc, s) => acc + s.employees.length, 0);

            if (isInterRoute) {
              const loadB = routeB.stops.reduce((acc, s) => acc + s.employees.length, 0);
              if (loadB + loadMoved > routeB.vehicle.capacite) continue;
            }

            const distABefore = calculateRouteTotalDist(routeA.stops, siteCoords, coefDetour);
            const distBBefore = isInterRoute ? calculateRouteTotalDist(routeB.stops, siteCoords, coefDetour) : 0;
            const costBefore = distABefore + distBBefore;

            const minInsertIdx = routeB.pinnedOrigin ? 1 : 0;
            const insertMax = isInterRoute ? routeB.stops.length : routeA.stops.length - k;
            for (let insertIdx = minInsertIdx; insertIdx <= insertMax; insertIdx++) {
              if (!isInterRoute && (insertIdx === sIdx || insertIdx === sIdx + 1)) continue;

              let newStopsA: StopWorkItem[];
              let newStopsB: StopWorkItem[];

              if (isInterRoute) {
                newStopsA = routeA.stops.filter((_, idx) => idx < sIdx || idx >= sIdx + k);
                newStopsB = [...routeB.stops];
                newStopsB.splice(insertIdx, 0, ...stopsToMove);
              } else {
                newStopsA = [...routeA.stops];
                newStopsA.splice(sIdx, k);
                const adjustedInsert = insertIdx > sIdx ? insertIdx - k : insertIdx;
                if (routeA.pinnedOrigin && adjustedInsert === 0) continue;
                newStopsA.splice(adjustedInsert, 0, ...stopsToMove);
                newStopsB = newStopsA;
              }

              const distAAfter = calculateRouteTotalDist(newStopsA, siteCoords, coefDetour);
              const distBAfter = isInterRoute ? calculateRouteTotalDist(newStopsB, siteCoords, coefDetour) : 0;
              const costAfter = distAAfter + distBAfter;

              if (costAfter >= costBefore - 0.2) continue;

              const durA = calculateRouteDuration(newStopsA, siteCoords, arretMin, vitesseKmH, coefDetour);
              const durB = isInterRoute
                ? calculateRouteDuration(newStopsB, siteCoords, arretMin, vitesseKmH, coefDetour)
                : durA;

              if (durA > maxDurationMin || durB > maxDurationMin) continue;

              routeA.stops = newStopsA;
              if (isInterRoute) {
                routeB.stops = newStopsB;
              }
              improved = true;
              break;
            }
            if (improved) break;
          }
          if (improved) break;
        }
        if (improved) break;
      }
    }
  }
  return routes.filter((r) => r.stops.length > 0);
}

// OSRM / OpenRouteService Routing Matrix Cache Service (ancré sur SITE_TOSYALI)
const osrmDistanceMatrixCache = new Map<string, { distanceKm: number; durationMin: number; isOsrm: boolean }>();

function getOsrmCacheKey(p1: Coordinates, p2: Coordinates): string {
  return `${p1.lat.toFixed(4)},${p1.lng.toFixed(4)}_${p2.lat.toFixed(4)},${p2.lng.toFixed(4)}`;
}

/**
 * Distance routière réelle (OSRM si disponible en cache, sinon Haversine × coefficient de détour).
 */
export function getRealRoadDistanceKm(
  p1: Coordinates,
  p2: Coordinates,
  detourCoeff = 1.30
): number {
  const key = getOsrmCacheKey(p1, p2);
  const direct = osrmDistanceMatrixCache.get(key);
  if (direct && direct.isOsrm) {
    return direct.distanceKm;
  }
  const reverse = osrmDistanceMatrixCache.get(getOsrmCacheKey(p2, p1));
  if (reverse && reverse.isOsrm) {
    return reverse.distanceKm;
  }
  const birdEyeKm = calculateHaversineDistanceM(p1, p2) / 1000;
  return Number((birdEyeKm * detourCoeff).toFixed(2));
}

/**
 * Durée routière réelle (OSRM si disponible en cache, sinon calculée sur la distance réelle et la vitesse moyenne).
 */
export function getRealRoadDurationMin(
  p1: Coordinates,
  p2: Coordinates,
  speedKmH = 45,
  detourCoeff = 1.30
): number {
  const key = getOsrmCacheKey(p1, p2);
  const direct = osrmDistanceMatrixCache.get(key);
  if (direct && direct.isOsrm && direct.durationMin > 0) {
    return direct.durationMin;
  }
  const reverse = osrmDistanceMatrixCache.get(getOsrmCacheKey(p2, p1));
  if (reverse && reverse.isOsrm && reverse.durationMin > 0) {
    return reverse.durationMin;
  }
  const distKm = getRealRoadDistanceKm(p1, p2, detourCoeff);
  return estimateRoadDurationMin(distKm, speedKmH);
}

/**
 * Distance routière réelle d'un point quelconque vers le point de départ/arrivée configuré (par défaut SITE_TOSYALI).
 */
export function getDistanceFromEndpointKm(
  point: Coordinates,
  endpointCoords: Coordinates = SITE_TOSYALI.coordonnees,
  detourCoeff = 1.30
): number {
  return getRealRoadDistanceKm(point, endpointCoords, detourCoeff);
}

/**
 * Distance routière réelle d'un point quelconque vers SITE_TOSYALI (35.77326, -0.26139).
 */
export function getDistanceFromSiteTosyaliKm(
  point: Coordinates,
  detourCoeff = 1.30
): number {
  return getDistanceFromEndpointKm(point, SITE_TOSYALI.coordonnees, detourCoeff);
}

/**
 * Vérifie si la majorité des points actifs disposent déjà d'une distance OSRM réelle vers le point d'arrivée/départ.
 */
export function hasCachedOsrmDistancesForPoints(
  points: Coordinates[],
  endpointCoords: Coordinates = SITE_TOSYALI.coordonnees
): boolean {
  if (points.length === 0) return false;
  let hits = 0;
  for (const p of points) {
    const entry = osrmDistanceMatrixCache.get(getOsrmCacheKey(p, endpointCoords));
    if (entry && entry.isOsrm) hits++;
  }
  return hits >= Math.max(1, Math.floor(points.length * 0.5));
}

/**
 * Précharge en lot les distances et durées routières réelles vers un point d'ancrage via /api/osrm/table.
 * Ne bloque jamais : délai court (2.6s) et repli immédiat sur la distance géodésique routière.
 */
export async function prefetchRealDistancesToEndpoint(
  points: Coordinates[],
  endpointCoords: Coordinates = SITE_TOSYALI.coordonnees
): Promise<{ loaded: number; source: 'osrm' | 'geodesique_route' }> {
  const uniqueMap = new Map<string, Coordinates>();
  for (const pt of points) {
    if (!pt || !Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) continue;
    const k = `${pt.lat.toFixed(4)},${pt.lng.toFixed(4)}`;
    if (!uniqueMap.has(k)) {
      uniqueMap.set(k, pt);
    }
  }
  const uniquePoints = Array.from(uniqueMap.values()).slice(0, 80);
  if (uniquePoints.length === 0) {
    return { loaded: 0, source: 'geodesique_route' };
  }

  // Si déjà en cache OSRM pour tous ces points, éviter tout appel réseau inutile
  const uncachedPoints = uniquePoints.filter((pt) => {
    const cached = osrmDistanceMatrixCache.get(getOsrmCacheKey(pt, endpointCoords));
    return !(cached && cached.isOsrm);
  });
  if (uncachedPoints.length === 0) {
    return { loaded: uniquePoints.length, source: 'osrm' };
  }

  const allPoints = [endpointCoords, ...uniquePoints];
  const destinationOnly = allPoints.length > 35;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2600);
    const res = await fetch(buildApiUrl('/osrm/table'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ points: allPoints, destinationOnly }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      return { loaded: 0, source: 'geodesique_route' };
    }
    const data = await res.json();
    if (!data?.ok || !Array.isArray(data.distances) || !Array.isArray(data.durations)) {
      return { loaded: 0, source: 'geodesique_route' };
    }

    let loaded = 0;
    const distances: (number | null)[][] = data.distances;
    const durations: (number | null)[][] = data.durations;

    if (destinationOnly) {
      // Chaque ligne i correspond à allPoints[i] -> allPoints[0] (point d'ancrage)
      for (let i = 1; i < allPoints.length; i++) {
        const dMeters = distances[i]?.[0];
        const tSec = durations[i]?.[0];
        if (typeof dMeters === 'number' && Number.isFinite(dMeters) && dMeters >= 0) {
          const distanceKm = Number((dMeters / 1000).toFixed(2));
          const durationMin =
            typeof tSec === 'number' && Number.isFinite(tSec) && tSec > 0
              ? Math.max(1, Math.round(tSec / 60))
              : estimateRoadDurationMin(distanceKm, 45);
          osrmDistanceMatrixCache.set(getOsrmCacheKey(allPoints[i], endpointCoords), {
            distanceKm,
            durationMin,
            isOsrm: true,
          });
          loaded++;
        }
      }
    } else {
      // Matrice complète (tous les couples stop <-> stop et stop <-> point d'ancrage)
      for (let i = 0; i < allPoints.length; i++) {
        for (let j = 0; j < allPoints.length; j++) {
          if (i === j) continue;
          const dMeters = distances[i]?.[j];
          const tSec = durations[i]?.[j];
          if (typeof dMeters === 'number' && Number.isFinite(dMeters) && dMeters >= 0) {
            const distanceKm = Number((dMeters / 1000).toFixed(2));
            const durationMin =
              typeof tSec === 'number' && Number.isFinite(tSec) && tSec > 0
                ? Math.max(1, Math.round(tSec / 60))
                : estimateRoadDurationMin(distanceKm, 45);
            osrmDistanceMatrixCache.set(getOsrmCacheKey(allPoints[i], allPoints[j]), {
              distanceKm,
              durationMin,
              isOsrm: true,
            });
            loaded++;
          }
        }
      }
    }

    return { loaded, source: loaded > 0 ? 'osrm' : 'geodesique_route' };
  } catch {
    return { loaded: 0, source: 'geodesique_route' };
  }
}

export async function prefetchRealDistancesFromSiteTosyali(
  points: Coordinates[]
): Promise<{ loaded: number; source: 'osrm' | 'geodesique_route' }> {
  return prefetchRealDistancesToEndpoint(points, SITE_TOSYALI.coordonnees);
}

export async function fetchOsrmRouteDistanceAndDuration(
  p1: Coordinates,
  p2: Coordinates
): Promise<{ distanceKm: number; durationMin: number }> {
  const key = getOsrmCacheKey(p1, p2);
  const existing = osrmDistanceMatrixCache.get(key);
  if (existing && existing.isOsrm) {
    return { distanceKm: existing.distanceKm, durationMin: existing.durationMin };
  }

  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${p1.lng},${p1.lat};${p2.lng},${p2.lat}?overview=false`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('OSRM network error');
    const data = await res.json();
    if (data.routes && data.routes.length > 0) {
      const r = data.routes[0];
      const distanceKm = Number((r.distance / 1000).toFixed(1));
      const durationMin = Math.max(1, Math.round(r.duration / 60));
      osrmDistanceMatrixCache.set(key, { distanceKm, durationMin, isOsrm: true });
      return { distanceKm, durationMin };
    }
  } catch {
    // Fallback to Haversine * detour coeff
  }

  const distanceKm = estimateRoadDistanceKm(p1, p2, 1.30);
  const durationMin = Math.max(2, Math.round((distanceKm / 45) * 60));
  osrmDistanceMatrixCache.set(key, { distanceKm, durationMin, isOsrm: false });
  return { distanceKm, durationMin };
}

export function getCachedOrEstimatedRoadDistanceKm(
  p1: Coordinates,
  p2: Coordinates,
  detourCoeff = 1.30
): number {
  return getRealRoadDistanceKm(p1, p2, detourCoeff);
}



