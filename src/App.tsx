import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  Employee,
  Repere,
  Vehicule,
  PropositionPosition,
  AbsencePlanifiee,
  ScenarioOptimisation,
  ProjectionMensuelle,
  AuditLogEntry,
  OfflineAction,
  GlobalSyncStatus,
  UserRole,
  AppUser,
  AuthSession,
  PlanningReelImport,
  ActiveImportSyncIndicator,
} from './types';
import { StorageService } from './lib/storage';
import { CAHIER_DES_CHARGES_DATA } from './lib/cahierDesCharges';
import { autoDetermineLocation, cleanAddressString } from './lib/geo';
import { BENCHMARK_REF_DATE } from './lib/planning';
import { findNearestActiveRepere } from './lib/optimization';
import { Navbar } from './components/Navbar';
import { Sidebar, WorkspaceTopBar } from './components/Sidebar';
import { OfflineConflictModal } from './components/OfflineConflictModal';
import { PublicQrModal } from './components/PublicQrModal';
import { LoginGatePage } from './pages/LoginGatePage';
import { DashboardPage } from './pages/DashboardPage';
import { OptimizationPage } from './pages/OptimizationPage';
import { PlanningPage } from './pages/PlanningPage';
import { ProjectionPage } from './pages/ProjectionPage';
import { ReperesPage } from './pages/ReperesPage';
import { EmployeesPage } from './pages/EmployeesPage';
import { VehiclesPage } from './pages/VehiclesPage';
import { StatisticsPage } from './pages/StatisticsPage';
import { SettingsAndAuditPage } from './pages/SettingsAndAuditPage';
import { PublicCollectPage } from './pages/PublicCollectPage';
import { GpsQualityAnalysisPage } from './pages/GpsQualityAnalysisPage';
import { RealPlanningAnalysisPage } from './pages/RealPlanningAnalysisPage';
import { fetchPlanningReelImports } from './lib/realPlanningSupabase';
import { buildApiUrl } from './lib/api';
import { clearGpsClassificationCache, classerPrecisionGps, normalizeLocationDataSource } from './lib/gpsPrecision';
import {
  extractBirthYearFromRow,
  getEmployeeBirthYear,
  loadLocalBirthYearsMap,
} from './lib/birthYear';
import {
  authenticateUser,
  hashPassword,
  isTabAllowedForRole,
  getRoleLabel,
} from './lib/auth';
import { useI18n, getLocalizedRoleLabel } from './lib/i18n';
import {
  fetchEmployesFromSupabase,
  fetchPointsRamassageFromSupabase,
  fetchUtilisateursFromSupabase,
  fetchScenariosFromSupabase,
  saveScenarioToSupabase,
  deleteScenarioInSupabase,
  fetchProjectionsFromSupabase,
  saveProjectionToSupabase,
  fetchAbsencesFromSupabase,
  saveAbsenceToSupabase,
  deleteAbsenceInSupabase,
  fetchVehiculesFromSupabase,
  syncVehiculesToSupabase,
  fetchPropositionsFromSupabase,
  savePropositionToSupabase,
  fetchAuditLogsFromSupabase,
  insertAuditLogToSupabase,
  fetchAppSettingsFromSupabase,
  submitPublicCollectInSupabase,
  updateEmployeeInSupabase,
  updateUserInSupabase,
  recordUserLastAccessInSupabase,
  batchUpsertEmployeesInSupabase,
  batchUpsertReperesInSupabase,
  syncLignesToSupabase,
  subscribeToSupabaseRealtime,
  isNetworkOfflineError,
  logoutViaPhpApi,
  changePasswordViaPhpApi,
} from './lib/supabase';
import { getApiAuthToken } from './lib/api';
import {
  replayOfflineQueue,
  resolveOfflineConflictAction,
} from './lib/offlineSync';

function syncRepereCounts(empList: Employee[], repList: Repere[]): Repere[] {
  if (empList.length === 0) return repList;
  const counts = new Map<string, number>();
  empList.forEach((e) => {
    if (e.actif && e.modeRamassage !== 'domicile' && e.repereId) {
      counts.set(e.repereId, (counts.get(e.repereId) || 0) + 1);
    }
  });
  return repList.map((r) => ({
    ...r,
    effectifRattache: counts.get(r.id) ?? 0,
  }));
}

