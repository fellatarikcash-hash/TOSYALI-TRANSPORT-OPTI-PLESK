import React, { useState, useEffect } from 'react';
import { AuthSession, UserRole } from '../types';
import { isTabAllowedForRole } from '../lib/auth';
import { useI18n, getLocalizedRoleLabel } from '../lib/i18n';
import {
  Bus,
  LayoutDashboard,
  Route,
  CalendarClock,
  TrendingUp,
  MapPin,
  Users,
  Crosshair,
  BusFront,
  BarChart3,
  Settings,
  Smartphone,
  ArrowLeft,
  KeyRound,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  X,
  Wifi,
  WifiOff,
  RotateCw,
  Download,
  CheckCircle2,
  AlertTriangle,
  CalendarCheck2,
  Loader2,
  QrCode,
} from 'lucide-react';
import { ActiveImportSyncIndicator, GlobalSyncStatus } from '../types';

export interface SidebarNavProps {
  currentTab: string;
  onTabChange: (tab: string) => void;
  role: UserRole;
  authSession: AuthSession;
  onLogout: () => void;
  onOpenChangePassword?: () => void;
  pendingSyncCount?: number;
  conflictCount?: number;
  syncStatus?: GlobalSyncStatus;
  syncErrorMessage?: string | null;
  activeImportSync?: ActiveImportSyncIndicator | null;
  onForceSync?: () => void;
  onOpenConflicts?: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onOpenMobile: () => void;
  onOpenPublicQr?: () => void;
}

interface NavItemDef {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  group: 'overview' | 'operations' | 'data' | 'admin';
}

function useNavItems(role: UserRole) {
  const { tr } = useI18n();

  const allItems: NavItemDef[] = [
    {
      id: 'dashboard',
      label: tr('Tableau de bord', 'Dashboard'),
      icon: LayoutDashboard,
      group: 'overview',
    },
    {
      id: 'statistiques',
      label: tr('Statistiques', 'Statistics'),
      icon: BarChart3,
      group: 'overview',
    },
    {
      id: 'optimisation',
      label: tr('Lignes & Optimisation', 'Routes & Optimization'),
      icon: Route,
      group: 'operations',
    },
    {
      id: 'planning',
      label: tr('Planning 3×8', '3×8 Shifts'),
      icon: CalendarClock,
      group: 'operations',
    },
    {
      id: 'analyse_planning_reel',
      label: tr('Analyse selon planning réel', 'Real planning analysis'),
      icon: CalendarCheck2,
      group: 'operations',
    },
    {
      id: 'projection',
      label: tr('Projection mensuelle', 'Monthly Projection'),
      icon: TrendingUp,
      group: 'operations',
    },
    {
      id: 'reperes',
      label: tr('Repères & Regroupement', 'Stops & Clustering'),
      icon: MapPin,
      group: 'operations',
    },
    {
      id: 'employes',
      label: tr('Employés', 'Employees'),
      icon: Users,
      group: 'data',
    },
    {
      id: 'analyse_gps',
      label: tr('Analyse GPS', 'GPS Quality'),
      icon: Crosshair,
      group: 'data',
    },
    {
      id: 'vehicules',
      label: tr('Flotte', 'Fleet'),
      icon: BusFront,
      group: 'data',
    },
    {
      id: 'parametres',
      label: tr('Paramètres & Audit', 'Settings & Audit'),
      icon: Settings,
      group: 'admin',
    },
  ];

  const allowed = allItems.filter((item) => isTabAllowedForRole(item.id, role));

  const rawGroups: Array<{ key: NavItemDef['group']; label: string; items: NavItemDef[] }> = [
    {
      key: 'overview',
      label: tr('Pilotage', 'Overview'),
      items: allowed.filter((i) => i.group === 'overview'),
    },
    {
      key: 'operations',
      label: tr('Exploitation', 'Operations'),
      items: allowed.filter((i) => i.group === 'operations'),
    },
    {
      key: 'data',
      label: tr('Données & Flotte', 'Data & Fleet'),
      items: allowed.filter((i) => i.group === 'data'),
    },
    {
      key: 'admin',
      label: tr('Administration', 'Administration'),
      items: allowed.filter((i) => i.group === 'admin'),
    },
  ];
  const groups = rawGroups.filter((g) => g.items.length > 0);

  return { allowed, groups };
}

