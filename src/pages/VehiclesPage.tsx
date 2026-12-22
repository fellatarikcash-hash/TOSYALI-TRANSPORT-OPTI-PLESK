import React, { useState } from 'react';
import { Vehicule, UserRole } from '../types';
import { Bus, Plus, Edit2, Wrench, CheckCircle, X, DollarSign, Zap, Check, Trash2 } from 'lucide-react';
import { generateFleetVehicles, FleetSizingSpec } from '../lib/storage';
import { useI18n } from '../lib/i18n';

interface VehiclesPageProps {
  vehicules: Vehicule[];
  onSaveVehicules: (vehicules: Vehicule[]) => void;
  role: UserRole;
  onLogAudit: (action: string, objet: string, details: string) => void;
}

export const VehiclesPage: React.FC<VehiclesPageProps> = ({
  vehicules,
  onSaveVehicules,
  role,
  onLogAudit,
}) => {
  const { tr } = useI18n();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);
  const [editingVehicule, setEditingVehicule] = useState<Vehicule | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const unitCount = (v: Vehicule) => Math.max(1, Number(v.nombreDisponible) || 1);

  const buildCurrentFleetSpec = (): FleetSizingSpec => {
    if (vehicules.length === 0) {
      return { bus50Count: 15, bus29Count: 15, minibus15Count: 8, van8Count: 5 };
    }
    return {
      bus50Count: vehicules
        .filter((v) => v.type === 'bus_50' || v.capacite >= 50)
        .reduce((acc, v) => acc + unitCount(v), 0),
      bus29Count: vehicules
        .filter((v) => v.type === 'bus_29' || (v.capacite >= 25 && v.capacite < 50))
        .reduce((acc, v) => acc + unitCount(v), 0),
      minibus15Count: vehicules
        .filter((v) => v.type === 'minibus_15' || (v.capacite >= 12 && v.capacite < 25))
        .reduce((acc, v) => acc + unitCount(v), 0),
      van8Count: vehicules
        .filter((v) => v.type === 'van_8' || v.capacite < 12)
        .reduce((acc, v) => acc + unitCount(v), 0),
    };
  };

  const [fleetSpec, setFleetSpec] = useState<FleetSizingSpec>(buildCurrentFleetSpec);

  const handleToggleStatus = (vehiculeId: string) => {
    const updated = vehicules.map((v) => {
      if (v.id === vehiculeId) {
        const nextStatus = v.statut === 'disponible' ? 'maintenance' : 'disponible';
        return { ...v, statut: nextStatus as any };
      }
      return v;
    });
    onSaveVehicules(updated);
    onLogAudit('STATUT_VEHICULE', vehiculeId, 'Changement statut disponibilité/maintenance.');
  };

  const handleDeleteVehicule = (vehiculeId: string) => {
    const target = vehicules.find((v) => v.id === vehiculeId);
    const updated = vehicules.filter((v) => v.id !== vehiculeId);
    onSaveVehicules(updated);
    setConfirmDeleteId(null);
    onLogAudit('SUPPRESSION_VEHICULE', target?.numeroBus || vehiculeId, 'Suppression véhicule du parc.');
  };

  const handleSaveVehicule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingVehicule) return;

    const sanitized: Vehicule = {
      ...editingVehicule,
      capacite: Math.max(1, Math.round(Number(editingVehicule.capacite) || 1)),
      nombreDisponible: Math.max(1, Math.round(Number(editingVehicule.nombreDisponible) || 1)),
      coutKmDzd: Math.max(0, Number(editingVehicule.coutKmDzd) || 0),
      coutFixeJourDzd: Math.max(0, Number(editingVehicule.coutFixeJourDzd) || 0),
    };

    const exists = vehicules.some((v) => v.id === sanitized.id);
    let updated: Vehicule[];
    if (exists) {
      updated = vehicules.map((v) => (v.id === sanitized.id ? sanitized : v));
      onLogAudit('MODIFICATION_VEHICULE', sanitized.numeroBus, 'Mise à jour véhicule');
    } else {
      updated = [sanitized, ...vehicules];
      onLogAudit('CREATION_VEHICULE', sanitized.numeroBus, 'Ajout d un nouveau véhicule');
    }
    onSaveVehicules(updated);
    setIsModalOpen(false);
    setEditingVehicule(null);
  };

  const handleApplyFleetSizing = (specs: FleetSizingSpec) => {
    const newFleet = generateFleetVehicles(specs);
    onSaveVehicules(newFleet);
    onLogAudit(
      'REDIMENSIONNEMENT_FLOTTE',
      `${newFleet.length} bus`,
      `Redimensionnement de la flotte: ${specs.bus50Count} grands bus 50 pl, ${specs.bus29Count} bus 29 pl, ${specs.minibus15Count} minibus 15 pl, ${specs.van8Count} vans 8 pl.`
    );
    setIsBulkModalOpen(false);
  };

  const handleQuickAddBuses = (type: 'bus_50' | 'bus_29', countToAdd: number) => {
    const existingIds = new Set(vehicules.map((v) => v.id));
    const existingNums = new Set(vehicules.map((v) => v.numeroBus));
    const isBus50 = type === 'bus_50';
    const prefixId = isBus50 ? 'GBUS' : 'BUS';
    const prefixNum = isBus50 ? 'GB' : 'B';

    const newVehicles: Vehicule[] = [];
    let seq = vehicules.filter((v) => v.type === type).length + 1;
    for (let i = 0; i < countToAdd; i++) {
      while (
        existingIds.has(`${prefixId}-${String(seq).padStart(2, '0')}`) ||
        existingNums.has(`${prefixNum}-${String(seq).padStart(2, '0')}`)
      ) {
        seq++;
      }
      const num = String(seq).padStart(2, '0');
      const id = `${prefixId}-${num}`;
      const numeroBus = `${prefixNum}-${num}`;
      existingIds.add(id);
      existingNums.add(numeroBus);
      newVehicles.push({
        id,
        nom: isBus50 ? `Grand Bus Tosyali ${num}` : `Bus Standard Tosyali ${num}`,
        numeroBus,
        type,
        capacite: isBus50 ? 50 : 29,
        nombreDisponible: 1,
        couleur: isBus50 ? '#1D4ED8' : '#2563EB',
        immatriculation: `${isBus50 ? '01' : '02'}${String(500 + seq).padStart(3, '0')}-122-31`,
        statut: 'disponible',
        prestataire: i % 2 === 0 ? 'Transport Tosyali Interne' : 'SARL Trans Express Ouest',
        coutKmDzd: isBus50 ? 110 : 85,
        coutFixeJourDzd: isBus50 ? 3000 : 2000,
      });
      seq++;
    }

    onSaveVehicules([...vehicules, ...newVehicles]);
    onLogAudit(
      'AJOUT_RAPIDE_FLOTTE',
      `+${countToAdd} ${type}`,
      `Ajout rapide de ${countToAdd} ${isBus50 ? 'grands bus 50 pl.' : 'bus standard 29 pl.'} sans altérer le parc existant.`
    );
  };

  const totalUnits = vehicules.reduce((acc, v) => acc + unitCount(v), 0);
  const activeUnits = vehicules
    .filter((v) => v.statut === 'disponible')
    .reduce((acc, v) => acc + unitCount(v), 0);
  const totalSeats = vehicules
    .filter((v) => v.statut === 'disponible')
    .reduce((acc, v) => acc + v.capacite * unitCount(v), 0);

  const bus50Count = vehicules
    .filter((v) => v.type === 'bus_50' || v.capacite >= 50)
    .reduce((acc, v) => acc + unitCount(v), 0);
  const bus29Count = vehicules
    .filter((v) => v.type === 'bus_29' || (v.capacite >= 25 && v.capacite < 50))
    .reduce((acc, v) => acc + unitCount(v), 0);
  const mini15Count = vehicules
    .filter((v) => v.type === 'minibus_15' || (v.capacite >= 12 && v.capacite < 25))
    .reduce((acc, v) => acc + unitCount(v), 0);
  const van8Count = vehicules
    .filter((v) => v.type === 'van_8' || v.capacite < 12)
    .reduce((acc, v) => acc + unitCount(v), 0);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">
            <span>{tr('Parc Roulant & Prestataires', 'Fleet & Transport Providers')}</span>
            <span aria-hidden="true">·</span>
            <span>{vehicules.length} {tr('Véhicules Enregistrés', 'Registered Vehicles')}</span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight mt-0.5">
            {tr('Gestion de la Flotte de Transport', 'Transport Fleet Management')}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {tr(
              'Dimensionnez la flotte en masse ou ajustez individuellement chaque véhicule',
              'Resize the fleet in bulk or adjust each vehicle individually'
            )}
          </p>
        </div>

        {role !== 'lecteur' && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => {
                setFleetSpec(buildCurrentFleetSpec());
                setIsBulkModalOpen(true);
              }}
              className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-sm transition-colors"
            >
              <Zap className="w-3.5 h-3.5 text-amber-300" />
              <span>{tr('Dimensionner la flotte en masse', 'Bulk Fleet Sizing')}</span>
            </button>

            <button
              onClick={() => {
                const usedNums = new Set(vehicules.map((v) => v.numeroBus.trim().toUpperCase()));
                let nextIdx = vehicules.length + 1;
                while (usedNums.has(`GB-${nextIdx}`)) {
                  nextIdx++;
                }
                setEditingVehicule({
                  id: `VEH-${Date.now()}`,
                  nom: tr('Nouveau Grand Bus 50 places', 'New 50-Seat Large Bus'),
                  numeroBus: `GB-${nextIdx}`,
                  type: 'bus_50',
                  capacite: 50,
                  nombreDisponible: 1,
                  couleur: '#1D4ED8',
                  immatriculation: `01${String(500 + nextIdx).padStart(3, '0')}-122-31`,
                  statut: 'disponible',
                  prestataire: 'Transport Tosyali Interne',
                  coutKmDzd: 110,
                  coutFixeJourDzd: 3000,
                });
                setIsModalOpen(true);
              }}
              className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{tr('Ajouter un véhicule', 'Add Vehicle')}</span>
            </button>
          </div>
        )}
      </div>

      {/* Fleet Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm">
          <span className="text-xs text-slate-500 font-semibold block">{tr('Capacité Totale', 'Total Capacity')}</span>
          <span className="text-2xl font-bold text-slate-900 font-mono mt-1 block">
            {totalSeats} {tr('places', 'seats')}
          </span>
          <span className="text-[11px] text-slate-400">
            {activeUnits} / {totalUnits} {tr('véhicules actifs', 'active vehicles')}
          </span>
        </div>

        <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm flex flex-col justify-between">
          <div>
            <span className="text-xs text-slate-500 font-semibold block">{tr('Grands Bus 50 pl.', '50-Seat Large Buses')}</span>
            <span className="text-2xl font-bold text-indigo-700 font-mono mt-1 block">
              {bus50Count} {tr('bus', 'buses')}
            </span>
            <span className="text-[11px] text-slate-400">{tr('Total :', 'Total:')} {bus50Count * 50} {tr('places', 'seats')}</span>
          </div>
          {role !== 'lecteur' && (
            <div className="mt-2 pt-2 border-t border-slate-100 flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleQuickAddBuses('bus_50', 5)}
                className="px-2 py-0.5 text-[10px] font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded border border-indigo-200"
              >
                +5 {tr('bus', 'buses')}
              </button>
              <button
                type="button"
                onClick={() => handleQuickAddBuses('bus_50', 10)}
                className="px-2 py-0.5 text-[10px] font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded border border-indigo-200"
              >
                +10 {tr('bus', 'buses')}
              </button>
            </div>
          )}
        </div>

        <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm flex flex-col justify-between">
          <div>
            <span className="text-xs text-slate-500 font-semibold block">{tr('Bus Standard 29 pl.', '29-Seat Standard Buses')}</span>
            <span className="text-2xl font-bold text-blue-700 font-mono mt-1 block">
              {bus29Count} {tr('bus', 'buses')}
            </span>
            <span className="text-[11px] text-slate-400">{tr('Total :', 'Total:')} {bus29Count * 29} {tr('places', 'seats')}</span>
          </div>
          {role !== 'lecteur' && (
            <div className="mt-2 pt-2 border-t border-slate-100 flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleQuickAddBuses('bus_29', 5)}
                className="px-2 py-0.5 text-[10px] font-bold bg-blue-50 hover:bg-blue-100 text-blue-700 rounded border border-blue-200"
              >
                +5 {tr('bus', 'buses')}
              </button>
              <button
                type="button"
                onClick={() => handleQuickAddBuses('bus_29', 10)}
                className="px-2 py-0.5 text-[10px] font-bold bg-blue-50 hover:bg-blue-100 text-blue-700 rounded border border-blue-200"
              >
                +10 {tr('bus', 'buses')}
              </button>
            </div>
          )}
        </div>

        <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm">
          <span className="text-xs text-slate-500 font-semibold block">{tr('Minibus 15 pl.', '15-Seat Minibuses')}</span>
          <span className="text-2xl font-bold text-emerald-700 font-mono mt-1 block">
            {mini15Count} {tr('minibus', 'minibuses')}
          </span>
          <span className="text-[11px] text-slate-400">{tr('Total :', 'Total:')} {mini15Count * 15} {tr('places', 'seats')}</span>
        </div>

        <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm">
          <span className="text-xs text-slate-500 font-semibold block">{tr('Vans 8 pl.', '8-Seat Vans')}</span>
          <span className="text-2xl font-bold text-rose-700 font-mono mt-1 block">
            {van8Count} vans
          </span>
          <span className="text-[11px] text-slate-400">{tr('Navettes salariés isolés', 'Shuttles for remote staff')}</span>
        </div>
      </div>

      {/* Table of Fleet */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
              <tr>
                <th className="p-3">{tr('Numéro / Désignation', 'Bus No. / Label')}</th>
                <th className="p-3">{tr('Type & Capacité', 'Type & Capacity')}</th>
                <th className="p-3">{tr('Immatriculation', 'License Plate')}</th>
                <th className="p-3">{tr('Prestataire', 'Provider')}</th>
                <th className="p-3">{tr('Coûts (DZD/km · Fixe)', 'Costs (DZD/km · Fixed)')}</th>
                <th className="p-3">{tr('Statut', 'Status')}</th>
                {role !== 'lecteur' && <th className="p-3 text-right">{tr('Actions', 'Actions')}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {vehicules.map((v) => (
                <tr key={v.id} className="hover:bg-slate-50/80 transition-colors">
                  <td className="p-3">
                    <div className="font-bold text-slate-900 flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: v.couleur }}
                      />
                      <span>{v.numeroBus}</span>
                      <span className="font-medium text-slate-600">· {v.nom}</span>
                    </div>
                  </td>
                  <td className="p-3 font-medium">
                    <span className="capitalize">{v.type.replace('_', ' ')}</span> ·{' '}
                    <strong className="text-blue-700 font-mono">{v.capacite} {tr('places', 'seats')}</strong>
                  </td>
                  <td className="p-3 font-mono text-slate-700">{v.immatriculation}</td>
                  <td className="p-3 text-slate-600 font-medium">{v.prestataire}</td>
                  <td className="p-3 font-mono text-slate-700">
                    {v.coutKmDzd || 80} DZD/km · {v.coutFixeJourDzd || 1500} {tr('DZD/j', 'DZD/d')}
                  </td>
                  <td className="p-3">
                    {v.statut === 'disponible' ? (
                      <span className="px-2 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800 rounded">
                        {tr('Disponible', 'Available')}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 text-[10px] font-semibold bg-rose-100 text-rose-800 rounded">
                        {tr('En maintenance', 'Under Maintenance')}
                      </span>
                    )}
                  </td>
                  {role !== 'lecteur' && (
                    <td className="p-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          onClick={() => handleToggleStatus(v.id)}
                          className={`p-1 rounded text-xs ${
                            v.statut === 'disponible'
                              ? 'text-rose-600 hover:bg-rose-50'
                              : 'text-emerald-600 hover:bg-emerald-50'
                          }`}
                          title={
                            v.statut === 'disponible'
                              ? tr('Mettre en maintenance (exclure du calcul)', 'Set to maintenance (exclude from routing)')
                              : tr('Remettre en service', 'Return to service')
                          }
                        >
                          <Wrench className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => {
                            setEditingVehicule(v);
                            setIsModalOpen(true);
                          }}
                          className="p-1 text-slate-500 hover:text-slate-900 rounded"
                          title={tr('Modifier le véhicule', 'Edit vehicle')}
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        {confirmDeleteId === v.id ? (
                          <span className="inline-flex items-center gap-1 ml-1">
                            <button
                              type="button"
                              onClick={() => handleDeleteVehicule(v.id)}
                              className="px-2 py-0.5 text-[10px] font-bold bg-rose-600 text-white rounded hover:bg-rose-500"
                            >
                              {tr('Confirmer', 'Confirm')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-1.5 py-0.5 text-[10px] font-semibold bg-slate-100 text-slate-700 rounded hover:bg-slate-200"
                            >
                              {tr('Non', 'No')}
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(v.id)}
                            className="p-1 text-slate-400 hover:text-rose-600 rounded"
                            title={tr('Supprimer le véhicule', 'Delete vehicle')}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL: Vehicle Edit/Create */}
      {isModalOpen && editingVehicule && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl max-w-lg w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-900">
                {editingVehicule.numeroBus
                  ? `${tr('Véhicule', 'Vehicle')} ${editingVehicule.numeroBus}`
                  : tr('Ajout Véhicule', 'Add Vehicle')}
              </h3>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveVehicule} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{tr('Numéro de bus *', 'Bus Number *')}</label>
                  <input
                    type="text"
                    required
                    value={editingVehicule.numeroBus}
                    onChange={(e) => setEditingVehicule({ ...editingVehicule, numeroBus: e.target.value })}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{tr('Nom / Désignation *', 'Name / Label *')}</label>
                  <input
                    type="text"
                    required
                    value={editingVehicule.nom}
                    onChange={(e) => setEditingVehicule({ ...editingVehicule, nom: e.target.value })}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{tr('Type de véhicule *', 'Vehicle Type *')}</label>
                  <select
                    value={editingVehicule.type}
                    onChange={(e) => {
                      const t = e.target.value as any;
                      const cap = t === 'bus_50' ? 50 : t === 'bus_29' ? 29 : t === 'minibus_15' ? 15 : 8;
                      setEditingVehicule({ ...editingVehicule, type: t, capacite: cap });
                    }}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded"
                  >
                    <option value="bus_50">{tr('Grand bus (50 places)', 'Large Bus (50 seats)')}</option>
                    <option value="bus_29">{tr('Bus standard (29 places)', 'Standard Bus (29 seats)')}</option>
                    <option value="minibus_15">{tr('Minibus (15 places)', 'Minibus (15 seats)')}</option>
                    <option value="van_8">{tr('Van (8 places)', 'Van (8 seats)')}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{tr('Capacité assise', 'Seating Capacity')}</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    required
                    value={editingVehicule.capacite}
                    onChange={(e) =>
                      setEditingVehicule({ ...editingVehicule, capacite: Math.max(1, Number(e.target.value) || 1) })
                    }
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{tr('Unités dispo.', 'Available Units')}</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    required
                    value={editingVehicule.nombreDisponible || 1}
                    onChange={(e) =>
                      setEditingVehicule({
                        ...editingVehicule,
                        nombreDisponible: Math.max(1, Number(e.target.value) || 1),
                      })
                    }
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{tr('Immatriculation', 'License Plate')}</label>
                  <input
                    type="text"
                    value={editingVehicule.immatriculation}
                    onChange={(e) => setEditingVehicule({ ...editingVehicule, immatriculation: e.target.value })}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{tr('Prestataire', 'Provider')}</label>
                  <input
                    type="text"
                    value={editingVehicule.prestataire}
                    onChange={(e) => setEditingVehicule({ ...editingVehicule, prestataire: e.target.value })}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{tr('Coût par km (DZD)', 'Cost per km (DZD)')}</label>
                  <input
                    type="number"
                    min={0}
                    value={editingVehicule.coutKmDzd ?? 80}
                    onChange={(e) =>
                      setEditingVehicule({ ...editingVehicule, coutKmDzd: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">{tr('Coût fixe journalier (DZD)', 'Daily Fixed Cost (DZD)')}</label>
                  <input
                    type="number"
                    min={0}
                    value={editingVehicule.coutFixeJourDzd ?? 1500}
                    onChange={(e) =>
                      setEditingVehicule({
                        ...editingVehicule,
                        coutFixeJourDzd: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-3 py-1.5 border border-slate-300 text-slate-700 rounded hover:bg-slate-50"
                >
                  {tr('Annuler', 'Cancel')}
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-slate-900 text-white rounded font-semibold hover:bg-slate-800"
                >
                  {tr('Enregistrer', 'Save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Bulk Fleet Sizing */}
      {isBulkModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl max-w-xl w-full p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center">
                  <Zap className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {tr('Dimensionnement Rapide de la Flotte', 'Quick Fleet Sizing')}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {tr(
                      'Définissez la composition de votre flotte en une seule opération.',
                      'Configure your fleet composition in one single operation.'
                    )}
                  </p>
                </div>
              </div>
              <button onClick={() => setIsBulkModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Presets */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wide block">
                {tr('Modèles de dimensionnement recommandés', 'Recommended Sizing Presets')}
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => setFleetSpec({ bus50Count: 10, bus29Count: 10, minibus15Count: 5, van8Count: 4 })}
                  className="p-2 border border-slate-200 rounded-lg hover:border-blue-500 hover:bg-blue-50/50 text-left transition-colors"
                >
                  <span className="block text-xs font-bold text-slate-900">Standard</span>
                  <span className="block text-[11px] text-slate-500">{tr('29 bus · 897 pl.', '29 buses · 897 seats')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFleetSpec({ bus50Count: 20, bus29Count: 20, minibus15Count: 8, van8Count: 5 })}
                  className="p-2 border border-slate-200 rounded-lg hover:border-blue-500 hover:bg-blue-50/50 text-left transition-colors"
                >
                  <span className="block text-xs font-bold text-slate-900">{tr('Flotte 53 bus', '53-Bus Fleet')}</span>
                  <span className="block text-[11px] text-slate-500">{tr('1 740 pl.', '1,740 seats')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFleetSpec({ bus50Count: 35, bus29Count: 25, minibus15Count: 10, van8Count: 6 })}
                  className="p-2 border border-slate-200 rounded-lg hover:border-blue-500 hover:bg-blue-50/50 text-left transition-colors"
                >
                  <span className="block text-xs font-bold text-slate-900">{tr('Renforcée 76 bus', 'Extended 76 Buses')}</span>
                  <span className="block text-[11px] text-slate-500">{tr('2 673 pl.', '2,673 seats')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFleetSpec({ bus50Count: 55, bus29Count: 30, minibus15Count: 12, van8Count: 8 })}
                  className="p-2 border border-slate-200 rounded-lg hover:border-blue-500 hover:bg-blue-50/50 text-left transition-colors"
                >
                  <span className="block text-xs font-bold text-slate-900">{tr('Haute Capacité', 'High Capacity')}</span>
                  <span className="block text-[11px] text-slate-500">{tr('105 bus · 3 864 pl.', '105 buses · 3,864 seats')}</span>
                </button>
              </div>
            </div>

            {/* Inputs per vehicle category */}
            <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-lg border border-slate-200">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {tr('Grands Bus 50 places', '50-Seat Large Buses')}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min="0"
                    max="150"
                    value={fleetSpec.bus50Count}
                    onChange={(e) => setFleetSpec((prev) => ({ ...prev, bus50Count: Math.max(0, Number(e.target.value)) }))}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setFleetSpec((prev) => ({ ...prev, bus50Count: prev.bus50Count + 5 }))}
                    className="px-2 py-1.5 text-xs font-bold bg-white border border-slate-300 rounded hover:bg-slate-100"
                    title="+5"
                  >
                    +5
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {tr('Bus Standard 29 places', '29-Seat Standard Buses')}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min="0"
                    max="150"
                    value={fleetSpec.bus29Count}
                    onChange={(e) => setFleetSpec((prev) => ({ ...prev, bus29Count: Math.max(0, Number(e.target.value)) }))}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setFleetSpec((prev) => ({ ...prev, bus29Count: prev.bus29Count + 5 }))}
                    className="px-2 py-1.5 text-xs font-bold bg-white border border-slate-300 rounded hover:bg-slate-100"
                    title="+5"
                  >
                    +5
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {tr('Minibus 15 places', '15-Seat Minibuses')}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={fleetSpec.minibus15Count}
                    onChange={(e) => setFleetSpec((prev) => ({ ...prev, minibus15Count: Math.max(0, Number(e.target.value)) }))}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setFleetSpec((prev) => ({ ...prev, minibus15Count: prev.minibus15Count + 2 }))}
                    className="px-2 py-1.5 text-xs font-bold bg-white border border-slate-300 rounded hover:bg-slate-100"
                    title="+2"
                  >
                    +2
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {tr('Vans Navettes 8 places', '8-Seat Shuttle Vans')}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={fleetSpec.van8Count}
                    onChange={(e) => setFleetSpec((prev) => ({ ...prev, van8Count: Math.max(0, Number(e.target.value)) }))}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setFleetSpec((prev) => ({ ...prev, van8Count: prev.van8Count + 2 }))}
                    className="px-2 py-1.5 text-xs font-bold bg-white border border-slate-300 rounded hover:bg-slate-100"
                    title="+2"
                  >
                    +2
                  </button>
                </div>
              </div>
            </div>

            {/* Total calculation banner */}
            {(() => {
              const totalBuses = fleetSpec.bus50Count + fleetSpec.bus29Count + fleetSpec.minibus15Count + fleetSpec.van8Count;
              const totalPlaces = (fleetSpec.bus50Count * 50) + (fleetSpec.bus29Count * 29) + (fleetSpec.minibus15Count * 15) + (fleetSpec.van8Count * 8);
              return (
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 flex items-center justify-between text-xs">
                  <div>
                    <span className="font-semibold text-blue-900 block">{tr('Capacité Flotte Générée', 'Generated Fleet Capacity')}</span>
                    <span className="text-blue-700">
                      <strong>{totalBuses} {tr('véhicules', 'vehicles')}</strong> {tr('configurés', 'configured')}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-xl font-bold font-mono text-blue-900">{totalPlaces}</span>
                    <span className="text-[11px] text-blue-700 block">{tr('places assises', 'seats')}</span>
                  </div>
                </div>
              );
            })()}

            {/* Actions */}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setIsBulkModalOpen(false)}
                className="px-3 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                {tr('Annuler', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={() => handleApplyFleetSizing(fleetSpec)}
                className="px-4 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 rounded-lg shadow-sm flex items-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{tr('Appliquer et Sauvegarder la Flotte', 'Apply & Save Fleet')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
