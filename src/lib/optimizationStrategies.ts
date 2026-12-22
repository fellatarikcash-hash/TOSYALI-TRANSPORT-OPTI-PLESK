import { SITE_TOSYALI } from '../config/site';
import { Employee, Repere, Vehicule, LigneOptimisee, ArretLigne } from '../types';
import { ScenarioConfig, StrategieConstruction } from './optimizationTypes';
import { estimateRoadDistanceKm, estimateRoadDurationMin } from './geo';
import { CircuitEndpoint, resolveDepartureOrigins } from './circuitEndpoint';

function buildGenericLines(
  demande: Employee[],
  reperes: Repere[],
  vehicules: Vehicule[],
  config: ScenarioConfig,
  sortingFn?: (a: Employee, b: Employee) => number
): LigneOptimisee[] {
  const activeVehicles = vehicules.length > 0 ? vehicules : [
    { id: 'v-default', nom: 'Bus Standard 50', numeroBus: 'B-50', type: 'bus_50' as const, capacite: 50, nombreDisponible: 10, couleur: '#E11D48', immatriculation: '00000-31-01', statut: 'disponible' as const, prestataire: 'Tosyali', coutKmDzd: 80, coutFixeJourDzd: 2500 }
  ];
  const defaultVeh = activeVehicles[0];
  const departOrigins = resolveDepartureOrigins(reperes, config.pointDepartId);

  const lines: LigneOptimisee[] = [];
  const cap = config.contraintes.capaciteMax || defaultVeh.capacite || 50;
  const consumedIds = new Set<string>();
  let lineCounter = 1;

  for (const origin of departOrigins) {
    const originEmps = demande.filter((e) => e.repereId === origin.id && !consumedIds.has(e.id));
    let buf: Employee[] = [];
    for (const emp of originEmps) {
      consumedIds.add(emp.id);
      buf.push(emp);
      if (buf.length >= cap) {
        lines.push(createLineFromEmployees(buf, lineCounter++, defaultVeh, config, origin));
        buf = [];
      }
    }
    if (buf.length > 0) {
      lines.push(createLineFromEmployees(buf, lineCounter++, defaultVeh, config, origin));
    }
  }

  const remainingDemande = demande.filter((e) => !consumedIds.has(e.id));
  const sortedEmps = sortingFn ? [...remainingDemande].sort(sortingFn) : [...remainingDemande];
  let currentEmps: Employee[] = [];

  for (const emp of sortedEmps) {
    currentEmps.push(emp);
    if (currentEmps.length >= cap) {
      lines.push(createLineFromEmployees(currentEmps, lineCounter++, defaultVeh, config));
      currentEmps = [];
    }
  }

  if (currentEmps.length > 0) {
    lines.push(createLineFromEmployees(currentEmps, lineCounter++, defaultVeh, config));
  }

  return lines;
}

function createLineFromEmployees(
  employees: Employee[],
  index: number,
  vehicule: Vehicule,
  config: ScenarioConfig,
  pinnedOrigin?: CircuitEndpoint
): LigneOptimisee {
  const siteCoords = SITE_TOSYALI.coordonnees;
  const communeMap = new Map<string, Employee[]>();
  employees.forEach((e) => {
    const c = e.commune || 'Centre';
    if (!communeMap.has(c)) communeMap.set(c, []);
    communeMap.get(c)!.push(e);
  });

  const arrets: ArretLigne[] = [];
  let totalKm = 0;
  let prevCoords = pinnedOrigin ? pinnedOrigin.gps : siteCoords;

  communeMap.forEach((emps, commune) => {
    const rep = emps.find((e) => e.gps)?.gps || prevCoords;
    const dist =
      arrets.length === 0 && !pinnedOrigin
        ? 0
        : estimateRoadDistanceKm(prevCoords, rep, config.contraintes.coefficientDetour);
    totalKm += dist;

    arrets.push({
      ordre: arrets.length + 1,
      nomArret: `Arrêt ${commune}`,
      gps: rep,
      nombrePassagers: emps.length,
      passagersIds: emps.map((e) => e.id),
      estRamassageDomicile: false,
      distanceDepuisPrecedentKm: Number(dist.toFixed(1)),
      tempsDepuisPrecedentMin: Math.max(2, Math.round((dist / 45) * 60)),
      heurePassage: '07:15',
    });
    prevCoords = rep;
  });

  const distRetour = estimateRoadDistanceKm(prevCoords, siteCoords, config.contraintes.coefficientDetour);
  totalKm += distRetour;

  const dureeMin = estimateRoadDurationMin(totalKm, config.contraintes.vitesseMoyenneKmH);
  const coutDzd = Math.round(totalKm * (vehicule.coutKmDzd || 80) + (vehicule.coutFixeJourDzd || 2000));

  const polyCoords: [number, number][] = arrets.map((a) => [a.gps.lat, a.gps.lng]);
  polyCoords.push([siteCoords.lat, siteCoords.lng]);

  return {
    id: `ligne-${index}-${Date.now()}`,
    nom: `Ligne ${index < 10 ? '0' + index : index} - ${arrets[0]?.nomArret || 'Zone'}`,
    vehiculeId: vehicule.id,
    nomVehicule: vehicule.nom,
    typeVehicule: vehicule.type,
    capaciteMax: vehicule.capacite,
    tranche: 'JOUR',
    sens: 'aller',
    heureDepart: '06:45',
    heureArriveeSite: '07:45',
    distanceTotaleKm: Number(totalKm.toFixed(1)),
    dureeTotaleMin: dureeMin,
    passagersTotal: employees.length,
    tauxRemplissagePct: Math.round((employees.length / vehicule.capacite) * 100),
    coutEstimeDzd: coutDzd,
    couleurTrace: vehicule.couleur || '#E11D48',
    arrets,
    polylineCoords: polyCoords,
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
