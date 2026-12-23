import {
  AbsencePlanifiee,
  Employee,
  OfflineAction,
  OfflineConflictInfo,
  ProjectionMensuelle,
  Repere,
  ScenarioOptimisation,
} from '../types';
import { getApiAuthToken } from './api';
import { getEmployeeBirthYear } from './birthYear';
import { StorageService } from './storage';
import {
  createEmployeeInSupabase,
  deleteAbsenceInSupabase,
  fetchEmployeeServerSnapshot,
  fetchProjectionServerSnapshot,
  fetchRepereServerSnapshot,
  fetchScenarioServerSnapshot,
  isNetworkOfflineError,
  saveAbsenceToSupabase,
  saveProjectionToSupabase,
  saveScenarioToSupabase,
  submitPublicCollectInSupabase,
  updateEmployeeInSupabase,
  updateRepereInSupabase,
} from './supabase';

export interface ReplayQueueResult {
  remainingQueue: OfflineAction[];
  syncedCount: number;
  skippedDuplicateCount: number;
  conflictCount: number;
  errorCount: number;
  offlineStopped: boolean;
  lastError?: string;
}

function approxEqual(a?: number | null, b?: number | null, eps = 0.00001): boolean {
  if ((a === undefined || a === null) && (b === undefined || b === null)) return true;
  if (a === undefined || a === null || b === undefined || b === null) return false;
  return Math.abs(Number(a) - Number(b)) <= eps;
}

function detectEmployeeConflict(action: OfflineAction, serverRow: any): OfflineConflictInfo | null {
  if (!serverRow) return null;
  const base = action.baseSnapshot as Employee | undefined;
  const local = action.payload as Employee;

  // Check explicit version or updated_at first
  const serverVersion = typeof serverRow.version === 'number' ? serverRow.version : 1;
  const baseVersion = action.baseVersion ?? base?.version ?? 1;
  const serverUpdatedAt = serverRow.updated_at || serverRow.created_at || undefined;

  let changedOnServer = false;
  if (typeof serverRow.version === 'number' && action.baseVersion !== undefined && serverVersion > baseVersion) {
    changedOnServer = true;
  } else if (action.baseUpdatedAt && serverUpdatedAt && serverUpdatedAt !== action.baseUpdatedAt) {
    changedOnServer = true;
  } else if (base) {
    const serverNom = `${serverRow.prenom ? `${serverRow.prenom} ` : ''}${serverRow.nom || ''}`.trim();
    const baseNom = (base.nom || '').trim();
    const serverLat = serverRow.latitude !== null && serverRow.latitude !== undefined ? Number(serverRow.latitude) : undefined;
    const serverLng = serverRow.longitude !== null && serverRow.longitude !== undefined ? Number(serverRow.longitude) : undefined;
    const serverService = serverRow.service || 'G1';
    const serverActif = serverRow.statut !== 'Inactif';

    if (
      (baseNom && serverNom && baseNom !== serverNom) ||
      !approxEqual(base.gps?.lat, serverLat) ||
      !approxEqual(base.gps?.lng, serverLng) ||
      (base.groupeId && serverService !== base.groupeId) ||
      base.actif !== serverActif
    ) {
      changedOnServer = true;
    }
  }

  if (!changedOnServer) return null;

  const serverNom = `${serverRow.prenom ? `${serverRow.prenom} ` : ''}${serverRow.nom || ''}`.trim();
  return {
    entityType: 'employee',
    entityId: local.badge,
    entityLabel: `Employé ${local.badge} (${local.nom})`,
    localVersion: action.version,
    serverVersion,
    serverUpdatedAt,
    localData: local,
    serverData: serverRow,
    summaryLocal: `${local.nom} · Groupe ${local.groupeId} · GPS ${local.gps ? `${local.gps.lat.toFixed(5)}, ${local.gps.lng.toFixed(5)}` : 'Aucun'}`,
    summaryServer: `${serverNom || local.badge} · Groupe ${serverRow.service || 'G1'} · GPS ${serverRow.latitude != null && serverRow.longitude != null ? `${Number(serverRow.latitude).toFixed(5)}, ${Number(serverRow.longitude).toFixed(5)}` : 'Aucun'}`,
  };
}

