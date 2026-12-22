import React, { useState, useEffect, useCallback } from 'react';
import {
  Bot,
  Play,
  RefreshCw,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Database,
  Repeat,
  Save,
  Copy,
  Check,
  ChevronDown,
  ChevronUp,
  Activity,
} from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { buildApiUrl, getApiAuthToken } from '../lib/api';

export type SyncBotTrigger = 'auto_48h' | 'manual' | 'startup_catchup' | 'initial_boot';

export interface SyncBotRunRecord {
  id: string;
  trigger: SyncBotTrigger;
  actor: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  status: 'success' | 'partial' | 'error';
  forceEvenIfIdentical: boolean;
  employesRead: number;
  employesSynced: number;
  employesUnchangedForced: number;
  pointsRead: number;
  pointsSynced: number;
  pointsUnchangedForced: number;
  utilisateursRead: number;
  lignesRead: number;
  message: string;
  error?: string;
}

export interface SyncBotStatus {
  botName: string;
  enabled: boolean;
  intervalHours: number;
  forceEvenIfIdentical: boolean;
  isRunning: boolean;
  daemonActive: boolean;
  startedDaemonAt: string;
  lastHeartbeatAt: string;
  lastRunAt: string | null;
  nextRunAt: string;
  nextRunInMs: number;
  totalRuns: number;
  consecutiveErrors: number;
  supabaseHost: string;
  lastSummary: SyncBotRunRecord | null;
  history: SyncBotRunRecord[];
}

interface AutonomousSyncBotPanelProps {
  currentUserEmail?: string;
  onLogAudit: (action: string, objet: string, details: string) => void;
  onBotSyncCompleted?: () => Promise<void> | void;
}

const PG_CRON_REDUNDANCY_SQL = `-- Optionnel : redondance PostgreSQL directe dans Supabase SQL Editor (tous les 2 jours à 02h00 UTC)
-- Prérequis : activer l'extension pg_cron dans Database > Extensions
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Fonction de réécriture forcée non destructive (synchronise même si les données sont identiques)
CREATE OR REPLACE FUNCTION public.force_sync_collected_data_48h()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE public.employes
     SET statut = COALESCE(statut, 'Actif'),
         adresse = COALESCE(adresse, 'Oran');

  UPDATE public.points_ramassage
     SET nom = nom,
         latitude = latitude,
         longitude = longitude;
END;
$$;

-- Planification autonome sans arrêt tous les 2 jours (à 02:00)
SELECT cron.schedule(
  'transportoptim-force-sync-48h',
  '0 2 */2 * *',
  $$SELECT public.force_sync_collected_data_48h();$$
);`;

