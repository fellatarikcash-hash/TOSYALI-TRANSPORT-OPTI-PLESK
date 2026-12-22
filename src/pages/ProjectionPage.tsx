import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Employee,
  Repere,
  Vehicule,
  ProjectionMensuelle,
  ProjectionJour,
  OfflineAction,
  UserRole,
} from '../types';
import { generateMonthlyProjection } from '../lib/projection';
import {
  fetchProjectionsFromSupabase,
  saveProjectionToSupabase,
  isNetworkOfflineError,
} from '../lib/supabase';
import { StorageService } from '../lib/storage';
import {
  Calendar,
  Download,
  Play,
  Zap,
  CheckCircle,
  AlertCircle,
  RefreshCw,
  Loader2,
  Database,
  Edit3,
  Save,
  X,
} from 'lucide-react';
import { downloadFile, sanitizeCsvCell } from '../lib/export';
import { useI18n } from '../lib/i18n';

interface DayAdjustmentDraft {
  lignesRequises: number;
  bus_50: number;
  bus_29: number;
  minibus_15: number;
  van_8: number;
  kmTotal: number;
  coutJourDzd: number;
}

function recalculateProjectionSynthese(
  jours: ProjectionJour[],
  baseSynthese: ProjectionMensuelle['synthese']
): ProjectionMensuelle['synthese'] {
  const totalJours = jours.length || baseSynthese.totalJours;
  let passagersMoisTotal = 0;
  let kmMoisTotal = 0;
  let coutMoisTotalDzd = 0;
  let totalRepos = 0;

  const flotteMaxRequise = {
    bus_50: 0,
    bus_29: 0,
    minibus_15: 0,
    van_8: 0,
    total: 0,
  };

  for (const j of jours) {
    passagersMoisTotal += Number(j.passagersTotal) || 0;
    kmMoisTotal += Number(j.kmTotal) || 0;
    coutMoisTotalDzd += Number(j.coutJourDzd) || 0;
    totalRepos += Number(j.effectifRepos) || 0;

    const b50 = Number(j.flotteParType.bus_50) || 0;
    const b29 = Number(j.flotteParType.bus_29) || 0;
    const m15 = Number(j.flotteParType.minibus_15) || 0;
    const v8 = Number(j.flotteParType.van_8) || 0;

    flotteMaxRequise.bus_50 = Math.max(flotteMaxRequise.bus_50, b50);
    flotteMaxRequise.bus_29 = Math.max(flotteMaxRequise.bus_29, b29);
    flotteMaxRequise.minibus_15 = Math.max(flotteMaxRequise.minibus_15, m15);
    flotteMaxRequise.van_8 = Math.max(flotteMaxRequise.van_8, v8);
  }

  flotteMaxRequise.total =
    flotteMaxRequise.bus_50 +
    flotteMaxRequise.bus_29 +
    flotteMaxRequise.minibus_15 +
    flotteMaxRequise.van_8;

  const joursCritiques = [...jours]
    .sort((a, b) => b.passagersTotal - a.passagersTotal)
    .slice(0, 3)
    .map((d) => d.date);

  return {
    ...baseSynthese,
    totalJours,
    passagersMoisTotal,
    kmMoisTotal: Number(kmMoisTotal.toFixed(1)),
    coutMoisTotalDzd: Math.round(coutMoisTotalDzd),
    flotteMaxRequise,
    joursCritiques,
    effectifMoyenReposJour: totalJours > 0 ? Math.round(totalRepos / totalJours) : 0,
  };
}

interface ProjectionPageProps {
  employees: Employee[];
  reperes: Repere[];
  vehicules: Vehicule[];
  absences: any[];
  savedProjections: ProjectionMensuelle[];
  onSaveProjection?: (proj: ProjectionMensuelle) => Promise<{ success: boolean; queued?: boolean; error?: string }> | void;
  onProjectionsLoaded?: (projections: ProjectionMensuelle[]) => void;
  onProjectionSaved?: (projection: ProjectionMensuelle) => void;
  onEnqueueOffline?: (
    type: OfflineAction['type'],
    payload: any,
    meta?: {
      entityId?: string;
      entityLabel?: string;
      baseVersion?: number;
      baseUpdatedAt?: string;
      baseSnapshot?: Record<string, any>;
      idempotencyKey?: string;
    }
  ) => void;
  actorName?: string;
  role: UserRole;
  onLogAudit: (action: string, objet: string, details: string) => void;
}

