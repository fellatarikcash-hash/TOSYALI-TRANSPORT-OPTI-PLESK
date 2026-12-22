import React, { useState } from 'react';
import { AppUser, AuthSession } from '../types';
import { authenticateUser } from '../lib/auth';
import { loginViaPhpApi } from '../lib/supabase';
import { StorageService } from '../lib/storage';
import {
  useI18n,
  localizeAuthError,
} from '../lib/i18n';
import {
  Bus,
  Lock,
  User,
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle,
  MapPin,
  RotateCw,
  Globe,
} from 'lucide-react';

interface LoginGatePageProps {
  users: AppUser[];
  isLoadingUsers?: boolean;
  onLoginSuccess: (session: AuthSession, user: AppUser) => void;
  onOpenPublicPortal: () => void;
}

export const LoginGatePage: React.FC<LoginGatePageProps> = ({
  users,
  isLoadingUsers = false,
  onLoginSuccess,
  onOpenPublicPortal,
}) => {
  const { appLang, setAppLang, tr } = useI18n();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const localHashes = StorageService.getLocalPasswordHashes();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setIsSubmitting(true);

    try {
      const apiRes = await loginViaPhpApi(identifier, password);
      if (apiRes.success && apiRes.user) {
        const session: AuthSession = {
          userId: apiRes.user.id,
          nom: apiRes.user.nom,
          email: apiRes.user.email,
          role: apiRes.user.role,
          service: apiRes.user.service,
          loggedInAt: new Date().toISOString(),
          usedDefaultPassword: Boolean(apiRes.usedDefaultPassword),
        };
        onLoginSuccess(session, apiRes.user);
        return;
      }

      if (!apiRes.apiUnavailable) {
        setErrorMessage(localizeAuthError(apiRes.error, appLang));
        return;
      }

      const result = await authenticateUser(users, identifier, password, localHashes);
      if (!result.success || !result.session || !result.user) {
        setErrorMessage(localizeAuthError(result.error, appLang));
        return;
      }
      onLoginSuccess(result.session, result.user);
    } catch (err: any) {
      setErrorMessage(
        err?.message ||
          tr(
            'Erreur lors de la vérification des identifiants.',
            'Error verifying credentials.'
          )
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col font-sans">
      {/* Clean Top Bar (3-zone contract) */}
      <header className="bg-slate-900 border-b border-slate-800 text-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
            <div className="w-8 h-8 rounded-lg bg-rose-600 flex items-center justify-center text-white">
              <Bus className="w-4 h-4" />
            </div>
            <span className="text-base font-bold tracking-tight text-white">TransportOptim</span>
          </div>

          <div className="hidden md:flex items-center gap-4 text-xs text-slate-400 whitespace-nowrap">
            <span>
              {tr(
                'Tosyali Algérie · Complexe Sidérurgique de Bethioua',
                'Tosyali Algeria · Bethioua Steel Complex'
              )}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* App Language Switcher: FR / EN */}
            <div
              translate="no"
              className="notranslate flex items-center gap-0.5 p-0.5 bg-slate-800 border border-slate-700 rounded-lg"
              role="group"
              aria-label={tr('Langue de l’application', 'Application language')}
            >
              <Globe className="w-3.5 h-3.5 text-slate-400 mx-1.5 hidden sm:block shrink-0" />
              <button
                type="button"
                onClick={() => setAppLang('fr')}
                className={`px-2 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  appLang === 'fr'
                    ? 'bg-white text-slate-900'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                FR
              </button>
              <button
                type="button"
                onClick={() => setAppLang('en')}
                className={`px-2 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  appLang === 'en'
                    ? 'bg-white text-slate-900'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                EN
              </button>
            </div>

            <button
              type="button"
              onClick={onOpenPublicPortal}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-lg transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>{tr('Portail Public Employés', 'Public Employee Portal')}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main 2-Column Split Workspace */}
      <main className="flex-1 flex items-center py-10 px-4 sm:px-6 lg:px-8">
        <div className="max-w-6xl mx-auto w-full grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          {/* Left Column: Platform Intro + Part 1 Public Employee Portal */}
          <div className="lg:col-span-7 space-y-8">
            <div className="space-y-3">
              <p className="text-xs font-medium text-slate-500">
                {tr(
                  'Transport du Personnel · Accès Sécurisé & Portail Public',
                  'Staff Transport · Secure Management & Public Portal'
                )}
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
                {tr(
                  'Plateforme de Gestion et de Géolocalisation du Transport',
                  'Staff Transport Management & Geolocation Platform'
                )}
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed max-w-2xl">
                {tr(
                  'L’application est organisée en deux espaces distincts : un portail public ouvert aux employés pour déclarer ou confirmer leur position GPS, et un espace gestion réservé aux profils habilités.',
                  'The application is divided into two distinct areas: an open public portal for employees to declare or confirm their GPS pickup point, and a restricted management workspace for authorized profiles.'
                )}
              </p>
            </div>

            {/* Part 1: Public Employee Portal Access */}
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-xs font-medium text-slate-500">
                    {tr(
                      'Partie 1 · Accès libre sans mot de passe',
                      'Part 1 · Open access without password'
                    )}
                  </div>
                  <h2 className="text-base font-bold text-slate-900">
                    {tr(
                      'Portail Public — Collecte GPS Employés',
                      'Public Portal — Employee GPS Collection'
                    )}
                  </h2>
                  <p className="text-xs text-slate-600 leading-relaxed max-w-lg">
                    {tr(
                      'Les salariés renseignent leur matricule uniquement afin de positionner ou confirmer leur point de ramassage sur la carte (Français / English / العربية).',
                      'Employees enter only their badge number to set or confirm their pickup location on the map (Français / English / العربية).'
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenPublicPortal}
                  className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>{tr('Accéder au portail public', 'Open Public Portal')}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </section>
          </div>

          {/* Right Column: Management Login Form */}
          <div className="lg:col-span-5">
            <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
              <div className="space-y-1.5 border-b border-slate-100 pb-5">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                  <Lock className="w-3.5 h-3.5 text-rose-600" />
                  <span>{tr('Partie 2 · Accès restreint', 'Part 2 · Restricted Access')}</span>
                </div>
                <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                  {tr('Connexion à l’Espace Gestion', 'Management Workspace Sign In')}
                </h2>
                <p className="text-xs text-slate-600">
                  {tr(
                    'Entrez votre nom d’utilisateur (ou adresse e-mail) et votre mot de passe.',
                    'Enter your username (or email address) and password.'
                  )}
                </p>
              </div>

              {errorMessage && (
                <div
                  role="alert"
                  className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="login-identifier"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    {tr('Nom d’utilisateur ou E-mail', 'Username or Email')}
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
                    <input
                      id="login-identifier"
                      name="username"
                      type="text"
                      autoComplete="username"
                      required
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder={tr(
                        'Nom d’utilisateur ou adresse e-mail',
                        'Username or email address'
                      )}
                      className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-500 transition-colors"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    {tr('Mot de passe', 'Password')}
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
                    <input
                      id="login-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={tr('Votre mot de passe', 'Your password')}
                      className="w-full pl-9 pr-10 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-500 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={
                        showPassword
                          ? tr('Masquer le mot de passe', 'Hide password')
                          : tr('Afficher le mot de passe', 'Show password')
                      }
                      className="absolute right-2.5 top-2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting || isLoadingUsers}
                  className="w-full py-2.5 px-4 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isSubmitting ? (
                    <>
                      <RotateCw className="w-4 h-4 animate-spin" />
                      <span>{tr('Vérification en cours...', 'Verifying credentials...')}</span>
                    </>
                  ) : (
                    <>
                      <span>{tr('Se connecter à l’Espace Gestion', 'Sign In to Management Workspace')}</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            </div>
          </div>
        </div>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-white py-4 px-4 text-xs text-slate-500">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>
            {tr(
              'TransportOptim · Site Sidérurgique Tosyali Algérie (Bethioua)',
              'TransportOptim · Tosyali Algeria Steel Complex (Bethioua)'
            )}
          </span>
          <span>
            {tr('Conformité Loi algérienne n° 18-07', 'Algerian Law No. 18-07 Compliant')}
          </span>
        </div>
      </footer>
    </div>
  );
};