function detectRepereConflict(action: OfflineAction, serverRow: any): OfflineConflictInfo | null {
  if (!serverRow) return null;
  const base = action.baseSnapshot as Repere | undefined;
  const local = (action.payload?.repere || action.payload) as Repere;

  const serverVersion = typeof serverRow.version === 'number' ? serverRow.version : 1;
  const baseVersion = action.baseVersion ?? base?.version ?? 1;
  const serverUpdatedAt = serverRow.updated_at || serverRow.created_at || undefined;

  let changedOnServer = false;
  if (typeof serverRow.version === 'number' && action.baseVersion !== undefined && serverVersion > baseVersion) {
    changedOnServer = true;
  } else if (action.baseUpdatedAt && serverUpdatedAt && serverUpdatedAt !== action.baseUpdatedAt) {
    changedOnServer = true;
  } else if (base) {
    const serverLat = serverRow.latitude !== null && serverRow.latitude !== undefined ? Number(serverRow.latitude) : undefined;
    const serverLng = serverRow.longitude !== null && serverRow.longitude !== undefined ? Number(serverRow.longitude) : undefined;
    if (
      (base.nom && serverRow.nom && base.nom !== serverRow.nom) ||
      !approxEqual(base.gps?.lat, serverLat) ||
      !approxEqual(base.gps?.lng, serverLng)
    ) {
      changedOnServer = true;
    }
  }

  if (!changedOnServer) return null;

  return {
    entityType: 'repere',
    entityId: local.id,
    entityLabel: `Repère "${local.nom}"`,
    localVersion: action.version,
    serverVersion,
    serverUpdatedAt,
    localData: local,
    serverData: serverRow,
    summaryLocal: `${local.nom} · GPS ${local.gps.lat.toFixed(5)}, ${local.gps.lng.toFixed(5)}`,
    summaryServer: `${serverRow.nom} · GPS ${Number(serverRow.latitude).toFixed(5)}, ${Number(serverRow.longitude).toFixed(5)}`,
  };
}

function detectScenarioConflict(action: OfflineAction, serverRow: any): OfflineConflictInfo | null {
  if (!serverRow) return null;
  const local = (action.payload?.scenario || action.payload) as ScenarioOptimisation;
  const serverVersion = typeof serverRow.version === 'number' ? serverRow.version : 1;
  const baseVersion = action.baseVersion ?? local.version ?? 0;
  const serverUpdatedAt = serverRow.modifie_le || serverRow.cree_le || undefined;

  const changedOnServer =
    (baseVersion > 0 && serverVersion > baseVersion) ||
    Boolean(action.baseUpdatedAt && serverUpdatedAt && serverUpdatedAt !== action.baseUpdatedAt);

  if (!changedOnServer) return null;

  return {
    entityType: 'scenario',
    entityId: local.id,
    entityLabel: `Scénario "${local.nom}"`,
    localVersion: action.version,
    serverVersion,
    serverUpdatedAt,
    localData: local,
    serverData: serverRow,
    summaryLocal: `${local.nom} · ${local.lignes.length} lignes · Statut ${local.statut}`,
    summaryServer: `${serverRow.nom} · Version serveur v${serverVersion} · Modifié le ${serverUpdatedAt ? new Date(serverUpdatedAt).toLocaleString('fr-FR') : 'récemment'}`,
  };
}

function detectProjectionConflict(action: OfflineAction, serverRow: any): OfflineConflictInfo | null {
  if (!serverRow) return null;
  const local = (action.payload?.projection || action.payload) as ProjectionMensuelle;
  const serverVersion = typeof serverRow.version === 'number' ? serverRow.version : 1;
  const baseVersion = action.baseVersion ?? local.version ?? 0;
  const serverUpdatedAt = serverRow.modifie_le || serverRow.cree_le || undefined;

  const changedOnServer =
    (baseVersion > 0 && serverVersion > baseVersion) ||
    Boolean(action.baseUpdatedAt && serverUpdatedAt && serverUpdatedAt !== action.baseUpdatedAt);

  if (!changedOnServer) return null;

  return {
    entityType: 'projection',
    entityId: local.id,
    entityLabel: `Projection ${local.mois}`,
    localVersion: action.version,
    serverVersion,
    serverUpdatedAt,
    localData: local,
    serverData: serverRow,
    summaryLocal: `Mois ${local.mois} · ${local.synthese.coutMoisTotalDzd.toLocaleString()} DZD`,
    summaryServer: `Mois ${serverRow.mois} · Version serveur v${serverVersion}`,
  };
}

