import { SITE_TOSYALI } from '../config/site';
import { Coordinates, Repere, ScenarioOptimisation } from '../types';

export const SITE_TOSYALI_ENDPOINT_ID = 'SITE_TOSYALI';
export const NO_CUSTOM_DEPART_ID = 'NONE';
export const ALL_DESIGNATED_DEPARTS_ID = 'ALL_DESIGNATED';

export interface CircuitEndpoint {
  id: string;
  nom: string;
  commune: string;
  wilaya: string;
  gps: Coordinates;
  isSiteTosyali: boolean;
  repere?: Repere;
}

export function getConvergenceSiteEndpoint(): CircuitEndpoint {
  return {
    id: SITE_TOSYALI_ENDPOINT_ID,
    nom: SITE_TOSYALI.nom,
    commune: SITE_TOSYALI.commune,
    wilaya: SITE_TOSYALI.wilaya,
    gps: { ...SITE_TOSYALI.coordonnees },
    isSiteTosyali: true,
  };
}

export function getDefaultSiteTosyaliEndpoint(): CircuitEndpoint {
  return getConvergenceSiteEndpoint();
}

export function isValidEndpointCoords(gps?: Coordinates | null): gps is Coordinates {
  return Boolean(
    gps &&
      typeof gps.lat === 'number' &&
      typeof gps.lng === 'number' &&
      Number.isFinite(gps.lat) &&
      Number.isFinite(gps.lng) &&
      (gps.lat !== 0 || gps.lng !== 0)
  );
}

/**
 * Retourne tous les points de ramassage désignés comme points de départ de circuit
 * (en privilégiant les points actifs avec coordonnées GPS valides).
 */
export function getDesignatedDepartReperes(reperes: Repere[]): Repere[] {
  const active = reperes.filter(
    (r) => Boolean(r.estDepartCircuit) && r.actif !== false && isValidEndpointCoords(r.gps)
  );
  if (active.length > 0) return active;
  return reperes.filter((r) => Boolean(r.estDepartCircuit) && isValidEndpointCoords(r.gps));
}

/**
 * Retourne le premier point de ramassage désigné comme départ de circuit, s'il existe.
 */
export function getDesignatedDepartRepere(reperes: Repere[]): Repere | undefined {
  return getDesignatedDepartReperes(reperes)[0];
}

export function repereToCircuitEndpoint(repere: Repere): CircuitEndpoint {
  return {
    id: repere.id,
    nom: repere.nom,
    commune: repere.commune || '',
    wilaya: repere.wilaya || '',
    gps: { lat: repere.gps.lat, lng: repere.gps.lng },
    isSiteTosyali: false,
    repere,
  };
}

/**
 * Résout la liste des points de départ dédiés pour les lignes concernées :
 * - 'NONE' ou 'SITE_TOSYALI' => [] (optimisation standard uniquement, convergence Tosyali)
 * - ID d'un repère précis => [ce repère] (une ligne ou plusieurs au besoin au départ de ce point, convergence Tosyali)
 * - 'ALL_DESIGNATED' ou undefined => tous les repères marqués `estDepartCircuit = true`
 */
export function resolveDepartureOrigins(
  reperes: Repere[],
  selectionId?: string | null,
  fallbackSnapshot?: { nom?: string; gps?: Coordinates | null }
): CircuitEndpoint[] {
  if (selectionId === NO_CUSTOM_DEPART_ID || selectionId === SITE_TOSYALI_ENDPOINT_ID) {
    return [];
  }

  if (selectionId && selectionId !== ALL_DESIGNATED_DEPARTS_ID && selectionId.trim()) {
    const found = reperes.find((r) => r.id === selectionId);
    if (found && isValidEndpointCoords(found.gps)) {
      return [repereToCircuitEndpoint(found)];
    }
    if (isValidEndpointCoords(fallbackSnapshot?.gps)) {
      return [
        {
          id: selectionId,
          nom: fallbackSnapshot?.nom?.trim() || 'Point de départ ligne',
          commune: '',
          wilaya: '',
          gps: { lat: fallbackSnapshot.gps.lat, lng: fallbackSnapshot.gps.lng },
          isSiteTosyali: false,
        },
      ];
    }
    return [];
  }

  return getDesignatedDepartReperes(reperes).map(repereToCircuitEndpoint);
}

/**
 * Résout le repère de départ sélectionné dans l'interface (ou le site Tosyali si aucun départ dédié).
 * Note : Le point de convergence de la flotte reste TOUJOURS Tosyali Algérie.
 */
