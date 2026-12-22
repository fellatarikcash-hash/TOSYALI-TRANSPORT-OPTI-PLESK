import * as d3 from 'd3';
import { Coordinates, Employee, Repere } from '../types';
import { calculateHaversineDistanceM } from './geo';

export type HeatmapScopeMode = 'all' | 'around_stops';

export interface StopDensityMetric {
  repereId: string;
  nom: string;
  commune: string;
  wilaya: string;
  gps: Coordinates;
  rayonMarcheM: number;
  nearbyEmployeesCount: number;
  nearestAssignedCount: number;
  densityPerKm2: number;
  tier: 'tres_forte' | 'forte' | 'moderee' | 'faible';
  intensityRatio: number; // 0..1 normalized against max stop count
}

export interface UnderservedPocket {
  id: string;
  commune: string;
  wilaya: string;
  center: Coordinates;
  employeeCount: number;
  avgDistanceToNearestStopM: number;
}

export interface D3ClusterDensityAnalysis {
  totalGeolocatedEmployees: number;
  employeesWithinStopRadius: number;
  employeesOutsideStopRadius: number;
  coverageRatePct: number;
  maxStopNearbyCount: number;
  meanStopNearbyCount: number;
  p90StopNearbyCount: number;
  topHotspots: StopDensityMetric[];
  allStopMetrics: StopDensityMetric[];
  tierCounts: {
    tres_forte: number;
    forte: number;
    moderee: number;
    faible: number;
  };
  underservedPockets: UnderservedPocket[];
  employeeWithinStopIds: Set<string>;
}

/**
 * Calcule les contours de densité 2D (Kernel Density Estimation) via d3.contourDensity
 * sur un ensemble de points projetés en pixels écran.
 */
export function computeD3DensityContours(
  projectedPoints: [number, number][],
  width: number,
  height: number,
  bandwidthPx = 28,
  thresholds = 18
): { contours: d3.ContourMultiPolygon[]; maxValue: number } {
  if (projectedPoints.length === 0 || width <= 0 || height <= 0) {
    return { contours: [], maxValue: 0 };
  }

  const safeBandwidth = Math.max(10, Math.min(80, bandwidthPx));
  const safeThresholds = Math.max(6, Math.min(28, thresholds));

  const generator = d3
    .contourDensity<[number, number]>()
    .x((d) => d[0])
    .y((d) => d[1])
    .size([width, height])
    .cellSize(4)
    .bandwidth(safeBandwidth)
    .thresholds(safeThresholds);

  const contours = generator(projectedPoints);
  const maxValue = d3.max(contours, (c) => c.value) ?? 0;

  return { contours, maxValue };
}

/**
 * Échelle chromatique thermique D3 (jaune doré → orange → rouge cramoisi)
 * calibrée pour rester lisible sur fond cartographique OpenStreetMap.
 */
export function createD3HeatmapColorScale(maxValue: number): d3.ScaleSequential<string> {
  const safeMax = maxValue > 0 ? maxValue : 1;
  return d3.scaleSequential(d3.interpolateYlOrRd).domain([0, safeMax]);
}

/**
 * Génère les couleurs d'aperçu pour la légende dégradée de la carte thermique D3.
 */
export function getD3HeatmapLegendStops(steps = 6): string[] {
  const scale = d3.scaleSequential(d3.interpolateYlOrRd).domain([0, steps - 1]);
  return d3.range(steps).map((i) => scale(i));
}

/**
 * Analyse spatiale des regroupements de salariés autour des points de ramassage
 * à l'aide de d3.quadtree (recherche spatiale rapide), d3.rollup et des statistiques D3.
 */