export default function App() {
  const { appLang, tr, tr3 } = useI18n();
  const [authSession, setAuthSession] = useState<AuthSession | null>(() => {
    const stored = StorageService.getAuthSession();
    if (stored && !getApiAuthToken()) {
      StorageService.saveAuthSession(null);
      return null;
    }
    return stored;
  });
  const [publicViewActive, setPublicViewActive] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const params = new URLSearchParams(window.location.search);
    const hash = window.location.hash.toLowerCase();
    const wantsManagementLogin =
      params.get('login') === '1' ||
      params.get('mode') === 'gestion' ||
      params.get('mode') === 'login' ||
      hash === '#login' ||
      hash === '#gestion';
    return !wantsManagementLogin;
  });
  const [currentTab, setCurrentTab] = useState<string>(() => {
    if (typeof window === 'undefined') return 'dashboard';
    const params = new URLSearchParams(window.location.search);
    const hash = window.location.hash.toLowerCase();
    const wantsPublic =
      params.get('public') === '1' ||
      params.get('mode') === 'public' ||
      hash === '#public';
    return wantsPublic ? 'collecte_publique' : 'dashboard';
  });
  const [isPublicQrOpen, setIsPublicQrOpen] = useState<boolean>(false);
  const [employeesFilterIntent, setEmployeesFilterIntent] = useState<string | null>(null);
  const [isLoadingUsers, setIsLoadingUsers] = useState<boolean>(true);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('transportoptim_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState<boolean>(false);

  // Sync state dynamically if URL changes via back/forward or programmatic navigation
  useEffect(() => {
    const handleUrlRouting = () => {
      if (typeof window === 'undefined') return;
      const params = new URLSearchParams(window.location.search);
      const hash = window.location.hash.toLowerCase();
      const wantsPublic =
        params.get('public') === '1' ||
        params.get('mode') === 'public' ||
        hash === '#public';
      const wantsManagementLogin =
        params.get('login') === '1' ||
        params.get('mode') === 'gestion' ||
        params.get('mode') === 'login' ||
        hash === '#login' ||
        hash === '#gestion';

      if (wantsPublic) {
        setPublicViewActive(true);
        setCurrentTab('collecte_publique');
      } else if (wantsManagementLogin) {
        setPublicViewActive(false);
      }
    };

    window.addEventListener('popstate', handleUrlRouting);
    window.addEventListener('hashchange', handleUrlRouting);
    return () => {
      window.removeEventListener('popstate', handleUrlRouting);
      window.removeEventListener('hashchange', handleUrlRouting);
    };
  }, []);

  const handleToggleSidebarCollapse = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('transportoptim_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      setTimeout(() => {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('resize'));
        }
      }, 220);
      return next;
    });
  };

  // Change own password modal state
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false);
  const [currentPwdInput, setCurrentPwdInput] = useState('');
  const [newPwdInput, setNewPwdInput] = useState('');
  const [confirmPwdInput, setConfirmPwdInput] = useState('');
  const [pwdChangeError, setPwdChangeError] = useState<string | null>(null);
  const [isSavingPwd, setIsSavingPwd] = useState(false);

  // Active role strictly derived from authenticated user profile
  const role: UserRole = authSession ? authSession.role : 'lecteur';

  const handleNavigateTab = (tab: string, filterIntent?: string) => {
    if (authSession && !isTabAllowedForRole(tab, authSession.role)) {
      setCurrentTab('dashboard');
      return;
    }
    setCurrentTab(tab);
    if (filterIntent) {
      setEmployeesFilterIntent(filterIntent);
    }
  };

  // Application Data States (hydrate synchronously from local cache when offline or while Supabase loads)
  const [employees, setEmployees] = useState<Employee[]>(() => StorageService.getEmployees());
  const [reperes, setReperes] = useState<Repere[]>(() => {
    const cachedEmps = StorageService.getEmployees();
    const cachedReps = StorageService.getReperes();
    return cachedReps.length > 0 ? syncRepereCounts(cachedEmps, cachedReps) : [];
  });
  const [vehicules, setVehicules] = useState<Vehicule[]>([]);
  const [propositions, setPropositions] = useState<PropositionPosition[]>([]);
  const [absences, setAbsences] = useState<AbsencePlanifiee[]>([]);
  const [savedScenarios, setSavedScenarios] = useState<ScenarioOptimisation[]>([]);
  const [currentScenario, setCurrentScenario] = useState<ScenarioOptimisation | null>(null);
  const [savedProjections, setSavedProjections] = useState<ProjectionMensuelle[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [offlineQueue, setOfflineQueue] = useState<OfflineAction[]>(() => StorageService.getOfflineQueue());
  const [users, setUsers] = useState<AppUser[]>(() => StorageService.getUsers());
  const [isSupabaseLive, setIsSupabaseLive] = useState<boolean>(false);
  const [supabaseSyncMessage, setSupabaseSyncMessage] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isReplayingQueue, setIsReplayingQueue] = useState<boolean>(false);
  const [isConflictModalOpen, setIsConflictModalOpen] = useState<boolean>(false);
  const [isResolvingConflict, setIsResolvingConflict] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [planningReelImports, setPlanningReelImports] = useState<PlanningReelImport[]>([]);
  const [selectedPlanningImportId, setSelectedPlanningImportId] = useState<string | null>(null);
  const [activeImportSync, setActiveImportSync] = useState<ActiveImportSyncIndicator | null>(null);

  const conflictActions = useMemo(
    () => offlineQueue.filter((item) => item.statut === 'conflit'),
    [offlineQueue]
  );

  const syncStatus: GlobalSyncStatus = useMemo(() => {
    if (conflictActions.length > 0) return 'conflit';
    if (syncError || offlineQueue.some((item) => item.statut === 'erreur')) return 'erreur';
    if (isReplayingQueue || offlineQueue.length > 0) return 'en_attente';
    return 'synchronise';
  }, [isReplayingQueue, conflictActions.length, syncError, offlineQueue]);

  // Load Initial Data: Supabase is ALWAYS the primary source of truth.
  // Local storage / IndexedDB is used ONLY as cache or offline fallback.
  // Demo/seed data NEVER overwrites existing data automatically.
  useEffect(() => {
    async function initApp() {
      StorageService.saveCahierDesCharges(CAHIER_DES_CHARGES_DATA);

      // Load auxiliary local cache (never auto-seeds employees/reperes/scenarios)
      const cachedVehicules = StorageService.getVehicules();
      const cachedProps = StorageService.getPropositions();
      const cachedLogs = StorageService.getAuditLog();
      const cachedQueue = StorageService.getOfflineQueue();
      const cachedUsers = StorageService.getUsers();
      setVehicules(cachedVehicules);
      setPropositions(cachedProps);
      setAuditLogs(cachedLogs);
      setOfflineQueue(cachedQueue);
      setUsers(cachedUsers);

      // 1. PRIORITY: Load directly from PHP / MySQL API when authenticated
      if (!getApiAuthToken()) {
        setIsLoadingUsers(false);
        return;
      }
      try {
        const [
          sbEmps,
          sbPoints,
          sbUsers,
          sbScenariosRes,
          sbProjsRes,
          sbAbsencesRes,
          sbVehiculesRes,
          sbPropsRes,
          sbAuditRes,
          sbSettingsRes,
          sbPlanningImportsRes,
        ] = await Promise.all([
          fetchEmployesFromSupabase(),
          fetchPointsRamassageFromSupabase(),
          fetchUtilisateursFromSupabase(),
          fetchScenariosFromSupabase(),
          fetchProjectionsFromSupabase(),
          fetchAbsencesFromSupabase(),
          fetchVehiculesFromSupabase(),
          fetchPropositionsFromSupabase(),
          fetchAuditLogsFromSupabase(),
          fetchAppSettingsFromSupabase(),
          fetchPlanningReelImports(),
        ]);

        // Hydrate IDB cache ONLY to preserve purely local client-side fields (e.g., busHabituel)
        // without EVER overwriting Supabase authoritative fields.
        let cachedEmps: Employee[] = [];
        let cachedReps: Repere[] = [];
        try {
          const idbData = await StorageService.hydrateFromIDB();
          cachedEmps = idbData.employees || StorageService.getEmployees();
          cachedReps = idbData.reperes || StorageService.getReperes();
        } catch {
          cachedEmps = StorageService.getEmployees();
          cachedReps = StorageService.getReperes();
        }

        const cachedRepById = new Map(cachedReps.map((lr) => [lr.id, lr]));
        const authoritativePoints: Repere[] = sbPoints.map((sbR) => {
          const local = cachedRepById.get(sbR.id);
          return {
            ...sbR,
            estPermanent: sbR.estPermanent ?? local?.estPermanent ?? true,
          };
        });

        const activeAuthoritativePoints = authoritativePoints.filter(
          (r) => r.actif !== false && r.gps && Number.isFinite(r.gps.lat) && Number.isFinite(r.gps.lng)
        );
        const activePointIdSet = new Set(activeAuthoritativePoints.map((r) => r.id));

        const cachedEmpByBadge = new Map(
          cachedEmps.map((le) => [le.badge.trim().toUpperCase(), le])
        );
        const authoritativeEmployees: Employee[] = sbEmps.map((sbE) => {
          const local = cachedEmpByBadge.get(sbE.badge.trim().toUpperCase());
          const merged: Employee = local
            ? {
                ...sbE,
                anneeNaissance: sbE.anneeNaissance ?? local.anneeNaissance,
                dateNaissance: sbE.dateNaissance ?? local.dateNaissance,
                repereId: sbE.repereId ?? local.repereId,
                modeRamassage: sbE.modeRamassage ?? local.modeRamassage,
                busHabituel: sbE.busHabituel ?? local.busHabituel,
                dateDerniereValidation: sbE.dateDerniereValidation ?? local.dateDerniereValidation,
              }
            : sbE;

          if (
            merged.modeRamassage !== 'domicile' &&
            merged.hasGps &&
            merged.gps &&
            activeAuthoritativePoints.length > 0 &&
            (!merged.repereId || !activePointIdSet.has(merged.repereId))
          ) {
            const nearest = findNearestActiveRepere(merged.gps, activeAuthoritativePoints, 1500);
            if (nearest) {
              return { ...merged, repereId: nearest.id };
            }
          }
          return merged;
        });

        setEmployees(authoritativeEmployees);
        StorageService.saveEmployees(authoritativeEmployees);

        const syncedPoints = syncRepereCounts(authoritativeEmployees, authoritativePoints);
        setReperes(syncedPoints);
        StorageService.saveReperes(syncedPoints);

        if (sbUsers.length > 0) {
          const localHashes = StorageService.getLocalPasswordHashes();
          const mergedUsers = sbUsers.map((su) => ({
            ...su,
            passwordHash: su.passwordHash || localHashes[su.email.trim().toLowerCase()],
          }));
          setUsers(mergedUsers);
          StorageService.saveUsers(mergedUsers);

          // Validate active persisted session against live Supabase users
          setAuthSession((prevSession) => {
            if (!prevSession) return null;
            const liveUser = mergedUsers.find(
              (u) => u.email.trim().toLowerCase() === prevSession.email.trim().toLowerCase()
            );
            if (!liveUser || liveUser.statut !== 'actif') {
              StorageService.saveAuthSession(null);
              return null;
            }
            const syncedSession: AuthSession = {
              ...prevSession,
              userId: liveUser.id,
              nom: liveUser.nom,
              role: liveUser.role,
              service: liveUser.service,
            };
            StorageService.saveAuthSession(syncedSession);
            return syncedSession;
          });
        }

        // Persisted scenarios from Supabase (never auto-overwrite with dummy scenario)
        if (!sbScenariosRes.error) {
          setSavedScenarios(sbScenariosRes.data);
          StorageService.saveScenarios(sbScenariosRes.data);
          setCurrentScenario(sbScenariosRes.data[0] || null);
        } else {
          const cachedScenarios = StorageService.getScenarios();
          setSavedScenarios(cachedScenarios);
          setCurrentScenario(cachedScenarios[0] || null);
        }

        // Persisted monthly projections from Supabase
        if (!sbProjsRes.error) {
          setSavedProjections(sbProjsRes.data);
          StorageService.saveProjections(sbProjsRes.data);
        } else {
          setSavedProjections(StorageService.getProjections());
        }

        // Persisted planned absences from Supabase
        if (!sbAbsencesRes.error) {
          setAbsences(sbAbsencesRes.data);
          StorageService.saveAbsences(sbAbsencesRes.data);
        } else {
          setAbsences(StorageService.getAbsences());
        }

        // Persisted fleet vehicles from Supabase (initialize default fleet if none saved locally or remotely yet)
        if (!sbVehiculesRes.error && sbVehiculesRes.data.length > 0) {
          setVehicules(sbVehiculesRes.data);
          StorageService.saveVehicules(sbVehiculesRes.data);
        } else if (!StorageService.hasSavedVehicules() || cachedVehicules.length === 0) {
          const defaultFleet = StorageService.getDefaultVehicules();
          setVehicules(defaultFleet);
          StorageService.saveVehicules(defaultFleet);
        }

        // Persisted GPS position proposals from Supabase
        if (!sbPropsRes.error && !sbPropsRes.tableMissing) {
          setPropositions(sbPropsRes.data);
          StorageService.savePropositions(sbPropsRes.data);
        }

        // Persisted audit log entries from Supabase (merge with recent local logs)
        if (!sbAuditRes.error && sbAuditRes.data.length > 0) {
          setAuditLogs(sbAuditRes.data);
        }

        // Persisted application settings (optimization params / GPS config / real planning retention)
        if (!sbSettingsRes.error && sbSettingsRes.data) {
          if (sbSettingsRes.data.optimization_params) {
            StorageService.saveOptimizationParams(sbSettingsRes.data.optimization_params);
          }
          if (sbSettingsRes.data.gps_config) {
            StorageService.saveGpsConfig(sbSettingsRes.data.gps_config);
          }
          if (sbSettingsRes.data.real_planning_retention !== undefined) {
            const val = sbSettingsRes.data.real_planning_retention?.retentionMonths ?? null;
            StorageService.saveRealPlanningRetentionMonths(val);
          }
        }

        if (!sbPlanningImportsRes.error) {
          setPlanningReelImports(sbPlanningImportsRes.data);
        }

        setIsSupabaseLive(true);
        setLastSyncedAt(new Date());
        setSyncError(null);
        setSupabaseSyncMessage(
          `Synchronisé avec MySQL Plesk : ${authoritativeEmployees.length} employés, ${syncedPoints.length} repères, ${sbScenariosRes.data.length} scénario(s).`
        );
      } catch (err) {
        console.warn('Mode hors-ligne actif (MySQL Plesk non joignable, utilisation du cache local):', err);
        setIsSupabaseLive(false);
        setSupabaseSyncMessage('Mode hors-ligne actif : données restaurées depuis le cache local.');

        let fallbackEmployees = StorageService.getEmployees();
        let fallbackReperes = StorageService.getReperes();
        let fallbackScenarios = StorageService.getScenarios();
        try {
          const idbData = await StorageService.hydrateFromIDB();
          if (idbData.employees && idbData.employees.length > 0) fallbackEmployees = idbData.employees;
          if (idbData.reperes && idbData.reperes.length > 0) fallbackReperes = idbData.reperes;
          if (idbData.scenarios && idbData.scenarios.length > 0) fallbackScenarios = idbData.scenarios;
        } catch {
          // keep localStorage cache
        }

        setEmployees(fallbackEmployees);
        setReperes(syncRepereCounts(fallbackEmployees, fallbackReperes));
        setSavedScenarios(fallbackScenarios);
        setCurrentScenario(fallbackScenarios[0] || null);
        setSavedProjections(StorageService.getProjections());
        setAbsences(StorageService.getAbsences());
        if (!StorageService.hasSavedVehicules() || cachedVehicules.length === 0) {
          const defaultFleet = StorageService.getDefaultVehicules();
          setVehicules(defaultFleet);
          StorageService.saveVehicules(defaultFleet);
        }
      } finally {
        setIsLoadingUsers(false);
      }
    }

    initApp();

    // 2. Setup Supabase Realtime Channels for live synchronization (including scenarios_optimisation)
    const unsubscribeRealtime = subscribeToSupabaseRealtime({
      onEmployeeChange: (event, row) => {
        if (!row) return;
        if (event === 'INSERT') {
          clearGpsClassificationCache();
          setEmployees((prev) => {
            if (prev.some((e) => e.badge === row.matricule)) return prev;
            const coords =
              row.latitude && row.longitude
                ? { lat: Number(row.latitude), lng: Number(row.longitude) }
                : undefined;
            const loc = coords ? autoDetermineLocation(coords) : null;
            const localBirthMap = loadLocalBirthYearsMap();
            const badgeKey = String(row.matricule || `EMP-${row.id}`).trim().toUpperCase();
            const anneeNaissance = extractBirthYearFromRow(row) ?? localBirthMap.get(badgeKey);
            const newEmp: Employee = {
              id: `emp-sb-${row.id}`,
              badge: row.matricule || `EMP-${row.id}`,
              nom: `${row.prenom ? row.prenom + ' ' : ''}${row.nom || 'Collaborateur'}`,
              telephone: row.telephone || undefined,
              anneeNaissance,
              dateNaissance: anneeNaissance ? `${anneeNaissance}-01-01` : undefined,
              adresse: cleanAddressString(row.adresse || loc?.commune || 'Rue principale', row.commune || loc?.commune, row.wilaya || loc?.wilaya),
              wilaya: row.wilaya || loc?.wilaya || 'Oran',
              daira: row.daira || loc?.daira || 'Bethioua',
              commune: row.commune || loc?.commune || 'Bethioua',
              region: row.region || loc?.region || 'Oran Est',
              gps: coords,
              hasGps: !!coords,
              gpsPrecision: row.precision_m !== undefined && row.precision_m !== null ? Number(row.precision_m) : coords ? 15 : undefined,
              gpsSource:
                row.gps_source ||
                (normalizeLocationDataSource(row.source_localisation) === 'Saisi Manuel sur APP.'
                  ? 'manuel'
                  : coords
                  ? 'import'
                  : undefined),
              sourceLocalisation: normalizeLocationDataSource(row.source_localisation),
              gpsNiveau: row.gps_niveau || undefined,
              gpsRevalidationRequise: row.gps_revalidation_requise !== undefined ? Boolean(row.gps_revalidation_requise) : undefined,
              gpsRevalideLe: row.gps_revalide_le || undefined,
              gpsRevalidePar: row.gps_revalide_par || undefined,
              modeRamassage: row.mode_ramassage === 'domicile' ? 'domicile' : 'repere',
              repereId: row.repere_id || undefined,
              busHabituel: row.bus_habituel || undefined,
              groupeId: row.service || 'G1',
              actif: row.statut !== 'Inactif',
              dateEntree: row.created_at ? row.created_at.split('T')[0] : BENCHMARK_REF_DATE,
              consentementDonnees: true,
              version: row.version !== undefined && row.version !== null ? Number(row.version) : 1,
              updatedAt: row.updated_at || row.created_at || undefined,
            };
            const updated = [newEmp, ...prev];
            StorageService.saveEmployees(updated);
            return updated;
          });
        } else if (event === 'UPDATE') {
          clearGpsClassificationCache();
          setEmployees((prev) => {
            const updated = prev.map((e) => {
              if (e.badge === row.matricule) {
                const hasGps = row.latitude !== null && row.longitude !== null;
                const coords = hasGps ? { lat: Number(row.latitude), lng: Number(row.longitude) } : undefined;
                const loc = coords ? autoDetermineLocation(coords) : null;
                const hasBirthKey =
                  Object.prototype.hasOwnProperty.call(row, 'annee_naissance') ||
                  Object.prototype.hasOwnProperty.call(row, 'date_naissance');
                const extractedBirth = extractBirthYearFromRow(row);
                const explicitClear =
                  hasBirthKey &&
                  row.annee_naissance === null &&
                  (row.date_naissance === null || row.date_naissance === undefined);
                const nextBirthYear =
                  extractedBirth !== undefined
                    ? extractedBirth
                    : explicitClear
                    ? undefined
                    : e.anneeNaissance;
                return {
                  ...e,
                  nom: `${row.prenom ? row.prenom + ' ' : ''}${row.nom || e.nom}`,
                  adresse: cleanAddressString(row.adresse || e.adresse, row.commune || (loc ? loc.commune : e.commune), row.wilaya || (loc ? loc.wilaya : e.wilaya)),
                  telephone: row.telephone !== undefined ? row.telephone : e.telephone,
                  anneeNaissance: nextBirthYear,
                  dateNaissance: nextBirthYear ? `${nextBirthYear}-01-01` : explicitClear ? undefined : e.dateNaissance,
                  groupeId: row.service || e.groupeId,
                  hasGps,
                  gps: coords,
                  gpsPrecision: row.precision_m !== undefined && row.precision_m !== null ? Number(row.precision_m) : e.gpsPrecision,
                  gpsSource: row.gps_source !== undefined && row.gps_source !== null ? row.gps_source : e.gpsSource,
                  sourceLocalisation:
                    row.source_localisation !== undefined && row.source_localisation !== null
                      ? normalizeLocationDataSource(row.source_localisation) || e.sourceLocalisation
                      : e.sourceLocalisation,
                  gpsNiveau: row.gps_niveau !== undefined && row.gps_niveau !== null ? row.gps_niveau : e.gpsNiveau,
                  gpsRevalidationRequise: row.gps_revalidation_requise !== undefined && row.gps_revalidation_requise !== null ? Boolean(row.gps_revalidation_requise) : e.gpsRevalidationRequise,
                  gpsRevalideLe: row.gps_revalide_le !== undefined ? row.gps_revalide_le : e.gpsRevalideLe,
                  gpsRevalidePar: row.gps_revalide_par !== undefined ? row.gps_revalide_par : e.gpsRevalidePar,
                  modeRamassage:
                    row.mode_ramassage !== undefined && row.mode_ramassage !== null
                      ? row.mode_ramassage === 'domicile'
                        ? 'domicile'
                        : 'repere'
                      : e.modeRamassage,
                  repereId: row.repere_id !== undefined ? (row.repere_id || undefined) : e.repereId,
                  busHabituel: row.bus_habituel !== undefined ? (row.bus_habituel || undefined) : e.busHabituel,
                  wilaya: row.wilaya || (loc ? loc.wilaya : e.wilaya),
                  daira: row.daira || (loc ? loc.daira : e.daira),
                  commune: row.commune || (loc ? loc.commune : e.commune),
                  region: row.region || (loc ? loc.region : e.region),
                  actif: row.statut !== 'Inactif',
                  version: row.version !== undefined && row.version !== null ? Number(row.version) : e.version,
                  updatedAt: row.updated_at || e.updatedAt,
                };
              }
              return e;
            });
            StorageService.saveEmployees(updated);
            return updated;
          });
        } else if (event === 'DELETE') {
          clearGpsClassificationCache();
          setEmployees((prev) => {
            const updated = prev.filter((e) => {
              if (row.matricule && e.badge === row.matricule) return false;
              if (row.id && (e.id === `emp-sb-${row.id}` || e.id === String(row.id))) return false;
              return true;
            });
            StorageService.saveEmployees(updated);
            return updated;
          });
        }
      },
      onRepereChange: (event, row) => {
        if (!row) return;
        if (event === 'INSERT') {
          setReperes((prev) => {
            if (prev.some((r) => r.id === `rep-sb-${row.id}` || r.nom === row.nom)) return prev;
            const coords = {
              lat: Number(row.latitude) || 35.8042,
              lng: Number(row.longitude) || -0.2594,
            };
            const loc = autoDetermineLocation(coords);
            const newRep: Repere = {
              id: `rep-sb-${row.id}`,
              nom: row.nom,
              adresse: row.adresse || `${loc.commune}, ${loc.wilaya}`,
              wilaya: row.wilaya || loc.wilaya,
              daira: row.daira || loc.daira,
              commune: row.commune || loc.commune,
              region: row.region || loc.region,
              gps: coords,
              rayonMarcheM: Number(row.rayon_marche_m) || 700,
              type: row.type || 'arret_bus',
              capaciteAttente: Number(row.capacite) || 50,
              voieSecurisee: row.voie_securisee !== undefined && row.voie_securisee !== null ? Boolean(row.voie_securisee) : true,
              verrouille: Boolean(row.verrouille),
              estPermanent: row.est_permanent !== undefined && row.est_permanent !== null ? Boolean(row.est_permanent) : Boolean(row.verrouille),
              estDepartCircuit: Boolean(row.est_depart_circuit),
              actif: row.actif !== undefined && row.actif !== null ? Boolean(row.actif) : true,
              origine: row.origine || 'manuel',
              statut: row.statut === 'a_valider' ? 'a_valider' : 'valide',
              localisationAuto: Boolean(row.localisation_auto),
              effectifRattache: 0,
              version: row.version !== undefined && row.version !== null ? Number(row.version) : 1,
              updatedAt: row.updated_at || row.created_at || undefined,
            };
            const updated = [...prev, newRep];
            StorageService.saveReperes(updated);
            return updated;
          });
        } else if (event === 'UPDATE') {
          setReperes((prev) => {
            const updated = prev.map((r) => {
              if (r.id === `rep-sb-${row.id}` || r.nom === row.nom) {
                const coords = {
                  lat: Number(row.latitude) || r.gps.lat,
                  lng: Number(row.longitude) || r.gps.lng,
                };
                const loc = autoDetermineLocation(coords);
                return {
                  ...r,
                  nom: row.nom || r.nom,
                  adresse: row.adresse || r.adresse,
                  gps: coords,
                  wilaya: row.wilaya || loc.wilaya,
                  daira: row.daira || loc.daira,
                  commune: row.commune || loc.commune,
                  region: row.region || loc.region,
                  type: row.type || r.type,
                  voieSecurisee:
                    row.voie_securisee !== undefined && row.voie_securisee !== null
                      ? Boolean(row.voie_securisee)
                      : r.voieSecurisee,
                  verrouille: row.verrouille !== undefined ? Boolean(row.verrouille) : r.verrouille,
                  estPermanent:
                    row.est_permanent !== undefined && row.est_permanent !== null
                      ? Boolean(row.est_permanent)
                      : r.estPermanent,
                  estDepartCircuit:
                    row.est_depart_circuit !== undefined && row.est_depart_circuit !== null
                      ? Boolean(row.est_depart_circuit)
                      : r.estDepartCircuit,
                  actif: row.actif !== undefined && row.actif !== null ? Boolean(row.actif) : r.actif,
                  origine: row.origine || r.origine,
                  localisationAuto:
                    row.localisation_auto !== undefined && row.localisation_auto !== null
                      ? Boolean(row.localisation_auto)
                      : r.localisationAuto,
                  statut: row.statut || r.statut,
                  rayonMarcheM: row.rayon_marche_m ? Number(row.rayon_marche_m) : r.rayonMarcheM,
                  capaciteAttente: row.capacite ? Number(row.capacite) : r.capaciteAttente,
                  version: row.version !== undefined && row.version !== null ? Number(row.version) : r.version,
                  updatedAt: row.updated_at || r.updatedAt,
                };
              }
              return r;
            });
            StorageService.saveReperes(updated);
            return updated;
          });
        } else if (event === 'DELETE') {
          setReperes((prev) => {
            const updated = prev.filter((r) => r.id !== `rep-sb-${row.id}` && r.nom !== row.nom);
            StorageService.saveReperes(updated);
            return updated;
          });
        }
      },
      onUserChange: (event, row) => {
        if (!row) return;
        if (event === 'INSERT') {
          setUsers((prev) => {
            if (prev.some((u) => u.email === row.email)) return prev;
            const newUser: AppUser = {
              id: `usr-sb-${row.id}`,
              nom: row.nom,
              email: row.email,
              telephone: row.telephone || undefined,
              role: row.role || 'lecteur',
              service: row.service || 'Exploitation',
              statut: row.statut || 'actif',
              dateCreation: row.created_at ? row.created_at.split('T')[0] : '2026-11-10',
              passwordHash: row.mot_de_passe_hash || undefined,
            };
            const updated = [...prev, newUser];
            StorageService.saveUsers(updated);
            return updated;
          });
        } else if (event === 'UPDATE') {
          setUsers((prev) => {
            const updated = prev.map((u) => {
              if (u.email === row.email) {
                return {
                  ...u,
                  nom: row.nom || u.nom,
                  role: row.role || u.role,
                  service: row.service || u.service,
                  statut: row.statut || u.statut,
                  telephone: row.telephone !== undefined ? row.telephone : u.telephone,
                  passwordHash: row.mot_de_passe_hash || u.passwordHash,
                };
              }
              return u;
            });
            StorageService.saveUsers(updated);
            return updated;
          });
          setAuthSession((prevSession) => {
            if (!prevSession || prevSession.email.toLowerCase() !== String(row.email || '').toLowerCase()) {
              return prevSession;
            }
            if (row.statut === 'inactif') {
              StorageService.saveAuthSession(null);
              return null;
            }
            const nextSession: AuthSession = {
              ...prevSession,
              nom: row.nom || prevSession.nom,
              role: (row.role as UserRole) || prevSession.role,
              service: row.service || prevSession.service,
            };
            StorageService.saveAuthSession(nextSession);
            return nextSession;
          });
        } else if (event === 'DELETE') {
          setUsers((prev) => {
            const updated = prev.filter((u) => u.email !== row.email);
            StorageService.saveUsers(updated);
            return updated;
          });
          setAuthSession((prevSession) => {
            if (prevSession && prevSession.email.toLowerCase() === String(row.email || '').toLowerCase()) {
              StorageService.saveAuthSession(null);
              return null;
            }
            return prevSession;
          });
        }
      },
      onScenarioChange: () => {
        void fetchScenariosFromSupabase().then((res) => {
          if (!res.error) {
            setSavedScenarios(res.data);
            StorageService.saveScenarios(res.data);
            setCurrentScenario((prev) => {
              if (!prev) return res.data[0] || null;
              const match = res.data.find((s) => s.id === prev.id);
              return match || prev;
            });
            setLastSyncedAt(new Date());
          }
        });
      },
      onPlanningReelImportChange: () => {
        void fetchPlanningReelImports().then((res) => {
          if (!res.error) {
            setPlanningReelImports(res.data);
            setLastSyncedAt(new Date());
          }
        });
      },
    });

    return () => {
      unsubscribeRealtime();
    };
  }, []);

  // Confirmed write handlers: await Supabase confirmation BEFORE updating UI;
  // rollback and display integrated page error on failure, or enqueue if offline.
  const handleSaveEmployees = async (
    newEmployees: Employee[],
    options?: { skipRemoteSync?: boolean }
  ): Promise<{ success: boolean; error?: string }> => {
    if (!options?.skipRemoteSync) {
      const res = await batchUpsertEmployeesInSupabase(newEmployees);
      if (!res.success) {
        const errMsg = `Échec de synchronisation employés dans MySQL Plesk : ${res.error || 'Erreur réseau'}. Modification locale annulée.`;
        setSyncError(errMsg);
        return { success: false, error: res.error };
      }
      setLastSyncedAt(new Date());
      setSyncError(null);
    }

    setEmployees(newEmployees);
    StorageService.saveEmployees(newEmployees);
    setReperes((prevReps) => {
      const synced = syncRepereCounts(newEmployees, prevReps);
      StorageService.saveReperes(synced);
      return synced;
    });
    return { success: true };
  };

  const handleSaveReperes = async (
    newReperes: Repere[],
    options?: { skipRemoteSync?: boolean }
  ): Promise<{ success: boolean; error?: string }> => {
    if (!options?.skipRemoteSync) {
      const res = await batchUpsertReperesInSupabase(newReperes);
      if (!res.success) {
        const errMsg = `Échec de synchronisation repères dans MySQL Plesk : ${res.error || 'Erreur réseau'}. Modification locale annulée.`;
        setSyncError(errMsg);
        return { success: false, error: res.error };
      }
      setLastSyncedAt(new Date());
      setSyncError(null);
    }

    setReperes(newReperes);
    StorageService.saveReperes(newReperes);
    return { success: true };
  };

  const handleSaveVehicules = (newVehicules: Vehicule[]) => {
    setVehicules(newVehicules);
    StorageService.saveVehicules(newVehicules);
    syncVehiculesToSupabase(newVehicules)
      .then((res) => {
        if (res.success) {
          setLastSyncedAt(new Date());
          setSyncError(null);
        } else if (res.error) {
          setSyncError(`Échec de synchronisation de la flotte dans MySQL Plesk : ${res.error}`);
        }
      })
      .catch((err: any) => {
        setSyncError(`Échec de synchronisation de la flotte dans MySQL Plesk : ${err?.message || 'Erreur réseau'}`);
      });
  };

  const handleLoadScenario = (scenario: ScenarioOptimisation) => {
    setCurrentScenario(scenario);
    setGlobalToast(`Scénario « ${scenario.nom} » chargé.`);
    setTimeout(() => setGlobalToast(null), 3000);
  };

  const handleRefreshScenarios = useCallback(async () => {
    const res = await fetchScenariosFromSupabase();
    if (res.error) {
      setSyncError(`Impossible de charger les scénarios depuis MySQL Plesk : ${res.error}`);
      return;
    }
    setSavedScenarios(res.data);
    StorageService.saveScenarios(res.data);
    setCurrentScenario((prev) => {
      if (!prev) return res.data[0] || null;
      return res.data.find((s) => s.id === prev.id) || res.data[0] || null;
    });
    setLastSyncedAt(new Date());
    setSyncError(null);
  }, []);

  const handleScenariosLoadedFromPage = useCallback((loaded: ScenarioOptimisation[]) => {
    setSavedScenarios(loaded);
    StorageService.saveScenarios(loaded);
    setCurrentScenario((prev) => {
      if (!prev) return loaded[0] || null;
      return loaded.find((s) => s.id === prev.id) || prev;
    });
    setLastSyncedAt(new Date());
    setSyncError(null);
  }, []);

  const handleScenarioConfirmedFromPage = useCallback((saved: ScenarioOptimisation) => {
    setCurrentScenario(saved);
    setSavedScenarios((prev) => [saved, ...prev.filter((s) => s.id !== saved.id)]);
    StorageService.saveScenario(saved);
    setLastSyncedAt(new Date());
    setSyncError(null);
  }, []);

  const handleSaveScenario = async (
    scenario: ScenarioOptimisation
  ): Promise<{ success: boolean; queued?: boolean; error?: string }> => {
    const actor = authSession?.email || authSession?.nom || 'system';
    const existing = savedScenarios.find((s) => s.id === scenario.id);
    const nowIso = new Date().toISOString();
    const scenarioToSave: ScenarioOptimisation = {
      ...scenario,
      auteur: scenario.auteur || existing?.auteur || actor,
      modifieLe: nowIso,
      version: (existing?.version || scenario.version || 0) + 1,
    };

    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline) {
      StorageService.enqueueOfflineAction('scenario_save', scenarioToSave, {
        entityId: scenarioToSave.id,
        entityLabel: `Scénario ${scenarioToSave.nom}`,
        baseUpdatedAt: existing?.modifieLe,
        baseVersion: existing?.version,
        baseSnapshot: existing,
      });
      setOfflineQueue(StorageService.getOfflineQueue());
      setCurrentScenario(scenarioToSave);
      const updated = [scenarioToSave, ...savedScenarios.filter((s) => s.id !== scenarioToSave.id)];
      setSavedScenarios(updated);
      StorageService.saveScenario(scenarioToSave);
      return { success: true, queued: true };
    }

    const res = await saveScenarioToSupabase(scenarioToSave, actor);
    if (!res.success) {
      if (isNetworkOfflineError(res.error)) {
        StorageService.enqueueOfflineAction('scenario_save', scenarioToSave, {
          entityId: scenarioToSave.id,
          entityLabel: `Scénario ${scenarioToSave.nom}`,
          baseUpdatedAt: existing?.modifieLe,
          baseVersion: existing?.version,
          baseSnapshot: existing,
        });
        setOfflineQueue(StorageService.getOfflineQueue());
        setCurrentScenario(scenarioToSave);
        const updated = [scenarioToSave, ...savedScenarios.filter((s) => s.id !== scenarioToSave.id)];
        setSavedScenarios(updated);
        StorageService.saveScenario(scenarioToSave);
        return { success: true, queued: true };
      }

      // Rollback: do NOT modify currentScenario / savedScenarios when Supabase rejects write
      const errMsg = `Échec de sauvegarde du scénario dans MySQL Plesk : ${res.error || 'Erreur API'}. Modification annulée.`;
      setSyncError(errMsg);
      return { success: false, error: res.error };
    }

    // Confirmed by Supabase -> commit to UI and local cache
    setCurrentScenario(scenarioToSave);
    const updated = [scenarioToSave, ...savedScenarios.filter((s) => s.id !== scenarioToSave.id)];
    setSavedScenarios(updated);
    StorageService.saveScenario(scenarioToSave);
    setLastSyncedAt(new Date());
    setSyncError(null);

    if (scenarioToSave.lignes && scenarioToSave.lignes.length > 0) {
      syncLignesToSupabase(scenarioToSave.lignes).catch((err) =>
        console.warn('Legacy lignes sync warning:', err)
      );
    }

    return { success: true };
  };

  const handleDeleteScenario = async (
    scenarioId: string
  ): Promise<{ success: boolean; error?: string }> => {
    const res = await deleteScenarioInSupabase(scenarioId);
    if (!res.success) {
      const errMsg = `Échec de suppression du scénario dans MySQL Plesk : ${res.error || 'Erreur API'}.`;
      setSyncError(errMsg);
      return { success: false, error: res.error };
    }
    const updated = savedScenarios.filter((s) => s.id !== scenarioId);
    setSavedScenarios(updated);
    StorageService.saveScenarios(updated);
    setCurrentScenario((prev) => (prev?.id === scenarioId ? updated[0] || null : prev));
    setLastSyncedAt(new Date());
    setSyncError(null);
    return { success: true };
  };

  const handleSaveProjection = async (
    projection: ProjectionMensuelle
  ): Promise<{ success: boolean; queued?: boolean; error?: string }> => {
    const actor = authSession?.email || authSession?.nom || 'system';
    const existing = savedProjections.find((p) => p.id === projection.id || p.mois === projection.mois);
    const projToSave: ProjectionMensuelle = {
      ...projection,
      id: existing?.id || projection.id,
      auteur: projection.auteur || actor,
      version: existing?.version ?? projection.version ?? 0,
    };

    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline) {
      const offlineProj: ProjectionMensuelle = {
        ...projToSave,
        version: (projToSave.version || 0) + 1,
        modifieLe: new Date().toISOString(),
      };
      StorageService.enqueueOfflineAction('projection_save', offlineProj, {
        entityId: offlineProj.id,
        entityLabel: `Projection ${offlineProj.mois}`,
        baseUpdatedAt: existing?.modifieLe || existing?.dateCalcul,
        baseVersion: existing?.version,
        baseSnapshot: existing,
      });
      setOfflineQueue(StorageService.getOfflineQueue());
      const updated = [offlineProj, ...savedProjections.filter((p) => p.id !== offlineProj.id)];
      setSavedProjections(updated);
      StorageService.saveProjection(offlineProj);
      return { success: true, queued: true };
    }

    const res = await saveProjectionToSupabase(projToSave, actor);
    if (!res.success) {
      if (isNetworkOfflineError(res.error)) {
        const offlineProj: ProjectionMensuelle = {
          ...projToSave,
          version: (projToSave.version || 0) + 1,
          modifieLe: new Date().toISOString(),
        };
        StorageService.enqueueOfflineAction('projection_save', offlineProj, {
          entityId: offlineProj.id,
          entityLabel: `Projection ${offlineProj.mois}`,
          baseUpdatedAt: existing?.modifieLe || existing?.dateCalcul,
          baseVersion: existing?.version,
          baseSnapshot: existing,
        });
        setOfflineQueue(StorageService.getOfflineQueue());
        const updated = [offlineProj, ...savedProjections.filter((p) => p.id !== offlineProj.id)];
        setSavedProjections(updated);
        StorageService.saveProjection(offlineProj);
        return { success: true, queued: true };
      }

      const errMsg = `Échec de sauvegarde de la projection dans MySQL Plesk : ${res.error || 'Erreur API'}. Modification annulée.`;
      setSyncError(errMsg);
      return { success: false, error: res.error };
    }

    const confirmed = res.data || projToSave;
    const updated = [confirmed, ...savedProjections.filter((p) => p.id !== confirmed.id)];
    setSavedProjections(updated);
    StorageService.saveProjection(confirmed);
    setLastSyncedAt(new Date());
    setSyncError(null);
    return { success: true };
  };

  const handleProjectionsLoaded = useCallback((loaded: ProjectionMensuelle[]) => {
    setSavedProjections(loaded);
    StorageService.saveProjections(loaded);
    setLastSyncedAt(new Date());
  }, []);

  const handleProjectionConfirmed = useCallback((saved: ProjectionMensuelle) => {
    setSavedProjections((prev) => [saved, ...prev.filter((p) => p.id !== saved.id)]);
    StorageService.saveProjection(saved);
    setLastSyncedAt(new Date());
    setSyncError(null);
  }, []);

  const handleSaveAbsence = async (
    absence: AbsencePlanifiee
  ): Promise<{ success: boolean; queued?: boolean; error?: string }> => {
    const actor = authSession?.email || authSession?.nom || 'system';
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline) {
      StorageService.enqueueOfflineAction('absence_save', absence, {
        entityId: absence.id,
        entityLabel: `Absence ${absence.matricule || absence.employeeId}`,
      });
      setOfflineQueue(StorageService.getOfflineQueue());
      const updated = [absence, ...absences.filter((a) => a.id !== absence.id)];
      setAbsences(updated);
      StorageService.saveAbsences(updated);
      return { success: true, queued: true };
    }

    const res = await saveAbsenceToSupabase(absence, actor);
    if (!res.success) {
      if (isNetworkOfflineError(res.error)) {
        StorageService.enqueueOfflineAction('absence_save', absence, {
          entityId: absence.id,
          entityLabel: `Absence ${absence.matricule || absence.employeeId}`,
        });
        setOfflineQueue(StorageService.getOfflineQueue());
        const updated = [absence, ...absences.filter((a) => a.id !== absence.id)];
        setAbsences(updated);
        StorageService.saveAbsences(updated);
        return { success: true, queued: true };
      }
      const errMsg = `Échec d'enregistrement de l'absence dans MySQL Plesk : ${res.error || 'Erreur API'}.`;
      setSyncError(errMsg);
      return { success: false, error: res.error };
    }

    const updated = [absence, ...absences.filter((a) => a.id !== absence.id)];
    setAbsences(updated);
    StorageService.saveAbsences(updated);
    setLastSyncedAt(new Date());
    setSyncError(null);
    return { success: true };
  };

  const handleDeleteAbsence = async (
    absenceId: string
  ): Promise<{ success: boolean; queued?: boolean; error?: string }> => {
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline) {
      StorageService.enqueueOfflineAction('absence_delete', { id: absenceId }, {
        entityId: absenceId,
        entityLabel: `Suppression absence ${absenceId}`,
      });
      setOfflineQueue(StorageService.getOfflineQueue());
      const updated = absences.filter((a) => a.id !== absenceId);
      setAbsences(updated);
      StorageService.saveAbsences(updated);
      return { success: true, queued: true };
    }

    const res = await deleteAbsenceInSupabase(absenceId);
    if (!res.success) {
      if (isNetworkOfflineError(res.error)) {
        StorageService.enqueueOfflineAction('absence_delete', { id: absenceId }, {
          entityId: absenceId,
          entityLabel: `Suppression absence ${absenceId}`,
        });
        setOfflineQueue(StorageService.getOfflineQueue());
        const updated = absences.filter((a) => a.id !== absenceId);
        setAbsences(updated);
        StorageService.saveAbsences(updated);
        return { success: true, queued: true };
      }
      const errMsg = `Échec de suppression de l'absence dans MySQL Plesk : ${res.error || 'Erreur API'}.`;
      setSyncError(errMsg);
      return { success: false, error: res.error };
    }

    const updated = absences.filter((a) => a.id !== absenceId);
    setAbsences(updated);
    StorageService.saveAbsences(updated);
    setLastSyncedAt(new Date());
    setSyncError(null);
    return { success: true };
  };

  const handleLogAudit = (action: string, objet: string, details: string) => {
    const actorName = authSession ? authSession.nom : 'Portail Public';
    StorageService.logAction(action, objet, details, role, actorName);
    const updatedLogs = StorageService.getAuditLog();
    setAuditLogs(updatedLogs);
    if (updatedLogs[0]) {
      insertAuditLogToSupabase(updatedLogs[0]).catch(() => {});
    }
  };

  const handleLoginSuccess = (session: AuthSession, user: AppUser) => {
    setAuthSession(session);
    StorageService.saveAuthSession(session);
    setPublicViewActive(false);
    setCurrentTab('dashboard');
    recordUserLastAccessInSupabase(user.email).catch(() => {});
    if (getApiAuthToken()) {
      void handleRefreshFromSupabase();
    }
    StorageService.logAction(
      'CONNEXION_GESTION',
      user.email,
      `Connexion réussie de ${user.nom} (${getRoleLabel(user.role)}).`,
      user.role,
      user.nom
    );
    setAuditLogs(StorageService.getAuditLog());
    setGlobalToast(
      tr(
        `Bienvenue ${user.nom} — Connecté en tant que ${getLocalizedRoleLabel(user.role, 'fr')}.`,
        `Welcome ${user.nom} — Signed in as ${getLocalizedRoleLabel(user.role, 'en')}.`
      )
    );
    setTimeout(() => setGlobalToast(null), 4000);
  };

  const handleLogout = () => {
    if (authSession) {
      StorageService.logAction(
        'DECONNEXION_GESTION',
        authSession.email,
        `Déconnexion de ${authSession.nom} (${getRoleLabel(authSession.role)}).`,
        authSession.role,
        authSession.nom
      );
      setAuditLogs(StorageService.getAuditLog());
    }
    void logoutViaPhpApi();
    setAuthSession(null);
    StorageService.saveAuthSession(null);
    setCurrentTab('dashboard');
    setPublicViewActive(false);
  };

  const handleOpenChangePasswordModal = () => {
    setCurrentPwdInput('');
    setNewPwdInput('');
    setConfirmPwdInput('');
    setPwdChangeError(null);
    setIsChangePasswordOpen(true);
  };

  const handleSubmitOwnPasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authSession) return;
    setPwdChangeError(null);

    if (newPwdInput.trim().length < 6) {
      setPwdChangeError(
        tr(
          'Le nouveau mot de passe doit contenir au moins 6 caractères.',
          'The new password must be at least 6 characters long.'
        )
      );
      return;
    }
    if (newPwdInput.trim() !== confirmPwdInput.trim()) {
      setPwdChangeError(
        tr(
          'La confirmation du nouveau mot de passe ne correspond pas.',
          'Password confirmation does not match.'
        )
      );
      return;
    }

    setIsSavingPwd(true);
    try {
      if (getApiAuthToken()) {
        const apiPwdRes = await changePasswordViaPhpApi(currentPwdInput, newPwdInput.trim());
        if (!apiPwdRes.success) {
          setPwdChangeError(apiPwdRes.error || 'Mot de passe actuel incorrect.');
          return;
        }
        const updatedSession: AuthSession = { ...authSession, usedDefaultPassword: false };
        setAuthSession(updatedSession);
        StorageService.saveAuthSession(updatedSession);
        handleLogAudit('MODIFICATION_MOT_DE_PASSE', authSession.email, 'Mot de passe modifié par l’utilisateur.');
        setIsChangePasswordOpen(false);
        setGlobalToast('Votre mot de passe a été mis à jour avec succès.');
        setTimeout(() => setGlobalToast(null), 4000);
        return;
      }

      const localHashes = StorageService.getLocalPasswordHashes();
      const check = await authenticateUser(users, authSession.email, currentPwdInput, localHashes);
      if (!check.success || !check.user) {
        setPwdChangeError('Mot de passe actuel incorrect.');
        return;
      }

      const nextHash = await hashPassword(newPwdInput.trim());
      const updatedUser: AppUser = { ...check.user, passwordHash: nextHash };
      const res = await updateUserInSupabase(updatedUser);
      if (!res.success) {
        setPwdChangeError(`Erreur lors de l’enregistrement : ${res.error}`);
        return;
      }

      StorageService.setLocalPasswordHash(updatedUser.email, nextHash);
      const nextUsers = users.map((u) =>
        u.email.toLowerCase() === updatedUser.email.toLowerCase() ? updatedUser : u
      );
      setUsers(nextUsers);
      StorageService.saveUsers(nextUsers);

      const updatedSession: AuthSession = { ...authSession, usedDefaultPassword: false };
      setAuthSession(updatedSession);
      StorageService.saveAuthSession(updatedSession);

      handleLogAudit('MODIFICATION_MOT_DE_PASSE', updatedUser.email, 'Mot de passe modifié par l’utilisateur.');
      setIsChangePasswordOpen(false);
      setGlobalToast('Votre mot de passe a été mis à jour avec succès.');
      setTimeout(() => setGlobalToast(null), 4000);
    } catch (err: any) {
      setPwdChangeError(err?.message || 'Erreur lors de la mise à jour du mot de passe.');
    } finally {
      setIsSavingPwd(false);
    }
  };

  const handleSaveUsers = (newUsers: AppUser[]) => {
    setUsers(newUsers);
    StorageService.saveUsers(newUsers);
  };

  // Review position propositions (EF-93, EF-94) with confirmed Supabase write
  const handleReviewProposition = async (propId: string, decision: 'validee' | 'rejetee', motif?: string) => {
    const prop = propositions.find((p) => p.id === propId);
    if (!prop) return;

    if (decision === 'validee') {
      const targetEmp = employees.find((emp) => emp.id === prop.employeeId);
      if (targetEmp) {
        const nowIso = new Date().toISOString();
        const validateur = role === 'admin' ? 'Administrateur' : 'Planificateur';
        clearGpsClassificationCache();
        const candidate: Employee = {
          ...targetEmp,
          gps: prop.nouvellePosition,
          hasGps: true,
          gpsPrecision: prop.precisionM,
          gpsSource: 'manuel',
          sourceLocalisation: 'Saisi Manuel sur APP.',
          gpsRevalidationRequise: false,
          gpsRevalideLe: nowIso,
          gpsRevalidePar: validateur,
          gpsDate: nowIso.split('T')[0],
          dateDerniereValidation: nowIso,
        };
        const cls = classerPrecisionGps(candidate, employees, StorageService.getGpsConfig());
        const finalEmp: Employee = {
          ...candidate,
          gpsNiveau: cls.niveau,
          gpsRevalidationRequise: cls.revalidationRequise,
        };

        const res = await updateEmployeeInSupabase(finalEmp);
        if (!res.success) {
          if (isNetworkOfflineError(res.error) || (typeof navigator !== 'undefined' && !navigator.onLine)) {
            StorageService.enqueueOfflineAction('employe_update', finalEmp, {
              entityId: finalEmp.badge,
              entityLabel: `${finalEmp.nom} (${finalEmp.badge})`,
              baseUpdatedAt: targetEmp.updatedAt,
              baseVersion: targetEmp.version,
              baseSnapshot: targetEmp,
            });
            setOfflineQueue(StorageService.getOfflineQueue());
          } else {
            setSyncError(`Échec de validation dans MySQL Plesk : ${res.error}. Modification annulée.`);
            return;
          }
        } else {
          setLastSyncedAt(new Date());
          setSyncError(null);
        }

        const updatedEmployees = employees.map((emp) => (emp.id === finalEmp.id ? finalEmp : emp));
        await handleSaveEmployees(updatedEmployees, { skipRemoteSync: true });
      }
    }

    const updatedProps = propositions.map((p) =>
      p.id === propId
        ? {
            ...p,
            statut: decision,
            dateDecision: new Date().toISOString(),
            decideur: role === 'admin' ? 'Administrateur' : 'Planificateur',
            motifRejet: motif,
          }
        : p
    );

    setPropositions(updatedProps);
    StorageService.savePropositions(updatedProps);
    const decided = updatedProps.find((p) => p.id === propId);
    if (decided) {
      savePropositionToSupabase(decided).catch(() => {});
    }
    handleLogAudit(
      'DECISION_PROPOSITION_POSITION',
      prop.badge,
      `Proposition ${propId} ${decision === 'validee' ? 'validée' : 'rejetée'} (${motif || 'conforme'}).`
    );
  };

  // Confirm existing position on public page (EF-91) with Supabase confirmation
  const handleConfirmExistingPosition = async (empId: string, authenticatedEmp?: Employee) => {
    const baseEmp = employees.find((e) => e.id === empId) || authenticatedEmp;
    if (!baseEmp) return;
    const emp: Employee = {
      ...baseEmp,
      anneeNaissance: baseEmp.anneeNaissance ?? authenticatedEmp?.anneeNaissance,
      dateNaissance: baseEmp.dateNaissance ?? authenticatedEmp?.dateNaissance,
    };
    const nowIso = new Date().toISOString();
    clearGpsClassificationCache();
    const nextGpsSource: Employee['gpsSource'] =
      emp.gpsSource && ['navigateur', 'carte', 'manuel'].includes(emp.gpsSource)
        ? emp.gpsSource
        : 'manuel';
    const nextPrecision = emp.gpsPrecision && emp.gpsPrecision <= 30 ? emp.gpsPrecision : 10;
    const candidate: Employee = {
      ...emp,
      gpsSource: nextGpsSource,
      gpsPrecision: nextPrecision,
      sourceLocalisation: 'Saisi Manuel sur APP.',
      gpsNiveau: 'precis',
      dateDerniereValidation: nowIso,
      gpsRevalidationRequise: false,
      gpsRevalideLe: nowIso,
      gpsRevalidePar: 'Portail Employé (Confirmation)',
    };
    const cls = classerPrecisionGps(candidate, employees, StorageService.getGpsConfig());
    const finalEmp: Employee = {
      ...candidate,
      gpsNiveau: cls.niveau,
      gpsRevalidationRequise: cls.revalidationRequise,
    };

    const hasAuth = Boolean(getApiAuthToken());
    const offlineActionType: OfflineAction['type'] = hasAuth ? 'employe_update' : 'collecte';
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline) {
      StorageService.enqueueOfflineAction(offlineActionType, finalEmp, {
        entityId: finalEmp.badge,
        entityLabel: `${finalEmp.nom} (${finalEmp.badge})`,
        baseUpdatedAt: emp.updatedAt,
        baseVersion: emp.version,
        baseSnapshot: emp,
      });
      setOfflineQueue(StorageService.getOfflineQueue());
    } else {
      const res = hasAuth
        ? await updateEmployeeInSupabase(finalEmp)
        : await submitPublicCollectInSupabase(finalEmp, getEmployeeBirthYear(finalEmp));
      if (!res.success) {
        if (isNetworkOfflineError(res.error)) {
          StorageService.enqueueOfflineAction(offlineActionType, finalEmp, {
            entityId: finalEmp.badge,
            entityLabel: `${finalEmp.nom} (${finalEmp.badge})`,
            baseUpdatedAt: emp.updatedAt,
            baseVersion: emp.version,
            baseSnapshot: emp,
          });
          setOfflineQueue(StorageService.getOfflineQueue());
        } else {
          setSyncError(`Échec de confirmation dans MySQL Plesk : ${res.error}.`);
          return;
        }
      } else {
        setLastSyncedAt(new Date());
        setSyncError(null);
      }
    }

    const updated = employees.some((e) => e.id === empId || e.badge === finalEmp.badge)
      ? employees.map((e) => (e.id === empId || e.badge === finalEmp.badge ? finalEmp : e))
      : [finalEmp, ...employees];
    await handleSaveEmployees(updated, { skipRemoteSync: true });
    handleLogAudit('CONFIRMATION_POSITION', emp.badge, 'Le salarié a confirmé l exactitude de son point de ramassage.');
  };

  // Direct update of employee from public collection page: await Supabase confirmation BEFORE UI commit
  const handleUpdateEmployeeDirect = async (
    updatedEmp: Employee
  ): Promise<{ success: boolean; error?: string }> => {
    const previousEmp = employees.find((e) => e.id === updatedEmp.id || e.badge === updatedEmp.badge);
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

    clearGpsClassificationCache();
    const portalCandidate: Employee = {
      ...updatedEmp,
      anneeNaissance: updatedEmp.anneeNaissance ?? previousEmp?.anneeNaissance,
      dateNaissance: updatedEmp.dateNaissance ?? previousEmp?.dateNaissance,
      sourceLocalisation: 'Saisi Manuel sur APP.',
      gpsPrecision:
        updatedEmp.gpsPrecision && updatedEmp.gpsPrecision <= 30 ? updatedEmp.gpsPrecision : 10,
      gpsSource:
        updatedEmp.gpsSource && ['navigateur', 'carte', 'manuel'].includes(updatedEmp.gpsSource)
          ? updatedEmp.gpsSource
          : 'manuel',
      gpsRevalidationRequise: false,
      gpsRevalidePar: updatedEmp.gpsRevalidePar || 'Portail Employé',
    };
    const portalCls = classerPrecisionGps(portalCandidate, employees, StorageService.getGpsConfig());
    const normalizedEmp: Employee = {
      ...portalCandidate,
      gpsNiveau: portalCls.niveau,
      gpsRevalidationRequise: portalCls.revalidationRequise,
    };

    const mergeDirectEmployee = (list: Employee[], target: Employee) =>
      list.some((e) => e.id === target.id || e.badge === target.badge)
        ? list.map((e) => (e.id === target.id || e.badge === target.badge ? target : e))
        : [target, ...list];

    if (isOffline) {
      StorageService.enqueueOfflineAction('collecte', normalizedEmp, {
        entityId: normalizedEmp.badge,
        entityLabel: `${normalizedEmp.nom} (${normalizedEmp.badge})`,
        baseUpdatedAt: previousEmp?.updatedAt,
        baseVersion: previousEmp?.version,
        baseSnapshot: previousEmp,
      });
      setOfflineQueue(StorageService.getOfflineQueue());
      const updated = mergeDirectEmployee(employees, normalizedEmp);
      await handleSaveEmployees(updated, { skipRemoteSync: true });
      handleLogAudit('COLLECTE_GPS_EMPLOYE', normalizedEmp.badge, 'Mise à jour mise en file hors ligne.');
      return { success: true };
    }

    const hasAuth = Boolean(getApiAuthToken());
    const res = hasAuth
      ? await updateEmployeeInSupabase(normalizedEmp)
      : await submitPublicCollectInSupabase(normalizedEmp, getEmployeeBirthYear(normalizedEmp));
    if (!res.success) {
      if (isNetworkOfflineError(res.error)) {
        StorageService.enqueueOfflineAction('collecte', normalizedEmp, {
          entityId: normalizedEmp.badge,
          entityLabel: `${normalizedEmp.nom} (${normalizedEmp.badge})`,
          baseUpdatedAt: previousEmp?.updatedAt,
          baseVersion: previousEmp?.version,
          baseSnapshot: previousEmp,
        });
        setOfflineQueue(StorageService.getOfflineQueue());
        const updated = mergeDirectEmployee(employees, normalizedEmp);
        await handleSaveEmployees(updated, { skipRemoteSync: true });
        return { success: true };
      }
      // Rollback: do not update state on Supabase error
      setSyncError(`Échec de mise à jour de ${normalizedEmp.badge} dans MySQL Plesk : ${res.error}`);
      return res;
    }

    const updated = mergeDirectEmployee(employees, normalizedEmp);
    await handleSaveEmployees(updated, { skipRemoteSync: true });
    setLastSyncedAt(new Date());
    setSyncError(null);
    handleLogAudit(
      'COLLECTE_GPS_EMPLOYE',
      normalizedEmp.badge,
      `Mise à jour directe du point de ramassage (Saisi Manuel sur APP. · Wilaya: ${normalizedEmp.wilaya || 'N/A'}, Commune: ${normalizedEmp.commune || 'N/A'}) synchronisée avec MySQL Plesk.`
    );
    return res;
  };

  // Save proposition from public page (EF-91 to EF-94)
  const handleSavePropositionFromPublic = (prop: PropositionPosition) => {
    const updated = [prop, ...propositions];
    setPropositions(updated);
    StorageService.savePropositions(updated);
    void savePropositionToSupabase(prop).then((res) => {
      if (!res.success) {
        setSyncError(`Échec d’enregistrement de la proposition ${prop.badge} dans MySQL Plesk : ${res.error || 'erreur inconnue'}`);
      }
    });
    handleLogAudit('PROPOSITION_NOUVELLE_POSITION', prop.badge, `Proposition enregistrée au statut à valider.`);
  };

  // Offline queue synchronization (EF-125)
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date>(new Date());
  const lastSeenBotRunRef = useRef<string | null>(null);

  const handleRefreshFromSupabase = useCallback(async () => {
    if (!getApiAuthToken()) {
      return;
    }
    try {
      const [
        sbEmps,
        sbPoints,
        sbUsers,
        sbScenariosRes,
        sbProjsRes,
        sbAbsencesRes,
        sbVehiculesRes,
        sbPropsRes,
        sbAuditRes,
      ] = await Promise.all([
        fetchEmployesFromSupabase(),
        fetchPointsRamassageFromSupabase(),
        fetchUtilisateursFromSupabase(),
        fetchScenariosFromSupabase(),
        fetchProjectionsFromSupabase(),
        fetchAbsencesFromSupabase(),
        fetchVehiculesFromSupabase(),
        fetchPropositionsFromSupabase(),
        fetchAuditLogsFromSupabase(),
      ]);

      let authoritativeEmpsForCount: Employee[] = sbEmps;
      clearGpsClassificationCache();
      setEmployees((prevLatest) => {
        const localByBadge = new Map(
          prevLatest.map((le) => [le.badge.trim().toUpperCase(), le])
        );
        const merged = sbEmps.map((sbE) => {
          const local = localByBadge.get(sbE.badge.trim().toUpperCase());
          if (!local) return sbE;
          return {
            ...sbE,
            anneeNaissance: sbE.anneeNaissance ?? local.anneeNaissance,
            dateNaissance: sbE.dateNaissance ?? local.dateNaissance,
            repereId: sbE.repereId ?? local.repereId,
            modeRamassage: sbE.modeRamassage ?? local.modeRamassage,
            busHabituel: sbE.busHabituel ?? local.busHabituel,
            dateDerniereValidation: sbE.dateDerniereValidation ?? local.dateDerniereValidation,
          };
        });
        authoritativeEmpsForCount = merged;
        StorageService.saveEmployees(merged);
        return merged;
      });

      setReperes((prevReps) => {
        const localRepById = new Map(prevReps.map((lr) => [lr.id, lr]));
        const authoritativePoints = sbPoints.map((sbR) => {
          const local = localRepById.get(sbR.id);
          return {
            ...sbR,
            estPermanent: sbR.estPermanent ?? local?.estPermanent ?? true,
          };
        });
        const syncedPoints = syncRepereCounts(authoritativeEmpsForCount, authoritativePoints);
        StorageService.saveReperes(syncedPoints);
        return syncedPoints;
      });

      if (sbUsers.length > 0) {
        const localHashes = StorageService.getLocalPasswordHashes();
        const mergedUsers = sbUsers.map((su) => ({
          ...su,
          passwordHash: su.passwordHash || localHashes[su.email.trim().toLowerCase()],
        }));
        setUsers(mergedUsers);
        StorageService.saveUsers(mergedUsers);
      }

      if (!sbScenariosRes.error) {
        setSavedScenarios(sbScenariosRes.data);
        StorageService.saveScenarios(sbScenariosRes.data);
        setCurrentScenario((prev) => {
          if (!prev) return sbScenariosRes.data[0] || null;
          return sbScenariosRes.data.find((s) => s.id === prev.id) || sbScenariosRes.data[0] || null;
        });
      }

      if (!sbProjsRes.error) {
        setSavedProjections(sbProjsRes.data);
        StorageService.saveProjections(sbProjsRes.data);
      }

      if (!sbAbsencesRes.error) {
        setAbsences(sbAbsencesRes.data);
        StorageService.saveAbsences(sbAbsencesRes.data);
      }

      if (!sbVehiculesRes.error && sbVehiculesRes.data.length > 0) {
        setVehicules(sbVehiculesRes.data);
        StorageService.saveVehicules(sbVehiculesRes.data);
      }

      if (!sbPropsRes.error && !sbPropsRes.tableMissing) {
        setPropositions(sbPropsRes.data);
        StorageService.savePropositions(sbPropsRes.data);
      }

      if (!sbAuditRes.error && sbAuditRes.data.length > 0) {
        setAuditLogs(sbAuditRes.data);
      }

      setIsSupabaseLive(true);
      setLastRefreshedAt(new Date());
      setLastSyncedAt(new Date());
      setSyncError(null);
    } catch (err: any) {
      console.warn('Actualisation MySQL Plesk impossible:', err);
      setIsSupabaseLive(false);
    }
  }, []);

  // Vérification légère de l'état du Bot Autonome 48h : si un nouveau cycle est terminé, recharge l'UI depuis Supabase
  useEffect(() => {
    if (!authSession) return;
    let active = true;

    const checkAutonomousBot = async () => {
      try {
        const res = await fetch(buildApiUrl('/sync-bot/status'), { cache: 'no-store' });
        if (!res.ok || !active) return;
        const data = await res.json();
        const botLastRunAt: string | null = data?.status?.lastRunAt ?? null;
        if (!botLastRunAt) return;

        if (lastSeenBotRunRef.current === null) {
          lastSeenBotRunRef.current = botLastRunAt;
          return;
        }

        if (botLastRunAt !== lastSeenBotRunRef.current) {
          lastSeenBotRunRef.current = botLastRunAt;
          await handleRefreshFromSupabase();
        }
      } catch {
        // Ignorer si l'API bot n'est pas joignable
      }
    };

    void checkAutonomousBot();
    const interval = window.setInterval(() => {
      void checkAutonomousBot();
    }, 5 * 60 * 1000);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [authSession, handleRefreshFromSupabase]);

  const handleRefreshDashboardData = () => {
    setLastRefreshedAt(new Date());
    void handleRefreshFromSupabase();
  };

  const [globalToast, setGlobalToast] = useState<string | null>(null);

  const handleForceSync = useCallback(async () => {
    const currentQueue = StorageService.getOfflineQueue();
    if (currentQueue.length === 0) {
      await handleRefreshFromSupabase();
      return;
    }

    setIsReplayingQueue(true);
    setSyncError(null);
    try {
      const actor = authSession?.email || authSession?.nom || 'system';
      const summary = await replayOfflineQueue(actor);
      setOfflineQueue(summary.remainingQueue);

      if (summary.conflictCount > 0) {
        setIsConflictModalOpen(true);
        setSyncError(
          `${summary.conflictCount} conflit(s) détecté(s) avec le serveur. Veuillez arbitrer avant de poursuivre.`
        );
      } else if (summary.errorCount > 0) {
        const firstErr = summary.remainingQueue.find((a) => a.statut === 'erreur')?.errorMessage || summary.lastError;
        setSyncError(
          `Synchronisation partielle (${summary.syncedCount} réussie(s), ${summary.errorCount} erreur(s)) : ${firstErr || 'Vérifiez la connexion.'}`
        );
      } else if (summary.offlineStopped) {
        setSyncError('Connexion réseau indisponible : les opérations restent en attente dans la file.');
      } else {
        setLastSyncedAt(new Date());
        setSyncError(null);
        handleLogAudit(
          'SYNCHRONISATION_DIFFÉRÉE',
          'File hors ligne',
          `${summary.syncedCount} opération(s) rejouée(s) dans l'ordre (${summary.skippedDuplicateCount} doublon(s) ignoré(s)).`
        );
        setGlobalToast(
          tr(
            `Synchronisation terminée : ${summary.syncedCount} opération(s) appliquée(s) sur MySQL Plesk sans doublon.`,
            `Sync completed: ${summary.syncedCount} operation(s) applied to Plesk MySQL without duplicates.`
          )
        );
        setTimeout(() => setGlobalToast(null), 4000);
      }

      if (summary.syncedCount > 0) {
        await handleRefreshFromSupabase();
      }
    } catch (err: any) {
      setSyncError(`Erreur lors du rejeu de la file hors ligne : ${err?.message || 'Erreur inconnue'}`);
    } finally {
      setIsReplayingQueue(false);
    }
  }, [authSession, handleRefreshFromSupabase, tr]);

  const handleResolveConflict = async (actionId: string, choice: 'keep_local' | 'keep_server') => {
    setIsResolvingConflict(true);
    try {
      const actor = authSession?.email || authSession?.nom || 'system';
      const res = await resolveOfflineConflictAction(actionId, choice, actor);
      const nextQueue = StorageService.getOfflineQueue();
      setOfflineQueue(nextQueue);

      if (!res.success) {
        setSyncError(`Échec de résolution du conflit : ${res.error || 'Erreur API'}`);
        return;
      }

      handleLogAudit(
        'RESOLUTION_CONFLIT_HORS_LIGNE',
        actionId,
        choice === 'keep_local'
          ? 'Conflit résolu en conservant la version locale (écrasement serveur confirmé).'
          : 'Conflit résolu en conservant la version serveur (modification locale annulée).'
      );

      await handleRefreshFromSupabase();

      const remainingConflicts = nextQueue.filter((item) => item.statut === 'conflit');
      if (remainingConflicts.length === 0) {
        setIsConflictModalOpen(false);
        setSyncError(null);
        if (nextQueue.some((item) => item.statut === 'en_attente')) {
          await handleForceSync();
        } else {
          setGlobalToast(
            tr(
              'Conflit résolu et données synchronisées avec MySQL Plesk.',
              'Conflict resolved and data synchronized with Plesk MySQL.'
            )
          );
          setTimeout(() => setGlobalToast(null), 4000);
        }
      }
    } finally {
      setIsResolvingConflict(false);
    }
  };

  // Automatically replay offline queue in order when network reconnects
  useEffect(() => {
    const onOnline = () => {
      const pending = StorageService.getOfflineQueue();
      if (pending.length > 0) {
        void handleForceSync();
      } else {
        void handleRefreshFromSupabase();
      }
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [handleForceSync, handleRefreshFromSupabase]);

  const handleClearOfflineQueue = () => {
    StorageService.clearOfflineQueue();
    setOfflineQueue([]);
    setSyncError(null);
  };

  const handleEnqueueOffline = (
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
  ) => {
    StorageService.enqueueOfflineAction(type, payload, meta);
    setOfflineQueue(StorageService.getOfflineQueue());
  };

  // Explicit admin-only seed: strictly forbidden unless role === 'admin' AND tables are empty
  const handleAdminExplicitSeed = async (): Promise<{ success: boolean; message: string }> => {
    if (role !== 'admin') {
      return { success: false, message: 'Action réservée strictement à un Administrateur.' };
    }
    try {
      const [sbEmps, sbPoints] = await Promise.all([
        fetchEmployesFromSupabase(),
        fetchPointsRamassageFromSupabase(),
      ]);
      if (sbEmps.length > 0 || sbPoints.length > 0) {
        return {
          success: false,
          message: `Initialisation refusée : MySQL Plesk contient déjà ${sbEmps.length} employé(s) et ${sbPoints.length} repère(s). Les données existantes ne peuvent jamais être écrasées.`,
        };
      }

      const seed = StorageService.generateExplicitAdminSeed();
      const [empRes, repRes] = await Promise.all([
        batchUpsertEmployeesInSupabase(seed.employees),
        batchUpsertReperesInSupabase(seed.reperes),
      ]);
      if (!empRes.success || !repRes.success) {
        return {
          success: false,
          message: `Échec lors de l'insertion MySQL Plesk : ${empRes.error || repRes.error}`,
        };
      }

      setVehicules(seed.vehicules);
      StorageService.saveVehicules(seed.vehicules);
      syncVehiculesToSupabase(seed.vehicules).catch(() => {});
      await handleRefreshFromSupabase();
      handleLogAudit(
        'SEED_ADMIN_EXPLICITE',
        'MySQL Plesk',
        `Initialisation explicite par Administrateur sur tables vides (${seed.employees.length} employés, ${seed.reperes.length} repères).`
      );
      return {
        success: true,
        message: `Jeu de démonstration inséré dans MySQL Plesk (${seed.employees.length} employés, ${seed.reperes.length} repères).`,
      };
    } catch (err: any) {
      return { success: false, message: `Erreur réseau/MySQL Plesk : ${err?.message || 'inconnue'}` };
    }
  };

  // Enforce role restriction on currentTab if role changed
  useEffect(() => {
    if (authSession && !isTabAllowedForRole(currentTab, authSession.role)) {
      setCurrentTab('dashboard');
    }
  }, [authSession, currentTab]);

  // Synchronize auth state immediately when API returns 401 (expired/invalid Bearer token)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleAuthExpired = () => {
      StorageService.saveAuthSession(null);
      setAuthSession((prev) => {
        if (prev) {
          setPublicViewActive(false);
          setGlobalToast(
            tr(
              'Session expirée — Veuillez vous reconnecter.',
              'Session expired — Please sign in again.'
            )
          );
          setTimeout(() => setGlobalToast(null), 5000);
        }
        return null;
      });
    };
    window.addEventListener('transportoptim:auth-expired', handleAuthExpired);
    return () => {
      window.removeEventListener('transportoptim:auth-expired', handleAuthExpired);
    };
  }, [tr]);

  // PARTIE 1 (NON AUTHENTIFIÉ) : Portail Public Employés ou Portail d'Accès / Connexion Gestion
  if (!authSession) {
    if (publicViewActive) {
      return (
        <div className="min-h-screen bg-slate-100 flex flex-col font-sans">
          <Navbar
            currentTab="collecte_publique"
            onTabChange={() => {}}
            role="lecteur"
            authSession={null}
            onLogout={handleLogout}
            onOpenManagementLogin={() => setPublicViewActive(false)}
          />
          <main className="flex-1 pb-12">
            <PublicCollectPage
              employees={employees}
              reperes={reperes}
              onUpdateEmployeeDirect={handleUpdateEmployeeDirect}
              onSaveProposition={handleSavePropositionFromPublic}
              onConfirmExisting={handleConfirmExistingPosition}
              onEnqueueOffline={handleEnqueueOffline}
            />
          </main>
          <footer className="bg-slate-900 border-t border-slate-800 text-slate-400 py-5 px-4 text-xs text-center no-print">
            <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
              <span>
                {tr3(
                  'TransportOptim · Portail Public Collecte GPS · Tosyali Algérie (Bethioua)',
                  'TransportOptim · Public GPS Collection Portal · Tosyali Algeria (Bethioua)',
                  'TransportOptim · البوابة العامة لجمع الموقع الجغرافي · توسيالي الجزائر (بطيوة)'
                )}
              </span>
              <span className="text-[11px] text-slate-500">
                {tr3(
                  'Conforme Loi algérienne n° 18-07',
                  'Compliant with Algerian Law No. 18-07',
                  'مطابق للقانون الجزائري رقم 18-07'
                )}
              </span>
            </div>
          </footer>
        </div>
      );
    }

    return (
      <LoginGatePage
        users={users}
        isLoadingUsers={isLoadingUsers}
        onLoginSuccess={handleLoginSuccess}
        onOpenPublicPortal={() => setPublicViewActive(true)}
      />
    );
  }

  // PARTIE 2 (AUTHENTIFIÉ) : Espace Gestion avec barre de navigation latérale + barre supérieure contextuelle
  return (
    <div className="min-h-screen bg-slate-100 flex font-sans">
      <Sidebar
        currentTab={currentTab}
        onTabChange={(tab) => handleNavigateTab(tab)}
        role={role}
        authSession={authSession}
        onLogout={handleLogout}
        onOpenChangePassword={handleOpenChangePasswordModal}
        collapsed={sidebarCollapsed}
        onToggleCollapse={handleToggleSidebarCollapse}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        <WorkspaceTopBar
          currentTab={currentTab}
          onTabChange={(tab) => handleNavigateTab(tab)}
          role={role}
          pendingSyncCount={offlineQueue.length}
          conflictCount={conflictActions.length}
          syncStatus={syncStatus}
          syncErrorMessage={syncError}
          activeImportSync={activeImportSync}
          onForceSync={() => void handleForceSync()}
          onOpenConflicts={() => setIsConflictModalOpen(true)}
          onOpenMobile={() => setMobileSidebarOpen(true)}
          onOpenPublicQr={() => setIsPublicQrOpen(true)}
        />

        {syncError && (
          <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 pt-4" role="alert">
            <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-2.5 rounded-lg text-xs font-semibold flex items-center justify-between gap-3 shadow-sm">
              <span>{syncError}</span>
              <div className="flex items-center gap-2 shrink-0">
                {conflictActions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setIsConflictModalOpen(true)}
                    className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded text-[11px] font-bold cursor-pointer"
                  >
                    Résoudre ({conflictActions.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSyncError(null)}
                  className="text-rose-700 hover:text-rose-900 font-bold cursor-pointer"
                  aria-label="Fermer l'alerte"
                >
                  ×
                </button>
              </div>
            </div>
          </div>
        )}

        {globalToast && (
          <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 pt-4">
            <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-2.5 rounded-lg text-xs font-semibold flex items-center justify-between shadow-sm">
              <span>{globalToast}</span>
              <button
                type="button"
                onClick={() => setGlobalToast(null)}
                className="text-emerald-700 hover:text-emerald-900 font-bold ml-4 cursor-pointer"
              >
                ×
              </button>
            </div>
          </div>
        )}

        {/* Main Content Area */}
        <main className="flex-1 min-w-0 pb-12">
        {currentTab === 'dashboard' && (
          <DashboardPage
            employees={employees}
            reperes={reperes}
            vehicules={vehicules}
            propositions={propositions}
            latestScenario={currentScenario}
            role={role}
            onNavigateTab={handleNavigateTab}
            handleNavigateTab={handleNavigateTab}
            onRefreshData={handleRefreshDashboardData}
            onSaveEmployees={handleSaveEmployees}
            onLogAudit={handleLogAudit}
            lastRefreshedAt={lastRefreshedAt}
          />
        )}

        {currentTab === 'optimisation' && (
          <OptimizationPage
            employees={employees}
            reperes={reperes}
            vehicules={vehicules}
            absences={absences}
            savedScenarios={savedScenarios}
            currentScenario={currentScenario}
            onSaveScenario={handleSaveScenario}
            onScenarioConfirmed={handleScenarioConfirmedFromPage}
            onScenariosLoaded={handleScenariosLoadedFromPage}
            onEnqueueOffline={handleEnqueueOffline}
            actorName={authSession?.email || authSession?.nom || 'Planificateur Transport'}
            onLoadScenario={handleLoadScenario}
            onDeleteScenario={handleDeleteScenario}
            onRefreshScenarios={handleRefreshScenarios}
            role={role}
            onLogAudit={handleLogAudit}
            onSaveVehicules={handleSaveVehicules}
            onOpenRealPlanningAnalysis={(importId) => {
              setSelectedPlanningImportId(importId);
              handleNavigateTab('analyse_planning_reel');
            }}
          />
        )}

        {currentTab === 'planning' && (
          <PlanningPage
            employees={employees}
            absences={absences}
            role={role}
            onLogAudit={handleLogAudit}
            onSaveAbsence={handleSaveAbsence}
            onDeleteAbsence={handleDeleteAbsence}
          />
        )}

        {currentTab === 'analyse_planning_reel' && (
          <RealPlanningAnalysisPage
            employees={employees}
            reperes={reperes}
            vehicules={vehicules}
            role={role}
            actorName={authSession?.email || authSession?.nom || 'Planificateur Transport'}
            imports={planningReelImports}
            initialSelectedImportId={selectedPlanningImportId}
            onImportsChange={setPlanningReelImports}
            onSaveEmployees={handleSaveEmployees}
            onSaveScenario={handleSaveScenario}
            onOpenScenarioInOptimization={(scenario) => {
              setCurrentScenario(scenario);
              setSavedScenarios((prev) => [
                scenario,
                ...prev.filter((s) => s.id !== scenario.id),
              ]);
              handleNavigateTab('optimisation');
            }}
            onLogAudit={handleLogAudit}
            onSyncIndicatorChange={setActiveImportSync}
          />
        )}

        {currentTab === 'projection' && (
          <ProjectionPage
            employees={employees}
            reperes={reperes}
            vehicules={vehicules}
            absences={absences}
            savedProjections={savedProjections}
            onSaveProjection={handleSaveProjection}
            onProjectionsLoaded={handleProjectionsLoaded}
            onProjectionSaved={handleProjectionConfirmed}
            onEnqueueOffline={handleEnqueueOffline}
            actorName={authSession?.email || authSession?.nom || 'Planificateur Transport'}
            role={role}
            onLogAudit={handleLogAudit}
          />
        )}

        {currentTab === 'reperes' && (
          <ReperesPage
            reperes={reperes}
            employees={employees}
            onSaveReperes={handleSaveReperes}
            onSaveEmployees={handleSaveEmployees}
            onEnqueueOffline={handleEnqueueOffline}
            role={role}
            onLogAudit={handleLogAudit}
          />
        )}

        {currentTab === 'employes' && (
          <EmployeesPage
            employees={employees}
            reperes={reperes}
            propositions={propositions}
            onSaveEmployees={handleSaveEmployees}
            onReviewProposition={handleReviewProposition}
            onEnqueueOffline={handleEnqueueOffline}
            role={role}
            onLogAudit={handleLogAudit}
            initialFilterIntent={employeesFilterIntent}
            onConsumeFilterIntent={() => setEmployeesFilterIntent(null)}
          />
        )}

        {currentTab === 'analyse_gps' && (
          <GpsQualityAnalysisPage
            employees={employees}
            role={role}
            onNavigateTab={handleNavigateTab}
          />
        )}

        {currentTab === 'vehicules' && (
          <VehiclesPage
            vehicules={vehicules}
            onSaveVehicules={handleSaveVehicules}
            role={role}
            onLogAudit={handleLogAudit}
          />
        )}

        {currentTab === 'statistiques' && (
          <StatisticsPage
            employees={employees}
            reperes={reperes}
            vehicules={vehicules}
            scenario={currentScenario}
          />
        )}

        {currentTab === 'parametres' && role === 'admin' && (
          <SettingsAndAuditPage
            auditLogs={auditLogs}
            offlineQueue={offlineQueue}
            syncStatus={syncStatus}
            syncError={syncError}
            lastSyncedAt={lastSyncedAt}
            onForceSync={() => void handleForceSync()}
            onResolveConflict={handleResolveConflict}
            onOpenConflictModal={() => setIsConflictModalOpen(true)}
            onAdminExplicitSeed={handleAdminExplicitSeed}
            role={role}
            onClearQueue={handleClearOfflineQueue}
            onLogAudit={handleLogAudit}
            employees={employees}
            reperes={reperes}
            currentScenario={currentScenario}
            onSaveEmployees={handleSaveEmployees}
            users={users}
            onSaveUsers={handleSaveUsers}
            currentUserEmail={authSession.email}
            onBotSyncCompleted={handleRefreshFromSupabase}
          />
        )}

        {currentTab === 'collecte_publique' && (
          <div className="space-y-3">
            <div className="bg-slate-900 text-white px-4 py-2.5 rounded-xl shadow-xs flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                <span className="text-xs font-semibold">
                  {tr(
                    'Mode Test / Aperçu Portail Public Employés (Connecté)',
                    'Employee Public Portal Test / Preview Mode (Logged in)'
                  )}
                </span>
                <span className="text-[11px] text-slate-400 hidden sm:inline">
                  — {tr('Vérifiez l’expérience telle que vue par un employé sur mobile', 'Check the experience as seen by an employee on mobile')}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsPublicQrOpen(true)}
                  className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-rose-600 hover:bg-rose-700 text-white transition-colors cursor-pointer"
                >
                  {tr('Code QR & Guide', 'QR Code & Guide')}
                </button>
                <button
                  type="button"
                  onClick={() => setCurrentTab('dashboard')}
                  className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors cursor-pointer"
                >
                  {tr('← Retour Gestion', '← Back to Management')}
                </button>
              </div>
            </div>
            <PublicCollectPage
              employees={employees}
              reperes={reperes}
              onUpdateEmployeeDirect={handleUpdateEmployeeDirect}
              onSaveProposition={handleSavePropositionFromPublic}
              onConfirmExisting={handleConfirmExistingPosition}
              onEnqueueOffline={handleEnqueueOffline}
            />
          </div>
        )}
      </main>

      {/* Offline Conflict Resolution Modal (Iframe-safe, no silent overwrite) */}
      {isConflictModalOpen && (
        <OfflineConflictModal
          conflicts={conflictActions}
          isResolving={isResolvingConflict}
          error={syncError}
          onResolve={handleResolveConflict}
          onClose={() => setIsConflictModalOpen(false)}
        />
      )}

      {/* Public Portal QR Code Share Modal */}
      <PublicQrModal
        isOpen={isPublicQrOpen}
        onClose={() => setIsPublicQrOpen(false)}
      />

      {/* Change Own Password Modal (Iframe-safe) */}
      {isChangePasswordOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 space-y-4 border border-slate-200 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {tr('Modifier mon mot de passe', 'Change My Password')}
                </h3>
                <p className="text-xs text-slate-500">
                  {authSession.nom} · {getLocalizedRoleLabel(authSession.role, appLang)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsChangePasswordOpen(false)}
                className="text-slate-400 hover:text-slate-700 text-lg leading-none cursor-pointer"
              >
                ×
              </button>
            </div>

            {pwdChangeError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 font-medium">
                {pwdChangeError}
              </div>
            )}

            <form onSubmit={handleSubmitOwnPasswordChange} className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  {tr('Mot de passe actuel *', 'Current Password *')}
                </label>
                <input
                  type="password"
                  required
                  value={currentPwdInput}
                  onChange={(e) => setCurrentPwdInput(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  {tr(
                    'Nouveau mot de passe * (min. 6 caractères)',
                    'New Password * (min. 6 characters)'
                  )}
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPwdInput}
                  onChange={(e) => setNewPwdInput(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  {tr('Confirmer le nouveau mot de passe *', 'Confirm New Password *')}
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmPwdInput}
                  onChange={(e) => setConfirmPwdInput(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none"
                />
              </div>
              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsChangePasswordOpen(false)}
                  className="px-3.5 py-1.5 border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  {tr('Annuler', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={isSavingPwd}
                  className="px-4 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {isSavingPwd
                    ? tr('Enregistrement...', 'Saving...')
                    : tr('Enregistrer', 'Save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Footer */}
      <footer className="bg-slate-900 border-t border-slate-800 text-slate-400 py-5 px-4 sm:px-6 text-xs text-center no-print">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="font-bold text-white tracking-tight">TransportOptim v3.8-stable</span>
            <span>·</span>
            <span>
              {tr(
                'Site Sidérurgique Tosyali Algérie (Bethioua)',
                'Tosyali Algeria Steel Complex (Bethioua)'
              )}
            </span>
          </div>
          <div className="text-[11px] text-slate-500">
            {tr(
              'Conforme Loi algérienne n° 18-07 relative à la protection des données à caractère personnel',
              'Compliant with Algerian Law No. 18-07 on Personal Data Protection'
            )}
          </div>
        </div>
      </footer>
      </div>
    </div>
  );
}