async function executeActionOnSupabase(
  action: OfflineAction,
  actorName?: string
): Promise<{ success: boolean; error?: string; isOffline?: boolean }> {
  switch (action.type) {
    case 'employe_create': {
      const emp = action.payload as Employee;
      const res = await createEmployeeInSupabase(emp);
      return { success: res.success, error: res.error, isOffline: !res.success && isNetworkOfflineError(res.error) };
    }
    case 'employe_update': {
      const emp = (action.payload?.employee || action.payload) as Employee;
      const res = await updateEmployeeInSupabase(emp);
      return { success: res.success, error: res.error, isOffline: !res.success && isNetworkOfflineError(res.error) };
    }
    case 'collecte': {
      const emp = (action.payload?.employee || action.payload) as Employee;
      const res = getApiAuthToken()
        ? await updateEmployeeInSupabase(emp)
        : await submitPublicCollectInSupabase(emp, getEmployeeBirthYear(emp));
      return { success: res.success, error: res.error, isOffline: !res.success && isNetworkOfflineError(res.error) };
    }
    case 'repere_update': {
      const rep = (action.payload?.repere || action.payload) as Repere;
      const prevNom = action.payload?.previousNom as string | undefined;
      const res = await updateRepereInSupabase(rep, prevNom);
      return { success: res.success, error: res.error, isOffline: !res.success && isNetworkOfflineError(res.error) };
    }
    case 'scenario_save':
    case 'ajustement_ligne': {
      const sc = (action.payload?.scenario || action.payload) as ScenarioOptimisation;
      const res = await saveScenarioToSupabase(sc, actorName || action.payload?.creePar);
      return { success: res.success, error: res.error, isOffline: res.isOffline };
    }
    case 'projection_save': {
      const proj = (action.payload?.projection || action.payload) as ProjectionMensuelle;
      const res = await saveProjectionToSupabase(proj, actorName || action.payload?.creePar);
      return { success: res.success, error: res.error, isOffline: res.isOffline };
    }
    case 'absence_save': {
      const abs = (action.payload?.absence || action.payload) as AbsencePlanifiee;
      const res = await saveAbsenceToSupabase(abs, actorName || action.payload?.creePar);
      return { success: res.success, error: res.error, isOffline: res.isOffline };
    }
    case 'absence_delete': {
      const id = typeof action.payload === 'string' ? action.payload : action.payload?.id;
      if (!id) return { success: true };
      const res = await deleteAbsenceInSupabase(id);
      return { success: res.success, error: res.error, isOffline: !res.success && isNetworkOfflineError(res.error) };
    }
    case 'proposition_position': {
      // Propositions without remote table are acknowledged idempotently
      return { success: true };
    }
    default:
      return { success: true };
  }
}

let activeReplayPromise: Promise<ReplayQueueResult> | null = null;

function isPublicActionType(type: OfflineAction['type']): boolean {
  return type === 'collecte' || type === 'proposition_position';
}

/**
 * Replays queued offline actions strictly in order (version / timestamp ascending),
 * ensuring idempotence (no duplicate execution) and conflict detection against server state.
 */
export async function replayOfflineQueue(actorName?: string): Promise<ReplayQueueResult> {
  if (activeReplayPromise) {
    return activeReplayPromise;
  }
  activeReplayPromise = replayOfflineQueueInternal(actorName).finally(() => {
    activeReplayPromise = null;
  });
  return activeReplayPromise;
}

