import React from 'react';
import { AlertTriangle, Check, Server, Laptop, X } from 'lucide-react';
import { OfflineAction } from '../types';
import { useI18n } from '../lib/i18n';

interface OfflineConflictModalProps {
  conflicts: OfflineAction[];
  isResolving: boolean;
  error: string | null;
  onResolve: (actionId: string, choice: 'keep_local' | 'keep_server') => void;
  onClose: () => void;
}

export const OfflineConflictModal: React.FC<OfflineConflictModalProps> = ({
  conflicts,
  isResolving,
  error,
  onResolve,
  onClose,
}) => {
  const { tr } = useI18n();

  if (conflicts.length === 0) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={tr('Résolution des conflits de synchronisation', 'Sync Conflict Resolution')}
    >
      <div className="bg-white rounded-xl border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-rose-50 border-b border-rose-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-rose-600 text-white flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-rose-950">
                {tr(
                  `Conflit de synchronisation détecté (${conflicts.length})`,
                  `Synchronization Conflict Detected (${conflicts.length})`
                )}
              </h2>
              <p className="text-xs text-rose-800">
                {tr(
                  'Des données modifiées hors ligne ont changé sur le serveur. Aucune donnée n’a été écrasée silencieusement.',
                  'Data edited offline has changed on the server. No data was overwritten silently.'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-rose-700 hover:bg-rose-100 cursor-pointer"
            aria-label={tr('Fermer', 'Close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Inline Error */}
        {error && (
          <div className="mx-5 mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
            {error}
          </div>
        )}

        {/* Conflict Items */}
        <div className="p-5 overflow-y-auto space-y-4">
          {conflicts.map((action) => {
            const c = action.conflict;
            if (!c) return null;
            return (
              <div
                key={action.id}
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-slate-900">{c.entityLabel}</span>
                    <span className="ml-2 text-[11px] font-mono text-slate-500">
                      op v{action.version} · {new Date(action.timestamp).toLocaleString('fr-FR')}
                    </span>
                  </div>
                  <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-rose-100 text-rose-800">
                    {tr('Conflit', 'Conflict')}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {/* Local version */}
                  <div className="bg-white rounded-lg border border-amber-200 p-3 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-amber-800 font-bold text-[11px] uppercase">
                      <Laptop className="w-3.5 h-3.5" />
                      <span>{tr('Votre version locale', 'Your Local Version')}</span>
                    </div>
                    <p className="text-slate-800 leading-relaxed break-words">{c.summaryLocal}</p>
                    <p className="text-[10px] font-mono text-slate-400">
                      ID: {action.idempotencyKey.slice(0, 14)}…
                    </p>
                  </div>

                  {/* Server version */}
                  <div className="bg-white rounded-lg border border-blue-200 p-3 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-blue-800 font-bold text-[11px] uppercase">
                      <Server className="w-3.5 h-3.5" />
                      <span>{tr('Version serveur (MySQL Plesk)', 'Server Version (Plesk MySQL)')}</span>
                    </div>
                    <p className="text-slate-800 leading-relaxed break-words">{c.summaryServer}</p>
                    {c.serverUpdatedAt && (
                      <p className="text-[10px] font-mono text-slate-400">
                        {tr('Serveur :', 'Server:')} {new Date(c.serverUpdatedAt).toLocaleString('fr-FR')}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    disabled={isResolving}
                    onClick={() => onResolve(action.id, 'keep_server')}
                    className="px-3.5 py-1.5 rounded-lg border border-blue-300 bg-blue-50 hover:bg-blue-100 text-blue-900 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    <Server className="w-3.5 h-3.5" />
                    <span>{tr('Garder la version serveur', 'Keep Server Version')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isResolving}
                    onClick={() => onResolve(action.id, 'keep_local')}
                    className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{tr('Garder ma version', 'Keep My Version')}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