export const ProjectionPage: React.FC<ProjectionPageProps> = ({
  employees,
  reperes,
  vehicules,
  absences,
  savedProjections,
  onProjectionsLoaded,
  onProjectionSaved,
  onEnqueueOffline,
  actorName,
  role,
  onLogAudit,
}) => {
  const { tr } = useI18n();
  const [projections, setProjections] = useState<ProjectionMensuelle[]>(savedProjections);
  const [selectedMonth, setSelectedMonth] = useState(savedProjections[0]?.mois || '2026-11');
  const [isLoadingProjections, setIsLoadingProjections] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isCalculating, setIsCalculating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [editingDate, setEditingDate] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<DayAdjustmentDraft | null>(null);
  const [selectedProjection, setSelectedProjection] = useState<ProjectionMensuelle | null>(
    savedProjections[0] || null
  );
  const [saveFeedback, setSaveFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const isMountedRef = useRef(true);
  const hasLoadedInitialRef = useRef(false);

  const currentProjection = selectedProjection || projections[0] || null;

  // Keep local list aligned if parent updates savedProjections (e.g. after offline queue replay)
  useEffect(() => {
    if (savedProjections.length > 0 && hasLoadedInitialRef.current) {
      setProjections(savedProjections);
    }
  }, [savedProjections]);

  const loadProjectionsFromSupabase = useCallback(async () => {
    setIsLoadingProjections(true);
    setLoadError(null);
    try {
      const res = await fetchProjectionsFromSupabase();
      if (!isMountedRef.current) return;

      if (res.error) {
        setLoadError(
          res.tableMissing
            ? tr(
                'Table projections_mensuelles absente dans Supabase. Exécutez src/db/schema_complet_migration.sql dans le SQL Editor.',
                'Table projections_mensuelles is missing in Supabase. Run src/db/schema_complet_migration.sql in the SQL Editor.'
              )
            : tr(
                `Impossible de charger les projections depuis Supabase : ${res.error}`,
                `Unable to load projections from Supabase: ${res.error}`
              )
        );
        const cached = StorageService.getProjections();
        if (cached.length > 0) {
          setProjections(cached);
          setSelectedProjection((prev) => prev || cached[0]);
        }
        return;
      }

      hasLoadedInitialRef.current = true;
      setProjections(res.data);
      StorageService.saveProjections(res.data);
      onProjectionsLoaded?.(res.data);

      if (res.data.length > 0) {
        setSelectedProjection((prev) => {
          if (prev) {
            const refreshed = res.data.find((p) => p.id === prev.id || p.mois === prev.mois);
            if (refreshed) return refreshed;
          }
          return res.data[0];
        });
        setSelectedMonth((prevMonth) => {
          const match = res.data.find((p) => p.mois === prevMonth);
          return match ? match.mois : res.data[0].mois || prevMonth;
        });
      } else {
        setSelectedProjection(null);
      }
    } catch (err: any) {
      if (!isMountedRef.current) return;
      const offline = isNetworkOfflineError(err);
      setLoadError(
        offline
          ? tr(
              'Mode hors ligne détecté : affichage des projections en cache local.',
              'Offline mode detected: displaying locally cached projections.'
            )
          : tr(
              `Erreur lors du chargement des projections Supabase : ${err?.message || 'Erreur réseau'}`,
              `Error loading Supabase projections: ${err?.message || 'Network error'}`
            )
      );
      const cached = StorageService.getProjections();
      if (cached.length > 0) {
        setProjections(cached);
        setSelectedProjection((prev) => prev || cached[0]);
      }
    } finally {
      if (isMountedRef.current) {
        setIsLoadingProjections(false);
      }
    }
  }, [onProjectionsLoaded, tr]);

  // Always load fresh projections directly from Supabase on mount
  useEffect(() => {
    isMountedRef.current = true;
    void loadProjectionsFromSupabase();
    return () => {
      isMountedRef.current = false;
    };
  }, [loadProjectionsFromSupabase]);

  const queueProjectionOffline = (
    projToQueue: ProjectionMensuelle,
    existing?: ProjectionMensuelle
  ) => {
    const queuedProj: ProjectionMensuelle = {
      ...projToQueue,
      version: (existing?.version || projToQueue.version || 0) + 1,
      modifieLe: new Date().toISOString(),
    };
    const meta = {
      entityId: queuedProj.id,
      entityLabel: `Projection ${queuedProj.mois}`,
      baseUpdatedAt: existing?.modifieLe || existing?.dateCalcul,
      baseVersion: existing?.version,
      baseSnapshot: existing as Record<string, any> | undefined,
    };
    if (onEnqueueOffline) {
      onEnqueueOffline('projection_save', queuedProj, meta);
    } else {
      StorageService.enqueueOfflineAction('projection_save', queuedProj, meta);
    }
    setProjections((prev) => [queuedProj, ...prev.filter((p) => p.id !== queuedProj.id)]);
    setSelectedProjection(queuedProj);
    StorageService.saveProjection(queuedProj);
    onProjectionSaved?.(queuedProj);
    setSaveFeedback({
      type: 'success',
      message: tr(
        `Projection ${queuedProj.mois} mise en file hors ligne (synchronisation automatique à la reconnexion).`,
        `Projection ${queuedProj.mois} queued offline (automatic sync on reconnect).`
      ),
    });
  };

  const persistProjectionToSupabase = async (
    projToSave: ProjectionMensuelle,
    options: {
      existing?: ProjectionMensuelle;
      previousProjection: ProjectionMensuelle | null;
      actor: string;
      successMessageFr: (version: number) => string;
      successMessageEn: (version: number) => string;
      auditAction: string;
      auditDetails: (version: number, queued: boolean) => string;
    }
  ): Promise<boolean> => {
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline) {
      queueProjectionOffline(projToSave, options.existing);
      onLogAudit(options.auditAction, projToSave.id, options.auditDetails((projToSave.version || 0) + 1, true));
      return true;
    }

    setIsSaving(true);
    try {
      const res = await saveProjectionToSupabase(projToSave, options.actor);
      if (!isMountedRef.current) return false;

      if (!res.success) {
        if (res.isOffline || isNetworkOfflineError(res.error)) {
          queueProjectionOffline(projToSave, options.existing);
          onLogAudit(
            options.auditAction,
            projToSave.id,
            options.auditDetails((projToSave.version || 0) + 1, true)
          );
          return true;
        }

        // Rollback local UI state on Supabase write failure
        setSelectedProjection(options.previousProjection);
        setSaveFeedback({
          type: 'error',
          message: tr(
            `Échec de la sauvegarde automatique dans Supabase : ${res.error || 'Erreur API'}. Modification annulée.`,
            `Automatic save to Supabase failed: ${res.error || 'API error'}. Change rolled back.`
          ),
        });
        return false;
      }

      const confirmedProjection: ProjectionMensuelle = res.data || {
        ...projToSave,
        version: (projToSave.version || 0) + 1,
        modifieLe: new Date().toISOString(),
      };

      setProjections((prev) => [
        confirmedProjection,
        ...prev.filter((p) => p.id !== confirmedProjection.id),
      ]);
      setSelectedProjection(confirmedProjection);
      StorageService.saveProjection(confirmedProjection);
      onProjectionSaved?.(confirmedProjection);
      setLoadError(null);
      const v = confirmedProjection.version || 1;
      setSaveFeedback({
        type: 'success',
        message: tr(options.successMessageFr(v), options.successMessageEn(v)),
      });
      onLogAudit(options.auditAction, confirmedProjection.id, options.auditDetails(v, false));
      return true;
    } finally {
      if (isMountedRef.current) {
        setIsSaving(false);
      }
    }
  };

  const handleRunProjection = async () => {
    setIsCalculating(true);
    setSaveFeedback(null);
    setEditingDate(null);
    setEditDraft(null);
    const previousProjection = selectedProjection;
    const actor = actorName || 'Planificateur Transport';

    try {
      const generated = generateMonthlyProjection(
        selectedMonth,
        employees,
        reperes,
        vehicules,
        absences
      );

      const existing = projections.find((p) => p.mois === selectedMonth);
      const projToSave: ProjectionMensuelle = {
        ...generated,
        id: existing?.id || generated.id,
        auteur: actor,
        version: existing?.version ?? 0,
        parametres: {
          mois: selectedMonth,
          effectifActif: employees.filter((e) => e.actif).length,
          totalReperes: reperes.length,
          totalVehicules: vehicules.length,
          totalAbsences: absences.length,
        },
      };

      await persistProjectionToSupabase(projToSave, {
        existing,
        previousProjection,
        actor,
        successMessageFr: (v) =>
          `Projection mensuelle ${selectedMonth} enregistrée automatiquement et confirmée dans Supabase (v${v}).`,
        successMessageEn: (v) =>
          `Monthly projection ${selectedMonth} automatically saved and confirmed in Supabase (v${v}).`,
        auditAction: 'PROJECTION_MENSUELLE',
        auditDetails: (v, queued) =>
          queued
            ? `Projection mensuelle calculée pour ${selectedMonth} et mise en file hors ligne (EF-60, EF-65).`
            : `Projection mensuelle calculée et persistée automatiquement dans Supabase pour ${selectedMonth} (v${v}).`,
      });
    } finally {
      if (isMountedRef.current) {
        setIsCalculating(false);
      }
    }
  };

  const handleStartEditDay = (jour: ProjectionJour) => {
    if (role === 'lecteur' || isSaving) return;
    setEditingDate(jour.date);
    setEditDraft({
      lignesRequises: jour.lignesRequises,
      bus_50: jour.flotteParType.bus_50 || 0,
      bus_29: jour.flotteParType.bus_29,
      minibus_15: jour.flotteParType.minibus_15,
      van_8: jour.flotteParType.van_8,
      kmTotal: jour.kmTotal,
      coutJourDzd: jour.coutJourDzd,
    });
  };

  const handleCancelEditDay = () => {
    setEditingDate(null);
    setEditDraft(null);
  };

  const handleSaveDayAdjustment = async (date: string) => {
    if (!currentProjection || !editDraft || role === 'lecteur') return;
    setSaveFeedback(null);

    const previousProjection = currentProjection;
    const actor = actorName || 'Planificateur Transport';

    const updatedJours: ProjectionJour[] = currentProjection.jours.map((j) => {
      if (j.date !== date) return j;
      const b50 = Math.max(0, Math.round(Number(editDraft.bus_50) || 0));
      const b29 = Math.max(0, Math.round(Number(editDraft.bus_29) || 0));
      const m15 = Math.max(0, Math.round(Number(editDraft.minibus_15) || 0));
      const v8 = Math.max(0, Math.round(Number(editDraft.van_8) || 0));
      const lignes = Math.max(0, Math.round(Number(editDraft.lignesRequises) || 0));
      const km = Math.max(0, Number((Number(editDraft.kmTotal) || 0).toFixed(1)));
      const cout = Math.max(0, Math.round(Number(editDraft.coutJourDzd) || 0));

      return {
        ...j,
        lignesRequises: lignes,
        flotteParType: {
          bus_50: b50,
          bus_29: b29,
          minibus_15: m15,
          van_8: v8,
        },
        kmTotal: km,
        coutJourDzd: cout,
        utiliseCache: false,
      };
    });

    const updatedSynthese = recalculateProjectionSynthese(updatedJours, currentProjection.synthese);
    const prevAdjustments = Number(currentProjection.parametres?.ajustementsManuels || 0);
    const adjustedProjection: ProjectionMensuelle = {
      ...currentProjection,
      auteur: actor,
      synthese: updatedSynthese,
      jours: updatedJours,
      parametres: {
        ...(currentProjection.parametres || {}),
        ajustementsManuels: prevAdjustments + 1,
        dernierAjustementDate: date,
        dernierAjustementLe: new Date().toISOString(),
      },
    };

    const ok = await persistProjectionToSupabase(adjustedProjection, {
      existing: currentProjection,
      previousProjection,
      actor,
      successMessageFr: (v) =>
        `Ajustement du ${date} enregistré automatiquement dans Supabase (Projection ${currentProjection.mois}, v${v}).`,
      successMessageEn: (v) =>
        `Adjustment for ${date} automatically saved to Supabase (Projection ${currentProjection.mois}, v${v}).`,
      auditAction: 'AJUSTEMENT_PROJECTION',
      auditDetails: (v, queued) =>
        queued
          ? `Ajustement manuel du ${date} sur projection ${currentProjection.mois} mis en file hors ligne.`
          : `Ajustement manuel du ${date} sur projection ${currentProjection.mois} sauvegardé dans Supabase (v${v}).`,
    });

    if (ok && isMountedRef.current) {
      setEditingDate(null);
      setEditDraft(null);
    }
  };

  const handleExportCsv = () => {
    if (!currentProjection) return;

    const headers = [
      'Date',
      'Jour',
      'Groupe en Repos',
      'Effectif Repos',
      'Nuit',
      'Jour',
      'Soir',
      'Lignes Requises',
      'Passagers Total',
      'Grands Bus 50p',
      'Bus 29p',
      'Minibus 15p',
      'Van 8p',
      'Km Total',
      'Cout (DZD)',
      'Cache Utilise',
    ];

    const rows = currentProjection.jours.map((j) => [
      sanitizeCsvCell(j.date),
      sanitizeCsvCell(j.jourNom),
      sanitizeCsvCell(j.groupeEnRepos),
      sanitizeCsvCell(j.effectifRepos),
      sanitizeCsvCell(j.effectifsShift.NUIT),
      sanitizeCsvCell(j.effectifsShift.JOUR),
      sanitizeCsvCell(j.effectifsShift.SOIR),
      sanitizeCsvCell(j.lignesRequises),
      sanitizeCsvCell(j.passagersTotal),
      sanitizeCsvCell(j.flotteParType.bus_50 || 0),
      sanitizeCsvCell(j.flotteParType.bus_29),
      sanitizeCsvCell(j.flotteParType.minibus_15),
      sanitizeCsvCell(j.flotteParType.van_8),
      sanitizeCsvCell(j.kmTotal),
      sanitizeCsvCell(j.coutJourDzd),
      sanitizeCsvCell(j.utiliseCache ? 'Oui' : 'Non'),
    ]);

    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    downloadFile(csvContent, `projection_${currentProjection.mois}.csv`, 'text/csv;charset=utf-8;');
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">
            <span>{tr('Dimensionnement Flotte & Prévisions', 'Fleet Sizing & Forecasting')}</span>
            <span aria-hidden="true">·</span>
            <span>{tr('Site Tosyali Bethioua', 'Tosyali Bethioua Site')}</span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight mt-0.5">
            {tr('Projection Mensuelle des Besoins en Transport (EF-60)', 'Monthly Transport Demand Projection (EF-60)')}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {projections.length > 0 && (
            <select
              value={currentProjection?.id || ''}
              onChange={(e) => {
                const match = projections.find((p) => p.id === e.target.value);
                if (match) {
                  setSelectedProjection(match);
                  setSelectedMonth(match.mois);
                }
              }}
              aria-label={tr('Projections enregistrées', 'Saved projections')}
              className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 shadow-sm"
            >
              {projections.map((p) => (
                <option key={p.id} value={p.id}>
                  {tr('Projection', 'Projection')} {p.mois} ({p.synthese.passagersMoisTotal.toLocaleString()} pax)
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => void loadProjectionsFromSupabase()}
            disabled={isLoadingProjections}
            title={tr('Recharger les projections depuis Supabase', 'Reload projections from Supabase')}
            className="px-2.5 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${isLoadingProjections ? 'animate-spin' : ''}`} />
            <span className="hidden md:inline">{tr('Actualiser', 'Refresh')}</span>
          </button>

          <div className="flex items-center gap-2 bg-white px-3 py-1.5 border border-slate-300 rounded-lg shadow-sm text-xs">
            <Calendar className="w-3.5 h-3.5 text-slate-500" />
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => {
                const nextMonth = e.target.value;
                if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(nextMonth)) return;
                setSelectedMonth(nextMonth);
                const existingForMonth = projections.find((p) => p.mois === nextMonth);
                if (existingForMonth) {
                  setSelectedProjection(existingForMonth);
                }
              }}
              className="font-mono font-bold text-slate-800 bg-transparent focus:outline-none"
            />
          </div>

          {currentProjection && (
            <button
              onClick={handleExportCsv}
              className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />
              <span>{tr('Export CSV (EF-64)', 'Export CSV (EF-64)')}</span>
            </button>
          )}

          {role !== 'lecteur' && (
            <button
              onClick={() => void handleRunProjection()}
              disabled={isCalculating || isSaving}
              className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-bold flex items-center gap-2 shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
            >
              {isCalculating || isSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current" />
              )}
              <span>
                {isSaving
                  ? tr('Sauvegarde Supabase...', 'Saving to Supabase...')
                  : isCalculating
                  ? tr('Calcul en cours...', 'Computing...')
                  : tr('Calculer & enregistrer', 'Compute & Save')}
              </span>
            </button>
          )}
        </div>
      </div>

      {isLoadingProjections && (
        <div className="p-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 flex items-center gap-2 shadow-sm">
          <Loader2 className="w-4 h-4 text-blue-600 animate-spin shrink-0" />
          <span>{tr('Chargement des projections mensuelles depuis Supabase...', 'Loading monthly projections from Supabase...')}</span>
        </div>
      )}

      {loadError && (
        <div
          role="alert"
          className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-xs font-semibold flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadProjectionsFromSupabase()}
            className="px-2.5 py-1 rounded bg-white border border-amber-300 text-amber-800 hover:bg-amber-100 text-[11px] font-bold shrink-0 cursor-pointer"
          >
            {tr('Réessayer', 'Retry')}
          </button>
        </div>
      )}

      {saveFeedback && (
        <div
          role="alert"
          className={`p-3 rounded-lg border text-xs font-semibold flex items-center justify-between gap-2 ${
            saveFeedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {saveFeedback.type === 'success' ? (
              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{saveFeedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setSaveFeedback(null)}
            className="text-xs font-bold opacity-70 hover:opacity-100 cursor-pointer"
          >
            ×
          </button>
        </div>
      )}

      {/* Composition Cache Information Strip (EF-65) */}
      <div className="bg-slate-900 text-white p-4 rounded-xl text-xs flex items-center justify-between shadow-sm border border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-emerald-600 flex items-center justify-center shrink-0">
            <Zap className="w-4 h-4 text-white" />
          </div>
          <div>
            <strong className="block font-semibold">
              {tr('Moteur de Cache par Composition (EF-65)', 'Composition Caching Engine (EF-65)')}
            </strong>
            <span className="text-slate-400">
              {tr(
                'Les jours présentant une composition de shift identique dans le cycle 6×2 réutilisent les tournées calculées, garantissant une exécution instantanée.',
                'Days with an identical 6×2 shift composition reuse computed bus routes for near-instant calculation.'
              )}
            </span>
          </div>
        </div>
        <div className="hidden sm:block text-[11px] text-emerald-400 font-mono">
          {tr('✓ Accélération x8 active', '✓ 8x Speedup Active')}
        </div>
      </div>

      {!isLoadingProjections && !currentProjection && (
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center space-y-2 shadow-sm">
          <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
            <Database className="w-5 h-5" />
          </div>
          <h2 className="text-sm font-bold text-slate-900">
            {tr('Aucune projection mensuelle enregistrée', 'No saved monthly projection')}
          </h2>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {tr(
              'Sélectionnez un mois puis lancez « Calculer & enregistrer » : la projection sera sauvegardée automatiquement dans Supabase.',
              'Select a month and click "Compute & Save": the projection will be automatically persisted to Supabase.'
            )}
          </p>
        </div>
      )}

      {/* Projection Summary Dashboard Cards (EF-61, EF-62) */}
      {currentProjection && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm">
              <span className="text-xs text-slate-500 font-semibold block">
                {tr('Passagers du Mois', 'Monthly Passengers')}
              </span>
              <span className="text-2xl font-bold text-slate-900 font-mono mt-1 block">
                {currentProjection.synthese.passagersMoisTotal.toLocaleString()}
              </span>
              <span className="text-[11px] text-slate-400">
                {tr('Sur', 'Across')} {currentProjection.synthese.totalJours} {tr('jours ouvrés', 'operating days')}
              </span>
            </div>

            <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm">
              <span className="text-xs text-slate-500 font-semibold block">
                {tr('Dimensionnement Flotte Max (EF-62)', 'Peak Fleet Sizing (EF-62)')}
              </span>
              <span className="text-2xl font-bold text-blue-700 font-mono mt-1 block">
                {currentProjection.synthese.flotteMaxRequise.total} {tr('véhicules', 'vehicles')}
              </span>
              <span className="text-[11px] text-slate-500">
                {currentProjection.synthese.flotteMaxRequise.bus_50 || 0} GB 50p · {currentProjection.synthese.flotteMaxRequise.bus_29} Bus 29p · {currentProjection.synthese.flotteMaxRequise.minibus_15} Minibus · {currentProjection.synthese.flotteMaxRequise.van_8} Vans
              </span>
            </div>

            <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm">
              <span className="text-xs text-slate-500 font-semibold block">
                {tr('Kilométrage Projeté', 'Projected Mileage')}
              </span>
              <span className="text-2xl font-bold text-slate-900 font-mono mt-1 block">
                {currentProjection.synthese.kmMoisTotal.toLocaleString()} km
              </span>
              <span className="text-[11px] text-slate-400">
                {tr('Ensemble des tournées 3x8', 'All 3×8 shift routes')}
              </span>
            </div>

            <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm">
              <span className="text-xs text-slate-500 font-semibold block">
                {tr('Budget Estimé du Mois', 'Estimated Monthly Budget')}
              </span>
              <span className="text-2xl font-bold text-slate-900 font-mono mt-1 block">
                {currentProjection.synthese.coutMoisTotalDzd.toLocaleString()} DZD
              </span>
              <span className="text-[11px] text-slate-400">
                {tr('Carburant + coûts fixes prestataires', 'Fuel + fixed contractor costs')}
              </span>
            </div>
          </div>

          {/* Day-by-Day Table with Shift & Fleet Details (EF-61, EF-113) */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {tr('Détail Journalier de la Projection', 'Daily Projection Breakdown')} · {currentProjection.mois}
                </h3>
                <p className="text-xs text-slate-500">
                  {tr('Moyenne quotidienne en repos:', 'Daily average on rest:')}{' '}
                  <strong className="text-slate-800">
                    {currentProjection.synthese.effectifMoyenReposJour} {tr('employés', 'employees')}
                  </strong>{' '}
                  (EF-113)
                </p>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 font-mono">
                <Database className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>
                  Supabase · v{currentProjection.version || 1}
                  {(currentProjection.modifieLe || currentProjection.dateCalcul) &&
                    ` · ${new Date(currentProjection.modifieLe || currentProjection.dateCalcul).toLocaleString('fr-FR', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}`}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-100 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="p-3">{tr('Date', 'Date')}</th>
                    <th className="p-3">{tr('Jour', 'Day')}</th>
                    <th className="p-3">{tr('Groupe en Repos (EF-111)', 'Resting Group (EF-111)')}</th>
                    <th className="p-3 text-right">{tr('Lignes', 'Routes')}</th>
                    <th className="p-3 text-right">{tr('Passagers', 'Passengers')}</th>
                    <th className="p-3 text-center">{tr('Flotte Recommandée (50p / 29p / Mini / Van)', 'Recommended Fleet (50s / 29s / Mini / Van)')}</th>
                    <th className="p-3 text-right">{tr('Km Jour', 'Daily Km')}</th>
                    <th className="p-3 text-right">{tr('Coût Jour (DZD)', 'Daily Cost (DZD)')}</th>
                    <th className="p-3 text-center">Cache (EF-65)</th>
                    {role !== 'lecteur' && (
                      <th className="p-3 text-center">{tr('Ajustement', 'Adjust')}</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {currentProjection.jours.map((jour) => {
                    const isEditing = editingDate === jour.date && editDraft !== null;
                    return (
                      <tr key={jour.date} className={isEditing ? 'bg-blue-50/60' : 'hover:bg-slate-50'}>
                        <td className="p-3 font-bold text-slate-900 whitespace-nowrap">{jour.date}</td>
                        <td className="p-3 font-sans font-medium text-slate-600">{jour.jourNom}</td>
                        <td className="p-3 font-sans">
                          <span className="font-bold text-amber-800">{jour.groupeEnRepos}</span>{' '}
                          <span className="text-[11px] text-slate-400">({jour.effectifRepos} emp.)</span>
                        </td>
                        <td className="p-3 text-right font-bold text-blue-700">
                          {isEditing ? (
                            <input
                              type="number"
                              min={0}
                              value={editDraft.lignesRequises}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  lignesRequises: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              aria-label={tr('Lignes requises', 'Required routes')}
                              className="w-16 px-1.5 py-1 text-right bg-white border border-blue-300 rounded text-xs font-mono"
                            />
                          ) : (
                            jour.lignesRequises
                          )}
                        </td>
                        <td className="p-3 text-right font-bold text-slate-900">{jour.passagersTotal}</td>
                        <td className="p-3 text-center text-slate-700 font-semibold font-sans text-[11px]">
                          {isEditing ? (
                            <div className="inline-flex items-center gap-1 font-mono">
                              <label className="inline-flex items-center gap-0.5 text-indigo-700">
                                <input
                                  type="number"
                                  min={0}
                                  value={editDraft.bus_50}
                                  onChange={(e) => {
                                    const bus_50 = Math.max(0, Number(e.target.value) || 0);
                                    setEditDraft({
                                      ...editDraft,
                                      bus_50,
                                      lignesRequises: bus_50 + editDraft.bus_29 + editDraft.minibus_15 + editDraft.van_8,
                                    });
                                  }}
                                  className="w-11 px-1 py-0.5 text-right bg-white border border-indigo-300 rounded text-[11px]"
                                />
                                <span>GB</span>
                              </label>
                              <label className="inline-flex items-center gap-0.5 text-blue-700">
                                <input
                                  type="number"
                                  min={0}
                                  value={editDraft.bus_29}
                                  onChange={(e) => {
                                    const bus_29 = Math.max(0, Number(e.target.value) || 0);
                                    setEditDraft({
                                      ...editDraft,
                                      bus_29,
                                      lignesRequises: editDraft.bus_50 + bus_29 + editDraft.minibus_15 + editDraft.van_8,
                                    });
                                  }}
                                  className="w-11 px-1 py-0.5 text-right bg-white border border-blue-300 rounded text-[11px]"
                                />
                                <span>B</span>
                              </label>
                              <label className="inline-flex items-center gap-0.5 text-emerald-700">
                                <input
                                  type="number"
                                  min={0}
                                  value={editDraft.minibus_15}
                                  onChange={(e) => {
                                    const minibus_15 = Math.max(0, Number(e.target.value) || 0);
                                    setEditDraft({
                                      ...editDraft,
                                      minibus_15,
                                      lignesRequises: editDraft.bus_50 + editDraft.bus_29 + minibus_15 + editDraft.van_8,
                                    });
                                  }}
                                  className="w-11 px-1 py-0.5 text-right bg-white border border-emerald-300 rounded text-[11px]"
                                />
                                <span>M</span>
                              </label>
                              <label className="inline-flex items-center gap-0.5 text-rose-700">
                                <input
                                  type="number"
                                  min={0}
                                  value={editDraft.van_8}
                                  onChange={(e) => {
                                    const van_8 = Math.max(0, Number(e.target.value) || 0);
                                    setEditDraft({
                                      ...editDraft,
                                      van_8,
                                      lignesRequises: editDraft.bus_50 + editDraft.bus_29 + editDraft.minibus_15 + van_8,
                                    });
                                  }}
                                  className="w-11 px-1 py-0.5 text-right bg-white border border-rose-300 rounded text-[11px]"
                                />
                                <span>V</span>
                              </label>
                            </div>
                          ) : (
                            <>
                              <span className="text-indigo-700">{jour.flotteParType.bus_50 || 0}GB</span> ·{' '}
                              <span className="text-blue-700">{jour.flotteParType.bus_29}B</span> ·{' '}
                              <span className="text-emerald-700">{jour.flotteParType.minibus_15}M</span> ·{' '}
                              <span className="text-rose-700">{jour.flotteParType.van_8}V</span>
                            </>
                          )}
                        </td>
                        <td className="p-3 text-right text-slate-800">
                          {isEditing ? (
                            <input
                              type="number"
                              min={0}
                              step="0.1"
                              value={editDraft.kmTotal}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  kmTotal: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              aria-label={tr('Kilométrage jour', 'Daily mileage')}
                              className="w-20 px-1.5 py-1 text-right bg-white border border-blue-300 rounded text-xs font-mono"
                            />
                          ) : (
                            jour.kmTotal
                          )}
                        </td>
                        <td className="p-3 text-right text-slate-900 font-bold">
                          {isEditing ? (
                            <input
                              type="number"
                              min={0}
                              step="100"
                              value={editDraft.coutJourDzd}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  coutJourDzd: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              aria-label={tr('Coût jour DZD', 'Daily cost DZD')}
                              className="w-24 px-1.5 py-1 text-right bg-white border border-blue-300 rounded text-xs font-mono"
                            />
                          ) : (
                            jour.coutJourDzd.toLocaleString()
                          )}
                        </td>
                        <td className="p-3 text-center">
                          {jour.utiliseCache ? (
                            <span className="px-1.5 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-800 rounded font-sans">
                              Cache Hit
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 text-[10px] font-bold bg-blue-100 text-blue-800 rounded font-sans">
                              {tr('Calculé', 'Computed')}
                            </span>
                          )}
                        </td>
                        {role !== 'lecteur' && (
                          <td className="p-3 text-center font-sans whitespace-nowrap">
                            {isEditing ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleSaveDayAdjustment(jour.date)}
                                  disabled={isSaving}
                                  title={tr('Enregistrer dans Supabase', 'Save to Supabase')}
                                  className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                                >
                                  {isSaving ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Save className="w-3 h-3" />
                                  )}
                                  <span>{tr('Enregistrer', 'Save')}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={handleCancelEditDay}
                                  disabled={isSaving}
                                  title={tr('Annuler', 'Cancel')}
                                  className="p-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-600 disabled:opacity-50 cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleStartEditDay(jour)}
                                disabled={isSaving}
                                title={tr('Ajuster cette journée', 'Adjust this day')}
                                className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>{tr('Ajuster', 'Adjust')}</span>
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
