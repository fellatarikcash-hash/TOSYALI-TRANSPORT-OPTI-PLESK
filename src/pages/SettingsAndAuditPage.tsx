import React, { useState, useEffect } from 'react';
import {
  AuditLogEntry,
  OfflineAction,
  GlobalSyncStatus,
  UserRole,
  Employee,
  Repere,
  ScenarioOptimisation,
  AppUser,
} from '../types';
import { StorageService } from '../lib/storage';
import { SITE_TOSYALI } from '../config/site';
import {
  Settings,
  Shield,
  FileText,
  RotateCw,
  Lock,
  Database,
  Download,
  AlertTriangle,
  CheckCircle,
  Wifi,
  Copy,
  Check,
  Server,
  ArrowDownToLine,
  ArrowUpToLine,
  RefreshCw,
  ExternalLink,
  Users,
  UserPlus,
  UserCheck,
  Trash2,
  Edit2,
  Key,
  ShieldCheck,
  Search,
  X,
  AlertCircle,
  Upload,
  Compass,
  MapPin,
  Bot,
  Activity,
} from 'lucide-react';
import {
  DEFAULT_GPS_CONFIG,
  GpsClassificationConfig,
  clearGpsClassificationCache,
  parseCentresAdministratifsCsv,
  setCustomAdministrativeCenters,
  getCustomAdministrativeCenters,
} from '../lib/gpsPrecision';
import { downloadFile, sanitizeCsvCell } from '../lib/export';
import { CAHIER_DES_CHARGES_DATA } from '../lib/cahierDesCharges';
import {
  API_ENDPOINT_LABEL,
  testSupabaseConnection,
  auditSupabaseSchema,
  fetchEmployesFromSupabase,
  fetchUtilisateursFromSupabase,
  syncEmployesToSupabase,
  syncPointsRamassageToSupabase,
  syncLignesToSupabase,
  syncVehiculesToSupabase,
  saveAppSettingToSupabase,
  createUserInSupabase,
  updateUserInSupabase,
  deleteUserInSupabase,
  hasSupabaseUserPasswordColumn,
  RESULTATS_MIGRATION_SQL,
  SCHEMA_COMPLET_MIGRATION_SQL,
  SupabaseConnectionStatus,
  SupabaseSchemaAuditReport,
  runSystemCrudDiagnostic,
  SystemCrudDiagnosticResult,
} from '../lib/supabase';
import { hashPassword, getDefaultInitialPasswordForRole } from '../lib/auth';
import { processLoi1807Retention, DataRetentionAudit } from '../lib/dataLifecycle';
import { useI18n, getLocalizedRoleLabel } from '../lib/i18n';
import { AutonomousSyncBotPanel } from '../components/AutonomousSyncBotPanel';

interface SettingsAndAuditPageProps {
  auditLogs: AuditLogEntry[];
  offlineQueue: OfflineAction[];
  syncStatus?: GlobalSyncStatus;
  syncError?: string | null;
  lastSyncedAt?: Date | null;
  onForceSync: () => void;
  onResolveConflict?: (actionId: string, choice: 'keep_local' | 'keep_server') => Promise<void> | void;
  onOpenConflictModal?: () => void;
  onAdminExplicitSeed?: () => Promise<{ success: boolean; message: string }>;
  role: UserRole;
  onClearQueue: () => void;
  onLogAudit: (action: string, objet: string, details: string) => void;
  employees?: Employee[];
  reperes?: Repere[];
  currentScenario?: ScenarioOptimisation | null;
  onSaveEmployees?: (employees: Employee[], options?: { skipRemoteSync?: boolean }) => void;
  users?: AppUser[];
  onSaveUsers?: (users: AppUser[]) => void;
  onRoleChange?: (role: UserRole) => void;
  currentUserEmail?: string;
  onBotSyncCompleted?: () => Promise<void> | void;
}

