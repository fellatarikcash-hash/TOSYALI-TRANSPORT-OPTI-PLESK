import React, { useMemo, useState } from 'react';
import { EmployeeFieldConflict } from '../lib/importParser';
import {
  AlertTriangle,
  Check,
  X,
  RotateCw,
  Search,
  CheckSquare,
  Square,
  ArrowRight,
} from 'lucide-react';

interface ImportConflictModalProps {
  isOpen: boolean;
  conflicts: EmployeeFieldConflict[];
  createdCount: number;
  unchangedCount: number;
  invalidCount: number;
  acceptedConflictIds: Set<string>;
  isSubmitting: boolean;
  onToggleConflict: (conflictId: string) => void;
  onAcceptAll: () => void;
  onIgnoreAll: () => void;
  onConfirmSelection: () => void;
  onAcceptAllAndConfirm: () => void;
  onCancel: () => void;
}

export const ImportConflictModal: React.FC<ImportConflictModalProps> = ({
  isOpen,
  conflicts,
  createdCount,
  unchangedCount,
  invalidCount,
  acceptedConflictIds,
  isSubmitting,
  onToggleConflict,
  onAcceptAll,
  onIgnoreAll,
  onConfirmSelection,
  onAcceptAllAndConfirm,
  onCancel,
}) => {
  const [searchQuery, setSearchQuery] = useState('');

  const distinctConflictingEmployees = useMemo(
    () => new Set(conflicts.map((c) => c.badge)).size,
    [conflicts]
  );

  const filteredConflicts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conflicts;
    return conflicts.filter(
      (c) =>
        c.badge.toLowerCase().includes(q) ||
        c.employeeName.toLowerCase().includes(q) ||
        c.fieldLabel.toLowerCase().includes(q) ||
        c.oldValueDisplay.toLowerCase().includes(q) ||
        c.newValueDisplay.toLowerCase().includes(q)
    );
  }, [conflicts, searchQuery]);

  const acceptedCount = useMemo(
    () => conflicts.filter((c) => acceptedConflictIds.has(c.id)).length,
    [conflicts, acceptedConflictIds]
  );
  const ignoredCount = conflicts.length - acceptedCount;
  const allSelected = conflicts.length > 0 && acceptedCount === conflicts.length;

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div className="bg-white rounded-2xl max-w-5xl w-full p-6 space-y-4 shadow-2xl border border-amber-300 max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Validation des conflits avant mise à jour
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Seuls les employés existants ayant des champs modifiés apparaissent ci-dessous. Les{' '}
                <strong>{createdCount} nouveau(x) matricule(s)</strong> et les champs vides (conservés intacts) sont traités automatiquement.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={isSubmitting}
            className="text-slate-400 hover:text-slate-700 cursor-pointer disabled:opacity-50"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200">
            <span className="text-emerald-700 block text-[11px]">Nouveaux (auto)</span>
            <strong className="text-base font-bold font-mono text-emerald-900">{createdCount}</strong>
          </div>
          <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200">
            <span className="text-amber-700 block text-[11px]">Employés en conflit</span>
            <strong className="text-base font-bold font-mono text-amber-900">
              {distinctConflictingEmployees}
              <span className="text-[11px] font-normal text-amber-700 ml-1">
                ({conflicts.length} champ(s))
              </span>
            </strong>
          </div>
          <div className="p-2.5 rounded-lg bg-blue-50 border border-blue-200">
            <span className="text-blue-700 block text-[11px]">Modifications acceptées</span>
            <strong className="text-base font-bold font-mono text-blue-900">
              {acceptedCount} / {conflicts.length}
            </strong>
          </div>
          <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
            <span className="text-slate-600 block text-[11px]">Modifications ignorées</span>
            <strong className="text-base font-bold font-mono text-slate-800">{ignoredCount}</strong>
            {(unchangedCount > 0 || invalidCount > 0) && (
              <span className="block text-[10px] text-slate-500 mt-0.5">
                {unchangedCount > 0 ? `${unchangedCount} inchangé(s)` : ''}
                {unchangedCount > 0 && invalidCount > 0 ? ' · ' : ''}
                {invalidCount > 0 ? `${invalidCount} sans matricule` : ''}
              </span>
            )}
          </div>
        </div>

        {/* Search & Bulk Selection Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtrer par matricule, nom ou champ..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={onAcceptAll}
              disabled={isSubmitting}
              className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <CheckSquare className="w-3.5 h-3.5" />
              <span>Tout accepter ({conflicts.length})</span>
            </button>
            <button
              type="button"
              onClick={onIgnoreAll}
              disabled={isSubmitting}
              className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Tout ignorer</span>
            </button>
          </div>
        </div>

        {/* Granular Field-by-Field Conflict Table */}
        <div className="flex-1 overflow-y-auto border border-slate-200 rounded-xl max-h-[44vh]">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900 text-white sticky top-0 z-10 text-[11px]">
              <tr>
                <th className="p-2.5 w-10 text-center">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={() => (allSelected ? onIgnoreAll() : onAcceptAll())}
                    aria-label="Tout sélectionner ou désélectionner"
                    className="rounded border-slate-400 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                  />
                </th>
                <th className="p-2.5">Matricule</th>
                <th className="p-2.5">Nom du champ</th>
                <th className="p-2.5">Ancienne valeur (Actuelle)</th>
                <th className="p-2.5">Nouvelle valeur (Fichier)</th>
                <th className="p-2.5 text-right">Décision</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredConflicts.map((conflict) => {
                const isAccepted = acceptedConflictIds.has(conflict.id);
                return (
                  <tr
                    key={conflict.id}
                    className={`transition-colors ${
                      isAccepted ? 'bg-emerald-50/45 hover:bg-emerald-50/70' : 'bg-white hover:bg-slate-50'
                    }`}
                  >
                    <td className="p-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={isAccepted}
                        onChange={() => onToggleConflict(conflict.id)}
                        disabled={isSubmitting}
                        aria-label={`Accepter la modification ${conflict.fieldLabel} pour ${conflict.badge}`}
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                      />
                    </td>
                    <td className="p-2.5 whitespace-nowrap">
                      <div className="font-mono font-bold text-slate-900">{conflict.badge}</div>
                      <div className="text-[10px] text-slate-500 truncate max-w-[150px]" title={conflict.employeeName}>
                        {conflict.employeeName}
                      </div>
                    </td>
                    <td className="p-2.5 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200 font-semibold text-[11px]">
                        {conflict.fieldLabel}
                      </span>
                    </td>
                    <td className="p-2.5 max-w-[220px]">
                      <span
                        className={`block truncate text-[11px] ${
                          isAccepted ? 'text-slate-400 line-through' : 'text-slate-800 font-medium'
                        } ${conflict.field === 'gps' ? 'font-mono' : ''}`}
                        title={conflict.oldValueDisplay}
                      >
                        {conflict.oldValueDisplay}
                      </span>
                    </td>
                    <td className="p-2.5 max-w-[240px]">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <ArrowRight
                          className={`w-3 h-3 shrink-0 ${isAccepted ? 'text-emerald-600' : 'text-slate-300'}`}
                        />
                        <span
                          className={`truncate text-[11px] ${
                            isAccepted ? 'text-emerald-900 font-bold' : 'text-slate-500'
                          } ${conflict.field === 'gps' ? 'font-mono' : ''}`}
                          title={conflict.newValueDisplay}
                        >
                          {conflict.newValueDisplay}
                        </span>
                        {conflict.gpsDeltaM !== undefined && (
                          <span className="px-1.5 py-0.5 rounded bg-orange-100 text-orange-900 text-[10px] font-mono font-semibold shrink-0">
                            Δ{' '}
                            {conflict.gpsDeltaM >= 1000
                              ? `${(conflict.gpsDeltaM / 1000).toFixed(2)} km`
                              : `${conflict.gpsDeltaM} m`}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden text-[11px] font-semibold">
                        <button
                          type="button"
                          onClick={() => {
                            if (!isAccepted) onToggleConflict(conflict.id);
                          }}
                          disabled={isSubmitting}
                          className={`px-2 py-1 transition-colors cursor-pointer ${
                            isAccepted
                              ? 'bg-emerald-600 text-white'
                              : 'bg-white text-slate-600 hover:bg-emerald-50 hover:text-emerald-700'
                          }`}
                        >
                          Accepter
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (isAccepted) onToggleConflict(conflict.id);
                          }}
                          disabled={isSubmitting}
                          className={`px-2 py-1 border-l border-slate-200 transition-colors cursor-pointer ${
                            !isAccepted
                              ? 'bg-slate-700 text-white'
                              : 'bg-white text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          Ignorer
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredConflicts.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-500 text-xs">
                    Aucun conflit ne correspond à votre filtre.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSubmitting}
            className="px-3.5 py-2 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-50"
          >
            Tout annuler
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onConfirmSelection}
              disabled={isSubmitting}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-lg shadow-sm flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? (
                <>
                  <RotateCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Enregistrement...</span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>
                    Valider la sélection ({acceptedCount} modif.{createdCount > 0 ? ` + ${createdCount} nouv.` : ''})
                  </span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onAcceptAllAndConfirm}
              disabled={isSubmitting}
              className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg shadow-sm flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? (
                <>
                  <RotateCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Mise à jour en cours...</span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>Tout écraser et mettre à jour</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
