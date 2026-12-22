import { Employee, Repere, Coordinates } from '../types';
import { calculateHaversineDistanceM, autoDetermineLocation } from './geo';

export const DEFAULT_WALKING_RADIUS_M = 700;
export const DEFAULT_MIN_EMPLOYEES_PER_REPERE = 2;
export const MIN_WALKING_RADIUS_M = 100;
export const MAX_WALKING_RADIUS_M = 3000;
export const MIN_EMPLOYEES_THRESHOLD = 1;
export const MAX_EMPLOYEES_THRESHOLD = 100;

export interface ClusteringOptions {
  /** Distance maximale de marche à pied (m) pour qu'un employé atteigne un repère (défaut : 700 m) */
  rayonMarcheM: number;
  /** Nombre minimum d'employés requis pour former un point de repère (défaut : 2) */
  minEmployesParRepere: number;
  /** Conserver et rattacher en priorité les repères verrouillés / figés existants (défaut : true) */
  lockExisting: boolean;
}

export const DEFAULT_CLUSTERING_OPTIONS: ClusteringOptions = {
  rayonMarcheM: DEFAULT_WALKING_RADIUS_M,
  minEmployesParRepere: DEFAULT_MIN_EMPLOYEES_PER_REPERE,
  lockExisting: true,
};

export function normalizeClusteringOptions(
  options?: Partial<ClusteringOptions>
): ClusteringOptions {
  const rawRayon = Number(options?.rayonMarcheM);
  const rayonMarcheM = Number.isFinite(rawRayon) && rawRayon > 0
    ? Math.max(MIN_WALKING_RADIUS_M, Math.min(MAX_WALKING_RADIUS_M, Math.round(rawRayon)))
    : DEFAULT_WALKING_RADIUS_M;

  const rawMinEmp = Number(options?.minEmployesParRepere);
  const minEmployesParRepere = Number.isFinite(rawMinEmp) && rawMinEmp >= 1
    ? Math.max(MIN_EMPLOYEES_THRESHOLD, Math.min(MAX_EMPLOYEES_THRESHOLD, Math.floor(rawMinEmp)))
    : DEFAULT_MIN_EMPLOYEES_PER_REPERE;

  const lockExisting = options?.lockExisting !== undefined ? Boolean(options.lockExisting) : true;

  return {
    rayonMarcheM,
    minEmployesParRepere,
    lockExisting,
  };
}

export interface ClusteringResult {
  reperesGeneres: Repere[];
  reperesMisAJour: Repere[];
  employesAssignes: {
    employeeId: string;
    repereId?: string;
    modeRamassage: 'repere' | 'domicile';
    distanceMarcheM: number;
  }[];
  rapport: {
    totalEmployesTraites: number;
    totalEmployesAvecGps: number;
    totalEmployesSansGps: number;
    nombreReperesCrees: number;
    nombreReperesVerrouillesUtilises: number;
    nombreEmployesRattaches: number;
    nombreEmployesRattachesVerrouilles: number;
    nombreEmployesRattachesGeneres: number;
    nombreEmployesIsoles: number; // EF-96
    distanceMarcheMoyenneM: number;
    distanceMarcheMaxM: number;
    rayonMarcheAppliqueM: number;
    minEmployesApplique: number;
    reglesRespectees: boolean;
  };
}

/**
 * Strict radius-bounded spatial clustering (EF-95, EF-96, EF-98, EF-100):
 * 1. Every employee grouped to a pickup point walks at most `rayonMarcheM` (default 700 m).
 * 2. Every generated pickup point strictly gathers at least `minEmployesParRepere` employees (default 2).
 * 3. Employees who cannot reach an existing locked stop within `rayonMarcheM` and cannot form a
 *    cluster of >= `minEmployesParRepere` within `rayonMarcheM` are flagged as isolated (`domicile`).
 * Uses a 2D spatial grid hash for O(N) neighbor lookup on large employee workforces (5,000+).
 */