async function replayOfflineQueueInternal(actorName?: string): Promise<ReplayQueueResult> {
  const hasAuth = Boolean(getApiAuthToken());
  const rawQueue = StorageService.getOfflineQueue();
  const ordered = [...rawQueue].sort((a, b) => {
    if (a.version !== b.version) return a.version - b.version;
    return a.timestamp.localeCompare(b.timestamp);
  });

  const processedKeys = new Set(StorageService.getProcessedIdempotencyKeys());
  const remaining: OfflineAction[] = [];
  let syncedCount = 0;
  let skippedDuplicateCount = 0;
  let conflictCount = 0;
  let errorCount = 0;
  let offlineStopped = false;
  let lastError: string | undefined;

  for (let i = 0; i < ordered.length; i++) {
    const action = ordered[i];

    // Idempotence : ne jamais rejouer deux fois la même opération
    if (processedKeys.has(action.idempotencyKey)) {
      skippedDuplicateCount++;
      continue;
    }

    // Ne pas envoyer d'opérations réservées à l'administration sans session authentifiée (évite les 401)
    if (!hasAuth && !isPublicActionType(action.type)) {
      remaining.push(action);
      continue;
    }

    // Si une opération est déjà en conflit non résolu, la conserver pour arbitrage utilisateur
    if (action.statut === 'conflit' && action.conflict) {
      remaining.push(action);
      conflictCount++;
      continue;
    }

    if (offlineStopped || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      offlineStopped = true;
      remaining.push(action);
      continue;
    }

    // 1. Vérification de conflit serveur avant d'écrire
    try {
      let conflict: OfflineConflictInfo | null = null;
      if (hasAuth && (action.type === 'employe_update' || action.type === 'collecte')) {
        const emp = (action.payload?.employee || action.payload) as Employee;
        if (emp?.badge) {
          const serverRow = await fetchEmployeeServerSnapshot(emp.badge);
          conflict = detectEmployeeConflict(action, serverRow);
        }
      } else if (action.type === 'repere_update') {
        const rep = (action.payload?.repere || action.payload) as Repere;
        if (rep) {
          const serverRow = await fetchRepereServerSnapshot(rep.id, action.payload?.previousNom || rep.nom);
          conflict = detectRepereConflict(action, serverRow);
        }
      } else if (action.type === 'scenario_save' || action.type === 'ajustement_ligne') {
        const sc = (action.payload?.scenario || action.payload) as ScenarioOptimisation;
        if (sc?.id) {
          const serverRow = await fetchScenarioServerSnapshot(sc.id);
          conflict = detectScenarioConflict(action, serverRow);
        }
      } else if (action.type === 'projection_save') {
        const proj = (action.payload?.projection || action.payload) as ProjectionMensuelle;
        if (proj?.id) {
          const serverRow = await fetchProjectionServerSnapshot(proj.id);
          conflict = detectProjectionConflict(action, serverRow);
        }
      }

      if (conflict) {
        remaining.push({
          ...action,
          statut: 'conflit',
          conflict,
          errorMessage: `Conflit détecté sur ${conflict.entityLabel} : la donnée a été modifiée côté serveur.`,
        });
        conflictCount++;
        continue;
      }
    } catch (err: any) {
      if (isNetworkOfflineError(err)) {
        offlineStopped = true;
        remaining.push(action);
        continue;
      }
      // Si la lecture du snapshot échoue hors coupure réseau, on laisse l'écriture renvoyer l'erreur exacte
    }

    // 2. Exécution de l'opération confirmée dans Supabase
    const execRes = await executeActionOnSupabase(action, actorName);
    if (execRes.isOffline) {
      offlineStopped = true;
      remaining.push({ ...action, statut: 'en_attente' });
      continue;
    }

    if (!execRes.success) {
      errorCount++;
      lastError = execRes.error || 'Échec de synchronisation Supabase';
      remaining.push({
        ...action,
        statut: 'erreur',
        errorMessage: lastError,
      });
      continue;
    }

    // Succès confirmé : marquer la clé d'idempotence traitée
    StorageService.markIdempotencyKeyProcessed(action.idempotencyKey);
    processedKeys.add(action.idempotencyKey);
    syncedCount++;
  }

  StorageService.saveOfflineQueue(remaining);

  return {
    remainingQueue: remaining,
    syncedCount,
    skippedDuplicateCount,
    conflictCount,
    errorCount,
    offlineStopped,
    lastError,
  };
}

/**
 * Resolves a single conflict action in the offline queue.
 * - keep_local: forces local payload onto Supabase and marks operation processed.
 * - keep_server: discards local queued operation so server state wins.
 */
export async function resolveOfflineConflictAction(
  actionId: string,
  choice: 'keep_local' | 'keep_server',
  actorName?: string
): Promise<{
  success: boolean;
  remainingQueue: OfflineAction[];
  error?: string;
}> {
  const queue = StorageService.getOfflineQueue();
  const target = queue.find((a) => a.id === actionId);
  if (!target) {
    return { success: true, remainingQueue: queue };
  }

  if (choice === 'keep_local') {
    const res = await executeActionOnSupabase(target, actorName);
    if (!res.success) {
      return {
        success: false,
        remainingQueue: queue,
        error: res.error || 'Impossible d’appliquer votre version locale sur Supabase.',
      };
    }
  }

  StorageService.markIdempotencyKeyProcessed(target.idempotencyKey);
  const nextQueue = queue.filter((a) => a.id !== actionId);
  StorageService.saveOfflineQueue(nextQueue);
  return { success: true, remainingQueue: nextQueue };
}