export const SettingsAndAuditPage: React.FC<SettingsAndAuditPageProps> = ({
  auditLogs,
  offlineQueue,
  syncStatus = 'synchronise',
  syncError = null,
  lastSyncedAt = null,
  onForceSync,
  onResolveConflict,
  onOpenConflictModal,
  onAdminExplicitSeed,
  role,
  onClearQueue,
  onLogAudit,
  employees = [],
  reperes = [],
  currentScenario = null,
  onSaveEmployees,
  users: initialUsers,
  onSaveUsers,
  onRoleChange,
  currentUserEmail,
  onBotSyncCompleted,
}) => {
  const { tr, appLang } = useI18n();
  const [activeTab, setActiveTab] = useState<'utilisateurs' | 'supabase' | 'bot_synchro' | 'parametres' | 'audit' | 'conformite_1807' | 'synchro_hors_ligne'>('utilisateurs');

  const [retentionAuditResult, setRetentionAuditResult] = useState<{ audit: DataRetentionAudit } | null>(null);
  const [realPlanningRetentionMonths, setRealPlanningRetentionMonths] = useState<number | null>(() =>
    StorageService.getRealPlanningRetentionMonths()
  );
  const [retentionInput, setRetentionInput] = useState<string>(() => {
    const val = StorageService.getRealPlanningRetentionMonths();
    return val !== null ? String(val) : '';
  });
  const [isSavingRetention, setIsSavingRetention] = useState(false);
  const [retentionSaveFeedback, setRetentionSaveFeedback] = useState<string | null>(null);

  const handleSaveRealPlanningRetention = async (clearToUndefined = false) => {
    setIsSavingRetention(true);
    setRetentionSaveFeedback(null);
    let nextMonths: number | null = null;
    if (!clearToUndefined) {
      const parsed = parseInt(retentionInput.trim(), 10);
      if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 120) {
        setRetentionSaveFeedback(
          tr(
            'Veuillez saisir une durée entière comprise entre 1 et 120 mois.',
            'Please enter an integer duration between 1 and 120 months.'
          )
        );
        setIsSavingRetention(false);
        return;
      }
      nextMonths = parsed;
    }

    const res = await saveAppSettingToSupabase('real_planning_retention', {
      retentionMonths: nextMonths,
      updatedBy: currentUserEmail || 'admin',
      updatedAt: new Date().toISOString(),
    });

    if (!res.success && !res.tableMissing) {
      setRetentionSaveFeedback(
        res.error || tr('Erreur lors de l’enregistrement Supabase.', 'Supabase save error.')
      );
      setIsSavingRetention(false);
      return;
    }

    StorageService.saveRealPlanningRetentionMonths(nextMonths);
    setRealPlanningRetentionMonths(nextMonths);
    if (clearToUndefined) setRetentionInput('');
    onLogAudit(
      'MAJ_CONSERVATION_PLANNING_REEL',
      'Paramètres Loi 18-07',
      nextMonths !== null
        ? `Durée de conservation des plannings réels définie à ${nextMonths} mois.`
        : 'Durée de conservation des plannings réels réinitialisée à « à définir ».'
    );
    setRetentionSaveFeedback(
      nextMonths !== null
        ? tr(`Durée enregistrée : ${nextMonths} mois.`, `Retention saved: ${nextMonths} months.`)
        : tr('Paramètre réinitialisé à « à définir ».', 'Parameter reset to "to be defined".')
    );
    setIsSavingRetention(false);
  };

  const handleRunRetentionAudit = () => {
    if (!employees || !onSaveEmployees) return;
    const { updatedEmployees, audit } = processLoi1807Retention(employees);
    if (audit.anonymizedCount > 0) {
      onSaveEmployees(updatedEmployees);
      onLogAudit(
        'PURGE_ANONYMISATION_LOI_1807',
        'Employés',
        `Anonymisation automatique de ${audit.anonymizedCount} dossier(s) sortant(s) (>30 jours) - Loi 18-07.`
      );
    }
    setRetentionAuditResult({ audit });
  };

  // Users management states
  const [usersList, setUsersList] = useState<AppUser[]>(() => {
    return initialUsers && initialUsers.length > 0 ? initialUsers : StorageService.getUsers();
  });
  const [isRefreshingUsers, setIsRefreshingUsers] = useState(false);

  const handleRefreshUsers = async () => {
    setIsRefreshingUsers(true);
    try {
      const remoteUsers = await fetchUtilisateursFromSupabase();
      if (remoteUsers && remoteUsers.length > 0) {
        setUsersList(remoteUsers);
        StorageService.saveUsers(remoteUsers);
        if (onSaveUsers) {
          onSaveUsers(remoteUsers);
        }
      }
    } catch (e: any) {
      console.warn('Erreur chargement utilisateurs depuis MySQL Plesk:', e);
    } finally {
      setIsRefreshingUsers(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'utilisateurs') {
      void handleRefreshUsers();
    }
  }, [activeTab]);

  useEffect(() => {
    if (initialUsers && initialUsers.length > 0) {
      setUsersList(initialUsers);
    }
  }, [initialUsers]);
  const [isUserModalOpen, setIsUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AppUser | null>(null);
  const [isCreatingNewUser, setIsCreatingNewUser] = useState(false);
  const [userPasswordInput, setUserPasswordInput] = useState('');
  const [userPasswordConfirm, setUserPasswordConfirm] = useState('');
  const [copiedAuthSql, setCopiedAuthSql] = useState(false);
  const [searchUser, setSearchUser] = useState('');
  const [filterUserRole, setFilterUserRole] = useState<string>('all');

  // Supabase connection and synchronization states
  const [supabaseStatus, setSupabaseStatus] = useState<SupabaseConnectionStatus | null>(null);
  const [schemaAudit, setSchemaAudit] = useState<SupabaseSchemaAuditReport | null>(null);
  const [isAuditingSchema, setIsAuditingSchema] = useState(false);
  const [isTestingSupabase, setIsTestingSupabase] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [userModalError, setUserModalError] = useState<string | null>(null);
  const [copiedSql, setCopiedSql] = useState(false);
  const [copiedResultatsSql, setCopiedResultatsSql] = useState(false);
  const [confirmAdminSeed, setConfirmAdminSeed] = useState(false);
  const [isSeedingDemo, setIsSeedingDemo] = useState(false);
  const [showCahierPreview, setShowCahierPreview] = useState(false);
  const [cahierSyncFeedback, setCahierSyncFeedback] = useState<string | null>(null);

  // GPS precision thresholds & administrative centers CSV import state
  const [gpsConfig, setGpsConfig] = useState<GpsClassificationConfig>(() => StorageService.getGpsConfig());
  const [gpsConfigFeedback, setGpsConfigFeedback] = useState<string | null>(null);
  const [adminCentersCount, setAdminCentersCount] = useState<number>(() => getCustomAdministrativeCenters().length);
  const [adminCsvFeedback, setAdminCsvFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const handleSaveGpsThresholds = (e: React.FormEvent) => {
    e.preventDefault();
    const saved = StorageService.saveGpsConfig(gpsConfig);
    setGpsConfig(saved);
    clearGpsClassificationCache();
    saveAppSettingToSupabase('gps_config', saved, currentUserEmail || role).catch(() => {});
    onLogAudit(
      'MODIFICATION_SEUILS_GPS',
      'Paramètres GPS',
      `Tolérance centre admin: ${saved.toleranceCentreAdminM}m, Doublons suspects: ${saved.seuilDoublonsGps}, Précision moyenne: ${saved.seuilPrecisionMoyenneM}m, Bonne précision: ${saved.seuilPrecisionBonneM}m.`
    );
    setGpsConfigFeedback('Seuils de précision GPS enregistrés et recalculés immédiatement.');
    setTimeout(() => setGpsConfigFeedback(null), 4000);
  };

  const handleResetGpsThresholds = () => {
    const saved = StorageService.saveGpsConfig(DEFAULT_GPS_CONFIG);
    setGpsConfig(saved);
    clearGpsClassificationCache();
    saveAppSettingToSupabase('gps_config', saved, currentUserEmail || role).catch(() => {});
    onLogAudit('REINITIALISATION_SEUILS_GPS', 'Paramètres GPS', 'Rétablissement des seuils GPS par défaut.');
    setGpsConfigFeedback('Seuils GPS réinitialisés aux valeurs par défaut.');
    setTimeout(() => setGpsConfigFeedback(null), 4000);
  };

  const handleImportAdminCentersCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseCentresAdministratifsCsv(text);
      if (parsed.length === 0) {
        setAdminCsvFeedback({
          type: 'error',
          message: 'Aucun centre administratif valide trouvé. Vérifiez les colonnes : type,nom,wilaya,latitude,longitude.',
        });
        return;
      }
      setCustomAdministrativeCenters(parsed);
      setAdminCentersCount(parsed.length);
      onLogAudit(
        'IMPORT_CENTRES_ADMIN_CSV',
        'centres_administratifs',
        `${parsed.length} centres administratifs importés depuis ${file.name}.`
      );
      setAdminCsvFeedback({
        type: 'success',
        message: `${parsed.length} centre(s) administratif(s) chargé(s) en référence pour la détection des positions par défaut.`,
      });
    } catch (err: any) {
      setAdminCsvFeedback({ type: 'error', message: `Erreur de lecture CSV : ${err?.message || 'inconnue'}` });
    } finally {
      e.target.value = '';
    }
  };

  const handleRunSchemaAudit = async () => {
    setIsAuditingSchema(true);
    try {
      const report = await auditSupabaseSchema();
      setSchemaAudit(report);
      onLogAudit(
        'AUDIT_SCHEMA_SQL',
        'Supabase',
        `Audit SQL : ${report.existingTables}/${report.totalExpectedTables} tables créées, ${report.fullyAlignedTables}/${report.totalExpectedTables} 100 % conformes (${report.latencyMs}ms).`
      );
    } finally {
      setIsAuditingSchema(false);
    }
  };

  // Auto test connection & schema audit on mount (only run full schema audit when connected)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const connected = await handleRunSupabaseTest();
      if (!cancelled && connected) {
        await handleRunSchemaAudit();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const [diagnosticResult, setDiagnosticResult] = useState<SystemCrudDiagnosticResult | null>(null);
  const [isRunningDiagnostic, setIsRunningDiagnostic] = useState(false);

  const handleRunSystemDiagnostic = async () => {
    setIsRunningDiagnostic(true);
    setDiagnosticResult(null);
    try {
      const res = await runSystemCrudDiagnostic();
      setDiagnosticResult(res);
      onLogAudit(
        'DIAGNOSTIC_SYSTEME_CRUD',
        'Supabase',
        res.success
          ? `Diagnostic CRUD réussi en ${res.latencyMs}ms (Connexion, INSERT, SELECT, DELETE OK).`
          : `Diagnostic CRUD échoué à l'étape [${res.step}]: ${res.errorMessage}`
      );
    } catch (err: any) {
      setDiagnosticResult({
        success: false,
        step: 'connection',
        latencyMs: 0,
        details: { connectionOk: false, connectionLatencyMs: 0, insertOk: false, insertLatencyMs: 0, selectOk: false, selectLatencyMs: 0, deleteOk: false, deleteLatencyMs: 0 },
        errorMessage: err?.message || 'Erreur critique diagnostic',
      });
    } finally {
      setIsRunningDiagnostic(false);
    }
  };

  const handleRunSupabaseTest = async (): Promise<boolean> => {
    setIsTestingSupabase(true);
    setSyncFeedback(null);
    try {
      const res = await testSupabaseConnection();
      setSupabaseStatus(res);
      if (res.connected) {
        onLogAudit('TEST_SUPABASE', 'Supabase', `Connexion établie (${res.latencyMs}ms, ${res.employesCount} employés en base)`);
      } else {
        onLogAudit('TEST_SUPABASE_ECHEC', 'Supabase', `Échec connexion: ${res.errorMessage}`);
      }
      return res.connected;
    } catch (e: any) {
      setSupabaseStatus({
        connected: false,
        url: API_ENDPOINT_LABEL,
        latencyMs: 0,
        tablesFound: [],
        employesCount: 0,
        pointsRamassageCount: 0,
        lignesCount: 0,
        utilisateursCount: 0,
        errorMessage: e?.message || 'Erreur inconnue',
      });
      return false;
    } finally {
      setIsTestingSupabase(false);
    }
  };

  const handlePushEmployeesToSupabase = async () => {
    if (employees.length === 0) {
      setSyncFeedback({ type: 'info', message: 'Aucun employé local à synchroniser.' });
      return;
    }
    setIsSyncing(true);
    setSyncFeedback(null);
    try {
      const res = await syncEmployesToSupabase(employees);
      if (res.error) {
        setSyncFeedback({ type: 'error', message: `Erreur lors de la synchronisation: ${res.error}` });
      } else {
        setSyncFeedback({
          type: 'success',
          message: `${res.count} employés enregistrés avec succès dans la table "public.employes" de Supabase !`,
        });
        onLogAudit('SYNC_SUPABASE_EMPLOYES', 'Supabase', `${res.count} employés exportés vers Supabase`);
        await handleRunSupabaseTest();
      }
    } catch (err: any) {
      setSyncFeedback({ type: 'error', message: `Erreur: ${err.message}` });
    } finally {
      setIsSyncing(false);
    }
  };

  const handlePullEmployeesFromSupabase = async () => {
    setIsSyncing(true);
    setSyncFeedback(null);
    try {
      const fetched = await fetchEmployesFromSupabase();
      if (fetched.length === 0) {
        setSyncFeedback({
          type: 'info',
          message: 'La table "employes" sur Supabase est vide ou inaccessible. Aucun collaborateur importé.',
        });
      } else {
        if (onSaveEmployees) {
          onSaveEmployees(fetched, { skipRemoteSync: true });
        }
        setSyncFeedback({
          type: 'success',
          message: `${fetched.length} collaborateurs importés depuis Supabase avec succès et synchronisés localement !`,
        });
        onLogAudit('IMPORT_SUPABASE_EMPLOYES', 'Supabase', `${fetched.length} employés importés depuis Supabase`);
        await handleRunSupabaseTest();
      }
    } catch (err: any) {
      setSyncFeedback({ type: 'error', message: `Erreur import: ${err.message}` });
    } finally {
      setIsSyncing(false);
    }
  };

  const handlePushReperesToSupabase = async () => {
    if (reperes.length === 0) {
      setSyncFeedback({ type: 'info', message: 'Aucun repère de ramassage à synchroniser.' });
      return;
    }
    setIsSyncing(true);
    setSyncFeedback(null);
    try {
      const res = await syncPointsRamassageToSupabase(reperes);
      if (res.error) {
        setSyncFeedback({ type: 'error', message: `Erreur repères: ${res.error}` });
      } else {
        setSyncFeedback({
          type: 'success',
          message: `${res.count} points de ramassage synchronisés dans la table "public.points_ramassage" !`,
        });
        onLogAudit('SYNC_SUPABASE_REPERES', 'Supabase', `${res.count} repères synchronisés`);
        await handleRunSupabaseTest();
      }
    } catch (err: any) {
      setSyncFeedback({ type: 'error', message: `Erreur: ${err.message}` });
    } finally {
      setIsSyncing(false);
    }
  };

  const handlePushLignesToSupabase = async () => {
    if (!currentScenario || !currentScenario.lignes || currentScenario.lignes.length === 0) {
      setSyncFeedback({ type: 'info', message: 'Aucune ligne de transport calculée à synchroniser. Exécutez d abord une optimisation.' });
      return;
    }
    setIsSyncing(true);
    setSyncFeedback(null);
    try {
      const res = await syncLignesToSupabase(currentScenario.lignes);
      if (res.error) {
        setSyncFeedback({ type: 'error', message: `Erreur lignes: ${res.error}` });
      } else {
        setSyncFeedback({
          type: 'success',
          message: `${res.count} lignes de bus enregistrées dans la table "public.lignes" !`,
        });
        onLogAudit('SYNC_SUPABASE_LIGNES', 'Supabase', `${res.count} lignes synchronisées`);
        await handleRunSupabaseTest();
      }
    } catch (err: any) {
      setSyncFeedback({ type: 'error', message: `Erreur: ${err.message}` });
    } finally {
      setIsSyncing(false);
    }
  };

  const handlePushVehiculesToSupabase = async () => {
    const localFleet = StorageService.getVehicules();
    if (localFleet.length === 0) {
      setSyncFeedback({ type: 'info', message: 'Aucun véhicule dans le parc local à synchroniser.' });
      return;
    }
    setIsSyncing(true);
    setSyncFeedback(null);
    try {
      const res = await syncVehiculesToSupabase(localFleet);
      if (!res.success) {
        setSyncFeedback({ type: 'error', message: `Erreur véhicules : ${res.error}` });
      } else {
        setSyncFeedback({
          type: 'success',
          message: `${res.count} véhicules synchronisés dans la table "public.vehicules" !`,
        });
        onLogAudit('SYNC_SUPABASE_VEHICULES', 'Supabase', `${res.count} véhicules synchronisés`);
        await Promise.all([handleRunSupabaseTest(), handleRunSchemaAudit()]);
      }
    } catch (err: any) {
      setSyncFeedback({ type: 'error', message: `Erreur: ${err.message}` });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleCopySql = () => {
    navigator.clipboard.writeText(SCHEMA_COMPLET_MIGRATION_SQL);
    setCopiedSql(true);
    setTimeout(() => setCopiedSql(false), 2500);
  };

  const handleCopyResultatsSql = () => {
    navigator.clipboard.writeText(RESULTATS_MIGRATION_SQL);
    setCopiedResultatsSql(true);
    setTimeout(() => setCopiedResultatsSql(false), 2500);
  };

  const handleExecuteAdminSeed = async () => {
    if (!onAdminExplicitSeed || role !== 'admin') return;
    setIsSeedingDemo(true);
    setSyncFeedback(null);
    try {
      const res = await onAdminExplicitSeed();
      setSyncFeedback({
        type: res.success ? 'success' : 'error',
        message: res.message,
      });
      setConfirmAdminSeed(false);
      await handleRunSupabaseTest();
    } finally {
      setIsSeedingDemo(false);
    }
  };

  // Export audit log
  const handleExportAuditCsv = () => {
    const headers = ['ID', 'Horodatage', 'Utilisateur', 'Role', 'Action', 'Objet', 'Details'];
    const rows = auditLogs.map((l) => [
      sanitizeCsvCell(l.id),
      sanitizeCsvCell(l.timestamp),
      sanitizeCsvCell(l.utilisateur),
      sanitizeCsvCell(l.role),
      sanitizeCsvCell(l.action),
      sanitizeCsvCell(l.objet),
      sanitizeCsvCell(l.details),
    ]);

    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    downloadFile(csvContent, 'journal_audit_transportoptim.csv', 'text/csv;charset=utf-8;');
  };

  const handleOpenCreateUser = () => {
    setUserModalError(null);
    setIsCreatingNewUser(true);
    setUserPasswordInput('');
    setUserPasswordConfirm('');
    setEditingUser({
      id: `usr-${Date.now()}`,
      nom: '',
      email: '',
      telephone: '',
      role: 'planificateur',
      service: 'Exploitation & Logistique',
      statut: 'actif',
      dateCreation: new Date().toISOString().split('T')[0],
    });
    setIsUserModalOpen(true);
  };

  const handleOpenEditUser = (user: AppUser) => {
    setUserModalError(null);
    setIsCreatingNewUser(false);
    setUserPasswordInput('');
    setUserPasswordConfirm('');
    setEditingUser({ ...user });
    setIsUserModalOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setUserModalError(null);

    const pwdTrimmed = userPasswordInput.trim();
    if (isCreatingNewUser && pwdTrimmed.length < 6) {
      setUserModalError('Veuillez définir un mot de passe d’au moins 6 caractères pour ce nouveau compte.');
      return;
    }
    if (pwdTrimmed.length > 0) {
      if (pwdTrimmed.length < 6) {
        setUserModalError('Le mot de passe doit contenir au moins 6 caractères.');
        return;
      }
      if (pwdTrimmed !== userPasswordConfirm.trim()) {
        setUserModalError('Les deux mots de passe ne correspondent pas.');
        return;
      }
    }

    try {
      const passwordHash = pwdTrimmed.length > 0 ? await hashPassword(pwdTrimmed) : editingUser.passwordHash;
      const userToSave: AppUser = {
        ...editingUser,
        email: editingUser.email.trim().toLowerCase(),
        nom: editingUser.nom.trim(),
        passwordHash,
      };

      const exists =
        !isCreatingNewUser &&
        usersList.some(
          (u) => u.id === userToSave.id || u.email.toLowerCase() === userToSave.email.toLowerCase()
        );
      let updated: AppUser[];
      let passwordSavedRemote = true;

      if (exists) {
        const res = await updateUserInSupabase(userToSave);
        if (!res.success) {
          setUserModalError(`Erreur lors de la mise à jour dans MySQL Plesk : ${res.error}. L'écran n'a pas été modifié.`);
          return;
        }
        passwordSavedRemote = res.passwordSavedRemote !== false;
        updated = usersList.map((u) =>
          u.id === userToSave.id || u.email.toLowerCase() === userToSave.email.toLowerCase()
            ? userToSave
            : u
        );
        onLogAudit(
          'MODIFICATION_UTILISATEUR',
          userToSave.email,
          `Mise à jour compte (${userToSave.role})${pwdTrimmed ? ' + mot de passe mis à jour' : ''} dans MySQL Plesk.`
        );
      } else {
        const res = await createUserInSupabase(userToSave);
        if (!res.success) {
          setUserModalError(`Erreur lors de la création dans MySQL Plesk : ${res.error}. L'écran n'a pas été modifié.`);
          return;
        }
        passwordSavedRemote = res.passwordSavedRemote !== false;
        const newId = res.data?.id ? `usr-sb-${res.data.id}` : userToSave.id;
        const savedUser = { ...userToSave, id: newId };
        updated = usersList.some((u) => u.email.toLowerCase() === userToSave.email.toLowerCase())
          ? usersList.map((u) => (u.email.toLowerCase() === userToSave.email.toLowerCase() ? savedUser : u))
          : [...usersList, savedUser];
        onLogAudit('CREATION_UTILISATEUR', userToSave.email, `Création utilisateur (${userToSave.role}) avec mot de passe dans MySQL Plesk.`);
      }

      if (passwordHash) {
        StorageService.setLocalPasswordHash(userToSave.email, passwordHash);
      }

      setUsersList(updated);
      StorageService.saveUsers(updated);
      if (onSaveUsers) {
        onSaveUsers(updated);
      }
      setIsUserModalOpen(false);
      setEditingUser(null);
      setUserPasswordInput('');
      setUserPasswordConfirm('');
      void handleRefreshUsers();
      setSyncFeedback({
        type: 'success',
        message:
          pwdTrimmed && !passwordSavedRemote
            ? `Utilisateur ${userToSave.nom} enregistré. Mot de passe activé localement (exécutez auth_migration.sql sur Supabase pour la synchro multi-postes).`
            : `Utilisateur ${userToSave.nom} (${userToSave.role}) enregistré dans Supabase.`,
      });
    } catch (err: any) {
      setUserModalError(`Erreur inattendue : ${err.message}`);
    }
  };

  // Non-blocking user deletion modal (iframe safe)
  const [deleteUserModal, setDeleteUserModal] = useState<AppUser | null>(null);
  const [isDeletingUser, setIsDeletingUser] = useState(false);
  const [deleteUserError, setDeleteUserError] = useState<string | null>(null);

  const handleOpenDeleteUserModal = (user: AppUser) => {
    const adminCount = usersList.filter((u) => u.role === 'admin').length;
    if (user.role === 'admin' && adminCount <= 1) {
      setSyncFeedback({ type: 'error', message: 'Impossible de supprimer le seul administrateur restant du système.' });
      return;
    }
    setDeleteUserError(null);
    setDeleteUserModal(user);
  };

  const handleConfirmDeleteUser = async () => {
    if (!deleteUserModal) return;
    setIsDeletingUser(true);
    setDeleteUserError(null);

    try {
      const res = await deleteUserInSupabase(deleteUserModal.email);
      if (!res.success) {
        setDeleteUserError(`Échec de la suppression dans Supabase : ${res.error || 'Erreur réseau'}`);
        setIsDeletingUser(false);
        return;
      }

      const updated = usersList.filter((u) => u.id !== deleteUserModal.id && u.email !== deleteUserModal.email);
      setUsersList(updated);
      StorageService.saveUsers(updated);
      if (onSaveUsers) {
        onSaveUsers(updated);
      }
      onLogAudit('SUPPRESSION_UTILISATEUR', deleteUserModal.email, `Suppression définitive du compte de ${deleteUserModal.nom} dans Supabase`);
      setSyncFeedback({ type: 'success', message: `Compte ${deleteUserModal.email} supprimé avec succès de Supabase.` });
      setDeleteUserModal(null);
    } catch (err: any) {
      setDeleteUserError(`Erreur inattendue : ${err.message}`);
    } finally {
      setIsDeletingUser(false);
    }
  };

  const handleQuickRoleChange = async (userId: string, newRole: UserRole) => {
    const targetUser = usersList.find((u) => u.id === userId);
    if (!targetUser) return;
    const updatedUser = { ...targetUser, role: newRole };

    try {
      const res = await updateUserInSupabase(updatedUser);
      if (!res.success) {
        setSyncFeedback({ type: 'error', message: `Erreur Supabase lors du changement de rôle : ${res.error}` });
        return;
      }
      const updated = usersList.map((u) => (u.id === userId ? updatedUser : u));
      setUsersList(updated);
      StorageService.saveUsers(updated);
      if (onSaveUsers) onSaveUsers(updated);
      onLogAudit('MODIFICATION_ROLE_UTILISATEUR', userId, `Bascule du rôle vers ${newRole} enregistrée dans Supabase`);
      setSyncFeedback({ type: 'success', message: `Rôle de ${updatedUser.nom} mis à jour vers "${newRole}".` });
    } catch (err: any) {
      setSyncFeedback({ type: 'error', message: `Erreur : ${err.message}` });
    }
  };

  const localPasswordHashes = StorageService.getLocalPasswordHashes();
  const authMigrationSql = `ALTER TABLE public.utilisateurs\n  ADD COLUMN IF NOT EXISTS mot_de_passe_hash TEXT,\n  ADD COLUMN IF NOT EXISTS dernier_acces TIMESTAMPTZ;`;

  const handleCopyAuthSql = () => {
    navigator.clipboard.writeText(authMigrationSql);
    setCopiedAuthSql(true);
    setTimeout(() => setCopiedAuthSql(false), 2500);
  };

  const filteredUsers = usersList.filter((u) => {
    if (filterUserRole !== 'all' && u.role !== filterUserRole) return false;
    if (searchUser.trim()) {
      const q = searchUser.toLowerCase();
      const matchNom = u.nom.toLowerCase().includes(q);
      const matchEmail = u.email.toLowerCase().includes(q);
      const matchServ = u.service.toLowerCase().includes(q);
      if (!matchNom && !matchEmail && !matchServ) return false;
    }
    return true;
  });

  if (role !== 'admin') {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-slate-900">
            {tr('Accès réservé aux Administrateurs', 'Administrator Access Only')}
          </h1>
          <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
            {tr(
              "La gestion des comptes utilisateurs, des mots de passe, de la base Supabase et du journal d'audit nécessite un profil Administrateur.",
              'Managing user accounts, passwords, Supabase synchronization, and audit logs requires an Administrator profile.'
            )}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">
            <span>{tr('Administration Système & Traçabilité', 'System Administration & Auditability')}</span>
            <span aria-hidden="true">·</span>
            <span>
              {tr('Rôle actif :', 'Active role:')}{' '}
              <strong className="text-slate-800 uppercase">{getLocalizedRoleLabel(role, appLang)}</strong>
            </span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight mt-0.5">
            {tr('Gestion des Utilisateurs, Rôles & Paramètres', 'Users, Roles & System Settings')}
          </h1>
        </div>

        {/* Tab switchers */}
        <div className="flex flex-wrap items-center p-1 bg-slate-100 rounded-lg border border-slate-200 text-xs">
          <button
            onClick={() => setActiveTab('utilisateurs')}
            className={`px-3 py-1 font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
              activeTab === 'utilisateurs' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'
            }`}
          >
            <Users className="w-3.5 h-3.5 text-blue-600" />
            <span>{tr('Utilisateurs & Rôles', 'Users & Roles')}</span>
            <span className="px-1.5 py-0.2 bg-blue-100 text-blue-800 rounded-full font-mono text-[10px]">
              {usersList.length}
            </span>
          </button>
          <button
            onClick={() => setActiveTab('supabase')}
            className={`px-3 py-1 font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
              activeTab === 'supabase' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600'
            }`}
          >
            <Database className="w-3.5 h-3.5 text-emerald-600" />
            <span>{tr('Base Supabase', 'Supabase DB')}</span>
            {supabaseStatus?.connected && (
              <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block"></span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('bot_synchro')}
            className={`px-3 py-1 font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
              activeTab === 'bot_synchro' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            <Bot className="w-3.5 h-3.5 text-slate-800" />
            <span>{tr('Bot Auto 48h', 'Auto Bot 48h')}</span>
            <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block"></span>
          </button>
          <button
            onClick={() => setActiveTab('parametres')}
            className={`px-3 py-1 font-semibold rounded-md transition-colors ${
              activeTab === 'parametres' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            {tr('Paramètres Système', 'System Settings')}
          </button>
          <button
            onClick={() => setActiveTab('audit')}
            className={`px-3 py-1 font-semibold rounded-md transition-colors ${
              activeTab === 'audit' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            {tr("Journal d'Audit (EF-14)", 'Audit Log (EF-14)')}
          </button>
          <button
            onClick={() => setActiveTab('conformite_1807')}
            className={`px-3 py-1 font-semibold rounded-md transition-colors ${
              activeTab === 'conformite_1807' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            {tr('Protection Données (§9)', 'Data Protection (§9)')}
          </button>
          <button
            onClick={() => setActiveTab('synchro_hors_ligne')}
            className={`px-3 py-1 font-semibold rounded-md transition-colors ${
              activeTab === 'synchro_hors_ligne' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            {tr('File Hors-Ligne (EF-125)', 'Offline Queue (EF-125)')}
          </button>
        </div>
      </div>

      {/* Global Feedback Banner across all tabs */}
      {syncFeedback && (
        <div
          className={`p-3.5 rounded-lg text-xs flex items-center justify-between border ${
            syncFeedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : syncFeedback.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-blue-50 border-blue-200 text-blue-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {syncFeedback.type === 'success' ? (
              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : syncFeedback.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            ) : (
              <Server className="w-4 h-4 text-blue-600 shrink-0" />
            )}
            <span className="font-medium">{syncFeedback.message}</span>
          </div>
          <button
            onClick={() => setSyncFeedback(null)}
            className="text-xs font-bold opacity-60 hover:opacity-100 ml-2"
          >
            &times;
          </button>
        </div>
      )}

      {/* TAB 0: USER ACCOUNTS & RBAC MANAGEMENT */}
      {activeTab === 'utilisateurs' && (
        <div className="space-y-6">
          {/* Header & RBAC Roles Overview */}
          <div className="bg-white rounded-xl p-6 border border-slate-200 shadow-sm space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div className="flex items-start gap-3">
                <div className="p-2.5 rounded-xl bg-blue-50 text-blue-600 border border-blue-200">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <span>{tr('Gestion des Utilisateurs & Niveaux de Droits (RBAC)', 'User Management & Access Levels (RBAC)')}</span>
                    <span className="px-2 py-0.5 text-xs font-semibold bg-blue-100 text-blue-800 rounded-full">
                      {usersList.length} {tr('comptes', 'accounts')}
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">
                    {tr(
                      "Définissez les privilèges d'accès pour chaque collaborateur selon son rôle opérationnel au sein de Tosyali Algérie.",
                      'Define access privileges for each team member according to their operational role at Tosyali Algérie.'
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => void handleRefreshUsers()}
                  disabled={isRefreshingUsers}
                  className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                  title="Actualiser la liste des utilisateurs depuis la base de données MySQL Plesk"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingUsers ? 'animate-spin' : ''}`} />
                  <span>{isRefreshingUsers ? tr('Chargement...', 'Loading...') : tr('Actualiser', 'Refresh')}</span>
                </button>
                <button
                  onClick={handleOpenCreateUser}
                  className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold flex items-center gap-2 shadow-sm transition-colors cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>{tr('Nouvel utilisateur', 'New User')}</span>
                </button>
              </div>
            </div>

            {/* RBAC 3-Tier Definition Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Administrateur */}
              <div className="p-4 rounded-xl border border-rose-200 bg-rose-50/40 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Shield className="w-4 h-4 text-rose-600" />
                    <span className="font-bold text-xs text-rose-900 uppercase">{tr('Administrateur', 'Administrator')}</span>
                  </div>
                  <span className="px-2 py-0.5 text-[10px] font-bold bg-rose-100 text-rose-800 rounded">
                    {tr('Accès Total', 'Full Access')}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  {tr(
                    'Contrôle global : création/modification/suppression des utilisateurs, base Supabase, gestion des employés & arrêts, audit logs et conformité.',
                    'Full control: create/update/delete users, Supabase database sync, employees & stops management, audit logs and compliance.'
                  )}
                </p>
                <div className="text-[10px] text-rose-700 font-semibold pt-1">
                  {usersList.filter((u) => u.role === 'admin' && u.statut === 'actif').length} {tr('compte(s) actif(s)', 'active account(s)')}
                </div>
              </div>

              {/* Planificateur */}
              <div className="p-4 rounded-xl border border-blue-200 bg-blue-50/40 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <RotateCw className="w-4 h-4 text-blue-600" />
                    <span className="font-bold text-xs text-blue-900 uppercase">{tr('Planificateur', 'Planner')}</span>
                  </div>
                  <span className="px-2 py-0.5 text-[10px] font-bold bg-blue-100 text-blue-800 rounded">
                    {tr('Opérationnel', 'Operational')}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  {tr(
                    'Exploitation & logistique : calcul des tournées (Sweep/Savings), planning 3×8, révision des positions GPS et projections de flotte.',
                    'Operations & logistics: route optimization (Sweep/Savings), 3×8 shift scheduling, GPS position review, and fleet projections.'
                  )}
                </p>
                <div className="text-[10px] text-blue-700 font-semibold pt-1">
                  {usersList.filter((u) => u.role === 'planificateur' && u.statut === 'actif').length} {tr('compte(s) actif(s)', 'active account(s)')}
                </div>
              </div>

              {/* Lecteur */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-slate-600" />
                    <span className="font-bold text-xs text-slate-900 uppercase">{tr('Lecteur', 'Viewer')}</span>
                  </div>
                  <span className="px-2 py-0.5 text-[10px] font-bold bg-slate-200 text-slate-700 rounded">
                    {tr('Consultation', 'Read-Only')}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  {tr(
                    'Lecture seule : consultation du tableau de bord, suivi des circuits de bus, consultation cartographique et export des statistiques.',
                    'Read-only access: dashboard monitoring, bus route tracking, map viewing, and statistics export.'
                  )}
                </p>
                <div className="text-[10px] text-slate-600 font-semibold pt-1">
                  {usersList.filter((u) => u.role === 'lecteur' && u.statut === 'actif').length} {tr('compte(s) actif(s)', 'active account(s)')}
                </div>
              </div>
            </div>
          </div>

          {/* User List & Filter Bar */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden space-y-4 p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-3 flex-1">
                <div className="relative flex-1 min-w-[200px] max-w-sm">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={searchUser}
                    onChange={(e) => setSearchUser(e.target.value)}
                    placeholder={tr('Rechercher par nom, e-mail, service...', 'Search by name, email, department...')}
                    className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-slate-500 font-medium">{tr('Filtrer par rôle :', 'Filter by role:')}</span>
                  <select
                    value={filterUserRole}
                    onChange={(e) => setFilterUserRole(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none"
                  >
                    <option value="all">{tr('Tous les rôles', 'All roles')}</option>
                    <option value="admin">{tr('Administrateurs', 'Administrators')}</option>
                    <option value="planificateur">{tr('Planificateurs', 'Planners')}</option>
                    <option value="lecteur">{tr('Lecteurs', 'Viewers')}</option>
                  </select>
                </div>
              </div>

              <div className="text-slate-500 font-medium">
                {filteredUsers.length} {tr('utilisateur(s) affiché(s)', 'user(s) displayed')}
              </div>
            </div>

            {!hasSupabaseUserPasswordColumn() && (
              <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="font-semibold flex items-center gap-1.5">
                    <Key className="w-3.5 h-3.5 text-amber-700" />
                    <span>{tr('Synchronisation multi-postes des mots de passe sur Supabase', 'Cross-device password sync on Supabase')}</span>
                  </div>
                  <p className="text-[11px] text-amber-800">
                    {tr(
                      'La colonne mot_de_passe_hash n’existe pas encore sur public.utilisateurs. Les mots de passe définis ici fonctionnent immédiatement sur ce poste ; exécutez src/db/auth_migration.sql dans Supabase pour les partager entre tous les postes.',
                      'The mot_de_passe_hash column does not exist yet on public.utilisateurs. Passwords set here work immediately on this workstation; run src/db/auth_migration.sql in Supabase to sync across all workstations.'
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCopyAuthSql}
                  className="px-3 py-1.5 bg-amber-900 hover:bg-amber-800 text-white rounded-md text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedAuthSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedAuthSql ? tr('SQL copié', 'SQL copied') : tr('Copier SQL migration', 'Copy SQL migration')}</span>
                </button>
              </div>
            )}

            <div className="overflow-x-auto border border-slate-100 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="p-3">{tr('Utilisateur', 'User')}</th>
                    <th className="p-3">{tr('Service / Département', 'Department')}</th>
                    <th className="p-3">{tr('Niveau de Droits (Rôle)', 'Access Level (Role)')}</th>
                    <th className="p-3">{tr('Mot de passe', 'Password')}</th>
                    <th className="p-3">{tr('Statut', 'Status')}</th>
                    <th className="p-3">{tr('Créé le / Dernier accès', 'Created / Last Access')}</th>
                    <th className="p-3 text-right">{tr('Actions', 'Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUsers.map((u) => {
                    const hasCustomPassword = Boolean(
                      u.passwordHash || localPasswordHashes[u.email.trim().toLowerCase()]
                    );
                    return (
                    <tr key={u.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="p-3">
                        <div className="font-semibold text-slate-900">{u.nom}</div>
                        <div className="text-[11px] text-slate-500 font-mono">{u.email}</div>
                        {u.telephone && (
                          <div className="text-[10px] text-slate-400">{u.telephone}</div>
                        )}
                      </td>
                      <td className="p-3 text-slate-700 font-medium">
                        {u.service}
                      </td>
                      <td className="p-3">
                        <div className="flex items-center gap-2">
                          <select
                            value={u.role}
                            onChange={(e) => handleQuickRoleChange(u.id, e.target.value as UserRole)}
                            aria-label={`Rôle de ${u.nom}`}
                            className={`px-2 py-1 text-[11px] font-semibold rounded-md border focus:outline-none cursor-pointer ${
                              u.role === 'admin'
                                ? 'bg-rose-50 text-rose-800 border-rose-200'
                                : u.role === 'planificateur'
                                ? 'bg-blue-50 text-blue-800 border-blue-200'
                                : 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            <option value="admin">Administrateur</option>
                            <option value="planificateur">Planificateur</option>
                            <option value="lecteur">Lecteur</option>
                          </select>
                        </div>
                      </td>
                      <td className="p-3 text-[11px]">
                        {hasCustomPassword ? (
                          <span className="font-semibold text-emerald-700">Personnalisé (SHA-256)</span>
                        ) : (
                          <span className="text-amber-700 font-medium">
                            Initial · <code className="font-mono">{getDefaultInitialPasswordForRole(u.role)}</code>
                          </span>
                        )}
                      </td>
                      <td className="p-3">
                        {u.statut === 'actif' ? (
                          <span className="font-semibold text-emerald-700">Actif</span>
                        ) : (
                          <span className="font-semibold text-slate-500">Inactif</span>
                        )}
                      </td>
                      <td className="p-3 text-[11px] text-slate-500">
                        <div>Créé: {u.dateCreation}</div>
                        <div className="text-[10px] text-slate-400">{u.dernierAcces ? `Accès: ${u.dernierAcces}` : 'Jamais connecté'}</div>
                      </td>
                      <td className="p-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenEditUser(u)}
                            className="px-2 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded transition-colors flex items-center gap-1 cursor-pointer"
                            title="Modifier ce compte ou réinitialiser son mot de passe"
                          >
                            <Key className="w-3 h-3" />
                            <span>Modifier / Mot de passe</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenDeleteUserModal(u)}
                            disabled={isDeletingUser}
                            className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded transition-colors cursor-pointer disabled:opacity-50"
                            title="Supprimer ce compte"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB BOT SYNCHRO AUTONOME (48H) */}
      {activeTab === 'bot_synchro' && (
        <AutonomousSyncBotPanel
          currentUserEmail={currentUserEmail}
          onLogAudit={onLogAudit}
          onBotSyncCompleted={async () => {
            if (onBotSyncCompleted) {
              await onBotSyncCompleted();
            }
            await handleRunSupabaseTest();
          }}
        />
      )}

      {/* TAB 0: SUPABASE DATABASE CONNECTION */}
      {activeTab === 'supabase' && (
        <div className="space-y-6">
          {/* Quick access to Autonomous 48h Sync Bot */}
          <div className="bg-slate-900 text-white rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-white/10 shrink-0">
                <Bot className="w-5 h-5 text-emerald-400" />
              </div>
              <div>
                <div className="text-xs font-bold flex items-center gap-2">
                  <span>{tr('Bot Autonome 48h actif en continu', 'Autonomous 48h Sync Bot Active')}</span>
                  <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block" />
                </div>
                <p className="text-[11px] text-slate-300">
                  {tr(
                    'Synchronise et actualise automatiquement les données collectées tous les 2 jours, même si elles sont identiques.',
                    'Automatically synchronizes and refreshes collected data every 2 days, even when unchanged.'
                  )}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('bot_synchro')}
              className="px-3.5 py-2 bg-white hover:bg-slate-100 text-slate-900 rounded-lg text-xs font-semibold shrink-0 cursor-pointer"
            >
              {tr('Ouvrir le panneau du Bot 48h', 'Open 48h Bot Panel')}
            </button>
          </div>

          {/* Status banner */}
          <div className="bg-white rounded-xl p-6 border border-slate-200 shadow-sm space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div className="flex items-start gap-3">
                <div
                  className={`p-2.5 rounded-xl ${
                    supabaseStatus?.connected
                      ? 'bg-emerald-50 text-emerald-600 border border-emerald-200'
                      : !isTestingSupabase && supabaseStatus && !supabaseStatus.connected
                      ? 'bg-rose-50 text-rose-600 border border-rose-200'
                      : 'bg-amber-50 text-amber-600 border border-amber-200'
                  }`}
                >
                  <Database className="w-6 h-6" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-slate-900">
                      Base de Données Supabase (PostgreSQL / PostgREST)
                    </h3>
                    {isTestingSupabase || !supabaseStatus ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 border border-amber-200">
                        <RefreshCw className="w-3 h-3 text-amber-600 animate-spin" />
                        Vérification...
                      </span>
                    ) : supabaseStatus.connected ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
                        <CheckCircle className="w-3 h-3 text-emerald-600" />
                        Connecté
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-100 text-rose-800 border border-rose-200">
                        <AlertTriangle className="w-3 h-3 text-rose-600" />
                        Hors ligne / Erreur
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Instance Cloud dédiée pour la persistance centralisée des tournées et collaborateurs de Tosyali Algérie.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => void handleRunSupabaseTest()}
                  disabled={isTestingSupabase}
                  className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-lg text-xs font-semibold flex items-center gap-2 shadow-sm transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isTestingSupabase ? 'animate-spin' : ''}`} />
                  <span>{isTestingSupabase ? 'Test en cours...' : 'Tester la connexion'}</span>
                </button>
              </div>
            </div>

            {/* Connection coordinates */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-slate-500 block font-medium">Endpoint API Backend (PHP) :</span>
                <span className="font-mono text-slate-900 font-semibold truncate block mt-0.5" title={API_ENDPOINT_LABEL}>
                  {API_ENDPOINT_LABEL}
                </span>
                <span className="text-[10px] text-slate-400 mt-0.5 block">PHP 8.2+ · PDO MySQL (utf8mb4)</span>
              </div>

              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-slate-500 block font-medium">Authentification API :</span>
                <span className="font-mono text-slate-900 font-semibold block mt-0.5">
                  Bearer Token (mémoire)
                </span>
                <span
                  className={`text-[10px] font-medium mt-0.5 block ${
                    supabaseStatus && !supabaseStatus.connected && !isTestingSupabase
                      ? 'text-rose-600'
                      : 'text-emerald-600'
                  }`}
                >
                  {supabaseStatus && !supabaseStatus.connected && !isTestingSupabase
                    ? 'En attente de connexion MySQL Plesk'
                    : 'Configurée via api/config.php'}
                </span>
              </div>

              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-slate-500 block font-medium">Temps de réponse (Latence):</span>
                <span className="text-base font-bold text-slate-900 font-mono block mt-0.5">
                  {supabaseStatus?.latencyMs !== undefined ? `${supabaseStatus.latencyMs} ms` : '—'}
                </span>
                <span className="text-[10px] text-slate-500 mt-0.5 block">MySQL / MariaDB sur Plesk</span>
              </div>
            </div>

            {!isTestingSupabase && supabaseStatus && !supabaseStatus.connected && supabaseStatus.errorMessage && (
              <div className="p-3.5 rounded-lg text-xs flex items-start gap-2.5 border bg-rose-50 border-rose-200 text-rose-800">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold block">Connexion Supabase indisponible</span>
                  <span className="block mt-0.5">{supabaseStatus.errorMessage}</span>
                </div>
              </div>
            )}

            {/* Sync Feedback Message if any */}
            {syncFeedback && (
              <div
                className={`p-3.5 rounded-lg text-xs flex items-center justify-between border ${
                  syncFeedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : syncFeedback.type === 'error'
                    ? 'bg-rose-50 border-rose-200 text-rose-800'
                    : 'bg-blue-50 border-blue-200 text-blue-800'
                }`}
              >
                <div className="flex items-center gap-2">
                  {syncFeedback.type === 'success' ? (
                    <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : syncFeedback.type === 'error' ? (
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  ) : (
                    <Server className="w-4 h-4 text-blue-600 shrink-0" />
                  )}
                  <span className="font-medium">{syncFeedback.message}</span>
                </div>
                <button
                  onClick={() => setSyncFeedback(null)}
                  className="text-xs font-bold opacity-60 hover:opacity-100 ml-2"
                >
                  &times;
                </button>
              </div>
            )}
          </div>

          {/* System Diagnostic (CRUD Real Test) Panel */}
          <div className="bg-white rounded-xl p-6 border border-slate-200 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Activity className="w-4 h-4 text-emerald-600" />
                  <span>{tr('Diagnostic Système & Test CRUD Réel', 'System Diagnostic & Real CRUD Test')}</span>
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  {tr(
                    'Exécute en un clic un cycle complet de test en direct (Connexion ➔ INSERT ➔ SELECT ➔ DELETE) sur Supabase.',
                    'Executes in one click a complete live test cycle (Connection ➔ INSERT ➔ SELECT ➔ DELETE) on Supabase.'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleRunSystemDiagnostic()}
                disabled={isRunningDiagnostic}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-xs font-semibold flex items-center gap-2 shadow-sm transition-colors cursor-pointer shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRunningDiagnostic ? 'animate-spin' : ''}`} />
                <span>{isRunningDiagnostic ? tr('Test en cours...', 'Testing...') : tr('Lancer le diagnostic système', 'Run system diagnostic')}</span>
              </button>
            </div>

            {diagnosticResult && (
              <div className="space-y-3 pt-2">
                <div
                  className={`p-3.5 rounded-lg text-xs flex items-center justify-between border ${
                    diagnosticResult.success
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50 border-rose-200 text-rose-900'
                  }`}
                >
                  <div className="flex items-center gap-2.5 font-semibold">
                    {diagnosticResult.success ? (
                      <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                    )}
                    <span>
                      {diagnosticResult.success
                        ? tr(
                            `Diagnostic Système réussi avec succès en ${diagnosticResult.latencyMs} ms !`,
                            `System diagnostic successful in ${diagnosticResult.latencyMs} ms!`
                          )
                        : tr(
                            `Échec du diagnostic à l'étape [${diagnosticResult.step.toUpperCase()}] : ${diagnosticResult.errorMessage}`,
                            `Diagnostic failed at step [${diagnosticResult.step.toUpperCase()}]: ${diagnosticResult.errorMessage}`
                          )}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className={`p-3 rounded-lg border ${diagnosticResult.details.connectionOk ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900' : 'bg-rose-50/60 border-rose-200 text-rose-900'}`}>
                    <div className="flex items-center justify-between font-semibold mb-1">
                      <span>1. Connexion (SELECT)</span>
                      {diagnosticResult.details.connectionOk ? <CheckCircle className="w-3.5 h-3.5 text-emerald-600" /> : <X className="w-3.5 h-3.5 text-rose-600" />}
                    </div>
                    <span className="font-mono text-[11px] opacity-75">{diagnosticResult.details.connectionLatencyMs} ms</span>
                  </div>

                  <div className={`p-3 rounded-lg border ${diagnosticResult.details.insertOk ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900' : 'bg-rose-50/60 border-rose-200 text-rose-900'}`}>
                    <div className="flex items-center justify-between font-semibold mb-1">
                      <span>2. Écriture (INSERT)</span>
                      {diagnosticResult.details.insertOk ? <CheckCircle className="w-3.5 h-3.5 text-emerald-600" /> : <X className="w-3.5 h-3.5 text-rose-600" />}
                    </div>
                    <span className="font-mono text-[11px] opacity-75">{diagnosticResult.details.insertLatencyMs} ms</span>
                  </div>

                  <div className={`p-3 rounded-lg border ${diagnosticResult.details.selectOk ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900' : 'bg-rose-50/60 border-rose-200 text-rose-900'}`}>
                    <div className="flex items-center justify-between font-semibold mb-1">
                      <span>3. Lecture (SELECT)</span>
                      {diagnosticResult.details.selectOk ? <CheckCircle className="w-3.5 h-3.5 text-emerald-600" /> : <X className="w-3.5 h-3.5 text-rose-600" />}
                    </div>
                    <span className="font-mono text-[11px] opacity-75">{diagnosticResult.details.selectLatencyMs} ms</span>
                  </div>

                  <div className={`p-3 rounded-lg border ${diagnosticResult.details.deleteOk ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900' : 'bg-rose-50/60 border-rose-200 text-rose-900'}`}>
                    <div className="flex items-center justify-between font-semibold mb-1">
                      <span>4. Nettoyage (DELETE)</span>
                      {diagnosticResult.details.deleteOk ? <CheckCircle className="w-3.5 h-3.5 text-emerald-600" /> : <X className="w-3.5 h-3.5 text-rose-600" />}
                    </div>
                    <span className="font-mono text-[11px] opacity-75">{diagnosticResult.details.deleteLatencyMs} ms</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Remote Tables Grid */}
          <div className="bg-white rounded-xl p-6 border border-slate-200 shadow-sm space-y-4">
            <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Server className="w-4 h-4 text-emerald-600" />
              <span>Tables Détectées dans la Base MySQL Plesk</span>
            </h4>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Table Employes */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-xs font-bold text-slate-900">public.employes</span>
                  </div>
                  <span className="px-2 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800 rounded">
                    Actif
                  </span>
                </div>
                <div>
                  <span className="text-2xl font-bold font-mono text-slate-900">
                    {supabaseStatus?.employesCount ?? 0}
                  </span>
                  <span className="text-xs text-slate-500 ml-1.5">enregistrements distants</span>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Matricule, nom, prénom, adresse, service, coordonnées GPS (lat/lng), statut.
                </p>
                <div className="pt-2 border-t border-slate-200 flex flex-col sm:flex-row gap-2">
                  <button
                    onClick={handlePushEmployeesToSupabase}
                    disabled={isSyncing}
                    className="flex-1 py-1.5 px-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs font-medium flex items-center justify-center gap-1 disabled:opacity-50"
                    title="Envoyer les collaborateurs locaux vers la table employes"
                  >
                    <ArrowUpToLine className="w-3.5 h-3.5" />
                    <span>Synchroniser ({employees.length})</span>
                  </button>
                  <button
                    onClick={handlePullEmployeesFromSupabase}
                    disabled={isSyncing}
                    className="flex-1 py-1.5 px-2 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 rounded text-xs font-medium flex items-center justify-center gap-1 disabled:opacity-50"
                    title="Importer les collaborateurs de Supabase vers l'application locale"
                  >
                    <ArrowDownToLine className="w-3.5 h-3.5" />
                    <span>Importer</span>
                  </button>
                </div>
              </div>

              {/* Table Points Ramassage */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-xs font-bold text-slate-900">public.points_ramassage</span>
                  </div>
                  <span className="px-2 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800 rounded">
                    Actif
                  </span>
                </div>
                <div>
                  <span className="text-2xl font-bold font-mono text-slate-900">
                    {supabaseStatus?.pointsRamassageCount ?? 0}
                  </span>
                  <span className="text-xs text-slate-500 ml-1.5">enregistrements distants</span>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Repères d'arrêt identifiés, noms des stations, latitude, longitude WGS84.
                </p>
                <div className="pt-2 border-t border-slate-200">
                  <button
                    onClick={handlePushReperesToSupabase}
                    disabled={isSyncing}
                    className="w-full py-1.5 px-2 bg-slate-900 hover:bg-slate-800 text-white rounded text-xs font-medium flex items-center justify-center gap-1 disabled:opacity-50"
                  >
                    <ArrowUpToLine className="w-3.5 h-3.5" />
                    <span>Synchroniser les repères ({reperes.length})</span>
                  </button>
                </div>
              </div>

              {/* Table Lignes */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-xs font-bold text-slate-900">public.lignes</span>
                  </div>
                  <span className="px-2 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800 rounded">
                    Actif
                  </span>
                </div>
                <div>
                  <span className="text-2xl font-bold font-mono text-slate-900">
                    {supabaseStatus?.lignesCount ?? 0}
                  </span>
                  <span className="text-xs text-slate-500 ml-1.5">enregistrements distants</span>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Itinéraires optimisés des circuits bus, nom de la ligne et distance kilométrique.
                </p>
                <div className="pt-2 border-t border-slate-200">
                  <button
                    onClick={handlePushLignesToSupabase}
                    disabled={isSyncing}
                    className="w-full py-1.5 px-2 bg-slate-900 hover:bg-slate-800 text-white rounded text-xs font-medium flex items-center justify-center gap-1 disabled:opacity-50"
                  >
                    <ArrowUpToLine className="w-3.5 h-3.5" />
                    <span>Synchroniser les lignes ({currentScenario?.lignes?.length || 0})</span>
                  </button>
                </div>
              </div>
            </div>

            {/* New Persistence Tables (Bloc 1: Resultats, Projections, Absences) */}
            <div className="pt-4 border-t border-slate-100">
              <h5 className="text-xs font-bold text-slate-700 mb-3">
                Tables de Persistance des Résultats (resultats_migration.sql)
              </h5>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-slate-900">scenarios_optimisation</span>
                    {supabaseStatus?.scenariosCount !== undefined ? (
                      <span className="px-2 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800 rounded">Actif</span>
                    ) : (
                      <span className="px-2 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-800 rounded">Migration requise</span>
                    )}
                  </div>
                  <div className="text-xl font-bold font-mono text-slate-900">
                    {supabaseStatus?.scenariosCount ?? '—'}
                    <span className="text-xs font-sans font-normal text-slate-500 ml-1.5">scénarios</span>
                  </div>
                  <p className="text-[11px] text-slate-500">Avec lignes_optimisees et non_ramasses liées en cascade.</p>
                </div>

                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-slate-900">projections_mensuelles</span>
                    {supabaseStatus?.projectionsCount !== undefined ? (
                      <span className="px-2 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800 rounded">Actif</span>
                    ) : (
                      <span className="px-2 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-800 rounded">Migration requise</span>
                    )}
                  </div>
                  <div className="text-xl font-bold font-mono text-slate-900">
                    {supabaseStatus?.projectionsCount ?? '—'}
                    <span className="text-xs font-sans font-normal text-slate-500 ml-1.5">projections</span>
                  </div>
                  <p className="text-[11px] text-slate-500">Synthèses mensuelles et détail journalier des besoins flotte.</p>
                </div>

                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-slate-900">planning_absences</span>
                    {supabaseStatus?.absencesCount !== undefined ? (
                      <span className="px-2 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800 rounded">Actif</span>
                    ) : (
                      <span className="px-2 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-800 rounded">Migration requise</span>
                    )}
                  </div>
                  <div className="text-xl font-bold font-mono text-slate-900">
                    {supabaseStatus?.absencesCount ?? '—'}
                    <span className="text-xs font-sans font-normal text-slate-500 ml-1.5">absences</span>
                  </div>
                  <p className="text-[11px] text-slate-500">Congés, formations, maladies et missions planifiées.</p>
                </div>
              </div>
            </div>
          </div>

          {/* Admin-only explicit seed card (strictly forbidden when tables already have data) */}
          {onAdminExplicitSeed && (
            <div className="bg-white rounded-xl p-6 border border-slate-200 shadow-sm space-y-3 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Shield className="w-4 h-4 text-amber-600" />
                    <span>Initialisation manuelle (Jeu de démonstration — Tables vides uniquement)</span>
                  </h4>
                  <p className="text-slate-500 mt-0.5">
                    Aucun jeu de démonstration n'est jamais injecté au démarrage. Cette action Administrateur est autorisée uniquement si les tables Supabase <code className="font-mono">employes</code> et <code className="font-mono">points_ramassage</code> sont totalement vides.
                  </p>
                </div>
                {!confirmAdminSeed ? (
                  <button
                    type="button"
                    disabled={employees.length > 0 || reperes.length > 0 || isSeedingDemo}
                    onClick={() => setConfirmAdminSeed(true)}
                    className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500 text-white rounded-lg text-xs font-semibold shrink-0 cursor-pointer disabled:cursor-not-allowed"
                  >
                    {employees.length > 0 || reperes.length > 0
                      ? 'Base déjà alimentée (seed bloqué)'
                      : 'Initialiser données de démonstration'}
                  </button>
                ) : (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmAdminSeed(false)}
                      disabled={isSeedingDemo}
                      className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-semibold cursor-pointer"
                    >
                      Annuler
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExecuteAdminSeed()}
                      disabled={isSeedingDemo}
                      className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {isSeedingDemo ? 'Initialisation...' : 'Confirmer le seed sur tables vides'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Audit & Vérification live des 14 tables SQL vs Application */}
          <div className="bg-white rounded-xl p-6 border border-slate-200 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Database className="w-4 h-4 text-blue-600" />
                  <span>Vérification de conformité des tables SQL (Application ↔ Supabase)</span>
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  Contrôle en direct l&apos;existence, le nombre de lignes et les colonnes exactes des 14 tables requises par tous les modules de l&apos;application.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 self-start">
                <button
                  type="button"
                  onClick={handlePushVehiculesToSupabase}
                  disabled={isSyncing}
                  className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Synchroniser Parc Véhicules</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleRunSchemaAudit()}
                  disabled={isAuditingSchema}
                  className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isAuditingSchema ? 'animate-spin' : ''}`} />
                  <span>{isAuditingSchema ? 'Vérification...' : 'Tester & Vérifier les tables SQL'}</span>
                </button>
              </div>
            </div>

            {schemaAudit && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                    <span className="text-slate-500 block">Tables créées</span>
                    <strong className="text-base font-mono text-slate-900">
                      {schemaAudit.existingTables} / {schemaAudit.totalExpectedTables}
                    </strong>
                  </div>
                  <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                    <span className="text-emerald-700 block">100 % conformes</span>
                    <strong className="text-base font-mono text-emerald-900">
                      {schemaAudit.fullyAlignedTables} / {schemaAudit.totalExpectedTables}
                    </strong>
                  </div>
                  <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
                    <span className="text-amber-700 block">Colonnes à ajouter</span>
                    <strong className="text-base font-mono text-amber-900">
                      {schemaAudit.tablesNeedingColumnsCount}
                    </strong>
                  </div>
                  <div className="p-3 rounded-lg bg-rose-50 border border-rose-200">
                    <span className="text-rose-700 block">Tables absentes</span>
                    <strong className="text-base font-mono text-rose-900">
                      {schemaAudit.missingTablesCount}
                    </strong>
                  </div>
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                        <th className="py-2 px-3">Table SQL</th>
                        <th className="py-2 px-3">Module Application</th>
                        <th className="py-2 px-3 text-right">Lignes</th>
                        <th className="py-2 px-3">Statut</th>
                        <th className="py-2 px-3">Colonnes manquantes / Écart</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {schemaAudit.tables.map((t) => {
                        const allMissing = [...t.missingRequiredColumns, ...t.missingExtendedColumns];
                        return (
                          <tr key={t.table} className="hover:bg-slate-50/70">
                            <td className="py-2 px-3 font-mono font-semibold text-slate-900">{t.table}</td>
                            <td className="py-2 px-3 text-slate-700">{t.module}</td>
                            <td className="py-2 px-3 text-right font-mono text-slate-700">
                              {t.rowCount !== null ? t.rowCount.toLocaleString('fr-FR') : '—'}
                            </td>
                            <td className="py-2 px-3">
                              {t.status === 'conforme' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold text-[11px]">
                                  <Check className="w-3 h-3" /> Conforme
                                </span>
                              )}
                              {t.status === 'colonnes_manquantes' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold text-[11px]">
                                  Colonnes à ajouter
                                </span>
                              )}
                              {t.status === 'absente' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-semibold text-[11px]">
                                  Table absente
                                </span>
                              )}
                              {t.status === 'erreur' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-200 text-slate-800 font-semibold text-[11px]">
                                  Erreur
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-[11px] text-slate-600">
                              {t.status === 'conforme' && (
                                <span className="text-emerald-700">Schéma 100 % aligné ({t.presentColumns.length} colonnes)</span>
                              )}
                              {t.status === 'colonnes_manquantes' && (
                                <span className="font-mono text-amber-800">
                                  {allMissing.slice(0, 6).join(', ')}
                                  {allMissing.length > 6 ? ` (+${allMissing.length - 6})` : ''}
                                </span>
                              )}
                              {t.status === 'absente' && (
                                <span className="text-rose-700">À créer via schema_complet_migration.sql</span>
                              )}
                              {t.status === 'erreur' && (
                                <span className="text-rose-700">{t.errorMessage}</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          {/* Unified SQL Migration Script (src/db/schema_complet_migration.sql) */}
          <div className="bg-white rounded-xl p-6 border border-slate-200 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-blue-600" />
                  <span>Script SQL Complet &amp; Unifié (src/db/schema_complet_migration.sql)</span>
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  Script 100 % idempotent à exécuter en une fois dans le SQL Editor de Supabase : enrichit <code className="font-mono">employes</code>, <code className="font-mono">points_ramassage</code> et <code className="font-mono">lignes</code>, crée les 10 tables manquantes (<code className="font-mono">vehicules</code>, <code className="font-mono">scenarios_optimisation</code>, <code className="font-mono">lignes_optimisees</code>, <code className="font-mono">non_ramasses</code>, <code className="font-mono">projections_mensuelles</code>, <code className="font-mono">planning_absences</code>, <code className="font-mono">propositions_position</code>, <code className="font-mono">audit_log</code>, <code className="font-mono">parametres_application</code>, <code className="font-mono">centres_administratifs</code>) et active les politiques RLS sans modifier l&apos;authentification.
                </p>
              </div>

              <button
                type="button"
                onClick={handleCopySql}
                className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 self-start transition-colors cursor-pointer shrink-0"
              >
                {copiedSql ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Script complet copié !</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copier schema_complet_migration.sql</span>
                  </>
                )}
              </button>
            </div>

            <div className="relative">
              <pre className="p-4 bg-slate-900 text-slate-200 rounded-lg font-mono text-[11px] leading-relaxed max-h-64 overflow-y-auto border border-slate-800">
                {SCHEMA_COMPLET_MIGRATION_SQL}
              </pre>
            </div>
          </div>

          {/* SQL Script for Results Persistence (src/db/resultats_migration.sql) */}
          <div className="bg-white rounded-xl p-6 border border-slate-200 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-emerald-600" />
                  <span>Script SQL : Persistance des Résultats seuls (src/db/resultats_migration.sql)</span>
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  Sous-ensemble dédié uniquement aux tables de résultats (<code className="font-mono">scenarios_optimisation</code>, <code className="font-mono">lignes_optimisees</code>, <code className="font-mono">non_ramasses</code>, <code className="font-mono">projections_mensuelles</code>, <code className="font-mono">planning_absences</code>).
                </p>
              </div>

              <button
                type="button"
                onClick={handleCopyResultatsSql}
                className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 self-start transition-colors cursor-pointer shrink-0"
              >
                {copiedResultatsSql ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Script copié !</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copier resultats_migration.sql</span>
                  </>
                )}
              </button>
            </div>

            <div className="relative">
              <pre className="p-4 bg-slate-900 text-slate-200 rounded-lg font-mono text-[11px] leading-relaxed max-h-48 overflow-y-auto border border-slate-800">
                {RESULTATS_MIGRATION_SQL}
              </pre>
            </div>
          </div>

        </div>
      )}

      {/* TAB 1: System Parameters (EF-4.2.10) */}
      {activeTab === 'parametres' && (
        <div className="space-y-6">
          <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-4">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Settings className="w-4 h-4 text-blue-600" />
              <span>Configuration du Site Industriel Tosyali</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-slate-500 block">Désignation:</span>
                <strong className="text-slate-900">{SITE_TOSYALI.nom}</strong>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-slate-500 block">Coordonnées GPS WGS84:</span>
                <strong className="text-slate-900 font-mono" data-testid="site-tosyali-coords">
                  {SITE_TOSYALI.latitude}, {SITE_TOSYALI.longitude}
                </strong>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-slate-500 block">Portes d Accès:</span>
                <span className="text-slate-800 font-medium">3 portes (Aciérie, DRI, Laminoirs)</span>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-4 text-xs">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Lock className="w-4 h-4 text-rose-600" />
              <span>Seuils et Règles Métier (v3.0 / v2.1)</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div className="p-3 border border-slate-200 rounded-lg">
                <span className="text-slate-500 block">Seuil minimal par repère (EF-95):</span>
                <strong className="text-slate-900 text-sm font-mono">&ge; 2 employés</strong>
                <p className="text-[11px] text-slate-400 mt-1">Salarié sans voisin ramassé à domicile (EF-96)</p>
              </div>

              <div className="p-3 border border-slate-200 rounded-lg">
                <span className="text-slate-500 block">Seuil changement important (EF-94):</span>
                <strong className="text-slate-900 text-sm font-mono">&gt; 5.0 km</strong>
                <p className="text-[11px] text-slate-400 mt-1">Nécessite contrôle prioritaire</p>
              </div>

              <div className="p-3 border border-slate-200 rounded-lg">
                <span className="text-slate-500 block">Précision GPS minimale (EF-03):</span>
                <strong className="text-slate-900 text-sm font-mono">&le; 100 mètres</strong>
                <p className="text-[11px] text-slate-400 mt-1">Refus automatique au-delà</p>
              </div>

              <div className="p-3 border border-slate-200 rounded-lg">
                <span className="text-slate-500 block">Heures de relève officielles (EF-116):</span>
                <strong className="text-slate-900 text-sm font-mono">07:45 (08h–16h Jour/Matin) · 15:45 (16h–00h Soir) · 23:45 (00h–08h Nuit)</strong>
                <p className="text-[11px] text-slate-400 mt-1">Arrivée entrants / Départ sortants</p>
              </div>

              <div className="p-3 border border-slate-200 rounded-lg">
                <span className="text-slate-500 block">Durée max hors-ligne (EF-128):</span>
                <strong className="text-slate-900 text-sm font-mono">7 jours</strong>
                <p className="text-[11px] text-slate-400 mt-1">Blocage de saisie passé ce délai</p>
              </div>

              <div className="p-3 border border-slate-200 rounded-lg">
                <span className="text-slate-500 block">Tentatives max saisie badge (ENF-22):</span>
                <strong className="text-slate-900 text-sm font-mono">5 échecs</strong>
                <p className="text-[11px] text-slate-400 mt-1">Verrouillage temporaire 15 minutes</p>
              </div>
            </div>
          </div>

          {/* Configurable GPS Precision Thresholds */}
          <form onSubmit={handleSaveGpsThresholds} className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-4 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Compass className="w-4 h-4 text-blue-600" />
                  <span>Seuils de Classification Précision GPS</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Paramètres utilisés par <code className="font-mono bg-slate-100 px-1 rounded">classerPrecisionGps()</code> pour détecter les positions par défaut, suspectes, approximatives et précises.
                </p>
              </div>
              <button
                type="button"
                onClick={handleResetGpsThresholds}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[11px] font-semibold self-start"
              >
                Valeurs par défaut
              </button>
            </div>

            {gpsConfigFeedback && (
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg font-semibold flex items-center gap-2">
                <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{gpsConfigFeedback}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  tolerance_centre_admin_m (m)
                </label>
                <input
                  type="number"
                  min={10}
                  max={2000}
                  value={gpsConfig.toleranceCentreAdminM}
                  onChange={(e) => setGpsConfig({ ...gpsConfig, toleranceCentreAdminM: Math.max(10, Number(e.target.value)) })}
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono disabled:opacity-60"
                />
                <span className="text-[10px] text-slate-400">Rayon autour du chef-lieu (défaut : 100 m)</span>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  seuil_doublons_gps (employés)
                </label>
                <input
                  type="number"
                  min={2}
                  max={100}
                  value={gpsConfig.seuilDoublonsGps}
                  onChange={(e) => setGpsConfig({ ...gpsConfig, seuilDoublonsGps: Math.max(2, Number(e.target.value)) })}
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono disabled:opacity-60"
                />
                <span className="text-[10px] text-slate-400">Adresses différentes sur 1 point (défaut : 10)</span>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  seuil_precision_moyenne_m (m)
                </label>
                <input
                  type="number"
                  min={20}
                  max={5000}
                  value={gpsConfig.seuilPrecisionMoyenneM}
                  onChange={(e) => setGpsConfig({ ...gpsConfig, seuilPrecisionMoyenneM: Math.max(20, Number(e.target.value)) })}
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono disabled:opacity-60"
                />
                <span className="text-[10px] text-slate-400">Au-delà = Approximatif (défaut : 100 m)</span>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  seuil_precision_bonne_m (m)
                </label>
                <input
                  type="number"
                  min={5}
                  max={200}
                  value={gpsConfig.seuilPrecisionBonneM}
                  onChange={(e) => setGpsConfig({ ...gpsConfig, seuilPrecisionBonneM: Math.max(5, Number(e.target.value)) })}
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono disabled:opacity-60"
                />
                <span className="text-[10px] text-slate-400">Seuil badge vert Précis (défaut : 30 m)</span>
              </div>
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="submit"
                className="px-4 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span>Enregistrer les seuils GPS</span>
              </button>
            </div>
          </form>

          {/* Administrative Centers Reference Table Import (OSM / GADM) */}
          <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-4 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-rose-600" />
                  <span>Table de référence <code className="font-mono">centres_administratifs</code> (Import CSV)</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Complétez les centroïdes officiels (wilayas, daïras, communes) sans aucune coordonnée inventée, via OpenStreetMap ou GADM.
                </p>
              </div>
              <span className="px-2.5 py-1 bg-slate-100 text-slate-700 rounded-md font-mono text-[11px] font-semibold self-start">
                {adminCentersCount} centre(s) CSV actif(s)
              </span>
            </div>

            <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-[11px] text-blue-900 space-y-1.5">
              <strong className="block">Sources officielles recommandées (OpenStreetMap / GADM) &amp; Migration SQL :</strong>
              <ul className="list-disc list-inside space-y-1 text-blue-800">
                <li>
                  <strong>GADM (v4.1 Algérie) :</strong> Téléchargez le shapefile/GeoJSON <code className="font-mono">gadm41_DZA</code> (niveaux 1 Wilaya, 2 Daïra, 3 Commune) et exportez les centroïdes des contours.
                </li>
                <li>
                  <strong>OpenStreetMap (Overpass Turbo / Nominatim) :</strong> Extrayez les nœuds <code className="font-mono">boundary=administrative</code> (<code className="font-mono">admin_level=4,6,8</code>) avec leur centre géométrique.
                </li>
                <li>
                  <strong>Migration Supabase :</strong> Exécutez le script <code className="font-mono">src/db/gps_precision_migration.sql</code> dans l'éditeur SQL Supabase pour créer la table <code className="font-mono">centres_administratifs</code> et les 5 colonnes GPS sur <code className="font-mono">employes</code>.
                </li>
              </ul>
            </div>

            {adminCsvFeedback && (
              <div
                className={`p-3 rounded-lg border font-medium flex items-center gap-2 ${
                  adminCsvFeedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {adminCsvFeedback.type === 'success' ? (
                  <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                )}
                <span>{adminCsvFeedback.message}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() =>
                  downloadFile(
                    'type,nom,wilaya,latitude,longitude\n',
                    'modele_centres_administratifs.csv',
                    'text/csv;charset=utf-8;'
                  )
                }
                className="px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-slate-500" />
                <span>Télécharger gabarit CSV</span>
              </button>

              <label className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg font-semibold flex items-center gap-1.5 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>Importer fichier CSV (OSM / GADM)</span>
                <input
                  type="file"
                  accept=".csv,.txt"
                  onChange={handleImportAdminCentersCsv}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-4 text-xs">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-emerald-600" />
                  <span>Cahier des Charges Intégré aux Données (v{CAHIER_DES_CHARGES_DATA.version})</span>
                </h3>
                <p className="text-slate-500">
                  Référentiel fonctionnel, schémas PostgreSQL/Supabase, règles GPS et exigences métier intégrés dans <span className="font-mono text-slate-700">StorageService</span> et prêts pour GitHub (<span className="font-mono text-slate-700">CAHIER_DES_CHARGES.md</span>).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowCahierPreview(!showCahierPreview)}
                  className="px-3 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg text-xs font-semibold cursor-pointer"
                >
                  {showCahierPreview ? 'Masquer aperçu' : 'Consulter en ligne'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const synced = StorageService.saveCahierDesCharges(CAHIER_DES_CHARGES_DATA);
                    onLogAudit('SYNC_CAHIER_DES_CHARGES', 'Données', `Cahier des Charges v${synced.version} synchronisé aux données locales (IndexedDB/localStorage).`);
                    setCahierSyncFeedback(`Cahier des Charges v${synced.version} synchronisé dans les données locales (${new Date().toLocaleTimeString('fr-FR')}).`);
                    setTimeout(() => setCahierSyncFeedback(null), 4000);
                  }}
                  className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Synchroniser données</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const payload = StorageService.getCahierDesCharges();
                    downloadFile(JSON.stringify(payload, null, 2), 'CAHIER_DES_CHARGES_TransportOptim.json', 'application/json;charset=utf-8;');
                    onLogAudit('EXPORT_CAHIER_JSON', 'Documentation', 'Export JSON structuré du Cahier des Charges.');
                  }}
                  className="px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Exporter Données (.json)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    downloadFile(CAHIER_DES_CHARGES_DATA.markdownComplet, 'CAHIER_DES_CHARGES_TransportOptim.md', 'text/markdown;charset=utf-8;');
                    onLogAudit('EXPORT_CAHIER_DES_CHARGES', 'Documentation', 'Téléchargement du Cahier des Charges (CAHIER_DES_CHARGES.md)');
                  }}
                  className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Télécharger (.md)</span>
                </button>
              </div>
            </div>

            {cahierSyncFeedback && (
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg font-semibold flex items-center gap-2">
                <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{cahierSyncFeedback}</span>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                <span className="text-[11px] text-slate-500 block">Wilayas couvertes</span>
                <strong className="text-slate-900 font-mono">{CAHIER_DES_CHARGES_DATA.wilayasCouvertes.length} wilayas</strong>
              </div>
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                <span className="text-[11px] text-slate-500 block">Tables Supabase</span>
                <strong className="text-slate-900 font-mono">{CAHIER_DES_CHARGES_DATA.tablesSupabase.length} tables</strong>
              </div>
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                <span className="text-[11px] text-slate-500 block">Stratégies VRP</span>
                <strong className="text-slate-900 font-mono">{CAHIER_DES_CHARGES_DATA.algorithmesOptimisation.strategies.length} stratégies</strong>
              </div>
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                <span className="text-[11px] text-slate-500 block">Exigences tracées</span>
                <strong className="text-slate-900 font-mono">{CAHIER_DES_CHARGES_DATA.exigences.length} blocs EF/ENF</strong>
              </div>
            </div>

            {showCahierPreview && (
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {CAHIER_DES_CHARGES_DATA.exigences.map((ex) => (
                    <div key={ex.code} className="p-2.5 bg-slate-50 rounded-lg border border-slate-200 flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono font-bold text-blue-700">{ex.code}</span>
                        <span className="text-slate-400 mx-1.5">·</span>
                        <strong className="text-slate-900">{ex.titre}</strong>
                        <p className="text-[11px] text-slate-600 mt-0.5">{ex.description}</p>
                      </div>
                      <span className="px-1.5 py-0.5 bg-emerald-100 text-emerald-800 rounded text-[10px] font-bold uppercase shrink-0">
                        Implémenté
                      </span>
                    </div>
                  ))}
                </div>
                <pre className="p-4 bg-slate-900 text-slate-100 rounded-lg font-mono text-[11px] leading-relaxed max-h-80 overflow-y-auto whitespace-pre-wrap border border-slate-800">
                  {CAHIER_DES_CHARGES_DATA.markdownComplet}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Immutable Audit Log (EF-14, ENF-05) */}
      {activeTab === 'audit' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <FileText className="w-4 h-4 text-blue-600" />
                <span>Journal d Audit Immuable (EF-14)</span>
              </h3>
              <p className="text-xs text-slate-500">
                Traçabilité des opérations sensibles: connexions, imports, calculs, modifications et validations.
              </p>
            </div>

            <button
              onClick={handleExportAuditCsv}
              className="px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 shadow-sm"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />
              <span>Exporter Journal CSV</span>
            </button>
          </div>

          <div className="overflow-x-auto border border-slate-100 rounded-lg">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
                <tr>
                  <th className="p-3">Horodatage</th>
                  <th className="p-3">Utilisateur</th>
                  <th className="p-3">Rôle</th>
                  <th className="p-3">Action</th>
                  <th className="p-3">Objet</th>
                  <th className="p-3">Détails de l action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                {auditLogs.map((log, idx) => (
                  <tr key={`${log.id}-${log.timestamp}-${idx}`} className="hover:bg-slate-50">
                    <td className="p-3 text-slate-500">{new Date(log.timestamp).toLocaleString('fr-FR')}</td>
                    <td className="p-3 font-sans font-medium text-slate-900">{log.utilisateur}</td>
                    <td className="p-3">
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase bg-slate-100 text-slate-700 font-sans">
                        {log.role}
                      </span>
                    </td>
                    <td className="p-3 font-bold text-blue-700">{log.action}</td>
                    <td className="p-3 text-slate-800 font-sans">{log.objet}</td>
                    <td className="p-3 text-slate-600 font-sans max-w-md">{log.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: Algerian Data Privacy Law 18-07 Compliance (§9) */}
      {activeTab === 'conformite_1807' && (
        <div className="bg-white rounded-xl p-6 border border-slate-200 shadow-sm space-y-5 text-xs">
          <div className="flex items-center gap-3 pb-3 border-b border-slate-200">
            <div className="w-9 h-9 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Protection des Données Personnelles (Loi Algérienne n° 18-07)
              </h3>
              <p className="text-xs text-slate-500">
                Cadre de conformité pour le traitement des adresses, positions GPS et téléphones des salariés
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
              <strong className="block text-slate-900 font-semibold">1. Finalité Unique & Minimisation (§9)</strong>
              <p className="text-slate-600 leading-relaxed">
                Les coordonnées géographiques collectées sont réservées exclusivement à l organisation et l optimisation du transport des salariés vers le site sidérurgique Tosyali Bethioua.
              </p>
            </div>

            <div className="p-4 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
              <strong className="block text-slate-900 font-semibold">2. Consentement Explicite & Traçabilité</strong>
              <p className="text-slate-600 leading-relaxed">
                Chaque enregistrement sur le portail public requiert le consentement formel du salarié. L horodatage et la version des conditions sont archivés.
              </p>
            </div>

            <div className="p-4 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
              <strong className="block text-slate-900 font-semibold">3. Cloisonnement par Rôle (RBAC)</strong>
              <p className="text-slate-600 leading-relaxed">
                Les utilisateurs avec le rôle « Lecteur » ont accès aux arrêts de rassemblement mais ne voient pas les coordonnées privées exactes des domiciles.
              </p>
            </div>

            <div className="p-4 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
              <strong className="block text-slate-900 font-semibold">4. Droit à la Rectification et Purge</strong>
              <p className="text-slate-600 leading-relaxed">
                Les salariés peuvent modifier ou supprimer leur position à tout moment. Les données des collaborateurs sortants sont purgées ou anonymisées sous 30 jours (Loi 18-07).
              </p>
            </div>
          </div>

          {/* Automated 30-Day Retention & Anonymization Engine (Loi 18-07) */}
          <div className="p-4 bg-emerald-50 rounded-xl border border-emerald-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="font-bold text-emerald-900 text-xs">
                  Module Automatisé de Rétention & Anonymisation (Loi 18-07)
                </h4>
                <p className="text-[11px] text-emerald-700 mt-0.5">
                  Anonymise automatiquement les adresses de domicile, numéros de téléphone et positions GPS des collaborateurs inactifs/sortants depuis plus de 30 jours.
                </p>
              </div>

              <button
                type="button"
                onClick={handleRunRetentionAudit}
                className="px-3.5 py-2 bg-emerald-700 hover:bg-emerald-600 text-white font-bold rounded-lg shadow-sm transition-colors shrink-0"
              >
                Exécuter l'audit de rétention (30 jours)
              </button>
            </div>

            {retentionAuditResult && (
              <div className="bg-white p-3 rounded-lg border border-emerald-200 space-y-2 text-xs">
                <div className="font-bold text-slate-900">
                  Résultat de l'audit de rétention : vérifié {retentionAuditResult.audit.totalChecked} employé(s) ·{' '}
                  <span className="text-emerald-700">{retentionAuditResult.audit.anonymizedCount} dossier(s) anonymisé(s)</span>
                </div>
                {retentionAuditResult.audit.details.length > 0 ? (
                  <ul className="list-disc list-inside space-y-1 text-slate-600 text-[11px] max-h-32 overflow-y-auto">
                    {retentionAuditResult.audit.details.map((d, i) => (
                      <li key={i}>{d}</li>
                    ))}
                  </ul>
                ) : (
                  <div className="text-slate-500 text-[11px]">Aucun dossier sortant &gt; 30 jours trouvé à anonymiser.</div>
                )}
              </div>
            )}
          </div>

          {/* BLOC 5: Durée de conservation des plannings réels (affichée « à définir » tant que non renseignée) */}
          <div
            className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3"
            data-testid="real-planning-retention-panel"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h4 className="font-bold text-slate-900 text-xs">
                  {tr(
                    'Durée de conservation des plannings réels importés (fichiers & lignes)',
                    'Retention duration for imported real plannings (files & rows)'
                  )}
                </h4>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  {tr(
                    'Aucune valeur par défaut silencieuse n’est imposée : la durée reste « à définir » tant qu’elle n’est pas fixée explicitement par un administrateur.',
                    'No silent default is applied: retention stays "to be defined" until explicitly configured by an administrator.'
                  )}
                </p>
              </div>
              <span
                data-testid="real-planning-retention-badge"
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold whitespace-nowrap ${
                  realPlanningRetentionMonths !== null
                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                    : 'bg-amber-100 text-amber-900 border border-amber-300'
                }`}
              >
                {realPlanningRetentionMonths !== null
                  ? tr(`${realPlanningRetentionMonths} mois`, `${realPlanningRetentionMonths} months`)
                  : tr('à définir', 'to be defined')}
              </span>
            </div>

            {role === 'admin' && (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={retentionInput}
                  onChange={(e) => setRetentionInput(e.target.value)}
                  placeholder={tr('Ex. 12 (mois)', 'e.g. 12 (months)')}
                  className="w-40 px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-900"
                />
                <button
                  type="button"
                  disabled={isSavingRetention}
                  onClick={() => void handleSaveRealPlanningRetention(false)}
                  className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white font-semibold rounded-lg cursor-pointer"
                >
                  {tr('Enregistrer la durée', 'Save duration')}
                </button>
                {realPlanningRetentionMonths !== null && (
                  <button
                    type="button"
                    disabled={isSavingRetention}
                    onClick={() => void handleSaveRealPlanningRetention(true)}
                    className="px-3 py-1.5 border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold rounded-lg cursor-pointer"
                  >
                    {tr('Remettre « à définir »', 'Reset to "to be defined"')}
                  </button>
                )}
              </div>
            )}

            {retentionSaveFeedback && (
              <div className="text-[11px] font-semibold text-slate-700">{retentionSaveFeedback}</div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: Offline Queue & Sync Manager (EF-121 to EF-128) */}
      {activeTab === 'synchro_hors_ligne' && (() => {
        const conflictItems = offlineQueue.filter((item) => item.statut === 'conflit');
        const errorItems = offlineQueue.filter((item) => item.statut === 'erreur');
        return (
          <div className="bg-white rounded-xl p-6 border border-slate-200 shadow-sm space-y-5 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Wifi className="w-4 h-4 text-emerald-600" />
                  <span>Gestionnaire de Synchronisation Différée (EF-125)</span>
                </h3>
                <p className="text-xs text-slate-500">
                  File d'attente locale horodatée, versionnée et idempotente. Rejeu FIFO garanti à la reconnexion sans doublon ni écrasement silencieux.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {conflictItems.length > 0 && onOpenConflictModal && (
                  <button
                    type="button"
                    onClick={onOpenConflictModal}
                    className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-semibold cursor-pointer"
                  >
                    Arbitrer conflits ({conflictItems.length})
                  </button>
                )}
                {offlineQueue.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearQueue}
                    className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md cursor-pointer"
                  >
                    Vider la file
                  </button>
                )}
                <button
                  type="button"
                  onClick={onForceSync}
                  className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>Synchroniser maintenant</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-slate-500 block">État global :</span>
                <strong
                  className={`text-sm font-bold uppercase ${
                    syncStatus === 'synchronise'
                      ? 'text-emerald-700'
                      : syncStatus === 'en_attente'
                      ? 'text-amber-700'
                      : 'text-rose-700'
                  }`}
                >
                  {syncStatus === 'synchronise'
                    ? 'Synchronisé'
                    : syncStatus === 'en_attente'
                    ? `En attente (${offlineQueue.length})`
                    : syncStatus === 'conflit'
                    ? `Conflit (${conflictItems.length})`
                    : 'Erreur'}
                </strong>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-slate-500 block">Opérations en attente :</span>
                <strong className="text-lg font-bold text-slate-900 font-mono">
                  {offlineQueue.length}
                </strong>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-slate-500 block">Dernière synchronisation :</span>
                <strong className="text-slate-800 font-mono">
                  {lastSyncedAt ? lastSyncedAt.toLocaleTimeString('fr-FR') : 'En attente'}
                </strong>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200">
                <span className="text-slate-500 block">Conflits / Erreurs :</span>
                <strong className={conflictItems.length + errorItems.length > 0 ? 'text-rose-700' : 'text-emerald-700'}>
                  {conflictItems.length > 0
                    ? `${conflictItems.length} conflit(s) à arbitrer`
                    : errorItems.length > 0
                    ? `${errorItems.length} erreur(s)`
                    : 'Aucun conflit détecté'}
                </strong>
              </div>
            </div>

            {syncError && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg font-medium flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{syncError}</span>
              </div>
            )}

            {offlineQueue.length === 0 ? (
              <div className="p-6 text-center text-slate-500 bg-slate-50 rounded-lg border border-slate-100">
                ✓ Toutes les opérations locales ont été synchronisées avec Supabase sans doublon.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                {offlineQueue.map((item) => (
                  <div key={item.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded font-mono text-[10px] font-bold">
                          v{item.version}
                        </span>
                        <span className="font-bold text-slate-900 uppercase">{item.type}</span>
                        {item.entityLabel && (
                          <span className="text-slate-700 font-medium">— {item.entityLabel}</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {new Date(item.timestamp).toLocaleString('fr-FR')} · clé: {item.idempotencyKey}
                      </div>
                      {item.errorMessage && (
                        <div className="text-[11px] text-rose-700 font-medium">{item.errorMessage}</div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {item.statut === 'conflit' && onResolveConflict ? (
                        <>
                          <button
                            type="button"
                            onClick={() => void onResolveConflict(item.id, 'keep_local')}
                            className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-[11px] font-semibold cursor-pointer"
                          >
                            Garder ma version
                          </button>
                          <button
                            type="button"
                            onClick={() => void onResolveConflict(item.id, 'keep_server')}
                            className="px-2.5 py-1 bg-slate-800 hover:bg-slate-900 text-white rounded text-[11px] font-semibold cursor-pointer"
                          >
                            Garder la version serveur
                          </button>
                        </>
                      ) : (
                        <span
                          className={`px-2 py-0.5 text-[10px] font-bold rounded ${
                            item.statut === 'erreur'
                              ? 'bg-rose-100 text-rose-800'
                              : item.statut === 'conflit'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {item.statut === 'erreur'
                            ? 'Erreur'
                            : item.statut === 'conflit'
                            ? 'Conflit'
                            : 'En attente'}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {/* USER EDIT / CREATE MODAL */}
      {isUserModalOpen && editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl max-w-lg w-full p-6 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-blue-100 flex items-center justify-center text-blue-700 font-bold">
                  <UserPlus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {editingUser.nom ? `Modifier le compte: ${editingUser.nom}` : 'Créer un nouvel utilisateur'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Configuration des identifiants et attribution du niveau de droits (RBAC)
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsUserModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {userModalError && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs font-medium flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{userModalError}</span>
              </div>
            )}

            <form onSubmit={handleSaveUser} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-700 font-semibold mb-1">Nom et Prénom *</label>
                <input
                  type="text"
                  required
                  value={editingUser.nom}
                  onChange={(e) => setEditingUser({ ...editingUser, nom: e.target.value })}
                  placeholder="ex: Ahmed Benali"
                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-medium focus:bg-white focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Adresse E-mail professionnelle *</label>
                  <input
                    type="email"
                    required
                    value={editingUser.email}
                    onChange={(e) => setEditingUser({ ...editingUser, email: e.target.value })}
                    placeholder="a.benali@tosyali-algerie.com"
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Numéro de Téléphone</label>
                  <input
                    type="tel"
                    value={editingUser.telephone || ''}
                    onChange={(e) => setEditingUser({ ...editingUser, telephone: e.target.value })}
                    placeholder="+213 550 00 00 00"
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded font-mono focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Département / Service</label>
                  <input
                    type="text"
                    value={editingUser.service}
                    onChange={(e) => setEditingUser({ ...editingUser, service: e.target.value })}
                    placeholder="Direction Logistique, RH, DRI..."
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Statut du Compte</label>
                  <select
                    value={editingUser.statut}
                    onChange={(e) => setEditingUser({ ...editingUser, statut: e.target.value as any })}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded"
                  >
                    <option value="actif">Actif (Accès autorisé)</option>
                    <option value="inactif">Inactif (Accès révoqué)</option>
                  </select>
                </div>
              </div>

              {/* Password definition / reset */}
              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">
                    {isCreatingNewUser ? 'Mot de passe * (min. 6 car.)' : 'Nouveau mot de passe (optionnel)'}
                  </label>
                  <input
                    type="password"
                    required={isCreatingNewUser}
                    minLength={isCreatingNewUser ? 6 : undefined}
                    value={userPasswordInput}
                    onChange={(e) => setUserPasswordInput(e.target.value)}
                    placeholder={isCreatingNewUser ? 'Définir le mot de passe' : 'Laisser vide pour conserver'}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">
                    Confirmer le mot de passe {isCreatingNewUser ? '*' : ''}
                  </label>
                  <input
                    type="password"
                    required={isCreatingNewUser || userPasswordInput.length > 0}
                    value={userPasswordConfirm}
                    onChange={(e) => setUserPasswordConfirm(e.target.value)}
                    placeholder="Retaper le mot de passe"
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              {/* Role selection with full privileges description */}
              <div className="space-y-2 pt-1 border-t border-slate-100">
                <label className="block text-slate-800 font-semibold">Niveau de Droits (Rôle) *</label>

                <div className="space-y-2">
                  {/* Option Admin */}
                  <label
                    className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                      editingUser.role === 'admin'
                        ? 'bg-rose-50/70 border-rose-300 ring-1 ring-rose-400'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="userRole"
                      value="admin"
                      checked={editingUser.role === 'admin'}
                      onChange={() => setEditingUser({ ...editingUser, role: 'admin' })}
                      className="mt-0.5 text-rose-600 focus:ring-rose-500"
                    />
                    <div>
                      <div className="flex items-center gap-1.5 font-bold text-slate-900">
                        <Shield className="w-3.5 h-3.5 text-rose-600" />
                        <span>Administrateur</span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Privilèges complets : gestion des utilisateurs, base Supabase, création/modification/suppression des données collaborateurs et arrêts, journal d'audit.
                      </p>
                    </div>
                  </label>

                  {/* Option Planificateur */}
                  <label
                    className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                      editingUser.role === 'planificateur'
                        ? 'bg-blue-50/70 border-blue-300 ring-1 ring-blue-400'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="userRole"
                      value="planificateur"
                      checked={editingUser.role === 'planificateur'}
                      onChange={() => setEditingUser({ ...editingUser, role: 'planificateur' })}
                      className="mt-0.5 text-blue-600 focus:ring-blue-500"
                    />
                    <div>
                      <div className="flex items-center gap-1.5 font-bold text-slate-900">
                        <RotateCw className="w-3.5 h-3.5 text-blue-600" />
                        <span>Planificateur</span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Opérationnel : calcul et optimisation des circuits de bus, plannings de shift 3×8, examen et validation des positions GPS géolocalisées.
                      </p>
                    </div>
                  </label>

                  {/* Option Lecteur */}
                  <label
                    className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                      editingUser.role === 'lecteur'
                        ? 'bg-slate-100 border-slate-400 ring-1 ring-slate-400'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="userRole"
                      value="lecteur"
                      checked={editingUser.role === 'lecteur'}
                      onChange={() => setEditingUser({ ...editingUser, role: 'lecteur' })}
                      className="mt-0.5 text-slate-600 focus:ring-slate-500"
                    />
                    <div>
                      <div className="flex items-center gap-1.5 font-bold text-slate-900">
                        <Users className="w-3.5 h-3.5 text-slate-600" />
                        <span>Lecteur</span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Lecture seule : consultation du tableau de bord, suivi des circuits de bus, consultation cartographique et export des statistiques.
                      </p>
                    </div>
                  </label>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsUserModalOpen(false)}
                  className="px-3.5 py-1.5 border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-slate-900 text-white rounded-lg font-semibold hover:bg-slate-800"
                >
                  Enregistrer l'utilisateur
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* In-app Deletion Confirmation Modal for Users (Iframe Safe) */}
      {deleteUserModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-5 shadow-2xl border border-slate-200">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900">
                  Supprimer ce compte utilisateur ?
                </h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Confirmez-vous la suppression définitive du compte de <strong>{deleteUserModal.nom}</strong> ({deleteUserModal.email}) ?
                </p>
              </div>
            </div>

            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800 space-y-1">
              <div className="font-semibold flex items-center gap-1.5 text-amber-900">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>Suppression immédiate dans Supabase</span>
              </div>
              <p className="text-[11px] text-amber-700">
                L utilisateur n aura plus accès à la plateforme et la suppression est irréversible.
              </p>
            </div>

            {deleteUserError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-700 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{deleteUserError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteUserModal(null)}
                disabled={isDeletingUser}
                className="px-4 py-2 border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteUser}
                disabled={isDeletingUser}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold rounded-lg shadow-sm transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isDeletingUser ? (
                  <>
                    <RotateCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Suppression...</span>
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
    </div>
  );
};
