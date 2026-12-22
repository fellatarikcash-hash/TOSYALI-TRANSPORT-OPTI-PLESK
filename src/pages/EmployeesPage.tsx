import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Employee, Repere, LocationDataSource, OfflineAction, PropositionPosition, UserRole, Coordinates } from '../types';
import {
  COMMUNES_REF,
  autoDetermineLocation,
  checkEmployeeDataCompleteness,
  checkEmployeeAnomalies,
  geocodeEmployee,
  batchGeocodeEmployees,
  batchVerifyAndCorrectLocations,
  parseCoordinates,
  isPointInWilayaContour,
} from '../lib/geo';
import {
  classerPrecisionGps,
  getGpsBadgeMeta,
  clearGpsClassificationCache,
  GpsNiveau,
  LOCATION_DATA_SOURCES,
  resolveLocationDataSource,
  getLocationDataSourceMeta,
  batchGeocodeInvalidEmployees,
  batchAdaptOffshoreEmployees,
} from '../lib/gpsPrecision';
import { isLocationInSea } from '../lib/geo';
import { StorageService } from '../lib/storage';
import {
  fetchEmployesFromSupabase,
  fetchRawEmployeeLocalitiesFromSupabase,
  updateEmployeeInSupabase,
  createEmployeeInSupabase,
  deleteEmployeeInSupabase,
  deleteEmployeesBulkInSupabase,
  batchUpdateEmployeesGpsInSupabase,
  batchUpsertEmployeesInSupabase,
  cleanupUnnecessaryEmployeesInSupabase,
  isNetworkOfflineError,
} from '../lib/supabase';
import { exportEmployeesToCsv, exportEmployeesToPdf, exportEmployeesATraiterToCsv, sanitizeCsvCell } from '../lib/export';
import {
  BIRTH_YEAR_MIN,
  getBirthYearMax,
  parseAndValidateBirthYear,
  getEmployeeBirthYear,
} from '../lib/birthYear';
import { MapViewer } from '../components/MapViewer';
import { ExcelImporter } from '../components/ExcelImporter';
import { useI18n } from '../lib/i18n';
import {
  Users,
  Search,
  Filter,
  Download,
  Upload,
  Plus,
  CheckCircle,
  XCircle,
  AlertTriangle,
  MapPin,
  Edit2,
  Trash2,
  Check,
  X,
  Eye,
  Sparkles,
  RotateCw,
  Navigation,
  FileSpreadsheet,
  FileText,
  AlertCircle,
  Info,
  PhoneCall,
  UploadCloud,
  FileDown,
  CheckCircle2,
  ArrowRight,
  Compass,
  ChevronDown,
  SlidersHorizontal,
  RotateCcw,
  Anchor,
} from 'lucide-react';

interface EmployeesPageProps {
  employees: Employee[];
  reperes?: Repere[];
  propositions: PropositionPosition[];
  onSaveEmployees: (employees: Employee[], options?: { skipRemoteSync?: boolean }) => Promise<any> | void;
  onReviewProposition: (propId: string, decision: 'validee' | 'rejetee', motif?: string) => void;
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
  initialFilterIntent?: string | null;
  onConsumeFilterIntent?: () => void;
}

