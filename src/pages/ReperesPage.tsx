import React, { useState, useMemo, useRef } from 'react';
import { Repere, Employee, OfflineAction, UserRole, ShiftType, Coordinates } from '../types';
import {
  performSpatialClustering,
  ClusteringResult,
  ClusteringOptions,
  DEFAULT_CLUSTERING_OPTIONS,
  DEFAULT_WALKING_RADIUS_M,
  DEFAULT_MIN_EMPLOYEES_PER_REPERE,
  MIN_WALKING_RADIUS_M,
  MAX_WALKING_RADIUS_M,
  MIN_EMPLOYEES_THRESHOLD,
  MAX_EMPLOYEES_THRESHOLD,
} from '../lib/clustering';
import { StorageService } from '../lib/storage';
import { getGroupShift } from '../lib/planning';
import { SITE_TOSYALI } from '../config/site';
import {
  autoDetermineLocation,
  calculateHaversineDistanceM,
  estimateRoadDistanceKm,
} from '../lib/geo';
import { evaluateCoordsGpsValidity } from '../lib/gpsPrecision';
import {
  updateRepereInSupabase,
  createRepereInSupabase,
  deleteRepereInSupabase,
  batchUpsertReperesInSupabase,
  fetchPointsRamassageFromSupabase,
  detachEmployeesFromReperesInSupabase,
  isNetworkOfflineError,
} from '../lib/supabase';
import {
  parseFileToMatrix,
  parseTextToMatrix,
  processRepereImportMatrix,
  downloadRepereTemplate,
  ParsedRepereItem,
} from '../lib/importParser';
import { MapViewer } from '../components/MapViewer';
import { D3StopDensityPanel } from '../components/D3StopDensityPanel';
import { analyzePickupStopDensityWithD3, HeatmapScopeMode } from '../lib/d3DensityHeatmap';
import { useI18n } from '../lib/i18n';
import {
  MapPin,
  Flame,
  Lock,
  Unlock,
  Play,
  FileText,
  Plus,
  Users,
  Compass,
  CheckCircle,
  X,
  AlertTriangle,
  Edit2,
  Trash2,
  Search,
  Check,
  AlertCircle,
  RotateCw,
  Upload,
  UploadCloud,
  FileDown,
  FileSpreadsheet,
  Info,
  ShieldAlert,
  Move,
  Save,
  RotateCcw,
  Database,
  Flag,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { getDesignatedDepartReperes } from '../lib/circuitEndpoint';

interface ReperesPageProps {
  reperes: Repere[];
  employees: Employee[];
  onSaveReperes: (reperes: Repere[], options?: { skipRemoteSync?: boolean }) => Promise<any> | void;
  onSaveEmployees: (employees: Employee[], options?: { skipRemoteSync?: boolean }) => Promise<any> | void;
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
  role: UserRole;
  onLogAudit: (action: string, objet: string, details: string) => void;
}

export const ReperesPage: React.FC<ReperesPageProps> = ({
  reperes,
  employees,
  onSaveReperes,
  onSaveEmployees,
  onEnqueueOffline,
  role,
  onLogAudit,
}) => {
  const { tr } = useI18n();
  const [selectedDate, setSelectedDate] = useState('2026-11-11');
  const [clusteringRules, setClusteringRules] = useState<ClusteringOptions>(() =>
    StorageService.getClusteringRules()
  );
  const [walkRadiusInput, setWalkRadiusInput] = useState<string>(() =>
    String(StorageService.getClusteringRules().rayonMarcheM)
  );
  const [minEmployeesInput, setMinEmployeesInput] = useState<string>(() =>
    String(StorageService.getClusteringRules().minEmployesParRepere)
  );
  const [clusteringReport, setClusteringReport] = useState<ClusteringResult['rapport'] | null>(null);
  const [isClusteringModalOpen, setIsClusteringModalOpen] = useState(false);
  const [viewTab, setViewTab] = useState<'liste' | 'carte' | 'effectifs_shift'>('liste');
  const [showEmployeeDensity, setShowEmployeeDensity] = useState<boolean>(true);
  const [showHeatmapLayer, setShowHeatmapLayer] = useState<boolean>(true);
  const [heatmapBandwidth, setHeatmapBandwidth] = useState<number>(28);
  const [heatmapOpacity, setHeatmapOpacity] = useState<number>(0.68);
  const [heatmapScopeMode, setHeatmapScopeMode] = useState<HeatmapScopeMode>('all');

  const updateClusteringRules = (patch: Partial<ClusteringOptions>): ClusteringOptions => {
    const next = StorageService.saveClusteringRules({ ...clusteringRules, ...patch });
    setClusteringRules(next);
    setWalkRadiusInput(String(next.rayonMarcheM));
    setMinEmployeesInput(String(next.minEmployesParRepere));
    return next;
  };

  const commitDraftClusteringInputs = (): ClusteringOptions => {
    const parsedRayon = parseInt(walkRadiusInput, 10);
    const parsedMinEmp = parseInt(minEmployeesInput, 10);
    return updateClusteringRules({
      rayonMarcheM: Number.isFinite(parsedRayon) ? parsedRayon : clusteringRules.rayonMarcheM,
      minEmployesParRepere: Number.isFinite(parsedMinEmp)
        ? parsedMinEmp
        : clusteringRules.minEmployesParRepere,
    });
  };

  const resetClusteringRulesToDefault = () => {
    const defaults = StorageService.saveClusteringRules({ ...DEFAULT_CLUSTERING_OPTIONS });
    setClusteringRules(defaults);
    setWalkRadiusInput(String(defaults.rayonMarcheM));
    setMinEmployeesInput(String(defaults.minEmployesParRepere));
  };

  const isDefaultClusteringRules =
    clusteringRules.rayonMarcheM === DEFAULT_WALKING_RADIUS_M &&
    clusteringRules.minEmployesParRepere === DEFAULT_MIN_EMPLOYEES_PER_REPERE &&
    clusteringRules.lockExisting === DEFAULT_CLUSTERING_OPTIONS.lockExisting;
  
  // Selection and search states
  const [selectedRepereIds, setSelectedRepereIds] = useState<Set<string>>(new Set());
  const [searchRepere, setSearchRepere] = useState('');
  const [filterWilaya, setFilterWilaya] = useState<string>('all');

  // Edit / Create modal states
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingRepere, setEditingRepere] = useState<Repere | null>(null);
  const [editingOriginalNom, setEditingOriginalNom] = useState<string>('');
  const [editingWasFige, setEditingWasFige] = useState<boolean>(false);
  const [adminOverrideConfirmed, setAdminOverrideConfirmed] = useState<boolean>(false);
  const [adminConfirmModal, setAdminConfirmModal] = useState<{
    action: 'edit' | 'unlock_single' | 'unlock_bulk' | 'map_reposition' | 'map_rename';
    repere?: Repere;
    count?: number;
    newCoords?: Coordinates;
    distanceM?: number;
    newNom?: string;
  } | null>(null);
  const [editLat, setEditLat] = useState<string>('');
  const [editLng, setEditLng] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Interactive Map Repositioning & Rename states (VIEW 2: Cartographie des Arrêts)
  const [mapEditingRepereId, setMapEditingRepereId] = useState<string | null>(null);
  const [mapDraftCoords, setMapDraftCoords] = useState<Coordinates | null>(null);
  const [mapViewCenter, setMapViewCenter] = useState<Coordinates>(SITE_TOSYALI.coordonnees);
  const [mapViewZoom, setMapViewZoom] = useState<number>(11);
  const [isSavingMapPos, setIsSavingMapPos] = useState<boolean>(false);
  const [isTogglingMapDepart, setIsTogglingMapDepart] = useState<boolean>(false);
  const [isRenamingMapRepere, setIsRenamingMapRepere] = useState<boolean>(false);
  const [isToolbarRenaming, setIsToolbarRenaming] = useState<boolean>(false);
  const [toolbarRenameDraft, setToolbarRenameDraft] = useState<string>('');
  const [mapSaveError, setMapSaveError] = useState<string | null>(null);

  // Interactive Map Direct Creation states (add, name & freeze new pickup points directly on the map)
  const [isMapCreateMode, setIsMapCreateMode] = useState<boolean>(false);
  const [mapCreateCoords, setMapCreateCoords] = useState<Coordinates | null>(null);
  const [mapCreateNom, setMapCreateNom] = useState<string>('');
  const [mapCreateAdresse, setMapCreateAdresse] = useState<string>('');
  const [mapCreateRayonM, setMapCreateRayonM] = useState<number>(() =>
    StorageService.getClusteringRules().rayonMarcheM
  );
  const [mapCreateType, setMapCreateType] = useState<Repere['type']>('arret_bus');
  const [mapCreateCapacite, setMapCreateCapacite] = useState<number>(50);
  const [mapCreateEstDepartCircuit, setMapCreateEstDepartCircuit] = useState<boolean>(false);
  const [mapCreateKeepAdding, setMapCreateKeepAdding] = useState<boolean>(false);
  const [isSavingMapCreate, setIsSavingMapCreate] = useState<boolean>(false);
  const [mapCreateError, setMapCreateError] = useState<string | null>(null);
  const mapCreateNameInputRef = useRef<HTMLInputElement | null>(null);

  const designatedDepartReperes = useMemo(() => getDesignatedDepartReperes(reperes), [reperes]);
  const [isDepartListExpanded, setIsDepartListExpanded] = useState<boolean>(() => {
    try {
      if (typeof localStorage !== 'undefined') {
        const saved = localStorage.getItem('transportoptim_depart_circuit_list_expanded');
        if (saved !== null) return saved === '1';
      }
    } catch {
      // ignore storage errors
    }
    return false;
  });
  const [departSearchQuery, setDepartSearchQuery] = useState<string>('');

  const toggleDepartListExpanded = () => {
    setIsDepartListExpanded((prev) => {
      const next = !prev;
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('transportoptim_depart_circuit_list_expanded', next ? '1' : '0');
        }
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const filteredDesignatedDepartReperes = useMemo(() => {
    if (!departSearchQuery.trim()) return designatedDepartReperes;
    const q = departSearchQuery.trim().toLowerCase();
    return designatedDepartReperes.filter(
      (d) =>
        d.nom.toLowerCase().includes(q) ||
        (d.commune && d.commune.toLowerCase().includes(q)) ||
        (d.adresse && d.adresse.toLowerCase().includes(q))
    );
  }, [designatedDepartReperes, departSearchQuery]);

  const syncDepartIdsStorage = (list: Repere[]) => {
    StorageService.saveDepartCircuitRepereIds(
      list.filter((r) => Boolean(r.estDepartCircuit)).map((r) => r.id)
    );
  };

  // A stop is considered "figé dans la base" if it is permanent OR locked in SQL
  const isRepereFige = (rep: Repere): boolean => Boolean(rep.estPermanent || rep.verrouille);

  // Import modal state
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importTab, setImportTab] = useState<'file' | 'text'>('file');
  const [importDragActive, setImportDragActive] = useState(false);
  const [importText, setImportText] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const [importParsedItems, setImportParsedItems] = useState<ParsedRepereItem[] | null>(null);
  const [importStats, setImportStats] = useState<{ created: number; updated: number; invalid: number } | null>(null);
  const [isImportingToSupabase, setIsImportingToSupabase] = useState(false);
  const [importFilterStatus, setImportFilterStatus] = useState<'all' | 'nouveau' | 'mise_a_jour' | 'invalide'>('all');
  const [importError, setImportError] = useState<string | null>(null);

  // Filtered repères list
  const filteredReperes = useMemo(() => {
    return reperes.filter((rep) => {
      if (filterWilaya !== 'all' && rep.wilaya !== filterWilaya) return false;
      if (searchRepere.trim()) {
        const q = searchRepere.toLowerCase();
        const matchNom = rep.nom.toLowerCase().includes(q);
        const matchAdr = rep.adresse.toLowerCase().includes(q);
        const matchCom = rep.commune.toLowerCase().includes(q);
        const matchReg = rep.region.toLowerCase().includes(q);
        if (!matchNom && !matchAdr && !matchCom && !matchReg) return false;
      }
      return true;
    });
  }, [reperes, filterWilaya, searchRepere]);

  // D3.js Quadtree spatial cluster & density analysis around pickup stops (computed when map tab is open)
  const d3DensityAnalysis = useMemo(() => {
    if (viewTab !== 'carte') return null;
    return analyzePickupStopDensityWithD3(employees, filteredReperes, clusteringRules.rayonMarcheM);
  }, [viewTab, employees, filteredReperes, clusteringRules.rayonMarcheM]);

  // Selection handlers
  const handleSelectAllReperes = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.checked) {
      setSelectedRepereIds(new Set(filteredReperes.map((r) => r.id)));
    } else {
      setSelectedRepereIds(new Set());
    }
  };

  const handleToggleSelectRepere = (id: string) => {
    const next = new Set(selectedRepereIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedRepereIds(next);
  };

  // Create repère modal
  const handleOpenCreateRepere = () => {
    const newRep: Repere = {
      id: `rep-man-${Date.now()}`,
      nom: `Arrêt ${reperes.length + 1}`,
      adresse: 'Route principale',
      wilaya: 'Oran',
      daira: 'Bethioua',
      commune: 'Bethioua',
      region: 'Oran Est',
      gps: { lat: 35.8050, lng: -0.2590 },
      rayonMarcheM: clusteringRules.rayonMarcheM,
      type: 'arret_bus',
      capaciteAttente: 50,
      voieSecurisee: true,
      verrouille: false,
      estPermanent: false,
      actif: true,
      origine: 'manuel',
      statut: 'valide',
      localisationAuto: false,
      effectifRattache: 0,
    };
    setEditingRepere(newRep);
    setEditingOriginalNom('');
    setEditingWasFige(false);
    setAdminOverrideConfirmed(false);
    setEditLat('35.8050');
    setEditLng('-0.2590');
    setSubmitError(null);
    setIsEditModalOpen(true);
  };

  // Edit repère modal: frozen/permanent stops require Administrator role + explicit confirmation modal
  const handleOpenEditRepere = (rep: Repere) => {
    if (isRepereFige(rep)) {
      if (role !== 'admin') {
        setActionFeedback({
          type: 'error',
          message: tr(
            `Le point "${rep.nom}" est figé dans la base de données. Seul un Administrateur peut le modifier après confirmation (suppression SQL interdite).`,
            `Stop "${rep.nom}" is frozen in the database. Only an Administrator can modify it after confirmation (SQL deletion is forbidden).`
          ),
        });
        setTimeout(() => setActionFeedback(null), 5000);
        return;
      }
      // Administrator must explicitly confirm before editing a frozen stop
      setAdminConfirmModal({ action: 'edit', repere: rep });
      return;
    }

    setEditingRepere({ ...rep });
    setEditingOriginalNom(rep.nom);
    setEditingWasFige(false);
    setAdminOverrideConfirmed(false);
    setEditLat(rep.gps.lat.toString());
    setEditLng(rep.gps.lng.toString());
    setSubmitError(null);
    setIsEditModalOpen(true);
  };

  // Execute confirmed Administrator authorization on frozen stop
  const handleConfirmAdminOverride = async () => {
    if (!adminConfirmModal || role !== 'admin') {
      setAdminConfirmModal(null);
      return;
    }

    const currentModal = adminConfirmModal;
    setAdminConfirmModal(null);

    if (currentModal.action === 'edit' && currentModal.repere) {
      const rep = currentModal.repere;
      setEditingRepere({ ...rep });
      setEditingOriginalNom(rep.nom);
      setEditingWasFige(true);
      setAdminOverrideConfirmed(true);
      setEditLat(rep.gps.lat.toString());
      setEditLng(rep.gps.lng.toString());
      setSubmitError(null);
      setIsEditModalOpen(true);
      return;
    }

    if (currentModal.action === 'unlock_single' && currentModal.repere) {
      await handleToggleLock(currentModal.repere.id, true);
      return;
    }

    if (currentModal.action === 'unlock_bulk') {
      await handleBulkLockReperes(false, true);
      return;
    }

    if (currentModal.action === 'map_reposition' && currentModal.repere && currentModal.newCoords) {
      await handleExecuteSaveMapPosition(currentModal.repere, currentModal.newCoords, true);
      return;
    }

    if (currentModal.action === 'map_rename' && currentModal.repere && currentModal.newNom) {
      await handleExecuteMapRename(currentModal.repere, currentModal.newNom, true);
    }
  };

  // Map view: select a stop to reposition directly on the interactive map
  const mapEditingRepere = useMemo(
    () => (mapEditingRepereId ? reperes.find((r) => r.id === mapEditingRepereId) || null : null),
    [mapEditingRepereId, reperes]
  );

  const mapMoveDistanceM = useMemo(() => {
    if (!mapEditingRepere || !mapDraftCoords) return 0;
    return Math.round(calculateHaversineDistanceM(mapEditingRepere.gps, mapDraftCoords));
  }, [mapEditingRepere, mapDraftCoords]);

  const mapHasMoved = useMemo(() => {
    if (!mapEditingRepere || !mapDraftCoords) return false;
    return (
      Math.abs(mapEditingRepere.gps.lat - mapDraftCoords.lat) > 0.000001 ||
      Math.abs(mapEditingRepere.gps.lng - mapDraftCoords.lng) > 0.000001
    );
  }, [mapEditingRepere, mapDraftCoords]);

  const mapDeducedLocation = useMemo(() => {
    if (!mapDraftCoords) return null;
    return autoDetermineLocation(mapDraftCoords);
  }, [mapDraftCoords]);

  // Computed metadata for direct map creation mode
  const mapCreateDeducedLocation = useMemo(() => {
    if (!mapCreateCoords) return null;
    return autoDetermineLocation(mapCreateCoords);
  }, [mapCreateCoords]);

  const mapCreateGpsValidity = useMemo(() => {
    if (!mapCreateCoords) return null;
    return evaluateCoordsGpsValidity(mapCreateCoords);
  }, [mapCreateCoords]);

  const mapCreateNearbyEmployeesCount = useMemo(() => {
    if (!mapCreateCoords) return 0;
    const radius = Math.max(100, mapCreateRayonM || 700);
    let count = 0;
    for (const emp of employees) {
      if (!emp.actif || !emp.gps) continue;
      if (calculateHaversineDistanceM(mapCreateCoords, emp.gps) <= radius) {
        count += 1;
      }
    }
    return count;
  }, [mapCreateCoords, mapCreateRayonM, employees]);

  const mapCreateDistanceSiteKm = useMemo(() => {
    if (!mapCreateCoords) return null;
    return estimateRoadDistanceKm(mapCreateCoords, SITE_TOSYALI.coordonnees);
  }, [mapCreateCoords]);

  const handleStartMapCreateMode = () => {
    if (role === 'lecteur') return;
    setMapEditingRepereId(null);
    setMapDraftCoords(null);
    setMapSaveError(null);
    setMapCreateRayonM(clusteringRules.rayonMarcheM);
    setIsMapCreateMode(true);
    setMapCreateError(null);
    setViewTab('carte');
  };

  const handleCancelMapCreateMode = () => {
    setIsMapCreateMode(false);
    setMapCreateCoords(null);
    setMapCreateNom('');
    setMapCreateAdresse('');
    setMapCreateRayonM(clusteringRules.rayonMarcheM);
    setMapCreateType('arret_bus');
    setMapCreateCapacite(50);
    setMapCreateEstDepartCircuit(false);
    setMapCreateError(null);
  };

  const handleMapCreatePickCoords = (coords: Coordinates) => {
    if (role === 'lecteur') return;
    const rounded: Coordinates = {
      lat: Number(coords.lat.toFixed(6)),
      lng: Number(coords.lng.toFixed(6)),
    };
    setMapCreateCoords(rounded);
    setMapCreateError(null);
    window.setTimeout(() => {
      mapCreateNameInputRef.current?.focus();
    }, 60);
  };

  const handleSaveMapCreatedRepere = async (e: React.FormEvent) => {
    e.preventDefault();
    if (role === 'lecteur' || isSavingMapCreate) return;

    const trimmedNom = mapCreateNom.trim();
    if (!mapCreateCoords) {
      setMapCreateError(
        tr(
          'Cliquez d’abord sur la carte pour positionner le nouveau point de repère.',
          'Click on the map first to place the new pickup point.'
        )
      );
      return;
    }
    if (trimmedNom.length < 2) {
      setMapCreateError(
        tr(
          'Veuillez saisir un nom pour ce nouveau point de repère (au moins 2 caractères).',
          'Please enter a name for this new pickup point (at least 2 characters).'
        )
      );
      mapCreateNameInputRef.current?.focus();
      return;
    }

    const gpsCheck = evaluateCoordsGpsValidity(mapCreateCoords);
    if (gpsCheck.status === 'invalide') {
      setMapCreateError(
        tr(
          `Position GPS refusée : ${gpsCheck.reason}`,
          `Invalid GPS position: ${gpsCheck.reason}`
        )
      );
      return;
    }

    const duplicate = reperes.find(
      (r) => r.nom.trim().toLowerCase() === trimmedNom.toLowerCase()
    );
    if (duplicate) {
      setMapCreateError(
        tr(
          `Un point nommé "${duplicate.nom}" existe déjà. Choisissez un nom distinct.`,
          `A stop named "${duplicate.nom}" already exists. Please choose a unique name.`
        )
      );
      return;
    }

    setIsSavingMapCreate(true);
    setMapCreateError(null);

    try {
      const geo = autoDetermineLocation(mapCreateCoords);
      const safeRayon = Math.max(100, Math.min(3000, Math.round(mapCreateRayonM || 700)));
      const safeCapacite = Math.max(5, Math.min(500, Math.round(mapCreateCapacite || 50)));
      const nowIso = new Date().toISOString();

      const newRepere: Repere = {
        id: `REP-MAP-${Date.now()}`,
        nom: trimmedNom,
        adresse: mapCreateAdresse.trim() || `${geo.commune}, ${geo.wilaya}`,
        wilaya: geo.wilaya || 'Oran',
        daira: geo.daira || geo.commune || 'Bethioua',
        commune: geo.commune || 'Bethioua',
        region: geo.region || 'Oran Est',
        gps: {
          lat: Number(mapCreateCoords.lat.toFixed(6)),
          lng: Number(mapCreateCoords.lng.toFixed(6)),
        },
        rayonMarcheM: safeRayon,
        type: mapCreateType,
        capaciteAttente: safeCapacite,
        voieSecurisee: true,
        verrouille: true,
        estPermanent: true,
        actif: true,
        origine: 'manuel',
        statut: 'valide',
        localisationAuto: false,
        effectifRattache: mapCreateNearbyEmployeesCount,
        estDepartCircuit: mapCreateEstDepartCircuit,
        version: 1,
        updatedAt: nowIso,
      };

      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (isOffline && onEnqueueOffline) {
        onEnqueueOffline(
          'repere_update',
          { repere: newRepere },
          {
            entityId: newRepere.id,
            entityLabel: `Nouveau repère figé "${newRepere.nom}"`,
          }
        );
        const nextList = [newRepere, ...reperes];
        onSaveReperes(nextList, { skipRemoteSync: true });
        syncDepartIdsStorage(nextList);
        setActionFeedback({
          type: 'success',
          message: tr(
            `Nouveau point "${newRepere.nom}" figé localement et mis en file hors ligne pour synchronisation SQL.`,
            `New stop "${newRepere.nom}" frozen locally and queued offline for SQL sync.`
          ),
        });
        setTimeout(() => setActionFeedback(null), 5000);
      } else {
        const res = await createRepereInSupabase(newRepere);
        if (!res.success) {
          if (isNetworkOfflineError(res.error) && onEnqueueOffline) {
            onEnqueueOffline(
              'repere_update',
              { repere: newRepere },
              {
                entityId: newRepere.id,
                entityLabel: `Nouveau repère figé "${newRepere.nom}"`,
              }
            );
            const nextList = [newRepere, ...reperes];
            onSaveReperes(nextList, { skipRemoteSync: true });
            syncDepartIdsStorage(nextList);
            setActionFeedback({
              type: 'success',
              message: tr(
                `Nouveau point "${newRepere.nom}" figé localement et mis en file hors ligne pour synchronisation SQL.`,
                `New stop "${newRepere.nom}" frozen locally and queued offline for SQL sync.`
              ),
            });
            setTimeout(() => setActionFeedback(null), 5000);
          } else {
            setMapCreateError(
              tr(
                `Échec de l'enregistrement SQL dans Supabase : ${res.error || 'Erreur API'}`,
                `SQL save failed in Supabase: ${res.error || 'API error'}`
              )
            );
            setIsSavingMapCreate(false);
            return;
          }
        } else {
          const savedId = res.data?.id ? `rep-sb-${res.data.id}` : newRepere.id;
          const savedRepere: Repere = {
            ...newRepere,
            id: savedId,
            verrouille: true,
            estPermanent: true,
            statut: 'valide',
          };
          const nextList = [savedRepere, ...reperes];
          onSaveReperes(nextList, { skipRemoteSync: true });
          syncDepartIdsStorage(nextList);
          onLogAudit(
            'CREATION_CARTE_REPERE_FIGE',
            savedRepere.id,
            `Nouveau point de repère "${savedRepere.nom}" créé sur la carte (${savedRepere.gps.lat.toFixed(5)}, ${savedRepere.gps.lng.toFixed(5)} · ${savedRepere.commune}, ${savedRepere.wilaya}), enregistré et figé en base SQL.${savedRepere.estDepartCircuit ? ' Défini comme départ de ligne dédiée (convergence Tosyali Algérie).' : ''}`
          );
          setActionFeedback({
            type: 'success',
            message: tr(
              `Point "${savedRepere.nom}" enregistré et figé dans la base SQL (${savedRepere.commune}, ${savedRepere.wilaya} · ${savedRepere.gps.lat.toFixed(5)}, ${savedRepere.gps.lng.toFixed(5)}).`,
              `Stop "${savedRepere.nom}" saved and frozen in SQL database (${savedRepere.commune}, ${savedRepere.wilaya}).`
            ),
          });
          setTimeout(() => setActionFeedback(null), 5000);
        }
      }

      setMapViewCenter(newRepere.gps);
      if (mapCreateKeepAdding) {
        setMapCreateCoords(null);
        setMapCreateNom('');
        setMapCreateAdresse('');
        setMapCreateEstDepartCircuit(false);
        setMapCreateError(null);
      } else {
        handleCancelMapCreateMode();
      }
    } catch (err: any) {
      setMapCreateError(`Erreur inattendue : ${err?.message || 'Erreur lors de la sauvegarde'}`);
    } finally {
      setIsSavingMapCreate(false);
    }
  };

  // Toggle dedicated line departure / return terminus independently on a Repere (multiple stops supported)
  const handleToggleDepartCircuit = async (rep: Repere, forceClearOnly = false) => {
    if (role === 'lecteur' || isTogglingMapDepart) return;
    const willBeActive = forceClearOnly ? false : !rep.estDepartCircuit;
    const updatedTarget: Repere = { ...rep, estDepartCircuit: willBeActive };
    const nextList = reperes.map((r) => (r.id === rep.id ? updatedTarget : r));

    const persistLocalSelection = () => {
      syncDepartIdsStorage(nextList);
      onSaveReperes(nextList, { skipRemoteSync: true });
    };

    setIsTogglingMapDepart(true);
    setMapSaveError(null);

    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    try {
      if (isOffline && onEnqueueOffline) {
        onEnqueueOffline(
          'repere_update',
          { repere: updatedTarget, previousNom: rep.nom },
          { entityId: updatedTarget.id, entityLabel: `Repère "${updatedTarget.nom}"` }
        );
        persistLocalSelection();
        setActionFeedback({
          type: 'success',
          message: willBeActive
            ? tr(
                `"${rep.nom}" désigné comme départ de ligne dédiée (Aller → Tosyali / Retour → ${rep.nom}) (hors ligne).`,
                `"${rep.nom}" set as dedicated line origin (Inbound → Tosyali / Outbound → ${rep.nom}) (queued offline).`
              )
            : tr(
                `"${rep.nom}" retiré des départs de ligne dédiés (hors ligne).`,
                `"${rep.nom}" removed from dedicated line origins (queued offline).`
              ),
        });
        setTimeout(() => setActionFeedback(null), 4500);
        return;
      }

      const res = await updateRepereInSupabase(updatedTarget, rep.nom);
      if (!res.success && isNetworkOfflineError(res.error) && onEnqueueOffline) {
        onEnqueueOffline(
          'repere_update',
          { repere: updatedTarget, previousNom: rep.nom },
          { entityId: updatedTarget.id, entityLabel: `Repère "${updatedTarget.nom}"` }
        );
      } else if (!res.success) {
        const errMsg = tr(
          `Impossible de mettre à jour le départ de ligne dans Supabase : ${res.error || 'Erreur API'}`,
          `Failed to update dedicated line origin in Supabase: ${res.error || 'API error'}`
        );
        if (viewTab === 'carte') setMapSaveError(errMsg);
        setActionFeedback({
          type: 'error',
          message: errMsg,
        });
        setTimeout(() => setActionFeedback(null), 5000);
        return;
      }

      persistLocalSelection();
      onLogAudit(
        'DEFINITION_POINT_DEPART_CIRCUIT',
        rep.id,
        willBeActive
          ? `Point "${rep.nom}" (${rep.commune}) défini comme départ d'une ou plusieurs lignes dédiées convergeant vers Tosyali Algérie (terminus retour : ${rep.nom}).`
          : `Point "${rep.nom}" retiré des départs de ligne dédiés.`
      );
      setActionFeedback({
        type: 'success',
        message: willBeActive
          ? tr(
              `"${rep.nom}" défini comme départ de ligne dédiée (Aller → Tosyali / Retour → ${rep.nom}).`,
              `"${rep.nom}" set as dedicated line origin (Inbound → Tosyali / Outbound → ${rep.nom}).`
            )
          : tr(
              `"${rep.nom}" retiré des départs de ligne dédiés.`,
              `"${rep.nom}" removed from dedicated line origins.`
            ),
      });
      setTimeout(() => setActionFeedback(null), 4500);
    } catch (err: any) {
      const errMsg = `Erreur mise à jour départ de ligne : ${err?.message || 'Erreur réseau'}`;
      if (viewTab === 'carte') setMapSaveError(errMsg);
      setActionFeedback({
        type: 'error',
        message: errMsg,
      });
      setTimeout(() => setActionFeedback(null), 5000);
    } finally {
      setIsTogglingMapDepart(false);
    }
  };

  const handleClearAllDepartCircuits = async () => {
    if (role === 'lecteur' || designatedDepartReperes.length === 0) return;
    const activeIds = new Set(designatedDepartReperes.map((d) => d.id));
    const nextList = reperes.map((r) => (activeIds.has(r.id) ? { ...r, estDepartCircuit: false } : r));

    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline && onEnqueueOffline) {
      for (const rep of designatedDepartReperes) {
        onEnqueueOffline(
          'repere_update',
          { repere: { ...rep, estDepartCircuit: false }, previousNom: rep.nom },
          { entityId: rep.id, entityLabel: `Repère "${rep.nom}"` }
        );
      }
      StorageService.saveDepartCircuitRepereIds([]);
      onSaveReperes(nextList, { skipRemoteSync: true });
      setActionFeedback({
        type: 'success',
        message: tr(
          'Tous les départs de ligne dédiés ont été réinitialisés (hors ligne).',
          'All dedicated line origins cleared (queued offline).'
        ),
      });
      setTimeout(() => setActionFeedback(null), 4500);
      return;
    }

    try {
      for (const rep of designatedDepartReperes) {
        const res = await updateRepereInSupabase({ ...rep, estDepartCircuit: false }, rep.nom);
        if (!res.success && isNetworkOfflineError(res.error) && onEnqueueOffline) {
          onEnqueueOffline(
            'repere_update',
            { repere: { ...rep, estDepartCircuit: false }, previousNom: rep.nom },
            { entityId: rep.id, entityLabel: `Repère "${rep.nom}"` }
          );
        } else if (!res.success) {
          setActionFeedback({
            type: 'error',
            message: tr(
              `Erreur réinitialisation Supabase : ${res.error || 'Erreur API'}`,
              `Supabase reset error: ${res.error || 'API error'}`
            ),
          });
          setTimeout(() => setActionFeedback(null), 5000);
          return;
        }
      }
      StorageService.saveDepartCircuitRepereIds([]);
      onSaveReperes(nextList, { skipRemoteSync: true });
      onLogAudit(
        'REINITIALISATION_DEPARTS_CIRCUITS',
        'reperes',
        `Réinitialisation de ${designatedDepartReperes.length} point(s) de départ de ligne dédiés.`
      );
      setActionFeedback({
        type: 'success',
        message: tr(
          'Départs de ligne dédiés réinitialisés : toute la flotte suit le schéma standard vers Tosyali Algérie.',
          'Dedicated line origins cleared: full fleet follows standard routing to Tosyali.'
        ),
      });
      setTimeout(() => setActionFeedback(null), 4500);
    } catch (err: any) {
      setActionFeedback({
        type: 'error',
        message: `Erreur réinitialisation : ${err?.message || 'Erreur réseau'}`,
      });
      setTimeout(() => setActionFeedback(null), 5000);
    }
  };

  const handleSelectMapRepere = (rep: Repere, focusMap = true) => {
    setIsMapCreateMode(false);
    setMapCreateCoords(null);
    setMapCreateError(null);
    setMapSaveError(null);
    setIsToolbarRenaming(false);
    setToolbarRenameDraft('');
    setMapEditingRepereId(rep.id);
    setMapDraftCoords({ lat: rep.gps.lat, lng: rep.gps.lng });
    if (focusMap) {
      setMapViewCenter({ lat: rep.gps.lat, lng: rep.gps.lng });
      setMapViewZoom(15);
    }
  };

  const handleCancelMapReposition = () => {
    setMapEditingRepereId(null);
    setMapDraftCoords(null);
    setMapSaveError(null);
    setIsToolbarRenaming(false);
    setToolbarRenameDraft('');
  };

  const handleMapPointMove = (coords: Coordinates) => {
    if (!mapEditingRepere || role === 'lecteur') return;
    if (isRepereFige(mapEditingRepere) && role !== 'admin') {
      setMapSaveError(
        tr(
          `Le point "${mapEditingRepere.nom}" est figé en base SQL : seul un Administrateur peut le déplacer.`,
          `Stop "${mapEditingRepere.nom}" is frozen in SQL: only an Administrator can reposition it.`
        )
      );
      return;
    }
    setMapSaveError(null);
    setMapDraftCoords({
      lat: Number(coords.lat.toFixed(6)),
      lng: Number(coords.lng.toFixed(6)),
    });
  };

  const handleRequestSaveMapPosition = async () => {
    if (!mapEditingRepere || !mapDraftCoords || !mapHasMoved) return;
    if (role === 'lecteur') return;

    const fige = isRepereFige(mapEditingRepere);
    if (fige && role !== 'admin') {
      setMapSaveError(
        tr(
          'Action refusée : seul un Administrateur peut modifier la position d’un point figé en base SQL.',
          'Action denied: only an Administrator can reposition a frozen SQL stop.'
        )
      );
      return;
    }

    if (fige && role === 'admin') {
      setAdminConfirmModal({
        action: 'map_reposition',
        repere: mapEditingRepere,
        newCoords: mapDraftCoords,
        distanceM: mapMoveDistanceM,
      });
      return;
    }

    await handleExecuteSaveMapPosition(mapEditingRepere, mapDraftCoords, false);
  };

  const handleExecuteSaveMapPosition = async (
    targetRep: Repere,
    newCoords: Coordinates,
    adminConfirmed: boolean
  ) => {
    const fige = isRepereFige(targetRep);
    if (fige && (role !== 'admin' || !adminConfirmed)) {
      setMapSaveError(
        tr(
          'Déplacement refusé : confirmation Administrateur requise pour ce point figé.',
          'Reposition denied: Administrator confirmation required for this frozen stop.'
        )
      );
      return;
    }

    setIsSavingMapPos(true);
    setMapSaveError(null);

    try {
      const geo = autoDetermineLocation(newCoords);
      const distanceM = Math.round(calculateHaversineDistanceM(targetRep.gps, newCoords));
      const updatedRepere: Repere = {
        ...targetRep,
        gps: {
          lat: Number(newCoords.lat.toFixed(6)),
          lng: Number(newCoords.lng.toFixed(6)),
        },
        commune: geo.commune || targetRep.commune,
        daira: geo.daira || targetRep.daira,
        wilaya: geo.wilaya || targetRep.wilaya,
        region: geo.region || targetRep.region,
        estPermanent: targetRep.estPermanent,
      };

      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (isOffline && onEnqueueOffline) {
        onEnqueueOffline('repere_update', { repere: updatedRepere, previousNom: targetRep.nom }, {
          entityId: updatedRepere.id,
          entityLabel: `Repère "${updatedRepere.nom}"`,
          baseVersion: targetRep.version,
          baseUpdatedAt: targetRep.updatedAt,
          baseSnapshot: targetRep,
        });
        const nextList = reperes.map((r) => (r.id === targetRep.id ? updatedRepere : r));
        onSaveReperes(nextList, { skipRemoteSync: true });
        setMapViewCenter(updatedRepere.gps);
        setMapDraftCoords(updatedRepere.gps);
        setActionFeedback({
          type: 'success',
          message: tr(
            `Déplacement de "${targetRep.nom}" mis en file hors ligne (synchronisation à la reconnexion).`,
            `Repositioning of "${targetRep.nom}" queued offline (will sync on reconnect).`
          ),
        });
        setTimeout(() => setActionFeedback(null), 4500);
        return;
      }

      const res = await updateRepereInSupabase(updatedRepere, targetRep.nom);
      if (!res.success) {
        if (isNetworkOfflineError(res.error) && onEnqueueOffline) {
          onEnqueueOffline('repere_update', { repere: updatedRepere, previousNom: targetRep.nom }, {
            entityId: updatedRepere.id,
            entityLabel: `Repère "${updatedRepere.nom}"`,
            baseVersion: targetRep.version,
            baseUpdatedAt: targetRep.updatedAt,
            baseSnapshot: targetRep,
          });
          const nextList = reperes.map((r) => (r.id === targetRep.id ? updatedRepere : r));
          onSaveReperes(nextList, { skipRemoteSync: true });
          setMapViewCenter(updatedRepere.gps);
          setMapDraftCoords(updatedRepere.gps);
          setActionFeedback({
            type: 'success',
            message: tr(
              `Déplacement de "${targetRep.nom}" mis en file hors ligne (synchronisation à la reconnexion).`,
              `Repositioning of "${targetRep.nom}" queued offline (will sync on reconnect).`
            ),
          });
          setTimeout(() => setActionFeedback(null), 4500);
          return;
        }
        setMapSaveError(`Erreur SQL Supabase : ${res.error || 'Connexion perdue'}`);
        setIsSavingMapPos(false);
        return;
      }

      const nextList = reperes.map((r) => (r.id === targetRep.id ? updatedRepere : r));
      onSaveReperes(nextList, { skipRemoteSync: true });

      onLogAudit(
        fige ? 'DEPLACEMENT_CARTE_ADMIN_REPERE_FIGE' : 'DEPLACEMENT_CARTE_REPERE',
        targetRep.id,
        `Point "${targetRep.nom}" déplacé sur carte (${targetRep.gps.lat.toFixed(5)}, ${targetRep.gps.lng.toFixed(5)} → ${updatedRepere.gps.lat.toFixed(5)}, ${updatedRepere.gps.lng.toFixed(5)}, Δ ${distanceM} m).`
      );

      setActionFeedback({
        type: 'success',
        message: tr(
          `Nouvelles coordonnées enregistrées dans Supabase pour "${targetRep.nom}" (${updatedRepere.gps.lat.toFixed(5)}, ${updatedRepere.gps.lng.toFixed(5)} · Δ ${distanceM} m).`,
          `New coordinates saved to Supabase for "${targetRep.nom}" (${updatedRepere.gps.lat.toFixed(5)}, ${updatedRepere.gps.lng.toFixed(5)} · Δ ${distanceM} m).`
        ),
      });
      setTimeout(() => setActionFeedback(null), 4500);

      setMapViewCenter(updatedRepere.gps);
      setMapDraftCoords(updatedRepere.gps);
    } catch (err: any) {
      setMapSaveError(`Erreur lors de l'enregistrement : ${err.message || 'Erreur inattendue'}`);
    } finally {
      setIsSavingMapPos(false);
    }
  };

  const handleRequestMapRename = async (
    targetRep: Repere,
    rawNewNom: string
  ): Promise<{ ok: boolean; pendingConfirm?: boolean; error?: string }> => {
    if (role === 'lecteur') {
      return { ok: false, error: tr('Action non autorisée en lecture seule.', 'Read-only mode.') };
    }
    const trimmedNom = rawNewNom.trim();
    if (trimmedNom.length < 2) {
      const msg = tr(
        'Le nom du point de ramassage doit contenir au moins 2 caractères.',
        'Stop name must contain at least 2 characters.'
      );
      setMapSaveError(msg);
      return { ok: false, error: msg };
    }
    if (trimmedNom === targetRep.nom) {
      setIsToolbarRenaming(false);
      setToolbarRenameDraft('');
      setMapSaveError(null);
      return { ok: true };
    }
    const duplicate = reperes.find(
      (r) => r.id !== targetRep.id && r.nom.trim().toLowerCase() === trimmedNom.toLowerCase()
    );
    if (duplicate) {
      const msg = tr(
        `Un point nommé "${duplicate.nom}" existe déjà. Choisissez un nom distinct.`,
        `A stop named "${duplicate.nom}" already exists. Choose a unique name.`
      );
      setMapSaveError(msg);
      return { ok: false, error: msg };
    }

    const fige = isRepereFige(targetRep);
    if (fige && role !== 'admin') {
      const msg = tr(
        `Le point "${targetRep.nom}" est figé en base SQL : seul un Administrateur peut le renommer.`,
        `Stop "${targetRep.nom}" is frozen in SQL: only an Administrator can rename it.`
      );
      setMapSaveError(msg);
      return { ok: false, error: msg };
    }

    if (fige && role === 'admin') {
      setMapSaveError(null);
      setAdminConfirmModal({
        action: 'map_rename',
        repere: targetRep,
        newNom: trimmedNom,
      });
      return { ok: true, pendingConfirm: true };
    }

    return await handleExecuteMapRename(targetRep, trimmedNom, false);
  };

  const handleExecuteMapRename = async (
    targetRep: Repere,
    newNom: string,
    adminConfirmed: boolean
  ): Promise<{ ok: boolean; error?: string }> => {
    const fige = isRepereFige(targetRep);
    if (fige && (role !== 'admin' || !adminConfirmed)) {
      const msg = tr(
        'Renommage refusé : confirmation Administrateur requise pour ce point figé.',
        'Rename denied: Administrator confirmation required for this frozen stop.'
      );
      setMapSaveError(msg);
      return { ok: false, error: msg };
    }

    setIsRenamingMapRepere(true);
    setMapSaveError(null);

    try {
      const updatedRepere: Repere = {
        ...targetRep,
        nom: newNom,
        estPermanent: targetRep.estPermanent,
        updatedAt: new Date().toISOString(),
      };

      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (isOffline && onEnqueueOffline) {
        onEnqueueOffline(
          'repere_update',
          { repere: updatedRepere, previousNom: targetRep.nom },
          {
            entityId: updatedRepere.id,
            entityLabel: `Repère "${updatedRepere.nom}"`,
            baseVersion: targetRep.version,
            baseUpdatedAt: targetRep.updatedAt,
            baseSnapshot: targetRep,
          }
        );
        const nextList = reperes.map((r) => (r.id === targetRep.id ? updatedRepere : r));
        syncDepartIdsStorage(nextList);
        onSaveReperes(nextList, { skipRemoteSync: true });
        setIsToolbarRenaming(false);
        setToolbarRenameDraft('');
        setActionFeedback({
          type: 'success',
          message: tr(
            `Renommage "${targetRep.nom}" → "${newNom}" mis en file hors ligne.`,
            `Rename "${targetRep.nom}" → "${newNom}" queued offline.`
          ),
        });
        setTimeout(() => setActionFeedback(null), 4500);
        return { ok: true };
      }

      const res = await updateRepereInSupabase(updatedRepere, targetRep.nom);
      if (!res.success) {
        if (isNetworkOfflineError(res.error) && onEnqueueOffline) {
          onEnqueueOffline(
            'repere_update',
            { repere: updatedRepere, previousNom: targetRep.nom },
            {
              entityId: updatedRepere.id,
              entityLabel: `Repère "${updatedRepere.nom}"`,
              baseVersion: targetRep.version,
              baseUpdatedAt: targetRep.updatedAt,
              baseSnapshot: targetRep,
            }
          );
          const nextList = reperes.map((r) => (r.id === targetRep.id ? updatedRepere : r));
          syncDepartIdsStorage(nextList);
          onSaveReperes(nextList, { skipRemoteSync: true });
          setIsToolbarRenaming(false);
          setToolbarRenameDraft('');
          setActionFeedback({
            type: 'success',
            message: tr(
              `Renommage "${targetRep.nom}" → "${newNom}" mis en file hors ligne.`,
              `Rename "${targetRep.nom}" → "${newNom}" queued offline.`
            ),
          });
          setTimeout(() => setActionFeedback(null), 4500);
          return { ok: true };
        }
        const errMsg = `Erreur SQL Supabase : ${res.error || 'Connexion perdue'}`;
        setMapSaveError(errMsg);
        return { ok: false, error: errMsg };
      }

      const nextList = reperes.map((r) => (r.id === targetRep.id ? updatedRepere : r));
      syncDepartIdsStorage(nextList);
      onSaveReperes(nextList, { skipRemoteSync: true });
      setIsToolbarRenaming(false);
      setToolbarRenameDraft('');

      onLogAudit(
        fige ? 'RENOMMAGE_CARTE_ADMIN_REPERE_FIGE' : 'RENOMMAGE_CARTE_REPERE',
        targetRep.id,
        `Point de ramassage renommé sur carte : "${targetRep.nom}" → "${newNom}".`
      );

      setActionFeedback({
        type: 'success',
        message: tr(
          `Point renommé dans Supabase : "${targetRep.nom}" → "${newNom}".`,
          `Stop renamed in Supabase: "${targetRep.nom}" → "${newNom}".`
        ),
      });
      setTimeout(() => setActionFeedback(null), 4500);
      return { ok: true };
    } catch (err: any) {
      const errMsg = `Erreur lors du renommage : ${err?.message || 'Erreur inattendue'}`;
      setMapSaveError(errMsg);
      return { ok: false, error: errMsg };
    } finally {
      setIsRenamingMapRepere(false);
    }
  };

  // Save repère with direct awaited Supabase confirmation
  const handleSaveRepereForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRepere) return;

    const existingOriginal = reperes.find((r) => r.id === editingRepere.id);
    const requiresAdminOverride = Boolean(
      editingWasFige || (existingOriginal && isRepereFige(existingOriginal))
    );

    if (requiresAdminOverride && (role !== 'admin' || !adminOverrideConfirmed)) {
      setSubmitError(
        tr(
          'Modification refusée : ce point figé nécessite une autorisation et confirmation Administrateur.',
          'Modification denied: this frozen stop requires Administrator authorization and confirmation.'
        )
      );
      setIsSubmitting(false);
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const parsedLat = parseFloat(editLat.trim().replace(',', '.'));
      const parsedLng = parseFloat(editLng.trim().replace(',', '.'));
      const validCoords = !isNaN(parsedLat) && !isNaN(parsedLng);
      const coords = validCoords ? { lat: parsedLat, lng: parsedLng } : editingRepere.gps;

      let determinedRegion = editingRepere.region;
      if (coords) {
        const loc = autoDetermineLocation(coords);
        determinedRegion = loc.region;
      }

      const finalRepere: Repere = {
        ...editingRepere,
        gps: coords,
        region: determinedRegion,
        // Permanent references remain marked permanent so they can NEVER be deleted from SQL
        estPermanent: existingOriginal?.estPermanent ?? editingRepere.estPermanent,
      };

      const exists = Boolean(existingOriginal);
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

      if (exists) {
        if (isOffline && onEnqueueOffline) {
          onEnqueueOffline(
            'repere_update',
            { repere: finalRepere, previousNom: editingOriginalNom || existingOriginal?.nom },
            {
              entityId: finalRepere.id,
              entityLabel: `Repère "${finalRepere.nom}"`,
              baseVersion: existingOriginal?.version,
              baseUpdatedAt: existingOriginal?.updatedAt,
              baseSnapshot: existingOriginal,
            }
          );
          const updated = reperes.map((r) => (r.id === finalRepere.id ? finalRepere : r));
          syncDepartIdsStorage(updated);
          onSaveReperes(updated, { skipRemoteSync: true });
          setIsEditModalOpen(false);
          setEditingRepere(null);
          setEditingWasFige(false);
          setAdminOverrideConfirmed(false);
          setActionFeedback({
            type: 'success',
            message: `Modification du point "${finalRepere.nom}" mise en file hors ligne.`,
          });
          setTimeout(() => setActionFeedback(null), 4000);
          return;
        }

        // Direct UPDATE to Supabase (with previousNom support if renamed)
        const res = await updateRepereInSupabase(finalRepere, editingOriginalNom || existingOriginal?.nom);
        if (!res.success) {
          if (isNetworkOfflineError(res.error) && onEnqueueOffline) {
            onEnqueueOffline(
              'repere_update',
              { repere: finalRepere, previousNom: editingOriginalNom || existingOriginal?.nom },
              {
                entityId: finalRepere.id,
                entityLabel: `Repère "${finalRepere.nom}"`,
                baseVersion: existingOriginal?.version,
                baseUpdatedAt: existingOriginal?.updatedAt,
                baseSnapshot: existingOriginal,
              }
            );
            const updated = reperes.map((r) => (r.id === finalRepere.id ? finalRepere : r));
            syncDepartIdsStorage(updated);
            onSaveReperes(updated, { skipRemoteSync: true });
            setIsEditModalOpen(false);
            setEditingRepere(null);
            setEditingWasFige(false);
            setAdminOverrideConfirmed(false);
            setActionFeedback({
              type: 'success',
              message: `Modification du point "${finalRepere.nom}" mise en file hors ligne.`,
            });
            setTimeout(() => setActionFeedback(null), 4000);
            return;
          }
          setSubmitError(`Échec de l'enregistrement dans Supabase : ${res.error || 'Erreur API'}`);
          setIsSubmitting(false);
          return;
        }

        const updated = reperes.map((r) => (r.id === finalRepere.id ? finalRepere : r));
        syncDepartIdsStorage(updated);
        onSaveReperes(updated, { skipRemoteSync: true });
        onLogAudit(
          requiresAdminOverride ? 'MODIFICATION_ADMIN_REPERE_FIGE' : 'MODIFICATION_REPERE',
          finalRepere.id,
          requiresAdminOverride
            ? `Modification autorisée (Administrateur) du point figé "${finalRepere.nom}" enregistrée dans la base SQL Supabase.`
            : `Mise à jour du point "${finalRepere.nom}" dans Supabase`
        );
      } else {
        // Direct INSERT to Supabase
        const res = await createRepereInSupabase(finalRepere);
        if (!res.success) {
          setSubmitError(`Échec de la création dans Supabase : ${res.error || 'Erreur API'}`);
          setIsSubmitting(false);
          return;
        }

        const newId = res.data?.id ? `rep-sb-${res.data.id}` : finalRepere.id;
        const savedRep = { ...finalRepere, id: newId };
        const updated = [savedRep, ...reperes];
        syncDepartIdsStorage(updated);
        onSaveReperes(updated, { skipRemoteSync: true });
        onLogAudit('CREATION_REPERE', savedRep.id, `Création du point "${savedRep.nom}" dans Supabase`);
      }

      setIsEditModalOpen(false);
      setEditingRepere(null);
      setEditingWasFige(false);
      setAdminOverrideConfirmed(false);
      setActionFeedback({
        type: 'success',
        message: requiresAdminOverride
          ? tr(
              `Point figé "${finalRepere.nom}" modifié avec autorisation Administrateur et enregistré dans Supabase !`,
              `Frozen stop "${finalRepere.nom}" updated with Administrator approval and saved to Supabase!`
            )
          : tr(
              `Point "${finalRepere.nom}" enregistré avec succès dans Supabase !`,
              `Stop "${finalRepere.nom}" saved successfully to Supabase!`
            ),
      });
      setTimeout(() => setActionFeedback(null), 4000);
    } catch (err: any) {
      setSubmitError(`Erreur inattendue : ${err.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Pick-up points file select & processing
  const handleRepereFileSelect = async (file: File) => {
    try {
      setImportError(null);
      setImportFileName(file.name);
      const matrix = await parseFileToMatrix(file);
      if (matrix.length < 2) {
        setImportError('Le fichier semble vide ou ne contient aucune ligne de données.');
        return;
      }
      const result = processRepereImportMatrix(matrix, reperes);
      setImportParsedItems(result.items);
      setImportStats({
        created: result.createdCount,
        updated: result.updatedCount,
        invalid: result.invalidCount,
      });
    } catch (err: any) {
      setImportError(`Erreur de lecture du fichier : ${err.message}`);
    }
  };

  // Pick-up points text paste analysis
  const handleRepereTextAnalyze = () => {
    if (!importText.trim()) return;
    setImportError(null);
    const matrix = parseTextToMatrix(importText);
    if (matrix.length < 2) {
      setImportError('Veuillez fournir un en-tête et au moins une ligne de données.');
      return;
    }
    const result = processRepereImportMatrix(matrix, reperes);
    setImportParsedItems(result.items);
    setImportStats({
      created: result.createdCount,
      updated: result.updatedCount,
      invalid: result.invalidCount,
    });
  };

  const handleResetImport = () => {
    setImportParsedItems(null);
    setImportStats(null);
    setImportFileName('');
    setImportText('');
    setImportFilterStatus('all');
    setImportError(null);
  };

  // Confirm and persist imported points to Supabase
  const handleConfirmExecuteImport = async () => {
    if (!importParsedItems || importParsedItems.length === 0) return;

    const validItems = importParsedItems.filter((item) => item.status !== 'invalide');
    if (validItems.length === 0) {
      setImportError('Aucune ligne valide à importer.');
      return;
    }
    setImportError(null);

    setIsImportingToSupabase(true);
    try {
      const existingByName = new Map(reperes.map((r) => [r.nom.trim().toLowerCase(), r]));

      const reperesToUpsert: Repere[] = validItems
        .map((item, idx) => {
          const existing = existingByName.get(item.nom.trim().toLowerCase());
          if (existing) {
            // Non-admin imports must never alter frozen/permanent stops
            if (isRepereFige(existing) && role !== 'admin') {
              return null;
            }
            return {
              ...existing,
              commune: item.commune,
              wilaya: item.wilaya,
              daira: item.daira,
              region: item.region,
              adresse: item.adresse,
              gps: item.gps,
              capaciteAttente: item.capaciteAttente,
              rayonMarcheM: item.rayonMarcheM,
              type: item.type as any,
            };
          } else {
          return {
            id: `rep-imp-${Date.now()}-${idx}`,
            nom: item.nom,
            adresse: item.adresse,
            wilaya: item.wilaya,
            daira: item.daira,
            commune: item.commune,
            region: item.region,
            gps: item.gps,
            rayonMarcheM: item.rayonMarcheM || 700,
            type: (item.type as any) || 'arret_bus',
            capaciteAttente: item.capaciteAttente || 50,
            voieSecurisee: true,
            verrouille: false,
            actif: true,
            origine: 'manuel',
            statut: 'valide',
            localisationAuto: false,
            effectifRattache: 0,
          };
          }
        })
        .filter((r): r is Repere => r !== null);

      // Direct Batch Upsert into Supabase
      const sbResult = await batchUpsertReperesInSupabase(reperesToUpsert);
      if (!sbResult.success) {
        setImportError(`Échec de l'import Supabase : ${sbResult.error || 'Erreur API'}. Modification annulée.`);
        setIsImportingToSupabase(false);
        return;
      }

      // Merge into local application state
      const updatedMap = new Map(reperes.map((r) => [r.nom.trim().toLowerCase(), r]));
      for (const rep of reperesToUpsert) {
        updatedMap.set(rep.nom.trim().toLowerCase(), rep);
      }
      const finalReperes = Array.from(updatedMap.values());
      onSaveReperes(finalReperes, { skipRemoteSync: true });

      onLogAudit(
        'IMPORT_REPERES_MASSE',
        'Points de ramassage / Supabase',
        `${reperesToUpsert.length} points importés (${importStats?.created || 0} créations, ${importStats?.updated || 0} mises à jour). ${sbResult.count} enregistrements Supabase confirmés.`
      );

      setActionFeedback({
        type: 'success',
        message: `${reperesToUpsert.length} point(s) de ramassage importé(s) avec succès et synchronisé(s) dans Supabase !`,
      });
      setTimeout(() => setActionFeedback(null), 4000);

      setIsImportModalOpen(false);
      handleResetImport();
    } catch (err: any) {
      setImportError(`Erreur lors de l'import Supabase : ${err.message}`);
    } finally {
      setIsImportingToSupabase(false);
    }
  };

  // Non-blocking in-app deletion modal for Repères (iframe safe)
  const [deleteRepereModal, setDeleteRepereModal] = useState<{
    isOpen: boolean;
    type: 'single' | 'bulk';
    repere?: Repere;
    count?: number;
    frozenCount?: number;
    assignedCount?: number;
    isFrozenAdminOverride?: boolean;
  } | null>(null);
  const [isDeletingRepere, setIsDeletingRepere] = useState(false);
  const [deleteRepereError, setDeleteRepereError] = useState<string | null>(null);
  const [frozenDeleteConfirmed, setFrozenDeleteConfirmed] = useState(false);
  const [isSyncingSql, setIsSyncingSql] = useState(false);

  const handleSyncAllReperesToSql = async () => {
    if (role === 'lecteur' || isSyncingSql) return;
    setIsSyncingSql(true);
    try {
      const pushRes = await batchUpsertReperesInSupabase(reperes);
      if (!pushRes.success) {
        setActionFeedback({
          type: 'error',
          message: tr(
            `Échec de l’actualisation de la base SQL : ${pushRes.error || 'Erreur réseau Supabase'}.`,
            `SQL database update failed: ${pushRes.error || 'Supabase network error'}.`
          ),
        });
        setTimeout(() => setActionFeedback(null), 5500);
        return;
      }

      // Reload authoritative SQL list so all newly created stops obtain their canonical rep-sb-<id>
      const freshSqlReperes = await fetchPointsRamassageFromSupabase();
      const counts = new Map<string, number>();
      employees.forEach((emp) => {
        if (emp.actif && emp.modeRamassage !== 'domicile' && emp.repereId) {
          counts.set(emp.repereId, (counts.get(emp.repereId) || 0) + 1);
        }
      });
      const syncedReperes = freshSqlReperes.map((r) => ({
        ...r,
        effectifRattache: counts.get(r.id) ?? 0,
      }));

      onSaveReperes(syncedReperes, { skipRemoteSync: true });
      onLogAudit(
        'ACTUALISATION_SQL_REPERES',
        'points_ramassage',
        `Base SQL actualisée avec les données de l’application : ${pushRes.updatedCount ?? 0} point(s) mis à jour, ${pushRes.insertedCount ?? 0} nouveau(x) ajouté(s), ${syncedReperes.length} point(s) actifs en base.`
      );
      setActionFeedback({
        type: 'success',
        message: tr(
          `Base SQL actualisée avec succès : ${pushRes.updatedCount ?? 0} point(s) mis à jour, ${pushRes.insertedCount ?? 0} ajouté(s) (${syncedReperes.length} points synchronisés).`,
          `SQL database updated: ${pushRes.updatedCount ?? 0} stop(s) updated, ${pushRes.insertedCount ?? 0} added (${syncedReperes.length} stops synced).`
        ),
      });
      setTimeout(() => setActionFeedback(null), 5000);
    } catch (err: any) {
      setActionFeedback({
        type: 'error',
        message: tr(
          `Erreur lors de la synchronisation SQL : ${err?.message || 'Erreur inattendue'}`,
          `Error during SQL sync: ${err?.message || 'Unexpected error'}`
        ),
      });
      setTimeout(() => setActionFeedback(null), 5500);
    } finally {
      setIsSyncingSql(false);
    }
  };

  const handleOpenDeleteRepereModal = (rep: Repere) => {
    const fige = isRepereFige(rep);
    if (fige && role !== 'admin') {
      setActionFeedback({
        type: 'error',
        message: tr(
          `Suppression SQL interdite : le point "${rep.nom}" est figé dans la base SQL. Seul un Administrateur peut le supprimer après confirmation.`,
          `SQL deletion forbidden: stop "${rep.nom}" is frozen in the SQL database. Only an Administrator can delete it after confirmation.`
        ),
      });
      setTimeout(() => setActionFeedback(null), 5000);
      return;
    }
    const assignedCount = employees.filter((e) => e.repereId === rep.id).length;
    setDeleteRepereError(null);
    setFrozenDeleteConfirmed(false);
    setDeleteRepereModal({
      isOpen: true,
      type: 'single',
      repere: rep,
      assignedCount,
      isFrozenAdminOverride: fige && role === 'admin',
    });
  };

  const handleOpenBulkDeleteReperesModal = () => {
    if (selectedRepereIds.size === 0) return;
    const selectedList = reperes.filter((r) => selectedRepereIds.has(r.id));
    const frozenList = selectedList.filter((r) => isRepereFige(r));
    if (frozenList.length > 0 && role !== 'admin') {
      setActionFeedback({
        type: 'error',
        message: tr(
          `Suppression SQL bloquée : ${frozenList.length} point(s) sélectionné(s) sont figés dans la base SQL. Seul un Administrateur peut les supprimer après confirmation.`,
          `SQL deletion blocked: ${frozenList.length} selected stop(s) are frozen in the SQL database. Only an Administrator can delete them after confirmation.`
        ),
      });
      setTimeout(() => setActionFeedback(null), 5000);
      return;
    }
    const assignedCount = employees.filter(
      (e) => e.repereId && selectedRepereIds.has(e.repereId)
    ).length;
    setDeleteRepereError(null);
    setFrozenDeleteConfirmed(false);
    setDeleteRepereModal({
      isOpen: true,
      type: 'bulk',
      count: selectedRepereIds.size,
      frozenCount: frozenList.length,
      assignedCount,
      isFrozenAdminOverride: frozenList.length > 0 && role === 'admin',
    });
  };

  const handleConfirmExecuteDeleteRepere = async () => {
    if (!deleteRepereModal) return;
    if (deleteRepereModal.isFrozenAdminOverride && !frozenDeleteConfirmed) {
      setDeleteRepereError(
        tr(
          'Veuillez cocher la case de confirmation Administrateur avant de supprimer définitivement un point figé.',
          'Please check the Administrator confirmation box before permanently deleting a frozen stop.'
        )
      );
      return;
    }

    setIsDeletingRepere(true);
    setDeleteRepereError(null);

    try {
      if (deleteRepereModal.type === 'single' && deleteRepereModal.repere) {
        const rep = deleteRepereModal.repere;
        const fige = isRepereFige(rep);
        const allowAdminOverride = Boolean(fige && role === 'admin' && deleteRepereModal.isFrozenAdminOverride);

        if (fige && !allowAdminOverride) {
          setDeleteRepereError(
            tr(
              'Point figé dans la base SQL : suppression réservée à l’Administrateur après confirmation.',
              'Frozen SQL stop: deletion restricted to Administrator after confirmation.'
            )
          );
          setIsDeletingRepere(false);
          return;
        }
        const assignedCount = deleteRepereModal.assignedCount || 0;
        const res = await deleteRepereInSupabase(rep, { adminOverrideConfirmed: allowAdminOverride });
        if (!res.success) {
          setDeleteRepereError(`Échec de la suppression dans Supabase : ${res.error || 'Erreur réseau'}`);
          setIsDeletingRepere(false);
          return;
        }

        const updatedReperes = reperes.filter((r) => r.id !== rep.id);
        onSaveReperes(updatedReperes, { skipRemoteSync: true });

        if (mapEditingRepere?.id === rep.id) {
          handleCancelMapReposition();
        }

        if (assignedCount > 0) {
          await detachEmployeesFromReperesInSupabase([rep.id]);
          const updatedEmployees = employees.map((emp) => {
            if (emp.repereId === rep.id) {
              return { ...emp, repereId: undefined, modeRamassage: 'domicile' as const };
            }
            return emp;
          });
          onSaveEmployees(updatedEmployees, { skipRemoteSync: true });
        }

        if (selectedRepereIds.has(rep.id)) {
          const next = new Set(selectedRepereIds);
          next.delete(rep.id);
          setSelectedRepereIds(next);
        }

        onLogAudit(
          fige ? 'SUPPRESSION_ADMIN_REPERE_FIGE' : 'SUPPRESSION_REPERE',
          rep.id,
          fige
            ? `Dérogation Administrateur confirmée : point figé "${rep.nom}" supprimé de la base SQL (${assignedCount} employés détachés).`
            : `Point de ramassage "${rep.nom}" supprimé de Supabase (${assignedCount} employés détachés).`
        );
        setActionFeedback({
          type: 'success',
          message: fige
            ? tr(
                `Point figé "${rep.nom}" supprimé de la base SQL et employés mis à jour (autorisation Administrateur confirmée).`,
                `Frozen stop "${rep.nom}" deleted from SQL database and employees updated (Administrator override confirmed).`
              )
            : tr(
                `Point "${rep.nom}" supprimé avec succès de la base SQL Supabase.`,
                `Stop "${rep.nom}" successfully deleted from Supabase SQL database.`
              ),
        });
        setTimeout(() => setActionFeedback(null), 4500);
        setFrozenDeleteConfirmed(false);
        setDeleteRepereModal(null);
      } else if (deleteRepereModal.type === 'bulk') {
        const allowAdminOverride = Boolean(role === 'admin' && deleteRepereModal.isFrozenAdminOverride);
        const toDelete = reperes.filter((r) =>
          selectedRepereIds.has(r.id) && (!isRepereFige(r) || allowAdminOverride)
        );
        const deletedIds = new Set<string>();
        let count = 0;
        let frozenDeletedCount = 0;
        let firstError: string | null = null;
        for (const rep of toDelete) {
          const fige = isRepereFige(rep);
          const res = await deleteRepereInSupabase(rep, {
            adminOverrideConfirmed: Boolean(fige && allowAdminOverride),
          });
          if (res.success) {
            count++;
            if (fige) frozenDeletedCount++;
            deletedIds.add(rep.id);
          } else if (!firstError) {
            firstError = res.error || 'Erreur SQL';
          }
        }

        if (count === 0 && firstError) {
          setDeleteRepereError(`Échec de la suppression dans Supabase : ${firstError}`);
          setIsDeletingRepere(false);
          return;
        }

        const updatedReperes = reperes.filter((r) => !deletedIds.has(r.id));
        onSaveReperes(updatedReperes, { skipRemoteSync: true });

        if (mapEditingRepere && deletedIds.has(mapEditingRepere.id)) {
          handleCancelMapReposition();
        }

        const affectedEmployeesCount = employees.filter(
          (emp) => emp.repereId && deletedIds.has(emp.repereId)
        ).length;
        if (affectedEmployeesCount > 0) {
          await detachEmployeesFromReperesInSupabase(Array.from(deletedIds));
          const updatedEmployees = employees.map((emp) => {
            if (emp.repereId && deletedIds.has(emp.repereId)) {
              return { ...emp, repereId: undefined, modeRamassage: 'domicile' as const };
            }
            return emp;
          });
          onSaveEmployees(updatedEmployees, { skipRemoteSync: true });
        }

        onLogAudit(
          frozenDeletedCount > 0 ? 'SUPPRESSION_ADMIN_MASSE_REPERES_FIGES' : 'SUPPRESSION_MASSE_REPERES',
          'Repères',
          frozenDeletedCount > 0
            ? `Dérogation Administrateur confirmée : ${count} point(s) supprimé(s) de la base SQL dont ${frozenDeletedCount} point(s) figé(s) (${affectedEmployeesCount} employés détachés).`
            : `${count} points de ramassage supprimés de Supabase (${affectedEmployeesCount} employés détachés).`
        );
        setSelectedRepereIds(new Set());
        setActionFeedback({
          type: 'success',
          message:
            frozenDeletedCount > 0
              ? tr(
                  `${count} point(s) supprimé(s) de la base SQL (dont ${frozenDeletedCount} figé(s), autorisation Administrateur).`,
                  `${count} stop(s) deleted from SQL database (including ${frozenDeletedCount} frozen, Administrator override).`
                )
              : tr(
                  `${count} points de ramassage supprimés avec succès de la base SQL Supabase.`,
                  `${count} pickup stops successfully deleted from Supabase SQL database.`
                ),
        });
        setTimeout(() => setActionFeedback(null), 4500);
        setFrozenDeleteConfirmed(false);
        setDeleteRepereModal(null);
      }
    } catch (err: any) {
      setDeleteRepereError(`Erreur: ${err.message || 'Erreur inattendue'}`);
    } finally {
      setIsDeletingRepere(false);
    }
  };

  // Bulk lock / unlock repères (unlocking frozen stops requires Admin + confirmation)
  const handleBulkLockReperes = async (lock: boolean, bypassAdminConfirm = false) => {
    if (selectedRepereIds.size === 0) return;

    const selectedList = reperes.filter((r) => selectedRepereIds.has(r.id));
    if (!lock) {
      const frozenSelected = selectedList.filter((r) => isRepereFige(r));
      if (frozenSelected.length > 0) {
        if (role !== 'admin') {
          setActionFeedback({
            type: 'error',
            message: tr(
              'Action réservée à l’Administrateur : seul un Administrateur peut déverrouiller des points figés après confirmation.',
              'Administrator only: only an Administrator can unlock frozen stops after confirmation.'
            ),
          });
          setTimeout(() => setActionFeedback(null), 4500);
          return;
        }
        if (!bypassAdminConfirm) {
          setAdminConfirmModal({ action: 'unlock_bulk', count: frozenSelected.length });
          return;
        }
      }
    }

    const count = selectedRepereIds.size;
    const updated = reperes.map((r) =>
      selectedRepereIds.has(r.id) ? { ...r, verrouille: lock, statut: 'valide' as const } : r
    );
    const changedList = updated.filter((r) => selectedRepereIds.has(r.id));

    const sbRes = await batchUpsertReperesInSupabase(changedList);
    if (!sbRes.success) {
      setActionFeedback({
        type: 'error',
        message: `Échec de sauvegarde dans Supabase : ${sbRes.error || 'Erreur API'}. Modification annulée.`,
      });
      setTimeout(() => setActionFeedback(null), 4500);
      return;
    }

    onSaveReperes(updated, { skipRemoteSync: true });

    onLogAudit(
      lock ? 'VERROUILLAGE_MASSE_REPERES' : 'DEVERROUILLAGE_MASSE_ADMIN_REPERES',
      'Repères',
      `${count} points ${lock ? 'verrouillés' : 'déverrouillés (confirmation Administrateur)'} et sauvegardés dans Supabase.`
    );
    setActionFeedback({
      type: 'success',
      message: `${count} point(s) de ramassage ${lock ? 'verrouillé(s)' : 'déverrouillé(s)'} et sauvegardé(s) dans Supabase.`,
    });
    setTimeout(() => setActionFeedback(null), 3500);
    setSelectedRepereIds(new Set());
  };

  // Toggle single lock (unlocking a frozen/permanent stop requires Admin + confirmation)
  const handleToggleLock = async (repereId: string, bypassAdminConfirm = false) => {
    const target = reperes.find((r) => r.id === repereId);
    if (!target) return;
    const nextLocked = !target.verrouille;

    if (!nextLocked && isRepereFige(target)) {
      if (role !== 'admin') {
        setActionFeedback({
          type: 'error',
          message: tr(
            `Le point "${target.nom}" est figé dans la base. Seul un Administrateur peut le déverrouiller après confirmation.`,
            `Stop "${target.nom}" is frozen in the database. Only an Administrator can unlock it after confirmation.`
          ),
        });
        setTimeout(() => setActionFeedback(null), 4500);
        return;
      }
      if (!bypassAdminConfirm) {
        setAdminConfirmModal({ action: 'unlock_single', repere: target });
        return;
      }
    }

    const updatedRepere = {
      ...target,
      verrouille: nextLocked,
      estPermanent: nextLocked,
      statut: 'valide' as const,
    };
    const updated = reperes.map((r) => (r.id === repereId ? updatedRepere : r));

    const sbRes = await updateRepereInSupabase(updatedRepere, target.nom);
    if (!sbRes.success) {
      if (isNetworkOfflineError(sbRes.error) && onEnqueueOffline) {
        onEnqueueOffline('repere_update', { repere: updatedRepere, previousNom: target.nom }, {
          entityId: updatedRepere.id,
          entityLabel: `Repère "${updatedRepere.nom}"`,
          baseVersion: target.version,
          baseUpdatedAt: target.updatedAt,
          baseSnapshot: target,
        });
        onSaveReperes(updated, { skipRemoteSync: true });
        setActionFeedback({
          type: 'success',
          message: `Statut du point "${target.nom}" mis en file hors ligne.`,
        });
        setTimeout(() => setActionFeedback(null), 3500);
        return;
      }
      setActionFeedback({
        type: 'error',
        message: `Échec de mise à jour Supabase : ${sbRes.error || 'Erreur API'}. Modification annulée.`,
      });
      setTimeout(() => setActionFeedback(null), 4500);
      return;
    }

    onSaveReperes(updated, { skipRemoteSync: true });

    onLogAudit(
      nextLocked ? 'VERROUILLAGE_REPERE' : 'DEVERROUILLAGE_ADMIN_REPERE_FIGE',
      repereId,
      `Point "${target.nom}" ${nextLocked ? 'verrouillé' : 'déverrouillé avec autorisation Administrateur'} et sauvegardé dans Supabase.`
    );
    setActionFeedback({
      type: 'success',
      message: `Point "${target.nom}" ${nextLocked ? 'verrouillé' : 'déverrouillé'} et sauvegardé dans Supabase.`,
    });
    setTimeout(() => setActionFeedback(null), 3000);
  };

  // Run Clustering with configurable rules: min employees per stop & max walking distance (700 m default)
  const handleTriggerClustering = () => {
    const effectiveRules = commitDraftClusteringInputs();
    const res = performSpatialClustering(employees, reperes, effectiveRules);

    const empMap = new Map(employees.map((e) => [e.id, { ...e }]));
    res.employesAssignes.forEach((a) => {
      if (empMap.has(a.employeeId)) {
        const emp = empMap.get(a.employeeId)!;
        emp.modeRamassage = a.modeRamassage;
        emp.repereId = a.modeRamassage === 'domicile' ? undefined : a.repereId;
      }
    });

    onSaveEmployees(Array.from(empMap.values()));
    onSaveReperes(res.reperesMisAJour);
    setClusteringReport(res.rapport);
    setIsClusteringModalOpen(true);

    onLogAudit(
      'REGROUPEMENT_SPATIAL',
      'Repères',
      `Clustering exécuté (règles: ≥ ${res.rapport.minEmployesApplique} emp., marche ≤ ${res.rapport.rayonMarcheAppliqueM} m): ${res.rapport.nombreReperesCrees} nouveaux repères, ${res.rapport.nombreEmployesRattaches} rattachés (max ${res.rapport.distanceMarcheMaxM} m), ${res.rapport.nombreEmployesIsoles} isolés à domicile.`
    );
  };

  // Compute headcount by shift per repère for selected date (EF-97)
  const repereShiftStats = filteredReperes.map((rep) => {
    const assignedEmps = employees.filter((e) => e.actif && e.repereId === rep.id);
    const counts: Record<ShiftType, number> = { NUIT: 0, JOUR: 0, SOIR: 0, REPOS: 0 };

    assignedEmps.forEach((emp) => {
      const shift = getGroupShift(emp.groupeId, selectedDate);
      counts[shift]++;
    });

    return {
      repere: rep,
      totalRattache: assignedEmps.length,
      nuit: counts.NUIT,
      jour: counts.JOUR,
      soir: counts.SOIR,
      repos: counts.REPOS,
    };
  });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Action feedback */}
      {actionFeedback && (
        <div
          className={`p-3 rounded-lg text-xs font-semibold flex items-center justify-between shadow-sm animate-fade-in ${
            actionFeedback.type === 'success'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {actionFeedback.type === 'success' ? (
              <CheckCircle className="w-4 h-4 text-emerald-600" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600" />
            )}
            <span>{actionFeedback.message}</span>
          </div>
          <button onClick={() => setActionFeedback(null)} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">
            <span>{tr('Points de Rassemblement & Aménagement', 'Pickup Stops & Spatial Clustering')}</span>
            <span aria-hidden="true">·</span>
            <span>{reperes.length} {tr('Points Enregistrés', 'Registered Stops')}</span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight mt-0.5">
            {tr('Gestion des Repères & Points de Ramassage', 'Stops & Pickup Points Management')}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {role !== 'lecteur' && (
            <>
              <button
                onClick={handleStartMapCreateMode}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
                title={tr(
                  'Cliquer directement sur la carte pour créer, nommer et figer un nouveau point en base SQL',
                  'Click directly on the map to create, name and freeze a new stop in SQL'
                )}
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>{tr('Ajouter sur la carte', 'Add on Map')}</span>
              </button>

              <button
                onClick={handleOpenCreateRepere}
                className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{tr('Nouveau point', 'New Stop')}</span>
              </button>

              <button
                onClick={() => setIsImportModalOpen(true)}
                className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{tr('Importer', 'Import')}</span>
              </button>

              <button
                onClick={handleTriggerClustering}
                title={tr(
                  `Regrouper selon les règles actives : ≥ ${clusteringRules.minEmployesParRepere} employé(s) et marche ≤ ${clusteringRules.rayonMarcheM} m`,
                  `Cluster using active rules: ≥ ${clusteringRules.minEmployesParRepere} employee(s) and walk ≤ ${clusteringRules.rayonMarcheM} m`
                )}
                className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{tr('Regroupement auto', 'Auto Clustering')}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleSyncAllReperesToSql()}
                disabled={isSyncingSql}
                title={tr(
                  'Actualiser et synchroniser la base SQL Supabase avec les points de ramassage saisis ou modifiés dans l’application',
                  'Update and synchronize Supabase SQL database with pickup points created or modified in the app'
                )}
                className="px-3 py-1.5 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer disabled:opacity-60"
              >
                {isSyncingSql ? (
                  <RotateCw className="w-3.5 h-3.5 animate-spin text-blue-600" />
                ) : (
                  <Database className="w-3.5 h-3.5 text-blue-600" />
                )}
                <span>
                  {isSyncingSql
                    ? tr('Actualisation SQL...', 'Updating SQL...')
                    : tr('Actualiser base SQL', 'Update SQL DB')}
                </span>
              </button>
            </>
          )}

          <div className="flex items-center p-1 bg-slate-100 rounded-lg border border-slate-200">
            <button
              onClick={() => setViewTab('liste')}
              className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                viewTab === 'liste' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              {tr('Liste', 'List')}
            </button>
            <button
              onClick={() => setViewTab('carte')}
              className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                viewTab === 'carte' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              {tr('Carte', 'Map')}
            </button>
            <button
              onClick={() => setViewTab('effectifs_shift')}
              className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                viewTab === 'effectifs_shift' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              {tr('Effectifs par shift', 'Headcount by Shift')}
            </button>
          </div>
        </div>
      </div>

      {/* Rules Configuration Ribbon (EF-95, EF-96, EF-98) */}
      <div className="bg-slate-900 text-white p-4 rounded-xl text-xs shadow-sm border border-slate-800 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-rose-600 flex items-center justify-center shrink-0">
              <Compass className="w-4 h-4 text-white" />
            </div>
            <div>
              <strong className="block font-semibold text-sm">
                {tr('Règles de Regroupement vers un Point de Repère', 'Pickup Stop Clustering Rules')}
              </strong>
              <span className="text-slate-300 text-[11px]">
                {tr(
                  `Au moins ${clusteringRules.minEmployesParRepere} employé${clusteringRules.minEmployesParRepere > 1 ? 's' : ''} par repère et distance maximale de marche à pied fixée à ${clusteringRules.rayonMarcheM} m (700 m par défaut). Tout salarié isolé est ramassé à domicile (EF-96).`,
                  `At least ${clusteringRules.minEmployesParRepere} employee${clusteringRules.minEmployesParRepere > 1 ? 's' : ''} per stop and max walking distance set to ${clusteringRules.rayonMarcheM} m (700 m default). Isolated workers are picked up at home (EF-96).`
                )}
              </span>
            </div>
          </div>

          {role === 'lecteur' && (
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300 shrink-0">
              <div className="px-2.5 py-1 rounded-md bg-slate-800 border border-slate-700">
                {tr('Marche max :', 'Max walk:')}{' '}
                <strong className="text-white font-mono">{clusteringRules.rayonMarcheM} m</strong>
              </div>
              <div className="px-2.5 py-1 rounded-md bg-slate-800 border border-slate-700">
                {tr('Min. employés :', 'Min. employees:')}{' '}
                <strong className="text-emerald-400 font-mono">
                  {clusteringRules.minEmployesParRepere} {tr('salarié(s)', 'employee(s)')}
                </strong>
              </div>
            </div>
          )}
        </div>

        {role !== 'lecteur' && (
          <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              {/* Walking Distance Control (default 700 m) */}
              <div className="flex flex-wrap items-center gap-2 bg-slate-800/90 border border-slate-700 rounded-lg px-2.5 py-1.5">
                <label
                  htmlFor="clustering-walk-radius"
                  className="text-[11px] font-semibold text-slate-300 whitespace-nowrap"
                >
                  {tr('Distance max marche :', 'Max walking distance:')}
                </label>
                <div className="flex items-center gap-1">
                  <input
                    id="clustering-walk-radius"
                    type="number"
                    min={MIN_WALKING_RADIUS_M}
                    max={MAX_WALKING_RADIUS_M}
                    step={50}
                    value={walkRadiusInput}
                    onChange={(e) => setWalkRadiusInput(e.target.value)}
                    onBlur={commitDraftClusteringInputs}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitDraftClusteringInputs();
                      }
                    }}
                    className="w-20 px-2 py-1 text-xs font-mono font-bold text-white bg-slate-900 border border-slate-600 rounded focus:outline-none focus:border-rose-400 text-right"
                  />
                  <span className="text-[11px] font-mono text-slate-400">m</span>
                </div>
                <div className="flex items-center gap-1 pl-1 border-l border-slate-700">
                  {[500, 700, 1000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => updateClusteringRules({ rayonMarcheM: preset })}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold transition-colors cursor-pointer ${
                        clusteringRules.rayonMarcheM === preset
                          ? 'bg-rose-600 text-white'
                          : 'bg-slate-900 text-slate-300 hover:bg-slate-700'
                      }`}
                      title={
                        preset === DEFAULT_WALKING_RADIUS_M
                          ? tr('Valeur par défaut : 700 m', 'Default value: 700 m')
                          : `${preset} m`
                      }
                    >
                      {preset}m{preset === DEFAULT_WALKING_RADIUS_M ? ' ★' : ''}
                    </button>
                  ))}
                </div>
              </div>

              {/* Minimum Employees per Repère Control */}
              <div className="flex items-center gap-2 bg-slate-800/90 border border-slate-700 rounded-lg px-2.5 py-1.5">
                <label
                  htmlFor="clustering-min-employees"
                  className="text-[11px] font-semibold text-slate-300 whitespace-nowrap"
                >
                  {tr('Min. employés / repère :', 'Min. employees / stop:')}
                </label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      updateClusteringRules({
                        minEmployesParRepere: Math.max(
                          MIN_EMPLOYEES_THRESHOLD,
                          clusteringRules.minEmployesParRepere - 1
                        ),
                      })
                    }
                    className="w-6 h-6 rounded bg-slate-900 hover:bg-slate-700 border border-slate-600 text-white font-bold flex items-center justify-center cursor-pointer"
                    aria-label={tr('Diminuer le minimum d’employés', 'Decrease minimum employees')}
                  >
                    −
                  </button>
                  <input
                    id="clustering-min-employees"
                    type="number"
                    min={MIN_EMPLOYEES_THRESHOLD}
                    max={MAX_EMPLOYEES_THRESHOLD}
                    step={1}
                    value={minEmployeesInput}
                    onChange={(e) => setMinEmployeesInput(e.target.value)}
                    onBlur={commitDraftClusteringInputs}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitDraftClusteringInputs();
                      }
                    }}
                    className="w-14 px-2 py-1 text-xs font-mono font-bold text-emerald-400 bg-slate-900 border border-slate-600 rounded focus:outline-none focus:border-emerald-400 text-center"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      updateClusteringRules({
                        minEmployesParRepere: Math.min(
                          MAX_EMPLOYEES_THRESHOLD,
                          clusteringRules.minEmployesParRepere + 1
                        ),
                      })
                    }
                    className="w-6 h-6 rounded bg-slate-900 hover:bg-slate-700 border border-slate-600 text-white font-bold flex items-center justify-center cursor-pointer"
                    aria-label={tr('Augmenter le minimum d’employés', 'Increase minimum employees')}
                  >
                    +
                  </button>
                </div>
              </div>

              {/* Lock Existing Frozen Stops Toggle */}
              <label className="flex items-center gap-1.5 text-[11px] text-slate-200 cursor-pointer select-none px-2 py-1.5 rounded-lg bg-slate-800/60 border border-slate-700/80">
                <input
                  type="checkbox"
                  checked={clusteringRules.lockExisting}
                  onChange={(e) => updateClusteringRules({ lockExisting: e.target.checked })}
                  className="rounded border-slate-500 text-rose-600 focus:ring-rose-500 w-3.5 h-3.5"
                />
                <Lock className="w-3 h-3 text-blue-400" />
                <span>{tr('Conserver les repères figés', 'Keep frozen stops')}</span>
              </label>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {!isDefaultClusteringRules && (
                <button
                  type="button"
                  onClick={resetClusteringRulesToDefault}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                  title={tr(
                    'Revenir aux valeurs par défaut (700 m · 2 employés)',
                    'Reset to defaults (700 m · 2 employees)'
                  )}
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{tr('Défaut (700m / 2)', 'Default (700m / 2)')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleTriggerClustering}
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
              >
                <Play className="w-3 h-3 fill-current" />
                <span>{tr('Appliquer & Regrouper', 'Apply & Cluster')}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Designated Per-Line Circuit Departure Point(s) Banner */}
      {designatedDepartReperes.length > 0 && (
        <div
          data-testid="banner-depart-circuit"
          className="bg-emerald-50 border border-emerald-300 rounded-xl p-3 text-xs shadow-xs transition-all space-y-2.5"
        >
          {/* Header Row: Title, Counter Badge, Show/Hide Toggle Button, and Reset All Button */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-2xs">
                <Flag className="w-4 h-4" />
              </div>
              <div className="flex items-center gap-2 flex-wrap min-w-0">
                <span className="font-bold text-emerald-950 text-xs sm:text-sm">
                  {tr(
                    'Départ(s) de ligne dédiée (Aller) / Terminus (Retour)',
                    'Dedicated line origin(s) (Inbound) / Terminus (Outbound)'
                  )}
                </span>
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-200 text-emerald-900 border border-emerald-300">
                  {designatedDepartReperes.length}{' '}
                  {designatedDepartReperes.length > 1
                    ? tr('points configurés', 'configured stops')
                    : tr('point configuré', 'configured stop')}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="btn-toggle-depart-circuit-list"
                onClick={toggleDepartListExpanded}
                className="px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-white hover:bg-emerald-100 text-emerald-900 font-semibold text-[11px] inline-flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                title={
                  isDepartListExpanded
                    ? tr('Masquer la liste des arrêts', 'Hide stops list')
                    : tr('Afficher la liste des arrêts', 'Show stops list')
                }
              >
                {isDepartListExpanded ? (
                  <>
                    <ChevronUp className="w-3.5 h-3.5 text-emerald-700" />
                    <span>{tr('Masquer la liste', 'Hide list')}</span>
                  </>
                ) : (
                  <>
                    <ChevronDown className="w-3.5 h-3.5 text-emerald-700" />
                    <span>
                      {tr(
                        `Afficher la liste (${designatedDepartReperes.length})`,
                        `Show list (${designatedDepartReperes.length})`
                      )}
                    </span>
                  </>
                )}
              </button>

              {role !== 'lecteur' && (
                <button
                  type="button"
                  data-testid="btn-clear-depart-circuit"
                  onClick={() => void handleClearAllDepartCircuits()}
                  className="px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-white hover:bg-emerald-100 text-emerald-900 font-semibold text-[11px] inline-flex items-center gap-1 transition-colors cursor-pointer shadow-2xs"
                >
                  <RotateCcw className="w-3 h-3 text-emerald-700" />
                  <span>{tr('Tout réinitialiser (Tosyali seul)', 'Reset all (Tosyali only)')}</span>
                </button>
              )}
            </div>
          </div>

          {/* Collapsed State: Sleek compact preview bar to reduce window height */}
          {!isDepartListExpanded && (
            <div className="flex items-center justify-between text-[11px] text-emerald-800 bg-emerald-100/60 rounded-lg px-2.5 py-1.5 border border-emerald-200/80">
              <div className="flex items-center gap-1.5 truncate">
                <span className="font-semibold text-emerald-950 shrink-0">
                  {tr('Aperçu :', 'Preview:')}
                </span>
                <span className="truncate">
                  {designatedDepartReperes
                    .slice(0, 3)
                    .map((d) => d.nom)
                    .join(' · ')}
                  {designatedDepartReperes.length > 3 && (
                    <span className="font-semibold ml-1 text-emerald-950">
                      +{designatedDepartReperes.length - 3} {tr('autres...', 'more...')}
                    </span>
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={toggleDepartListExpanded}
                className="text-[11px] font-semibold text-emerald-800 hover:text-emerald-950 underline underline-offset-2 ml-2 shrink-0 cursor-pointer"
              >
                {tr('Déplier', 'Expand')}
              </button>
            </div>
          )}

          {/* Expanded State: Full scrollable badges list with search and individual removal */}
          {isDepartListExpanded && (
            <div className="space-y-2 pt-1 border-t border-emerald-200/80">
              {designatedDepartReperes.length > 6 && (
                <div className="flex items-center justify-between gap-2">
                  <div className="relative flex-1 max-w-xs">
                    <Search className="w-3.5 h-3.5 text-emerald-600 absolute left-2.5 top-2" />
                    <input
                      type="text"
                      value={departSearchQuery}
                      onChange={(e) => setDepartSearchQuery(e.target.value)}
                      placeholder={tr(
                        `Filtrer parmi les ${designatedDepartReperes.length} arrêts...`,
                        `Filter among ${designatedDepartReperes.length} stops...`
                      )}
                      className="w-full pl-8 pr-2.5 py-1 text-[11px] bg-white border border-emerald-300 rounded-lg text-emerald-950 placeholder:text-emerald-600/60 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                  </div>
                  {departSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setDepartSearchQuery('')}
                      className="text-[10px] text-emerald-700 hover:text-emerald-950 underline cursor-pointer shrink-0"
                    >
                      {tr('Effacer filtre', 'Clear filter')}
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1.5 max-h-56 overflow-y-auto pr-1">
                {filteredDesignatedDepartReperes.map((dep) => (
                  <span
                    key={dep.id}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600 text-white font-medium text-[11px] shadow-2xs group"
                  >
                    <span>{dep.nom}</span>
                    <span className="font-mono text-[10px] opacity-85">
                      ({dep.commune} · {dep.gps.lat.toFixed(4)}, {dep.gps.lng.toFixed(4)})
                    </span>
                    {role !== 'lecteur' && (
                      <button
                        type="button"
                        onClick={() => void handleToggleDepartCircuit(dep)}
                        title={tr(
                          `Retirer "${dep.nom}" des départs de ligne`,
                          `Remove "${dep.nom}" from departures`
                        )}
                        className="ml-0.5 p-0.5 rounded hover:bg-emerald-700 text-emerald-200 hover:text-white transition-colors cursor-pointer"
                        aria-label={tr('Retirer', 'Remove')}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                ))}
                {filteredDesignatedDepartReperes.length === 0 && (
                  <span className="text-[11px] text-emerald-800 italic">
                    {tr('Aucun arrêt ne correspond au filtre.', 'No stop matches the filter.')}
                  </span>
                )}
              </div>

              <p className="text-[11px] text-emerald-800">
                {tr(
                  'Chaque point désigné démarre 1 ou plusieurs lignes dédiées convergeant vers TOSYALI ALGÉRIE (et y termine au retour). Les autres bus de la flotte conservent l’optimisation normale vers Tosyali.',
                  'Each designated stop starts 1+ dedicated route(s) converging on TOSYALI ALGERIE (and terminating there on return). Other buses keep standard optimization to Tosyali.'
                )}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Filters bar */}
      <div className="bg-white rounded-xl p-3.5 border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchRepere}
              onChange={(e) => setSearchRepere(e.target.value)}
              placeholder={tr('Filtrer par nom, adresse, commune...', 'Filter by name, address, municipality...')}
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-slate-500 font-medium">Wilaya:</span>
            <select
              value={filterWilaya}
              onChange={(e) => setFilterWilaya(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none"
            >
              <option value="all">{tr('Toutes les wilayas', 'All wilayas')}</option>
              <option value="Oran">Oran (31)</option>
              <option value="Mostaganem">Mostaganem (27)</option>
              <option value="Mascara">Mascara (29)</option>
              <option value="Relizane">Relizane (48)</option>
              <option value="Sidi Bel Abbès">Sidi Bel Abbès (22)</option>
              <option value="Ain Témouchent">Aïn Témouchent (46)</option>
            </select>

          </div>
        </div>

        <div className="text-slate-500 font-medium shrink-0">
          {tr('Affichage de', 'Showing')} <strong className="text-slate-900">{filteredReperes.length}</strong> {tr('sur', 'of')} {reperes.length} {tr('points', 'stops')}
        </div>
      </div>

      {/* Bulk Action Toolbar if items selected */}
      {selectedRepereIds.size > 0 && role !== 'lecteur' && (
        <div className="bg-slate-900 text-white rounded-lg p-3 flex flex-wrap items-center justify-between gap-3 text-xs shadow-md">
          <div className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-400" />
            <span className="font-semibold">{selectedRepereIds.size} {tr('point(s) sélectionné(s)', 'stop(s) selected')}</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => handleBulkLockReperes(true)}
              className="flex items-center gap-1 px-2.5 py-1 bg-blue-700 hover:bg-blue-600 text-white rounded font-medium text-[11px]"
            >
              <Lock className="w-3 h-3" />
              <span>{tr('Verrouiller', 'Lock')} ({selectedRepereIds.size})</span>
            </button>

            <button
              onClick={() => handleBulkLockReperes(false)}
              className="flex items-center gap-1 px-2.5 py-1 bg-slate-700 hover:bg-slate-600 text-white rounded font-medium text-[11px]"
            >
              <Unlock className="w-3 h-3" />
              <span>{tr('Déverrouiller', 'Unlock')} ({selectedRepereIds.size})</span>
            </button>

            <button
              onClick={handleOpenBulkDeleteReperesModal}
              disabled={isDeletingRepere}
              className="flex items-center gap-1.5 px-3 py-1 bg-rose-600 hover:bg-rose-500 text-white rounded font-semibold text-[11px] shadow-sm ml-1 cursor-pointer disabled:opacity-50"
              title={tr('Supprimer les points sélectionnés', 'Delete selected stops')}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>
                {isDeletingRepere
                  ? tr('Suppression...', 'Deleting...')
                  : `${tr('Supprimer', 'Delete')} (${selectedRepereIds.size})`}
              </span>
            </button>

            <button
              onClick={() => setSelectedRepereIds(new Set())}
              className="text-slate-400 hover:text-white text-[11px] ml-1 underline"
            >
              {tr('Annuler sélection', 'Clear selection')}
            </button>
          </div>
        </div>
      )}

      {/* VIEW 1: Repères Table */}
      {viewTab === 'liste' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
                <tr>
                  {role !== 'lecteur' && (
                    <th className="p-3 w-8">
                      <input
                        type="checkbox"
                        onChange={handleSelectAllReperes}
                        checked={
                          filteredReperes.length > 0 &&
                          selectedRepereIds.size === filteredReperes.length
                        }
                        className="rounded border-slate-300"
                      />
                    </th>
                  )}
                  <th className="p-3">{tr('Nom du Repère', 'Stop Name')}</th>
                  <th className="p-3">{tr('Commune & Région', 'Municipality & Region')}</th>
                  <th className="p-3">{tr('Coordonnées GPS', 'GPS Coordinates')}</th>
                  <th className="p-3">{tr('Rayon Marche', 'Walk Radius')}</th>
                  <th className="p-3">{tr('Effectif Rattaché', 'Assigned Staff')}</th>
                  <th className="p-3">{tr('Origine & Statut', 'Origin & Status')}</th>
                  <th className="p-3 text-center">{tr('Verrouillé', 'Locked')}</th>
                  {role !== 'lecteur' && <th className="p-3 text-right">{tr('Actions', 'Actions')}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredReperes.map((rep) => (
                  <tr key={rep.id} className="hover:bg-slate-50/80 transition-colors">
                    {role !== 'lecteur' && (
                      <td className="p-3">
                        <input
                          type="checkbox"
                          checked={selectedRepereIds.has(rep.id)}
                          onChange={() => handleToggleSelectRepere(rep.id)}
                          className="rounded border-slate-300"
                        />
                      </td>
                    )}
                    <td className="p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-slate-900">{rep.nom}</span>
                        {rep.estDepartCircuit && (
                          <span
                            data-testid={`badge-depart-circuit-${rep.id}`}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-bold"
                          >
                            <Flag className="w-2.5 h-2.5" />
                            <span>{tr('Départ ligne dédiée', 'Dedicated Line Origin')}</span>
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">{rep.adresse}</div>
                    </td>
                    <td className="p-3">
                      <div className="text-slate-800 font-medium">{rep.commune} ({rep.wilaya})</div>
                      <div className="text-[11px] text-slate-500 font-medium">{rep.region}</div>
                    </td>
                    <td className="p-3 font-mono text-slate-700">
                      {rep.gps.lat.toFixed(4)}, {rep.gps.lng.toFixed(4)}
                    </td>
                    <td className="p-3 font-mono">{rep.rayonMarcheM} m</td>
                    <td className="p-3">
                      <span className="font-bold text-blue-700 font-mono text-sm">
                        {rep.effectifRattache || 0}
                      </span>{' '}
                      <span className="text-slate-500">employés</span>
                    </td>
                    <td className="p-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {rep.estPermanent ? (
                          <span
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold bg-purple-100 text-purple-800 rounded"
                            title={tr(
                              'Point figé en base SQL : modification et suppression réservées à l’Administrateur après confirmation',
                              'SQL frozen stop: edit and deletion reserved for Administrator after confirmation'
                            )}
                          >
                            <Lock className="w-2.5 h-2.5" /> {tr('Figé Base SQL', 'SQL Frozen')}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800 rounded">
                            {tr('Nouveau Point', 'New Stop')}
                          </span>
                        )}
                        <span className="px-2 py-0.5 text-[10px] font-semibold bg-slate-100 text-slate-700 rounded capitalize">
                          {rep.origine}
                        </span>
                        {rep.statut === 'valide' ? (
                          <span className="px-2 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800 rounded">
                            Validé
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-800 rounded">
                            À valider
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-3 text-center">
                      <button
                        onClick={() => handleToggleLock(rep.id)}
                        disabled={role === 'lecteur'}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold transition-colors ${
                          rep.verrouille
                            ? 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                        title={
                          rep.verrouille
                            ? role === 'admin'
                              ? tr(
                                  'Point figé : cliquer pour déverrouiller après confirmation Administrateur',
                                  'Frozen stop: click to unlock after Administrator confirmation'
                                )
                              : tr(
                                  'Point figé : seul un Administrateur peut le déverrouiller',
                                  'Frozen stop: only an Administrator can unlock it'
                                )
                            : tr(
                                'Cliquer pour figer (verrouiller) ce point de ramassage',
                                'Click to freeze (lock) this pickup stop'
                              )
                        }
                      >
                        {rep.verrouille ? <Lock className="w-3 h-3 text-blue-600" /> : <Unlock className="w-3 h-3 text-slate-400" />}
                        <span>{rep.verrouille ? tr('Oui', 'Yes') : tr('Non', 'No')}</span>
                      </button>
                    </td>
                    {role !== 'lecteur' && (
                      <td className="p-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            data-testid={`btn-toggle-depart-circuit-${rep.id}`}
                            onClick={() => void handleToggleDepartCircuit(rep)}
                            className={`p-1.5 rounded transition-colors cursor-pointer ${
                              rep.estDepartCircuit
                                ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200 ring-1 ring-emerald-300'
                                : 'text-slate-400 hover:text-emerald-700 hover:bg-emerald-50'
                            }`}
                            title={
                              rep.estDepartCircuit
                                ? tr(
                                    'Retirer ce point des départs de ligne dédiés',
                                    'Remove from dedicated line origins'
                                  )
                                : tr(
                                    'Définir comme départ d’une ligne dédiée (Aller → Tosyali / Retour → ce point)',
                                    'Set as dedicated line origin (Inbound → Tosyali / Outbound → this stop)'
                                  )
                            }
                          >
                            <Flag className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenEditRepere(rep)}
                            className={`p-1.5 rounded transition-colors ${
                              isRepereFige(rep)
                                ? role === 'admin'
                                  ? 'text-amber-600 hover:text-amber-800 hover:bg-amber-50 cursor-pointer'
                                  : 'text-slate-300 cursor-not-allowed'
                                : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer'
                            }`}
                            title={
                              isRepereFige(rep)
                                ? role === 'admin'
                                  ? tr(
                                      'Point figé : modifier avec confirmation Administrateur',
                                      'Frozen stop: edit with Administrator confirmation'
                                    )
                                  : tr(
                                      'Point figé : modification réservée à l’Administrateur',
                                      'Frozen stop: Administrator only'
                                    )
                                : tr('Modifier ce point de ramassage', 'Edit this pickup stop')
                            }
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenDeleteRepereModal(rep)}
                            disabled={isDeletingRepere || (isRepereFige(rep) && role !== 'admin')}
                            className={`p-1.5 rounded transition-colors ${
                              isRepereFige(rep)
                                ? role === 'admin'
                                  ? 'text-amber-600 hover:text-rose-700 hover:bg-rose-50 cursor-pointer disabled:opacity-50'
                                  : 'text-slate-300 cursor-not-allowed'
                                : 'text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer disabled:opacity-50'
                            }`}
                            title={
                              isRepereFige(rep)
                                ? role === 'admin'
                                  ? tr(
                                      'Point figé : supprimer de la base SQL après confirmation Administrateur',
                                      'Frozen stop: delete from SQL database after Administrator confirmation'
                                    )
                                  : tr(
                                      'Point figé : suppression interdite dans la base SQL (réservé à l’Administrateur)',
                                      'Frozen stop: deletion forbidden in SQL database (Administrator only)'
                                    )
                                : tr('Supprimer ce point de ramassage', 'Delete this pickup stop')
                            }
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* VIEW 2: Interactive Map View */}
      {viewTab === 'carte' && (
        <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
            <div>
              <span className="text-slate-800 font-bold block text-sm">
                {tr(
                  'Cartographie des Arrêts de Ramassage & Densité Salariés',
                  'Pickup Stops Map & Employee Density'
                )}
              </span>
              <p className="text-slate-500 text-xs mt-0.5">
                {role !== 'lecteur'
                  ? tr(
                      'Cliquez sur un point de ramassage sur la carte (ou choisissez-le ci-dessous) pour le renommer, le valider comme départ de ligne dédiée (Aller / Retour) ou ajuster sa position.',
                      'Click any pickup stop on the map (or select it below) to rename it, validate it as a dedicated line origin (Round-trip) or adjust its position.'
                    )
                  : tr(
                      `Visualisation des repères avec cercles de marche (${clusteringRules.rayonMarcheM} m) et superposition du clustering des employés.`,
                      `Visualization of pickup stops with ${clusteringRules.rayonMarcheM} m walking circles and employee clustering overlay.`
                    )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {role !== 'lecteur' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      if (isMapCreateMode) {
                        handleCancelMapCreateMode();
                      } else {
                        handleStartMapCreateMode();
                      }
                    }}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 shadow-sm cursor-pointer ${
                      isMapCreateMode
                        ? 'bg-emerald-700 hover:bg-emerald-800 text-white ring-2 ring-emerald-300'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    }`}
                  >
                    {isMapCreateMode ? (
                      <>
                        <X className="w-3.5 h-3.5" />
                        <span>{tr('Quitter le mode ajout', 'Exit Add Mode')}</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-3.5 h-3.5" />
                        <span>{tr('Ajouter un point sur la carte', 'Add Stop on Map')}</span>
                      </>
                    )}
                  </button>

                  <div className="flex items-center gap-1.5">
                    <Move className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    <select
                      aria-label={tr('Sélectionner un point sur la carte', 'Select a stop on the map')}
                      value={mapEditingRepereId || ''}
                      onChange={(e) => {
                        const id = e.target.value;
                        if (!id) {
                          handleCancelMapReposition();
                          return;
                        }
                        const found = filteredReperes.find((r) => r.id === id) || reperes.find((r) => r.id === id);
                        if (found) handleSelectMapRepere(found, true);
                      }}
                      className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:border-rose-500 max-w-[260px]"
                    >
                      <option value="">
                        {tr('Sélectionner / déplacer un point sur la carte…', 'Select / move a stop on the map…')}
                      </option>
                      {filteredReperes.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.estDepartCircuit ? '★ ' : ''}
                          {r.nom} ({r.commune})
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}

              <label className="flex items-center gap-2 cursor-pointer bg-orange-50 px-2.5 py-1.5 rounded-lg border border-orange-200 text-orange-900 font-semibold select-none">
                <input
                  type="checkbox"
                  checked={showHeatmapLayer}
                  onChange={(e) => setShowHeatmapLayer(e.target.checked)}
                  className="rounded border-orange-300 text-orange-600 focus:ring-orange-500 w-3.5 h-3.5"
                />
                <Flame className="w-3.5 h-3.5 text-orange-600" />
                <span>{tr('Carte thermique (D3)', 'Heatmap (D3)')}</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-700 font-semibold select-none">
                <input
                  type="checkbox"
                  checked={showEmployeeDensity}
                  onChange={(e) => setShowEmployeeDensity(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 w-3.5 h-3.5"
                />
                <span>{tr('Clusters Employés', 'Employee Clusters')}</span>
              </label>

              <span className="text-slate-500 font-mono tabular-nums">
                {filteredReperes.length} {tr('repères', 'stops')}
              </span>
            </div>
          </div>

          {/* D3 Heatmap Fine-Tuning Bar */}
          {showHeatmapLayer && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-semibold text-slate-600">
                    {tr('Périmètre :', 'Scope:')}
                  </span>
                  <div className="flex items-center bg-white border border-slate-200 rounded-md p-0.5">
                    <button
                      type="button"
                      onClick={() => setHeatmapScopeMode('all')}
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
                        heatmapScopeMode === 'all'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tr('Tous les salariés', 'All Employees')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setHeatmapScopeMode('around_stops')}
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
                        heatmapScopeMode === 'around_stops'
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tr(
                        `Autour des arrêts (≤ ${clusteringRules.rayonMarcheM} m)`,
                        `Around Stops (≤ ${clusteringRules.rayonMarcheM} m)`
                      )}
                    </button>
                  </div>
                </div>

                <label className="flex items-center gap-2 text-[11px] text-slate-600 font-medium">
                  <span>{tr('Lissage KDE :', 'KDE Radius:')}</span>
                  <input
                    type="range"
                    min={14}
                    max={52}
                    step={2}
                    value={heatmapBandwidth}
                    onChange={(e) => setHeatmapBandwidth(Number(e.target.value))}
                    className="w-24 accent-orange-600 cursor-pointer"
                  />
                  <span className="font-mono tabular-nums text-slate-800 w-9">{heatmapBandwidth}px</span>
                </label>

                <label className="flex items-center gap-2 text-[11px] text-slate-600 font-medium">
                  <span>{tr('Opacité :', 'Opacity:')}</span>
                  <input
                    type="range"
                    min={30}
                    max={90}
                    step={5}
                    value={Math.round(heatmapOpacity * 100)}
                    onChange={(e) => setHeatmapOpacity(Number(e.target.value) / 100)}
                    className="w-20 accent-orange-600 cursor-pointer"
                  />
                  <span className="font-mono tabular-nums text-slate-800 w-9">
                    {Math.round(heatmapOpacity * 100)}%
                  </span>
                </label>
              </div>

              <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                {heatmapScopeMode === 'around_stops' && d3DensityAnalysis
                  ? `${d3DensityAnalysis.employeesWithinStopRadius.toLocaleString('fr-FR')} ${tr('salariés autour des arrêts', 'employees near stops')}`
                  : `${(d3DensityAnalysis?.totalGeolocatedEmployees ?? 0).toLocaleString('fr-FR')} ${tr('salariés analysés', 'employees analyzed')}`}
              </span>
            </div>
          )}

          {/* Interactive Direct Map Creation Panel (Place, Name & Freeze New Pickup Point in SQL) */}
          {isMapCreateMode && role !== 'lecteur' && (
            <form
              onSubmit={handleSaveMapCreatedRepere}
              className="p-4 rounded-xl bg-emerald-50/80 border border-emerald-300 space-y-3 text-xs shadow-sm"
            >
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold text-emerald-950 text-sm">
                      <MapPin className="w-4 h-4 text-emerald-600" />
                      {tr(
                        'Nouveau point de repère directement sur la carte',
                        'New Pickup Point Directly on Map'
                      )}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 border border-emerald-300 text-emerald-900 font-semibold text-[11px]">
                      <Lock className="w-3 h-3 text-emerald-700" />
                      {tr('Enregistré & figé en base SQL', 'Saved & frozen in SQL')}
                    </span>
                  </div>
                  <p className="text-[11px] text-emerald-900/80">
                    {!mapCreateCoords
                      ? tr(
                          'Cliquez n’importe où sur la carte ci-dessous pour placer le marqueur, puis nommez-le et enregistrez-le.',
                          'Click anywhere on the map below to drop the marker, then name and save it.'
                        )
                      : tr(
                          'Vous pouvez encore glisser le marqueur ou cliquer ailleurs sur la carte pour ajuster la position exacte avant de sauvegarder.',
                          'You can still drag the marker or click elsewhere on the map to adjust the exact position before saving.'
                        )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {!mapCreateCoords && (
                    <button
                      type="button"
                      onClick={() => handleMapCreatePickCoords(mapViewCenter)}
                      className="px-3 py-1.5 bg-white hover:bg-emerald-100 text-emerald-900 border border-emerald-300 font-semibold rounded-lg transition-colors cursor-pointer"
                    >
                      {tr('Placer au centre de la carte', 'Place at Map Center')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleCancelMapCreateMode}
                    disabled={isSavingMapCreate}
                    className="px-3 py-1.5 border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {tr('Annuler', 'Cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={
                      !mapCreateCoords ||
                      mapCreateNom.trim().length < 2 ||
                      isSavingMapCreate ||
                      mapCreateGpsValidity?.status === 'invalide'
                    }
                    className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg shadow-sm transition-colors inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    {isSavingMapCreate ? (
                      <>
                        <RotateCw className="w-3.5 h-3.5 animate-spin" />
                        <span>{tr('Enregistrement SQL...', 'Saving SQL...')}</span>
                      </>
                    ) : (
                      <>
                        <Lock className="w-3.5 h-3.5" />
                        <span>{tr('Enregistrer & Figer en SQL', 'Save & Freeze in SQL')}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {mapCreateCoords && (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 pt-2.5 border-t border-emerald-200/80">
                    <div className="lg:col-span-2">
                      <label className="block text-[11px] font-bold text-slate-800 mb-1">
                        {tr('Nom du nouveau point de repère *', 'New Pickup Point Name *')}
                      </label>
                      <input
                        ref={mapCreateNameInputRef}
                        type="text"
                        required
                        value={mapCreateNom}
                        onChange={(e) => {
                          setMapCreateNom(e.target.value);
                          if (mapCreateError) setMapCreateError(null);
                        }}
                        placeholder={tr(
                          'Ex: Arrêt Rond-Point Hai Yasmine',
                          'e.g. Hai Yasmine Roundabout Stop'
                        )}
                        className="w-full px-3 py-1.5 bg-white border border-emerald-300 rounded-lg text-xs text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        {tr('Adresse / Repère visuel', 'Address / Landmark')}
                      </label>
                      <input
                        type="text"
                        value={mapCreateAdresse}
                        onChange={(e) => setMapCreateAdresse(e.target.value)}
                        placeholder={
                          mapCreateDeducedLocation
                            ? `${mapCreateDeducedLocation.commune}, ${mapCreateDeducedLocation.wilaya}`
                            : tr('Quartier / Axe routier', 'Neighborhood / Road')
                        }
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:border-emerald-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        {tr('Type d’arrêt', 'Stop Type')}
                      </label>
                      <select
                        value={mapCreateType}
                        onChange={(e) => setMapCreateType(e.target.value as Repere['type'])}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:border-emerald-500"
                      >
                        <option value="arret_bus">{tr('Arrêt de bus', 'Bus Stop')}</option>
                        <option value="carrefour">{tr('Carrefour / Rond-point', 'Crossroad / Roundabout')}</option>
                        <option value="place_publique">{tr('Place publique', 'Public Square')}</option>
                        <option value="parking">{tr('Parking', 'Parking')}</option>
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          {tr('Rayon (m)', 'Radius (m)')}
                        </label>
                        <input
                          type="number"
                          min={100}
                          max={3000}
                          step={50}
                          value={mapCreateRayonM}
                          onChange={(e) => setMapCreateRayonM(Math.max(100, Number(e.target.value) || 700))}
                          className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900 focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          {tr('Capacité', 'Capacity')}
                        </label>
                        <input
                          type="number"
                          min={5}
                          max={500}
                          step={5}
                          value={mapCreateCapacite}
                          onChange={(e) => setMapCreateCapacite(Math.max(5, Number(e.target.value) || 50))}
                          className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900 focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-emerald-200/70 text-[11px]">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-mono text-slate-800 font-semibold">
                        GPS : {mapCreateCoords.lat.toFixed(6)}, {mapCreateCoords.lng.toFixed(6)}
                      </span>
                      {mapCreateDeducedLocation && (
                        <span className="text-slate-700">
                          <strong>{mapCreateDeducedLocation.commune}</strong> ({mapCreateDeducedLocation.wilaya} · {mapCreateDeducedLocation.region})
                        </span>
                      )}
                      {mapCreateDistanceSiteKm !== null && (
                        <span className="text-slate-600 font-mono">
                          ~{mapCreateDistanceSiteKm} km de Tosyali
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-800 font-semibold">
                        <Users className="w-3 h-3" />
                        {mapCreateNearbyEmployeesCount} {tr(`employé(s) dans ${mapCreateRayonM} m`, `employee(s) within ${mapCreateRayonM} m`)}
                      </span>
                      {mapCreateGpsValidity && (
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold ${
                            mapCreateGpsValidity.status === 'valide'
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                              : 'bg-rose-100 text-rose-800 border border-rose-300'
                          }`}
                        >
                          {mapCreateGpsValidity.status === 'valide' ? (
                            <CheckCircle className="w-3 h-3" />
                          ) : (
                            <AlertCircle className="w-3 h-3" />
                          )}
                          <span>{mapCreateGpsValidity.label}</span>
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-4">
                      <label className="inline-flex items-center gap-1.5 text-emerald-950 font-semibold cursor-pointer select-none">
                        <input
                          type="checkbox"
                          data-testid="checkbox-map-create-depart-circuit"
                          checked={mapCreateEstDepartCircuit}
                          onChange={(e) => setMapCreateEstDepartCircuit(e.target.checked)}
                          className="rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500 w-3.5 h-3.5"
                        />
                        <Flag className="w-3.5 h-3.5 text-emerald-700" />
                        <span>
                          {tr(
                            'Définir comme départ de ligne dédiée (Aller → Tosyali / Retour → ce point)',
                            'Set as dedicated line origin (Inbound → Tosyali / Outbound → this stop)'
                          )}
                        </span>
                      </label>

                      <label className="inline-flex items-center gap-1.5 text-slate-700 font-medium cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={mapCreateKeepAdding}
                          onChange={(e) => setMapCreateKeepAdding(e.target.checked)}
                          className="rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500 w-3.5 h-3.5"
                        />
                        <span>
                          {tr('Rester en mode ajout après sauvegarde', 'Stay in add mode after saving')}
                        </span>
                      </label>
                    </div>
                  </div>
                </>
              )}

              {mapCreateError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{mapCreateError}</span>
                </div>
              )}
            </form>
          )}

          {/* Interactive Reposition & Line Departure Validation Toolbar when a stop is selected on the map */}
          {!isMapCreateMode && mapEditingRepere && mapDraftCoords && role !== 'lecteur' && (
            <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-3 text-xs">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="space-y-1">
                  {isToolbarRenaming ? (
                    <form
                      className="flex flex-wrap items-center gap-1.5"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (isRenamingMapRepere) return;
                        await handleRequestMapRename(mapEditingRepere, toolbarRenameDraft);
                      }}
                    >
                      <input
                        type="text"
                        data-testid="input-map-rename-repere"
                        autoFocus
                        value={toolbarRenameDraft}
                        onChange={(e) => {
                          setToolbarRenameDraft(e.target.value);
                          if (mapSaveError) setMapSaveError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setIsToolbarRenaming(false);
                            setToolbarRenameDraft('');
                          }
                        }}
                        disabled={isRenamingMapRepere}
                        placeholder={tr('Nouveau nom du point…', 'New stop name…')}
                        className="px-2.5 py-1 bg-white border border-blue-400 rounded-md text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 min-w-[220px]"
                      />
                      <button
                        type="submit"
                        data-testid="btn-map-rename-save"
                        disabled={isRenamingMapRepere || toolbarRenameDraft.trim().length < 2}
                        className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-md inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        {isRenamingMapRepere ? (
                          <RotateCw className="w-3 h-3 animate-spin" />
                        ) : (
                          <Check className="w-3 h-3" />
                        )}
                        <span>{tr('Valider', 'Save')}</span>
                      </button>
                      <button
                        type="button"
                        data-testid="btn-map-rename-cancel"
                        disabled={isRenamingMapRepere}
                        onClick={() => {
                          setIsToolbarRenaming(false);
                          setToolbarRenameDraft('');
                        }}
                        className="px-2 py-1 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-semibold rounded-md cursor-pointer"
                      >
                        {tr('Annuler', 'Cancel')}
                      </button>
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900 text-sm">{mapEditingRepere.nom}</span>
                      <button
                        type="button"
                        data-testid="btn-map-rename-repere"
                        onClick={() => {
                          setToolbarRenameDraft(mapEditingRepere.nom);
                          setMapSaveError(null);
                          setIsToolbarRenaming(true);
                        }}
                        disabled={
                          isSavingMapPos ||
                          isRenamingMapRepere ||
                          (isRepereFige(mapEditingRepere) && role !== 'admin')
                        }
                        title={
                          isRepereFige(mapEditingRepere) && role !== 'admin'
                            ? tr(
                                'Point figé : renommage réservé à l’Administrateur',
                                'Frozen stop: rename reserved for Administrator'
                              )
                            : tr('Renommer ce point de ramassage', 'Rename this pickup stop')
                        }
                        className="px-2 py-0.5 rounded-md border border-slate-300 bg-white hover:bg-blue-50 hover:border-blue-300 text-slate-700 hover:text-blue-700 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <Edit2 className="w-3 h-3" />
                        <span>{tr('Renommer', 'Rename')}</span>
                      </button>
                      {mapEditingRepere.estDepartCircuit && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600 text-white text-[11px] font-bold shadow-xs">
                          <Flag className="w-3 h-3" />
                          {tr('Départ de ligne dédiée (Aller / Retour)', 'Dedicated Line Origin (Round-trip)')}
                        </span>
                      )}
                      {isRepereFige(mapEditingRepere) && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800">
                          <Lock className="w-3 h-3 text-amber-600" />
                          {tr('Figé Base SQL (confirmation Admin requise)', 'SQL Frozen (Admin confirmation required)')}
                        </span>
                      )}
                    </div>
                  )}
                  <p className="text-[11px] text-slate-600">
                    {tr(
                      'Renommez ce point, validez-le comme départ de ligne dédiée (Aller → Tosyali / Retour → ce point), ou glissez le marqueur rouge sur la carte pour ajuster sa position.',
                      'Rename this stop, validate it as a dedicated line origin (Inbound → Tosyali / Outbound → this stop), or drag the red marker on the map to adjust its position.'
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    data-testid="btn-map-toggle-depart-circuit"
                    onClick={() => void handleToggleDepartCircuit(mapEditingRepere)}
                    disabled={isSavingMapPos || isTogglingMapDepart}
                    className={`px-3 py-1.5 font-bold rounded-lg transition-colors inline-flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50 ${
                      mapEditingRepere.estDepartCircuit
                        ? 'bg-emerald-100 hover:bg-rose-50 text-emerald-900 hover:text-rose-700 border border-emerald-400 hover:border-rose-300'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                    }`}
                  >
                    {isTogglingMapDepart ? (
                      <RotateCw className="w-3.5 h-3.5 animate-spin" />
                    ) : mapEditingRepere.estDepartCircuit ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Flag className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {mapEditingRepere.estDepartCircuit
                        ? tr('Départ ligne dédiée (A/R) ✓ · Retirer', 'Dedicated Line (A/R) ✓ · Remove')
                        : tr('Valider départ ligne (Aller / Retour)', 'Validate Dedicated Line (Round-trip)')}
                    </span>
                  </button>

                  {mapHasMoved && (
                    <button
                      type="button"
                      onClick={() => {
                        setMapDraftCoords({ ...mapEditingRepere.gps });
                        setMapSaveError(null);
                      }}
                      disabled={isSavingMapPos}
                      className="px-3 py-1.5 border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{tr('Réinitialiser', 'Reset')}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleCancelMapReposition}
                    disabled={isSavingMapPos}
                    className="px-3 py-1.5 border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {tr('Fermer', 'Close')}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleOpenDeleteRepereModal(mapEditingRepere)}
                    disabled={
                      isSavingMapPos ||
                      isDeletingRepere ||
                      (isRepereFige(mapEditingRepere) && role !== 'admin')
                    }
                    title={
                      isRepereFige(mapEditingRepere)
                        ? role === 'admin'
                          ? tr(
                              'Point figé : supprimer de la base SQL après alerte et confirmation Administrateur',
                              'Frozen stop: delete from SQL database after Administrator alert & confirmation'
                            )
                          : tr(
                              'Point figé : suppression réservée à l’Administrateur',
                              'Frozen stop: Administrator only'
                            )
                        : tr('Supprimer ce point de ramassage', 'Delete this pickup stop')
                    }
                    className="px-3 py-1.5 border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>
                      {isRepereFige(mapEditingRepere) && role === 'admin'
                        ? tr('Supprimer (Admin)', 'Delete (Admin)')
                        : tr('Supprimer', 'Delete')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handleRequestSaveMapPosition}
                    disabled={
                      !mapHasMoved ||
                      isSavingMapPos ||
                      (isRepereFige(mapEditingRepere) && role !== 'admin')
                    }
                    className="px-4 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg shadow-sm transition-colors inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    {isSavingMapPos ? (
                      <>
                        <RotateCw className="w-3.5 h-3.5 animate-spin" />
                        <span>{tr('Enregistrement...', 'Saving...')}</span>
                      </>
                    ) : (
                      <>
                        <Save className="w-3.5 h-3.5" />
                        <span>{tr('Enregistrer la nouvelle position', 'Save New Position')}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2.5 border-t border-slate-200 font-mono tabular-nums text-[11px]">
                <div>
                  <span className="text-slate-500 block font-sans text-[10px]">
                    {tr('Coordonnées actuelles (Base SQL)', 'Current Coordinates (SQL DB)')}
                  </span>
                  <span className="text-slate-800 font-semibold">
                    {mapEditingRepere.gps.lat.toFixed(6)}, {mapEditingRepere.gps.lng.toFixed(6)}
                  </span>
                  <span className="text-slate-500 font-sans ml-1.5">
                    ({mapEditingRepere.commune}, {mapEditingRepere.wilaya})
                  </span>
                </div>

                <div>
                  <span className="text-slate-500 block font-sans text-[10px]">
                    {tr('Nouvelles coordonnées pointées', 'New Pointed Coordinates')}
                  </span>
                  <span className={mapHasMoved ? 'text-rose-700 font-bold' : 'text-slate-700 font-semibold'}>
                    {mapDraftCoords.lat.toFixed(6)}, {mapDraftCoords.lng.toFixed(6)}
                  </span>
                  {mapDeducedLocation && (
                    <span className="text-slate-500 font-sans ml-1.5">
                      ({mapDeducedLocation.commune}, {mapDeducedLocation.wilaya})
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-between md:justify-end gap-3">
                  <div>
                    <span className="text-slate-500 block font-sans text-[10px]">
                      {tr('Déplacement mesuré', 'Measured Displacement')}
                    </span>
                    <span className={mapHasMoved ? 'text-rose-700 font-bold' : 'text-slate-500'}>
                      {mapHasMoved
                        ? mapMoveDistanceM >= 1000
                          ? `${(mapMoveDistanceM / 1000).toFixed(2)} km`
                          : `${mapMoveDistanceM} m`
                        : tr('Aucun déplacement', 'Not moved yet')}
                    </span>
                  </div>
                </div>
              </div>

              {mapSaveError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{mapSaveError}</span>
                </div>
              )}
            </div>
          )}

          <MapViewer
            center={mapViewCenter}
            zoom={mapViewZoom}
            reperes={filteredReperes}
            selectedRepereId={!isMapCreateMode && mapEditingRepereId ? mapEditingRepereId : undefined}
            onSelectRepere={
              !isMapCreateMode && role !== 'lecteur'
                ? (rep) => handleSelectMapRepere(rep, false)
                : undefined
            }
            onDeselectRepere={!isMapCreateMode ? handleCancelMapReposition : undefined}
            onToggleRepereDepartCircuit={
              !isMapCreateMode && role !== 'lecteur'
                ? (rep) => handleToggleDepartCircuit(rep)
                : undefined
            }
            isTogglingDepartCircuit={isTogglingMapDepart}
            onRenameRepere={
              !isMapCreateMode && role !== 'lecteur'
                ? (rep, newNom) => handleRequestMapRename(rep, newNom)
                : undefined
            }
            isRenamingRepere={isRenamingMapRepere}
            markerPosition={
              isMapCreateMode
                ? mapCreateCoords || undefined
                : mapEditingRepere && mapDraftCoords
                ? mapDraftCoords
                : undefined
            }
            onMarkerChange={
              isMapCreateMode && role !== 'lecteur'
                ? handleMapCreatePickCoords
                : mapEditingRepere && role !== 'lecteur'
                ? handleMapPointMove
                : undefined
            }
            isDraggableMarker={Boolean(
              role !== 'lecteur' &&
                (isMapCreateMode
                  ? mapCreateCoords
                  : mapEditingRepere && (!isRepereFige(mapEditingRepere) || role === 'admin'))
            )}
            repositionOrigin={!isMapCreateMode && mapEditingRepere ? mapEditingRepere.gps : undefined}
            pickupCircleRadiusM={700}
            repositionPreviewRadiusM={
              (isMapCreateMode && mapCreateCoords) || mapEditingRepere ? 700 : undefined
            }
            employees={showEmployeeDensity || showHeatmapLayer ? employees : undefined}
            enableClustering={showEmployeeDensity}
            enableHeatmap={true}
            showHeatmap={showHeatmapLayer}
            onToggleHeatmap={setShowHeatmapLayer}
            heatmapBandwidth={heatmapBandwidth}
            heatmapOpacity={heatmapOpacity}
            heatmapEmployeeIds={
              heatmapScopeMode === 'around_stops' && d3DensityAnalysis
                ? d3DensityAnalysis.employeeWithinStopIds
                : undefined
            }
            exportTitle={tr('Carte des Points de Ramassage', 'Pickup Stops Map')}
            height="580px"
          />

          {/* D3.js Cluster & Pickup Stop Density Insights Panel */}
          {d3DensityAnalysis && (
            <D3StopDensityPanel
              analysis={d3DensityAnalysis}
              onFocusCoords={(coords, z = 14) => {
                setMapViewCenter({ ...coords });
                setMapViewZoom(z);
              }}
            />
          )}
        </div>
      )}

      {/* VIEW 3: Effectifs par Repère et par Shift (EF-97) */}
      {viewTab === 'effectifs_shift' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Effectif par point de ramassage et par shift selon le planning (EF-97)
              </h2>
              <p className="text-xs text-slate-500">
                Colonnes: total rattaché, nuit, jour, soir, en repos ce jour
              </p>
            </div>

            <div className="flex items-center gap-2">
              <label className="text-xs text-slate-600 font-medium">Date d analyse:</label>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="px-2.5 py-1 text-xs bg-slate-50 border border-slate-300 rounded font-mono"
              />
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-100 rounded-lg">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
                <tr>
                  <th className="p-3">Arrêt / Commune</th>
                  <th className="p-3 text-right">Total Rattaché</th>
                  <th className="p-3 text-right text-purple-700">Nuit (00h–08h · 23:45)</th>
                  <th className="p-3 text-right text-blue-700">Jour / Matin (08h–16h · 07:45)</th>
                  <th className="p-3 text-right text-amber-700">Soir (16h–00h · 15:45)</th>
                  <th className="p-3 text-right text-slate-500">En Repos ce jour</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {repereShiftStats.map((item) => (
                  <tr key={item.repere.id} className="hover:bg-slate-50 transition-colors">
                    <td className="p-3 font-medium text-slate-800">
                      <div>{item.repere.nom}</div>
                      <div className="text-[11px] text-slate-500">{item.repere.commune} ({item.repere.wilaya})</div>
                    </td>
                    <td className="p-3 text-right font-bold text-slate-900 font-mono text-sm">
                      {item.totalRattache}
                    </td>
                    <td className="p-3 text-right font-bold text-purple-700 font-mono">
                      {item.nuit}
                    </td>
                    <td className="p-3 text-right font-bold text-blue-700 font-mono">
                      {item.jour}
                    </td>
                    <td className="p-3 text-right font-bold text-amber-700 font-mono">
                      {item.soir}
                    </td>
                    <td className="p-3 text-right text-slate-500 font-mono">
                      {item.repos}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL 1: Edit / Create Repère */}
      {isEditModalOpen && editingRepere && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl max-w-lg w-full p-6 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <MapPin className="w-4 h-4 text-rose-600" />
                <span>{editingRepere.nom ? `Modifier: ${editingRepere.nom}` : 'Nouveau Point de Ramassage'}</span>
              </h3>
              <button
                onClick={() => setIsEditModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {editingWasFige && adminOverrideConfirmed && (
              <div className="p-3 bg-amber-50 border border-amber-200 text-amber-900 rounded-lg text-xs flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <strong className="block font-semibold">
                    {tr(
                      'Dérogation Administrateur confirmée — Point figé en base SQL',
                      'Administrator override confirmed — Frozen SQL stop'
                    )}
                  </strong>
                  <span className="text-amber-800">
                    {tr(
                      'Les modifications seront enregistrées dans Supabase et tracées dans le journal d’audit. Ce point reste protégé contre toute suppression SQL.',
                      'Changes will be saved to Supabase and recorded in the audit log. This stop remains protected against SQL deletion.'
                    )}
                  </span>
                </div>
              </div>
            )}

            {submitError && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs font-medium flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{submitError}</span>
              </div>
            )}

            <form onSubmit={handleSaveRepereForm} className="space-y-3.5 text-xs">
              <div>
                <label className="block text-slate-700 font-semibold mb-1">Désignation du Point *</label>
                <input
                  type="text"
                  required
                  value={editingRepere.nom}
                  onChange={(e) => setEditingRepere({ ...editingRepere, nom: e.target.value })}
                  placeholder="ex: Rond-point Cité 500 Logements"
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-medium focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">Adresse / Emplacement</label>
                <input
                  type="text"
                  value={editingRepere.adresse}
                  onChange={(e) => setEditingRepere({ ...editingRepere, adresse: e.target.value })}
                  placeholder="ex: En face de la Mosquée El Qods"
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded focus:bg-white focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Wilaya *</label>
                  <select
                    value={editingRepere.wilaya}
                    onChange={(e) => setEditingRepere({ ...editingRepere, wilaya: e.target.value })}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded"
                  >
                    <option value="Oran">Oran (31)</option>
                    <option value="Mostaganem">Mostaganem (27)</option>
                    <option value="Mascara">Mascara (29)</option>
                    <option value="Relizane">Relizane (48)</option>
                    <option value="Sidi Bel Abbès">Sidi Bel Abbès (22)</option>
                    <option value="Ain Témouchent">Aïn Témouchent (46)</option>
                  </select>

                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Daïra</label>
                  <input
                    type="text"
                    value={editingRepere.daira}
                    onChange={(e) => setEditingRepere({ ...editingRepere, daira: e.target.value })}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Commune</label>
                  <input
                    type="text"
                    value={editingRepere.commune}
                    onChange={(e) => setEditingRepere({ ...editingRepere, commune: e.target.value })}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded"
                  />
                </div>
              </div>

              {/* Coordonnées GPS WGS84 */}
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
                <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                  <Compass className="w-3.5 h-3.5 text-blue-600" />
                  <span>Coordonnées GPS WGS84 *</span>
                </span>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-600 font-medium mb-0.5">Latitude</label>
                    <input
                      type="text"
                      required
                      value={editLat}
                      onChange={(e) => setEditLat(e.target.value)}
                      placeholder="ex: 35.8050"
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 font-medium mb-0.5">Longitude</label>
                    <input
                      type="text"
                      required
                      value={editLng}
                      onChange={(e) => setEditLng(e.target.value)}
                      placeholder="ex: -0.2590"
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded font-mono text-xs"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Rayon de marche (mètres)</label>
                  <input
                    type="number"
                    min="100"
                    max="2000"
                    step="50"
                    value={editingRepere.rayonMarcheM}
                    onChange={(e) => setEditingRepere({ ...editingRepere, rayonMarcheM: parseInt(e.target.value) || 700 })}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Capacité maximale (personnes)</label>
                  <input
                    type="number"
                    min="1"
                    max="500"
                    value={editingRepere.capaciteAttente || 50}
                    onChange={(e) => setEditingRepere({ ...editingRepere, capaciteAttente: parseInt(e.target.value) || 50 })}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Statut d'approbation</label>
                  <select
                    value={editingRepere.statut}
                    onChange={(e) => setEditingRepere({ ...editingRepere, statut: e.target.value as any })}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded"
                  >
                    <option value="valide">Validé</option>
                    <option value="a_valider">À valider</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Verrouillage regroupement</label>
                  <select
                    value={editingRepere.verrouille ? 'true' : 'false'}
                    onChange={(e) => setEditingRepere({ ...editingRepere, verrouille: e.target.value === 'true' })}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded"
                  >
                    <option value="false">Non verrouillé (Modifiable par auto-clustering)</option>
                    <option value="true">Verrouillé (Préservé lors des ré-optimisations)</option>
                  </select>
                </div>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-lg bg-emerald-50 border border-emerald-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  data-testid="checkbox-edit-depart-circuit"
                  checked={Boolean(editingRepere.estDepartCircuit)}
                  onChange={(e) =>
                    setEditingRepere({ ...editingRepere, estDepartCircuit: e.target.checked })
                  }
                  className="mt-0.5 rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500 w-4 h-4"
                />
                <div>
                  <span className="font-bold text-emerald-950 flex items-center gap-1.5">
                    <Flag className="w-3.5 h-3.5 text-emerald-700" />
                    <span>
                      {tr(
                        'Définir comme départ de ligne dédiée (Aller / Retour)',
                        'Set as dedicated line origin (Inbound / Outbound)'
                      )}
                    </span>
                  </span>
                  <span className="block text-[11px] text-emerald-800 mt-0.5">
                    {tr(
                      'Démarre 1 ou plusieurs lignes dédiées depuis ce point vers TOSYALI ALGÉRIE (et y termine au retour). Les autres lignes de la flotte conservent leur optimisation normale.',
                      'Starts 1+ dedicated route(s) from this stop to TOSYALI ALGERIE (and ends here on return). Other fleet routes keep standard optimization.'
                    )}
                  </span>
                </div>
              </label>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  className="px-3.5 py-1.5 border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-1.5 bg-slate-900 text-white rounded-lg font-semibold hover:bg-slate-800 disabled:opacity-50 flex items-center gap-1.5"
                >
                  {isSubmitting ? 'Enregistrement dans Supabase...' : 'Enregistrer dans Supabase'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Clustering Report Modal (EF-95) */}
      {isClusteringModalOpen && clusteringReport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl max-w-xl w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center text-emerald-700 font-bold">
                  ✓
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Rapport de Regroupement Spatial (v3.0)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Algorithme de clustering respectant les règles métier Tosyali (EF-95, EF-96)
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsClusteringModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-2.5 bg-slate-900 text-white rounded-lg text-[11px] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <span>
                  {tr('Distance max marche :', 'Max walking distance:')}{' '}
                  <strong className="font-mono text-rose-300">
                    {clusteringReport.rayonMarcheAppliqueM} m
                  </strong>
                </span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span>
                  {tr('Min. employés / repère :', 'Min. employees / stop:')}{' '}
                  <strong className="font-mono text-emerald-300">
                    ≥ {clusteringReport.minEmployesApplique}
                  </strong>
                </span>
              </div>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold text-[10px] ${
                  clusteringReport.reglesRespectees
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                }`}
              >
                <Check className="w-3 h-3" />
                {clusteringReport.reglesRespectees
                  ? tr('100% conforme aux règles', '100% rules compliant')
                  : tr('Vérification requise', 'Check required')}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-slate-500 block">Salariés avec GPS traités:</span>
                <span className="text-base font-bold text-slate-900 font-mono">
                  {clusteringReport.totalEmployesAvecGps}
                </span>
              </div>
              <div className="p-3 bg-blue-50 rounded-lg border border-blue-200">
                <span className="text-blue-600 block">
                  Nouveaux repères créés (≥ {clusteringReport.minEmployesApplique} emp.):
                </span>
                <span className="text-base font-bold text-blue-900 font-mono">
                  {clusteringReport.nombreReperesCrees}
                </span>
              </div>
              <div className="p-3 bg-emerald-50 rounded-lg border border-emerald-200">
                <span className="text-emerald-700 block">Employés rattachés à un point:</span>
                <span className="text-base font-bold text-emerald-900 font-mono">
                  {clusteringReport.nombreEmployesRattaches}
                </span>
                <span className="block text-[10px] text-emerald-700/80 mt-0.5">
                  {clusteringReport.nombreEmployesRattachesVerrouilles} sur repères figés ·{' '}
                  {clusteringReport.nombreEmployesRattachesGeneres} sur nouveaux repères
                </span>
              </div>
              <div className="p-3 bg-amber-50 rounded-lg border border-amber-200">
                <span className="text-amber-700 block">Employés isolés (domicile EF-96):</span>
                <span className="text-base font-bold text-amber-900 font-mono">
                  {clusteringReport.nombreEmployesIsoles}
                </span>
              </div>
            </div>

            <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-600">Distance moyenne de marche vers l’arrêt:</span>
                <strong className="text-slate-900 font-mono">{clusteringReport.distanceMarcheMoyenneM} m</strong>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-600">Distance maximale de marche constatée:</span>
                <strong
                  className={`font-mono ${
                    clusteringReport.distanceMarcheMaxM <= clusteringReport.rayonMarcheAppliqueM
                      ? 'text-emerald-700'
                      : 'text-rose-700'
                  }`}
                >
                  {clusteringReport.distanceMarcheMaxM} m / {clusteringReport.rayonMarcheAppliqueM} m max
                </strong>
              </div>
            </div>

            <div className="text-[11px] text-slate-500 leading-relaxed">
              Les nouveaux repères portent l’origine <code className="text-slate-700">généré</code> et le statut <code className="text-amber-700">à valider</code> (EF-99). Vous pouvez les vérifier, les modifier ou les verrouiller sur la liste.
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-200">
              <button
                onClick={() => setIsClusteringModalOpen(false)}
                className="px-4 py-2 bg-slate-900 text-white rounded-lg text-xs font-semibold hover:bg-slate-800"
              >
                Fermer le rapport
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-app Administrator Confirmation Modal for Frozen/Permanent Stops (Iframe Safe) */}
      {adminConfirmModal && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-5 shadow-2xl border border-slate-200">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  {adminConfirmModal.action === 'map_reposition'
                    ? tr(
                        'Confirmation Administrateur — Déplacement sur carte',
                        'Administrator Confirmation — Map Repositioning'
                      )
                    : adminConfirmModal.action === 'map_rename'
                    ? tr(
                        'Confirmation Administrateur — Renommage sur carte',
                        'Administrator Confirmation — Map Rename'
                      )
                    : tr(
                        'Confirmation Administrateur — Point de repère figé',
                        'Administrator Confirmation — Frozen Pickup Stop'
                      )}
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {adminConfirmModal.action === 'map_reposition' &&
                  adminConfirmModal.repere &&
                  adminConfirmModal.newCoords ? (
                    <>
                      {tr('Le point figé ', 'Frozen stop ')}
                      <strong className="text-slate-900">{adminConfirmModal.repere.nom}</strong>{' '}
                      {tr(
                        'va être déplacé sur la carte vers les nouvelles coordonnées GPS. En tant qu’Administrateur, confirmez-vous l’enregistrement dans la base SQL ?',
                        'will be moved on the map to the new GPS coordinates. As an Administrator, do you confirm saving to the SQL database?'
                      )}
                    </>
                  ) : adminConfirmModal.action === 'map_rename' &&
                    adminConfirmModal.repere &&
                    adminConfirmModal.newNom ? (
                    <>
                      {tr('Le point figé ', 'Frozen stop ')}
                      <strong className="text-slate-900">{adminConfirmModal.repere.nom}</strong>{' '}
                      {tr('va être renommé en ', 'will be renamed to ')}
                      <strong className="text-blue-700">{adminConfirmModal.newNom}</strong>
                      {tr(
                        ' directement depuis la carte. En tant qu’Administrateur, confirmez-vous l’enregistrement dans la base SQL ?',
                        ' directly from the map. As an Administrator, do you confirm saving to the SQL database?'
                      )}
                    </>
                  ) : adminConfirmModal.action === 'edit' && adminConfirmModal.repere ? (
                    <>
                      {tr('Le point ', 'Stop ')}
                      <strong className="text-slate-900">{adminConfirmModal.repere.nom}</strong> (
                      {adminConfirmModal.repere.commune}, {adminConfirmModal.repere.wilaya}){' '}
                      {tr(
                        'est figé dans la base de données. En tant qu’Administrateur, confirmez-vous vouloir autoriser sa modification ?',
                        'is frozen in the database. As an Administrator, do you confirm opening it for modification?'
                      )}
                    </>
                  ) : adminConfirmModal.action === 'unlock_single' && adminConfirmModal.repere ? (
                    <>
                      {tr('Le point ', 'Stop ')}
                      <strong className="text-slate-900">{adminConfirmModal.repere.nom}</strong>{' '}
                      {tr(
                        'est actuellement verrouillé (figé). En tant qu’Administrateur, confirmez-vous vouloir le déverrouiller ?',
                        'is currently locked (frozen). As an Administrator, do you confirm unlocking it?'
                      )}
                    </>
                  ) : (
                    tr(
                      `Vous êtes sur le point de déverrouiller ${adminConfirmModal.count || 0} point(s) de repère figé(s) en tant qu’Administrateur. Confirmez-vous cette opération ?`,
                      `You are about to unlock ${adminConfirmModal.count || 0} frozen stop(s) as an Administrator. Do you confirm this action?`
                    )
                  )}
                </p>
              </div>
            </div>

            {adminConfirmModal.action === 'map_reposition' &&
              adminConfirmModal.repere &&
              adminConfirmModal.newCoords && (
                <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-lg text-[11px] font-mono tabular-nums space-y-1.5 text-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-sans text-slate-500">{tr('Ancienne position :', 'Previous position:')}</span>
                    <span>
                      {adminConfirmModal.repere.gps.lat.toFixed(6)}, {adminConfirmModal.repere.gps.lng.toFixed(6)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-sans text-slate-500">{tr('Nouvelle position :', 'New position:')}</span>
                    <strong className="text-rose-700">
                      {adminConfirmModal.newCoords.lat.toFixed(6)}, {adminConfirmModal.newCoords.lng.toFixed(6)}
                    </strong>
                  </div>
                  {typeof adminConfirmModal.distanceM === 'number' && (
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-amber-200/70">
                      <span className="font-sans text-slate-500">{tr('Déplacement :', 'Displacement:')}</span>
                      <strong>
                        {adminConfirmModal.distanceM >= 1000
                          ? `${(adminConfirmModal.distanceM / 1000).toFixed(2)} km`
                          : `${adminConfirmModal.distanceM} m`}
                      </strong>
                    </div>
                  )}
                </div>
              )}

            {adminConfirmModal.action === 'map_rename' &&
              adminConfirmModal.repere &&
              adminConfirmModal.newNom && (
                <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-lg text-xs space-y-1.5 text-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">{tr('Nom actuel :', 'Current name:')}</span>
                    <span className="font-semibold line-through text-slate-500">
                      {adminConfirmModal.repere.nom}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">{tr('Nouveau nom :', 'New name:')}</span>
                    <strong className="text-blue-700">{adminConfirmModal.newNom}</strong>
                  </div>
                </div>
              )}

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-700 space-y-1">
              <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>
                  {tr(
                    'Protection de la base SQL maintenue',
                    'SQL Database Protection Preserved'
                  )}
                </span>
              </div>
              <p className="text-slate-600 leading-relaxed">
                {tr(
                  'Si vous annulez, ce point reste strictement figé et protégé dans la base SQL. Toute action confirmée est enregistrée dans le journal d’audit.',
                  'If you cancel, this stop remains strictly frozen and protected in the SQL database. Every confirmed action is recorded in the audit log.'
                )}
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setAdminConfirmModal(null)}
                className="px-4 py-2 border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg transition-colors cursor-pointer"
              >
                {tr('Annuler (laisser figé)', 'Cancel (keep frozen)')}
              </button>
              <button
                type="button"
                data-testid="btn-admin-confirm-override"
                onClick={handleConfirmAdminOverride}
                className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-lg shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>
                  {adminConfirmModal.action === 'map_reposition'
                    ? tr('Confirmer et enregistrer (Admin)', 'Confirm & Save (Admin)')
                    : adminConfirmModal.action === 'map_rename'
                    ? tr('Confirmer et renommer (Admin)', 'Confirm & Rename (Admin)')
                    : adminConfirmModal.action === 'edit'
                    ? tr('Confirmer et modifier (Admin)', 'Confirm & Edit (Admin)')
                    : tr('Confirmer le déverrouillage (Admin)', 'Confirm Unlock (Admin)')}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-app Deletion Confirmation Modal for Repères (Iframe Safe) */}
      {deleteRepereModal && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-in fade-in duration-150"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-5 shadow-2xl border border-slate-200">
            <div className="flex items-start gap-4">
              <div
                className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${
                  deleteRepereModal.isFrozenAdminOverride
                    ? 'bg-rose-100 text-rose-700 ring-2 ring-amber-300'
                    : 'bg-rose-100 text-rose-600'
                }`}
              >
                {deleteRepereModal.isFrozenAdminOverride ? (
                  <ShieldAlert className="w-6 h-6" />
                ) : (
                  <Trash2 className="w-6 h-6" />
                )}
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900">
                  {deleteRepereModal.isFrozenAdminOverride
                    ? deleteRepereModal.type === 'single'
                      ? tr(
                          'Confirmation Administrateur — Suppression SQL d’un point figé',
                          'Administrator Confirmation — SQL Deletion of Frozen Stop'
                        )
                      : tr(
                          `Confirmation Administrateur — Suppression SQL de ${deleteRepereModal.count} point(s) (dont ${deleteRepereModal.frozenCount || 0} figé(s))`,
                          `Administrator Confirmation — SQL Deletion of ${deleteRepereModal.count} stop(s) (${deleteRepereModal.frozenCount || 0} frozen)`
                        )
                    : deleteRepereModal.type === 'single'
                    ? tr(
                        'Confirmer la suppression du point de ramassage',
                        'Confirm Pickup Stop Deletion'
                      )
                    : tr(
                        `Supprimer ${deleteRepereModal.count} points de ramassage sélectionnés ?`,
                        `Delete ${deleteRepereModal.count} selected pickup stops?`
                      )}
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {deleteRepereModal.type === 'single' && deleteRepereModal.repere ? (
                    deleteRepereModal.isFrozenAdminOverride ? (
                      <>
                        {tr('Le point ', 'Stop ')}
                        <strong className="text-slate-900">{deleteRepereModal.repere.nom}</strong> (
                        {deleteRepereModal.repere.commune}, {deleteRepereModal.repere.wilaya}){' '}
                        {tr(
                          'est figé dans la base de données SQL. En tant qu’Administrateur, confirmez-vous sa suppression définitive de la base SQL ?',
                          'is frozen in the SQL database. As an Administrator, do you confirm permanently deleting it from SQL?'
                        )}
                      </>
                    ) : (
                      <>
                        {tr('Voulez-vous supprimer définitivement ', 'Do you want to permanently delete ')}
                        <strong>{deleteRepereModal.repere.nom}</strong> ({deleteRepereModal.repere.commune}, {deleteRepereModal.repere.wilaya}) ?
                      </>
                    )
                  ) : deleteRepereModal.isFrozenAdminOverride ? (
                    tr(
                      `Cette sélection inclut ${deleteRepereModal.frozenCount || 0} point(s) figé(s) en base SQL. En tant qu’Administrateur, confirmez-vous leur suppression définitive de Supabase ?`,
                      `This selection includes ${deleteRepereModal.frozenCount || 0} frozen SQL stop(s). As an Administrator, do you confirm permanently deleting them from Supabase?`
                    )
                  ) : (
                    tr(
                      `Cette opération va exécuter une suppression directe sur Supabase pour les ${deleteRepereModal.count} points sélectionnés.`,
                      `This action will execute a direct deletion in Supabase for the ${deleteRepereModal.count} selected stops.`
                    )
                  )}
                </p>
              </div>
            </div>

            {deleteRepereModal.isFrozenAdminOverride && (
              <div className="p-3.5 bg-rose-50/90 border border-rose-300 rounded-lg text-[11px] text-rose-900 space-y-2.5">
                <div className="font-bold flex items-center gap-1.5 text-rose-800">
                  <Lock className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                  <span>
                    {tr(
                      'Alerte — Suppression Administrateur d’un point figé en base SQL',
                      'Alert — Administrator Deletion of SQL Frozen Stop'
                    )}
                  </span>
                </div>
                <p className="text-rose-800 leading-relaxed">
                  {tr(
                    'Ce point est protégé (figé) dans Supabase. Si vous confirmez, la suppression sera exécutée définitivement dans la base SQL, les employés rattachés seront mis à jour et l’opération sera tracée dans le journal d’audit.',
                    'This stop is protected (frozen) in Supabase. If you confirm, deletion executes permanently in the SQL database, assigned employees are updated, and the action is logged in the audit trail.'
                  )}
                </p>
                <label className="flex items-start gap-2 pt-2 border-t border-rose-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={frozenDeleteConfirmed}
                    onChange={(e) => {
                      setFrozenDeleteConfirmed(e.target.checked);
                      setDeleteRepereError(null);
                    }}
                    className="mt-0.5 rounded border-rose-400 text-rose-600 focus:ring-rose-500 cursor-pointer"
                  />
                  <span className="font-semibold text-rose-950">
                    {tr(
                      'Je confirme en tant qu’Administrateur vouloir supprimer définitivement ce(s) point(s) figé(s) de la base SQL Supabase.',
                      'I confirm as an Administrator that I want to permanently delete this frozen stop(s) from Supabase SQL.'
                    )}
                  </span>
                </label>
              </div>
            )}

            {deleteRepereModal.assignedCount && deleteRepereModal.assignedCount > 0 ? (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>
                    {tr(
                      `Attention : ${deleteRepereModal.assignedCount} collaborateur(s) rattaché(s)`,
                      `Warning: ${deleteRepereModal.assignedCount} assigned employee(s)`
                    )}
                  </span>
                </div>
                <p className="text-[11px] text-amber-700">
                  {tr(
                    'Leur affectation sera réinitialisée en mode domicile dans la base SQL pour permettre une nouvelle planification.',
                    'Their assignment will be reset to home pickup in the SQL database for replanning.'
                  )}
                </p>
              </div>
            ) : null}

            {deleteRepereError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{deleteRepereError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setFrozenDeleteConfirmed(false);
                  setDeleteRepereModal(null);
                }}
                disabled={isDeletingRepere}
                className="px-4 py-2 border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                {deleteRepereModal.isFrozenAdminOverride
                  ? tr('Annuler (laisser figé)', 'Cancel (keep frozen)')
                  : tr('Annuler', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={handleConfirmExecuteDeleteRepere}
                disabled={
                  isDeletingRepere ||
                  Boolean(deleteRepereModal.isFrozenAdminOverride && !frozenDeleteConfirmed)
                }
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg shadow-sm transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isDeletingRepere ? (
                  <>
                    <RotateCw className="w-3.5 h-3.5 animate-spin" />
                    <span>{tr('Suppression Supabase...', 'Deleting in Supabase...')}</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>
                      {deleteRepereModal.isFrozenAdminOverride
                        ? tr('Confirmer la suppression SQL (Admin)', 'Confirm SQL Deletion (Admin)')
                        : tr('Confirmer la suppression', 'Confirm Deletion')}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rich Excel & CSV Import Modal for Points de Ramassage */}
      {isImportModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-4xl w-full p-6 space-y-5 shadow-2xl border border-slate-200 my-8">
            {/* Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                  <UploadCloud className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Import & Synchronisation des Points de Ramassage (Repères)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Importez vos arrêts depuis Excel (.xlsx, .xls) ou CSV avec géolocalisation WGS84 et capacité.
                  </p>
                </div>
              </div>
              <button
                onClick={() => {
                  setIsImportModalOpen(false);
                  handleResetImport();
                }}
                className="text-slate-400 hover:text-slate-700 p-1 rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Template Download Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs">
              <div className="flex items-center gap-2 text-slate-600">
                <Info className="w-4 h-4 text-blue-600 shrink-0" />
                <span>Téléchargez un modèle préformaté avec coordonnées réelles pour les arrêts :</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadRepereTemplate('xlsx')}
                  className="px-2.5 py-1.5 bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300 rounded-lg font-semibold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Modèle Excel (.xlsx)</span>
                </button>
                <button
                  type="button"
                  onClick={() => downloadRepereTemplate('csv')}
                  className="px-2.5 py-1.5 bg-white hover:bg-blue-50 text-blue-800 border border-blue-300 rounded-lg font-semibold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
                >
                  <FileDown className="w-3.5 h-3.5 text-blue-600" />
                  <span>Modèle CSV (.csv)</span>
                </button>
              </div>
            </div>

            {/* Import Error Banner */}
            {importError && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs font-medium flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{importError}</span>
                </div>
                <button type="button" onClick={() => setImportError(null)} className="text-rose-500 hover:text-rose-800">
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* If no items analyzed yet, show upload & paste controls */}
            {!importParsedItems ? (
              <div className="space-y-4">
                {/* Mode Tabs */}
                <div className="flex border-b border-slate-200">
                  <button
                    type="button"
                    onClick={() => setImportTab('file')}
                    className={`px-4 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                      importTab === 'file'
                        ? 'border-blue-600 text-blue-700'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Fichier Excel / CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportTab('text')}
                    className={`px-4 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                      importTab === 'text'
                        ? 'border-blue-600 text-blue-700'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    Copier-Coller Brut
                  </button>
                </div>

                {importTab === 'file' ? (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setImportDragActive(true);
                    }}
                    onDragLeave={() => setImportDragActive(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setImportDragActive(false);
                      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                        handleRepereFileSelect(e.dataTransfer.files[0]);
                      }
                    }}
                    className={`p-8 border-2 border-dashed rounded-xl flex flex-col items-center justify-center text-center transition-all ${
                      importDragActive
                        ? 'border-blue-600 bg-blue-50/50'
                        : 'border-slate-300 bg-slate-50/50 hover:bg-slate-50 hover:border-slate-400'
                    }`}
                  >
                    <div className="w-14 h-14 rounded-2xl bg-blue-100/70 text-blue-600 flex items-center justify-center mb-3">
                      <UploadCloud className="w-7 h-7" />
                    </div>
                    <p className="text-sm font-bold text-slate-800">
                      Glissez-déposez votre fichier ici
                    </p>
                    <p className="text-xs text-slate-500 mt-1 mb-4">
                      Formats supportés : Microsoft Excel (.xlsx, .xls), CSV (.csv), TSV (.tsv), Texte (.txt)
                    </p>
                    <label className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg shadow-sm cursor-pointer transition-colors">
                      <span>Parcourir mes fichiers</span>
                      <input
                        type="file"
                        accept=".xlsx,.xls,.csv,.tsv,.txt"
                        className="hidden"
                        onChange={(e) => {
                          if (e.target.files && e.target.files[0]) {
                            handleRepereFileSelect(e.target.files[0]);
                          }
                        }}
                      />
                    </label>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs text-slate-600">
                      Collez vos lignes depuis un tableau Excel ou un fichier texte (séparateur virgule, point-virgule ou tabulation) :
                    </p>
                    <textarea
                      rows={8}
                      value={importText}
                      onChange={(e) => setImportText(e.target.value)}
                      placeholder="Nom_Arret,Commune,Daira,Wilaya,Latitude,Longitude,Capacite,Rayon_Marche_M&#10;Arrêt Bethioua Centre,Bethioua,Bethioua,Oran,35.8042,-0.2594,60,700&#10;Arrêt Arzew Gare,Arzew,Arzew,Oran,35.8569,-0.3167,70,700"
                      className="w-full p-3 text-xs bg-slate-50 border border-slate-300 rounded-xl font-mono focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={handleRepereTextAnalyze}
                        disabled={!importText.trim()}
                        className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold rounded-lg shadow-sm transition-colors cursor-pointer"
                      >
                        Analyser et Prévisualiser
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* If items are parsed: preview table with validation */
              <div className="space-y-4">
                {/* Stats Header Banner */}
                <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-slate-50 border border-slate-200 rounded-xl">
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-bold text-slate-700">
                      Fichier analysé : <span className="font-mono text-blue-700">{importFileName || 'Collage texte'}</span>
                    </span>
                    <span className="text-slate-300">|</span>
                    <span className="text-xs text-slate-600">
                      Total : <strong>{importParsedItems.length}</strong> points
                    </span>
                  </div>

                  {importStats && (
                    <div className="flex items-center gap-2 text-xs">
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-emerald-500" />
                        <span>{importStats.created} nouveau(x)</span>
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-amber-500" />
                        <span>{importStats.updated} mise(s) à jour</span>
                      </span>
                      {importStats.invalid > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-semibold flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-rose-500" />
                          <span>{importStats.invalid} invalide(s)</span>
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Filter sub-tabs */}
                <div className="flex items-center gap-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setImportFilterStatus('all')}
                    className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                      importFilterStatus === 'all'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Tous ({importParsedItems.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportFilterStatus('nouveau')}
                    className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                      importFilterStatus === 'nouveau'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Nouveaux ({importStats?.created || 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportFilterStatus('mise_a_jour')}
                    className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                      importFilterStatus === 'mise_a_jour'
                        ? 'bg-amber-600 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Mises à jour ({importStats?.updated || 0})
                  </button>
                  {importStats && importStats.invalid > 0 && (
                    <button
                      type="button"
                      onClick={() => setImportFilterStatus('invalide')}
                      className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                        importFilterStatus === 'invalide'
                          ? 'bg-rose-600 text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      Invalides ({importStats.invalid})
                    </button>
                  )}
                </div>

                {/* Preview Table */}
                <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 sticky top-0 text-slate-700 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="p-2.5">Statut</th>
                        <th className="p-2.5">Nom de l Arrêt</th>
                        <th className="p-2.5">Commune (Wilaya)</th>
                        <th className="p-2.5">Coordonnées GPS</th>
                        <th className="p-2.5">Capacité</th>
                        <th className="p-2.5">Rayon</th>
                        <th className="p-2.5">Validation / Message</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {importParsedItems
                        .filter((item) => (importFilterStatus === 'all' ? true : item.status === importFilterStatus))
                        .map((item, idx) => (
                          <tr
                            key={idx}
                            className={`hover:bg-slate-50 transition-colors ${
                              item.status === 'invalide'
                                ? 'bg-rose-50/40'
                                : item.status === 'mise_a_jour'
                                ? 'bg-amber-50/20'
                                : ''
                            }`}
                          >
                            <td className="p-2.5 whitespace-nowrap">
                              {item.status === 'nouveau' && (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800">
                                  Nouveau
                                </span>
                              )}
                              {item.status === 'mise_a_jour' && (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800">
                                  Mise à jour
                                </span>
                              )}
                              {item.status === 'invalide' && (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800">
                                  Invalide
                                </span>
                              )}
                            </td>
                            <td className="p-2.5 font-bold text-slate-800">
                              {item.nom}
                            </td>
                            <td className="p-2.5 text-slate-600">
                              {item.commune} ({item.wilaya})
                            </td>
                            <td className="p-2.5 font-mono text-[11px]">
                              <span className="text-emerald-700 font-medium">
                                {item.gps.lat.toFixed(4)}, {item.gps.lng.toFixed(4)}
                              </span>
                            </td>
                            <td className="p-2.5 text-slate-700 font-semibold">
                              {item.capaciteAttente} places
                            </td>
                            <td className="p-2.5 text-slate-600">
                              {item.rayonMarcheM}m
                            </td>
                            <td className="p-2.5 text-slate-500 text-[11px]">
                              {item.validationMessage || 'Prêt pour import'}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Footer Buttons */}
            <div className="flex items-center justify-between pt-3 border-t border-slate-200">
              {importParsedItems ? (
                <button
                  type="button"
                  onClick={handleResetImport}
                  className="px-3 py-1.5 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Charger un autre fichier
                </button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsImportModalOpen(false);
                    handleResetImport();
                  }}
                  disabled={isImportingToSupabase}
                  className="px-4 py-2 border border-slate-300 text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
                >
                  Annuler
                </button>

                {importParsedItems && (
                  <button
                    type="button"
                    onClick={handleConfirmExecuteImport}
                    disabled={Boolean(isImportingToSupabase || (importStats && importStats.created + importStats.updated === 0))}
                    className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg shadow-sm transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {isImportingToSupabase ? (
                      <>
                        <RotateCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Synchronisation dans Supabase...</span>
                      </>
                    ) : (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>
                          Valider l import & Enregistrer dans Supabase ({ (importStats?.created || 0) + (importStats?.updated || 0) })
                        </span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
