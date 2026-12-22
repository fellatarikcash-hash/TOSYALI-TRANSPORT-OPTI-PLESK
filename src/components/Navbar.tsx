import React, { useState, useEffect } from 'react';
import { AuthSession, UserRole } from '../types';
import { isTabAllowedForRole } from '../lib/auth';
import { useI18n, getLocalizedRoleLabel } from '../lib/i18n';
import {
  Bus,
  Wifi,
  WifiOff,
  Download,
  Smartphone,
  RotateCw,
  LogOut,
  KeyRound,
  Lock,
  ArrowLeft,
  Globe,
} from 'lucide-react';

interface NavbarProps {
  currentTab: string;
  onTabChange: (tab: string) => void;
  role: UserRole;
  authSession: AuthSession | null;
  onLogout: () => void;
  onOpenManagementLogin?: () => void;
  onOpenChangePassword?: () => void;
  pendingSyncCount?: number;
  onForceSync?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentTab,
  onTabChange,
  role,
  authSession,
  onLogout,
  onOpenManagementLogin,
  onOpenChangePassword,
  pendingSyncCount = 0,
  onForceSync,
}) => {
  const { appLang, setAppLang, publicLang, setPublicLang, tr, tr3 } = useI18n();
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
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

  // Public-only header when user is NOT authenticated (Portail Collecte GPS Employés)
  // Offers 3 language choices: Français / English / العربية
  if (!authSession) {
    return (
      <header className="sticky top-0 z-40 bg-slate-900 border-b border-slate-800 text-white shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-rose-600 flex items-center justify-center text-white shrink-0">
              <Bus className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <span className="text-base font-bold tracking-tight text-white block leading-none truncate">
                TransportOptim
              </span>
              <span className="text-[11px] text-slate-400 font-medium block mt-0.5 truncate">
                {tr3(
                  'Portail Public · Collecte GPS Employés',
                  'Public Portal · Employee GPS Collection',
                  'البوابة العامة · جمع الموقع الجغرافي للعمال'
                )}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Public 3-Language Switcher: FR / EN / AR */}
            <div
              className="notranslate flex items-center gap-0.5 p-0.5 bg-slate-800 border border-slate-700 rounded-lg"
              translate="no"
              role="group"
              aria-label={tr3('Choisir la langue', 'Choose language', 'اختر اللغة')}
            >
              <Globe className="w-3.5 h-3.5 text-slate-400 mx-1.5 hidden sm:block shrink-0" />
              <button
                type="button"
                onClick={() => setPublicLang('fr')}
                className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                  publicLang === 'fr'
                    ? 'bg-white text-slate-900'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                FR
              </button>
              <button
                type="button"
                onClick={() => setPublicLang('en')}
                className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                  publicLang === 'en'
                    ? 'bg-white text-slate-900'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => setPublicLang('ar')}
                className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                  publicLang === 'ar'
                    ? 'bg-white text-slate-900'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                عربي
              </button>
            </div>

            {isInstallable && (
              <button
                type="button"
                onClick={handleInstallClick}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-rose-400" />
                <span className="hidden sm:inline">
                  {tr3('Installer', 'Install', 'تثبيت')}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenManagementLogin}
              className="flex items-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5 text-rose-400" />
              <span className="hidden sm:inline">
                {tr3('Connexion Espace Gestion', 'Management Login', 'دخول فضاء التسيير')}
              </span>
              <span className="sm:hidden">
                {tr3('Gestion', 'Admin', 'التسيير')}
              </span>
            </button>
          </div>
        </div>
      </header>
    );
  }

  const allNavItems = [
    { id: 'dashboard', label: tr('Tableau de bord', 'Dashboard') },
    { id: 'optimisation', label: tr('Lignes & Optimisation', 'Routes & Optimization') },
    { id: 'planning', label: tr('Planning 3×8', '3×8 Shifts') },
    { id: 'analyse_planning_reel', label: tr('Analyse selon planning réel', 'Real planning analysis') },
    { id: 'projection', label: tr('Projection mensuelle', 'Monthly Projection') },
    { id: 'reperes', label: tr('Repères & Regroupement', 'Stops & Clustering') },
    { id: 'employes', label: tr('Employés', 'Employees') },
    { id: 'analyse_gps', label: tr('Analyse GPS', 'GPS Quality') },
    { id: 'vehicules', label: tr('Flotte', 'Fleet') },
    { id: 'statistiques', label: tr('Statistiques', 'Statistics') },
    { id: 'parametres', label: tr('Paramètres & Audit', 'Settings & Audit') },
  ];

  const navItems = allNavItems.filter((item) => isTabAllowedForRole(item.id, role));

  return (
    <header className="sticky top-0 z-40 bg-slate-900 border-b border-slate-800 text-white shadow-sm">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between gap-2 sm:gap-3 h-16">
          {/* Zone 1: Brand wordmark */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onTabChange('dashboard')}
              className="flex items-center gap-2 sm:gap-2.5 text-left group focus:outline-none cursor-pointer"
            >
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-rose-600 flex items-center justify-center text-white font-bold group-hover:bg-rose-500 transition-colors shrink-0">
                <Bus className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <div className="whitespace-nowrap">
                <span className="text-sm sm:text-base font-bold tracking-tight text-white block leading-none">
                  TransportOptim
                </span>
                <span className="hidden 2xl:block text-[11px] text-slate-400 font-medium mt-0.5">
                  {tr('Tosyali Algérie · Bethioua', 'Tosyali Algeria · Bethioua')}
                </span>
              </div>
            </button>
          </div>

          {/* Zone 2: Navigation Links filtered by authenticated role */}
          <nav className="hidden xl:flex items-center gap-0.5 overflow-x-auto py-1 min-w-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {navItems.map((item) => {
              const isActive = currentTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onTabChange(item.id)}
                  className={`px-2 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-slate-800 text-rose-400 font-semibold'
                      : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Language Switcher (FR/EN), Session identity, Public portal switch, Sync, Logout */}
          <div className="flex items-center gap-1.5 shrink-0">
            {/* Offline / Sync indicator */}
            {(!isOnline || pendingSyncCount > 0) && (
              <div
                className="flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-medium border bg-amber-950/50 border-amber-800/60 text-amber-300"
                title={
                  isOnline
                    ? tr('Modifications locales en attente', 'Pending local changes')
                    : tr('Mode Hors-Ligne actif', 'Offline mode active')
                }
              >
                {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
                {pendingSyncCount > 0 && (
                  <button
                    type="button"
                    onClick={onForceSync}
                    className="px-1.5 py-0.5 text-[10px] bg-amber-500 text-slate-950 rounded font-bold hover:bg-amber-400 flex items-center gap-1 cursor-pointer"
                  >
                    <span>{pendingSyncCount}</span>
                    <RotateCw className="w-2.5 h-2.5 animate-spin" />
                  </button>
                )}
              </div>
            )}

            {/* Language Switcher: FR / EN / AR on Public Portal, FR / EN on Management views */}
            <div
              className="notranslate flex items-center gap-0.5 p-0.5 bg-slate-800 border border-slate-700 rounded-md"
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
                className={`px-1.5 py-1 text-[11px] font-semibold rounded transition-colors cursor-pointer ${
                  (currentTab === 'collecte_publique' ? publicLang : appLang) === 'fr'
                    ? 'bg-white text-slate-900'
                    : 'text-slate-300 hover:text-white'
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
                className={`px-1.5 py-1 text-[11px] font-semibold rounded transition-colors cursor-pointer ${
                  (currentTab === 'collecte_publique' ? publicLang : appLang) === 'en'
                    ? 'bg-white text-slate-900'
                    : 'text-slate-300 hover:text-white'
                }`}
                title="English"
              >
                EN
              </button>
              {currentTab === 'collecte_publique' && (
                <button
                  type="button"
                  onClick={() => setPublicLang('ar')}
                  className={`px-1.5 py-1 text-[11px] font-semibold rounded transition-colors cursor-pointer ${
                    publicLang === 'ar'
                      ? 'bg-white text-slate-900'
                      : 'text-slate-300 hover:text-white'
                  }`}
                  title="العربية"
                >
                  عربي
                </button>
              )}
            </div>

            {/* PWA Install Button */}
            {isInstallable && (
              <button
                type="button"
                onClick={handleInstallClick}
                className="flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700 transition-colors cursor-pointer"
                title={tr("Installer l'application", 'Install application')}
              >
                <Download className="w-3.5 h-3.5 text-rose-400" />
              </button>
            )}

            {/* Toggle Public Employee Portal */}
            <button
              type="button"
              onClick={() =>
                onTabChange(currentTab === 'collecte_publique' ? 'dashboard' : 'collecte_publique')
              }
              className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                currentTab === 'collecte_publique'
                  ? 'bg-rose-600 text-white'
                  : 'bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700'
              }`}
              title={
                currentTab === 'collecte_publique'
                  ? tr('Revenir à l’Espace Gestion', 'Return to Management Workspace')
                  : tr('Ouvrir le Portail Public Collecte GPS Employés', 'Open Public Employee GPS Portal')
              }
            >
              {currentTab === 'collecte_publique' ? (
                <>
                  <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">{tr('Retour Gestion', 'Back to Admin')}</span>
                </>
              ) : (
                <>
                  <Smartphone className="w-3.5 h-3.5 shrink-0 text-rose-400" />
                  <span className="hidden md:inline">{tr('Portail Public', 'Public Portal')}</span>
                </>
              )}
            </button>

            {/* Authenticated User Profile Info */}
            <div className="hidden sm:flex items-center gap-2 px-2 py-1 bg-slate-800 border border-slate-700 rounded-lg text-xs">
              <div className="min-w-0 max-w-[125px]">
                <div className="font-semibold text-white truncate leading-tight">
                  {authSession.nom}
                </div>
                <div className="text-[10px] text-slate-400 leading-tight truncate">
                  {getLocalizedRoleLabel(authSession.role, appLang)}
                </div>
              </div>
            </div>

            {/* Change own password */}
            {onOpenChangePassword && (
              <button
                type="button"
                onClick={onOpenChangePassword}
                aria-label={tr('Modifier mon mot de passe', 'Change my password')}
                title={tr('Modifier mon mot de passe', 'Change my password')}
                className="p-2 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 transition-colors cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
              </button>
            )}

            {/* Logout */}
            <button
              type="button"
              onClick={onLogout}
              aria-label={tr('Déconnexion', 'Sign Out')}
              title={tr('Se déconnecter de l’Espace Gestion', 'Sign out of Management Workspace')}
              className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-rose-600/20 hover:bg-rose-600 text-rose-200 hover:text-white border border-rose-500/40 transition-colors whitespace-nowrap cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden 2xl:inline">{tr('Déconnexion', 'Sign Out')}</span>
            </button>
          </div>
        </div>

        {/* Secondary Navigation Row for Smaller screens (below xl) */}
        <div className="xl:hidden flex items-center gap-1 overflow-x-auto py-2 border-t border-slate-800 scrollbar-none">
          {navItems.map((item) => {
            const isActive = currentTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-slate-800 text-rose-400 font-semibold'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800/40'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>
    </header>
  );
};
