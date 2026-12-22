/// <reference lib="webworker" />
import {
  analyzeShiftDeviationsBatchGenerator,
  InterpretPlanningOptions,
  InterpretPlanningResult,
  ParsedPlanningBatch,
  parsePlanningMatrixBatchGenerator,
  parsePlanningWorkbookBuffer,
  REAL_PLANNING_GENERATOR_BATCH_SIZE,
  scanDistinctCodesBatchGenerator,
} from '../lib/realPlanning';
import {
  buildCircuitReelScenario,
  BuildCircuitReelParams,
} from '../lib/circuitReelStrategy';
import {
  Employee,
  PlanningReelColumnConfig,
  PlanningReelLigne,
  PlanningReelRejet,
} from '../types';

export type RealPlanningWorkerRequest =
  | {
      id: string;
      type: 'PARSE_WORKBOOK';
      buffer: ArrayBuffer;
      fileName: string;
    }
  | {
      id: string;
      type: 'SCAN_CODES';
      matrix: unknown[][];
      config: PlanningReelColumnConfig;
      batchSize?: number;
    }
  | {
      id: string;
      type: 'PARSE_AND_VALIDATE';
      matrix: unknown[][];
      options: Omit<InterpretPlanningOptions, 'onProgress' | 'shouldCancel'>;
      batchSize?: number;
      streamBatches?: boolean;
    }
  | {
      id: string;
      type: 'ANALYZE_DEVIATIONS';
      lignes: PlanningReelLigne[];
      employees: Employee[];
      periodeDebut?: string;
      periodeFin?: string;
      batchSize?: number;
    }
  | {
      id: string;
      type: 'BUILD_CIRCUIT_REEL';
      params: Omit<BuildCircuitReelParams, 'onProgress' | 'shouldCancel'>;
    }
  | {
      id: string;
      type: 'CANCEL';
    };

export type RealPlanningWorkerResponse =
  | {
      id: string;
      type: 'PROGRESS';
      pct: number;
      stepLabel?: string;
    }
  | {
      id: string;
      type: 'BATCH';
      batch: ParsedPlanningBatch;
    }
  | {
      id: string;
      type: 'RESULT';
      payload: any;
    }
  | {
      id: string;
      type: 'ERROR';
      error: string;
      cancelled?: boolean;
    };

const cancelledIds = new Set<string>();

function createThrottledProgressEmitter(id: string, minIntervalMs = 50) {
  let lastTs = 0;
  let lastPct = -1;
  return (pct: number, stepLabel?: string, force = false) => {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    const now = Date.now();
    if (!force && clamped < 100 && clamped === lastPct && now - lastTs < minIntervalMs) {
      return;
    }
    if (!force && clamped < 100 && now - lastTs < minIntervalMs) {
      return;
    }
    lastTs = now;
    lastPct = clamped;
    self.postMessage({
      id,
      type: 'PROGRESS',
      pct: clamped,
      stepLabel,
    } satisfies RealPlanningWorkerResponse);
  };
}