export const Sidebar: React.FC<
  Pick<
    SidebarNavProps,
    | 'currentTab'
    | 'onTabChange'
    | 'role'
    | 'authSession'
    | 'onLogout'
    | 'onOpenChangePassword'
    | 'collapsed'
    | 'onToggleCollapse'
    | 'mobileOpen'
    | 'onCloseMobile'
  >
> = ({
  currentTab,
  onTabChange,
  role,
  authSession,
  onLogout,
  onOpenChangePassword,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}) => {
  const { appLang, tr } = useI18n();
  const { groups } = useNavItems(role);

  const handleSelectTab = (tabId: string) => {
    onTabChange(tabId);
    onCloseMobile();
  };

  const renderSidebarContent = (isCompact: boolean) => (
    <div className="flex flex-col h-full bg-slate-900 text-slate-100 border-r border-slate-800 select-none">
      {/* Brand Header */}
      <div
        className={`h-14 flex items-center border-b border-slate-800 shrink-0 ${
          isCompact ? 'justify-center px-2' : 'justify-between px-4'
        }`}
      >
        <button
          type="button"
          onClick={() => handleSelectTab('dashboard')}
          className="flex items-center gap-2.5 min-w-0 group focus:outline-none cursor-pointer"
          title="TransportOptim"
        >
          <div className="w-8 h-8 rounded-lg bg-rose-600 flex items-center justify-center text-white group-hover:bg-rose-500 transition-colors shrink-0">
            <Bus className="w-4 h-4" />
          </div>
          {!isCompact && (
            <div className="text-left min-w-0">
              <span className="text-sm font-bold tracking-tight text-white block leading-none whitespace-nowrap">
                TransportOptim
              </span>
              <span className="text-[11px] text-slate-400 font-medium block mt-0.5 truncate">
                {tr('Tosyali · Bethioua', 'Tosyali · Bethioua')}
              </span>
            </div>
          )}
        </button>

        {/* Collapse button on desktop (only shown when expanded) */}
        {!isCompact && (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={tr('Réduire la barre latérale', 'Collapse sidebar')}
            title={tr('Réduire la barre latérale', 'Collapse sidebar')}
            className="hidden lg:flex items-center justify-center p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        )}

        {/* Close button on mobile drawer */}
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label={tr('Fermer le menu', 'Close menu')}
          className="lg:hidden flex items-center justify-center p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Expand button when collapsed on desktop */}
      {isCompact && (
        <div className="hidden lg:flex justify-center py-2 border-b border-slate-800/70">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={tr('Déployer la barre latérale', 'Expand sidebar')}
            title={tr('Déployer la barre latérale', 'Expand sidebar')}
            className="p-2 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Vertical Page Navigation */}
      <nav
        aria-label={tr('Navigation principale', 'Main navigation')}
        className={`flex-1 overflow-y-auto py-4 space-y-5 [scrollbar-width:thin] ${
          isCompact ? 'px-2' : 'px-3'
        }`}
      >
        {groups.map((group) => (
          <div key={group.key} className="space-y-1">
            {!isCompact && (
              <div className="px-2.5 pb-1 text-[11px] font-semibold text-slate-400 tracking-normal">
                {group.label}
              </div>
            )}
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = currentTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectTab(item.id)}
                  title={isCompact ? item.label : undefined}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full flex items-center rounded-lg text-[13px] transition-colors cursor-pointer ${
                    isCompact
                      ? 'justify-center p-2.5'
                      : 'gap-2.5 px-2.5 py-2 text-left'
                  } ${
                    isActive
                      ? 'bg-slate-800 text-white font-semibold ring-1 ring-slate-700/80'
                      : 'text-slate-300 font-medium hover:text-white hover:bg-slate-800/60'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive ? 'text-rose-400' : 'text-slate-400'
                    }`}
                  />
                  {!isCompact && (
                    <span className="truncate whitespace-nowrap">{item.label}</span>
                  )}
                </button>
              );
            })}
          </div>
        ))}

        {/* Public Portal quick link */}
        <div className="pt-3 border-t border-slate-800/80 space-y-1">
          {!isCompact && (
            <div className="px-2.5 pb-1 text-[11px] font-semibold text-slate-400">
              {tr('Accès Employés', 'Employee Access')}
            </div>
          )}
          <button
            type="button"
            onClick={() =>
              handleSelectTab(
                currentTab === 'collecte_publique' ? 'dashboard' : 'collecte_publique'
              )
            }
            title={
              isCompact
                ? currentTab === 'collecte_publique'
                  ? tr('Retour Gestion', 'Back to Admin')
                  : tr('Portail Public', 'Public Portal')
                : undefined
            }
            className={`w-full flex items-center rounded-lg text-[13px] font-medium transition-colors cursor-pointer ${
              isCompact ? 'justify-center p-2.5' : 'gap-2.5 px-2.5 py-2 text-left'
            } ${
              currentTab === 'collecte_publique'
                ? 'bg-rose-600 text-white font-semibold'
                : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
            }`}
          >
            {currentTab === 'collecte_publique' ? (
              <>
                <ArrowLeft className="w-4 h-4 shrink-0" />
                {!isCompact && (
                  <span className="truncate whitespace-nowrap">
                    {tr('Retour Gestion', 'Back to Admin')}
                  </span>
                )}
              </>
            ) : (
              <>
                <Smartphone className="w-4 h-4 shrink-0 text-rose-400" />
                {!isCompact && (
                  <span className="truncate whitespace-nowrap">
                    {tr('Portail Public', 'Public Portal')}
                  </span>
                )}
              </>
            )}
          </button>
        </div>
      </nav>

      {/* Authenticated User Profile & Account Actions Footer */}
      <div
        className={`border-t border-slate-800 bg-slate-950/40 shrink-0 ${
          isCompact ? 'p-2 flex flex-col items-center gap-1.5' : 'p-3 space-y-2.5'
        }`}
      >
        {!isCompact && (
          <div className="px-1 min-w-0">
            <div className="text-xs font-semibold text-white truncate leading-tight">
              {authSession.nom}
            </div>
            <div className="text-[11px] text-slate-400 truncate mt-0.5">
              {getLocalizedRoleLabel(authSession.role, appLang)}
            </div>
          </div>
        )}

        <div
          className={`flex items-center ${
            isCompact ? 'flex-col gap-1.5 w-full' : 'gap-2'
          }`}
        >
          {onOpenChangePassword && (
            <button
              type="button"
              onClick={onOpenChangePassword}
              aria-label={tr('Modifier mon mot de passe', 'Change my password')}
              title={tr('Modifier mon mot de passe', 'Change my password')}
              className={`flex items-center justify-center rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 transition-colors cursor-pointer ${
                isCompact ? 'w-10 h-9' : 'p-2 shrink-0'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onLogout}
            aria-label={tr('Déconnexion', 'Sign Out')}
            title={tr('Se déconnecter de l’Espace Gestion', 'Sign out of Management Workspace')}
            className={`flex items-center justify-center gap-1.5 rounded-md bg-rose-600/20 hover:bg-rose-600 text-rose-200 hover:text-white border border-rose-500/40 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              isCompact ? 'w-10 h-9' : 'flex-1 py-2 px-3'
            }`}
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            {!isCompact && <span>{tr('Déconnexion', 'Sign Out')}</span>}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Sticky Left Sidebar */}
      <aside
        className={`hidden lg:block sticky top-0 h-screen shrink-0 z-30 no-print transition-[width] duration-200 ${
          collapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        {renderSidebarContent(collapsed)}
      </aside>

      {/* Mobile / Tablet Slide-Over Drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex no-print" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[82vw] h-full z-10 shadow-2xl">
            {renderSidebarContent(false)}
          </aside>
        </div>
      )}
    </>
  );
};

export const WorkspaceTopBar: React.FC<
  Pick<
    SidebarNavProps,
    | 'currentTab'
    | 'onTabChange'
    | 'role'
    | 'pendingSyncCount'
    | 'conflictCount'
    | 'syncStatus'
    | 'syncErrorMessage'
    | 'activeImportSync'
    | 'onForceSync'
    | 'onOpenConflicts'
    | 'onOpenMobile'
    | 'onOpenPublicQr'
  >
> = ({
  currentTab,
  onTabChange,
  role,
  pendingSyncCount = 0,
  conflictCount = 0,
  syncStatus = 'synchronise',
  syncErrorMessage,
  activeImportSync,
  onForceSync,
  onOpenConflicts,
  onOpenMobile,
  onOpenPublicQr,
}) => {
  const { appLang, setAppLang, publicLang, setPublicLang, tr, tr3 } = useI18n();
  const { allowed } = useNavItems(role);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isInstallable, setIsInstallable] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const handleBeforeInstallPrompt = (e: any) => {
      e.preventDefault();
      setDeferredPrompt(e);
      setIsInstallable(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    };
  }, []);

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstallable(false);
      setDeferredPrompt(null);
    }
  };

  const currentTitle =
    currentTab === 'collecte_publique'
      ? tr3('Portail Public Collecte GPS', 'Public GPS Collection Portal', 'البوابة العامة لجمع الموقع')
      : allowed.find((item) => item.id === currentTab)?.label ||
        tr('Tableau de bord', 'Dashboard');

  return (
    <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-3 sm:px-6 flex items-center justify-between gap-4 no-print shrink-0">
      {/* Left: Mobile Drawer Button + Contextual Breadcrumb */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobile}
          aria-label={tr('Ouvrir le menu de navigation', 'Open navigation menu')}
          className="lg:hidden p-2 -ml-1 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2 text-xs sm:text-sm min-w-0">
          <span className="hidden sm:inline text-slate-400 font-medium whitespace-nowrap">
            TransportOptim
          </span>
          <span className="hidden sm:inline text-slate-300" aria-hidden="true">
            /
          </span>
          <span className="font-semibold text-slate-900 truncate">{currentTitle}</span>
        </div>
      </div>

      {/* Right: Sync Status Indicator (synchronisé / en attente (n) / erreur), Language Switcher, Public Portal CTA */}
      <div className="flex items-center gap-2 shrink-0">
        {activeImportSync && activeImportSync.active && activeImportSync.phase !== 'erreur' ? (
          <div
            data-testid="sync-status-indicator"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold border bg-blue-50 border-blue-200 text-blue-900 tabular-nums"
            title={activeImportSync.label}
          >
            <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
            <span className="truncate max-w-[180px]">{activeImportSync.label}</span>
            <span className="font-mono font-bold">{activeImportSync.progressPct}%</span>
          </div>
        ) : activeImportSync && activeImportSync.phase === 'erreur' ? (
          <div
            data-testid="sync-status-indicator"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold border bg-rose-50 border-rose-300 text-rose-800"
            title={activeImportSync.errorMessage || activeImportSync.label}
          >
            <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            <span>{activeImportSync.label}</span>
          </div>
        ) : conflictCount > 0 || syncStatus === 'conflit' ? (
          <button
            type="button"
            onClick={onOpenConflicts || onForceSync}
            data-testid="sync-status-indicator"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold border bg-rose-50 border-rose-300 text-rose-800 hover:bg-rose-100 cursor-pointer"
            title={tr('Conflit de synchronisation à arbitrer', 'Synchronization conflict needs resolution')}
          >
            <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            <span>
              {tr(`erreur · conflit (${conflictCount})`, `error · conflict (${conflictCount})`)}
            </span>
          </button>
        ) : syncStatus === 'erreur' ? (
          <button
            type="button"
            onClick={onForceSync}
            data-testid="sync-status-indicator"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold border bg-rose-50 border-rose-300 text-rose-800 hover:bg-rose-100 cursor-pointer"
            title={syncErrorMessage || tr('Erreur de synchronisation MySQL Plesk', 'Plesk MySQL synchronization error')}
          >
            <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            <span>{tr('erreur', 'error')}</span>
          </button>
        ) : !isOnline || pendingSyncCount > 0 || syncStatus === 'en_attente' ? (
          <button
            type="button"
            onClick={onForceSync}
            data-testid="sync-status-indicator"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold border bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100 cursor-pointer tabular-nums"
            title={
              isOnline
                ? tr('Cliquez pour synchroniser les modifications en attente', 'Click to sync pending changes')
                : tr('Mode hors ligne actif : les modifications seront rejouées à la reconnexion', 'Offline mode active: changes will replay on reconnect')
            }
          >
            {isOnline ? (
              <RotateCw className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            ) : (
              <WifiOff className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            )}
            <span>
              {tr(`en attente (${pendingSyncCount})`, `pending (${pendingSyncCount})`)}
            </span>
          </button>
        ) : (
          <div
            data-testid="sync-status-indicator"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold border bg-emerald-50 border-emerald-200 text-emerald-800"
            title={tr('Données synchronisées avec MySQL Plesk', 'Data synchronized with Plesk MySQL')}
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span className="hidden sm:inline">{tr('synchronisé', 'synced')}</span>
          </div>
        )}

        {/* Language Switcher: FR | EN on Management views, FR | EN | AR on Public Portal */}
        <div
          className="notranslate flex items-center gap-0.5 p-0.5 bg-slate-100 border border-slate-200 rounded-md"
          translate="no"
          role="group"
          aria-label={
            currentTab === 'collecte_publique'
              ? tr3('Choisir la langue', 'Choose language', 'اختر اللغة')
              : tr('Langue de l’application', 'Application language')
          }
        >
          <button
            type="button"
            onClick={() =>
              currentTab === 'collecte_publique' ? setPublicLang('fr') : setAppLang('fr')
            }
            className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors cursor-pointer ${
              (currentTab === 'collecte_publique' ? publicLang : appLang) === 'fr'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
            title="Français"
          >
            FR
          </button>
          <button
            type="button"
            onClick={() =>
              currentTab === 'collecte_publique' ? setPublicLang('en') : setAppLang('en')
            }
            className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors cursor-pointer ${
              (currentTab === 'collecte_publique' ? publicLang : appLang) === 'en'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
            title="English"
          >
            EN
          </button>
          {currentTab === 'collecte_publique' && (
            <button
              type="button"
              onClick={() => setPublicLang('ar')}
              className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors cursor-pointer ${
                publicLang === 'ar'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="العربية"
            >
              عربي
            </button>
          )}
        </div>

        {isInstallable && (
          <button
            type="button"
            onClick={handleInstallClick}
            className="flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-md bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200 transition-colors cursor-pointer"
            title={tr("Installer l'application", 'Install application')}
          >
            <Download className="w-3.5 h-3.5 text-rose-600" />
          </button>
        )}

        {onOpenPublicQr && (
          <button
            type="button"
            data-testid="btn-topbar-public-qr"
            onClick={onOpenPublicQr}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-white text-slate-800 border border-slate-300 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title={tr(
              'Code QR d’accès au Portail Public Employés',
              'QR Code for Employee Public Portal'
            )}
          >
            <QrCode className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            <span className="hidden md:inline">{tr('Code QR', 'QR Code')}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() =>
            onTabChange(currentTab === 'collecte_publique' ? 'dashboard' : 'collecte_publique')
          }
          className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            currentTab === 'collecte_publique'
              ? 'bg-rose-600 text-white hover:bg-rose-700'
              : 'bg-slate-900 text-white hover:bg-slate-800'
          }`}
        >
          {currentTab === 'collecte_publique' ? (
            <>
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">{tr('Retour Gestion', 'Back to Admin')}</span>
            </>
          ) : (
            <>
              <Smartphone className="w-3.5 h-3.5 shrink-0 text-rose-400" />
              <span className="hidden sm:inline">{tr('Portail Public', 'Public Portal')}</span>
            </>
          )}
        </button>
      </div>
    </header>
  );
};