export function analyzePickupStopDensityWithD3(
  employees: Employee[],
  reperes: Repere[],
  defaultCatchmentM = 700
): D3ClusterDensityAnalysis {
  const validEmployees = employees.filter(
    (e) =>
      e.actif !== false &&
      e.gps &&
      typeof e.gps.lat === 'number' &&
      typeof e.gps.lng === 'number' &&
      !Number.isNaN(e.gps.lat) &&
      !Number.isNaN(e.gps.lng)
  );

  const validReperes = reperes.filter(
    (r) =>
      r.gps &&
      typeof r.gps.lat === 'number' &&
      typeof r.gps.lng === 'number' &&
      !Number.isNaN(r.gps.lat) &&
      !Number.isNaN(r.gps.lng)
  );

  const employeeWithinStopIds = new Set<string>();

  if (validEmployees.length === 0 || validReperes.length === 0) {
    return {
      totalGeolocatedEmployees: validEmployees.length,
      employeesWithinStopRadius: 0,
      employeesOutsideStopRadius: validEmployees.length,
      coverageRatePct: 0,
      maxStopNearbyCount: 0,
      meanStopNearbyCount: 0,
      p90StopNearbyCount: 0,
      topHotspots: [],
      allStopMetrics: [],
      tierCounts: { tres_forte: 0, forte: 0, moderee: 0, faible: 0 },
      underservedPockets: [],
      employeeWithinStopIds,
    };
  }

  // 1. Index spatial D3 Quadtree sur les coordonnées (lng, lat) des salariés
  const empQuadtree = d3
    .quadtree<Employee>()
    .x((e) => e.gps!.lng)
    .y((e) => e.gps!.lat)
    .addAll(validEmployees);

  // 2. Index spatial D3 Quadtree sur les points de ramassage pour trouver l'arrêt le plus proche
  const repQuadtree = d3
    .quadtree<Repere>()
    .x((r) => r.gps.lng)
    .y((r) => r.gps.lat)
    .addAll(validReperes);

  // Assignation au point de ramassage le plus proche + détection des salariés hors rayon
  const nearestCountByStopId = new Map<string, number>();
  const outsideEmployees: { emp: Employee; nearestDistM: number }[] = [];

  for (const emp of validEmployees) {
    const nearest = repQuadtree.find(emp.gps!.lng, emp.gps!.lat);
    if (!nearest) continue;
    const distM = calculateHaversineDistanceM(emp.gps!, nearest.gps);
    const radiusM = nearest.rayonMarcheM || defaultCatchmentM;
    if (distM <= radiusM) {
      employeeWithinStopIds.add(emp.id);
      nearestCountByStopId.set(nearest.id, (nearestCountByStopId.get(nearest.id) || 0) + 1);
    } else {
      outsideEmployees.push({ emp, nearestDistM: distM });
    }
  }

  // 3. Requête de fenêtre spatiale dans empQuadtree autour de chaque point de ramassage
  const rawMetrics = validReperes.map((rep) => {
    const radiusM = rep.rayonMarcheM || defaultCatchmentM;
    // Conversion approximative rayon (m) → degrés (1° lat ≈ 111 320 m)
    const dLat = radiusM / 111320;
    const cosLat = Math.max(0.2, Math.cos((rep.gps.lat * Math.PI) / 180));
    const dLng = radiusM / (111320 * cosLat);

    const minX = rep.gps.lng - dLng;
    const maxX = rep.gps.lng + dLng;
    const minY = rep.gps.lat - dLat;
    const maxY = rep.gps.lat + dLat;

    let nearbyCount = 0;

    empQuadtree.visit((node, x0, y0, x1, y1) => {
      if (x0 > maxX || x1 < minX || y0 > maxY || y1 < minY) {
        return true; // Élague la branche hors fenêtre
      }
      if (!('length' in node)) {
        let leaf: d3.QuadtreeLeaf<Employee> | undefined = node;
        while (leaf) {
          const e = leaf.data;
          if (e.gps) {
            const d = calculateHaversineDistanceM(rep.gps, e.gps);
            if (d <= radiusM) {
              nearbyCount += 1;
              employeeWithinStopIds.add(e.id);
            }
          }
          leaf = leaf.next;
        }
      }
      return false;
    });

    const areaKm2 = Math.PI * Math.pow(radiusM / 1000, 2);
    const densityPerKm2 = areaKm2 > 0 ? Math.round(nearbyCount / areaKm2) : 0;

    let tier: StopDensityMetric['tier'] = 'faible';
    if (nearbyCount >= 80) tier = 'tres_forte';
    else if (nearbyCount >= 40) tier = 'forte';
    else if (nearbyCount >= 15) tier = 'moderee';

    return {
      repereId: rep.id,
      nom: rep.nom,
      commune: rep.commune || 'Oran',
      wilaya: rep.wilaya || 'Oran',
      gps: rep.gps,
      rayonMarcheM: radiusM,
      nearbyEmployeesCount: nearbyCount,
      nearestAssignedCount: nearestCountByStopId.get(rep.id) || 0,
      densityPerKm2,
      tier,
      intensityRatio: 0,
    };
  });

  const maxStopNearbyCount = d3.max(rawMetrics, (m) => m.nearbyEmployeesCount) ?? 0;
  const countsSorted = rawMetrics
    .map((m) => m.nearbyEmployeesCount)
    .filter((n) => n > 0)
    .sort(d3.ascending);

  const meanStopNearbyCount = countsSorted.length > 0 ? Math.round((d3.mean(countsSorted) ?? 0) * 10) / 10 : 0;
  const p90StopNearbyCount = countsSorted.length > 0 ? Math.round(d3.quantile(countsSorted, 0.9) ?? 0) : 0;

  const allStopMetrics: StopDensityMetric[] = rawMetrics
    .map((m) => ({
      ...m,
      intensityRatio: maxStopNearbyCount > 0 ? m.nearbyEmployeesCount / maxStopNearbyCount : 0,
    }))
    .sort((a, b) => b.nearbyEmployeesCount - a.nearbyEmployeesCount);

  const tierCounts = {
    tres_forte: allStopMetrics.filter((m) => m.tier === 'tres_forte').length,
    forte: allStopMetrics.filter((m) => m.tier === 'forte').length,
    moderee: allStopMetrics.filter((m) => m.tier === 'moderee').length,
    faible: allStopMetrics.filter((m) => m.tier === 'faible').length,
  };

  // 4. Agrégation D3 (d3.rollup) des poches de salariés hors rayon (> 700m) sur grille ~1.2 km
  const gridDeg = 0.011;
  const pocketGroups = d3.group(outsideEmployees, (item) => {
    const gx = Math.floor(item.emp.gps!.lng / gridDeg);
    const gy = Math.floor(item.emp.gps!.lat / gridDeg);
    return `${gx}_${gy}`;
  });

  const underservedPockets: UnderservedPocket[] = [];
  pocketGroups.forEach((items, key) => {
    if (items.length < 3) return;
    const meanLat = d3.mean(items, (d) => d.emp.gps!.lat) ?? items[0].emp.gps!.lat;
    const meanLng = d3.mean(items, (d) => d.emp.gps!.lng) ?? items[0].emp.gps!.lng;
    const avgDist = Math.round(d3.mean(items, (d) => d.nearestDistM) ?? 0);
    // Commune majoritaire dans la poche
    const communeCounts = d3.rollup(
      items,
      (v) => v.length,
      (d) => d.emp.commune || 'Zone périphérique'
    );
    let dominantCommune = 'Zone périphérique';
    let maxC = 0;
    communeCounts.forEach((cnt, comm) => {
      if (cnt > maxC) {
        maxC = cnt;
        dominantCommune = comm;
      }
    });
    underservedPockets.push({
      id: `pocket-${key}`,
      commune: dominantCommune,
      wilaya: items[0].emp.wilaya || 'Oran',
      center: { lat: Number(meanLat.toFixed(6)), lng: Number(meanLng.toFixed(6)) },
      employeeCount: items.length,
      avgDistanceToNearestStopM: avgDist,
    });
  });

  underservedPockets.sort((a, b) => b.employeeCount - a.employeeCount);

  const withinCount = employeeWithinStopIds.size;
  const outsideCount = Math.max(0, validEmployees.length - withinCount);
  const coverageRatePct =
    validEmployees.length > 0 ? Math.round((withinCount / validEmployees.length) * 1000) / 10 : 0;

  return {
    totalGeolocatedEmployees: validEmployees.length,
    employeesWithinStopRadius: withinCount,
    employeesOutsideStopRadius: outsideCount,
    coverageRatePct,
    maxStopNearbyCount,
    meanStopNearbyCount,
    p90StopNearbyCount,
    topHotspots: allStopMetrics.slice(0, 6),
    allStopMetrics,
    tierCounts,
    underservedPockets: underservedPockets.slice(0, 5),
    employeeWithinStopIds,
  };
}
