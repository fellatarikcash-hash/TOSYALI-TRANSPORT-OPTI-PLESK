import {
  Employee,
  PlanningReelColumnConfig,
  PlanningReelDeviationReport,
  PlanningReelLigne,
  ScenarioOptimisation,
} from '../types';
import {
  computeShiftDeviationsAsync,
  interpretPlanningMatrixAsync,
  InterpretPlanningOptions,
  InterpretPlanningResult,
  ParsedPlanningBatch,
  ParsedWorkbookSheet,
  parsePlanningWorkbookBuffer,
  REAL_PLANNING_GENERATOR_BATCH_SIZE,
  scanDistinctCodesAndPeriodAsync,
} from './realPlanning';
import {
  buildCircuitReelScenario,
  BuildCircuitReelParams,
} from './circuitReelStrategy';
import type {
  RealPlanningWorkerRequest,
  RealPlanningWorkerResponse,
} from '../workers/realPlanning.worker';

export interface WorkerRunHandle<T> {
  promise: Promise<T>;
  cancel: () => void;
}

function createWorkerInstance(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  try {
    return new Worker(new URL('../workers/realPlanning.worker.ts', import.meta.url), {
      type: 'module',
    });
  } catch {
    return null;
  }
}

type WorkerTaskRequest = Exclude<RealPlanningWorkerRequest, { type: 'CANCEL' }>;
type WorkerTaskPayload = WorkerTaskRequest extends infer R
  ? R extends any
    ? Omit<R, 'id'>
    : never
  : never;

