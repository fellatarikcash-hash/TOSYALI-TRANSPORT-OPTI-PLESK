import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  ActiveImportSyncIndicator,
  Employee,
  MotifAbsenceReel,
  PlanningReelCodeTarget,
  PlanningReelColumnConfig,
  PlanningReelFormat,
  PlanningReelImport,
  PlanningReelMapping,
  PosteReel,
} from '../types';
import {
  buildInitialCodeMappings,
  computeBufferSha256,
  detectPlanningFormat,
  exportPlanningRejectsToCsv,
  findOverlappingImports,
  InterpretPlanningResult,
  ParsedWorkbookSheet,
  REAL_PLANNING_GENERATOR_BATCH_SIZE,
  scanDistinctCodesAndPeriod,
} from '../lib/realPlanning';
import {
  runParsePlanningInWorker,
  runParseWorkbookInWorker,
  runScanCodesInWorker,
  WorkerRunHandle,
} from '../lib/realPlanningWorkerClient';
import {
  abandonFailedImport,
  createPlanningReelImportRow,
  deleteOverlappingPlanningPeriod,
  fetchPlanningReelImports,
  fetchPlanningReelMappings,
  finaliserImportPlanningRpc,
  PLANNING_REEL_CHUNK_SIZE,
  replacePlanningReelRejetsChunked,
  savePlanningReelMapping,
  updatePlanningReelImportRow,
  uploadOriginalPlanningFile,
  upsertPlanningReelLignesChunked,
} from '../lib/realPlanningSupabase';
import { useI18n } from '../lib/i18n';
import {
  Upload,
  FileSpreadsheet,
  AlertTriangle,
  CheckCircle2,
  X,
  ArrowRight,
  ArrowLeft,
  Save,
  Download,
  RefreshCw,
  Loader2,
  Ban,
  Check,
  Calendar,
  Layers,
} from 'lucide-react';

interface RealPlanningImportWizardProps {
  employees: Employee[];
  existingImports: PlanningReelImport[];
  actorName: string;
  onClose: () => void;
  onImportCompleted: (imp: PlanningReelImport) => void;
  onLogAudit: (action: string, objet: string, details: string) => void;
  onSyncIndicatorChange?: (indicator: ActiveImportSyncIndicator | null) => void;
}

const TARGET_OPTIONS: Array<{
  value: string;
  labelFr: string;
  labelEn: string;
  posteReel: PosteReel;
  motifAbsence: MotifAbsenceReel | null;
}> = [
  { value: 'JOUR', labelFr: 'Poste JOUR / MATIN (08h–16h · Relève 07:45)', labelEn: 'DAY / MORNING shift (08:00–16:00 · Arrival 07:45)', posteReel: 'JOUR', motifAbsence: null },
  { value: 'SOIR', labelFr: 'Poste SOIR (16h–00h · Relève 15:45)', labelEn: 'EVENING shift (16:00–00:00 · Arrival 15:45)', posteReel: 'SOIR', motifAbsence: null },
  { value: 'NUIT', labelFr: 'Poste NUIT (00h–08h · Relève 23:45)', labelEn: 'NIGHT shift (00:00–08:00 · Arrival 23:45)', posteReel: 'NUIT', motifAbsence: null },
  { value: 'REPOS', labelFr: 'REPOS', labelEn: 'REST / OFF', posteReel: 'REPOS', motifAbsence: null },
  { value: 'ABSENT:conge', labelFr: 'Absence — Congé', labelEn: 'Absence — Leave', posteReel: 'ABSENT', motifAbsence: 'conge' },
  { value: 'ABSENT:maladie', labelFr: 'Absence — Maladie', labelEn: 'Absence — Sick leave', posteReel: 'ABSENT', motifAbsence: 'maladie' },
  { value: 'ABSENT:formation', labelFr: 'Absence — Formation', labelEn: 'Absence — Training', posteReel: 'ABSENT', motifAbsence: 'formation' },
  { value: 'ABSENT:mission', labelFr: 'Absence — Mission', labelEn: 'Absence — Mission', posteReel: 'ABSENT', motifAbsence: 'mission' },
  { value: 'ABSENT:autre', labelFr: 'Absence — Autre', labelEn: 'Absence — Other', posteReel: 'ABSENT', motifAbsence: 'autre' },
];

function entryToSelectValue(entry: PlanningReelCodeTarget | null | undefined): string {
  if (!entry) return '';
  if (entry.posteReel === 'ABSENT') {
    return `ABSENT:${entry.motifAbsence || 'autre'}`;
  }
  return entry.posteReel;
}

function selectValueToEntry(val: string): PlanningReelCodeTarget | null {
  if (!val) return null;
  const opt = TARGET_OPTIONS.find((o) => o.value === val);
  if (!opt) return null;
  return { posteReel: opt.posteReel, motifAbsence: opt.motifAbsence };
}