export function resolveCircuitEndpoint(
  reperes: Repere[],
  pointDepartId?: string | null,
  fallbackSnapshot?: { nom?: string; gps?: Coordinates | null }
): CircuitEndpoint {
  if (pointDepartId === SITE_TOSYALI_ENDPOINT_ID || pointDepartId === NO_CUSTOM_DEPART_ID) {
    return getConvergenceSiteEndpoint();
  }

  if (pointDepartId && pointDepartId !== ALL_DESIGNATED_DEPARTS_ID && pointDepartId.trim()) {
    const found = reperes.find((r) => r.id === pointDepartId);
    if (found && isValidEndpointCoords(found.gps)) {
      return repereToCircuitEndpoint(found);
    }
    if (isValidEndpointCoords(fallbackSnapshot?.gps)) {
      return {
        id: pointDepartId,
        nom: fallbackSnapshot?.nom?.trim() || 'Point de départ circuit',
        commune: '',
        wilaya: '',
        gps: { lat: fallbackSnapshot.gps.lat, lng: fallbackSnapshot.gps.lng },
        isSiteTosyali: false,
      };
    }
  }

  const designated = getDesignatedDepartRepere(reperes);
  if (designated) {
    return repereToCircuitEndpoint(designated);
  }

  return getConvergenceSiteEndpoint();
}

/**
 * Retourne les points de départ dédiés utilisés sur les lignes d'un scénario (sans jamais remplacer le site de convergence Tosyali).
 */
export function resolveScenarioDepartureStops(
  scenario?: Pick<ScenarioOptimisation, 'parametres' | 'lignes'> | null,
  reperes: Repere[] = []
): CircuitEndpoint[] {
  if (!scenario) {
    return getDesignatedDepartReperes(reperes).map(repereToCircuitEndpoint);
  }
  const byId = new Map<string, CircuitEndpoint>();

  for (const line of scenario.lignes || []) {
    if (
      line.pointDepartId &&
      line.pointDepartId !== SITE_TOSYALI_ENDPOINT_ID &&
      line.pointDepartId !== NO_CUSTOM_DEPART_ID
    ) {
      if (!byId.has(line.pointDepartId)) {
        const rep = reperes.find((r) => r.id === line.pointDepartId);
        if (rep && isValidEndpointCoords(rep.gps)) {
          byId.set(line.pointDepartId, repereToCircuitEndpoint(rep));
        } else if (isValidEndpointCoords(line.pointDepartGps) && line.pointDepartNom) {
          byId.set(line.pointDepartId, {
            id: line.pointDepartId,
            nom: line.pointDepartNom,
            commune: '',
            wilaya: '',
            gps: line.pointDepartGps,
            isSiteTosyali: false,
          });
        }
      }
    }
  }

  if (byId.size > 0) {
    return Array.from(byId.values());
  }

  const paramId = scenario.parametres?.pointDepartId;
  if (
    paramId &&
    paramId !== SITE_TOSYALI_ENDPOINT_ID &&
    paramId !== NO_CUSTOM_DEPART_ID &&
    paramId !== ALL_DESIGNATED_DEPARTS_ID
  ) {
    return resolveDepartureOrigins(reperes, paramId, {
      nom: scenario.parametres?.pointDepartNom,
      gps: scenario.parametres?.pointDepartGps,
    });
  }

  return [];
}

/**
 * Compatibilité : résout le premier point de départ personnalisé associé au scénario (ou Site Tosyali).
 */
export function resolveScenarioEndpoint(
  scenario?: Pick<ScenarioOptimisation, 'parametres' | 'lignes'> | null,
  reperes: Repere[] = []
): CircuitEndpoint {
  const stops = resolveScenarioDepartureStops(scenario, reperes);
  if (stops.length > 0) return stops[0];
  return getConvergenceSiteEndpoint();
}

export function isSameEndpointCoord(
  a: [number, number] | Coordinates | undefined | null,
  b: Coordinates | undefined | null,
  toleranceDeg = 0.00005
): boolean {
  if (!a || !b) return false;
  const latA = Array.isArray(a) ? a[0] : a.lat;
  const lngA = Array.isArray(a) ? a[1] : a.lng;
  return Math.abs(latA - b.lat) <= toleranceDeg && Math.abs(lngA - b.lng) <= toleranceDeg;
}