function runWorkerTask<T>(
  request: WorkerTaskPayload,
  fallbackAsync: (
    isCancelled: () => boolean,
    onProgress: (pct: number, label?: string) => void,
    onBatch?: (batch: ParsedPlanningBatch) => void
  ) => Promise<T>,
  onProgress?: (pct: number, stepLabel?: string) => void,
  transferables?: Transferable[],
  onBatch?: (batch: ParsedPlanningBatch) => void
): WorkerRunHandle<T> {
  const id = `rp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const worker = createWorkerInstance();

  if (!worker) {
    let cancelled = false;
    const promise = new Promise<T>((resolve, reject) => {
      setTimeout(() => {
        if (cancelled) {
          reject(new Error('Opération annulée par l’utilisateur.'));
          return;
        }
        fallbackAsync(
          () => cancelled,
          (pct, label) => onProgress?.(pct, label),
          onBatch
        )
          .then((res) => {
            if (cancelled) {
              reject(new Error('Opération annulée par l’utilisateur.'));
              return;
            }
            resolve(res);
          })
          .catch((err) => reject(err));
      }, 0);
    });
    return {
      promise,
      cancel: () => {
        cancelled = true;
      },
    };
  }

  let finished = false;
  let rejectFn: ((reason?: any) => void) | null = null;

  const promise = new Promise<T>((resolve, reject) => {
    rejectFn = reject;
    worker.onmessage = (e: MessageEvent<RealPlanningWorkerResponse>) => {
      const data = e.data;
      if (!data || data.id !== id) return;
      if (data.type === 'PROGRESS') {
        onProgress?.(data.pct, data.stepLabel);
      } else if (data.type === 'BATCH') {
        onBatch?.(data.batch);
      } else if (data.type === 'RESULT') {
        finished = true;
        worker.terminate();
        resolve(data.payload as T);
      } else if (data.type === 'ERROR') {
        finished = true;
        worker.terminate();
        reject(new Error(data.error || 'Erreur dans le Web Worker.'));
      }
    };
    worker.onerror = (err) => {
      if (finished) return;
      finished = true;
      worker.terminate();
      reject(new Error(err?.message || 'Erreur inattendue du Web Worker.'));
    };

    const message = { ...request, id } as RealPlanningWorkerRequest;
    if (transferables && transferables.length > 0) {
      worker.postMessage(message, transferables);
    } else {
      worker.postMessage(message);
    }
  });

  return {
    promise,
    cancel: () => {
      if (finished) return;
      finished = true;
      try {
        worker.postMessage({ id, type: 'CANCEL' } as RealPlanningWorkerRequest);
        worker.terminate();
      } catch {
        // ignore terminate error
      }
      rejectFn?.(new Error('Opération annulée par l’utilisateur.'));
    },
  };
}

export function runParseWorkbookInWorker(
  buffer: ArrayBuffer,
  fileName: string,
  onProgress?: (pct: number, stepLabel?: string) => void
): WorkerRunHandle<ParsedWorkbookSheet[]> {
  // Clone a transferable slice so the caller keeps its original buffer intact for SHA-256 & Storage upload
  const workerBuffer = buffer.slice(0);
  return runWorkerTask<ParsedWorkbookSheet[]>(
    { type: 'PARSE_WORKBOOK', buffer: workerBuffer, fileName },
    async (isCancelled, prog) => {
      prog(15, 'Lecture du fichier…');
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (isCancelled()) throw new Error('Lecture du fichier annulée par l’utilisateur.');
      const sheets = parsePlanningWorkbookBuffer(buffer, fileName);
      prog(100, 'Extraction terminée.');
      return sheets;
    },
    onProgress,
    [workerBuffer]
  );
}

export function runScanCodesInWorker(
  matrix: unknown[][],
  config: PlanningReelColumnConfig,
  onProgress?: (pct: number, stepLabel?: string) => void,
  batchSize = REAL_PLANNING_GENERATOR_BATCH_SIZE
): WorkerRunHandle<{
  distinctCodes: Array<{ code: string; count: number }>;
  detectedPeriod: { debut: string | null; fin: string | null };
}> {
  return runWorkerTask(
    { type: 'SCAN_CODES', matrix, config, batchSize },
    (isCancelled, prog) =>
      scanDistinctCodesAndPeriodAsync(matrix, config, {
        chunkSize: batchSize,
        shouldCancel: isCancelled,
        onProgress: (p) => prog(p, `Inventaire des codes (${p} %)`),
      }),
    onProgress
  );
}

export function runParsePlanningInWorker(
  matrix: unknown[][],
  options: Omit<InterpretPlanningOptions, 'onProgress' | 'shouldCancel'>,
  onProgress?: (pct: number, stepLabel?: string) => void,
  batchSize = REAL_PLANNING_GENERATOR_BATCH_SIZE,
  onBatch?: (batch: ParsedPlanningBatch) => void
): WorkerRunHandle<InterpretPlanningResult> {
  return runWorkerTask<InterpretPlanningResult>(
    {
      type: 'PARSE_AND_VALIDATE',
      matrix,
      options,
      batchSize,
      streamBatches: Boolean(onBatch),
    },
    (isCancelled, prog, batchCb) =>
      interpretPlanningMatrixAsync(matrix, {
        ...options,
        chunkSize: batchSize,
        onBatch: batchCb,
        onProgress: (p) =>
          prog(
            p.pct,
            `Lot ${(p.batchIndex ?? 0) + 1}/${p.totalBatches ?? 1} (${batchSize} lignes/lot) — ${p.processedRows.toLocaleString('fr-FR')} / ${p.totalRows.toLocaleString('fr-FR')} lignes (${p.pct} %)`
          ),
        shouldCancel: isCancelled,
      }),
    onProgress,
    undefined,
    onBatch
  );
}

export function runDeviationAnalysisInWorker(
  lignes: PlanningReelLigne[],
  employees: Employee[],
  periodeDebut?: string,
  periodeFin?: string,
  onProgress?: (pct: number, stepLabel?: string) => void,
  batchSize = REAL_PLANNING_GENERATOR_BATCH_SIZE
): WorkerRunHandle<PlanningReelDeviationReport> {
  return runWorkerTask<PlanningReelDeviationReport>(
    { type: 'ANALYZE_DEVIATIONS', lignes, employees, periodeDebut, periodeFin, batchSize },
    (isCancelled, prog) =>
      computeShiftDeviationsAsync(lignes, employees, {
        periodeDebut,
        periodeFin,
        chunkSize: batchSize,
        onProgress: (p, processedRows, totalRows) =>
          prog(
            p,
            `Comparaison réel / théorique (${processedRows.toLocaleString('fr-FR')} / ${totalRows.toLocaleString('fr-FR')} — ${p} %)`
          ),
        shouldCancel: isCancelled,
      }),
    onProgress
  );
}

export function runBuildCircuitReelInWorker(
  params: Omit<BuildCircuitReelParams, 'onProgress' | 'shouldCancel'>,
  onProgress?: (pct: number, stepLabel?: string) => void
): WorkerRunHandle<ScenarioOptimisation> {
  return runWorkerTask<ScenarioOptimisation>(
    { type: 'BUILD_CIRCUIT_REEL', params },
    async (isCancelled, prog) =>
      buildCircuitReelScenario({
        ...params,
        onProgress: (p, lbl) => prog(p, lbl),
        shouldCancel: isCancelled,
      }),
    onProgress
  );
}