export const EmployeesPage: React.FC<EmployeesPageProps> = ({
  employees,
  reperes = [],
  propositions,
  onSaveEmployees,
  onReviewProposition,
  onEnqueueOffline,
  role,
  onLogAudit,
  initialFilterIntent,
  onConsumeFilterIntent,
}) => {
  const { tr } = useI18n();
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  // Filters state (EF-23, EF-109)
  const [searchText, setSearchText] = useState('');
  const [filterGroup, setFilterGroup] = useState<string>('all');
  const [filterWilaya, setFilterWilaya] = useState<string>('all');
  const [filterDaira, setFilterDaira] = useState<string>('all');
  const [filterCommune, setFilterCommune] = useState<string>('all');
  const [filterGpsStatus, setFilterGpsStatus] = useState<'all' | 'with_gps' | 'without_gps'>('all');
  const [filterGpsLevel, setFilterGpsLevel] = useState<'all' | 'defaut_all' | GpsNiveau>('all');
  const [selectedLocationSources, setSelectedLocationSources] = useState<LocationDataSource[]>([]);
  const [isMultiCriteriaMenuOpen, setIsMultiCriteriaMenuOpen] = useState<boolean>(true);
  const [isSourceDropdownOpen, setIsSourceDropdownOpen] = useState<boolean>(false);
  const sourceDropdownRef = useRef<HTMLDivElement | null>(null);
  const [onlyRevalidate, setOnlyRevalidate] = useState<boolean>(false);
  const [sortByGpsLevel, setSortByGpsLevel] = useState<'none' | 'level_asc' | 'level_desc'>('none');
  const [filterMode, setFilterMode] = useState<'all' | 'repere' | 'domicile'>('all');
  const [filterCompleteness, setFilterCompleteness] = useState<'all' | 'incomplete' | 'anomalies_adresse' | 'anomalies_gps' | 'missing_address' | 'missing_gps' | 'missing_phone'>('all');
  const [viewMode, setViewMode] = useState<'table' | 'map'>('table');
  const [mapSelectedOnly, setMapSelectedOnly] = useState<boolean>(false);

  // Close Source de localisation multi-select menu on outside click or Escape
  useEffect(() => {
    if (!isSourceDropdownOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (sourceDropdownRef.current && !sourceDropdownRef.current.contains(event.target as Node)) {
        setIsSourceDropdownOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsSourceDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isSourceDropdownOpen]);

  // Virtualized table scroll state
  const tableContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const ROW_HEIGHT = 76;
  const VIEWPORT_HEIGHT = 640;

  useEffect(() => {
    if (!initialFilterIntent) return;
    if (initialFilterIntent === 'revalider') {
      setOnlyRevalidate(true);
      setFilterGpsStatus('all');
      setFilterGpsLevel('all');
      setViewMode('table');
      onConsumeFilterIntent?.();
    } else if (initialFilterIntent === 'with_gps') {
      setOnlyRevalidate(false);
      setFilterGpsStatus('with_gps');
      setFilterGpsLevel('all');
      setViewMode('table');
      onConsumeFilterIntent?.();
    } else if (initialFilterIntent === 'without_gps') {
      setOnlyRevalidate(false);
      setFilterGpsStatus('without_gps');
      setFilterGpsLevel('all');
      setViewMode('table');
      onConsumeFilterIntent?.();
    } else if (initialFilterIntent === 'precis') {
      setOnlyRevalidate(false);
      setFilterGpsStatus('with_gps');
      setFilterGpsLevel('precis');
      setViewMode('table');
      onConsumeFilterIntent?.();
    }
  }, [initialFilterIntent, onConsumeFilterIntent]);

  // Supabase mutation and loading states
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isGeocodingBatch, setIsGeocodingBatch] = useState(false);
  const [batchGeocodeReport, setBatchGeocodeReport] = useState<any | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Selection & Modal states
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  const [editLat, setEditLat] = useState<string>('');
  const [editLng, setEditLng] = useState<string>('');
  const [editBirthYear, setEditBirthYear] = useState<string>('');

  // Position Correction Modal state
  const [correctingEmployee, setCorrectingEmployee] = useState<Employee | null>(null);
  const [correctionCoords, setCorrectionCoords] = useState<Coordinates | null>(null);
  const [correctionInput, setCorrectionInput] = useState('');
  const [correctionWilaya, setCorrectionWilaya] = useState('');
  const [correctionSourceLocalisation, setCorrectionSourceLocalisation] = useState<LocationDataSource>('Saisi Manuel sur APP.');
  const [correctionError, setCorrectionError] = useState<string | null>(null);
  const [isSavingCorrection, setIsSavingCorrection] = useState(false);
  
  // Excel / CSV Importer modal state
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);

  const showActionFeedback = (type: 'success' | 'error', message: string) => {
    setActionFeedback({ type, message });
    setTimeout(() => setActionFeedback(null), 4000);
  };
  
  const [reviewProp, setReviewProp] = useState<PropositionPosition | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const handleOpenEditModal = (emp: Employee) => {
    const birthYear = getEmployeeBirthYear(emp);
    setEditingEmployee({
      ...emp,
      anneeNaissance: birthYear,
      sourceLocalisation: resolveLocationDataSource(emp),
    });
    setEditLat(emp.gps ? emp.gps.lat.toString() : '');
    setEditLng(emp.gps ? emp.gps.lng.toString() : '');
    setEditBirthYear(birthYear !== undefined ? String(birthYear) : '');
    setSubmitError(null);
    setIsEditModalOpen(true);
  };

  const handleOpenCreateModal = () => {
    setEditingEmployee({
      id: `emp-${Date.now()}`,
      badge: `EMP-${Math.floor(2000 + Math.random() * 8000)}`,
      nom: '',
      telephone: '',
      anneeNaissance: undefined,
      dateNaissance: undefined,
      adresse: '',
      wilaya: 'Oran',
      daira: 'Bethioua',
      commune: 'Bethioua',
      region: 'Oran Est',
      hasGps: false,
      sourceLocalisation: 'Saisi Manuel sur APP.',
      modeRamassage: 'repere',
      groupeId: 'G1',
      actif: true,
      dateEntree: new Date().toISOString().split('T')[0],
      consentementDonnees: true,
    });
    setEditLat('');
    setEditLng('');
    setEditBirthYear('');
    setSubmitError(null);
    setIsEditModalOpen(true);
  };

  // Completeness Statistics
  const completenessStats = useMemo(() => {
    let missingGpsCount = 0;
    let missingAddressCount = 0;
    let missingPhoneCount = 0;
    let totalIncomplete = 0;

    for (const emp of employees) {
      const comp = checkEmployeeDataCompleteness(emp);
      if (!comp.isComplete) totalIncomplete++;
      if (comp.missingGps) missingGpsCount++;
      if (comp.missingAddress) missingAddressCount++;
      if (comp.missingPhone) missingPhoneCount++;
    }

    const withGpsCount = employees.length - missingGpsCount;
    const withGpsPct = employees.length > 0 ? Math.round((withGpsCount / employees.length) * 100) : 0;

    return {
      missingGpsCount,
      withGpsCount,
      withGpsPct,
      missingAddressCount,
      missingPhoneCount,
      totalIncomplete,
    };
  }, [employees]);

  const gpsConfig = useMemo(() => StorageService.getGpsConfig(), []);

  // Memoized GPS precision classifications and counter summary
  const { gpsClassifications, gpsLevelCounts, locationSourceCounts } = useMemo(() => {
    const map = new Map<string, ReturnType<typeof classerPrecisionGps>>();
    const counts = {
      precis: 0,
      approximatif: 0,
      defaut_commune: 0,
      defaut_daira: 0,
      defaut_wilaya: 0,
      defaut_all: 0,
      suspect: 0,
      aucun: 0,
      aRevalider: 0,
    };
    const sourceCounts: Record<LocationDataSource, number> = {
      Dossier: 0,
      'Saisi Manuel sur APP.': 0,
      GeoCode: 0,
    };

    for (const emp of employees) {
      const cls = classerPrecisionGps(emp, employees, gpsConfig);
      map.set(emp.id, cls);
      counts[cls.niveau]++;
      if (cls.niveau.includes('defaut')) counts.defaut_all++;
      if (cls.revalidationRequise || emp.gpsRevalidationRequise) counts.aRevalider++;
      const locSrc = resolveLocationDataSource(emp);
      sourceCounts[locSrc]++;
    }

    return { gpsClassifications: map, gpsLevelCounts: counts, locationSourceCounts: sourceCounts };
  }, [employees, gpsConfig]);

  // In-app non-blocking deletion modal (works reliably inside iframes and sandboxes)
  const [deleteModal, setDeleteModal] = useState<{
    isOpen: boolean;
    type: 'single' | 'bulk';
    employee?: Employee;
    count?: number;
  } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleOpenDeleteModal = (emp: Employee) => {
    setDeleteError(null);
    setDeleteModal({
      isOpen: true,
      type: 'single',
      employee: emp,
    });
  };

  const handleOpenBulkDeleteModal = () => {
    if (selectedIds.size === 0) return;
    setDeleteError(null);
    setDeleteModal({
      isOpen: true,
      type: 'bulk',
      count: selectedIds.size,
    });
  };

  const handleConfirmExecuteDelete = async () => {
    if (!deleteModal) return;
    setIsDeleting(true);
    setDeleteError(null);

    try {
      if (deleteModal.type === 'single' && deleteModal.employee) {
        const emp = deleteModal.employee;
        const res = await deleteEmployeeInSupabase(emp.badge, emp.id);
        if (!res.success) {
          setDeleteError(`Échec de la suppression dans Supabase : ${res.error || 'Erreur réseau'}`);
          setIsDeleting(false);
          return;
        }

        const updated = employees.filter((e) => e.id !== emp.id && e.badge !== emp.badge);
        onSaveEmployees(updated, { skipRemoteSync: true });
        if (selectedIds.has(emp.id)) {
          const next = new Set(selectedIds);
          next.delete(emp.id);
          setSelectedIds(next);
        }
        onLogAudit('SUPPRESSION_EMPLOYE', emp.badge, `Collaborateur ${emp.nom} (${emp.badge}) supprimé de Supabase.`);
        setActionFeedback({ type: 'success', message: `Collaborateur ${emp.nom} (${emp.badge}) supprimé avec succès de Supabase.` });
        setTimeout(() => setActionFeedback(null), 3500);
        setDeleteModal(null);
      } else if (deleteModal.type === 'bulk') {
        const toDelete = employees.filter((e) => selectedIds.has(e.id));
        const res = await deleteEmployeesBulkInSupabase(toDelete.map((e) => ({ badge: e.badge, id: e.id })));

        if (!res.success) {
          setDeleteError(`Échec de la suppression en masse dans Supabase : ${res.error || 'Erreur réseau'}`);
          setIsDeleting(false);
          return;
        }

        const deletedBadges = new Set(toDelete.map((e) => e.badge));
        const deletedIds = new Set(toDelete.map((e) => e.id));
        const updated = employees.filter((e) => !deletedBadges.has(e.badge) && !deletedIds.has(e.id));
        onSaveEmployees(updated, { skipRemoteSync: true });
        setSelectedIds(new Set());
        onLogAudit('SUPPRESSION_MASSE_EMPLOYES', 'Employés', `${toDelete.length} collaborateurs supprimés dans Supabase.`);
        setActionFeedback({ type: 'success', message: `${toDelete.length} collaborateurs supprimés avec succès de Supabase.` });
        setTimeout(() => setActionFeedback(null), 3500);
        setDeleteModal(null);
      }
    } catch (err: any) {
      setDeleteError(`Erreur inattendue : ${err.message}`);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleBulkActivate = async () => {
    if (selectedIds.size === 0) return;
    const count = selectedIds.size;
    const previousById = new Map(employees.map((e) => [e.id, e]));
    const updated = employees.map((e) => (selectedIds.has(e.id) ? { ...e, actif: true } : e));
    const changed = updated.filter((e) => selectedIds.has(e.id));

    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline && onEnqueueOffline) {
      changed.forEach((emp) => {
        const prev = previousById.get(emp.id);
        onEnqueueOffline('employe_update', emp, {
          entityId: emp.badge,
          entityLabel: `${emp.nom} (${emp.badge})`,
          baseVersion: prev?.version,
          baseUpdatedAt: prev?.updatedAt,
          baseSnapshot: prev,
        });
      });
      onSaveEmployees(updated, { skipRemoteSync: true });
      setSelectedIds(new Set());
      showActionFeedback('success', `${count} employé(s) activé(s) hors ligne (mis en file d'attente).`);
      return;
    }

    const res = await batchUpsertEmployeesInSupabase(changed);
    if (!res.success) {
      if (isNetworkOfflineError(res.error) && onEnqueueOffline) {
        changed.forEach((emp) => {
          const prev = previousById.get(emp.id);
          onEnqueueOffline('employe_update', emp, {
            entityId: emp.badge,
            entityLabel: `${emp.nom} (${emp.badge})`,
            baseVersion: prev?.version,
            baseUpdatedAt: prev?.updatedAt,
            baseSnapshot: prev,
          });
        });
        onSaveEmployees(updated, { skipRemoteSync: true });
        setSelectedIds(new Set());
        showActionFeedback('success', `${count} employé(s) activé(s) hors ligne (mis en file d'attente).`);
        return;
      }
      showActionFeedback('error', `Échec d'activation dans Supabase : ${res.error || 'Erreur API'}. Modification annulée.`);
      return;
    }

    onSaveEmployees(updated, { skipRemoteSync: true });
    setSelectedIds(new Set());
    onLogAudit('ACTIVATION_MASSE', 'Employés', `${count} employés activés.`);
    showActionFeedback('success', `${count} employé(s) activé(s) et confirmé(s) dans Supabase.`);
  };

  // Cascading lists for filter
  const availableDairas = useMemo(() => {
    if (filterWilaya === 'all') return [];
    const list = COMMUNES_REF.filter((c) => c.wilaya === filterWilaya).map((c) => c.daira);
    return Array.from(new Set(list));
  }, [filterWilaya]);

  const availableCommunes = useMemo(() => {
    let list = COMMUNES_REF;
    if (filterWilaya !== 'all') list = list.filter((c) => c.wilaya === filterWilaya);
    if (filterDaira !== 'all') list = list.filter((c) => c.daira === filterDaira);
    return Array.from(new Set(list.map((c) => c.nom)));
  }, [filterWilaya, filterDaira]);

  // Cascading lists for editing employee
  const wilayasList = useMemo(() => Array.from(new Set(COMMUNES_REF.map((c) => c.wilaya))), []);

  const editDairas = useMemo(() => {
    if (!editingEmployee?.wilaya) return [];
    const set = new Set(COMMUNES_REF.filter((c) => c.wilaya === editingEmployee.wilaya).map((c) => c.daira));
    if (editingEmployee.daira) set.add(editingEmployee.daira);
    return Array.from(set);
  }, [editingEmployee?.wilaya, editingEmployee?.daira]);

  const editCommunes = useMemo(() => {
    if (!editingEmployee?.wilaya) return [];
    let list = COMMUNES_REF.filter((c) => c.wilaya === editingEmployee.wilaya);
    if (editingEmployee.daira) {
      list = list.filter((c) => c.daira === editingEmployee.daira);
    }
    const set = new Set(list.map((c) => c.nom));
    if (editingEmployee.commune) set.add(editingEmployee.commune);
    return Array.from(set);
  }, [editingEmployee?.wilaya, editingEmployee?.daira, editingEmployee?.commune]);

  const handleWilayaChange = (newWilaya: string) => {
    if (!editingEmployee) return;
    const firstDaira = COMMUNES_REF.find((c) => c.wilaya === newWilaya)?.daira || '';
    const firstCommune = COMMUNES_REF.find((c) => c.wilaya === newWilaya && c.daira === firstDaira)?.nom || '';
    const firstRegion = COMMUNES_REF.find((c) => c.wilaya === newWilaya && c.nom === firstCommune)?.region || '';
    setEditingEmployee({
      ...editingEmployee,
      wilaya: newWilaya,
      daira: firstDaira,
      commune: firstCommune,
      region: firstRegion,
    });
  };

  const handleDairaChange = (newDaira: string) => {
    if (!editingEmployee) return;
    const firstCommune = COMMUNES_REF.find((c) => c.wilaya === editingEmployee.wilaya && c.daira === newDaira)?.nom || '';
    const firstRegion = COMMUNES_REF.find((c) => c.wilaya === editingEmployee.wilaya && c.nom === firstCommune)?.region || '';
    setEditingEmployee({
      ...editingEmployee,
      daira: newDaira,
      commune: firstCommune,
      region: firstRegion,
    });
  };

  const handleCommuneChange = (newCommune: string) => {
    if (!editingEmployee) return;
    const match = COMMUNES_REF.find((c) => c.wilaya === editingEmployee.wilaya && c.nom === newCommune);
    setEditingEmployee({
      ...editingEmployee,
      commune: newCommune,
      region: match?.region || editingEmployee.region,
    });
  };

  // Filtered & sorted list
  const filteredEmployees = useMemo(() => {
    const base = employees.filter((emp) => {
      if (filterGroup !== 'all' && emp.groupeId !== filterGroup) return false;
      if (filterWilaya !== 'all' && emp.wilaya !== filterWilaya) return false;
      if (filterDaira !== 'all' && emp.daira !== filterDaira) return false;
      if (filterCommune !== 'all' && emp.commune !== filterCommune) return false;
      if (filterMode !== 'all' && emp.modeRamassage !== filterMode) return false;
      if (filterGpsStatus === 'with_gps' && (!emp.hasGps || !emp.gps)) return false;
      if (filterGpsStatus === 'without_gps' && emp.hasGps && emp.gps) return false;

      const cls = gpsClassifications.get(emp.id) || classerPrecisionGps(emp, employees, gpsConfig);
      if (filterGpsLevel !== 'all') {
        if (filterGpsLevel === 'defaut_all') {
          if (!cls.niveau.includes('defaut')) return false;
        } else if (cls.niveau !== filterGpsLevel) {
          return false;
        }
      }
      if (onlyRevalidate && !cls.revalidationRequise && !emp.gpsRevalidationRequise) {
        return false;
      }
      if (
        selectedLocationSources.length > 0 &&
        !selectedLocationSources.includes(resolveLocationDataSource(emp))
      ) {
        return false;
      }

      // Completeness / Anomaly filter
      if (filterCompleteness !== 'all') {
        const anomaly = checkEmployeeAnomalies(emp);
        const comp = checkEmployeeDataCompleteness(emp);
        if (filterCompleteness === 'incomplete' && !anomaly.hasAnomalies) return false;
        if (filterCompleteness === 'anomalies_adresse' && !anomaly.missingAddress) return false;
        if (filterCompleteness === 'anomalies_gps' && !anomaly.missingGps && !anomaly.gpsOutOfZone) return false;
        if (filterCompleteness === 'missing_address' && !comp.missingAddress) return false;
        if (filterCompleteness === 'missing_gps' && !comp.missingGps) return false;
        if (filterCompleteness === 'missing_phone' && !comp.missingPhone) return false;
      }

      if (searchText.trim()) {
        const q = searchText.toLowerCase();
        const matchName = emp.nom.toLowerCase().includes(q);
        const matchBadge = emp.badge.toLowerCase().includes(q);
        const matchAddr = emp.adresse.toLowerCase().includes(q);
        const matchCommune = emp.commune.toLowerCase().includes(q);
        if (!matchName && !matchBadge && !matchAddr && !matchCommune) return false;
      }

      return true;
    });

    if (sortByGpsLevel !== 'none') {
      return [...base].sort((a, b) => {
        const clsA = gpsClassifications.get(a.id) || classerPrecisionGps(a, employees, gpsConfig);
        const clsB = gpsClassifications.get(b.id) || classerPrecisionGps(b, employees, gpsConfig);
        const orderA = getGpsBadgeMeta(clsA.niveau).sortOrder;
        const orderB = getGpsBadgeMeta(clsB.niveau).sortOrder;
        return sortByGpsLevel === 'level_asc' ? orderA - orderB : orderB - orderA;
      });
    }

    return base;
  }, [
    employees,
    gpsClassifications,
    gpsConfig,
    filterGroup,
    filterWilaya,
    filterDaira,
    filterCommune,
    filterGpsStatus,
    filterGpsLevel,
    selectedLocationSources,
    onlyRevalidate,
    sortByGpsLevel,
    filterMode,
    filterCompleteness,
    searchText,
  ]);

  // Reset virtual scroll position when filters change
  useEffect(() => {
    setScrollTop(0);
    if (tableContainerRef.current) {
      tableContainerRef.current.scrollTop = 0;
    }
  }, [
    searchText,
    filterGroup,
    filterWilaya,
    filterDaira,
    filterCommune,
    filterGpsStatus,
    filterGpsLevel,
    selectedLocationSources,
    onlyRevalidate,
    sortByGpsLevel,
    filterMode,
    filterCompleteness,
  ]);

  const filteredGeocodedCount = useMemo(() => {
    return filteredEmployees.filter(
      (e) => e.hasGps && e.gps && typeof e.gps.lat === 'number' && typeof e.gps.lng === 'number' && !isNaN(e.gps.lat) && !isNaN(e.gps.lng)
    ).length;
  }, [filteredEmployees]);

  // Bulk Actions (EF-24)
  const handleSelectAll = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.checked) {
      setSelectedIds(new Set(filteredEmployees.map((e) => e.id)));
    } else {
      setSelectedIds(new Set());
    }
  };

  const handleToggleSelect = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const handleBulkDeactivate = async () => {
    if (selectedIds.size === 0) return;
    const count = selectedIds.size;
    const previousById = new Map(employees.map((e) => [e.id, e]));
    const updated = employees.map((e) => (selectedIds.has(e.id) ? { ...e, actif: false } : e));
    const changed = updated.filter((e) => selectedIds.has(e.id));

    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline && onEnqueueOffline) {
      changed.forEach((emp) => {
        const prev = previousById.get(emp.id);
        onEnqueueOffline('employe_update', emp, {
          entityId: emp.badge,
          entityLabel: `${emp.nom} (${emp.badge})`,
          baseVersion: prev?.version,
          baseUpdatedAt: prev?.updatedAt,
          baseSnapshot: prev,
        });
      });
      onSaveEmployees(updated, { skipRemoteSync: true });
      setSelectedIds(new Set());
      showActionFeedback('success', `${count} employé(s) désactivé(s) hors ligne (mis en file d'attente).`);
      return;
    }

    const res = await batchUpsertEmployeesInSupabase(changed);
    if (!res.success) {
      if (isNetworkOfflineError(res.error) && onEnqueueOffline) {
        changed.forEach((emp) => {
          const prev = previousById.get(emp.id);
          onEnqueueOffline('employe_update', emp, {
            entityId: emp.badge,
            entityLabel: `${emp.nom} (${emp.badge})`,
            baseVersion: prev?.version,
            baseUpdatedAt: prev?.updatedAt,
            baseSnapshot: prev,
          });
        });
        onSaveEmployees(updated, { skipRemoteSync: true });
        setSelectedIds(new Set());
        showActionFeedback('success', `${count} employé(s) désactivé(s) hors ligne (mis en file d'attente).`);
        return;
      }
      showActionFeedback('error', `Échec de désactivation dans Supabase : ${res.error || 'Erreur API'}. Modification annulée.`);
      return;
    }

    onSaveEmployees(updated, { skipRemoteSync: true });
    setSelectedIds(new Set());
    onLogAudit('DESACTIVATION_MASSE', 'Employés', `${count} employés désactivés.`);
    showActionFeedback('success', `${count} employé(s) désactivé(s) et confirmé(s) dans Supabase.`);
  };

  const handleBulkGroupAssign = async (newGroup: string) => {
    if (selectedIds.size === 0) return;
    const count = selectedIds.size;
    const previousById = new Map(employees.map((e) => [e.id, e]));
    const updated = employees.map((e) => (selectedIds.has(e.id) ? { ...e, groupeId: newGroup } : e));
    const changed = updated.filter((e) => selectedIds.has(e.id));

    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline && onEnqueueOffline) {
      changed.forEach((emp) => {
        const prev = previousById.get(emp.id);
        onEnqueueOffline('employe_update', emp, {
          entityId: emp.badge,
          entityLabel: `${emp.nom} (${emp.badge})`,
          baseVersion: prev?.version,
          baseUpdatedAt: prev?.updatedAt,
          baseSnapshot: prev,
        });
      });
      onSaveEmployees(updated, { skipRemoteSync: true });
      setSelectedIds(new Set());
      showActionFeedback('success', `${count} employé(s) affecté(s) au groupe ${newGroup} hors ligne (mis en file).`);
      return;
    }

    const res = await batchUpsertEmployeesInSupabase(changed);
    if (!res.success) {
      if (isNetworkOfflineError(res.error) && onEnqueueOffline) {
        changed.forEach((emp) => {
          const prev = previousById.get(emp.id);
          onEnqueueOffline('employe_update', emp, {
            entityId: emp.badge,
            entityLabel: `${emp.nom} (${emp.badge})`,
            baseVersion: prev?.version,
            baseUpdatedAt: prev?.updatedAt,
            baseSnapshot: prev,
          });
        });
        onSaveEmployees(updated, { skipRemoteSync: true });
        setSelectedIds(new Set());
        showActionFeedback('success', `${count} employé(s) affecté(s) au groupe ${newGroup} hors ligne (mis en file).`);
        return;
      }
      showActionFeedback('error', `Échec d'affectation dans Supabase : ${res.error || 'Erreur API'}. Modification annulée.`);
      return;
    }

    onSaveEmployees(updated, { skipRemoteSync: true });
    setSelectedIds(new Set());
    onLogAudit('AFFECTATION_GROUPE_MASSE', 'Employés', `${count} employés affectés à ${newGroup}.`);
    showActionFeedback('success', `${count} employé(s) affecté(s) au groupe ${newGroup} dans Supabase.`);
  };

  // Bulk mark selected employees as requiring GPS revalidation
  const handleBulkMarkRevalidate = async () => {
    if (selectedIds.size === 0) return;
    const count = selectedIds.size;
    const previousById = new Map(employees.map((e) => [e.id, e]));
    const updated = employees.map((e) =>
      selectedIds.has(e.id) ? { ...e, gpsRevalidationRequise: true } : e
    );
    const changed = updated.filter((e) => selectedIds.has(e.id));

    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline && onEnqueueOffline) {
      changed.forEach((emp) => {
        const prev = previousById.get(emp.id);
        onEnqueueOffline('employe_update', emp, {
          entityId: emp.badge,
          entityLabel: `${emp.nom} (${emp.badge})`,
          baseVersion: prev?.version,
          baseUpdatedAt: prev?.updatedAt,
          baseSnapshot: prev,
        });
      });
      clearGpsClassificationCache();
      onSaveEmployees(updated, { skipRemoteSync: true });
      setSelectedIds(new Set());
      showActionFeedback('success', `${count} employé(s) marqué(s) hors ligne (mis en file d'attente).`);
      return;
    }

    const res = await batchUpsertEmployeesInSupabase(changed);
    if (!res.success) {
      if (isNetworkOfflineError(res.error) && onEnqueueOffline) {
        changed.forEach((emp) => {
          const prev = previousById.get(emp.id);
          onEnqueueOffline('employe_update', emp, {
            entityId: emp.badge,
            entityLabel: `${emp.nom} (${emp.badge})`,
            baseVersion: prev?.version,
            baseUpdatedAt: prev?.updatedAt,
            baseSnapshot: prev,
          });
        });
        clearGpsClassificationCache();
        onSaveEmployees(updated, { skipRemoteSync: true });
        setSelectedIds(new Set());
        showActionFeedback('success', `${count} employé(s) marqué(s) hors ligne (mis en file d'attente).`);
        return;
      }
      showActionFeedback('error', `Échec de marquage dans Supabase : ${res.error || 'Erreur API'}. Modification annulée.`);
      return;
    }

    clearGpsClassificationCache();
    onSaveEmployees(updated, { skipRemoteSync: true });
    setSelectedIds(new Set());
    onLogAudit(
      'MARQUAGE_REVALIDATION_MASSE',
      'Employés',
      `${count} employé(s) marqué(s) « À revalider » (GPS).`
    );
    showActionFeedback('success', `${count} employé(s) marqué(s) pour revalidation GPS dans Supabase.`);
  };

  // Inline update of Location Data Source dropdown from table row (confirmed BEFORE UI commit)
  const handleInlineSourceLocalisationChange = async (emp: Employee, nextSource: LocationDataSource) => {
    const updatedEmp: Employee = {
      ...emp,
      sourceLocalisation: nextSource,
      ...(nextSource === 'Saisi Manuel sur APP.' && !emp.gpsSource ? { gpsSource: 'manuel' } : {}),
      ...(nextSource === 'GeoCode' && !emp.gpsSource ? { gpsSource: 'geocodage_adresse' } : {}),
      ...(nextSource === 'Dossier' && !emp.gpsSource ? { gpsSource: 'import' } : {}),
    };
    const updatedList = employees.map((e) => (e.id === emp.id ? updatedEmp : e));

    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline && onEnqueueOffline) {
      onEnqueueOffline('employe_update', updatedEmp, {
        entityId: updatedEmp.badge,
        entityLabel: `${updatedEmp.nom} (${updatedEmp.badge})`,
        baseVersion: emp.version,
        baseUpdatedAt: emp.updatedAt,
        baseSnapshot: emp,
      });
      onSaveEmployees(updatedList, { skipRemoteSync: true });
      showActionFeedback('success', `Source de ${emp.nom} mise en file hors ligne (${nextSource}).`);
      return;
    }

    const res = await updateEmployeeInSupabase(updatedEmp);
    if (!res.success) {
      if (isNetworkOfflineError(res.error) && onEnqueueOffline) {
        onEnqueueOffline('employe_update', updatedEmp, {
          entityId: updatedEmp.badge,
          entityLabel: `${updatedEmp.nom} (${updatedEmp.badge})`,
          baseVersion: emp.version,
          baseUpdatedAt: emp.updatedAt,
          baseSnapshot: emp,
        });
        onSaveEmployees(updatedList, { skipRemoteSync: true });
        showActionFeedback('success', `Source de ${emp.nom} mise en file hors ligne (${nextSource}).`);
        return;
      }
      showActionFeedback('error', `Échec de mise à jour Supabase : ${res.error}. Modification annulée.`);
      return;
    }

    onSaveEmployees(updatedList, { skipRemoteSync: true });
    onLogAudit(
      'MODIFICATION_SOURCE_LOCALISATION',
      emp.badge,
      `Source des données de localisation modifiée vers "${nextSource}" pour ${emp.nom}.`
    );
    showActionFeedback('success', `Source de localisation de ${emp.nom} mise à jour : ${nextSource}.`);
  };

  // Toggle select all filtered employees button
  const areAllFilteredSelected = useMemo(
    () => filteredEmployees.length > 0 && filteredEmployees.every((e) => selectedIds.has(e.id)),
    [filteredEmployees, selectedIds]
  );

  const handleToggleSelectAllFiltered = () => {
    if (areAllFilteredSelected) {
      const next = new Set(selectedIds);
      filteredEmployees.forEach((e) => next.delete(e.id));
      setSelectedIds(next);
    } else {
      const next = new Set(selectedIds);
      filteredEmployees.forEach((e) => next.add(e.id));
      setSelectedIds(next);
    }
  };

  const formatLocationSourceShortLabel = (src: LocationDataSource) =>
    src === 'Saisi Manuel sur APP.' ? 'Saisi Manuel' : src;

  const toggleLocationSource = (src: LocationDataSource) => {
    setSelectedLocationSources((prev) =>
      prev.includes(src) ? prev.filter((item) => item !== src) : [...prev, src]
    );
  };

  const activeCriteriaCount = useMemo(() => {
    let count = 0;
    if (searchText.trim()) count++;
    if (filterGroup !== 'all') count++;
    if (filterWilaya !== 'all') count++;
    if (filterDaira !== 'all') count++;
    if (filterCommune !== 'all') count++;
    if (filterGpsStatus !== 'all') count++;
    if (filterGpsLevel !== 'all') count++;
    if (selectedLocationSources.length > 0) count++;
    if (onlyRevalidate) count++;
    if (filterMode !== 'all') count++;
    if (filterCompleteness !== 'all') count++;
    return count;
  }, [
    searchText,
    filterGroup,
    filterWilaya,
    filterDaira,
    filterCommune,
    filterGpsStatus,
    filterGpsLevel,
    selectedLocationSources,
    onlyRevalidate,
    filterMode,
    filterCompleteness,
  ]);

  const handleResetAllFilters = () => {
    setSearchText('');
    setFilterGroup('all');
    setFilterWilaya('all');
    setFilterDaira('all');
    setFilterCommune('all');
    setFilterGpsStatus('all');
    setFilterGpsLevel('all');
    setSelectedLocationSources([]);
    setOnlyRevalidate(false);
    setSortByGpsLevel('none');
    setFilterMode('all');
    setFilterCompleteness('all');
    setIsSourceDropdownOpen(false);
  };

  const getFilteredExportFilename = (ext: 'csv' | 'pdf' = 'csv') => {
    const parts: string[] = ['employes_ramassage'];
    if (selectedLocationSources.length > 0) {
      const sourceSlugs = selectedLocationSources.map((src) =>
        formatLocationSourceShortLabel(src)
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_|_$/g, '')
      );
      parts.push(...sourceSlugs);
    }
    if (filterWilaya !== 'all') {
      parts.push(
        filterWilaya
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
      );
    }
    if (filterGroup !== 'all') parts.push(filterGroup.toLowerCase());
    if (parts.length === 1) {
      return activeCriteriaCount > 0
        ? `employes_points_ramassage_filtres.${ext}`
        : `employes_points_ramassage_tosyali.${ext}`;
    }
    return `${parts.join('_')}_filtres.${ext}`;
  };

  const getActiveFilterSummary = (): string => {
    const summary: string[] = [];
    if (filterWilaya !== 'all') summary.push(`Wilaya: ${filterWilaya}`);
    if (filterDaira !== 'all') summary.push(`Daïra: ${filterDaira}`);
    if (filterCommune !== 'all') summary.push(`Commune: ${filterCommune}`);
    if (filterGroup !== 'all') summary.push(`Groupe: ${filterGroup}`);
    if (filterGpsStatus !== 'all') {
      summary.push(filterGpsStatus === 'with_gps' ? 'Avec GPS' : 'Sans GPS');
    }
    if (selectedLocationSources.length > 0) {
      summary.push(`Sources: ${selectedLocationSources.map(formatLocationSourceShortLabel).join(', ')}`);
    }
    if (searchText.trim()) summary.push(`Recherche: "${searchText.trim()}"`);
    return summary.length > 0 ? summary.join(' | ') : 'Liste complète';
  };

  const handleExportFilteredCsv = () => {
    if (filteredEmployees.length === 0) {
      showActionFeedback('error', 'Aucun employé correspondant aux filtres actifs à exporter.');
      return;
    }
    const filename = getFilteredExportFilename('csv');
    exportEmployeesToCsv(filteredEmployees, filename, role === 'lecteur', gpsConfig, employees, reperes);
    const sourcesDesc =
      selectedLocationSources.length > 0
        ? selectedLocationSources.map(formatLocationSourceShortLabel).join(', ')
        : 'Toutes';
    onLogAudit(
      'EXPORT_RESULTAT_FILTRE_CSV',
      'Employés',
      `${filteredEmployees.length} employé(s) et points de ramassage exportés (${filename}) · Sources : ${sourcesDesc} · Critères actifs : ${activeCriteriaCount}.`
    );
    showActionFeedback(
      'success',
      `Export CSV terminé : ${filteredEmployees.length} employé(s) avec points de ramassage (${filename}).`
    );
  };

  const handleExportEmployeesPdf = (
    targetList: Employee[] = filteredEmployees,
    customTitle?: string,
    customFilename?: string
  ) => {
    if (targetList.length === 0) {
      showActionFeedback('error', 'Aucun employé correspondant aux filtres actifs à exporter en PDF.');
      return;
    }
    setIsExportingPdf(true);
    window.setTimeout(() => {
      try {
        const filename = customFilename || getFilteredExportFilename('pdf');
        const res = exportEmployeesToPdf(targetList, reperes, {
          filename,
          title: customTitle || 'Liste des Employés & Points de Ramassage Associés',
          filterSummary: customTitle ? `Sélection manuelle (${targetList.length} employé(s))` : getActiveFilterSummary(),
          hideSensitive: role === 'lecteur',
          allEmployeesContext: employees,
        });
        onLogAudit(
          'EXPORT_EMPLOYES_PDF',
          'Employés',
          `${res.exportedCount} employé(s) exportés en PDF (${res.filename}) · ${res.attachedCount} rattachés à un repère, ${res.domicileCount} à domicile.`
        );
        showActionFeedback(
          'success',
          `Export PDF généré : ${res.exportedCount} employé(s) (${res.attachedCount} rattachés à un repère) — ${res.filename}.`
        );
      } catch (err) {
        console.error('Erreur export PDF employés:', err);
        showActionFeedback(
          'error',
          err instanceof Error ? `Erreur export PDF : ${err.message}` : 'Erreur lors de la génération du PDF.'
        );
      } finally {
        setIsExportingPdf(false);
      }
    }, 20);
  };

  // Open dedicated Position Correction Modal
  const handleOpenCorrectionModal = (emp: Employee) => {
    setCorrectingEmployee(emp);
    const startCoords = emp.gps || null;
    setCorrectionCoords(startCoords);
    setCorrectionInput(startCoords ? `${startCoords.lat.toFixed(5)}, ${startCoords.lng.toFixed(5)}` : '');
    setCorrectionWilaya(emp.wilaya || 'Oran');
    setCorrectionSourceLocalisation('Saisi Manuel sur APP.');
    setCorrectionError(null);
  };

  const handleParseCorrectionInput = () => {
    const parsed = parseCoordinates(correctionInput);
    if (!parsed) {
      setCorrectionError('Format invalide. Formats acceptés : décimal (35.8055, -0.2520), DMS ou lien Google Maps / OpenStreetMap.');
      return;
    }
    setCorrectionCoords(parsed);
    const contourCheck = isPointInWilayaContour(parsed, correctionWilaya);
    setCorrectionError(contourCheck.inside ? null : contourCheck.reason || null);
  };

  const handleSavePositionCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctingEmployee || !correctionCoords) {
      setCorrectionError('Veuillez sélectionner ou saisir une position GPS valide sur la carte.');
      return;
    }

    const contourCheck = isPointInWilayaContour(correctionCoords, correctionWilaya);
    if (!contourCheck.inside) {
      setCorrectionError(
        `${contourCheck.reason} Veuillez déplacer le marqueur dans la wilaya déclarée (${correctionWilaya}) ou adapter la wilaya.`
      );
      return;
    }

    setIsSavingCorrection(true);
    setCorrectionError(null);

    try {
      const nowIso = new Date().toISOString();
      const autoLoc = autoDetermineLocation(correctionCoords);
      const validateur = role === 'admin' ? 'Administrateur' : 'Planificateur';

      const candidate: Employee = {
        ...correctingEmployee,
        wilaya: correctionWilaya,
        daira: autoLoc.daira || correctingEmployee.daira,
        commune: autoLoc.commune || correctingEmployee.commune,
        region: autoLoc.region || correctingEmployee.region,
        gps: correctionCoords,
        hasGps: true,
        gpsPrecision: 10,
        gpsSource: 'manuel',
        sourceLocalisation: correctionSourceLocalisation,
        gpsRevalidationRequise: false,
        gpsRevalideLe: nowIso,
        gpsRevalidePar: validateur,
        gpsDate: nowIso.split('T')[0],
        dateDerniereValidation: nowIso,
      };

      clearGpsClassificationCache();
      const newCls = classerPrecisionGps(candidate, employees, gpsConfig);
      const finalEmp: Employee = {
        ...candidate,
        gpsNiveau: newCls.niveau,
        gpsRevalidationRequise: newCls.revalidationRequise,
      };

      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (isOffline && onEnqueueOffline) {
        onEnqueueOffline('employe_update', finalEmp, {
          entityId: finalEmp.badge,
          entityLabel: `${finalEmp.nom} (${finalEmp.badge})`,
          baseVersion: correctingEmployee.version,
          baseUpdatedAt: correctingEmployee.updatedAt,
          baseSnapshot: correctingEmployee,
        });
        const updatedList = employees.map((item) => (item.id === finalEmp.id ? finalEmp : item));
        onSaveEmployees(updatedList, { skipRemoteSync: true });
        setCorrectingEmployee(null);
        showActionFeedback(
          'success',
          `Position GPS de ${finalEmp.nom} mise en file hors ligne (synchronisation à la reconnexion).`
        );
        return;
      }

      const res = await updateEmployeeInSupabase(finalEmp);
      if (!res.success) {
        if (isNetworkOfflineError(res.error) && onEnqueueOffline) {
          onEnqueueOffline('employe_update', finalEmp, {
            entityId: finalEmp.badge,
            entityLabel: `${finalEmp.nom} (${finalEmp.badge})`,
            baseVersion: correctingEmployee.version,
            baseUpdatedAt: correctingEmployee.updatedAt,
            baseSnapshot: correctingEmployee,
          });
          const updatedList = employees.map((item) => (item.id === finalEmp.id ? finalEmp : item));
          onSaveEmployees(updatedList, { skipRemoteSync: true });
          setCorrectingEmployee(null);
          showActionFeedback(
            'success',
            `Position GPS de ${finalEmp.nom} mise en file hors ligne (synchronisation à la reconnexion).`
          );
          return;
        }
        setCorrectionError(`Échec de l'enregistrement Supabase : ${res.error}`);
        setIsSavingCorrection(false);
        return;
      }

      const updatedList = employees.map((item) => (item.id === finalEmp.id ? finalEmp : item));
      onSaveEmployees(updatedList, { skipRemoteSync: true });
      onLogAudit(
        'CORRECTION_POSITION_GPS',
        finalEmp.badge,
        `Position corrigée (${correctionSourceLocalisation}) pour ${finalEmp.nom} (${correctionCoords.lat.toFixed(5)}, ${correctionCoords.lng.toFixed(5)}) -> Niveau: ${getGpsBadgeMeta(newCls.niveau).label}.`
      );
      setCorrectingEmployee(null);
      showActionFeedback(
        'success',
        `Position GPS de ${finalEmp.nom} corrigée (${getGpsBadgeMeta(newCls.niveau).label}) et synchronisée !`
      );
    } catch (err: any) {
      setCorrectionError(`Erreur inattendue : ${err.message}`);
    } finally {
      setIsSavingCorrection(false);
    }
  };

  // Individual automatic geocoding from Address / Commune / Daïra / Wilaya
  const handleSingleGeocode = async (emp: Employee) => {
    const geoResult = geocodeEmployee(emp);
    if (!geoResult) {
      showActionFeedback(
        'error',
        `Impossible de géolocaliser automatiquement ${emp.nom} (${emp.badge}). Renseignez son adresse ou sa commune.`
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const mappedSource =
        geoResult.source === 'commune'
          ? 'defaut_commune'
          : geoResult.source === 'daira'
          ? 'defaut_daira'
          : geoResult.source === 'wilaya'
          ? 'defaut_wilaya'
          : geoResult.source === 'adresse'
          ? 'geocodage_adresse'
          : 'import';

      const updatedEmp: Employee = {
        ...emp,
        gps: geoResult.coords,
        hasGps: true,
        gpsPrecision: geoResult.precisionM,
        gpsSource: mappedSource,
        sourceLocalisation: 'GeoCode',
        gpsNiveau: mappedSource.startsWith('defaut_') ? (mappedSource as GpsNiveau) : 'approximatif',
        gpsRevalidationRequise: true,
        gpsDate: new Date().toISOString().split('T')[0],
        commune: emp.commune || geoResult.commune,
        daira: emp.daira || geoResult.daira,
        wilaya: emp.wilaya || geoResult.wilaya,
        region: emp.region || geoResult.region,
      };

      const res = await updateEmployeeInSupabase(updatedEmp);
      if (!res.success) {
        showActionFeedback('error', `Échec de l'enregistrement dans Supabase : ${res.error}`);
        return;
      }

      clearGpsClassificationCache();

      const updatedList = employees.map((e) => (e.id === emp.id ? updatedEmp : e));
      onSaveEmployees(updatedList, { skipRemoteSync: true });
      onLogAudit('GEOLOCALISATION_INDIVIDUELLE', emp.badge, `Géolocalisé via ${geoResult.matchedLocation} (${geoResult.source}).`);
      showActionFeedback(
        'success',
        `${emp.nom} géolocalisé avec succès : ${geoResult.coords.lat}, ${geoResult.coords.lng} (${geoResult.matchedLocation}) !`
      );
    } catch (err: any) {
      showActionFeedback('error', `Erreur : ${err.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Batch automatic geocoding for all employees without GPS
  const handleRunBatchGeocoding = async () => {
    setIsGeocodingBatch(true);
    try {
      const res = batchGeocodeEmployees(employees);
      if (res.geocodedCount === 0) {
        showActionFeedback(
          'error',
          'Tous les collaborateurs possèdent déjà des coordonnées GPS valides ou aucune localisation n a pu être déduite.'
        );
        setIsGeocodingBatch(false);
        return;
      }

      // Persist all new coordinates directly into Supabase
      const updates = res.updatedEmployees
        .filter((e) => {
          const old = employees.find((o) => o.badge === e.badge);
          return (!old?.hasGps || !old.gps) && e.hasGps && e.gps;
        })
        .map((e) => ({
          badge: e.badge,
          lat: e.gps!.lat,
          lng: e.gps!.lng,
          precision_m: e.gpsPrecision,
          gps_source: e.gpsSource,
          source_localisation: e.sourceLocalisation,
          gps_niveau: e.gpsNiveau,
          gps_revalidation_requise: e.gpsRevalidationRequise,
        }));

      const sbRes = await batchUpdateEmployeesGpsInSupabase(updates);

      clearGpsClassificationCache();
      onSaveEmployees(res.updatedEmployees, { skipRemoteSync: true });
      setBatchGeocodeReport({
        ...res,
        supabaseSavedCount: sbRes.count,
      });

      onLogAudit(
        'GEOLOCALISATION_MASSE',
        'Supabase & SIG',
        `${res.geocodedCount} collaborateurs géolocalisés (Adresse: ${res.bySourceCount.adresse}, Commune: ${res.bySourceCount.commune}, Daïra: ${res.bySourceCount.daira}, Wilaya: ${res.bySourceCount.wilaya}). ${sbRes.count} lignes enregistrées dans Supabase.`
      );
    } catch (err: any) {
      showActionFeedback('error', `Erreur lors de la géolocalisation en masse : ${err.message}`);
    } finally {
      setIsGeocodingBatch(false);
    }
  };

  const [isGeocodingInvalidBatch, setIsGeocodingInvalidBatch] = useState(false);
  const handleRunBatchGeocodeInvalid = async (overrideIds?: string[]) => {
    setIsGeocodingInvalidBatch(true);
    try {
      const targetIds =
        overrideIds && overrideIds.length > 0
          ? new Set(overrideIds)
          : selectedIds.size > 0
          ? selectedIds
          : undefined;
      const res = batchGeocodeInvalidEmployees(employees, targetIds);
      if (res.geocodedCount === 0) {
        showActionFeedback(
          'error',
          res.skippedCount > 0
            ? 'Les collaborateurs sélectionnés possèdent déjà une position GPS terrain validée.'
            : 'Aucune adresse invalide ou sélectionnée n a pu être géocodée (adresse, commune, daïra ou wilaya insuffisantes).'
        );
        return;
      }

      const updates = res.geocodedEmployees
        .filter((e) => e.gps)
        .map((e) => ({
          badge: e.badge,
          lat: e.gps!.lat,
          lng: e.gps!.lng,
          precision_m: e.gpsPrecision,
          gps_source: e.gpsSource,
          source_localisation: e.sourceLocalisation,
          gps_niveau: e.gpsNiveau,
          gps_revalidation_requise: e.gpsRevalidationRequise,
        }));

      const sbRes = await batchUpdateEmployeesGpsInSupabase(updates);

      clearGpsClassificationCache();
      onSaveEmployees(res.updatedEmployees, { skipRemoteSync: true });
      setBatchGeocodeReport({
        ...res,
        isInvalidBatch: true,
        supabaseSavedCount: sbRes.count,
      });

      onLogAudit(
        'GEOLOCALISATION_INVALIDES_MASSE',
        'Supabase & SIG',
        `${res.geocodedCount} adresses invalides / sélectionnées estimées par géocodage inversé (Adresse: ${res.bySourceCount.adresse}, Commune: ${res.bySourceCount.commune}, Daïra: ${res.bySourceCount.daira}, Wilaya: ${res.bySourceCount.wilaya}). ${sbRes.count} enregistrements mis à jour dans Supabase.`
      );
      showActionFeedback(
        'success',
        `${res.geocodedCount} adresses invalides estimées par géocodage inversé et enregistrées (${sbRes.count} dans Supabase) !`
      );
    } catch (err: any) {
      showActionFeedback('error', `Erreur lors du géocodage inversé des adresses invalides : ${err.message}`);
    } finally {
      setIsGeocodingInvalidBatch(false);
    }
  };

  const offshoreCount = useMemo(() => {
    return employees.filter(
      (e) => e.hasGps && e.gps && isLocationInSea(e.gps).inSea
    ).length;
  }, [employees]);

  const [isAdaptingOffshore, setIsAdaptingOffshore] = useState(false);
  const handleAdaptOffshoreEmployees = async (overrideIds?: string[]) => {
    setIsAdaptingOffshore(true);
    try {
      const targetIds =
        overrideIds && overrideIds.length > 0
          ? new Set(overrideIds)
          : selectedIds.size > 0
          ? selectedIds
          : undefined;
      const res = batchAdaptOffshoreEmployees(employees, targetIds);
      if (res.adaptedCount === 0) {
        showActionFeedback(
          'success',
          'Aucune position située en mer détectée parmi les collaborateurs ciblés (toutes sont sur la terre ferme).'
        );
        return;
      }

      const updates = res.adaptedEmployees
        .filter((e) => e.gps)
        .map((e) => ({
          badge: e.badge,
          lat: e.gps!.lat,
          lng: e.gps!.lng,
          precision_m: e.gpsPrecision,
          gps_source: e.gpsSource,
          source_localisation: e.sourceLocalisation,
          gps_niveau: e.gpsNiveau,
          gps_revalidation_requise: e.gpsRevalidationRequise,
        }));

      const sbRes = await batchUpdateEmployeesGpsInSupabase(updates);

      clearGpsClassificationCache();
      onSaveEmployees(res.updatedEmployees, { skipRemoteSync: true });

      onLogAudit(
        'RECALAGE_TERRE_DERIVE_GPS',
        'Employés / SIG',
        `${res.adaptedCount} localisation(s) en mer recalée(s) sur la terre ferme (dérive GPS corrigée). ${sbRes.count} enregistrements synchronisés dans Supabase.`
      );
      showActionFeedback(
        'success',
        `${res.adaptedCount} localisation(s) en mer recalée(s) sur la terre ferme avec succès (${sbRes.count} dans Supabase) !`
      );
    } catch (err: any) {
      showActionFeedback(
        'error',
        `Erreur lors du recalage sur la terre ferme : ${err?.message || 'Erreur inconnue'}`
      );
    } finally {
      setIsAdaptingOffshore(false);
    }
  };

  const [isCleaning, setIsCleaning] = useState(false);
  const handleRunCleanup = async () => {
    setIsCleaning(true);
    try {
      const res = await cleanupUnnecessaryEmployeesInSupabase();
      if (!res.success) {
        showActionFeedback('error', `Erreur lors du nettoyage : ${res.error}`);
        return;
      }
      const cleaned = employees.filter((e) => e.badge.trim().toUpperCase() !== 'EMP-1005' && e.nom !== 'Nom manquant');
      onSaveEmployees(cleaned, { skipRemoteSync: true });
      onLogAudit('NETTOYAGE_BASE', 'Employés / Supabase', `${res.deletedCount} enregistrements inutiles ou supprimés (ex: EMP-1005).`);
      showActionFeedback(
        'success',
        `Nettoyage Supabase réussi : ${res.deletedCount} enregistrement(s) supprimé(s) (ex: EMP-1005).`
      );
    } catch (err: any) {
      showActionFeedback('error', `Erreur : ${err.message}`);
    } finally {
      setIsCleaning(false);
    }
  };

  const [isVerifyingLocations, setIsVerifyingLocations] = useState(false);
  const [verifyLocationsProgress, setVerifyLocationsProgress] = useState<{ done: number; total: number } | null>(null);
  const [locationVerifyReport, setLocationVerifyReport] = useState<{
    totalChecked: number;
    correctedCount: number;
    supabaseSavedCount: number;
    byFieldCount: { commune: number; daira: number; wilaya: number; region: number };
    details: string[];
  } | null>(null);

  const handleRunLocationVerification = async () => {
    setIsVerifyingLocations(true);
    setVerifyLocationsProgress(null);
    try {
      const normalizeVal = (v?: string | null) =>
        String(v || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ' ')
          .trim();

      // 1. Verify commune, daira, wilaya, and region in app state via GPS reverse-geocoding
      const res = batchVerifyAndCorrectLocations(employees);

      // 2. Also inspect raw SQL columns in Supabase to detect NULL or out-of-sync commune/daira/wilaya/region
      const rawDbLocalities = await fetchRawEmployeeLocalitiesFromSupabase();

      const updatesMap = new Map<string, Employee>();
      const effectiveFieldCounts = { ...res.byFieldCount };
      const effectiveDetails = [...res.details];

      const correctedInMemoryBadges = new Set(
        res.correctedEmployees.map((e) => e.badge.trim().toUpperCase())
      );

      for (const emp of res.updatedEmployees) {
        const badgeKey = emp.badge.trim().toUpperCase();
        if (correctedInMemoryBadges.has(badgeKey)) {
          updatesMap.set(badgeKey, emp);
          continue;
        }

        const rawDb = rawDbLocalities.get(badgeKey);
        if (rawDb) {
          const dbCommuneDiff = normalizeVal(rawDb.commune) !== normalizeVal(emp.commune);
          const dbDairaDiff = normalizeVal(rawDb.daira) !== normalizeVal(emp.daira);
          const dbWilayaDiff = normalizeVal(rawDb.wilaya) !== normalizeVal(emp.wilaya);
          const dbRegionDiff = normalizeVal(rawDb.region) !== normalizeVal(emp.region);

          if (dbCommuneDiff || dbDairaDiff || dbWilayaDiff || dbRegionDiff) {
            updatesMap.set(badgeKey, emp);
            if (dbCommuneDiff) effectiveFieldCounts.commune++;
            if (dbDairaDiff) effectiveFieldCounts.daira++;
            if (dbWilayaDiff) effectiveFieldCounts.wilaya++;
            if (dbRegionDiff) effectiveFieldCounts.region++;
            if (effectiveDetails.length < 150) {
              effectiveDetails.push(
                `${emp.badge} (${emp.nom}) : SQL [${rawDb.commune || 'vide'} / ${rawDb.daira || 'vide'} / ${rawDb.wilaya || 'vide'}] → ${emp.commune} / ${emp.daira} / ${emp.wilaya}`
              );
            }
          }
        }
      }

      const updates = Array.from(updatesMap.values());

      if (updates.length === 0) {
        showActionFeedback(
          'success',
          'Toutes les communes, daïras et wilayas des collaborateurs sont déjà vérifiées et à jour en base.'
        );
        return;
      }

      setVerifyLocationsProgress({ done: 0, total: updates.length });

      // 3. Persist all corrected/missing locality fields to Supabase with progress feedback
      const sbRes = await batchUpsertEmployeesInSupabase(updates, {
        onProgress: (done, total) => setVerifyLocationsProgress({ done, total }),
      });

      if (!sbRes.success) {
        showActionFeedback(
          'error',
          `Échec de l'enregistrement des corrections dans Supabase : ${sbRes.error || 'Erreur réseau'}.`
        );
        return;
      }

      // 4. Reload live employee data from Supabase so every fiche, filter, and KPI is 100% actualized
      let freshEmployees = res.updatedEmployees;
      try {
        const reloaded = await fetchEmployesFromSupabase();
        if (reloaded && reloaded.length > 0) {
          freshEmployees = reloaded;
        }
      } catch (reloadErr) {
        console.warn('Rechargement post-vérification depuis Supabase ignoré, utilisation du jeu corrigé local:', reloadErr);
      }

      clearGpsClassificationCache();
      onSaveEmployees(freshEmployees, { skipRemoteSync: true });

      // Also refresh currently open employee fiche if any
      if (editingEmployee) {
        const refreshedOpen = freshEmployees.find(
          (e) => e.badge.trim().toUpperCase() === editingEmployee.badge.trim().toUpperCase()
        );
        if (refreshedOpen) {
          setEditingEmployee(refreshedOpen);
        }
      }

      onLogAudit(
        'VERIFICATION_COMMUNE_GPS',
        'Employés / SIG',
        `${updates.length} fiche(s) vérifiées et corrigées via GPS (Communes: ${effectiveFieldCounts.commune}, Daïras: ${effectiveFieldCounts.daira}, Wilayas: ${effectiveFieldCounts.wilaya}, Régions: ${effectiveFieldCounts.region}). ${sbRes.count} enregistrements confirmés dans Supabase.`
      );

      setLocationVerifyReport({
        totalChecked: employees.length,
        correctedCount: updates.length,
        supabaseSavedCount: sbRes.count,
        byFieldCount: effectiveFieldCounts,
        details: effectiveDetails.slice(0, 100),
      });

      showActionFeedback(
        'success',
        `Vérification GPS terminée : ${updates.length} fiche(s) employé corrigée(s) et actualisée(s) dans Supabase !`
      );
    } catch (err: any) {
      showActionFeedback('error', `Erreur lors de la vérification GPS : ${err.message}`);
    } finally {
      setIsVerifyingLocations(false);
      setVerifyLocationsProgress(null);
    }
  };

  // Quick Open Modal focused on completing missing fields
  const handleOpenCompleteModal = (emp: Employee) => {
    const birthYear = getEmployeeBirthYear(emp);
    setEditingEmployee({
      ...emp,
      anneeNaissance: birthYear,
      sourceLocalisation: resolveLocationDataSource(emp),
    });
    setEditLat(emp.gps ? emp.gps.lat.toString() : '');
    setEditLng(emp.gps ? emp.gps.lng.toString() : '');
    setEditBirthYear(birthYear !== undefined ? String(birthYear) : '');
    setSubmitError(null);
    setIsEditModalOpen(true);
  };

  // Save/Create Employee with direct awaited Supabase confirmation (EF-20)
  const handleSaveEmployeeForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmployee) return;

    // Validate Année de naissance (optional field, strict range control when provided)
    const birthCheck = parseAndValidateBirthYear(editBirthYear);
    if (!birthCheck.valid) {
      setSubmitError(
        birthCheck.errorMessage ||
          `Année de naissance invalide : saisir une année entre ${BIRTH_YEAR_MIN} et ${getBirthYearMax()}.`
      );
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);

    try {
      // Parse GPS coordinates if provided
      let coords: { lat: number; lng: number } | undefined = undefined;
      const parsedLat = parseFloat(editLat.trim().replace(',', '.'));
      const parsedLng = parseFloat(editLng.trim().replace(',', '.'));
      if (!isNaN(parsedLat) && !isNaN(parsedLng)) {
        coords = { lat: parsedLat, lng: parsedLng };
      }

      // Auto-populate Region from coordinates or wilaya/commune (EF-107)
      let determined = { region: editingEmployee.region, daira: editingEmployee.daira, wilaya: editingEmployee.wilaya };
      if (coords) {
        const loc = autoDetermineLocation(coords);
        determined.region = loc.region;
        if (loc.daira && !editingEmployee.daira) determined.daira = loc.daira;
      }

      const gpsChanged =
        coords &&
        (!editingEmployee.gps ||
          Math.abs(editingEmployee.gps.lat - coords.lat) > 0.00001 ||
          Math.abs(editingEmployee.gps.lng - coords.lng) > 0.00001);

      const resolvedLocSource: LocationDataSource =
        editingEmployee.sourceLocalisation || (gpsChanged ? 'Saisi Manuel sur APP.' : resolveLocationDataSource(editingEmployee));

      let finalEmployee: Employee = {
        ...editingEmployee,
        anneeNaissance: birthCheck.year,
        dateNaissance: birthCheck.year ? `${birthCheck.year}-01-01` : undefined,
        gps: coords,
        hasGps: !!coords,
        gpsPrecision: coords ? (gpsChanged ? 10 : editingEmployee.gpsPrecision || 15) : undefined,
        gpsSource: coords
          ? resolvedLocSource === 'GeoCode'
            ? editingEmployee.gpsSource || 'geocodage_adresse'
            : resolvedLocSource === 'Dossier'
            ? editingEmployee.gpsSource || 'import'
            : gpsChanged
            ? 'manuel'
            : editingEmployee.gpsSource || 'manuel'
          : undefined,
        sourceLocalisation: resolvedLocSource,
        gpsRevalidationRequise: gpsChanged ? false : editingEmployee.gpsRevalidationRequise,
        gpsRevalideLe: gpsChanged ? new Date().toISOString() : editingEmployee.gpsRevalideLe,
        gpsRevalidePar: gpsChanged ? (role === 'admin' ? 'Administrateur' : 'Planificateur') : editingEmployee.gpsRevalidePar,
        region: determined.region,
        daira: determined.daira,
      };

      clearGpsClassificationCache();
      finalEmployee.gpsNiveau = classerPrecisionGps(finalEmployee, employees, gpsConfig).niveau;

      const existingEmp = employees.find(
        (emp) =>
          emp.id === finalEmployee.id ||
          emp.badge.trim().toUpperCase() === finalEmployee.badge.trim().toUpperCase()
      );
      if (existingEmp && finalEmployee.id !== existingEmp.id) {
        finalEmployee = { ...finalEmployee, id: existingEmp.id };
      }
      const exists = Boolean(existingEmp);
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

      if (exists) {
        if (isOffline && onEnqueueOffline) {
          onEnqueueOffline('employe_update', finalEmployee, {
            entityId: finalEmployee.badge,
            entityLabel: `${finalEmployee.nom} (${finalEmployee.badge})`,
            baseVersion: existingEmp?.version,
            baseUpdatedAt: existingEmp?.updatedAt,
            baseSnapshot: existingEmp,
          });
          const updated = employees.map((emp) =>
            emp.id === finalEmployee.id || emp.badge === finalEmployee.badge ? finalEmployee : emp
          );
          onSaveEmployees(updated, { skipRemoteSync: true });
          setIsEditModalOpen(false);
          setEditingEmployee(null);
          showActionFeedback('success', `Modification de ${finalEmployee.nom} mise en file hors ligne.`);
          return;
        }

        // Direct UPDATE to Supabase table 'employes'
        const res = await updateEmployeeInSupabase(finalEmployee, {
          allowClearBirthYear: !birthCheck.provided,
        });
        if (!res.success) {
          if (isNetworkOfflineError(res.error) && onEnqueueOffline) {
            onEnqueueOffline('employe_update', finalEmployee, {
              entityId: finalEmployee.badge,
              entityLabel: `${finalEmployee.nom} (${finalEmployee.badge})`,
              baseVersion: existingEmp?.version,
              baseUpdatedAt: existingEmp?.updatedAt,
              baseSnapshot: existingEmp,
            });
            const updated = employees.map((emp) =>
              emp.id === finalEmployee.id || emp.badge === finalEmployee.badge ? finalEmployee : emp
            );
            onSaveEmployees(updated, { skipRemoteSync: true });
            setIsEditModalOpen(false);
            setEditingEmployee(null);
            showActionFeedback('success', `Modification de ${finalEmployee.nom} mise en file hors ligne.`);
            return;
          }
          setSubmitError(
            `Échec de l'enregistrement dans Supabase : ${res.error || 'Erreur API'}.\nL'écran n'a pas été mis à jour pour éviter toute divergence avec la base.`
          );
          setIsSubmitting(false);
          return;
        }

        const updated = employees.map((emp) =>
          emp.id === finalEmployee.id || emp.badge === finalEmployee.badge ? finalEmployee : emp
        );
        onSaveEmployees(updated, { skipRemoteSync: true });
        onLogAudit('MODIFICATION_EMPLOYE', finalEmployee.badge, `Mise à jour validée dans Supabase pour ${finalEmployee.nom}`);
      } else {
        if (isOffline && onEnqueueOffline) {
          onEnqueueOffline('employe_create', finalEmployee, {
            entityId: finalEmployee.badge,
            entityLabel: `Nouveau ${finalEmployee.nom} (${finalEmployee.badge})`,
          });
          const updated = [finalEmployee, ...employees];
          onSaveEmployees(updated, { skipRemoteSync: true });
          setIsEditModalOpen(false);
          setEditingEmployee(null);
          showActionFeedback('success', `Création de ${finalEmployee.nom} mise en file hors ligne.`);
          return;
        }

        // Direct INSERT to Supabase table 'employes'
        const res = await createEmployeeInSupabase(finalEmployee);
        if (!res.success) {
          if (isNetworkOfflineError(res.error) && onEnqueueOffline) {
            onEnqueueOffline('employe_create', finalEmployee, {
              entityId: finalEmployee.badge,
              entityLabel: `Nouveau ${finalEmployee.nom} (${finalEmployee.badge})`,
            });
            const updated = [finalEmployee, ...employees];
            onSaveEmployees(updated, { skipRemoteSync: true });
            setIsEditModalOpen(false);
            setEditingEmployee(null);
            showActionFeedback('success', `Création de ${finalEmployee.nom} mise en file hors ligne.`);
            return;
          }
          setSubmitError(
            `Échec de la création dans Supabase : ${res.error || 'Erreur API'}.\nL'écran n'a pas été mis à jour.`
          );
          setIsSubmitting(false);
          return;
        }

        const createdWithId: Employee = {
          ...finalEmployee,
          id: res.data?.id ? `emp-sb-${res.data.id}` : finalEmployee.id,
        };
        const updated = [createdWithId, ...employees];
        onSaveEmployees(updated, { skipRemoteSync: true });
        onLogAudit('CREATION_EMPLOYE', finalEmployee.badge, `Création validée dans Supabase pour ${finalEmployee.nom}`);
      }

      setIsEditModalOpen(false);
      setEditingEmployee(null);
      setActionFeedback({
        type: 'success',
        message: `Fiche de ${finalEmployee.nom} (${finalEmployee.badge}) enregistrée avec succès dans Supabase !`,
      });
      setTimeout(() => setActionFeedback(null), 3500);
    } catch (err: any) {
      setSubmitError(`Erreur inattendue : ${err.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleExcelImportComplete = (
    updatedEmployees: Employee[],
    summaryMessage: string,
    auditDetails: string
  ) => {
    onSaveEmployees(updatedEmployees, { skipRemoteSync: true });
    onLogAudit('IMPORT_EMPLOYE_MASSE', 'Employés / Supabase', auditDetails);
    setActionFeedback({ type: 'success', message: summaryMessage });
    setTimeout(() => setActionFeedback(null), 6500);
  };

  const pendingPropositions = propositions.filter((p) => p.statut === 'a_valider');

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Toast Action Feedback */}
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

      {/* Header and Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">
            <span>{tr('Ressources Humaines & Transport', 'Human Resources & Transport')}</span>
            <span aria-hidden="true">·</span>
            <span>{employees.length} {tr('Collaborateurs', 'Employees')}</span>
            <span aria-hidden="true">·</span>
            <span className="text-emerald-700 flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
              {tr('Synchronisation Supabase Active', 'Supabase Sync Active')}
            </span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight mt-0.5">
            {tr('Gestion du Personnel Transporté', 'Transported Personnel Management')}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {pendingPropositions.length > 0 && (
            <button
              onClick={() => setReviewProp(pendingPropositions[0])}
              className="px-3 py-1.5 bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{pendingPropositions.length} {tr('position(s) à valider', 'position(s) to review')}</span>
            </button>
          )}

          <div className="inline-flex items-center rounded-lg border border-slate-300 bg-white shadow-sm overflow-hidden">
            <button
              type="button"
              onClick={handleExportFilteredCsv}
              className="px-3 py-1.5 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
              title={tr(
                'Télécharger la liste des employés et leurs points de ramassage associés au format CSV',
                'Download employee list and associated pickup points as CSV'
              )}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
              <span>
                {activeCriteriaCount > 0
                  ? tr(`Exporter CSV (${filteredEmployees.length})`, `Export CSV (${filteredEmployees.length})`)
                  : tr('Exporter CSV', 'Export CSV')}
              </span>
            </button>
            <div className="w-px h-5 bg-slate-200" aria-hidden="true" />
            <button
              type="button"
              onClick={() => handleExportEmployeesPdf()}
              disabled={isExportingPdf}
              className="px-3 py-1.5 hover:bg-rose-50 text-rose-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
              title={tr(
                'Télécharger la liste des employés et leurs points de ramassage associés au format PDF',
                'Download employee list and associated pickup points as PDF'
              )}
            >
              {isExportingPdf ? (
                <RotateCw className="w-3.5 h-3.5 animate-spin text-rose-600" />
              ) : (
                <FileText className="w-3.5 h-3.5 text-rose-600" />
              )}
              <span>
                {isExportingPdf
                  ? tr('PDF...', 'PDF...')
                  : activeCriteriaCount > 0
                  ? tr(`Exporter PDF (${filteredEmployees.length})`, `Export PDF (${filteredEmployees.length})`)
                  : tr('Exporter PDF', 'Export PDF')}
              </span>
            </button>
          </div>

          <button
            onClick={() => {
              const toProcess = filteredEmployees.filter((e) => {
                const cls = gpsClassifications.get(e.id) || classerPrecisionGps(e, employees, gpsConfig);
                return cls.revalidationRequise || e.gpsRevalidationRequise;
              });
              exportEmployeesATraiterToCsv(
                toProcess.length > 0 ? toProcess : filteredEmployees,
                employees,
                role === 'lecteur',
                'employes_a_revalider.csv',
                gpsConfig
              );
            }}
            className="px-3 py-1.5 bg-amber-50 border border-amber-300 hover:bg-amber-100 text-amber-800 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm cursor-pointer"
            title={tr(
              'Exporter la liste des employés à revalider (Formules neutralisées)',
              'Export list of employees requiring GPS revalidation (Formula-safe CSV)'
            )}
          >
            <Download className="w-3.5 h-3.5 text-amber-600" />
            <span>{tr('Exporter à traiter', 'Export To Review')}</span>
          </button>

          {role !== 'lecteur' && (
            <>
              {completenessStats.missingGpsCount > 0 && (
                <button
                  type="button"
                  onClick={handleRunBatchGeocoding}
                  disabled={isGeocodingBatch}
                  className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer disabled:opacity-50"
                  title={tr(
                    "Déduire les coordonnées GPS manquantes à partir de l'adresse, commune, daïra ou wilaya",
                    'Derive missing GPS coordinates from address, municipality, district, or wilaya'
                  )}
                >
                  {isGeocodingBatch ? (
                    <>
                      <RotateCw className="w-3.5 h-3.5 animate-spin" />
                      <span>{tr('Géolocalisation en cours...', 'Geocoding...')}</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{tr(`Géolocaliser en masse (${completenessStats.missingGpsCount})`, `Batch Geocode (${completenessStats.missingGpsCount})`)}</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleAdaptOffshoreEmployees()}
                disabled={isAdaptingOffshore}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer disabled:opacity-50 ${
                  offshoreCount > 0
                    ? 'bg-cyan-700 hover:bg-cyan-800 text-white ring-2 ring-cyan-400'
                    : 'bg-white border border-slate-300 hover:bg-slate-50 text-slate-700'
                }`}
                title={tr(
                  'Détecter et recaler automatiquement les coordonnées situées en mer Méditerranée sur la terre ferme (correction de la dérive GPS)',
                  'Detect and snap offshore sea coordinates back onto dry land (GPS drift correction)'
                )}
              >
                {isAdaptingOffshore ? (
                  <>
                    <RotateCw className="w-3.5 h-3.5 animate-spin" />
                    <span>{tr('Recalage en cours...', 'Snapping to land...')}</span>
                  </>
                ) : (
                  <>
                    <Anchor className={`w-3.5 h-3.5 ${offshoreCount > 0 ? 'text-cyan-300' : 'text-cyan-700'}`} />
                    <span>
                      {offshoreCount > 0
                        ? tr(`Recaler positions en mer (${offshoreCount})`, `Snap Sea GPS (${offshoreCount})`)
                        : tr('Recaler positions en mer', 'Snap Sea GPS')}
                    </span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleRunCleanup}
                disabled={isCleaning}
                className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer disabled:opacity-50"
                title={tr('Nettoyer les enregistrements inutiles ou de test (ex: EMP-1005)', 'Clean up unused or test records')}
              >
                {isCleaning ? (
                  <>
                    <RotateCw className="w-3.5 h-3.5 animate-spin" />
                    <span>{tr('Nettoyage...', 'Cleaning...')}</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                    <span>{tr('Nettoyer la base', 'Clean Database')}</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleRunLocationVerification}
                disabled={isVerifyingLocations}
                className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer disabled:opacity-50"
                title={tr(
                  'Vérifier et corriger en masse les communes et daïras par géocodage inversé des coordonnées GPS',
                  'Batch verify and fix municipalities and districts via reverse geocoding'
                )}
              >
                {isVerifyingLocations ? (
                  <>
                    <RotateCw className="w-3.5 h-3.5 animate-spin" />
                    <span>
                      {verifyLocationsProgress
                        ? tr(
                            `Mise à jour ${verifyLocationsProgress.done}/${verifyLocationsProgress.total}...`,
                            `Updating ${verifyLocationsProgress.done}/${verifyLocationsProgress.total}...`
                          )
                        : tr('Vérification...', 'Verifying...')}
                    </span>
                  </>
                ) : (
                  <>
                    <Compass className="w-3.5 h-3.5 text-blue-600" />
                    <span>{tr('Vérifier communes (GPS)', 'Verify Municipalities (GPS)')}</span>
                  </>
                )}
              </button>

              {(gpsLevelCounts.defaut_all + gpsLevelCounts.suspect + gpsLevelCounts.aucun + gpsLevelCounts.aRevalider > 0 ||
                selectedIds.size > 0) && (
                <button
                  type="button"
                  onClick={() => void handleRunBatchGeocodeInvalid()}
                  disabled={isGeocodingInvalidBatch}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer disabled:opacity-50"
                  title={tr(
                    'Estimer automatiquement les coordonnées GPS par géocodage inversé pour les adresses invalides ou sélectionnées',
                    'Batch estimate GPS coordinates for invalid or selected addresses'
                  )}
                >
                  {isGeocodingInvalidBatch ? (
                    <>
                      <RotateCw className="w-3.5 h-3.5 animate-spin" />
                      <span>{tr('Estimation GPS...', 'Estimating GPS...')}</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>
                        {selectedIds.size > 0
                          ? tr(`Estimer GPS sélection (${selectedIds.size})`, `Estimate Selected GPS (${selectedIds.size})`)
                          : tr('Estimer GPS invalides', 'Estimate Invalid GPS')}
                      </span>
                    </>
                  )}
                </button>
              )}

              <button
                onClick={() => setIsImportModalOpen(true)}
                className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-slate-500" />
                <span>{tr('Importer Excel / CSV', 'Import Excel / CSV')}</span>
              </button>

              <button
                onClick={handleOpenCreateModal}
                className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{tr('Nouvel employé', 'New Employee')}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* KPI Cards & Smart Geolocation Action Banner */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Total */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500">{tr('Total Collaborateurs', 'Total Employees')}</div>
            <div className="text-2xl font-bold text-slate-900 mt-1">{employees.length}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">{tr('En base PostgreSQL', 'In PostgreSQL DB')}</div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center font-bold">
            <Users className="w-5 h-5" />
          </div>
        </div>

        {/* Card 2: Géolocalisés */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500">{tr('Géolocalisés GPS', 'GPS Geolocated')}</div>
            <div className="text-2xl font-bold text-emerald-700 mt-1">
              {completenessStats.withGpsCount}
              <span className="text-xs font-normal text-slate-500 ml-1.5">
                ({completenessStats.withGpsPct}%)
              </span>
            </div>
            <div className="text-[11px] text-emerald-600 mt-0.5 font-medium">
              {tr('Prêts pour optimisation tournées', 'Ready for route optimization')}
            </div>
          </div>
          <div className="w-10 h-10 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold">
            <MapPin className="w-5 h-5" />
          </div>
        </div>

        {/* Card 3: Sans GPS with 1-click batch geocode */}
        <div className="bg-white p-4 rounded-xl border border-amber-200 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs font-medium text-amber-800">{tr('Sans Coordonnées GPS', 'Missing GPS Coordinates')}</div>
              <div className="text-2xl font-bold text-amber-700 mt-1">
                {completenessStats.missingGpsCount}
              </div>
            </div>
            <div className="w-10 h-10 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center font-bold">
              <Navigation className="w-5 h-5" />
            </div>
          </div>
          {completenessStats.missingGpsCount > 0 && role !== 'lecteur' && (
            <button
              onClick={handleRunBatchGeocoding}
              disabled={isGeocodingBatch}
              className="mt-3 w-full py-1.5 px-2 bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold rounded-lg flex items-center justify-center gap-1.5 shadow-sm transition-colors disabled:opacity-50"
              title={tr(
                "Géolocaliser automatiquement à partir de l'adresse, ou inversement depuis la Commune / Daïra / Wilaya",
                'Automatically geocode from address, municipality, district, or wilaya'
              )}
            >
              {isGeocodingBatch ? (
                <>
                  <RotateCw className="w-3.5 h-3.5 animate-spin" />
                  <span>{tr('Géolocalisation & Supabase...', 'Geocoding & Syncing...')}</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{tr(`Géolocaliser les ${completenessStats.missingGpsCount} sans GPS`, `Geocode ${completenessStats.missingGpsCount} Missing GPS`)}</span>
                </>
              )}
            </button>
          )}
        </div>

        {/* Card 4: Données Incomplètes (Adresses / Tél) */}
        <div className="bg-white p-4 rounded-xl border border-rose-200 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs font-medium text-rose-800">{tr('Données à Compléter', 'Incomplete Records')}</div>
              <div className="text-2xl font-bold text-rose-700 mt-1">
                {completenessStats.totalIncomplete}
              </div>
            </div>
            <div className="w-10 h-10 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center font-bold">
              <AlertTriangle className="w-5 h-5" />
            </div>
          </div>
          <div className="text-[11px] text-slate-500 mt-2 flex items-center justify-between">
            <span>
              {completenessStats.missingAddressCount} {tr('adresses', 'addresses')} · {completenessStats.missingPhoneCount} {tr('tél', 'phones')}
            </span>
            <button
              onClick={() => setFilterCompleteness(filterCompleteness === 'incomplete' ? 'all' : 'incomplete')}
              className="text-rose-700 hover:underline font-semibold text-[11px]"
            >
              {filterCompleteness === 'incomplete' ? tr('Afficher tout', 'Show all') : tr('Filtrer à compléter', 'Filter incomplete')}
            </button>
          </div>
        </div>
      </div>

      {/* Clickable GPS Precision Counters Bar */}
      <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-slate-800 flex items-center gap-1.5">
            <Compass className="w-4 h-4 text-rose-600" />
            <span>{tr('Qualité & Précision GPS par niveau (Cliquez pour filtrer)', 'GPS Quality & Precision by Level (Click to filter)')}</span>
          </span>
          {(filterGpsLevel !== 'all' || onlyRevalidate) && (
            <button
              type="button"
              onClick={() => {
                setFilterGpsLevel('all');
                setOnlyRevalidate(false);
              }}
              className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer"
            >
              {tr('Réinitialiser filtres GPS', 'Reset GPS Filters')}
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-xs">
          <button
            type="button"
            onClick={() => setFilterGpsLevel(filterGpsLevel === 'precis' ? 'all' : 'precis')}
            className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
              filterGpsLevel === 'precis' ? 'bg-emerald-50 border-emerald-500 ring-2 ring-emerald-500/20' : 'bg-slate-50 border-slate-200 hover:bg-emerald-50/40'
            }`}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-800">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              <span>{tr('Précis', 'Precise')}</span>
            </div>
            <div className="text-lg font-black text-slate-900 font-mono mt-0.5">{gpsLevelCounts.precis}</div>
          </button>

          <button
            type="button"
            onClick={() => setFilterGpsLevel(filterGpsLevel === 'approximatif' ? 'all' : 'approximatif')}
            className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
              filterGpsLevel === 'approximatif' ? 'bg-amber-50 border-amber-500 ring-2 ring-amber-500/20' : 'bg-slate-50 border-slate-200 hover:bg-amber-50/40'
            }`}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-800">
              <span className="w-2 h-2 rounded-full bg-amber-500" />
              <span>{tr('Approximatif', 'Approximate')}</span>
            </div>
            <div className="text-lg font-black text-slate-900 font-mono mt-0.5">{gpsLevelCounts.approximatif}</div>
          </button>

          <button
            type="button"
            onClick={() => setFilterGpsLevel(filterGpsLevel === 'defaut_commune' ? 'all' : 'defaut_commune')}
            className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
              filterGpsLevel === 'defaut_commune' ? 'bg-rose-50 border-rose-500 ring-2 ring-rose-500/20' : 'bg-slate-50 border-slate-200 hover:bg-rose-50/40'
            }`}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-rose-800">
              <span className="w-2 h-2 rounded-full bg-rose-600" />
              <span>{tr('Défaut commune', 'Default Mun.')}</span>
            </div>
            <div className="text-lg font-black text-slate-900 font-mono mt-0.5">{gpsLevelCounts.defaut_commune}</div>
          </button>

          <button
            type="button"
            onClick={() => setFilterGpsLevel(filterGpsLevel === 'defaut_daira' ? 'all' : 'defaut_daira')}
            className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
              filterGpsLevel === 'defaut_daira' ? 'bg-rose-50 border-rose-500 ring-2 ring-rose-500/20' : 'bg-slate-50 border-slate-200 hover:bg-rose-50/40'
            }`}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-rose-800">
              <span className="w-2 h-2 rounded-full bg-rose-600" />
              <span>{tr('Défaut daïra', 'Default District')}</span>
            </div>
            <div className="text-lg font-black text-slate-900 font-mono mt-0.5">{gpsLevelCounts.defaut_daira}</div>
          </button>

          <button
            type="button"
            onClick={() => setFilterGpsLevel(filterGpsLevel === 'defaut_wilaya' ? 'all' : 'defaut_wilaya')}
            className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
              filterGpsLevel === 'defaut_wilaya' ? 'bg-rose-50 border-rose-500 ring-2 ring-rose-500/20' : 'bg-slate-50 border-slate-200 hover:bg-rose-50/40'
            }`}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-rose-800">
              <span className="w-2 h-2 rounded-full bg-rose-600" />
              <span>{tr('Défaut wilaya', 'Default Wilaya')}</span>
            </div>
            <div className="text-lg font-black text-slate-900 font-mono mt-0.5">{gpsLevelCounts.defaut_wilaya}</div>
          </button>

          <button
            type="button"
            onClick={() => setFilterGpsLevel(filterGpsLevel === 'suspect' ? 'all' : 'suspect')}
            className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
              filterGpsLevel === 'suspect' ? 'bg-purple-50 border-purple-500 ring-2 ring-purple-500/20' : 'bg-slate-50 border-slate-200 hover:bg-purple-50/40'
            }`}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-purple-800">
              <span className="w-2 h-2 rounded-full bg-purple-600" />
              <span>{tr('Suspect', 'Suspect')}</span>
            </div>
            <div className="text-lg font-black text-slate-900 font-mono mt-0.5">{gpsLevelCounts.suspect}</div>
          </button>

          <button
            type="button"
            onClick={() => setOnlyRevalidate(!onlyRevalidate)}
            className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
              onlyRevalidate ? 'bg-slate-900 text-white border-slate-900 shadow-sm' : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <div className={`flex items-center gap-1.5 text-[11px] font-semibold ${onlyRevalidate ? 'text-amber-300' : 'text-slate-700'}`}>
              <AlertTriangle className="w-3 h-3" />
              <span>{tr('À revalider', 'To Revalidate')}</span>
            </div>
            <div className={`text-lg font-black font-mono mt-0.5 ${onlyRevalidate ? 'text-white' : 'text-slate-900'}`}>
              {gpsLevelCounts.aRevalider}
            </div>
          </button>
        </div>
      </div>

      {/* Multi-Criteria Filter Menu & Cascading Filter Bar (EF-23, EF-109) */}
      <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm space-y-3">
        {/* Multi-Criteria Header Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsMultiCriteriaMenuOpen((prev) => !prev)}
              aria-expanded={isMultiCriteriaMenuOpen}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer flex items-center gap-2 ${
                isMultiCriteriaMenuOpen
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-300'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>{tr('Menu filtrage multi-critères', 'Multi-Criteria Filter Menu')}</span>
              {activeCriteriaCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] font-extrabold leading-none">
                  {activeCriteriaCount}
                </span>
              )}
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${
                  isMultiCriteriaMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {/* Quick inline Location Source Multi-Select Menu Trigger */}
            <div className="relative" ref={sourceDropdownRef}>
              <button
                type="button"
                aria-label={tr('Menu Source de localisation', 'Location Source Menu')}
                aria-expanded={isSourceDropdownOpen}
                onClick={() => setIsSourceDropdownOpen((prev) => !prev)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer flex items-center gap-2 ${
                  selectedLocationSources.length > 0
                    ? 'bg-indigo-50 border-indigo-400 text-indigo-900 ring-1 ring-indigo-300'
                    : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-700'
                }`}
              >
                <Filter className="w-3.5 h-3.5 text-indigo-600" />
                <span>
                  {tr('Source de localisation :', 'Location Source:')}{' '}
                  <strong className="font-bold">
                    {selectedLocationSources.length === 0
                      ? tr('Toutes (3)', 'All (3)')
                      : selectedLocationSources.map(formatLocationSourceShortLabel).join(', ')}
                  </strong>
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-slate-500 transition-transform ${
                    isSourceDropdownOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {isSourceDropdownOpen && (
                <div
                  role="group"
                  aria-label={tr('Sélectionner une ou plusieurs sources de localisation', 'Select one or more location sources')}
                  className="absolute left-0 mt-1.5 w-72 bg-white rounded-xl border border-slate-200 shadow-xl z-30 p-3 space-y-2.5 text-xs"
                >
                  <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                    <span className="font-bold text-slate-900">{tr('Source de localisation', 'Location Source')}</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedLocationSources([...LOCATION_DATA_SOURCES])}
                        className="text-[11px] font-semibold text-indigo-600 hover:underline cursor-pointer"
                      >
                        {tr('Tout cocher', 'Select all')}
                      </button>
                      <span className="text-slate-300">|</span>
                      <button
                        type="button"
                        onClick={() => setSelectedLocationSources([])}
                        className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 hover:underline cursor-pointer"
                      >
                        {tr('Toutes', 'All')}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    {LOCATION_DATA_SOURCES.map((src) => {
                      const checked = selectedLocationSources.includes(src);
                      const shortLabel = formatLocationSourceShortLabel(src);
                      const meta = getLocationDataSourceMeta(src);
                      return (
                        <label
                          key={src}
                          className={`flex items-center justify-between gap-2 p-2 rounded-lg border cursor-pointer transition-colors ${
                            checked
                              ? 'bg-indigo-50/70 border-indigo-300 text-indigo-950'
                              : 'bg-slate-50/60 hover:bg-slate-100 border-slate-200 text-slate-700'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleLocationSource(src)}
                              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                            />
                            <div>
                              <div className="font-semibold text-xs">{shortLabel}</div>
                              {src !== shortLabel && (
                                <div className="text-[10px] text-slate-500">{src}</div>
                              )}
                            </div>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${meta.bgClass} ${meta.textClass} ${meta.borderClass}`}
                          >
                            {locationSourceCounts[src]}
                          </span>
                        </label>
                      );
                    })}
                  </div>

                  <div className="pt-1.5 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                    <span>
                      {selectedLocationSources.length === 0
                        ? tr('Aucun filtre source (toutes incluses)', 'No source filter (all included)')
                        : tr(`${selectedLocationSources.length} source(s) cochée(s)`, `${selectedLocationSources.length} source(s) selected`)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsSourceDropdownOpen(false)}
                      className="px-2 py-0.5 bg-slate-900 text-white rounded font-semibold cursor-pointer"
                    >
                      OK
                    </button>
                  </div>
                </div>
              )}
            </div>

            {activeCriteriaCount > 0 && (
              <button
                type="button"
                onClick={handleResetAllFilters}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition-colors cursor-pointer flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{tr('Réinitialiser tout', 'Reset All')}</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {filteredEmployees.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={handleExportFilteredCsv}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition-colors cursor-pointer flex items-center gap-1.5"
                  title={tr(
                    'Exporter les employés filtrés et leurs points de ramassage en CSV sécurisé',
                    'Export filtered employees and pickup points as formula-safe CSV'
                  )}
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>{tr(`CSV (${filteredEmployees.length})`, `CSV (${filteredEmployees.length})`)}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportEmployeesPdf()}
                  disabled={isExportingPdf}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white shadow-sm transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                  title={tr(
                    'Exporter les employés filtrés et leurs points de ramassage en PDF',
                    'Export filtered employees and pickup points as PDF'
                  )}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>{isExportingPdf ? 'PDF...' : tr(`PDF (${filteredEmployees.length})`, `PDF (${filteredEmployees.length})`)}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {isMultiCriteriaMenuOpen && (
          <>
            {/* Quick Completeness Chips */}
            <div className="flex flex-wrap items-center gap-2 pb-2 border-b border-slate-100 text-xs">
              <span className="text-slate-500 font-semibold text-[11px] uppercase tracking-wider mr-1">
                {tr('Filtres rapides :', 'Quick filters:')}
              </span>
              <button
                onClick={() => setFilterCompleteness('all')}
                className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                  filterCompleteness === 'all'
                    ? 'bg-slate-900 text-white font-semibold shadow-sm'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {tr('Tous', 'All')} ({employees.length})
              </button>
              <button
                onClick={() => setFilterCompleteness('incomplete')}
                className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors flex items-center gap-1 ${
                  filterCompleteness === 'incomplete'
                    ? 'bg-rose-600 text-white font-semibold shadow-sm'
                    : 'bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200'
                }`}
              >
                <AlertTriangle className="w-3 h-3" />
                <span>{tr('Incomplets', 'Incomplete')} ({completenessStats.totalIncomplete})</span>
              </button>
              <button
                onClick={() => setFilterCompleteness('missing_address')}
                className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                  filterCompleteness === 'missing_address'
                    ? 'bg-amber-600 text-white font-semibold shadow-sm'
                    : 'bg-amber-50 text-amber-800 hover:bg-amber-100 border border-amber-200'
                }`}
              >
                {tr('Adresse à préciser', 'Missing Address')} ({completenessStats.missingAddressCount})
              </button>
              <button
                onClick={() => setFilterCompleteness('anomalies_adresse')}
                className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                  filterCompleteness === 'anomalies_adresse'
                    ? 'bg-amber-600 text-white font-semibold shadow-sm'
                    : 'bg-amber-50 text-amber-800 hover:bg-amber-100 border border-amber-200'
                }`}
              >
                {tr('Anomalie Adresse', 'Address Anomaly')}
              </button>
              <button
                onClick={() => setFilterCompleteness('missing_gps')}
                className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                  filterCompleteness === 'missing_gps'
                    ? 'bg-blue-600 text-white font-semibold shadow-sm'
                    : 'bg-blue-50 text-blue-800 hover:bg-blue-100 border border-blue-200'
                }`}
              >
                {tr('GPS manquant', 'Missing GPS')} ({completenessStats.missingGpsCount})
              </button>
              <button
                onClick={() => setFilterCompleteness('anomalies_gps')}
                className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                  filterCompleteness === 'anomalies_gps'
                    ? 'bg-rose-600 text-white font-semibold shadow-sm'
                    : 'bg-rose-50 text-rose-800 hover:bg-rose-100 border border-rose-200'
                }`}
              >
                {tr('Anomalie GPS / Hors Zone', 'GPS / Out-of-Zone Anomaly')}
              </button>
              <button
                onClick={() => setFilterCompleteness('missing_phone')}
                className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
                  filterCompleteness === 'missing_phone'
                    ? 'bg-purple-600 text-white font-semibold shadow-sm'
                    : 'bg-purple-50 text-purple-800 hover:bg-purple-100 border border-purple-200'
                }`}
              >
                {tr('Tél manquant', 'Missing Phone')} ({completenessStats.missingPhoneCount})
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {/* Search box */}
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder={tr('Rechercher nom, matricule, adresse...', 'Search name, badge ID, address...')}
                  className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-slate-500"
                />
              </div>

              {/* Group Filter */}
              <div>
                <select
                  aria-label={tr('Filtrer par groupe', 'Filter by group')}
                  value={filterGroup}
                  onChange={(e) => setFilterGroup(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none"
                >
                  <option value="all">{tr('Tous les groupes', 'All groups')}</option>
                  <option value="G1">{tr('Groupe 01', 'Group 01')}</option>
                  <option value="G2">{tr('Groupe 02', 'Group 02')}</option>
                  <option value="G3">{tr('Groupe 03', 'Group 03')}</option>
                  <option value="G4">{tr('Groupe 04', 'Group 04')}</option>
                  <option value="ADM">{tr('Administration (5×2)', 'Administration (5×2)')}</option>
                </select>
              </div>

              {/* Wilaya Filter */}
              <div>
                <select
                  aria-label={tr('Filtrer par wilaya', 'Filter by wilaya')}
                  value={filterWilaya}
                  onChange={(e) => {
                    setFilterWilaya(e.target.value);
                    setFilterDaira('all');
                    setFilterCommune('all');
                  }}
                  className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none"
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

              {/* Daïra Filter */}
              <div>
                <select
                  aria-label={tr('Filtrer par daïra', 'Filter by district')}
                  value={filterDaira}
                  disabled={filterWilaya === 'all'}
                  onChange={(e) => {
                    setFilterDaira(e.target.value);
                    setFilterCommune('all');
                  }}
                  className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none disabled:opacity-50"
                >
                  <option value="all">{tr('Toutes les daïras', 'All districts')}</option>
                  {availableDairas.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Secondary Filters row */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-slate-500 font-medium">{tr('Commune :', 'Municipality:')}</span>
                <select
                  aria-label={tr('Filtrer par commune', 'Filter by municipality')}
                  value={filterCommune}
                  onChange={(e) => setFilterCommune(e.target.value)}
                  className="px-2.5 py-1 text-xs bg-slate-50 border border-slate-300 rounded-md"
                >
                  <option value="all">{tr('Toutes les communes', 'All municipalities')}</option>
                  {availableCommunes.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>

                <span className="text-slate-500 font-medium ml-2">{tr('Statut GPS :', 'GPS Status:')}</span>
                <select
                  aria-label={tr('Filtrer par statut GPS', 'Filter by GPS status')}
                  value={filterGpsStatus}
                  onChange={(e) => setFilterGpsStatus(e.target.value as any)}
                  className="px-2.5 py-1 text-xs bg-slate-50 border border-slate-300 rounded-md"
                >
                  <option value="all">{tr('Tous', 'All')}</option>
                  <option value="with_gps">{tr('Géolocalisés uniquement', 'Geolocated only')}</option>
                  <option value="without_gps">{tr('Sans GPS (À collecter)', 'Without GPS (To collect)')}</option>
                </select>

                <span className="text-slate-500 font-medium ml-2">{tr('Niveau GPS :', 'GPS Level:')}</span>
                <select
                  aria-label={tr('Filtrer par niveau GPS', 'Filter by GPS level')}
                  value={filterGpsLevel}
                  onChange={(e) => setFilterGpsLevel(e.target.value as any)}
                  className="px-2.5 py-1 text-xs bg-slate-50 border border-slate-300 rounded-md"
                >
                  <option value="all">{tr('Tous les niveaux', 'All levels')}</option>
                  <option value="precis">{tr('Précis', 'Precise')}</option>
                  <option value="approximatif">{tr('Approximatif', 'Approximate')}</option>
                  <option value="defaut_all">{tr('Tous les défauts', 'All default')} ({gpsLevelCounts.defaut_all})</option>
                  <option value="defaut_commune">{tr('Défaut commune', 'Default municipality')}</option>
                  <option value="defaut_daira">{tr('Défaut daïra', 'Default district')}</option>
                  <option value="defaut_wilaya">{tr('Défaut wilaya', 'Default wilaya')}</option>
                  <option value="suspect">{tr('Suspect', 'Suspect')}</option>
                  <option value="aucun">{tr('Aucun GPS', 'No GPS')} ({gpsLevelCounts.aucun})</option>
                </select>

                <label className="inline-flex items-center gap-1.5 ml-2 px-2.5 py-1 bg-amber-50 border border-amber-200 rounded-md text-amber-900 font-semibold cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={onlyRevalidate}
                    onChange={(e) => setOnlyRevalidate(e.target.checked)}
                    className="rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                  />
                  <span>{tr('À revalider uniquement', 'To revalidate only')}</span>
                </label>

                <span className="text-slate-500 font-medium ml-2">{tr('Tri GPS :', 'GPS Sort:')}</span>
                <select
                  aria-label={tr('Trier par précision GPS', 'Sort by GPS precision')}
                  value={sortByGpsLevel}
                  onChange={(e) => setSortByGpsLevel(e.target.value as any)}
                  className="px-2.5 py-1 text-xs bg-slate-50 border border-slate-300 rounded-md"
                >
                  <option value="none">{tr('Ordre par défaut', 'Default order')}</option>
                  <option value="level_asc">{tr('Priorité (Défaut → Précis)', 'Priority (Default → Precise)')}</option>
                  <option value="level_desc">{tr('Qualité (Précis → Défaut)', 'Quality (Precise → Default)')}</option>
                </select>

                <span className="text-slate-500 font-medium ml-2">{tr('Ramassage :', 'Pickup:')}</span>
                <select
                  aria-label={tr('Filtrer par mode de ramassage', 'Filter by pickup mode')}
                  value={filterMode}
                  onChange={(e) => setFilterMode(e.target.value as any)}
                  className="px-2.5 py-1 text-xs bg-slate-50 border border-slate-300 rounded-md"
                >
                  <option value="all">{tr('Tous les modes', 'All modes')}</option>
                  <option value="repere">{tr('Repère partagé (≥ 2)', 'Shared stop (≥ 2)')}</option>
                  <option value="domicile">{tr('Domicile (Isolé EF-96)', 'Home pickup (Remote EF-96)')}</option>
                </select>
              </div>
            </div>
          </>
        )}

        {/* Active Criteria Pills & Result Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            {activeCriteriaCount === 0 ? (
              <span className="text-slate-500">
                {tr(
                  "Aucun critère restrictif actif · Affichage de l'ensemble de la base",
                  'No restrictive filter active · Showing full employee database'
                )}
              </span>
            ) : (
              <>
                <span className="text-slate-500 font-semibold mr-1">{tr('Critères actifs :', 'Active filters:')}</span>
                {selectedLocationSources.map((src) => (
                  <button
                    key={src}
                    type="button"
                    onClick={() => toggleLocationSource(src)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200 font-semibold hover:bg-indigo-100 cursor-pointer"
                  >
                    <span>Source : {formatLocationSourceShortLabel(src)}</span>
                    <X className="w-3 h-3" />
                  </button>
                ))}
                {filterGroup !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setFilterGroup('all')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 border border-slate-300 font-semibold hover:bg-slate-200 cursor-pointer"
                  >
                    <span>Groupe : {filterGroup}</span>
                    <X className="w-3 h-3" />
                  </button>
                )}
                {filterWilaya !== 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilterWilaya('all');
                      setFilterDaira('all');
                      setFilterCommune('all');
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 border border-slate-300 font-semibold hover:bg-slate-200 cursor-pointer"
                  >
                    <span>Wilaya : {filterWilaya}</span>
                    <X className="w-3 h-3" />
                  </button>
                )}
                {filterDaira !== 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilterDaira('all');
                      setFilterCommune('all');
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 border border-slate-300 font-semibold hover:bg-slate-200 cursor-pointer"
                  >
                    <span>Daïra : {filterDaira}</span>
                    <X className="w-3 h-3" />
                  </button>
                )}
                {filterCommune !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setFilterCommune('all')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 border border-slate-300 font-semibold hover:bg-slate-200 cursor-pointer"
                  >
                    <span>Commune : {filterCommune}</span>
                    <X className="w-3 h-3" />
                  </button>
                )}
                {filterGpsLevel !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setFilterGpsLevel('all')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 border border-slate-300 font-semibold hover:bg-slate-200 cursor-pointer"
                  >
                    <span>Niveau : {filterGpsLevel}</span>
                    <X className="w-3 h-3" />
                  </button>
                )}
                {filterGpsStatus !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setFilterGpsStatus('all')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 border border-slate-300 font-semibold hover:bg-slate-200 cursor-pointer"
                  >
                    <span>Statut GPS : {filterGpsStatus === 'with_gps' ? 'Géolocalisés' : 'Sans GPS'}</span>
                    <X className="w-3 h-3" />
                  </button>
                )}
                {onlyRevalidate && (
                  <button
                    type="button"
                    onClick={() => setOnlyRevalidate(false)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-900 border border-amber-200 font-semibold hover:bg-amber-100 cursor-pointer"
                  >
                    <span>À revalider uniquement</span>
                    <X className="w-3 h-3" />
                  </button>
                )}
                {filterMode !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setFilterMode('all')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 border border-slate-300 font-semibold hover:bg-slate-200 cursor-pointer"
                  >
                    <span>Mode : {filterMode}</span>
                    <X className="w-3 h-3" />
                  </button>
                )}
                {filterCompleteness !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setFilterCompleteness('all')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 text-rose-800 border border-rose-200 font-semibold hover:bg-rose-100 cursor-pointer"
                  >
                    <span>Anomalie : {filterCompleteness}</span>
                    <X className="w-3 h-3" />
                  </button>
                )}
                {searchText.trim() && (
                  <button
                    type="button"
                    onClick={() => setSearchText('')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 border border-slate-300 font-semibold hover:bg-slate-200 cursor-pointer"
                  >
                    <span>Recherche : « {searchText.trim()} »</span>
                    <X className="w-3 h-3" />
                  </button>
                )}
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {role !== 'lecteur' && filteredEmployees.length > 0 && (
              <button
                type="button"
                onClick={handleToggleSelectAllFiltered}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors cursor-pointer flex items-center gap-1.5 ${
                  areAllFilteredSelected
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-300'
                }`}
                title="Sélectionner tous les employés affichés selon les filtres actifs"
              >
                <Check className="w-3.5 h-3.5" />
                <span>
                  {areAllFilteredSelected
                    ? `Désélectionner filtrés (${filteredEmployees.length})`
                    : `Sélectionner filtrés (${filteredEmployees.length})`}
                </span>
              </button>
            )}

            {filteredEmployees.length > 0 && (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleExportFilteredCsv}
                  className="px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 transition-colors cursor-pointer flex items-center gap-1.5"
                  title={tr(
                    'Exporter les employés filtrés et leurs points de ramassage en CSV',
                    'Export filtered employees and pickup points as CSV'
                  )}
                >
                  <Download className="w-3.5 h-3.5 text-emerald-700" />
                  <span>{tr(`CSV (${filteredEmployees.length})`, `CSV (${filteredEmployees.length})`)}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportEmployeesPdf()}
                  disabled={isExportingPdf}
                  className="px-2.5 py-1 rounded-md text-xs font-semibold bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                  title={tr(
                    'Exporter les employés filtrés et leurs points de ramassage en PDF',
                    'Export filtered employees and pickup points as PDF'
                  )}
                >
                  <FileText className="w-3.5 h-3.5 text-rose-700" />
                  <span>{isExportingPdf ? 'PDF...' : tr(`PDF (${filteredEmployees.length})`, `PDF (${filteredEmployees.length})`)}</span>
                </button>
              </div>
            )}

            {/* View Switcher: Table vs Clustered Map */}
            <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setMapSelectedOnly(false);
                  setViewMode('table');
                }}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-all ${
                  viewMode === 'table'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>{tr(`Liste (${filteredEmployees.length})`, `List (${filteredEmployees.length})`)}</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('map')}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-all ${
                  viewMode === 'map'
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Compass className="w-3.5 h-3.5" />
                <span>{tr(`Carte Clustérisée (${filteredGeocodedCount})`, `Clustered Map (${filteredGeocodedCount})`)}</span>
              </button>
            </div>

            <div className="text-slate-500 font-medium hidden sm:inline">
              {tr('Total :', 'Total:')} <strong className="text-slate-900">{filteredEmployees.length}</strong> {tr('sur', 'of')} {employees.length} {tr('employés', 'employees')}
            </div>
          </div>
        </div>
      </div>

      {/* VUE 1: CARTE CLUSTÉRISÉE HAUTE PERFORMANCE (SUPERCLUSTER) */}
      {viewMode === 'map' && (
        <div className="space-y-3">
          <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-slate-900 text-sm">Cartographie Clustérisée des Collaborateurs</h3>
                <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                  Supercluster 5 000+ Actif
                </span>
                {mapSelectedOnly && selectedIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setMapSelectedOnly(false)}
                    className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 text-[10px] font-bold hover:bg-blue-200 cursor-pointer"
                  >
                    Sélection ({selectedIds.size}) · Afficher tout ×
                  </button>
                )}
              </div>
              <p className="text-slate-500 text-xs mt-0.5">
                Indexation spatiale instantanée. Cliquez sur une bulle pour zoomer automatiquement ou sur un marqueur pour consulter la fiche.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="px-3 py-1.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg font-medium">
                Géolocalisés : <strong className="font-bold">{filteredGeocodedCount}</strong>
              </div>
              {filteredEmployees.length - filteredGeocodedCount > 0 && (
                <div className="px-3 py-1.5 bg-amber-50 border border-amber-200 text-amber-800 rounded-lg font-medium">
                  Sans coordonnées : <strong>{filteredEmployees.length - filteredGeocodedCount}</strong>
                </div>
              )}
            </div>
          </div>

          <MapViewer
            employees={
              mapSelectedOnly && selectedIds.size > 0
                ? filteredEmployees.filter((e) => selectedIds.has(e.id))
                : filteredEmployees
            }
            enableClustering={true}
            height="680px"
            hideSensitiveCoordinates={role === 'lecteur'}
            onSelectEmployee={role !== 'lecteur' ? (emp) => handleOpenCorrectionModal(emp) : undefined}
            onBatchGeocodeInvalid={
              role !== 'lecteur'
                ? async (ids) => {
                    await handleRunBatchGeocodeInvalid(ids);
                  }
                : undefined
            }
            isBatchGeocodingInvalid={isGeocodingInvalidBatch}
            onAdaptOffshore={
              role !== 'lecteur'
                ? async (ids) => {
                    await handleAdaptOffshoreEmployees(ids);
                  }
                : undefined
            }
            isAdaptingOffshore={isAdaptingOffshore}
          />
        </div>
      )}

      {/* VUE 2: TABLEAU DES EMPLOYÉS */}
      {viewMode === 'table' && (
        <>
          {/* Bulk Action Toolbar if items selected (EF-24) */}
          {selectedIds.size > 0 && role !== 'lecteur' && (
            <div className="bg-slate-900 text-white rounded-lg p-3 flex flex-wrap items-center justify-between gap-3 text-xs shadow-md">
              <div className="flex items-center gap-2">
                <CheckCircle className="w-4 h-4 text-emerald-400" />
                <span className="font-semibold">{selectedIds.size} employé(s) sélectionné(s)</span>
              </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-slate-400">Groupe:</span>
            {['G1', 'G2', 'G3', 'G4', 'ADM'].map((g) => (
              <button
                key={g}
                onClick={() => handleBulkGroupAssign(g)}
                className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-white rounded font-medium text-[11px]"
              >
                {g}
              </button>
            ))}

            <button
              onClick={handleBulkActivate}
              className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-600 text-white rounded font-medium text-[11px]"
            >
              Activer
            </button>

            <button
              onClick={handleBulkDeactivate}
              className="px-2.5 py-1 bg-slate-700 hover:bg-slate-600 text-white rounded font-medium text-[11px]"
            >
              Désactiver
            </button>

            <button
              onClick={handleBulkMarkRevalidate}
              className="px-2.5 py-1 bg-amber-600 hover:bg-amber-500 text-white rounded font-semibold text-[11px] cursor-pointer"
            >
              Marquer à revalider
            </button>

            <button
              type="button"
              onClick={() => void handleRunBatchGeocodeInvalid(Array.from(selectedIds))}
              disabled={isGeocodingInvalidBatch}
              className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded font-semibold text-[11px] cursor-pointer flex items-center gap-1 disabled:opacity-50"
              title="Estimer automatiquement les coordonnées GPS par géocodage inversé pour les lignes sélectionnées"
            >
              <Sparkles className="w-3 h-3" />
              <span>{isGeocodingInvalidBatch ? 'Estimation...' : 'Estimer GPS'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleAdaptOffshoreEmployees(Array.from(selectedIds))}
              disabled={isAdaptingOffshore}
              className="px-2.5 py-1 bg-cyan-700 hover:bg-cyan-600 text-white rounded font-semibold text-[11px] cursor-pointer flex items-center gap-1 disabled:opacity-50"
              title="Recaler les coordonnées sélectionnées situées en mer sur la terre ferme"
            >
              <Anchor className="w-3 h-3 text-cyan-300" />
              <span>{isAdaptingOffshore ? 'Recalage...' : 'Recaler sur terre'}</span>
            </button>

            <button
              onClick={() => {
                const filteredSel = filteredEmployees.filter((e) => selectedIds.has(e.id));
                const selectedEmps = filteredSel.length > 0 ? filteredSel : employees.filter((e) => selectedIds.has(e.id));
                exportEmployeesToCsv(
                  selectedEmps,
                  'employes_points_ramassage_selection.csv',
                  false,
                  gpsConfig,
                  employees,
                  reperes
                );
              }}
              className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded font-semibold text-[11px] cursor-pointer flex items-center gap-1"
            >
              <Download className="w-3 h-3" />
              <span>CSV sélection ({selectedIds.size})</span>
            </button>

            <button
              onClick={() => {
                const filteredSel = filteredEmployees.filter((e) => selectedIds.has(e.id));
                const selectedEmps = filteredSel.length > 0 ? filteredSel : employees.filter((e) => selectedIds.has(e.id));
                handleExportEmployeesPdf(
                  selectedEmps,
                  `Sélection d'Employés & Points de Ramassage (${selectedEmps.length})`,
                  'employes_points_ramassage_selection.pdf'
                );
              }}
              disabled={isExportingPdf}
              className="px-2.5 py-1 bg-rose-600 hover:bg-rose-500 text-white rounded font-semibold text-[11px] cursor-pointer flex items-center gap-1 disabled:opacity-50"
            >
              <FileText className="w-3 h-3" />
              <span>PDF sélection ({selectedIds.size})</span>
            </button>

            <button
              onClick={() => {
                const filteredSel = filteredEmployees.filter((e) => selectedIds.has(e.id));
                const selectedEmps = filteredSel.length > 0 ? filteredSel : employees.filter((e) => selectedIds.has(e.id));
                exportEmployeesATraiterToCsv(
                  selectedEmps,
                  employees,
                  false,
                  'selection_a_traiter.csv',
                  gpsConfig
                );
              }}
              className="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded font-semibold text-[11px] cursor-pointer"
            >
              Exporter la liste à traiter
            </button>

            <button
              onClick={() => {
                setMapSelectedOnly(true);
                setViewMode('map');
              }}
              className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded font-semibold text-[11px] cursor-pointer"
            >
              Voir sur la carte
            </button>

            <button
              onClick={handleOpenBulkDeleteModal}
              disabled={isDeleting}
              className="flex items-center gap-1.5 px-3 py-1 bg-rose-600 hover:bg-rose-500 text-white rounded font-semibold text-[11px] shadow-sm ml-1 disabled:opacity-50 cursor-pointer"
              title="Supprimer définitivement les collaborateurs sélectionnés de Supabase"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{isDeleting ? 'Suppression en cours...' : `Supprimer (${selectedIds.size})`}</span>
            </button>

            <button
              onClick={() => setSelectedIds(new Set())}
              className="text-slate-400 hover:text-white text-[11px] ml-1 underline"
            >
              Annuler sélection
            </button>
          </div>
        </div>
      )}

      {/* Virtualized Table of Employees with GPS Precision Badges & RBAC Masking */}
      {(() => {
        const totalRows = filteredEmployees.length;
        const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 6);
        const visibleCount = Math.ceil(VIEWPORT_HEIGHT / ROW_HEIGHT) + 14;
        const endIdx = Math.min(totalRows, startIdx + visibleCount);
        const topSpacer = startIdx * ROW_HEIGHT;
        const bottomSpacer = Math.max(0, (totalRows - endIdx) * ROW_HEIGHT);
        const visibleRows = filteredEmployees.slice(startIdx, endIdx);
        const colCount = role === 'lecteur' ? 8 : 11;

        return (
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div
              ref={tableContainerRef}
              onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
              className="overflow-auto"
              style={{ maxHeight: `${VIEWPORT_HEIGHT}px` }}
            >
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200 sticky top-0 z-10">
                  <tr>
                    {role !== 'lecteur' && (
                      <th className="p-3 w-8">
                        <input
                          type="checkbox"
                          onChange={handleSelectAll}
                          checked={
                            filteredEmployees.length > 0 &&
                            selectedIds.size === filteredEmployees.length
                          }
                          className="rounded border-slate-300"
                        />
                      </th>
                    )}
                    <th className="p-3">{tr('Matricule', 'Badge ID')}</th>
                    <th className="p-3">{tr('Nom & Adresse', 'Name & Address')}</th>
                    <th className="p-3">{tr('Groupe', 'Group')}</th>
                    <th className="p-3">{tr('Région & Commune', 'Region & Municipality')}</th>
                    <th className="p-3">{tr('Mode Ramassage', 'Pickup Mode')}</th>
                    <th className="p-3">{tr('Précision GPS', 'GPS Precision')}</th>
                    <th className="p-3">{tr('Source Localisation', 'Location Source')}</th>
                    {role !== 'lecteur' && <th className="p-3">{tr('Coordonnées GPS', 'GPS Coordinates')}</th>}
                    <th className="p-3">{tr('Statut', 'Status')}</th>
                    {role !== 'lecteur' && <th className="p-3 text-right">{tr('Actions', 'Actions')}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {topSpacer > 0 && (
                    <tr aria-hidden="true">
                      <td colSpan={colCount} style={{ height: `${topSpacer}px`, padding: 0 }} />
                    </tr>
                  )}
                  {visibleRows.map((emp) => {
                    const completeness = checkEmployeeDataCompleteness(emp);
                    const cls = gpsClassifications.get(emp.id) || classerPrecisionGps(emp, employees, gpsConfig);
                    const badgeMeta = getGpsBadgeMeta(cls.niveau);
                    const validatedDateStr = emp.gpsRevalideLe
                      ? new Date(emp.gpsRevalideLe).toLocaleDateString('fr-FR')
                      : emp.dateDerniereValidation
                      ? new Date(emp.dateDerniereValidation).toLocaleDateString('fr-FR')
                      : 'Non validée';
                    const tooltipText = [
                      `Source : ${emp.gpsSource || 'import'}`,
                      `Précision : ${emp.gpsPrecision !== undefined ? `${emp.gpsPrecision} m` : 'N/A'}`,
                      `Dernière validation : ${validatedDateStr}`,
                      `Raison : ${cls.raison}`,
                    ].join('\n');

                    return (
                      <tr key={emp.id} className="hover:bg-slate-50/80 transition-colors" style={{ height: `${ROW_HEIGHT}px` }}>
                        {role !== 'lecteur' && (
                          <td className="p-3">
                            <input
                              type="checkbox"
                              checked={selectedIds.has(emp.id)}
                              onChange={() => handleToggleSelect(emp.id)}
                              className="rounded border-slate-300"
                            />
                          </td>
                        )}
                        <td className="p-3 font-mono font-bold text-slate-900">{emp.badge}</td>
                        <td className="p-3 font-medium text-slate-800">
                          <div className="flex items-center gap-1.5">
                            <span>{emp.nom}</span>
                            {!completeness.isComplete && (
                              <span
                                className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200"
                                title={`Données à compléter : ${completeness.reasons.join(', ')}`}
                              >
                                Incomplet
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5">
                            <span className="truncate max-w-[220px]">{emp.adresse}</span>
                            {completeness.missingAddress && (
                              <span className="text-[10px] text-amber-700 font-semibold bg-amber-50 px-1 py-0.2 rounded border border-amber-200">
                                ⚠️ Adresse
                              </span>
                            )}
                          </div>
                          <div className="flex items-center flex-wrap gap-2 mt-0.5 text-[10px] text-slate-400">
                            {role !== 'lecteur' && (
                              emp.telephone ? (
                                <span className="font-mono">{emp.telephone}</span>
                              ) : (
                                <span className="italic">Sans téléphone</span>
                              )
                            )}
                            {(() => {
                              const birthYear = getEmployeeBirthYear(emp);
                              if (!birthYear) return null;
                              return (
                                <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 font-mono font-medium">
                                  Né(e) en {birthYear}
                                </span>
                              );
                            })()}
                          </div>
                        </td>
                        <td className="p-3">
                          <span className="font-semibold text-blue-700 font-mono">{emp.groupeId}</span>
                        </td>
                        <td className="p-3">
                          <div className="text-slate-800 font-medium">{emp.commune} ({emp.wilaya})</div>
                          <div className="text-[11px] text-slate-500 font-medium">{emp.region}</div>
                        </td>
                        <td className="p-3">
                          {emp.modeRamassage === 'domicile' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-emerald-50 text-emerald-800 rounded">
                              <span>🏠 Domicile</span>
                            </span>
                          ) : (
                            <span className="text-slate-600 text-xs">Arrêt groupé</span>
                          )}
                        </td>
                        <td className="p-3">
                          <div className="flex flex-col gap-1 items-start">
                            <span
                              title={tooltipText}
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-semibold cursor-help whitespace-nowrap ${badgeMeta.bgClass} ${badgeMeta.textClass} ${badgeMeta.borderClass}`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${badgeMeta.dotClass}`} />
                              <span>{badgeMeta.label}</span>
                            </span>
                            {(cls.revalidationRequise || emp.gpsRevalidationRequise) && (
                              <span className="text-[10px] text-amber-700 font-medium">À revalider</span>
                            )}
                          </div>
                        </td>
                        <td className="p-3">
                          {(() => {
                            const locSource = resolveLocationDataSource(emp);
                            const srcMeta = getLocationDataSourceMeta(locSource);
                            if (role === 'lecteur') {
                              return (
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold whitespace-nowrap ${srcMeta.bgClass} ${srcMeta.textClass} ${srcMeta.borderClass}`}
                                >
                                  {locSource}
                                </span>
                              );
                            }
                            return (
                              <select
                                aria-label={`Source des données de localisation pour ${emp.nom}`}
                                value={locSource}
                                onChange={(e) =>
                                  handleInlineSourceLocalisationChange(emp, e.target.value as LocationDataSource)
                                }
                                className={`px-2 py-1 rounded-md border text-[11px] font-semibold cursor-pointer focus:outline-none focus:ring-1 focus:ring-slate-500 ${srcMeta.bgClass} ${srcMeta.textClass} ${srcMeta.borderClass}`}
                              >
                                {LOCATION_DATA_SOURCES.map((src) => (
                                  <option key={src} value={src} className="bg-white text-slate-900">
                                    {src}
                                  </option>
                                ))}
                              </select>
                            );
                          })()}
                        </td>
                        {role !== 'lecteur' && (
                          <td className="p-3">
                            {emp.hasGps && emp.gps ? (
                              <div>
                                <div className="font-mono text-slate-800 font-semibold text-xs flex items-center gap-1">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                                  <span>{emp.gps.lat.toFixed(4)}, {emp.gps.lng.toFixed(4)}</span>
                                </div>
                                <div className="text-[10px] text-slate-400">
                                  ±{emp.gpsPrecision || 15} m · {emp.gpsSource || 'import'}
                                </div>
                              </div>
                            ) : (
                              <div className="flex flex-col gap-1">
                                <span className="text-rose-600 font-semibold text-[11px] flex items-center gap-1">
                                  <AlertCircle className="w-3 h-3 text-rose-500" />
                                  <span>GPS non renseigné</span>
                                </span>
                                <button
                                  onClick={() => handleSingleGeocode(emp)}
                                  disabled={isSubmitting}
                                  className="px-2 py-0.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded text-[10px] font-semibold flex items-center gap-1 w-fit shadow-xs"
                                  title="Déduire les coordonnées GPS automatiquement via l'adresse ou la commune/wilaya"
                                >
                                  <Sparkles className="w-2.5 h-2.5 text-blue-600" />
                                  <span>Déduire GPS</span>
                                </button>
                              </div>
                            )}
                          </td>
                        )}
                        <td className="p-3">
                          {emp.actif ? (
                            <span className="px-2 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800 rounded">
                              Actif
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 text-[10px] font-semibold bg-slate-100 text-slate-600 rounded">
                              Inactif
                            </span>
                          )}
                        </td>
                        {role !== 'lecteur' && (
                          <td className="p-3 text-right">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                onClick={() => handleOpenCorrectionModal(emp)}
                                className="px-2 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                                title="Corriger la position GPS sur la carte"
                              >
                                <MapPin className="w-3 h-3" />
                                <span>Corriger</span>
                              </button>
                              {!completeness.isComplete && (
                                <button
                                  onClick={() => handleOpenCompleteModal(emp)}
                                  className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded text-[11px] font-semibold flex items-center gap-1 transition-colors"
                                  title={`Compléter les données manquantes : ${completeness.reasons.join(', ')}`}
                                >
                                  <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
                                  <span>Compléter</span>
                                </button>
                              )}
                              <button
                                onClick={() => handleOpenEditModal(emp)}
                                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors"
                                title="Modifier la fiche collaborateur"
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => handleOpenDeleteModal(emp)}
                                disabled={isDeleting}
                                className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded transition-colors disabled:opacity-50 cursor-pointer"
                                title="Supprimer définitivement ce collaborateur dans Supabase"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {bottomSpacer > 0 && (
                    <tr aria-hidden="true">
                      <td colSpan={colCount} style={{ height: `${bottomSpacer}px`, padding: 0 }} />
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 text-xs flex items-center justify-between text-slate-500">
              <span>
                Tableau virtualisé : affichage fluide des lignes {totalRows === 0 ? 0 : startIdx + 1} à {endIdx} sur{' '}
                <strong className="text-slate-800">{totalRows}</strong>.
              </span>
              {role === 'lecteur' && (
                <span className="text-[11px] text-slate-500 font-medium">
                  Mode Lecteur : coordonnées GPS et téléphones masqués (Loi 18-07)
                </span>
              )}
            </div>
          </div>
        );
      })()}
      </>
      )}

      {/* MODAL 1: Proposition Position Review (EF-93, EF-94) */}
      {reviewProp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl max-w-2xl w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Examen de Proposition de Position (EF-93)
                </h3>
                <p className="text-xs text-slate-500">
                  Collaborateur: <strong className="text-slate-900">{reviewProp.nom} ({reviewProp.badge})</strong>
                </p>
              </div>
              <button
                onClick={() => setReviewProp(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 p-3 rounded-lg border border-slate-200">
              <div>
                <span className="text-slate-500 block">Distance de déplacement:</span>
                <span className="text-sm font-bold text-slate-900 font-mono">
                  {reviewProp.distanceDeplacementKm} km
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Diagnostic de sécurité (EF-94):</span>
                {reviewProp.changementImportant ? (
                  <span className="font-bold text-amber-700">Changement important (&gt; 5 km)</span>
                ) : (
                  <span className="font-semibold text-emerald-700">Ajustement normal</span>
                )}
              </div>
            </div>

            {/* Map comparing new position */}
            <div className="rounded-lg overflow-hidden border border-slate-200">
              <MapViewer
                center={reviewProp.nouvellePosition}
                zoom={13}
                markerPosition={reviewProp.nouvellePosition}
                height="260px"
              />
            </div>

            <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-200">
              <div className="flex-1">
                <input
                  type="text"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Motif si rejet (facultatif)"
                  className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    onReviewProposition(reviewProp.id, 'rejetee', rejectReason || 'Non conforme');
                    setReviewProp(null);
                  }}
                  className="px-3.5 py-2 text-xs font-semibold bg-rose-50 text-rose-700 hover:bg-rose-100 rounded-lg border border-rose-200"
                >
                  Rejeter
                </button>
                <button
                  onClick={() => {
                    onReviewProposition(reviewProp.id, 'validee');
                    setReviewProp(null);
                  }}
                  className="px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg shadow-sm"
                >
                  Valider et mettre à jour (EF-93)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: Batch Geocoding Report Modal */}
      {batchGeocodeReport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl max-w-xl w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {batchGeocodeReport.isInvalidBatch
                      ? 'Rapport de Géocodage Inversé (Adresses invalides / sélectionnées)'
                      : 'Rapport de Géolocalisation Automatique'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Enregistrement réussi dans Supabase ({batchGeocodeReport.supabaseSavedCount} lignes)
                  </p>
                </div>
              </div>
              <button
                onClick={() => setBatchGeocodeReport(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-900">
                <strong>{batchGeocodeReport.geocodedCount}</strong>{' '}
                {batchGeocodeReport.isInvalidBatch
                  ? 'adresse(s) invalide(s) ou sélectionnée(s) ont vu leurs coordonnées GPS estimées automatiquement et enregistrées dans la base Supabase.'
                  : 'collaborateur(s) sans GPS ont été géolocalisés avec succès et leurs coordonnées ont été enregistrées dans la base Supabase.'}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-center">
                  <div className="text-[10px] text-slate-500 font-medium">Par Adresse</div>
                  <div className="text-base font-bold text-slate-900 mt-0.5">
                    {batchGeocodeReport.bySourceCount.adresse}
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-center">
                  <div className="text-[10px] text-slate-500 font-medium">Par Commune</div>
                  <div className="text-base font-bold text-slate-900 mt-0.5">
                    {batchGeocodeReport.bySourceCount.commune}
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-center">
                  <div className="text-[10px] text-slate-500 font-medium">Par Daïra</div>
                  <div className="text-base font-bold text-slate-900 mt-0.5">
                    {batchGeocodeReport.bySourceCount.daira}
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-center">
                  <div className="text-[10px] text-slate-500 font-medium">Par Wilaya</div>
                  <div className="text-base font-bold text-slate-900 mt-0.5">
                    {batchGeocodeReport.bySourceCount.wilaya}
                  </div>
                </div>
              </div>

              <div>
                <div className="text-slate-700 font-semibold mb-1">Détails des attributions (échantillon) :</div>
                <div className="max-h-40 overflow-y-auto p-2.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-[11px] space-y-1 text-slate-700">
                  {batchGeocodeReport.details.map((line: string, i: number) => (
                    <div key={i} className="truncate">{line}</div>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-200">
              <button
                onClick={() => setBatchGeocodeReport(null)}
                className="px-4 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2B: Batch Municipality / GPS Verification Report Modal */}
      {locationVerifyReport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl max-w-2xl w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center font-bold">
                  <Compass className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Rapport de Vérification des Communes (GPS)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Synchronisation confirmée dans Supabase ({locationVerifyReport.supabaseSavedCount} fiche(s) enregistrée(s))
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLocationVerifyReport(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-blue-950">
                Sur <strong>{locationVerifyReport.totalChecked}</strong> employé(s) analysé(s),{' '}
                <strong>{locationVerifyReport.correctedCount}</strong> fiche(s) ont été corrigée(s) par géocodage inversé GPS et actualisée(s) en base de données.
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-center">
                  <div className="text-[10px] text-slate-500 font-medium">Communes corrigées</div>
                  <div className="text-base font-bold text-slate-900 mt-0.5 font-mono">
                    {locationVerifyReport.byFieldCount.commune}
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-center">
                  <div className="text-[10px] text-slate-500 font-medium">Daïras corrigées</div>
                  <div className="text-base font-bold text-slate-900 mt-0.5 font-mono">
                    {locationVerifyReport.byFieldCount.daira}
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-center">
                  <div className="text-[10px] text-slate-500 font-medium">Wilayas corrigées</div>
                  <div className="text-base font-bold text-slate-900 mt-0.5 font-mono">
                    {locationVerifyReport.byFieldCount.wilaya}
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-center">
                  <div className="text-[10px] text-slate-500 font-medium">Régions actualisées</div>
                  <div className="text-base font-bold text-slate-900 mt-0.5 font-mono">
                    {locationVerifyReport.byFieldCount.region}
                  </div>
                </div>
              </div>

              {locationVerifyReport.details.length > 0 && (
                <div>
                  <div className="text-slate-700 font-semibold mb-1">
                    Aperçu des fiches mises à jour ({locationVerifyReport.details.length} affichées) :
                  </div>
                  <div className="max-h-48 overflow-y-auto p-2.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-[11px] space-y-1 text-slate-700">
                    {locationVerifyReport.details.map((line, i) => (
                      <div key={i} className="truncate" title={line}>
                        {line}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setLocationVerifyReport(null)}
                className="px-4 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: Edit/Create Employee Form (EF-20) with Supabase Awaits */}
      {isEditModalOpen && editingEmployee && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl max-w-xl w-full p-6 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {editingEmployee.nom ? `Fiche Collaborateur : ${editingEmployee.nom}` : 'Créer un nouvel employé'}
                </h3>
                <p className="text-xs text-slate-500 font-mono mt-0.5">
                  Matricule : {editingEmployee.badge} · Base Supabase (PostgreSQL)
                </p>
              </div>
              <button
                onClick={() => setIsEditModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Error banner if Supabase mutation fails */}
            {submitError && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs font-medium flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{submitError}</span>
              </div>
            )}

            <form onSubmit={handleSaveEmployeeForm} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Matricule (Badge) *</label>
                  <input
                    type="text"
                    required
                    value={editingEmployee.badge}
                    onChange={(e) => setEditingEmployee({ ...editingEmployee, badge: e.target.value })}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Nom et Prénom *</label>
                  <input
                    type="text"
                    required
                    value={editingEmployee.nom}
                    onChange={(e) => setEditingEmployee({ ...editingEmployee, nom: e.target.value })}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Année de naissance</label>
                  {(() => {
                    const liveCheck = parseAndValidateBirthYear(editBirthYear);
                    const hasError = liveCheck.provided && !liveCheck.valid;
                    const maxYear = getBirthYearMax();
                    const computedAge =
                      liveCheck.provided && liveCheck.valid && liveCheck.year
                        ? new Date().getFullYear() - liveCheck.year
                        : null;
                    return (
                      <>
                        <div className="relative">
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={4}
                            value={editBirthYear}
                            onChange={(e) => {
                              const cleaned = e.target.value.replace(/[^\d]/g, '').slice(0, 4);
                              setEditBirthYear(cleaned);
                              if (submitError && submitError.toLowerCase().includes('naissance')) {
                                setSubmitError(null);
                              }
                            }}
                            placeholder={`ex: 1988 (${BIRTH_YEAR_MIN}-${maxYear})`}
                            className={`w-full px-3 py-1.5 rounded font-mono border focus:outline-none focus:ring-2 ${
                              hasError
                                ? 'bg-rose-50 border-rose-400 text-rose-900 focus:ring-rose-500'
                                : 'bg-slate-50 border-slate-300 focus:bg-white focus:ring-blue-500'
                            }`}
                          />
                          {computedAge !== null && (
                            <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                              {computedAge} ans
                            </span>
                          )}
                        </div>
                        {hasError && (
                          <p className="text-[10px] text-rose-600 font-medium mt-1">
                            Entre {BIRTH_YEAR_MIN} et {maxYear} uniquement.
                          </p>
                        )}
                      </>
                    );
                  })()}
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Téléphone</label>
                  <input
                    type="text"
                    value={editingEmployee.telephone || ''}
                    onChange={(e) => setEditingEmployee({ ...editingEmployee, telephone: e.target.value })}
                    placeholder="ex: 0550 12 34 56"
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Groupe de Travail *</label>
                  <select
                    value={editingEmployee.groupeId}
                    onChange={(e) => setEditingEmployee({ ...editingEmployee, groupeId: e.target.value })}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded"
                  >
                    <option value="G1">Groupe 01</option>
                    <option value="G2">Groupe 02</option>
                    <option value="G3">Groupe 03</option>
                    <option value="G4">Groupe 04</option>
                    <option value="ADM">Administration (5×2)</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-slate-700 font-semibold">Adresse Domicile</label>
                  {checkEmployeeDataCompleteness(editingEmployee).missingAddress && (
                    <span className="text-[11px] text-amber-700 font-medium">⚠️ Adresse générique ou incomplète</span>
                  )}
                </div>
                <input
                  type="text"
                  value={editingEmployee.adresse}
                  onChange={(e) => setEditingEmployee({ ...editingEmployee, adresse: e.target.value })}
                  placeholder="ex: Cité 500 Logts, Bâtiment B, Bethioua"
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Wilaya *</label>
                  <select
                    value={editingEmployee.wilaya}
                    onChange={(e) => handleWilayaChange(e.target.value)}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded"
                  >
                    {wilayasList.map((w) => (
                      <option key={w} value={w}>
                        {w}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Daïra *</label>
                  <select
                    value={editingEmployee.daira}
                    onChange={(e) => handleDairaChange(e.target.value)}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded"
                  >
                    {editDairas.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Commune *</label>
                  <select
                    value={editingEmployee.commune}
                    onChange={(e) => handleCommuneChange(e.target.value)}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded"
                  >
                    {editCommunes.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Mode Ramassage</label>
                  <select
                    value={editingEmployee.modeRamassage}
                    onChange={(e) => setEditingEmployee({ ...editingEmployee, modeRamassage: e.target.value as any })}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded"
                  >
                    <option value="repere">Repère partagé (Arrêt de bus)</option>
                    <option value="domicile">Domicile (Isolé EF-96)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Source des données de localisation</label>
                  <select
                    aria-label="Source des données de localisation"
                    value={editingEmployee.sourceLocalisation || resolveLocationDataSource(editingEmployee)}
                    onChange={(e) =>
                      setEditingEmployee({
                        ...editingEmployee,
                        sourceLocalisation: e.target.value as LocationDataSource,
                      })
                    }
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-semibold text-slate-800"
                  >
                    {LOCATION_DATA_SOURCES.map((src) => (
                      <option key={src} value={src}>
                        {src}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Statut Collaborateur</label>
                  <select
                    value={editingEmployee.actif ? 'actif' : 'inactif'}
                    onChange={(e) => setEditingEmployee({ ...editingEmployee, actif: e.target.value === 'actif' })}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded"
                  >
                    <option value="actif">Actif (Inclus dans les tournées)</option>
                    <option value="inactif">Inactif (Exclu des tournées)</option>
                  </select>
                </div>
              </div>

              {/* Coordonnées GPS WGS84 with smart deduction button */}
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-rose-600" />
                    <span>Coordonnées GPS Domicile (WGS84)</span>
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        const latNum = parseFloat(editLat.trim().replace(',', '.'));
                        const lngNum = parseFloat(editLng.trim().replace(',', '.'));
                        if (isNaN(latNum) || isNaN(lngNum) || (latNum === 0 && lngNum === 0)) {
                          setSubmitError('Veuillez saisir des coordonnées GPS valides (latitude et longitude) pour vérifier la commune.');
                          return;
                        }
                        const loc = autoDetermineLocation({ lat: latNum, lng: lngNum });
                        setEditingEmployee({
                          ...editingEmployee,
                          commune: loc.commune,
                          daira: loc.daira,
                          wilaya: loc.wilaya,
                          region: loc.region,
                        });
                        setSubmitError(null);
                      }}
                      className="text-[11px] text-emerald-700 hover:text-emerald-900 font-semibold flex items-center gap-1 underline cursor-pointer"
                    >
                      <Compass className="w-3 h-3" />
                      <span>Vérifier Commune/Daïra via GPS</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const geo = geocodeEmployee(editingEmployee);
                        if (geo) {
                          setEditLat(geo.coords.lat.toString());
                          setEditLng(geo.coords.lng.toString());
                          setEditingEmployee({ ...editingEmployee, sourceLocalisation: 'GeoCode' });
                          setSubmitError(null);
                        } else {
                          setSubmitError('Impossible de déduire la position. Veuillez préciser l adresse ou la commune.');
                        }
                      }}
                      className="text-[11px] text-blue-700 hover:text-blue-900 font-semibold flex items-center gap-1 underline cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>Déduire GPS depuis l'adresse</span>
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-600 font-medium mb-0.5">Latitude</label>
                    <input
                      type="text"
                      value={editLat}
                      onChange={(e) => setEditLat(e.target.value)}
                      placeholder="ex: 35.8051"
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 font-medium mb-0.5">Longitude</label>
                    <input
                      type="text"
                      value={editLng}
                      onChange={(e) => setEditLng(e.target.value)}
                      placeholder="ex: -0.2589"
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded font-mono text-xs"
                    />
                  </div>
                </div>
                {editLat && editLng && !isNaN(parseFloat(editLat)) && !isNaN(parseFloat(editLng)) && (
                  <div className="text-[11px] text-emerald-700 font-medium flex items-center gap-1">
                    <CheckCircle className="w-3 h-3" />
                    <span>Position GPS valide : {parseFloat(editLat).toFixed(4)}, {parseFloat(editLng).toFixed(4)}</span>
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  className="px-3 py-1.5 border border-slate-300 text-slate-700 rounded hover:bg-slate-50"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-1.5 bg-slate-900 text-white rounded font-semibold hover:bg-slate-800 disabled:opacity-50 flex items-center gap-1.5"
                >
                  {isSubmitting ? (
                    <>
                      <RotateCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Enregistrement dans Supabase...</span>
                    </>
                  ) : (
                    <span>Enregistrer dans Supabase</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: Standalone Excel / CSV Importer with Mandatory Matricule & Conflict Comparison */}
      <ExcelImporter
        isOpen={isImportModalOpen}
        employees={employees}
        onClose={() => setIsImportModalOpen(false)}
        onImportComplete={handleExcelImportComplete}
      />

      {/* In-app Deletion Confirmation Modal (Safe for Sandboxed Iframes) */}
      {deleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-5 shadow-2xl border border-slate-200">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900">
                  {deleteModal.type === 'single'
                    ? 'Confirmer la suppression du collaborateur'
                    : `Supprimer ${deleteModal.count} collaborateurs sélectionnés ?`}
                </h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  {deleteModal.type === 'single' && deleteModal.employee ? (
                    <>
                      Voulez-vous supprimer définitivement <strong>{deleteModal.employee.nom}</strong> (Matricule :{' '}
                      <span className="font-mono font-semibold">{deleteModal.employee.badge}</span>) ?
                    </>
                  ) : (
                    `Cette opération va exécuter une requête DELETE directe sur Supabase pour les ${deleteModal.count} collaborateurs sélectionnés.`
                  )}
                </p>
              </div>
            </div>

            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800 space-y-1">
              <div className="font-semibold flex items-center gap-1.5 text-amber-900">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>Action immédiate dans Supabase (PostgreSQL)</span>
              </div>
              <p className="text-[11px] text-amber-700">
                L enregistrement sera supprimé de la table <code className="font-mono">employes</code> et la suppression sera propagée en temps réel.
              </p>
            </div>

            {deleteError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{deleteError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteModal(null)}
                disabled={isDeleting}
                className="px-4 py-2 border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleConfirmExecuteDelete}
                disabled={isDeleting}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg shadow-sm transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isDeleting ? (
                  <>
                    <RotateCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Suppression en cours...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Confirmer la suppression</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 5: Corriger la position GPS (Leaflet draggable + parseCoordinates + contour Wilaya) */}
      {correctingEmployee && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-3xl w-full p-6 space-y-4 shadow-2xl border border-slate-200 my-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-rose-600" />
                  <span>Corriger la position GPS : {correctingEmployee.nom}</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Matricule <strong className="font-mono text-slate-800">{correctingEmployee.badge}</strong> ·{' '}
                  {correctingEmployee.commune} ({correctingEmployee.wilaya})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCorrectingEmployee(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSavePositionCorrection} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-slate-700 font-semibold mb-1">
                    Coordonnées (Décimal, DMS ou lien Google Maps / OSM)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={correctionInput}
                      onChange={(e) => setCorrectionInput(e.target.value)}
                      placeholder="Ex: 35.8042, -0.2594 ou lien Google Maps"
                      className="flex-1 px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg font-mono focus:bg-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleParseCorrectionInput}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white font-semibold rounded-lg cursor-pointer"
                    >
                      Localiser
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Wilaya déclarée</label>
                  <select
                    value={correctionWilaya}
                    onChange={(e) => {
                      const nextW = e.target.value;
                      setCorrectionWilaya(nextW);
                      if (correctionCoords) {
                        const check = isPointInWilayaContour(correctionCoords, nextW);
                        setCorrectionError(check.inside ? null : check.reason || null);
                      }
                    }}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg font-semibold"
                  >
                    {wilayasList.map((w) => (
                      <option key={w} value={w}>{w}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Source localisation</label>
                  <select
                    aria-label="Source des données de localisation (correction)"
                    value={correctionSourceLocalisation}
                    onChange={(e) => setCorrectionSourceLocalisation(e.target.value as LocationDataSource)}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg font-semibold"
                  >
                    {LOCATION_DATA_SOURCES.map((src) => (
                      <option key={src} value={src}>{src}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="rounded-xl overflow-hidden border border-slate-200">
                <MapViewer
                  center={correctionCoords || { lat: 35.8042, lng: -0.2594 }}
                  zoom={correctionCoords ? 14 : 11}
                  markerPosition={correctionCoords || undefined}
                  isDraggableMarker={true}
                  height="320px"
                  showZoneBoundary={true}
                  showLayerControls={false}
                  showLegend={false}
                  onMarkerChange={(coords) => {
                    setCorrectionCoords(coords);
                    setCorrectionInput(`${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`);
                    const check = isPointInWilayaContour(coords, correctionWilaya);
                    setCorrectionError(check.inside ? null : check.reason || null);
                  }}
                />
              </div>

              {correctionCoords && (() => {
                const autoLoc = autoDetermineLocation(correctionCoords);
                const check = isPointInWilayaContour(correctionCoords, correctionWilaya);
                return (
                  <div className={`p-3 rounded-lg border flex flex-wrap items-center justify-between gap-2 ${
                    check.inside ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'
                  }`}>
                    <div>
                      <div className="font-semibold">
                        Point sélectionné : <span className="font-mono">{correctionCoords.lat.toFixed(5)}, {correctionCoords.lng.toFixed(5)}</span>
                      </div>
                      <div className="text-[11px]">
                        Commune détectée : <strong>{autoLoc.commune}</strong> ({autoLoc.wilaya}) · Contrôle contour ({correctionWilaya}) :{' '}
                        <strong>{check.inside ? 'Conforme' : 'Hors contour'}</strong>
                      </div>
                    </div>
                    {!check.inside && autoLoc.wilaya && (
                      <button
                        type="button"
                        onClick={() => {
                          setCorrectionWilaya(autoLoc.wilaya);
                          setCorrectionError(null);
                        }}
                        className="px-2.5 py-1 bg-white border border-rose-300 text-rose-800 rounded font-semibold hover:bg-rose-100 cursor-pointer"
                      >
                        Adapter à {autoLoc.wilaya}
                      </button>
                    )}
                  </div>
                );
              })()}

              {correctionError && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg flex items-center gap-2 font-medium">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{correctionError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setCorrectingEmployee(null)}
                  className="px-4 py-2 border border-slate-300 text-slate-700 rounded-lg font-semibold hover:bg-slate-50"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={isSavingCorrection || !correctionCoords}
                  className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg font-bold flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {isSavingCorrection ? (
                    <>
                      <RotateCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Enregistrement...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle className="w-4 h-4 text-emerald-400" />
                      <span>Valider et enregistrer (manuel)</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