function formatCountdown(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '00h 00m 00s';
  const totalSec = Math.floor(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
}

function formatDateTime(iso: string | null, lang: 'fr' | 'en'): string {
  if (!iso) return lang === 'fr' ? 'En attente du premier cycle' : 'Waiting for first cycle';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export const AutonomousSyncBotPanel: React.FC<AutonomousSyncBotPanelProps> = ({
  currentUserEmail,
  onLogAudit,
  onBotSyncCompleted,
}) => {
  const { tr, appLang } = useI18n();
  const [status, setStatus] = useState<SyncBotStatus | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Editable config draft
  const [draftEnabled, setDraftEnabled] = useState<boolean>(false);
  const [draftForceIdentical, setDraftForceIdentical] = useState<boolean>(true);
  const [draftIntervalHours, setDraftIntervalHours] = useState<number>(48);
  const [configDirty, setConfigDirty] = useState<boolean>(false);

  // Action states
  const [isTriggering, setIsTriggering] = useState<boolean>(false);
  const [isSavingConfig, setIsSavingConfig] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [countdownMs, setCountdownMs] = useState<number>(0);
  const [showPgCronSql, setShowPgCronSql] = useState<boolean>(false);
  const [copiedPgCron, setCopiedPgCron] = useState<boolean>(false);

  const fetchStatus = useCallback(async (syncDraft = false) => {
    try {
      const res = await fetch(buildApiUrl('/sync-bot/status'), { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      if (data?.ok && data.status) {
        const nextStatus = data.status as SyncBotStatus;
        setStatus(nextStatus);
        setLoadError(null);
        const targetMs = Date.parse(nextStatus.nextRunAt);
        setCountdownMs(Number.isNaN(targetMs) ? 0 : Math.max(0, targetMs - Date.now()));
        if (syncDraft) {
          setDraftEnabled(nextStatus.enabled);
          setDraftForceIdentical(nextStatus.forceEvenIfIdentical);
          setDraftIntervalHours(nextStatus.intervalHours);
          setConfigDirty(false);
        }
      }
    } catch {
      setLoadError(
        tr(
          'Service du bot autonome momentanément inaccessible. Vérifiez que le serveur applicatif est actif.',
          'Autonomous bot service is temporarily unreachable. Please ensure the app server is running.'
        )
      );
    } finally {
      setLoading(false);
    }
  }, [tr]);

  useEffect(() => {
    void fetchStatus(true);
  }, [fetchStatus]);

  // Poll status periodically (faster while a sync cycle is running)
  useEffect(() => {
    const pollMs = status?.isRunning || isTriggering ? 2500 : 15000;
    const timer = window.setInterval(() => {
      void fetchStatus(false);
    }, pollMs);
    return () => window.clearInterval(timer);
  }, [fetchStatus, status?.isRunning, isTriggering]);

  // Live 1-second countdown ticker
  useEffect(() => {
    if (!status?.nextRunAt || !status.enabled) return;
    const ticker = window.setInterval(() => {
      const targetMs = Date.parse(status.nextRunAt);
      setCountdownMs(Number.isNaN(targetMs) ? 0 : Math.max(0, targetMs - Date.now()));
    }, 1000);
    return () => window.clearInterval(ticker);
  }, [status?.nextRunAt, status?.enabled]);

  const handleTriggerManualSync = async () => {
    if (!currentUserEmail) {
      setFeedback({
        type: 'error',
        text: tr(
          'Session administrateur requise pour déclencher une synchronisation forcée.',
          'Administrator session required to trigger a forced sync.'
        ),
      });
      return;
    }

    setIsTriggering(true);
    setFeedback({
      type: 'info',
      text: tr(
        'Échange en cours avec MySQL Plesk et réécriture forcée de toutes les données collectées...',
        'Exchanging with Plesk MySQL and force-synchronizing all collected records...'
      ),
    });

    try {
      const token = getApiAuthToken();
      const res = await fetch(buildApiUrl('/sync-bot/run'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-email': currentUserEmail,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ actorEmail: currentUserEmail }),
      });

      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setFeedback({
          type: 'error',
          text:
            data?.error ||
            tr(
              'Échec de la synchronisation forcée avec la base MySQL Plesk.',
              'Forced synchronization with Plesk MySQL failed.'
            ),
        });
        if (data?.status) setStatus(data.status as SyncBotStatus);
        return;
      }

      const run = data.run as SyncBotRunRecord;
      if (data.status) {
        setStatus(data.status as SyncBotStatus);
      }

      onLogAudit(
        'BOT_SYNCHRO_FORCEE_MANUELLE',
        'Base MySQL Plesk',
        `Synchronisation forcée terminée en ${formatDuration(run.durationMs)} : ${run.employesSynced}/${run.employesRead} employés (${run.employesUnchangedForced} identiques réécrits), ${run.pointsSynced}/${run.pointsRead} points de ramassage.`
      );

      if (onBotSyncCompleted) {
        await onBotSyncCompleted();
      }

      setFeedback({
        type: 'success',
        text: tr(
          `Synchronisation forcée réussie en ${formatDuration(run.durationMs)} : ${run.employesSynced.toLocaleString('fr-FR')} employés et ${run.pointsSynced.toLocaleString('fr-FR')} points de ramassage actualisés (y compris données identiques).`,
          `Forced synchronization completed in ${formatDuration(run.durationMs)}: ${run.employesSynced.toLocaleString('en-US')} employees and ${run.pointsSynced.toLocaleString('en-US')} pickup stops refreshed (including identical records).`
        ),
      });
    } catch {
      setFeedback({
        type: 'error',
        text: tr(
          'Impossible de joindre le service du bot autonome.',
          'Unable to reach the autonomous sync bot service.'
        ),
      });
    } finally {
      setIsTriggering(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserEmail) return;

    const clampedHours = Math.max(1, Math.min(720, Math.round(Number(draftIntervalHours) || 48)));
    setIsSavingConfig(true);
    setFeedback(null);

    try {
      const token = getApiAuthToken();
      const res = await fetch(buildApiUrl('/sync-bot/config'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-email': currentUserEmail,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          actorEmail: currentUserEmail,
          enabled: draftEnabled,
          intervalHours: clampedHours,
          forceEvenIfIdentical: draftForceIdentical,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setFeedback({
          type: 'error',
          text: data?.error || tr('Échec de la mise à jour de la configuration du bot.', 'Failed to update bot configuration.'),
        });
        return;
      }

      const nextStatus = data.status as SyncBotStatus;
      setStatus(nextStatus);
      setDraftEnabled(nextStatus.enabled);
      setDraftIntervalHours(nextStatus.intervalHours);
      setDraftForceIdentical(nextStatus.forceEvenIfIdentical);
      setConfigDirty(false);

      onLogAudit(
        'CONFIG_BOT_SYNCHRO_AUTONOME',
        'Bot Auto 48h',
        `Configuration mise à jour : actif=${nextStatus.enabled ? 'oui' : 'non'}, cadence=${nextStatus.intervalHours}h, synchro forcée si identique=${nextStatus.forceEvenIfIdentical ? 'oui' : 'non'}.`
      );

      setFeedback({
        type: 'success',
        text: tr(
          `Configuration du bot enregistrée (cadence : toutes les ${nextStatus.intervalHours}h · synchro même si identique : ${nextStatus.forceEvenIfIdentical ? 'Activée' : 'Désactivée'}).`,
          `Bot configuration saved (interval: every ${nextStatus.intervalHours}h · sync even if identical: ${nextStatus.forceEvenIfIdentical ? 'Enabled' : 'Disabled'}).`
        ),
      });
    } catch {
      setFeedback({
        type: 'error',
        text: tr('Erreur réseau lors de la sauvegarde de la configuration.', 'Network error while saving configuration.'),
      });
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleCopyPgCron = () => {
    navigator.clipboard.writeText(PG_CRON_REDUNDANCY_SQL);
    setCopiedPgCron(true);
    setTimeout(() => setCopiedPgCron(false), 2500);
  };

  const triggerLabel = (trigger: SyncBotTrigger): string => {
    switch (trigger) {
      case 'auto_48h':
        return tr('Cycle Auto 48h', 'Auto 48h Cycle');
      case 'manual':
        return tr('Déclenchement Manuel', 'Manual Run');
      case 'startup_catchup':
        return tr('Rattrapage Démarrage', 'Startup Catch-up');
      case 'initial_boot':
        return tr('Initialisation Auto', 'Initial Boot Sync');
      default:
        return trigger;
    }
  };

  return (
    <div className="space-y-5">
      {/* Main Header Card */}
      <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-slate-900 text-white shrink-0">
              <Bot className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h3 className="text-base font-bold text-slate-900 tracking-tight">
                  {tr(
                    'Bot de Synchronisation Autonome · Base MySQL Plesk (48h)',
                    'Autonomous Database Sync Bot · Plesk MySQL (48h)'
                  )}
                </h3>
                {status && (
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                      status.isRunning
                        ? 'text-blue-700'
                        : status.enabled && status.daemonActive
                        ? 'text-emerald-700'
                        : 'text-amber-700'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        status.isRunning
                          ? 'bg-blue-600 animate-pulse'
                          : status.enabled && status.daemonActive
                          ? 'bg-emerald-500'
                          : 'bg-amber-500'
                      }`}
                    />
                    {status.isRunning
                      ? tr('Synchronisation en cours...', 'Syncing in progress...')
                      : status.enabled && status.daemonActive
                      ? tr('Actif en continu 24/7', 'Running continuously 24/7')
                      : tr('En pause', 'Paused')}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 mt-1 max-w-2xl leading-relaxed">
                {tr(
                  'Échange automatiquement avec la base MySQL Plesk tous les 2 jours (48 heures) sans arrêt et actualise l’intégralité des données collectées (employés & points de ramassage) même lorsque les valeurs sont identiques, sans jamais supprimer les arrêts figés.',
                  'Automatically exchanges with the Plesk MySQL database every 2 days (48 hours) non-stop and refreshes all collected records (employees & pickup stops) even when values are identical, without ever deleting frozen stops.'
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void fetchStatus(false)}
              disabled={loading}
              className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg border border-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{tr('Actualiser', 'Refresh')}</span>
            </button>
            <button
              type="button"
              onClick={handleTriggerManualSync}
              disabled={isTriggering || Boolean(status?.isRunning)}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {isTriggering || status?.isRunning ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span>
                {isTriggering || status?.isRunning
                  ? tr('Synchronisation forcée...', 'Force syncing...')
                  : tr('Forcer une synchronisation maintenant', 'Force Sync Now')}
              </span>
            </button>
          </div>
        </div>

        {/* Error / Feedback Banner */}
        {loadError && (
          <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{loadError}</span>
          </div>
        )}

        {feedback && (
          <div
            className={`p-3.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : feedback.type === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-900'
                : 'bg-blue-50 border-blue-200 text-blue-900'
            }`}
          >
            <div className="flex items-center gap-2">
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : feedback.type === 'error' ? (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              ) : (
                <RefreshCw className="w-4 h-4 text-blue-600 animate-spin shrink-0" />
              )}
              <span className="font-medium">{feedback.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="font-bold opacity-60 hover:opacity-100 cursor-pointer"
            >
              ×
            </button>
          </div>
        )}

        {/* 4 Key Operational KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
              <Repeat className="w-3.5 h-3.5 text-slate-500" />
              <span>{tr('Cadence autonome', 'Autonomous Interval')}</span>
            </div>
            <div className="text-xl font-bold text-slate-900 tabular-nums">
              {status ? `${status.intervalHours} h` : '48 h'}
              <span className="text-xs font-medium text-slate-500 ml-1.5">
                ({status ? (status.intervalHours / 24).toFixed(status.intervalHours % 24 === 0 ? 0 : 1) : '2'}{' '}
                {tr('jours', 'days')})
              </span>
            </div>
            <div className="text-[11px] text-slate-600">
              {status?.enabled
                ? tr('Exécution continue sans arrêt', 'Non-stop continuous loop')
                : tr('Planificateur en pause', 'Scheduler paused')}
            </div>
          </div>

          <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
              <Database className="w-3.5 h-3.5 text-slate-500" />
              <span>{tr('Politique de synchro', 'Sync Policy')}</span>
            </div>
            <div className="text-sm font-bold text-slate-900 pt-1">
              {status?.forceEvenIfIdentical !== false
                ? tr('Forcée même si identique', 'Forced Even If Identical')
                : tr('Différentielle uniquement', 'Changes Only')}
            </div>
            <div className="text-[11px] text-slate-600">
              {tr(
                'Réécriture non destructive · Arrêts figés préservés',
                'Non-destructive upsert · Frozen stops preserved'
              )}
            </div>
          </div>

          <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
              <Activity className="w-3.5 h-3.5 text-slate-500" />
              <span>{tr('Dernière synchronisation', 'Last Sync Run')}</span>
            </div>
            <div className="text-sm font-bold text-slate-900 tabular-nums pt-0.5">
              {status?.lastSummary
                ? `${status.lastSummary.employesSynced.toLocaleString('fr-FR')} emp. · ${status.lastSummary.pointsSynced.toLocaleString('fr-FR')} arrêts`
                : '—'}
            </div>
            <div className="text-[11px] text-slate-600 tabular-nums">
              {formatDateTime(status?.lastRunAt ?? null, appLang)}
            </div>
          </div>

          <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
              <Clock className="w-3.5 h-3.5 text-slate-500" />
              <span>{tr('Prochain cycle auto', 'Next Auto Cycle')}</span>
            </div>
            <div className="text-xl font-bold text-slate-900 font-mono tabular-nums">
              {status?.enabled ? formatCountdown(countdownMs) : '—'}
            </div>
            <div className="text-[11px] text-slate-600 tabular-nums">
              {status?.enabled
                ? formatDateTime(status.nextRunAt, appLang)
                : tr('Réactivez le bot pour planifier', 'Re-enable bot to schedule')}
            </div>
          </div>
        </div>
      </div>

      {/* Configuration Form */}
      <form
        onSubmit={handleSaveConfig}
        className="bg-white rounded-xl border border-slate-200 p-6 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              {tr('Paramètres du Bot Autonome', 'Autonomous Bot Configuration')}
            </h4>
            <p className="text-xs text-slate-500">
              {tr(
                'Ces réglages sont persistés côté serveur et survivent aux redémarrages.',
                'These settings are persisted server-side and survive restarts.'
              )}
            </p>
          </div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
            {tr('Cycles exécutés :', 'Completed cycles:')} <strong className="text-slate-800">{status?.totalRuns ?? 0}</strong>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          {/* Enable toggle */}
          <label className="flex items-start gap-3 p-3.5 rounded-lg border border-slate-200 bg-slate-50/40 cursor-pointer">
            <input
              type="checkbox"
              checked={draftEnabled}
              onChange={(e) => {
                setDraftEnabled(e.target.checked);
                setConfigDirty(true);
              }}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
            />
            <div>
              <div className="font-semibold text-slate-900">
                {tr('Exécution autonome sans arrêt', 'Non-stop Autonomous Execution')}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {tr(
                  'Maintient le bot actif en permanence avec rattrapage automatique.',
                  'Keeps the bot running continuously with automatic catch-up.'
                )}
              </div>
            </div>
          </label>

          {/* Force even if identical toggle */}
          <label className="flex items-start gap-3 p-3.5 rounded-lg border border-slate-200 bg-slate-50/40 cursor-pointer">
            <input
              type="checkbox"
              checked={draftForceIdentical}
              onChange={(e) => {
                setDraftForceIdentical(e.target.checked);
                setConfigDirty(true);
              }}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
            />
            <div>
              <div className="font-semibold text-slate-900">
                {tr('Synchroniser même si identiques', 'Sync Even If Identical')}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {tr(
                  'Force la réécriture complète des tables collectées même sans changement.',
                  'Forces full write-back of collected tables even when unchanged.'
                )}
              </div>
            </div>
          </label>

          {/* Interval hours */}
          <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/40 space-y-2">
            <label className="block font-semibold text-slate-900">
              {tr('Fréquence de synchronisation (heures)', 'Sync Frequency (hours)')}
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={720}
                value={draftIntervalHours}
                onChange={(e) => {
                  setDraftIntervalHours(Number(e.target.value));
                  setConfigDirty(true);
                }}
                className="w-24 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:border-slate-900"
              />
              <div className="flex items-center gap-1">
                {[24, 48, 72].map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => {
                      setDraftIntervalHours(h);
                      setConfigDirty(true);
                    }}
                    className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer border ${
                      draftIntervalHours === h
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {h === 48 ? '48h (2j)' : `${h}h`}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between pt-2">
          <span className="text-[11px] text-slate-500">
            {tr('Base cible :', 'Target DB:')}{' '}
            <code className="font-mono text-slate-700">{status?.supabaseHost || 'MySQL Plesk'}</code>
          </span>
          <button
            type="submit"
            disabled={isSavingConfig || !configDirty}
            className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>
              {isSavingConfig
                ? tr('Enregistrement...', 'Saving...')
                : tr('Enregistrer la configuration', 'Save Configuration')}
            </span>
          </button>
        </div>
      </form>

      {/* Run History Table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h4 className="text-sm font-bold text-slate-900">
              {tr('Historique des échanges & synchronisations du Bot', 'Bot Sync & Exchange History')}
            </h4>
            <p className="text-xs text-slate-500">
              {tr(
                'Journal persistant des 30 derniers cycles exécutés avec la base MySQL Plesk.',
                'Persistent log of the last 30 cycles executed with Plesk MySQL.'
              )}
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500 tabular-nums">
            {status?.history?.length ?? 0} {tr('cycle(s)', 'cycle(s)')}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th className="px-4 py-3">{tr('Date & Heure', 'Date & Time')}</th>
                <th className="px-4 py-3">{tr('Déclencheur', 'Trigger')}</th>
                <th className="px-4 py-3 text-right">{tr('Employés sync.', 'Employees Synced')}</th>
                <th className="px-4 py-3 text-right">{tr('Arrêts sync.', 'Stops Synced')}</th>
                <th className="px-4 py-3 text-right">{tr('Identiques forcés', 'Identical Forced')}</th>
                <th className="px-4 py-3 text-right">{tr('Durée', 'Duration')}</th>
                <th className="px-4 py-3">{tr('Statut', 'Status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(!status?.history || status.history.length === 0) ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    {tr(
                      'Aucun cycle enregistré pour le moment. Le premier cycle démarre automatiquement.',
                      'No cycles recorded yet. The initial cycle starts automatically.'
                    )}
                  </td>
                </tr>
              ) : (
                status.history.map((run) => (
                  <tr key={run.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-700 tabular-nums whitespace-nowrap">
                      {formatDateTime(run.finishedAt, appLang)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{triggerLabel(run.trigger)}</div>
                      <div className="text-[11px] text-slate-500">{run.actor}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900 font-semibold">
                      {run.employesSynced.toLocaleString('fr-FR')} / {run.employesRead.toLocaleString('fr-FR')}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900 font-semibold">
                      {run.pointsSynced.toLocaleString('fr-FR')} / {run.pointsRead.toLocaleString('fr-FR')}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                      {(run.employesUnchangedForced + run.pointsUnchangedForced).toLocaleString('fr-FR')}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {formatDuration(run.durationMs)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {run.status === 'success' ? (
                        <span className="font-semibold text-emerald-700">
                          {tr('Synchronisé', 'Synced')}
                        </span>
                      ) : run.status === 'partial' ? (
                        <span className="font-semibold text-amber-700">
                          {tr('Partiel', 'Partial')}
                        </span>
                      ) : (
                        <span className="font-semibold text-rose-700" title={run.error}>
                          {tr('Erreur (réessai 15m)', 'Error (retry 15m)')}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Optional PostgreSQL pg_cron Redundancy Block */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <button
          type="button"
          onClick={() => setShowPgCronSql((prev) => !prev)}
          className="w-full px-6 py-3.5 flex items-center justify-between text-left hover:bg-slate-50 cursor-pointer"
        >
          <div>
            <div className="text-xs font-bold text-slate-900">
              {tr(
                'Optionnel : Tâche planifiée Plesk (cron) pour doubler le bot serveur.',
                'Optional: Plesk scheduled task (cron) to mirror the server bot.'
              )}
            </div>
            <div className="text-[11px] text-slate-500">
              {tr(
                'Permet de doubler le bot serveur par une tâche planifiée native dans Plesk.',
                'Mirrors the autonomous server bot with a native scheduled job inside Plesk.'
              )}
            </div>
          </div>
          {showPgCronSql ? (
            <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
          )}
        </button>

        {showPgCronSql && (
          <div className="px-6 pb-5 pt-2 border-t border-slate-100 space-y-3">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleCopyPgCron}
                className="px-3 py-1.5 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                {copiedPgCron ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="text-emerald-700">{tr('Script copié', 'Copied')}</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>{tr('Copier le script pg_cron', 'Copy pg_cron script')}</span>
                  </>
                )}
              </button>
            </div>
            <pre className="p-4 bg-slate-900 text-slate-200 rounded-lg font-mono text-[11px] leading-relaxed overflow-x-auto">
              {PG_CRON_REDUNDANCY_SQL}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
};
