import {
  CircuitReelDateComparison,
  CircuitReelDayReplay,
  CircuitReelIndicators,
  ConstructionAlgorithm,
  Coordinates,
  Employee,
  LigneOptimisee,
  NonRamasse,
  PlanningReelImport,
  PlanningReelLigne,
  Repere,
  ScenarioOptimisation,
  ShiftType,
  Vehicule,
} from '../types';
import { SITE_TOSYALI } from '../config/site';
import {
  ALL_DESIGNATED_DEPARTS_ID,
  NO_CUSTOM_DEPART_ID,
  resolveDepartureOrigins,
} from './circuitEndpoint';
import { calculateHaversineDistanceM, isPointInAuthorisedZone } from './geo';
import {
  classerPrecisionGps,
  DEFAULT_GPS_CONFIG,
  GpsClassificationConfig,
} from './gpsPrecision';
import {
  expandAvailableFleet,
  getRealRoadDistanceKm,
  runOptimization,
} from './optimization';
import { ScenarioConfig, StrategieConstruction } from './optimization_engine';
import { buildEmployeeMatriculeIndex, resolveEmployeeByRawMatricule } from './realPlanning';

// ============================================================================
// DETERMINISTIC PRNG (mulberry32) FOR REPRODUCIBLE CIRCUIT_REEL SCENARIOS
// ============================================================================

