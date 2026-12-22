import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { UserRole } from '../types';

export type AppLanguage = 'fr' | 'en';
export type PublicLanguage = 'fr' | 'en' | 'ar';

const STORAGE_APP_LANG_KEY = 'transportoptim_app_lang';
const STORAGE_PUBLIC_LANG_KEY = 'transportoptim_public_lang';

interface I18nContextValue {
  appLang: AppLanguage;
  setAppLang: (lang: AppLanguage) => void;
  publicLang: PublicLanguage;
  setPublicLang: (lang: PublicLanguage) => void;
  /** Translate between French and English for the Management App */
  tr: (fr: string, en: string) => string;
  /** Translate between French, English, and Arabic for the Public Portal */
  tr3: (fr: string, en: string, ar: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  appLang: 'fr',
  setAppLang: () => {},
  publicLang: 'fr',
  setPublicLang: () => {},
  tr: (fr) => fr,
  tr3: (fr) => fr,
});

function readStoredAppLang(): AppLanguage {
  try {
    const val = localStorage.getItem(STORAGE_APP_LANG_KEY);
    if (val === 'en' || val === 'fr') return val;
  } catch {
    // ignore storage errors
  }
  return 'fr';
}

function readStoredPublicLang(): PublicLanguage {
  try {
    const val = localStorage.getItem(STORAGE_PUBLIC_LANG_KEY);
    if (val === 'fr' || val === 'en' || val === 'ar') return val;
  } catch {
    // ignore storage errors
  }
  return readStoredAppLang();
}

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [appLang, setAppLangState] = useState<AppLanguage>(readStoredAppLang);
  const [publicLang, setPublicLangState] = useState<PublicLanguage>(readStoredPublicLang);

  const setAppLang = useCallback((next: AppLanguage) => {
    setAppLangState(next);
    try {
      localStorage.setItem(STORAGE_APP_LANG_KEY, next);
    } catch {
      // ignore
    }
    setPublicLangState(next);
    try {
      localStorage.setItem(STORAGE_PUBLIC_LANG_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const setPublicLang = useCallback((next: PublicLanguage) => {
    setPublicLangState(next);
    try {
      localStorage.setItem(STORAGE_PUBLIC_LANG_KEY, next);
    } catch {
      // ignore
    }
    if (next === 'fr' || next === 'en') {
      setAppLangState(next);
      try {
        localStorage.setItem(STORAGE_APP_LANG_KEY, next);
      } catch {
        // ignore
      }
    }
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = appLang;
      document.documentElement.setAttribute('translate', 'no');
      document.documentElement.classList.add('notranslate');
    }
  }, [appLang]);

  const tr = useCallback(
    (fr: string, en: string) => (appLang === 'en' ? en : fr),
    [appLang]
  );

  const tr3 = useCallback(
    (fr: string, en: string, ar: string) => {
      if (publicLang === 'en') return en;
      if (publicLang === 'ar') return ar;
      return fr;
    },
    [publicLang]
  );

  return (
    <I18nContext.Provider
      value={{
        appLang,
        setAppLang,
        publicLang,
        setPublicLang,
        tr,
        tr3,
      }}
    >
      {children}
    </I18nContext.Provider>
  );
};

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export interface LocalizedRoleProfile {
  role: UserRole;
  titre: string;
  niveau: string;
  description: string;
}

export function getLocalizedRoleLabel(role: UserRole, lang: AppLanguage): string {
  if (lang === 'en') {
    if (role === 'admin') return 'Administrator';
    if (role === 'planificateur') return 'Planner';
    return 'Viewer';
  }
  if (role === 'admin') return 'Administrateur';
  if (role === 'planificateur') return 'Planificateur';
  return 'Lecteur';
}

export function getLocalizedRoleProfiles(lang: AppLanguage): LocalizedRoleProfile[] {
  if (lang === 'en') {
    return [
      {
        role: 'admin',
        titre: 'Administrator',
        niveau: 'Full Access',
        description:
          'Global control: create/edit/delete users & passwords, Supabase database, employee & pickup stop management, audit logs and compliance.',
      },
      {
        role: 'planificateur',
        titre: 'Planner',
        niveau: 'Operational',
        description:
          'Operations & logistics: route optimization (Sweep/Savings), 3×8 shift scheduling, GPS position review and fleet projections.',
      },
      {
        role: 'lecteur',
        titre: 'Viewer',
        niveau: 'Read-Only',
        description:
          'Read-only consultation: dashboard overview, bus route monitoring, map consultation and statistics exports (strict RBAC masking).',
      },
    ];
  }

  return [
    {
      role: 'admin',
      titre: 'Administrateur',
      niveau: 'Accès Total',
      description:
        'Contrôle global : création/modification/suppression des utilisateurs, base Supabase, gestion des employés & arrêts, audit logs et conformité.',
    },
    {
      role: 'planificateur',
      titre: 'Planificateur',
      niveau: 'Opérationnel',
      description:
        'Exploitation & logistique : calcul des tournées (Sweep/Savings), planning 3×8, révision des positions GPS et projections de flotte.',
    },
    {
      role: 'lecteur',
      titre: 'Lecteur',
      niveau: 'Consultation',
      description:
        'Lecture seule : consultation du tableau de bord, suivi des circuits de bus, consultation cartographique et export des statistiques.',
    },
  ];
}

export function localizeAuthError(message: string | undefined, lang: AppLanguage): string {
  if (!message) {
    return lang === 'en' ? 'Authentication failed.' : 'Échec de l’authentification.';
  }
  if (lang !== 'en') return message;

  const lower = message.toLowerCase();
  if (lower.includes('veuillez saisir votre nom')) {
    return 'Please enter your username (or email) and password.';
  }
  if (lower.includes('identifiant introuvable') || lower.includes('aucun compte trouvé')) {
    return 'No account found for this username or email address.';
  }
  if (lower.includes('désactivé')) {
    return 'This account is deactivated. Please contact an Administrator.';
  }
  if (lower.includes('mot de passe incorrect')) {
    return 'Incorrect password. Please verify your credentials.';
  }
  return message;
}
