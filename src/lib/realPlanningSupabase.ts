import {
  PlanningReelAnalyseCache,
  PlanningReelDailyStat,
  PlanningReelDeviationReport,
  PlanningReelFormat,
  PlanningReelImport,
  PlanningReelImportStatus,
  PlanningReelLigne,
  PlanningReelMapping,
  PlanningReelRejet,
  PosteReel,
} from '../types';
import {
  apiFetch,
  apiFetchBlob,
  isMissingTableError,
  isNetworkOfflineError,
} from './api';
import { normalizeShiftType } from './planning';
import { REAL_PLANNING_ANALYSIS_SCHEMA_VERSION } from './realPlanning';
import planningReelMigrationSql from '../db/planning_reel_migration.sql?raw';

function normalizePosteReelRecord(raw: unknown): PosteReel {
  const upper = String(raw ?? '').trim().toUpperCase();
  if (
    upper === 'JOUR' ||
    upper === 'SOIR' ||
    upper === 'NUIT' ||
    upper === 'REPOS' ||
    upper === 'ABSENT'
  ) {
    return upper;
  }
  return normalizeShiftType(raw, 'JOUR');
}

export const PLANNING_REEL_MIGRATION_SQL = planningReelMigrationSql;
export const PLANNING_REEL_STORAGE_BUCKET = 'planning-reel';
// Lots de 100 (~701 clés JSON max) pour respecter la limite ModSecurity Plesk (1000 clés/requête)
export const PLANNING_REEL_CHUNK_SIZE = 100;

function mapImportRow(row: any): PlanningReelImport {
  return {
    id: String(row.id),
    nom: String(row.nom || row.nom_fichier || 'Import planning'),
    periodeDebut: String(row.periode_debut || '').slice(0, 10),
    periodeFin: String(row.periode_fin || '').slice(0, 10),
    nomFichier: String(row.nom_fichier || ''),
    formatDetecte: (row.format_detecte === 'large' ? 'large' : 'long') as PlanningReelFormat,
    hashFichier: String(row.hash_fichier || ''),
    nbLignes: Number(row.nb_lignes) || 0,
    nbEmployes: Number(row.nb_employes) || 0,
    nbRejets: Number(row.nb_rejets) || 0,
    statut: (row.statut || 'en_cours') as PlanningReelImportStatus,
    fichierChemin: row.fichier_chemin || null,
    importePar: row.importe_par || null,
    importeLe: row.importe_le || new Date().toISOString(),
    version: typeof row.version === 'number' ? row.version : 1,
    updatedAt: row.updated_at || row.importe_le || undefined,
  };
}

export async function fetchPlanningReelImports(): Promise<{
  data: PlanningReelImport[];
  tableMissing?: boolean;
  error?: string;
}> {
  try {
    const res = await apiFetch<{ data: any[] }>('/planning-reel/imports');
    return { data: (res?.data || []).map(mapImportRow) };
  } catch (err: any) {
    if (isNetworkOfflineError(err)) throw err;
    if (isMissingTableError(err)) return { data: [], tableMissing: true, error: err.message };
    return { data: [], error: err?.message || 'Erreur lecture plannings_reels_imports' };
  }
}

export async function createPlanningReelImportRow(params: {
  id?: string;
  nom: string;
  periodeDebut: string;
  periodeFin: string;
  nomFichier: string;
  formatDetecte: PlanningReelFormat;
  hashFichier: string;
  importePar: string;
}): Promise<{ success: boolean; data?: PlanningReelImport; error?: string; tableMissing?: boolean }> {
  try {
    const res = await apiFetch<{ data: any }>('/planning-reel/imports', {
      method: 'POST',
      body: {
        id: params.id,
        nom: params.nom,
        periode_debut: params.periodeDebut,
        periode_fin: params.periodeFin,
        nom_fichier: params.nomFichier,
        format_detecte: params.formatDetecte,
        hash_fichier: params.hashFichier,
        importe_par: params.importePar,
      },
    });
    return { success: true, data: mapImportRow(res.data) };
  } catch (err: any) {
    if (isMissingTableError(err)) {
      return {
        success: false,
        tableMissing: true,
        error: 'Tables planning réel absentes dans MySQL. Importez database/structure_mysql.sql.',
      };
    }
    return { success: false, error: err?.message || 'Erreur création import planning réel' };
  }
}