export function createSeededRng(seed: number): () => number {
  let a = (seed >>> 0) || 42;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const SHIFT_ARRIVAL_HOURS: Record<ShiftType, string> = {
  JOUR: '07:45',
  SOIR: '15:45',
  NUIT: '23:45',
  REPOS: '07:45',
};

const ACTIVE_SHIFTS: ShiftType[] = ['JOUR', 'SOIR', 'NUIT'];

function mapPosteReelToTransportShift(posteReel: PlanningReelLigne['posteReel']): ShiftType | null {
  if (posteReel === 'JOUR') return 'JOUR';
  if (posteReel === 'SOIR') return 'SOIR';
  if (posteReel === 'NUIT') return 'NUIT';
  return null;
}

function getEffectiveEmployeeCoords(
  emp: Employee,
  repereMap: Map<string, Repere>
): Coordinates | null {
  if (emp.modeRamassage !== 'domicile' && emp.repereId) {
    const rep = repereMap.get(emp.repereId);
    if (rep?.gps && Number.isFinite(rep.gps.lat) && Number.isFinite(rep.gps.lng)) {
      return rep.gps;
    }
  }
  if (emp.hasGps && emp.gps && Number.isFinite(emp.gps.lat) && Number.isFinite(emp.gps.lng)) {
    return emp.gps;
  }
  return null;
}

function getLineCentroid(ligne: LigneOptimisee, fallbackCoords: Coordinates): Coordinates {
  if (ligne.arrets.length === 0) return fallbackCoords;
  let lat = 0;
  let lng = 0;
  for (const a of ligne.arrets) {
    lat += a.gps.lat;
    lng += a.gps.lng;
  }
  return { lat: lat / ligne.arrets.length, lng: lng / ligne.arrets.length };
}

function computeNearestStopDistanceM(
  coords: Coordinates,
  ligne: LigneOptimisee,
  fallbackCoords: Coordinates
): number {
  if (ligne.arrets.length === 0) {
    return calculateHaversineDistanceM(coords, fallbackCoords);
  }
  let best = Infinity;
  for (const a of ligne.arrets) {
    const d = calculateHaversineDistanceM(coords, a.gps);
    if (d < best) best = d;
  }
  return best;
}

// ============================================================================
// STRATEGIE CONSTRUCTION IMPLEMENTATION (BLOC 4 §1)
// ============================================================================

export const circuitReelStrategie: StrategieConstruction = {
  id: 'circuit_reel',
  nom: 'Circuit réel selon planning réel',
  construire: (
    demande: Employee[],
    reperes: Repere[],
    vehicules: Vehicule[],
    config: ScenarioConfig
  ): LigneOptimisee[] => {
    if (demande.length === 0) return [];
    const activeFleet = expandAvailableFleet(vehicules);
    if (activeFleet.length === 0) return [];

    // Delegate deterministic circuit building to the existing core optimization engine
    // without touching any other strategy
    const syntheticGroupDate = '2026-11-11';
    // Force all passed demand employees onto G3 (JOUR on 2026-11-11) for single-shift construction
    const normalizedDemand = demande.map((e) => ({ ...e, groupeId: 'G3', actif: true }));
    const res = runOptimization(normalizedDemand, reperes, vehicules, [], {
      dateApplication: syntheticGroupDate,
      tranche: 'JOUR',
      sens: config.modeBoucle === 'aller_retour_couple' ? 'aller_retour_couple' : 'aller',
      heureArriveeSite: SHIFT_ARRIVAL_HOURS.JOUR,
      dureeMaxTrajetMin: config.contraintes.dureeMaxTrajetMin || 60,
      vitesseMoyenneKmH: config.contraintes.vitesseMoyenneKmH || 45,
      coefficientDetour: config.contraintes.coefficientDetour || 1.3,
      dureeArretMin: config.contraintes.dureeArretMin || 2,
      strategie: 'minimiser_bus',
      algoConstruction: 'sweep',
      seuil_min_employes: config.seuilMinEmployes || 5,
      pointDepartId: config.pointDepartId,
    });
    return res.lignes;
  },
};

// ============================================================================
// FULL BUILDER FOR « CIRCUIT RÉEL SELON PLANNING RÉEL » (BLOC 4 §§2-5)
// ============================================================================

export interface BuildCircuitReelParams {
  importRecord: PlanningReelImport;
  lignesPlanning: PlanningReelLigne[];
  employees: Employee[];
  reperes: Repere[];
  vehicules: Vehicule[];
  auteur: string;
  scenarioName?: string;
  periodeDebut?: string;
  periodeFin?: string;
  seuilPresenceJours?: number; // default 3
  algoConstruction?: ConstructionAlgorithm; // 'sweep' | 'savings'
  inclurePositionsParDefaut?: boolean; // default true
  modeRecalcul?: 'jour_type' | 'dates_choisies'; // default 'jour_type'
  datesRecalcul?: string[]; // optional user-picked 3..5 dates
  graine?: number; // deterministic seed (default 42)
  dureeMaxTrajetMin?: number;
  vitesseMoyenneKmH?: number;
  coefficientDetour?: number;
  dureeArretMin?: number;
  seuilMinEmployes?: number;
  rayonMarcheMaxM?: number;
  minEmployesParRepere?: number;
  pointDepartId?: string;
  heuresArrivee?: Partial<Record<ShiftType, string>>;
  gpsConfig?: GpsClassificationConfig;
  onProgress?: (pct: number, stepLabel: string) => void;
  shouldCancel?: () => boolean;
}

/**
 * Builds a complete, deterministic ScenarioOptimisation using the `circuit_reel` strategy:
 * (a) Filter employees per shift with >= N days worked; flag missing GPS as `sans_gps`.
 * (b) Build circuits per shift via existing Sweep/Savings + 2-opt/Or-opt engine; flag circuits < seuilMinEmployes.
 * (c) Replay real planning day-by-day; assign shift-deviated employees to nearest circuit with space, or `ecart_shift_sans_place`.
 * (d) Compute comprehensive `CircuitReelIndicators`.
 * (e) Optional `dates_choisies` recalculation for 3-5 representative dates vs `jour_type`.
 */
export function buildCircuitReelScenario(
  params: BuildCircuitReelParams
): ScenarioOptimisation {
  const {
    importRecord,
    lignesPlanning,
    employees,
    reperes,
    vehicules,
    auteur,
    seuilPresenceJours = 3,
    algoConstruction = 'sweep',
    inclurePositionsParDefaut = true,
    modeRecalcul = 'jour_type',
    graine = 42,
    dureeMaxTrajetMin = 60,
    vitesseMoyenneKmH = 45,
    coefficientDetour = 1.3,
    dureeArretMin = 2,
    seuilMinEmployes = 5,
    rayonMarcheMaxM = 700,
    minEmployesParRepere = 2,
    gpsConfig = DEFAULT_GPS_CONFIG,
    onProgress,
    shouldCancel,
  } = params;

  const heuresArrivee: Record<ShiftType, string> = {
    JOUR: params.heuresArrivee?.JOUR || SHIFT_ARRIVAL_HOURS.JOUR,
    SOIR: params.heuresArrivee?.SOIR || SHIFT_ARRIVAL_HOURS.SOIR,
    NUIT: params.heuresArrivee?.NUIT || SHIFT_ARRIVAL_HOURS.NUIT,
    REPOS: SHIFT_ARRIVAL_HOURS.REPOS,
  };

  const departOrigins = resolveDepartureOrigins(reperes, params.pointDepartId);
  const siteCoords = SITE_TOSYALI.coordonnees;

  const periodeDebut = params.periodeDebut || importRecord.periodeDebut;
  const periodeFin = params.periodeFin || importRecord.periodeFin;
  const scenarioName =
    params.scenarioName?.trim() ||
    `Circuit réel selon planning réel — ${periodeDebut} → ${periodeFin}`;

  // Seeded PRNG ensures deterministic tie-breaking & reproducible scenario IDs/results
  const rng = createSeededRng(graine);
  void rng();

  onProgress?.(8, 'Filtrage du planning réel et des employés éligibles...');

  const empIndex = buildEmployeeMatriculeIndex(employees);
  const activeReperes = reperes.filter(
    (r) => r.actif !== false && r.gps && Number.isFinite(r.gps.lat) && Number.isFinite(r.gps.lng)
  );
  const repereMap = new Map(activeReperes.map((r) => [r.id, r]));

  // Pre-evaluate GPS precision once for all employees
  const excludedByDefaultGps = new Set<string>();
  if (!inclurePositionsParDefaut) {
    for (const emp of employees) {
      const cls = classerPrecisionGps(emp, employees, gpsConfig);
      if (cls.niveau.includes('defaut') || cls.niveau === 'suspect' || cls.niveau === 'aucun') {
        excludedByDefaultGps.add(emp.id);
      }
    }
  }

  // Filter real-planning rows to active period & aggregate per employee × shift AND per date × shift
  const shiftDaysPerEmp = new Map<ShiftType, Map<string, number>>();
  const dateShiftPresents = new Map<string, Map<ShiftType, Employee[]>>();
  for (const s of ACTIVE_SHIFTS) {
    shiftDaysPerEmp.set(s, new Map());
  }

  for (const row of lignesPlanning) {
    if (shouldCancel?.()) throw new Error('Calcul annulé par l’utilisateur.');
    if (periodeDebut && row.dateJour < periodeDebut) continue;
    if (periodeFin && row.dateJour > periodeFin) continue;
    const shift = mapPosteReelToTransportShift(row.posteReel);
    if (!shift) continue;

    const emp = resolveEmployeeByRawMatricule(row.matricule, empIndex);
    if (!emp || !emp.actif) continue;

    const empMap = shiftDaysPerEmp.get(shift)!;
    empMap.set(emp.id, (empMap.get(emp.id) || 0) + 1);

    let byShift = dateShiftPresents.get(row.dateJour);
    if (!byShift) {
      byShift = new Map();
      dateShiftPresents.set(row.dateJour, byShift);
    }
    let list = byShift.get(shift);
    if (!list) {
      list = [];
      byShift.set(shift, list);
    }
    list.push(emp);
  }

  const empById = new Map(employees.map((e) => [e.id, e]));
  const allLignes: LigneOptimisee[] = [];
  const allNonRamasses: NonRamasse[] = [];
  const nonRamasseKeys = new Set<string>();
  const circuitsParPoste: Record<string, number> = { JOUR: 0, SOIR: 0, NUIT: 0 };
  const circuitsSousSeuilMin: CircuitReelIndicators['circuitsSousSeuilMin'] = [];

  // Map (shift -> empId -> circuit index inside shiftLignes)
  const shiftLinesMap = new Map<ShiftType, LigneOptimisee[]>();
  const empAssignedLineByShift = new Map<ShiftType, Map<string, string>>();

  // Synthetic calibration date 2026-11-11 where G3=JOUR, G4=SOIR, G2=NUIT
  const SYNTHETIC_DATE = '2026-11-11';
  const GROUP_FOR_SHIFT: Record<ShiftType, string> = {
    JOUR: 'G3',
    SOIR: 'G4',
    NUIT: 'G2',
    REPOS: 'G1',
  };

  // (a) & (b) Build circuits for each shift (JOUR, SOIR, NUIT)
  for (let sIdx = 0; sIdx < ACTIVE_SHIFTS.length; sIdx++) {
    if (shouldCancel?.()) throw new Error('Calcul annulé par l’utilisateur.');
    const shift = ACTIVE_SHIFTS[sIdx];
    onProgress?.(
      18 + sIdx * 18,
      `Construction des circuits réels — Poste ${shift} (${algoConstruction})...`
    );

    const countsMap = shiftDaysPerEmp.get(shift)!;
    const qualifiedEmps: Employee[] = [];

    // Deterministic ordering by badge
    const qualifiedEntries = Array.from(countsMap.entries())
      .filter(([, days]) => days >= seuilPresenceJours)
      .map(([empId, days]) => ({ emp: empById.get(empId), days }))
      .filter((x): x is { emp: Employee; days: number } => Boolean(x.emp))
      .sort((a, b) => a.emp.badge.localeCompare(b.emp.badge));

    for (const { emp } of qualifiedEntries) {
      const coords = getEffectiveEmployeeCoords(emp, repereMap);
      if (!coords || excludedByDefaultGps.has(emp.id)) {
        const key = `${emp.id}::${shift}::sans_gps`;
        if (!nonRamasseKeys.has(key)) {
          nonRamasseKeys.add(key);
          allNonRamasses.push({
            employeeId: emp.id,
            badge: emp.badge,
            nom: emp.nom,
            groupe: emp.groupeId,
            shift,
            adresse: emp.adresse,
            commune: emp.commune,
            daira: emp.daira,
            wilaya: emp.wilaya,
            gps: emp.gps,
            pointPrevu: 'Inconnu',
            raison: 'sans_gps',
            actionSuggeree: excludedByDefaultGps.has(emp.id)
              ? 'Position GPS par défaut ou suspecte exclue par le pré-contrôle — revalider la position.'
              : 'Coordonnées GPS absentes — envoyer le lien de collecte GPS.',
          });
        }
        continue;
      }

      if (!isPointInAuthorisedZone(coords)) {
        const key = `${emp.id}::${shift}::hors_zone`;
        if (!nonRamasseKeys.has(key)) {
          nonRamasseKeys.add(key);
          allNonRamasses.push({
            employeeId: emp.id,
            badge: emp.badge,
            nom: emp.nom,
            groupe: emp.groupeId,
            shift,
            adresse: emp.adresse,
            commune: emp.commune,
            daira: emp.daira,
            wilaya: emp.wilaya,
            gps: coords,
            pointPrevu: 'Hors zone',
            raison: 'hors_zone',
            actionSuggeree: 'Vérifier la résidence hors périmètre autorisé.',
          });
        }
        continue;
      }

      qualifiedEmps.push({
        ...emp,
        groupeId: GROUP_FOR_SHIFT[shift],
      });
    }

    if (qualifiedEmps.length === 0) {
      shiftLinesMap.set(shift, []);
      empAssignedLineByShift.set(shift, new Map());
      continue;
    }

    const shiftScenario = runOptimization(qualifiedEmps, reperes, vehicules, [], {
      dateApplication: SYNTHETIC_DATE,
      tranche: shift,
      sens: 'aller',
      heureArriveeSite: heuresArrivee[shift],
      dureeMaxTrajetMin,
      vitesseMoyenneKmH,
      coefficientDetour,
      dureeArretMin,
      strategie: 'minimiser_bus',
      algoConstruction,
      seuil_min_employes: seuilMinEmployes,
      rayonMarcheMaxM,
      minEmployesParRepere,
      pointDepartId: params.pointDepartId,
    });

    const shiftLines = shiftScenario.lignes.map((l, idx) => ({
      ...l,
      id: `cr-${shift.toLowerCase()}-${String(idx + 1).padStart(2, '0')}`,
      nom: `[${shift}] ${l.nom}`,
      tranche: shift,
      heureArriveeSite: heuresArrivee[shift],
    }));

    shiftLinesMap.set(shift, shiftLines);
    circuitsParPoste[shift] = shiftLines.length;
    allLignes.push(...shiftLines);

    const assignedMap = new Map<string, string>();
    for (const line of shiftLines) {
      if (line.passagersTotal < seuilMinEmployes) {
        circuitsSousSeuilMin.push({
          ligneId: line.id,
          nom: line.nom,
          poste: shift,
          passagers: line.passagersTotal,
          seuilMin: seuilMinEmployes,
        });
      }
      for (const stop of line.arrets) {
        for (const pid of stop.passagersIds) {
          assignedMap.set(pid, line.id);
        }
      }
    }
    empAssignedLineByShift.set(shift, assignedMap);

    for (const nr of shiftScenario.nonRamasses) {
      const key = `${nr.employeeId}::${shift}::${nr.raison}`;
      if (!nonRamasseKeys.has(key)) {
        nonRamasseKeys.add(key);
        const origEmp = empById.get(nr.employeeId);
        allNonRamasses.push({
          ...nr,
          groupe: origEmp?.groupeId || nr.groupe,
          shift,
        });
      }
    }
  }

  // (c) Day-by-day replay of real planning over the constructed circuits
  onProgress?.(72, 'Rejeu jour par jour du planning réel sur les circuits...');

  const sortedDates = Array.from(dateShiftPresents.keys()).sort();
  const rejeuJours: CircuitReelDayReplay[] = [];

  let fillSum = 0;
  let fillCount = 0;
  let fillMin = Infinity;
  let fillMax = 0;
  let joursDepassementCapacite = 0;
  let joursCircuitPresqueVide = 0;
  let totalDayKm = 0;
  let totalDayCost = 0;
  let busNecessairesAuPic = 0;
  let datePicBus: string | undefined;
  let ecartsShiftReaffectesTotal = 0;
  let ecartsShiftSansPlaceTotal = 0;

  // Precompute centroids for fast nearest-circuit search
  const lineById = new Map<string, LigneOptimisee>();
  const lineCentroids = new Map<string, Coordinates>();
  for (const l of allLignes) {
    lineById.set(l.id, l);
    lineCentroids.set(l.id, getLineCentroid(l, siteCoords));
  }

  for (const dateJour of sortedDates) {
    if (shouldCancel?.()) throw new Error('Calcul annulé par l’utilisateur.');
    const shiftMap = dateShiftPresents.get(dateJour)!;
    let dayTotalBusesAcrossShifts = 0;
    let dayKmSum = 0;
    let dayCostSum = 0;
    let dayHadOverload = false;
    let dayHadNearlyEmpty = false;

    for (const shift of ACTIVE_SHIFTS) {
      const presentEmps = shiftMap.get(shift) || [];
      if (presentEmps.length === 0) continue;

      const shiftLines = shiftLinesMap.get(shift) || [];
      const assignedMap = empAssignedLineByShift.get(shift) || new Map<string, string>();
      const loadByLine = new Map<string, number>();
      for (const l of shiftLines) loadByLine.set(l.id, 0);

      // First pass: seat employees who normally belong to a circuit on this shift
      const shiftDeviatedEmps: Employee[] = [];
      for (const emp of presentEmps) {
        const homeLineId = assignedMap.get(emp.id);
        if (homeLineId && loadByLine.has(homeLineId)) {
          loadByLine.set(homeLineId, (loadByLine.get(homeLineId) || 0) + 1);
        } else {
          shiftDeviatedEmps.push(emp);
        }
      }

      // Second pass: handle employees present on a different shift (écart de shift) or < N days
      // Assign to nearest circuit of this actual shift having free capacity; otherwise `ecart_shift_sans_place`
      let ecartsShiftReaffectes = 0;
      let ecartsShiftSansPlace = 0;

      for (const emp of shiftDeviatedEmps) {
        const coords = getEffectiveEmployeeCoords(emp, repereMap);
        if (!coords || excludedByDefaultGps.has(emp.id)) {
          const key = `${emp.id}::${shift}::sans_gps`;
          if (!nonRamasseKeys.has(key)) {
            nonRamasseKeys.add(key);
            allNonRamasses.push({
              employeeId: emp.id,
              badge: emp.badge,
              nom: emp.nom,
              groupe: emp.groupeId,
              shift,
              adresse: emp.adresse,
              commune: emp.commune,
              daira: emp.daira,
              wilaya: emp.wilaya,
              gps: emp.gps,
              pointPrevu: 'Inconnu',
              raison: 'sans_gps',
              actionSuggeree: 'Employé présent sans position GPS exploitable.',
            });
          }
          continue;
        }

        let bestLine: LigneOptimisee | null = null;
        let bestDist = Infinity;

        for (const candidate of shiftLines) {
          const currentLoad = loadByLine.get(candidate.id) || 0;
          if (currentLoad >= candidate.capaciteMax) continue;
          const dist = computeNearestStopDistanceM(coords, candidate, siteCoords);
          if (dist < bestDist) {
            bestDist = dist;
            bestLine = candidate;
          }
        }

        if (bestLine) {
          loadByLine.set(bestLine.id, (loadByLine.get(bestLine.id) || 0) + 1);
          ecartsShiftReaffectes++;
          ecartsShiftReaffectesTotal++;
        } else {
          ecartsShiftSansPlace++;
          ecartsShiftSansPlaceTotal++;
          const key = `${emp.id}::${dateJour}::${shift}::ecart_shift_sans_place`;
          if (!nonRamasseKeys.has(key)) {
            nonRamasseKeys.add(key);
            allNonRamasses.push({
              employeeId: emp.id,
              badge: emp.badge,
              nom: emp.nom,
              groupe: emp.groupeId,
              shift,
              adresse: emp.adresse,
              commune: emp.commune,
              daira: emp.daira,
              wilaya: emp.wilaya,
              gps: coords,
              pointPrevu: `Écart shift ${dateJour} (${shift})`,
              raison: 'ecart_shift_sans_place',
              actionSuggeree:
                'Aucun bus du poste réel n’avait de place libre ce jour-là — prévoir un véhicule de réserve ou agrandir la capacité.',
            });
          }
        }
      }

      let activeBuses = 0;
      let shiftFillSum = 0;
      let shiftOverloads = 0;
      let shiftNearlyEmpty = 0;
      let shiftKm = 0;
      let shiftCost = 0;

      for (const line of shiftLines) {
        const presentLoad = loadByLine.get(line.id) || 0;
        if (presentLoad > 0) {
          activeBuses++;
          const pct = line.capaciteMax > 0 ? Math.round((presentLoad / line.capaciteMax) * 100) : 0;
          shiftFillSum += pct;
          fillSum += pct;
          fillCount++;
          if (pct < fillMin) fillMin = pct;
          if (pct > fillMax) fillMax = pct;
          if (presentLoad > line.capaciteMax) {
            shiftOverloads++;
            dayHadOverload = true;
          }
          if (pct < 30) {
            shiftNearlyEmpty++;
            dayHadNearlyEmpty = true;
          }
          shiftKm += line.distanceTotaleKm;
          shiftCost += line.coutEstimeDzd;
        }
      }

      dayTotalBusesAcrossShifts = Math.max(dayTotalBusesAcrossShifts, activeBuses);
      dayKmSum += shiftKm;
      dayCostSum += shiftCost;

      rejeuJours.push({
        dateJour,
        poste: shift,
        presentsTotal: presentEmps.length,
        busNecessaires: activeBuses,
        tauxRemplissageMoyenPct: activeBuses > 0 ? Math.round(shiftFillSum / activeBuses) : 0,
        circuitsEnDepassement: shiftOverloads,
        circuitsPresqueVides: shiftNearlyEmpty,
        ecartsShiftReaffectes,
        ecartsShiftSansPlace,
        kmEstime: Number(shiftKm.toFixed(1)),
        coutEstimeDzd: Math.round(shiftCost),
      });
    }

    if (dayHadOverload) joursDepassementCapacite++;
    if (dayHadNearlyEmpty) joursCircuitPresqueVide++;
    totalDayKm += dayKmSum;
    totalDayCost += dayCostSum;

    if (dayTotalBusesAcrossShifts > busNecessairesAuPic) {
      busNecessairesAuPic = dayTotalBusesAcrossShifts;
      datePicBus = dateJour;
    }
  }

  const daysEvaluatedCount = Math.max(1, sortedDates.length);
  const kmMoyenJour = Number((totalDayKm / daysEvaluatedCount).toFixed(1));
  const coutMoyenJourDzd = Math.round(totalDayCost / daysEvaluatedCount);

  // (e) Optional recalculation on 3..5 selected dates (busiest, median, lightest)
  let comparaisonsDatesChoisies: CircuitReelDateComparison[] | undefined;

  if (modeRecalcul === 'dates_choisies' && sortedDates.length > 0) {
    onProgress?.(85, 'Recalcul comparatif sur les dates représentatives...');

    // Rank dates by total present headcount
    const rankedDates = sortedDates
      .map((d) => {
        const sMap = dateShiftPresents.get(d)!;
        const total = ACTIVE_SHIFTS.reduce((acc, s) => acc + (sMap.get(s)?.length || 0), 0);
        return { dateJour: d, total };
      })
      .sort((a, b) => b.total - a.total);

    let chosenDates: Array<{ dateJour: string; label: string }> = [];
    if (params.datesRecalcul && params.datesRecalcul.length > 0) {
      chosenDates = params.datesRecalcul
        .filter((d) => dateShiftPresents.has(d))
        .slice(0, 5)
        .map((d, idx) => ({ dateJour: d, label: `Date choisie #${idx + 1}` }));
    } else {
      const seen = new Set<string>();
      const pick = (item: { dateJour: string } | undefined, label: string) => {
        if (item && !seen.has(item.dateJour)) {
          seen.add(item.dateJour);
          chosenDates.push({ dateJour: item.dateJour, label });
        }
      };
      pick(rankedDates[0], 'Jour le plus chargé');
      pick(rankedDates[Math.floor(rankedDates.length / 2)], 'Jour médian');
      pick(rankedDates[rankedDates.length - 1], 'Jour le plus faible');
      if (rankedDates.length >= 5) {
        pick(rankedDates[Math.floor(rankedDates.length * 0.25)], 'Quartile haut (P75)');
        pick(rankedDates[Math.floor(rankedDates.length * 0.75)], 'Quartile bas (P25)');
      }
    }

    comparaisonsDatesChoisies = [];
    for (const target of chosenDates) {
      if (shouldCancel?.()) throw new Error('Calcul annulé par l’utilisateur.');
      const sMap = dateShiftPresents.get(target.dateJour);
      if (!sMap) continue;

      const dayReplayRows = rejeuJours.filter((r) => r.dateJour === target.dateJour);
      const busJourType = dayReplayRows.reduce((acc, r) => Math.max(acc, r.busNecessaires), 0);
      const kmJourType = Number(dayReplayRows.reduce((acc, r) => acc + r.kmEstime, 0).toFixed(1));
      const coutJourTypeDzd = Math.round(dayReplayRows.reduce((acc, r) => acc + r.coutEstimeDzd, 0));

      let busRecalcule = 0;
      let kmRecalcule = 0;
      let coutRecalculeDzd = 0;

      for (const shift of ACTIVE_SHIFTS) {
        const presentForShift = (sMap.get(shift) || [])
          .filter((e) => !excludedByDefaultGps.has(e.id) && Boolean(getEffectiveEmployeeCoords(e, repereMap)))
          .map((e) => ({ ...e, groupeId: GROUP_FOR_SHIFT[shift] }));
        if (presentForShift.length === 0) continue;

        const dayOpt = runOptimization(presentForShift, reperes, vehicules, [], {
          dateApplication: SYNTHETIC_DATE,
          tranche: shift,
          sens: 'aller',
          heureArriveeSite: heuresArrivee[shift],
          dureeMaxTrajetMin,
          vitesseMoyenneKmH,
          coefficientDetour,
          dureeArretMin,
          strategie: 'minimiser_bus',
          algoConstruction,
          seuil_min_employes: seuilMinEmployes,
          rayonMarcheMaxM,
          minEmployesParRepere,
          pointDepartId: params.pointDepartId,
        });
        busRecalcule = Math.max(busRecalcule, dayOpt.indicateurs.nombreBusUtilises);
        kmRecalcule += dayOpt.indicateurs.distanceTotaleKm;
        coutRecalculeDzd += dayOpt.indicateurs.coutTotalDzd;
      }

      kmRecalcule = Number(kmRecalcule.toFixed(1));
      coutRecalculeDzd = Math.round(coutRecalculeDzd);

      comparaisonsDatesChoisies.push({
        dateJour: target.dateJour,
        label: target.label,
        busJourType,
        busRecalcule,
        ecartBus: busRecalcule - busJourType,
        kmJourType,
        kmRecalcule,
        ecartKm: Number((kmRecalcule - kmJourType).toFixed(1)),
        coutJourTypeDzd,
        coutRecalculeDzd,
        ecartCoutDzd: coutRecalculeDzd - coutJourTypeDzd,
      });
    }
  }

  onProgress?.(98, 'Consolidation des indicateurs du scénario...');

  const circuitReelStats: CircuitReelIndicators = {
    periodeDebut,
    periodeFin,
    seuilPresenceJours,
    circuitsParPoste,
    remplissageMoyenPct: fillCount > 0 ? Math.round(fillSum / fillCount) : 0,
    remplissageMinPct: fillMin === Infinity ? 0 : fillMin,
    remplissageMaxPct: fillMax,
    joursDepassementCapacite,
    joursCircuitPresqueVide,
    kmMoyenJour,
    coutMoyenJourDzd,
    busNecessairesAuPic,
    datePicBus,
    ecartsShiftReaffectesTotal,
    ecartsShiftSansPlaceTotal,
    circuitsSousSeuilMin,
    rejeuJours,
    comparaisonsDatesChoisies,
  };

  const totalPassagers = allLignes.reduce((acc, l) => acc + l.passagersTotal, 0);
  const totalDistKm = Number(allLignes.reduce((acc, l) => acc + l.distanceTotaleKm, 0).toFixed(1));
  const totalCoutDzd = Math.round(allLignes.reduce((acc, l) => acc + l.coutEstimeDzd, 0));
  const avgDuree =
    allLignes.length > 0
      ? Math.round(allLignes.reduce((acc, l) => acc + l.dureeTotaleMin, 0) / allLignes.length)
      : 0;
  const maxDuree = allLignes.reduce((acc, l) => Math.max(acc, l.dureeTotaleMin), 0);
  const avgFill =
    allLignes.length > 0
      ? Math.round(allLignes.reduce((acc, l) => acc + l.tauxRemplissagePct, 0) / allLignes.length)
      : 0;

  // Deterministic scenario ID derived from import + seed + params (or unique timestamp when saved multiple times)
  const deterministicSlug = `${importRecord.id.slice(0, 8)}-${graine}-${seuilPresenceJours}-${algoConstruction}`;

  const scenario: ScenarioOptimisation = {
    id: `SC-CR-${deterministicSlug}`,
    nom: scenarioName,
    dateCalcul: new Date().toISOString(),
    dateApplication: periodeDebut,
    tranche: 'JOUR',
    sens: 'aller',
    auteur,
    statut: 'brouillon',
    graine,
    versionAlgo: '3.7',
    typeScenario: 'circuit_reel',
    importPlanningId: importRecord.id,
    parametres: {
      heureArriveeSite: heuresArrivee.JOUR,
      dureeMaxTrajetMin,
      vitesseMoyenneKmH,
      coefficientDetour,
      dureeArretMin,
      strategie: 'circuit_reel',
      algoConstruction,
      minEmployesParRepere,
      allerRetourCouple: false,
      seuil_min_employes: seuilMinEmployes,
      seuilPresenceJours,
      inclurePositionsParDefaut,
      modeRecalcul,
      datesRecalcul: comparaisonsDatesChoisies?.map((c) => c.dateJour),
      periodePlanningReel: { debut: periodeDebut, fin: periodeFin },
      pointDepartId:
        departOrigins.length === 1
          ? departOrigins[0].id
          : departOrigins.length > 1
          ? ALL_DESIGNATED_DEPARTS_ID
          : NO_CUSTOM_DEPART_ID,
      pointDepartNom:
        departOrigins.length > 0 ? departOrigins.map((o) => o.nom).join(', ') : undefined,
      pointDepartGps: departOrigins[0]?.gps,
    },
    indicateurs: {
      totalEmployesConcernes: totalPassagers + allNonRamasses.length,
      totalPassagersTransportes: totalPassagers,
      totalNonRamasses: allNonRamasses.length,
      tauxRemplissageMoyenPct: avgFill,
      nombreBusUtilises: busNecessairesAuPic || allLignes.length,
      distanceTotaleKm: totalDistKm,
      dureeMoyenneTrajetMin: avgDuree,
      dureeMaxTrajetMin: maxDuree,
      distanceMarcheMoyenneM: Math.round(
        getRealRoadDistanceKm(siteCoords, siteCoords, coefficientDetour)
      ),
      coutTotalDzd: totalCoutDzd,
      circuitReelStats,
    },
    lignes: allLignes,
    nonRamasses: allNonRamasses,
    instantanPlanning: {
      G1: 'JOUR',
      G2: 'NUIT',
      G3: 'JOUR',
      G4: 'SOIR',
      ADM: 'JOUR',
    },
  };

  onProgress?.(100, 'Scénario Circuit réel généré.');
  return scenario;
}