export const RealPlanningImportWizard: React.FC<RealPlanningImportWizardProps> = ({
  employees,
  existingImports,
  actorName,
  onClose,
  onImportCompleted,
  onLogAudit,
  onSyncIndicatorChange,
}) => {
  const { tr } = useI18n();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);

  // Step 1: File & Sheet & SHA-256
  const [rawFile, setRawFile] = useState<File | null>(null);
  const [rawBuffer, setRawBuffer] = useState<ArrayBuffer | null>(null);
  const [fileHash, setFileHash] = useState<string>('');
  const [sheets, setSheets] = useState<ParsedWorkbookSheet[]>([]);
  const [selectedSheet, setSelectedSheet] = useState<string>('');
  const [importName, setImportName] = useState<string>('');
  const [duplicateImport, setDuplicateImport] = useState<PlanningReelImport | null>(null);
  const [duplicateAcknowledged, setDuplicateAcknowledged] = useState<boolean>(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [isParsingFile, setIsParsingFile] = useState<boolean>(false);
  const [parseStageLabel, setParseStageLabel] = useState<string>('');

  // Step 2: Format & Columns
  const [columnConfig, setColumnConfig] = useState<PlanningReelColumnConfig>({
    format: 'long',
    matriculeCol: 0,
    dateCol: 1,
    codeCol: 2,
    headerRowIndex: 0,
  });
  const [needsMonthYear, setNeedsMonthYear] = useState<boolean>(false);

  // Step 3: Code mapping & saved mappings
  const [isScanningCodes, setIsScanningCodes] = useState<boolean>(false);
  const [codeCounts, setCodeCounts] = useState<Array<{ code: string; count: number }>>([]);
  const [codeMappings, setCodeMappings] = useState<Record<string, PlanningReelCodeTarget | null>>({});
  const [savedMappings, setSavedMappings] = useState<PlanningReelMapping[]>([]);
  const [selectedMappingId, setSelectedMappingId] = useState<string>('');
  const [newMappingName, setNewMappingName] = useState<string>('');
  const [mappingFeedback, setMappingFeedback] = useState<string | null>(null);

  // Step 4: Preview & Validation & Upload
  const [interpretation, setInterpretation] = useState<InterpretPlanningResult | null>(null);
  const [isInterpreting, setIsInterpreting] = useState<boolean>(false);
  const [interpretProgress, setInterpretProgress] = useState<number>(0);
  const [interpretStageLabel, setInterpretStageLabel] = useState<string>('');

  // Overlap confirmation modal
  const [overlappingImports, setOverlappingImports] = useState<PlanningReelImport[]>([]);
  const [isOverlapModalOpen, setIsOverlapModalOpen] = useState<boolean>(false);

  // Upload & resumable chunk state
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [uploadStage, setUploadStage] = useState<string>('');
  const [uploadProgressPct, setUploadProgressPct] = useState<number>(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [activeImportId, setActiveImportId] = useState<string | null>(null);
  const [activeStoragePath, setActiveStoragePath] = useState<string | null>(null);
  const [resumeStartChunk, setResumeStartChunk] = useState<number>(0);

  const workerHandleRef = useRef<WorkerRunHandle<any> | null>(null);
  const cancelUploadFlagRef = useRef<boolean>(false);

  useEffect(() => {
    void (async () => {
      const res = await fetchPlanningReelMappings();
      if (!res.error) {
        setSavedMappings(res.data);
      }
    })();
    return () => {
      workerHandleRef.current?.cancel();
    };
  }, []);

  const activeMatrix = useMemo(() => {
    const found = sheets.find((s) => s.name === selectedSheet);
    return found ? found.matrix : [];
  }, [sheets, selectedSheet]);

  const headers = useMemo(() => {
    const row = activeMatrix[columnConfig.headerRowIndex] || activeMatrix[0] || [];
    return row.map((cell, idx) => String(cell ?? '').trim() || `Col ${idx + 1}`);
  }, [activeMatrix, columnConfig.headerRowIndex]);

  const unmappedCodes = useMemo(() => {
    return codeCounts.filter((c) => !codeMappings[c.code]);
  }, [codeCounts, codeMappings]);

  const employeeNameByBadge = useMemo(() => {
    const map = new Map<string, string>();
    for (const emp of employees) {
      if (emp.badge) {
        map.set(emp.badge, emp.nom);
      }
    }
    return map;
  }, [employees]);

  const runAutoDetectionForMatrix = (matrix: unknown[][]) => {
    const detection = detectPlanningFormat(matrix);
    setColumnConfig(detection.config);
    setNeedsMonthYear(detection.needsMonthYear);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError(null);
    setDuplicateImport(null);
    setDuplicateAcknowledged(false);
    setIsParsingFile(true);
    setInterpretation(null);
    setActiveImportId(null);
    setActiveStoragePath(null);
    setResumeStartChunk(0);
    setUploadError(null);

    workerHandleRef.current?.cancel();
    setParseStageLabel(tr('Lecture et décodage dans le Web Worker…', 'Reading and decoding in Web Worker…'));

    try {
      const buffer = await file.arrayBuffer();
      const parseHandle = runParseWorkbookInWorker(buffer, file.name, (_pct, label) => {
        if (label) setParseStageLabel(label);
      });
      workerHandleRef.current = parseHandle;
      const [hash, parsedSheets] = await Promise.all([
        computeBufferSha256(buffer),
        parseHandle.promise,
      ]);
      workerHandleRef.current = null;

      if (!parsedSheets.length) {
        setParseError(
          tr('Aucune feuille exploitable détectée dans ce fichier.', 'No usable sheet detected in this file.')
        );
        setIsParsingFile(false);
        return;
      }

      setRawFile(file);
      setRawBuffer(buffer);
      setFileHash(hash);
      setSheets(parsedSheets);
      const first = parsedSheets[0];
      setSelectedSheet(first.name);
      const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      setImportName(baseName || tr('Planning réel', 'Real planning'));
      runAutoDetectionForMatrix(first.matrix);

      // SHA-256 duplicate check against completed imports
      const dup = existingImports.find(
        (imp) => imp.statut === 'termine' && imp.hashFichier && imp.hashFichier === hash
      );
      if (dup) {
        setDuplicateImport(dup);
      }
    } catch (err: any) {
      setParseError(
        err?.message ||
          tr(
            'Impossible de lire ce fichier. Vérifiez le format (.xlsx, .xls, .csv, .tsv).',
            'Unable to read this file. Verify format (.xlsx, .xls, .csv, .tsv).'
          )
      );
    } finally {
      workerHandleRef.current = null;
      setIsParsingFile(false);
      setParseStageLabel('');
    }
  };

  const handleSheetChange = (sheetName: string) => {
    setSelectedSheet(sheetName);
    const found = sheets.find((s) => s.name === sheetName);
    if (found) {
      runAutoDetectionForMatrix(found.matrix);
    }
  };

  const handleFormatSwitch = (nextFormat: PlanningReelFormat) => {
    if (nextFormat === 'long') {
      const detected = detectPlanningFormat(activeMatrix, columnConfig.month, columnConfig.year);
      if (detected.config.format === 'long') {
        setColumnConfig(detected.config);
      } else {
        setColumnConfig((prev) => {
          const used = new Set<number>([prev.matriculeCol ?? 0]);
          if (prev.nomPrenomCol !== undefined) used.add(prev.nomPrenomCol);
          if (prev.groupeCol !== undefined) used.add(prev.groupeCol);
          const pickNextUnused = (preferred?: number): number => {
            if (preferred !== undefined && preferred >= 0 && !used.has(preferred)) {
              used.add(preferred);
              return preferred;
            }
            for (let i = 0; i < headers.length; i++) {
              if (!used.has(i)) {
                used.add(i);
                return i;
              }
            }
            return 0;
          };
          return {
            ...prev,
            format: 'long',
            matriculeCol: prev.matriculeCol ?? 0,
            dateCol: pickNextUnused(prev.dateCol),
            codeCol: pickNextUnused(prev.codeCol),
          };
        });
      }
      setNeedsMonthYear(false);
    } else {
      const detected = detectPlanningFormat(activeMatrix, columnConfig.month, columnConfig.year);
      if (detected.config.format === 'large' && detected.config.dayCols?.length) {
        setColumnConfig(detected.config);
        setNeedsMonthYear(detected.needsMonthYear);
      } else {
        const dayCols: Array<{ colIndex: number; header: string; resolvedDate?: string; dayNumber?: number }> = [];
        for (let c = 0; c < headers.length; c++) {
          if (
            c === columnConfig.matriculeCol ||
            c === columnConfig.nomPrenomCol ||
            c === columnConfig.groupeCol
          ) {
            continue;
          }
          const h = headers[c];
          const mDay = h.match(/^0?([1-9]|[12]\d|3[01])$/);
          if (mDay) {
            dayCols.push({ colIndex: c, header: h, dayNumber: parseInt(mDay[1], 10) });
          } else if (/^\d{4}-\d{2}-\d{2}$/.test(h)) {
            dayCols.push({ colIndex: c, header: h, resolvedDate: h });
          }
        }
        setColumnConfig((prev) => ({
          ...prev,
          format: 'large',
          dayCols,
          month: prev.month ?? new Date().getMonth() + 1,
          year: prev.year ?? new Date().getFullYear(),
        }));
        setNeedsMonthYear(dayCols.some((d) => d.dayNumber !== undefined && !d.resolvedDate));
      }
    }
  };

  const handleGoToStep3 = async () => {
    setIsScanningCodes(true);
    try {
      let scan: {
        distinctCodes: Array<{ code: string; count: number }>;
        detectedPeriod: { debut: string | null; fin: string | null };
      };
      if (activeMatrix.length > 2000) {
        workerHandleRef.current?.cancel();
        const scanHandle = runScanCodesInWorker(
          activeMatrix,
          columnConfig,
          undefined,
          REAL_PLANNING_GENERATOR_BATCH_SIZE
        );
        workerHandleRef.current = scanHandle;
        scan = await scanHandle.promise;
        workerHandleRef.current = null;
      } else {
        scan = scanDistinctCodesAndPeriod(activeMatrix, columnConfig);
      }

      setCodeCounts(scan.distinctCodes);
      const initial = buildInitialCodeMappings(scan.distinctCodes);
      setCodeMappings((prev) => {
        const merged: Record<string, PlanningReelCodeTarget | null> = { ...initial };
        for (const item of scan.distinctCodes) {
          if (prev[item.code]) {
            merged[item.code] = prev[item.code];
          }
        }
        return merged;
      });
      setStep(3);
    } catch (err: any) {
      setParseError(err?.message || tr('Erreur lors de la lecture des codes.', 'Error scanning shift codes.'));
    } finally {
      setIsScanningCodes(false);
    }
  };

  const handleApplySavedMapping = (mappingId: string) => {
    setSelectedMappingId(mappingId);
    const found = savedMappings.find((m) => m.id === mappingId);
    if (!found) return;
    setCodeMappings((prev) => {
      const next = { ...prev };
      for (const item of codeCounts) {
        if (found.correspondances[item.code]) {
          next[item.code] = found.correspondances[item.code];
        }
      }
      return next;
    });
    setMappingFeedback(tr(`Correspondance « ${found.nom} » appliquée.`, `Mapping "${found.nom}" applied.`));
    setTimeout(() => setMappingFeedback(null), 3500);
  };

  const handleSaveCurrentMapping = async () => {
    const cleanName = newMappingName.trim();
    if (!cleanName) return;
    const validEntries: Record<string, PlanningReelCodeTarget> = {};
    for (const [k, v] of Object.entries(codeMappings)) {
      if (v) validEntries[k] = v;
    }
    const res = await savePlanningReelMapping({
      nom: cleanName,
      correspondances: validEntries,
      colonnes: columnConfig,
    });
    if (!res.success || !res.data) {
      setMappingFeedback(res.error || tr('Erreur sauvegarde correspondance.', 'Failed to save mapping.'));
    } else {
      setSavedMappings((prev) => [res.data!, ...prev]);
      setNewMappingName('');
      setMappingFeedback(tr(`Correspondance « ${cleanName} » enregistrée.`, `Mapping "${cleanName}" saved.`));
    }
    setTimeout(() => setMappingFeedback(null), 3500);
  };

  const handleGoToStep4 = async () => {
    setStep(4);
    setIsInterpreting(true);
    setInterpretProgress(0);
    setInterpretStageLabel(
      tr(
        `Initialisation du générateur asynchrone (lots de ${REAL_PLANNING_GENERATOR_BATCH_SIZE} lignes)…`,
        `Initializing async generator (${REAL_PLANNING_GENERATOR_BATCH_SIZE}-row batches)…`
      )
    );
    setUploadError(null);

    workerHandleRef.current?.cancel();
    const handle = runParsePlanningInWorker(
      activeMatrix,
      {
        config: columnConfig,
        codeMappings,
        employees,
      },
      (pct, stepLabel) => {
        setInterpretProgress(pct);
        if (stepLabel) setInterpretStageLabel(stepLabel);
      },
      REAL_PLANNING_GENERATOR_BATCH_SIZE
    );
    workerHandleRef.current = handle;

    try {
      const res = await handle.promise;
      setInterpretation(res);
    } catch (err: any) {
      setUploadError(err?.message || tr('Erreur lors de la validation du fichier.', 'Error validating file.'));
    } finally {
      setIsInterpreting(false);
      setInterpretStageLabel('');
      workerHandleRef.current = null;
    }
  };

  const startDatabaseCommit = async (replaceOverlaps: boolean) => {
    if (!interpretation || !rawFile || !rawBuffer) return;
    setIsOverlapModalOpen(false);
    setIsUploading(true);
    setUploadError(null);
    setStorageWarning(null);
    cancelUploadFlagRef.current = false;

    const notifyTopBar = (
      active: boolean,
      phase: ActiveImportSyncIndicator['phase'],
      progressPct: number,
      label: string,
      errorMessage?: string
    ) => {
      onSyncIndicatorChange?.({ active, phase, progressPct, label, errorMessage });
    };

    try {
      let currentImpId = activeImportId;
      let startChunk = resumeStartChunk;

      // 1. Replace overlapping periods if confirmed
      if (
        replaceOverlaps &&
        overlappingImports.length > 0 &&
        interpretation.periodeDebut &&
        interpretation.periodeFin
      ) {
        setUploadStage(tr('Suppression des chevauchements sur la période…', 'Clearing overlapping period lines…'));
        const delRes = await deleteOverlappingPlanningPeriod(
          overlappingImports.map((i) => i.id),
          interpretation.periodeDebut,
          interpretation.periodeFin
        );
        if (!delRes.success) {
          throw new Error(delRes.error || 'Échec suppression chevauchements.');
        }
      }

      // 2. Create import header row if not resuming an existing import
      if (!currentImpId) {
        setUploadStage(tr('Création de l’import dans Supabase…', 'Creating import record in Supabase…'));
        setUploadProgressPct(5);
        notifyTopBar(true, 'upload', 5, tr('Import planning réel…', 'Importing real planning…'));

        const created = await createPlanningReelImportRow({
          nom: importName.trim() || rawFile.name,
          periodeDebut: interpretation.periodeDebut || new Date().toISOString().slice(0, 10),
          periodeFin: interpretation.periodeFin || new Date().toISOString().slice(0, 10),
          nomFichier: rawFile.name,
          formatDetecte: columnConfig.format,
          hashFichier: fileHash,
          importePar: actorName,
        });
        if (!created.success || !created.data) {
          throw new Error(created.error || 'Impossible de créer l’enregistrement d’import.');
        }
        currentImpId = created.data.id;
        setActiveImportId(currentImpId);
        startChunk = 0;

        // 3. Upload original file to Storage bucket planning-reel
        setUploadStage(tr('Archivage du fichier d’origine…', 'Archiving original file…'));
        setUploadProgressPct(12);
        const uploadRes = await uploadOriginalPlanningFile(currentImpId, rawFile.name, rawBuffer);
        if (!uploadRes.success) {
          setStorageWarning(
            tr(
              `Fichier d'origine non archivé dans Storage (${uploadRes.error}). Les lignes de planning continuent d'être enregistrées.`,
              `Original file not archived in Storage (${uploadRes.error}). Planning rows continue saving.`
            )
          );
        } else if (uploadRes.path) {
          setActiveStoragePath(uploadRes.path);
        }
      }

      // 4. Resumable 1000-row chunked upsert
      setUploadStage(
        tr(
          `Enregistrement des ${interpretation.validRows.length.toLocaleString()} lignes (lots de ${PLANNING_REEL_CHUNK_SIZE})…`,
          `Saving ${interpretation.validRows.length.toLocaleString()} rows (chunks of ${PLANNING_REEL_CHUNK_SIZE})…`
        )
      );

      const upsertRes = await upsertPlanningReelLignesChunked(currentImpId, interpretation.validRows, {
        chunkSize: PLANNING_REEL_CHUNK_SIZE,
        startChunkIndex: startChunk,
        shouldCancel: () => cancelUploadFlagRef.current,
        onProgress: (completedChunks, totalChunks, rowsDone) => {
          const pct = Math.min(88, 15 + Math.round((completedChunks / Math.max(1, totalChunks)) * 73));
          setUploadProgressPct(pct);
          notifyTopBar(
            true,
            'inserting',
            pct,
            tr(
              `Import planning (${rowsDone.toLocaleString()}/${interpretation.validRows.length.toLocaleString()})`,
              `Planning import (${rowsDone.toLocaleString()}/${interpretation.validRows.length.toLocaleString()})`
            )
          );
        },
      });

      if (upsertRes.cancelled) {
        await abandonFailedImport(currentImpId, activeStoragePath);
        setActiveImportId(null);
        setActiveStoragePath(null);
        setResumeStartChunk(0);
        setUploadError(tr('Import annulé par l’utilisateur.', 'Import cancelled by user.'));
        notifyTopBar(false, 'erreur', 0, tr('Import annulé', 'Import cancelled'));
        setTimeout(() => onSyncIndicatorChange?.(null), 2500);
        setIsUploading(false);
        return;
      }

      if (!upsertRes.success) {
        const nextChunk = upsertRes.lastCompletedChunk + 1;
        setResumeStartChunk(nextChunk);
        await updatePlanningReelImportRow(currentImpId, { statut: 'echec' });
        const msg = tr(
          `Interruption au lot ${nextChunk + 1}/${upsertRes.totalChunks} (${upsertRes.error}). Cliquez sur « Reprendre l'import » sans risque de doublon.`,
          `Interrupted at chunk ${nextChunk + 1}/${upsertRes.totalChunks} (${upsertRes.error}). Click "Resume import" safely without duplicates.`
        );
        setUploadError(msg);
        notifyTopBar(false, 'erreur', uploadProgressPct, tr('Import en pause (erreur réseau)', 'Import paused (network error)'), msg);
        setIsUploading(false);
        return;
      }

      // 5. Save rejects
      setUploadStage(tr('Enregistrement du rapport de rejets…', 'Saving reject report…'));
      setUploadProgressPct(92);
      const rejRes = await replacePlanningReelRejetsChunked(currentImpId, interpretation.rejects);
      if (!rejRes.success) {
        throw new Error(rejRes.error || 'Échec enregistrement des rejets.');
      }

      // 6. Finalize atomically via RPC finaliser_import_planning
      setUploadStage(tr('Finalisation transactionnelle…', 'Transactional finalization…'));
      setUploadProgressPct(97);
      notifyTopBar(true, 'finalizing', 97, tr('Finalisation import…', 'Finalizing import…'));
      const finRes = await finaliserImportPlanningRpc(currentImpId);
      if (!finRes.success) {
        throw new Error(finRes.error || 'Échec RPC finaliser_import_planning');
      }

      // Refresh authoritative import record
      const allImportsRes = await fetchPlanningReelImports();
      const finalizedImp: PlanningReelImport =
        allImportsRes.data.find((i) => i.id === currentImpId) || {
          id: currentImpId,
          nom: importName.trim() || rawFile.name,
          periodeDebut: interpretation.periodeDebut || new Date().toISOString().slice(0, 10),
          periodeFin: interpretation.periodeFin || new Date().toISOString().slice(0, 10),
          nomFichier: rawFile.name,
          formatDetecte: columnConfig.format,
          hashFichier: fileHash,
          nbLignes: interpretation.stats.validCount,
          nbEmployes: interpretation.stats.uniqueEmployeesCount,
          nbRejets: interpretation.stats.rejectsCount,
          statut: 'termine',
          fichierChemin: activeStoragePath,
          importePar: actorName,
          importeLe: new Date().toISOString(),
        };

      setUploadProgressPct(100);
      onSyncIndicatorChange?.(null);

      onLogAudit(
        'IMPORT_PLANNING_REEL',
        finalizedImp.nom,
        `Import ${finalizedImp.nomFichier} (${finalizedImp.periodeDebut} → ${finalizedImp.periodeFin}) : ${finalizedImp.nbLignes} lignes, ${finalizedImp.nbEmployes} employés, ${finalizedImp.nbRejets} rejets.`
      );

      onImportCompleted(finalizedImp);
    } catch (err: any) {
      const msg = err?.message || tr('Erreur lors de l’import dans Supabase.', 'Error importing into Supabase.');
      setUploadError(msg);
      notifyTopBar(false, 'erreur', uploadProgressPct, tr('Erreur import planning', 'Planning import error'), msg);
    } finally {
      setIsUploading(false);
    }
  };

  const handleConfirmAndSaveClick = () => {
    if (!interpretation || interpretation.validRows.length === 0) return;
    if (activeImportId && resumeStartChunk > 0) {
      void startDatabaseCommit(false);
      return;
    }
    if (interpretation.periodeDebut && interpretation.periodeFin) {
      const overlaps = findOverlappingImports(
        existingImports,
        interpretation.periodeDebut,
        interpretation.periodeFin
      );
      if (overlaps.length > 0) {
        setOverlappingImports(overlaps);
        setIsOverlapModalOpen(true);
        return;
      }
    }
    void startDatabaseCommit(false);
  };

  const handleCancelOngoing = () => {
    cancelUploadFlagRef.current = true;
    workerHandleRef.current?.cancel();
  };

  const handleAbandonFailed = async () => {
    if (activeImportId) {
      await abandonFailedImport(activeImportId, activeStoragePath);
    }
    setActiveImportId(null);
    setActiveStoragePath(null);
    setResumeStartChunk(0);
    setUploadError(null);
    onSyncIndicatorChange?.(null);
  };

  const canProceedStep1 =
    Boolean(rawFile && sheets.length > 0 && selectedSheet && !parseError) &&
    (!duplicateImport || duplicateAcknowledged);

  const canProceedStep2 =
    columnConfig.format === 'long'
      ? columnConfig.matriculeCol >= 0 &&
        (columnConfig.dateCol ?? -1) >= 0 &&
        (columnConfig.codeCol ?? -1) >= 0
      : columnConfig.matriculeCol >= 0 && (columnConfig.dayCols?.length || 0) > 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      data-testid="real-planning-import-wizard"
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-rose-600 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold truncate">
                {tr('Importer un planning réel', 'Import Real Planning')}
              </h2>
              <p className="text-xs text-slate-300 truncate">
                {tr(
                  'Assistant en 4 étapes · Fichier conservé · Validation complète avant écriture Supabase',
                  '4-step wizard · Original file archived · Full validation before Supabase write'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isUploading}
            aria-label={tr('Fermer', 'Close')}
            className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Stepper */}
        <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 flex items-center gap-2 overflow-x-auto text-xs shrink-0">
          {[
            { num: 1, label: tr('1. Fichier & feuille', '1. File & sheet') },
            { num: 2, label: tr('2. Format & colonnes', '2. Format & columns') },
            { num: 3, label: tr('3. Correspondance codes', '3. Code mapping') },
            { num: 4, label: tr('4. Aperçu & import', '4. Preview & import') },
          ].map((s) => (
            <div
              key={s.num}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap ${
                step === s.num
                  ? 'bg-slate-900 text-white'
                  : step > s.num
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-white border border-slate-200 text-slate-500'
              }`}
            >
              {step > s.num && <Check className="w-3.5 h-3.5" />}
              <span>{s.label}</span>
            </div>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
          {/* STEP 1 */}
          {step === 1 && (
            <div className="space-y-4">
              <div className="border-2 border-dashed border-slate-300 rounded-xl p-6 text-center bg-slate-50 hover:border-rose-400 transition-colors">
                <Upload className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                <p className="text-sm font-semibold text-slate-800">
                  {tr(
                    'Sélectionnez un fichier de planning réel (.xlsx, .xls, .csv ou .tsv)',
                    'Select a real planning file (.xlsx, .xls, .csv or .tsv)'
                  )}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  {tr(
                    'Formats supportés : format long (1 ligne par employé et par jour) ou format large (1 ligne par employé, 1 colonne par jour).',
                    'Supported layouts: long format (1 row per employee/day) or wide format (1 row per employee, 1 column per day).'
                  )}
                </p>
                <label className="mt-4 inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg font-semibold cursor-pointer">
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>{tr('Choisir un fichier', 'Choose file')}</span>
                  <input
                    type="file"
                    data-testid="real-planning-file-input"
                    accept=".xlsx,.xls,.csv,.tsv"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
                {isParsingFile && (
                  <div className="mt-3 flex items-center justify-center gap-2 text-slate-600">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>
                      {parseStageLabel ||
                        tr('Lecture et empreinte SHA-256 en cours…', 'Reading file and computing SHA-256…')}
                    </span>
                  </div>
                )}
              </div>

              {parseError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-medium flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{parseError}</span>
                </div>
              )}

              {rawFile && sheets.length > 0 && (
                <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        {tr('Nom de l’import', 'Import name')}
                      </label>
                      <input
                        type="text"
                        value={importName}
                        onChange={(e) => setImportName(e.target.value)}
                        data-testid="real-planning-import-name"
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        {tr('Feuille à analyser', 'Worksheet to parse')}
                      </label>
                      <select
                        value={selectedSheet}
                        onChange={(e) => handleSheetChange(e.target.value)}
                        data-testid="real-planning-sheet-select"
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white text-slate-900"
                      >
                        {sheets.map((s) => (
                          <option key={s.name} value={s.name}>
                            {s.name} ({Math.max(0, s.matrix.length - 1)} {tr('lignes', 'rows')})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500 pt-1">
                    <span>
                      <strong>{tr('Fichier :', 'File:')}</strong> {rawFile.name} ({Math.max(1, Math.round(rawFile.size / 1024))} Ko)
                    </span>
                    <span className="font-mono">
                      <strong>SHA-256 :</strong> {fileHash.slice(0, 16)}…
                    </span>
                  </div>
                </div>
              )}

              {duplicateImport && (
                <div
                  className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 space-y-2"
                  data-testid="duplicate-hash-warning"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">
                        {tr('Fichier identique déjà importé (même empreinte SHA-256)', 'Identical file already imported (same SHA-256 hash)')}
                      </p>
                      <p className="mt-0.5 text-amber-800">
                        {tr(
                          `L'import « ${duplicateImport.nom} » (${duplicateImport.periodeDebut} → ${duplicateImport.periodeFin}, ${duplicateImport.nbLignes} lignes) possède exactement la même empreinte.`,
                          `Import "${duplicateImport.nom}" (${duplicateImport.periodeDebut} → ${duplicateImport.periodeFin}, ${duplicateImport.nbLignes} rows) has the exact same hash.`
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={onClose}
                      className="px-3 py-1.5 rounded-lg border border-amber-400 bg-white text-amber-900 font-semibold hover:bg-amber-100 cursor-pointer"
                    >
                      {tr('Annuler', 'Cancel')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDuplicateAcknowledged(true)}
                      data-testid="btn-import-anyway"
                      className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                        duplicateAcknowledged
                          ? 'bg-emerald-600 text-white'
                          : 'bg-amber-700 hover:bg-amber-800 text-white'
                      }`}
                    >
                      {duplicateAcknowledged
                        ? tr('Confirmé : importer quand même', 'Confirmed: import anyway')
                        : tr('Importer quand même', 'Import anyway')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 2 */}
          {step === 2 && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 flex items-start gap-2.5">
                <Layers className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">
                    {tr('Format détecté automatiquement :', 'Auto-detected layout:')}{' '}
                    {columnConfig.format === 'large'
                      ? tr('Format LARGE (1 ligne par employé, 1 colonne par jour)', 'WIDE format (1 row per employee, 1 column per day)')
                      : tr('Format LONG (1 ligne par employé et par jour)', 'LONG format (1 row per employee and day)')}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleFormatSwitch('long')}
                  className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                    columnConfig.format === 'long'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  {tr('Format long', 'Long format')}
                </button>
                <button
                  type="button"
                  onClick={() => handleFormatSwitch('large')}
                  className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                    columnConfig.format === 'large'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  {tr('Format large (calendrier)', 'Wide format (calendar)')}
                </button>
              </div>

              <div className={`grid grid-cols-1 sm:grid-cols-2 ${columnConfig.format === 'long' ? 'lg:grid-cols-5' : 'lg:grid-cols-3'} gap-3`}>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {tr('Colonne Matricule / Badge', 'Badge / ID column')}
                  </label>
                  <select
                    value={columnConfig.matriculeCol}
                    onChange={(e) =>
                      setColumnConfig((p) => ({ ...p, matriculeCol: Number(e.target.value) }))
                    }
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {headers.map((h, i) => (
                      <option key={i} value={i}>
                        {i + 1}. {h}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {tr('Colonne Nom & Prénom (optionnel)', 'Full Name column (optional)')}
                  </label>
                  <select
                    value={columnConfig.nomPrenomCol ?? -1}
                    data-testid="col-select-nom-prenom"
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setColumnConfig((p) => ({ ...p, nomPrenomCol: val < 0 ? undefined : val }));
                    }}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value={-1}>{tr('— Aucune —', '— None —')}</option>
                    {headers.map((h, i) => (
                      <option key={i} value={i}>
                        {i + 1}. {h}
                      </option>
                    ))}
                  </select>
                </div>

                {columnConfig.format === 'long' && (
                  <>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        {tr('Colonne Date', 'Date column')}
                      </label>
                      <select
                        value={columnConfig.dateCol ?? 1}
                        onChange={(e) =>
                          setColumnConfig((p) => ({ ...p, dateCol: Number(e.target.value) }))
                        }
                        className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        {headers.map((h, i) => (
                          <option key={i} value={i}>
                            {i + 1}. {h}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        {tr('Colonne Shift suivi / Poste', 'Followed Shift / Code column')}
                      </label>
                      <select
                        value={columnConfig.codeCol ?? 2}
                        onChange={(e) =>
                          setColumnConfig((p) => ({ ...p, codeCol: Number(e.target.value) }))
                        }
                        className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        {headers.map((h, i) => (
                          <option key={i} value={i}>
                            {i + 1}. {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {tr('Colonne Groupe réel (optionnel)', 'Real group column (optional)')}
                  </label>
                  <select
                    value={columnConfig.groupeCol ?? -1}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setColumnConfig((p) => ({ ...p, groupeCol: val < 0 ? undefined : val }));
                    }}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value={-1}>{tr('— Aucune —', '— None —')}</option>
                    {headers.map((h, i) => (
                      <option key={i} value={i}>
                        {i + 1}. {h}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {needsMonthYear && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center gap-4">
                  <div className="flex items-center gap-2 text-amber-900 font-semibold">
                    <Calendar className="w-4 h-4 text-amber-700" />
                    <span>
                      {tr(
                        'Colonnes numérotées 1 à 31 détectées : précisez le mois et l’année du planning.',
                        'Day columns 1..31 detected: select the planning month and year.'
                      )}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={columnConfig.month ?? 1}
                      onChange={(e) =>
                        setColumnConfig((p) => ({ ...p, month: Number(e.target.value) }))
                      }
                      data-testid="large-month-select"
                      className="px-2.5 py-1.5 border border-amber-300 rounded-lg bg-white font-semibold"
                    >
                      {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                        <option key={m} value={m}>
                          {String(m).padStart(2, '0')}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={2010}
                      max={2035}
                      value={columnConfig.year ?? 2026}
                      onChange={(e) =>
                        setColumnConfig((p) => ({ ...p, year: Number(e.target.value) }))
                      }
                      data-testid="large-year-input"
                      className="w-24 px-2.5 py-1.5 border border-amber-300 rounded-lg bg-white font-semibold"
                    />
                  </div>
                </div>
              )}

              {columnConfig.format === 'large' && (
                <div className="text-[11px] text-slate-600">
                  <strong>{tr('Colonnes jours détectées :', 'Detected day columns:')}</strong>{' '}
                  {columnConfig.dayCols?.length || 0} {tr('colonnes', 'columns')}
                </div>
              )}

              {/* Raw preview with assigned column role tags */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-3 py-2 bg-slate-100 font-semibold text-slate-700">
                  {tr('Aperçu brut (5 premières lignes)', 'Raw preview (first 5 rows)')}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200">
                        {headers.slice(0, 12).map((h, idx) => {
                          const roleTag =
                            idx === columnConfig.matriculeCol
                              ? { label: tr('Matricule', 'Badge'), cls: 'bg-slate-900 text-white' }
                              : idx === columnConfig.nomPrenomCol
                              ? { label: tr('Nom', 'Last Name'), cls: 'bg-slate-200 text-slate-700' }
                              : idx === columnConfig.prenomCol
                              ? { label: tr('Prénom', 'First Name'), cls: 'bg-slate-200 text-slate-700' }
                              : columnConfig.format === 'long' && idx === columnConfig.dateCol
                              ? { label: tr('Date', 'Date'), cls: 'bg-blue-100 text-blue-800' }
                              : columnConfig.format === 'long' && idx === columnConfig.codeCol
                              ? { label: tr('Shift suivi', 'Shift'), cls: 'bg-emerald-100 text-emerald-800' }
                              : idx === columnConfig.groupeCol
                              ? { label: tr('Groupe', 'Group'), cls: 'bg-purple-100 text-purple-800' }
                              : null;
                          return (
                            <th key={idx} className="px-2.5 py-1.5 font-semibold text-slate-700 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <span>{h}</span>
                                {roleTag && (
                                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${roleTag.cls}`}>
                                    {roleTag.label}
                                  </span>
                                )}
                              </div>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {activeMatrix.slice(columnConfig.headerRowIndex + 1, columnConfig.headerRowIndex + 6).map((row, rIdx) => (
                        <tr key={rIdx} className="border-b border-slate-100">
                          {headers.slice(0, 12).map((_, cIdx) => (
                            <td key={cIdx} className="px-2.5 py-1 text-slate-700 whitespace-nowrap">
                              {String(row?.[cIdx] ?? '')}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* STEP 3 */}
          {step === 3 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-700">
                    {tr('Réutiliser une correspondance :', 'Reuse saved mapping:')}
                  </span>
                  <select
                    value={selectedMappingId}
                    onChange={(e) => handleApplySavedMapping(e.target.value)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-800"
                  >
                    <option value="">{tr('— Sélectionner —', '— Select —')}</option>
                    {savedMappings.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.nom}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newMappingName}
                    onChange={(e) => setNewMappingName(e.target.value)}
                    placeholder={tr('Nom de la correspondance…', 'Mapping name…')}
                    className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-800 w-48"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveCurrentMapping()}
                    disabled={!newMappingName.trim()}
                    className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white rounded-lg font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{tr('Enregistrer', 'Save')}</span>
                  </button>
                </div>
              </div>

              {mappingFeedback && (
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-medium">
                  {mappingFeedback}
                </div>
              )}

              {unmappedCodes.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    {tr(
                      `${unmappedCodes.length} code(s) ambigu(s) ou inconnu(s) restent à associer (ex. « M » peut signifier Matin ou Maladie). Aucune valeur par défaut silencieuse n'est appliquée.`,
                      `${unmappedCodes.length} ambiguous or unknown code(s) still require mapping (e.g., "M" may mean Morning or Sick leave). No silent default is applied.`
                    )}
                  </span>
                </div>
              )}

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-200 text-slate-700">
                      <th className="px-3 py-2 font-semibold">{tr('Code trouvé dans le fichier', 'Code in file')}</th>
                      <th className="px-3 py-2 font-semibold text-right">{tr('Occurrences', 'Occurrences')}</th>
                      <th className="px-3 py-2 font-semibold">{tr('Correspondance TransportOptim', 'TransportOptim mapping')}</th>
                      <th className="px-3 py-2 font-semibold">{tr('Statut', 'Status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {codeCounts.map((item) => {
                      const entry = codeMappings[item.code];
                      const isAssigned = Boolean(entry);
                      return (
                        <tr
                          key={item.code}
                          className={`border-b border-slate-100 ${isAssigned ? 'bg-white' : 'bg-amber-50/60'}`}
                        >
                          <td className="px-3 py-2 font-mono font-bold text-slate-900">{item.code}</td>
                          <td className="px-3 py-2 text-right font-mono text-slate-600">
                            {item.count.toLocaleString()}
                          </td>
                          <td className="px-3 py-2">
                            <select
                              value={entryToSelectValue(entry)}
                              data-testid={`code-mapping-select-${item.code}`}
                              onChange={(e) => {
                                const parsed = selectValueToEntry(e.target.value);
                                setCodeMappings((prev) => ({
                                  ...prev,
                                  [item.code]: parsed,
                                }));
                              }}
                              className={`w-full max-w-xs px-2.5 py-1.5 border rounded-lg bg-white font-medium ${
                                isAssigned ? 'border-slate-300 text-slate-900' : 'border-amber-400 text-amber-900'
                              }`}
                            >
                              <option value="">{tr('— Choisir un poste ou une absence —', '— Select shift or absence —')}</option>
                              {TARGET_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {tr(opt.labelFr, opt.labelEn)}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-3 py-2">
                            {isAssigned ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {tr('Associé', 'Mapped')}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-amber-800 font-semibold">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                {tr('À choisir', 'Required')}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {codeCounts.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-3 py-6 text-center text-slate-500">
                          {tr('Aucun code trouvé avec la configuration de colonnes actuelle.', 'No codes found with current column configuration.')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* STEP 4 */}
          {step === 4 && (
            <div className="space-y-4">
              {isInterpreting && (
                <div className="p-6 rounded-xl bg-slate-50 border border-slate-200 text-center space-y-3">
                  <Loader2 className="w-6 h-6 animate-spin text-rose-600 mx-auto" />
                  <p className="font-semibold text-slate-800">
                    {interpretStageLabel ||
                      `${tr('Validation et rapprochement des matricules en cours…', 'Validating rows and matching employee badges…')} (${interpretProgress}%)`}
                  </p>
                  <div className="w-full max-w-md mx-auto h-2 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-rose-600 transition-all"
                      style={{ width: `${interpretProgress}%` }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleCancelOngoing}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 text-xs font-semibold cursor-pointer"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    {tr('Annuler l’analyse', 'Cancel analysis')}
                  </button>
                </div>
              )}

              {interpretation && !isInterpreting && (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200">
                      <span className="text-[11px] text-emerald-700 font-semibold block">
                        {tr('Lignes valides', 'Valid rows')}
                      </span>
                      <span className="text-xl font-bold font-mono text-emerald-900" data-testid="validation-valid-count">
                        {interpretation.stats.validCount.toLocaleString()}
                      </span>
                    </div>
                    <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200">
                      <span className="text-[11px] text-blue-700 font-semibold block">
                        {tr('Employés reconnus', 'Matched employees')}
                      </span>
                      <span className="text-xl font-bold font-mono text-blue-900" data-testid="validation-employees-count">
                        {interpretation.stats.uniqueEmployeesCount.toLocaleString()}
                      </span>
                    </div>
                    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                      <span className="text-[11px] text-slate-600 font-semibold block">
                        {tr('Période détectée', 'Detected period')}
                      </span>
                      <span className="text-sm font-bold font-mono text-slate-900 block mt-1">
                        {interpretation.periodeDebut && interpretation.periodeFin
                          ? `${interpretation.periodeDebut} → ${interpretation.periodeFin}`
                          : '—'}
                      </span>
                    </div>
                    <div
                      className={`p-3.5 rounded-xl border ${
                        interpretation.stats.rejectsCount > 0
                          ? 'bg-amber-50 border-amber-200'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <span className="text-[11px] text-amber-800 font-semibold block">
                        {tr('Rejets', 'Rejects')}
                      </span>
                      <span className="text-xl font-bold font-mono text-amber-900" data-testid="validation-rejects-count">
                        {interpretation.stats.rejectsCount.toLocaleString()}
                      </span>
                    </div>
                  </div>

                  {interpretation.rejects.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-amber-900">
                        <span className="font-bold">{tr('Détail des rejets :', 'Reject breakdown:')}</span>
                        <span>
                          {tr('Matricule inconnu', 'Unknown badge')}:{' '}
                          <strong>{interpretation.stats.rejectsByMotif.matricule_inconnu}</strong>
                        </span>
                        <span>
                          {tr('Date invalide', 'Invalid date')}:{' '}
                          <strong>{interpretation.stats.rejectsByMotif.date_invalide}</strong>
                        </span>
                        <span>
                          {tr('Code inconnu', 'Unknown code')}:{' '}
                          <strong>{interpretation.stats.rejectsByMotif.code_inconnu}</strong>
                        </span>
                        <span>
                          {tr('Doublon', 'Duplicate')}:{' '}
                          <strong>{interpretation.stats.rejectsByMotif.doublon}</strong>
                        </span>
                        <span>
                          {tr('Hors période', 'Out of range')}:{' '}
                          <strong>{interpretation.stats.rejectsByMotif.hors_periode}</strong>
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => exportPlanningRejectsToCsv(interpretation.rejects)}
                        className="px-3 py-1.5 bg-white border border-amber-400 hover:bg-amber-100 text-amber-900 rounded-lg font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{tr('Télécharger les rejets (CSV)', 'Download rejects (CSV)')}</span>
                      </button>
                    </div>
                  )}

                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-3 py-2 bg-slate-100 font-semibold text-slate-700">
                      {tr('Aperçu des 20 premières lignes interprétées', 'Preview of first 20 interpreted rows')}
                    </div>
                    <div className="overflow-x-auto max-h-60">
                      <table className="w-full text-left border-collapse text-[11px]">
                        <thead className="sticky top-0 bg-slate-50 border-b border-slate-200">
                          <tr>
                            <th className="px-3 py-1.5 font-semibold">{tr('Matricule', 'Badge')}</th>
                            <th className="px-3 py-1.5 font-semibold">{tr('Nom & Prénom', 'Full Name')}</th>
                            <th className="px-3 py-1.5 font-semibold">{tr('Date', 'Date')}</th>
                            <th className="px-3 py-1.5 font-semibold">{tr('Poste réel', 'Real shift')}</th>
                            <th className="px-3 py-1.5 font-semibold">{tr('Motif absence', 'Absence reason')}</th>
                            <th className="px-3 py-1.5 font-semibold">{tr('Code origine', 'Raw code')}</th>
                            <th className="px-3 py-1.5 font-semibold">{tr('Groupe réel', 'Real group')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {interpretation.previewRows.map((row, idx) => (
                            <tr key={`${row.matricule}-${row.dateJour}-${idx}`} className="border-b border-slate-100">
                              <td className="px-3 py-1 font-mono font-semibold text-slate-900">{row.matricule}</td>
                              <td className="px-3 py-1 text-slate-700">
                                {employeeNameByBadge.get(row.matricule) || '—'}
                              </td>
                              <td className="px-3 py-1 font-mono text-slate-700">{row.dateJour}</td>
                              <td className="px-3 py-1 font-semibold text-slate-900">
                                {row.posteReel === 'JOUR' ? tr('JOUR / MATIN (08h–16h)', 'DAY / MORNING (08:00–16:00)') : row.posteReel}
                              </td>
                              <td className="px-3 py-1 text-slate-600">{row.motifAbsence || '—'}</td>
                              <td className="px-3 py-1 font-mono text-slate-500">{row.codeOrigine || '—'}</td>
                              <td className="px-3 py-1 text-slate-600">{row.groupeReel || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}

              {isUploading && (
                <div className="p-4 rounded-xl bg-slate-900 text-white space-y-2.5" data-testid="upload-progress-panel">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-rose-400" />
                      <span className="font-semibold">{uploadStage}</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-bold">{uploadProgressPct}%</span>
                      <button
                        type="button"
                        onClick={handleCancelOngoing}
                        className="px-2.5 py-1 rounded bg-slate-800 hover:bg-rose-600 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        <span>{tr('Annuler', 'Cancel')}</span>
                      </button>
                    </div>
                  </div>
                  <div className="w-full h-2 bg-slate-700 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-rose-500 transition-all"
                      style={{ width: `${uploadProgressPct}%` }}
                    />
                  </div>
                </div>
              )}

              {storageWarning && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-medium">
                  {storageWarning}
                </div>
              )}

              {uploadError && (
                <div
                  className="p-4 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 space-y-2"
                  data-testid="import-upload-error"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span className="font-semibold">{uploadError}</span>
                  </div>
                  {activeImportId && (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void startDatabaseCommit(false)}
                        data-testid="btn-resume-import"
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>{tr("Reprendre l'import", 'Resume import')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAbandonFailed()}
                        className="px-3 py-1.5 rounded-lg border border-rose-300 bg-white text-rose-800 font-semibold hover:bg-rose-100 cursor-pointer"
                      >
                        {tr('Abandonner', 'Abandon')}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div>
            {step > 1 && (
              <button
                type="button"
                disabled={isUploading || isInterpreting}
                onClick={() => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4) : s))}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{tr('Étape précédente', 'Previous step')}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isUploading}
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-700 text-xs font-semibold cursor-pointer"
            >
              {tr('Fermer', 'Close')}
            </button>

            {step === 1 && (
              <button
                type="button"
                disabled={!canProceedStep1}
                onClick={() => setStep(2)}
                data-testid="wizard-next-step-1"
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <span>{tr('Suivant : Format & colonnes', 'Next: Format & columns')}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}

            {step === 2 && (
              <button
                type="button"
                disabled={!canProceedStep2 || isScanningCodes}
                onClick={() => void handleGoToStep3()}
                data-testid="wizard-next-step-2"
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                {isScanningCodes ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{tr('Analyse des codes…', 'Scanning codes…')}</span>
                  </>
                ) : (
                  <>
                    <span>{tr('Suivant : Correspondance des codes', 'Next: Code mapping')}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </>
                )}
              </button>
            )}

            {step === 3 && (
              <button
                type="button"
                disabled={codeCounts.length === 0 || unmappedCodes.length > 0}
                onClick={() => void handleGoToStep4()}
                data-testid="wizard-next-step-3"
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <span>{tr('Suivant : Aperçu & validation', 'Next: Preview & validation')}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}

            {step === 4 && (
              <button
                type="button"
                disabled={isUploading || isInterpreting || !interpretation || interpretation.validRows.length === 0}
                onClick={handleConfirmAndSaveClick}
                data-testid="wizard-confirm-import"
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {activeImportId && resumeStartChunk > 0
                    ? tr("Reprendre l'enregistrement", 'Resume saving')
                    : tr('Importer dans Supabase', 'Import into Supabase')}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Overlap Confirmation Modal */}
      {isOverlapModalOpen && (
        <div
          className="fixed inset-0 z-[60] bg-slate-950/70 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          data-testid="overlap-confirmation-modal"
        >
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xl max-w-lg w-full p-6 space-y-4 text-xs">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {tr('Chevauchement de période détecté', 'Overlapping period detected')}
                </h3>
                <p className="text-slate-600 mt-1">
                  {tr(
                    `La période ${interpretation?.periodeDebut} → ${interpretation?.periodeFin} chevauche ${overlappingImports.length} import(s) déjà terminé(s) :`,
                    `Period ${interpretation?.periodeDebut} → ${interpretation?.periodeFin} overlaps ${overlappingImports.length} completed import(s):`
                  )}
                </p>
                <ul className="mt-2 list-disc list-inside text-slate-700 space-y-0.5">
                  {overlappingImports.map((imp) => (
                    <li key={imp.id}>
                      <strong>{imp.nom}</strong> ({imp.periodeDebut} → {imp.periodeFin})
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsOverlapModalOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer"
              >
                {tr('Annuler', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={() => void startDatabaseCommit(false)}
                data-testid="btn-overlap-keep"
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-100 text-slate-900 font-semibold hover:bg-slate-200 cursor-pointer"
              >
                {tr('Conserver les deux', 'Keep both')}
              </button>
              <button
                type="button"
                onClick={() => void startDatabaseCommit(true)}
                data-testid="btn-overlap-replace"
                className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer"
              >
                {tr('Remplacer la période existante', 'Replace existing period')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