export function performSpatialClustering(
  employees: Employee[],
  existingReperes: Repere[],
  options?: Partial<ClusteringOptions>
): ClusteringResult {
  const opts = normalizeClusteringOptions(options);
  const { rayonMarcheM, minEmployesParRepere, lockExisting } = opts;

  const activeWithGps = employees.filter(
    (e) =>
      e.actif &&
      e.hasGps &&
      e.gps &&
      Number.isFinite(e.gps.lat) &&
      Number.isFinite(e.gps.lng)
  );
  const activeWithoutGps = employees.filter(
    (e) =>
      e.actif &&
      (!e.hasGps || !e.gps || !Number.isFinite(e.gps.lat) || !Number.isFinite(e.gps.lng))
  );

  // Keep existing locked / SQL-frozen active repères when lockExisting is enabled
  const lockedReperes = lockExisting
    ? existingReperes.filter(
        (r) =>
          r.actif !== false &&
          (r.verrouille || r.estPermanent) &&
          r.gps &&
          Number.isFinite(r.gps.lat) &&
          Number.isFinite(r.gps.lng)
      )
    : [];

  // Phase 1: Attach employees within max walking distance (rayonMarcheM, default 700 m) of locked repères
  const assignedToLocked: { employeeId: string; repereId: string; distanceM: number }[] = [];
  const unassignedEmployees: Employee[] = [];

  for (const emp of activeWithGps) {
    let closestLocked: Repere | null = null;
    let minLockedDist = Infinity;

    for (const rep of lockedReperes) {
      const dist = calculateHaversineDistanceM(emp.gps!, rep.gps);
      if (dist <= rayonMarcheM && dist < minLockedDist) {
        minLockedDist = dist;
        closestLocked = rep;
      }
    }

    if (closestLocked) {
      assignedToLocked.push({
        employeeId: emp.id,
        repereId: closestLocked.id,
        distanceM: Math.min(rayonMarcheM, Math.round(minLockedDist)),
      });
    } else {
      unassignedEmployees.push(emp);
    }
  }

  // Phase 2: Spatial-grid strict radius-bounded medoid clustering on unassigned employees
  const n = unassignedEmployees.length;
  const formedClusters: { medoid: Coordinates; members: Employee[] }[] = [];
  const isolatedEmployees: Employee[] = [];

  if (n > 0) {
    // Grid cell sizing slightly larger than rayonMarcheM so 3x3 cells cover 100% of neighbors
    const latStep = Math.max(0.001, (rayonMarcheM * 1.05) / 111000);
    // cos(36°) ≈ 0.809 for Western Algeria (Oran / Tosyali latitude ~35.77°N)
    const lngStep = Math.max(0.001, (rayonMarcheM * 1.05) / (111000 * 0.8));

    const grid = new Map<string, number[]>();
    const cellCoords: [number, number][] = new Array(n);

    for (let i = 0; i < n; i++) {
      const gps = unassignedEmployees[i].gps!;
      const cx = Math.floor(gps.lat / latStep);
      const cy = Math.floor(gps.lng / lngStep);
      cellCoords[i] = [cx, cy];
      const key = `${cx}:${cy}`;
      const bucket = grid.get(key);
      if (bucket) {
        bucket.push(i);
      } else {
        grid.set(key, [i]);
      }
    }

    // Precompute symmetric neighbor adjacency lists within strict `rayonMarcheM`
    const neighbors: number[][] = new Array(n);
    const activeCount = new Int32Array(n);

    for (let i = 0; i < n; i++) {
      const [cx, cy] = cellCoords[i];
      const gpsI = unassignedEmployees[i].gps!;
      const list: number[] = [];

      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const bucket = grid.get(`${cx + dx}:${cy + dy}`);
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b++) {
            const j = bucket[b];
            if (j === i) {
              list.push(j);
            } else {
              const dist = calculateHaversineDistanceM(gpsI, unassignedEmployees[j].gps!);
              if (dist <= rayonMarcheM) {
                list.push(j);
              }
            }
          }
        }
      }

      neighbors[i] = list;
      activeCount[i] = list.length;
    }

    const assigned = new Uint8Array(n);

    while (true) {
      let bestIdx = -1;
      let bestCount = minEmployesParRepere - 1;
      let bestSumDist = Infinity;

      for (let i = 0; i < n; i++) {
        if (assigned[i] === 1) continue;
        const cnt = activeCount[i];
        if (cnt < minEmployesParRepere) continue;

        if (cnt > bestCount) {
          bestIdx = i;
          bestCount = cnt;
          bestSumDist = Infinity; // Lazily compute only when needed on ties
        } else if (cnt === bestCount && bestIdx !== -1) {
          if (bestSumDist === Infinity) {
            const gpsBest = unassignedEmployees[bestIdx].gps!;
            let sBest = 0;
            for (const nb of neighbors[bestIdx]) {
              if (assigned[nb] === 0) {
                sBest += calculateHaversineDistanceM(gpsBest, unassignedEmployees[nb].gps!);
              }
            }
            bestSumDist = sBest;
          }
          const gpsI = unassignedEmployees[i].gps!;
          let sI = 0;
          for (const nb of neighbors[i]) {
            if (assigned[nb] === 0) {
              sI += calculateHaversineDistanceM(gpsI, unassignedEmployees[nb].gps!);
            }
          }
          if (sI < bestSumDist) {
            bestIdx = i;
            bestSumDist = sI;
          }
        }
      }

      // No remaining center can gather >= minEmployesParRepere within rayonMarcheM
      if (bestIdx === -1) break;

      // Initial strictly radius-bounded member indices around bestIdx
      const initialMembers: number[] = [];
      for (const nb of neighbors[bestIdx]) {
        if (assigned[nb] === 0) {
          initialMembers.push(nb);
        }
      }

      if (initialMembers.length < minEmployesParRepere) {
        // Defensive guard (should not occur because activeCount is exact)
        break;
      }

      // Refine medoid among cluster members ONLY if the candidate keeps 100% of members within rayonMarcheM
      let bestMedoidIdx = bestIdx;
      let minTotalDist = Infinity;

      // Cap pairwise medoid check if a cluster is huge to guarantee instant execution
      const medoidCandidates =
        initialMembers.length <= 120
          ? initialMembers
          : [bestIdx, ...initialMembers.filter((_, idx) => idx % Math.ceil(initialMembers.length / 80) === 0)];

      for (const candIdx of medoidCandidates) {
        const candGps = unassignedEmployees[candIdx].gps!;
        let sumDist = 0;
        let allWithinRadius = true;

        for (const mIdx of initialMembers) {
          const d = calculateHaversineDistanceM(candGps, unassignedEmployees[mIdx].gps!);
          if (d > rayonMarcheM) {
            allWithinRadius = false;
            break;
          }
          sumDist += d;
        }

        if (allWithinRadius && sumDist < minTotalDist) {
          minTotalDist = sumDist;
          bestMedoidIdx = candIdx;
        }
      }

      // Include any still-unassigned employee within <= rayonMarcheM of the refined medoid
      const memberSet = new Set<number>(initialMembers);
      for (const nb of neighbors[bestMedoidIdx]) {
        if (assigned[nb] === 0) {
          memberSet.add(nb);
        }
      }

      const finalMemberIndices = Array.from(memberSet);

      // Mark members assigned and decrement activeCount of all their neighbors in O(deg)
      for (const mIdx of finalMemberIndices) {
        assigned[mIdx] = 1;
      }
      for (const mIdx of finalMemberIndices) {
        const nbList = neighbors[mIdx];
        for (let k = 0; k < nbList.length; k++) {
          activeCount[nbList[k]]--;
        }
      }

      formedClusters.push({
        medoid: unassignedEmployees[bestMedoidIdx].gps!,
        members: finalMemberIndices.map((mIdx) => unassignedEmployees[mIdx]),
      });
    }

    // All remaining unassigned employees cannot satisfy both rules -> isolated home pickup (EF-96)
    for (let i = 0; i < n; i++) {
      if (assigned[i] === 0) {
        isolatedEmployees.push(unassignedEmployees[i]);
      }
    }
  }

  // Generate Repères from strictly valid clusters (EF-95, EF-98, EF-99)
  const newReperes: Repere[] = [];
  const employesAssignes: ClusteringResult['employesAssignes'] = [];

  for (const item of assignedToLocked) {
    employesAssignes.push({
      employeeId: item.employeeId,
      repereId: item.repereId,
      modeRamassage: 'repere',
      distanceMarcheM: item.distanceM,
    });
  }

  const batchStamp = Date.now().toString().slice(-4);

  formedClusters.forEach(({ medoid, members }, idx) => {
    const loc = autoDetermineLocation(medoid);
    const repereId = `REP-GEN-${batchStamp}-${idx + 1}`;
    const repereNom = `Arrêt ${loc.commune} - R${idx + 1} (${members.length} emp.)`;

    const repere: Repere = {
      id: repereId,
      nom: repereNom,
      adresse: `${loc.commune}, ${loc.daira}, ${loc.wilaya}`,
      commune: loc.commune,
      daira: loc.daira,
      wilaya: loc.wilaya,
      region: loc.region,
      gps: {
        lat: Number(medoid.lat.toFixed(6)),
        lng: Number(medoid.lng.toFixed(6)),
      },
      rayonMarcheM,
      type: 'place_publique',
      capaciteAttente: Math.max(30, members.length * 2),
      voieSecurisee: true,
      verrouille: false, // Remains to be validated by planner (EF-99)
      actif: true,
      origine: 'genere',
      statut: 'a_valider',
      localisationAuto: true,
      effectifRattache: members.length,
    };

    newReperes.push(repere);

    for (const emp of members) {
      const dist = Math.min(rayonMarcheM, Math.round(calculateHaversineDistanceM(emp.gps!, medoid)));
      employesAssignes.push({
        employeeId: emp.id,
        repereId,
        modeRamassage: 'repere',
        distanceMarcheM: dist,
      });
    }
  });

  // Isolated employees (EF-96): Picked up at home directly
  for (const emp of isolatedEmployees) {
    employesAssignes.push({
      employeeId: emp.id,
      modeRamassage: 'domicile',
      distanceMarcheM: 0,
    });
  }

  // Calculate statistics (EF-100)
  const walkingDistances = employesAssignes
    .filter((a) => a.modeRamassage === 'repere')
    .map((a) => a.distanceMarcheM);

  const avgWalk =
    walkingDistances.length > 0
      ? Math.round(walkingDistances.reduce((acc, d) => acc + d, 0) / walkingDistances.length)
      : 0;
  const maxWalk = walkingDistances.length > 0 ? Math.max(...walkingDistances) : 0;

  const lockedCounts = new Map<string, number>();
  for (const item of assignedToLocked) {
    lockedCounts.set(item.repereId, (lockedCounts.get(item.repereId) || 0) + 1);
  }
  const updatedLockedReperes = lockedReperes.map((r) => ({
    ...r,
    effectifRattache: lockedCounts.get(r.id) || 0,
  }));

  const nombreReperesVerrouillesUtilises = updatedLockedReperes.filter(
    (r) => (r.effectifRattache || 0) > 0
  ).length;
  const nombreEmployesRattachesVerrouilles = assignedToLocked.length;
  const nombreEmployesRattachesGeneres = formedClusters.reduce((acc, c) => acc + c.members.length, 0);

  const reglesRespectees =
    maxWalk <= rayonMarcheM &&
    newReperes.every((r) => (r.effectifRattache || 0) >= minEmployesParRepere);

  return {
    reperesGeneres: newReperes,
    reperesMisAJour: [...updatedLockedReperes, ...newReperes],
    employesAssignes,
    rapport: {
      totalEmployesTraites: activeWithGps.length,
      totalEmployesAvecGps: activeWithGps.length,
      totalEmployesSansGps: activeWithoutGps.length,
      nombreReperesCrees: newReperes.length,
      nombreReperesVerrouillesUtilises,
      nombreEmployesRattaches: nombreEmployesRattachesVerrouilles + nombreEmployesRattachesGeneres,
      nombreEmployesRattachesVerrouilles,
      nombreEmployesRattachesGeneres,
      nombreEmployesIsoles: isolatedEmployees.length,
      distanceMarcheMoyenneM: avgWalk,
      distanceMarcheMaxM: maxWalk,
      rayonMarcheAppliqueM: rayonMarcheM,
      minEmployesApplique: minEmployesParRepere,
      reglesRespectees,
    },
  };
}