export async function updatePlanningReelImportRow(
  importId: string,
  updates: Partial<{
    statut: PlanningReelImportStatus;
    fichier_chemin: string | null;
    nb_lignes: number;
    nb_employes: number;
    nb_rejets: number;
    periode_debut: string;
    periode_fin: string;
  }>
): Promise<{ success: boolean; data?: PlanningReelImport; error?: string }> {
  try {
    const res = await apiFetch<{ data: any }>(`/planning-reel/imports/${encodeURIComponent(importId)}`, {
      method: 'PATCH',
      body: updates,
    });
    return { success: true, data: mapImportRow(res.data) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur mise à jour import' };
  }
}

export async function uploadOriginalPlanningFile(
  importId: string,
  originalFileName: string,
  fileData: Blob | ArrayBuffer
): Promise<{ success: boolean; path?: string; error?: string }> {
  try {
    const blob = fileData instanceof Blob ? fileData : new Blob([fileData], { type: 'application/octet-stream' });
    const formData = new FormData();
    formData.append('file', blob, originalFileName);
    const res = await apiFetch<{ path: string }>(
      `/planning-reel/imports/${encodeURIComponent(importId)}/file?name=${encodeURIComponent(originalFileName)}`,
      { method: 'POST', rawBody: formData }
    );
    return { success: true, path: res?.path };
  } catch (err: any) {
    return { success: false, error: `Échec téléversement fichier : ${err?.message || 'Erreur réseau'}` };
  }
}

export async function downloadOriginalPlanningFile(
  storagePath: string
): Promise<{ success: boolean; blob?: Blob; error?: string }> {
  try {
    const importId = storagePath.split('/')[0];
    const blob = await apiFetchBlob(`/planning-reel/imports/${encodeURIComponent(importId)}/file`);
    return { success: true, blob };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur téléchargement fichier' };
  }
}

export async function removeOriginalPlanningFile(storagePath: string): Promise<void> {
  if (!storagePath) return;
  try {
    const importId = storagePath.split('/')[0];
    await apiFetch(`/planning-reel/imports/${encodeURIComponent(importId)}/file`, { method: 'DELETE' });
  } catch {
    // Best effort cleanup
  }
}

export interface ChunkedUpsertResult {
  success: boolean;
  insertedCount: number;
  lastCompletedChunk: number;
  totalChunks: number;
  isNetworkError?: boolean;
  cancelled?: boolean;
  error?: string;
}

export async function upsertPlanningReelLignesChunked(
  importId: string,
  lignes: PlanningReelLigne[],
  options?: {
    chunkSize?: number;
    startChunkIndex?: number;
    onProgress?: (completedChunks: number, totalChunks: number, rowsDone: number) => void;
    shouldCancel?: () => boolean;
  }
): Promise<ChunkedUpsertResult> {
  const chunkSize = options?.chunkSize || PLANNING_REEL_CHUNK_SIZE;
  const startChunk = Math.max(0, options?.startChunkIndex || 0);
  const totalChunks = Math.max(1, Math.ceil(lignes.length / chunkSize));

  let insertedCount = Math.min(lignes.length, startChunk * chunkSize);
  let lastCompletedChunk = startChunk - 1;

  for (let c = startChunk; c < totalChunks; c++) {
    if (options?.shouldCancel?.()) {
      return {
        success: false,
        insertedCount,
        lastCompletedChunk,
        totalChunks,
        cancelled: true,
        error: 'Import annulé par l’utilisateur.',
      };
    }

    const slice = lignes.slice(c * chunkSize, (c + 1) * chunkSize);
    if (slice.length === 0) break;

    const rows = slice.map((l) => ({
      matricule: l.matricule,
      date_jour: l.dateJour,
      poste_reel: normalizePosteReelRecord(l.posteReel),
      motif_absence: l.motifAbsence ?? null,
      code_origine: l.codeOrigine ?? null,
      groupe_reel: l.groupeReel ?? null,
    }));

    try {
      await apiFetch(`/planning-reel/imports/${encodeURIComponent(importId)}/lignes`, {
        method: 'POST',
        body: { rows },
      });
      insertedCount += slice.length;
      lastCompletedChunk = c;
      options?.onProgress?.(c + 1, totalChunks, insertedCount);
      if (c + 1 < totalChunks) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    } catch (err: any) {
      return {
        success: false,
        insertedCount,
        lastCompletedChunk,
        totalChunks,
        isNetworkError: isNetworkOfflineError(err),
        error: err?.message || 'Coupure réseau lors de l’insertion des lignes.',
      };
    }
  }

  return {
    success: true,
    insertedCount,
    lastCompletedChunk: totalChunks - 1,
    totalChunks,
  };
}

export async function replacePlanningReelRejetsChunked(
  importId: string,
  rejects: PlanningReelRejet[]
): Promise<{ success: boolean; error?: string }> {
  try {
    const endpoint = `/planning-reel/imports/${encodeURIComponent(importId)}/rejets`;
    const mapped = rejects.map((r) => ({
      numero_ligne: r.numeroLigne,
      matricule_brut: r.matriculeBrut,
      motif: r.motif,
      valeur_brute: r.valeurBrute,
    }));
    // Lots de 150 (~752 clés JSON max) pour respecter la limite ModSecurity Plesk (1000 clés/requête)
    const chunkSize = 150;
    if (mapped.length === 0) {
      await apiFetch(endpoint, { method: 'PUT', body: { rejects: [], append: false } });
      return { success: true };
    }
    for (let i = 0; i < mapped.length; i += chunkSize) {
      const slice = mapped.slice(i, i + chunkSize);
      await apiFetch(endpoint, {
        method: 'PUT',
        body: { rejects: slice, append: i > 0 },
      });
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur écriture des rejets' };
  }
}

export async function finaliserImportPlanningRpc(importId: string): Promise<{
  success: boolean;
  summary?: any;
  error?: string;
}> {
  try {
    const res = await apiFetch(`/planning-reel/imports/${encodeURIComponent(importId)}/finalize`, {
      method: 'POST',
    });
    return { success: true, summary: res?.summary };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur finalisation import' };
  }
}

export async function deleteOverlappingPlanningPeriod(
  overlappingImportIds: string[],
  periodeDebut: string,
  periodeFin: string
): Promise<{ success: boolean; error?: string }> {
  if (overlappingImportIds.length === 0) return { success: true };
  try {
    await apiFetch('/planning-reel/overlapping', {
      method: 'DELETE',
      body: { importIds: overlappingImportIds, periodeDebut, periodeFin },
    });
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur remplacement période chevauchée' };
  }
}

export async function abandonFailedImport(
  importId: string,
  _fichierChemin?: string | null
): Promise<{ success: boolean; error?: string }> {
  try {
    await apiFetch(`/planning-reel/imports/${encodeURIComponent(importId)}/abandon`, {
      method: 'POST',
    });
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur abandon de l’import' };
  }
}

export async function deletePlanningReelImport(
  imp: PlanningReelImport
): Promise<{ success: boolean; error?: string }> {
  try {
    await apiFetch(`/planning-reel/imports/${encodeURIComponent(imp.id)}`, {
      method: 'DELETE',
    });
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur suppression import planning réel' };
  }
}

export async function fetchStatsPlanningReelRpc(
  importId: string,
  debut?: string | null,
  fin?: string | null
): Promise<{ data: PlanningReelDailyStat[]; error?: string }> {
  try {
    const params = new URLSearchParams();
    if (debut) params.set('debut', debut);
    if (fin) params.set('fin', fin);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const res = await apiFetch<{ data: any[] }>(`/planning-reel/imports/${encodeURIComponent(importId)}/stats${qs}`);
    return {
      data: (res?.data || []).map((r) => ({
        dateJour: String(r.date_jour).slice(0, 10),
        posteReel: normalizePosteReelRecord(r.poste_reel),
        effectif: Number(r.effectif) || 0,
      })),
    };
  } catch (err: any) {
    return { data: [], error: err?.message || 'Erreur lecture statistiques planning réel' };
  }
}

export async function fetchPlanningReelLignesPaginated(
  importId: string,
  debut?: string | null,
  fin?: string | null
): Promise<{ data: PlanningReelLigne[]; error?: string }> {
  try {
    const params = new URLSearchParams();
    if (debut) params.set('debut', debut);
    if (fin) params.set('fin', fin);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const res = await apiFetch<{ data: any[] }>(`/planning-reel/imports/${encodeURIComponent(importId)}/lignes${qs}`);
    return {
      data: (res?.data || []).map((r) => ({
        id: r.id,
        importId: String(r.import_id),
        matricule: String(r.matricule),
        dateJour: String(r.date_jour).slice(0, 10),
        posteReel: normalizePosteReelRecord(r.poste_reel),
        motifAbsence: r.motif_absence || null,
        codeOrigine: r.code_origine || null,
        groupeReel: r.groupe_reel || null,
      })),
    };
  } catch (err: any) {
    return { data: [], error: err?.message || 'Erreur lecture plannings_reels_lignes' };
  }
}

export async function fetchPlanningReelRejets(
  importId: string
): Promise<{ data: PlanningReelRejet[]; error?: string }> {
  try {
    const res = await apiFetch<{ data: any[] }>(`/planning-reel/imports/${encodeURIComponent(importId)}/rejets`);
    return {
      data: (res?.data || []).map((r) => ({
        id: r.id,
        importId: String(r.import_id),
        numeroLigne: Number(r.numero_ligne) || 0,
        matriculeBrut: String(r.matricule_brut || ''),
        motif: r.motif,
        valeurBrute: String(r.valeur_brute || ''),
      })),
    };
  } catch (err: any) {
    return { data: [], error: err?.message || 'Erreur lecture des rejets' };
  }
}

export async function fetchPlanningReelMappings(): Promise<{
  data: PlanningReelMapping[];
  error?: string;
}> {
  try {
    const res = await apiFetch<{ data: any[] }>('/planning-reel/mappings');
    return {
      data: (res?.data || []).map((r) => ({
        id: String(r.id),
        nom: String(r.nom),
        correspondances: r.correspondances || {},
        colonnes: r.colonnes || {},
        creeLe: r.cree_le || new Date().toISOString(),
        version: r.version,
        updatedAt: r.updated_at,
      })),
    };
  } catch (err: any) {
    return { data: [], error: err?.message || 'Erreur lecture correspondances' };
  }
}

export async function savePlanningReelMapping(params: {
  nom: string;
  correspondances: Record<string, any>;
  colonnes: Record<string, any>;
}): Promise<{ success: boolean; data?: PlanningReelMapping; error?: string }> {
  try {
    const res = await apiFetch<{ data: any }>('/planning-reel/mappings', {
      method: 'POST',
      body: params,
    });
    const d = res.data;
    return {
      success: true,
      data: {
        id: String(d.id),
        nom: String(d.nom),
        correspondances: d.correspondances || {},
        colonnes: d.colonnes || {},
        creeLe: d.cree_le || new Date().toISOString(),
        version: d.version,
        updatedAt: d.updated_at,
      },
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur sauvegarde correspondance' };
  }
}

export type CachedAnalysisMatchType = 'exact' | 'legacy' | 'stale' | 'miss';

export function selectMatchingCachedAnalysisRow(
  rows: any[],
  periodeDebut: string,
  periodeFin: string,
  expectedFingerprint?: string
): { row: any | null; matchType: CachedAnalysisMatchType } {
  const periodMatches = (rows || []).filter(
    (r: any) =>
      r?.parametres?.periodeDebut === periodeDebut &&
      r?.parametres?.periodeFin === periodeFin &&
      Boolean(r?.synthese)
  );

  if (periodMatches.length === 0) return { row: null, matchType: 'miss' };

  if (!expectedFingerprint) {
    const first = periodMatches[0];
    const hasCharts = first?.synthese?.chartsSnapshot?.schemaVersion === REAL_PLANNING_ANALYSIS_SCHEMA_VERSION;
    return { row: first, matchType: hasCharts ? 'exact' : 'legacy' };
  }

  const exact = periodMatches.find((r: any) => {
    const storedFp = r?.parametres?.fingerprint || r?.synthese?.fingerprint;
    const hasValidCharts = r?.synthese?.chartsSnapshot?.schemaVersion === REAL_PLANNING_ANALYSIS_SCHEMA_VERSION;
    return storedFp === expectedFingerprint && hasValidCharts;
  });
  if (exact) return { row: exact, matchType: 'exact' };

  const hasAnyFingerprintedRow = periodMatches.some((r: any) =>
    Boolean(r?.parametres?.fingerprint || r?.synthese?.fingerprint)
  );
  if (hasAnyFingerprintedRow) return { row: null, matchType: 'stale' };

  return { row: periodMatches[0], matchType: 'legacy' };
}

export async function fetchCachedPlanningAnalysis(
  importId: string,
  periodeDebut: string,
  periodeFin: string,
  expectedFingerprint?: string
): Promise<{ data: PlanningReelAnalyseCache | null; matchType?: CachedAnalysisMatchType; error?: string }> {
  try {
    const res = await apiFetch<{ data: any[] }>(`/planning-reel/imports/${encodeURIComponent(importId)}/analyses`);
    const { row: match, matchType } = selectMatchingCachedAnalysisRow(
      res?.data || [],
      periodeDebut,
      periodeFin,
      expectedFingerprint
    );
    if (!match) return { data: null, matchType };
    return {
      matchType,
      data: {
        id: String(match.id),
        importId: String(match.import_id),
        parametres: match.parametres || {},
        synthese: match.synthese as PlanningReelDeviationReport,
        creeLe: match.cree_le || new Date().toISOString(),
      },
    };
  } catch (err: any) {
    return { data: null, matchType: 'miss', error: err?.message || 'Erreur lecture cache analyse' };
  }
}

export async function saveCachedPlanningAnalysis(
  importId: string,
  parametres: Record<string, any>,
  synthese: PlanningReelDeviationReport
): Promise<{ success: boolean; error?: string }> {
  try {
    await apiFetch(`/planning-reel/imports/${encodeURIComponent(importId)}/analyses`, {
      method: 'POST',
      body: {
        // Champs JSON sérialisés en chaîne (2 clés JSON au total, < limite ModSecurity 1000 clés)
        parametres: JSON.stringify(parametres || {}),
        synthese: JSON.stringify(synthese || {}),
      },
    });
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Erreur sauvegarde cache analyse' };
  }
}