self.onmessage = async (event: MessageEvent<RealPlanningWorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === 'CANCEL') {
    cancelledIds.add(msg.id);
    return;
  }

  const isCancelled = () => cancelledIds.has(msg.id);
  const emitProgress = createThrottledProgressEmitter(msg.id, 50);

  try {
    if (msg.type === 'PARSE_WORKBOOK') {
      emitProgress(15, 'Décodage du classeur / CSV dans le Web Worker…', true);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (isCancelled()) {
        cancelledIds.delete(msg.id);
        self.postMessage({
          id: msg.id,
          type: 'ERROR',
          error: 'Lecture du fichier annulée par l’utilisateur.',
          cancelled: true,
        } satisfies RealPlanningWorkerResponse);
        return;
      }

      const sheets = parsePlanningWorkbookBuffer(msg.buffer, msg.fileName);
      emitProgress(100, 'Extraction des feuilles terminée.', true);

      if (isCancelled()) {
        cancelledIds.delete(msg.id);
        self.postMessage({
          id: msg.id,
          type: 'ERROR',
          error: 'Lecture du fichier annulée par l’utilisateur.',
          cancelled: true,
        } satisfies RealPlanningWorkerResponse);
        return;
      }

      self.postMessage({
        id: msg.id,
        type: 'RESULT',
        payload: sheets,
      } satisfies RealPlanningWorkerResponse);
      return;
    }

    if (msg.type === 'SCAN_CODES') {
      const batchSize = msg.batchSize ?? REAL_PLANNING_GENERATOR_BATCH_SIZE;
      const gen = scanDistinctCodesBatchGenerator(msg.matrix, msg.config, {
        batchSize,
        shouldCancel: isCancelled,
      });

      let scanResult: {
        distinctCodes: Array<{ code: string; count: number }>;
        detectedPeriod: { debut: string | null; fin: string | null };
      } | null = null;

      while (true) {
        const next = await gen.next();
        if (next.done) {
          scanResult = next.value;
          break;
        }
        emitProgress(
          next.value.pct,
          `Inventaire des codes — lot ${next.value.batchIndex + 1}/${next.value.totalBatches} (${next.value.pct} %)`
        );
      }

      if (isCancelled() || !scanResult) {
        cancelledIds.delete(msg.id);
        self.postMessage({
          id: msg.id,
          type: 'ERROR',
          error: 'Analyse des codes annulée par l’utilisateur.',
          cancelled: true,
        } satisfies RealPlanningWorkerResponse);
        return;
      }

      emitProgress(100, 'Inventaire des codes terminé.', true);
      self.postMessage({
        id: msg.id,
        type: 'RESULT',
        payload: scanResult,
      } satisfies RealPlanningWorkerResponse);
      return;
    }

    if (msg.type === 'PARSE_AND_VALIDATE') {
      // Async Generator (yield) par lots de 500 lignes pour prévenir le gel du thread
      const batchSize = msg.batchSize ?? REAL_PLANNING_GENERATOR_BATCH_SIZE;
      const gen = parsePlanningMatrixBatchGenerator(msg.matrix, {
        ...msg.options,
        batchSize,
        shouldCancel: isCancelled,
      });

      const validRows: PlanningReelLigne[] = [];
      const rejects: PlanningReelRejet[] = [];
      const unmappedCodesSet = new Set<string>();
      const uniqueMatricules = new Set<string>();
      const rejectsByMotif: Record<PlanningReelRejet['motif'], number> = {
        matricule_inconnu: 0,
        date_invalide: 0,
        code_inconnu: 0,
        doublon: 0,
        hors_periode: 0,
      };
      let minDate: string | null = null;
      let maxDate: string | null = null;
      let totalCellsEvaluated = 0;
      let cancelled = false;

      while (true) {
        const step = await gen.next();
        if (step.done) {
          cancelled = Boolean(step.value?.cancelled);
          break;
        }

        const batch = step.value;
        totalCellsEvaluated += batch.totalCellsEvaluated;
        for (const code of batch.unmappedCodes) unmappedCodesSet.add(code);

        for (const row of batch.validRows) {
          uniqueMatricules.add(row.matricule);
          if (!minDate || row.dateJour < minDate) minDate = row.dateJour;
          if (!maxDate || row.dateJour > maxDate) maxDate = row.dateJour;
          validRows.push(row);
        }

        for (const rej of batch.rejects) {
          rejectsByMotif[rej.motif]++;
          rejects.push(rej);
        }

        if (msg.streamBatches) {
          self.postMessage({
            id: msg.id,
            type: 'BATCH',
            batch,
          } satisfies RealPlanningWorkerResponse);
        }

        emitProgress(
          batch.pct,
          `Lot ${batch.batchIndex + 1}/${batch.totalBatches} (${batchSize} lignes/lot) — ${batch.processedRows.toLocaleString('fr-FR')} / ${batch.totalRows.toLocaleString('fr-FR')} lignes (${batch.pct} %)`
        );
      }

      if (cancelled || isCancelled()) {
        cancelledIds.delete(msg.id);
        self.postMessage({
          id: msg.id,
          type: 'ERROR',
          error: 'Traitement annulé par l’utilisateur.',
          cancelled: true,
        } satisfies RealPlanningWorkerResponse);
        return;
      }

      const result: InterpretPlanningResult = {
        validRows,
        rejects,
        previewRows: validRows.slice(0, 20),
        unmappedCodes: Array.from(unmappedCodesSet),
        periodeDebut: minDate,
        periodeFin: maxDate,
        stats: {
          totalCellsEvaluated,
          validCount: validRows.length,
          uniqueEmployeesCount: uniqueMatricules.size,
          rejectsCount: rejects.length,
          rejectsByMotif,
        },
        cancelled: false,
      };

      emitProgress(100, 'Validation par générateur terminée.', true);
      self.postMessage({
        id: msg.id,
        type: 'RESULT',
        payload: result,
      } satisfies RealPlanningWorkerResponse);
      return;
    }

    if (msg.type === 'ANALYZE_DEVIATIONS') {
      const batchSize = msg.batchSize ?? REAL_PLANNING_GENERATOR_BATCH_SIZE;
      const gen = analyzeShiftDeviationsBatchGenerator(msg.lignes, msg.employees, {
        periodeDebut: msg.periodeDebut,
        periodeFin: msg.periodeFin,
        batchSize,
        shouldCancel: isCancelled,
      });

      let report = null;
      while (true) {
        const step = await gen.next();
        if (step.done) {
          report = step.value;
          break;
        }
        emitProgress(
          step.value.pct,
          `Comparaison réel / théorique — lot ${step.value.batchIndex + 1}/${step.value.totalBatches} (${step.value.processedRows.toLocaleString('fr-FR')} / ${step.value.totalRows.toLocaleString('fr-FR')} — ${step.value.pct} %)`
        );
      }

      if (isCancelled() || !report) {
        cancelledIds.delete(msg.id);
        self.postMessage({
          id: msg.id,
          type: 'ERROR',
          error: 'Calcul des écarts annulé.',
          cancelled: true,
        } satisfies RealPlanningWorkerResponse);
        return;
      }

      emitProgress(100, 'Comparaison terminée.', true);
      self.postMessage({
        id: msg.id,
        type: 'RESULT',
        payload: report,
      } satisfies RealPlanningWorkerResponse);
      return;
    }

    if (msg.type === 'BUILD_CIRCUIT_REEL') {
      const scenario = buildCircuitReelScenario({
        ...msg.params,
        onProgress: (pct, stepLabel) => {
          emitProgress(pct, stepLabel);
        },
        shouldCancel: isCancelled,
      });

      if (isCancelled()) {
        cancelledIds.delete(msg.id);
        self.postMessage({
          id: msg.id,
          type: 'ERROR',
          error: 'Construction du scénario annulée.',
          cancelled: true,
        } satisfies RealPlanningWorkerResponse);
        return;
      }

      emitProgress(100, 'Scénario Circuit réel prêt.', true);
      self.postMessage({
        id: msg.id,
        type: 'RESULT',
        payload: scenario,
      } satisfies RealPlanningWorkerResponse);
    }
  } catch (err: any) {
    cancelledIds.delete(msg.id);
    self.postMessage({
      id: msg.id,
      type: 'ERROR',
      error: err?.message || 'Erreur interne dans le Web Worker.',
      cancelled: /annul/i.test(String(err?.message || '')),
    } satisfies RealPlanningWorkerResponse);
  }
};
