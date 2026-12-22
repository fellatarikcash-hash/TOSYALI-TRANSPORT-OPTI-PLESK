import { AppUser, AuthSession, UserRole } from '../types';

const PASSWORD_SALT = 'tosyali-transportoptim-auth-v3:';

export interface RoleProfileMeta {
  role: UserRole;
  titre: string;
  niveau: string;
  description: string;
  initialPassword: string;
}

export const ROLE_PROFILES_META: Record<UserRole, RoleProfileMeta> = {
  admin: {
    role: 'admin',
    titre: 'Administrateur',
    niveau: 'Accès Total',
    description:
      'Contrôle global : création/modification/suppression des utilisateurs, base Supabase, gestion des employés & arrêts, audit logs et conformité.',
    initialPassword: 'Admin@2026',
  },
  planificateur: {
    role: 'planificateur',
    titre: 'Planificateur',
    niveau: 'Opérationnel',
    description:
      'Exploitation & logistique : calcul des tournées (Sweep/Savings), planning 3×8, révision des positions GPS et projections de flotte.',
    initialPassword: 'Planif@2026',
  },
  lecteur: {
    role: 'lecteur',
    titre: 'Lecteur',
    niveau: 'Consultation',
    description:
      'Lecture seule : consultation du tableau de bord, suivi des circuits de bus, consultation cartographique et export des statistiques.',
    initialPassword: 'Lecteur@2026',
  },
};

export function getRoleLabel(role: UserRole): string {
  return ROLE_PROFILES_META[role]?.titre || role;
}

export function getDefaultInitialPasswordForRole(role: UserRole): string {
  return ROLE_PROFILES_META[role]?.initialPassword || 'Lecteur@2026';
}

/**
 * Normalize username / email identifier for robust case-insensitive matching
 */
export function normalizeIdentifier(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Deterministic fallback hash if Web Crypto SubtleCrypto is unavailable (e.g. non-HTTPS local IP)
 */
function fallbackHashHex(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const part1 = (h2 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h1 >>> 0).toString(16).padStart(8, '0');
  return `fb:${part1}${part2}`;
}

/**
 * Compute salted SHA-256 hex hash of a password
 */
export async function hashPassword(plainPassword: string): Promise<string> {
  const payload = `${PASSWORD_SALT}${plainPassword}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(payload);
    const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return `sha256:${hashArray.map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  }
  return fallbackHashHex(payload);
}

/**
 * Locate an existing user profile by full name (nom) or email address
 */
export function findUserByIdentifier(users: AppUser[], identifier: string): AppUser | undefined {
  const normalized = normalizeIdentifier(identifier);
  if (!normalized) return undefined;
  return users.find(
    (u) =>
      normalizeIdentifier(u.nom) === normalized ||
      normalizeIdentifier(u.email) === normalized
  );
}

export interface AuthVerificationResult {
  success: boolean;
  user?: AppUser;
  session?: AuthSession;
  usedDefaultPassword?: boolean;
  error?: string;
}

/**
 * Verify user credentials against existing profiles (Supabase + local password hash mirror)
 */
export async function authenticateUser(
  users: AppUser[],
  identifier: string,
  password: string,
  localPasswordHashes: Record<string, string> = {}
): Promise<AuthVerificationResult> {
  const cleanId = identifier.trim();
  if (!cleanId || !password) {
    return {
      success: false,
      error: 'Veuillez saisir votre nom d’utilisateur (ou e-mail) et votre mot de passe.',
    };
  }

  const matchedUser = findUserByIdentifier(users, cleanId);
  if (!matchedUser) {
    return {
      success: false,
      error: 'Identifiant introuvable. Vérifiez votre nom d’utilisateur ou adresse e-mail.',
    };
  }

  if (matchedUser.statut !== 'actif') {
    return {
      success: false,
      error: 'Ce compte est actuellement désactivé. Contactez un administrateur.',
    };
  }

  const emailKey = matchedUser.email.trim().toLowerCase();
  const storedHash = matchedUser.passwordHash || localPasswordHashes[emailKey];
  const candidateHash = await hashPassword(password);

  let isValid = false;
  let usedDefaultPassword = false;

  if (storedHash) {
    // Support hashed comparison (and legacy plaintext if an admin typed directly in SQL)
    isValid = candidateHash === storedHash || password === storedHash;
  } else {
    // Existing profile in Supabase without a custom password yet -> verify against role initial password
    const initialPassword = getDefaultInitialPasswordForRole(matchedUser.role);
    const initialHash = await hashPassword(initialPassword);
    isValid = candidateHash === initialHash || password === initialPassword;
    usedDefaultPassword = isValid;
  }

  if (!isValid) {
    return {
      success: false,
      error: 'Mot de passe incorrect pour ce profil.',
    };
  }

  const session: AuthSession = {
    userId: matchedUser.id,
    nom: matchedUser.nom,
    email: matchedUser.email,
    role: matchedUser.role,
    service: matchedUser.service,
    loggedInAt: new Date().toISOString(),
    usedDefaultPassword,
  };

  return {
    success: true,
    user: matchedUser,
    session,
    usedDefaultPassword,
  };
}

/**
 * Management navigation tabs allowed per role
 */
export function isTabAllowedForRole(tabId: string, role: UserRole): boolean {
  if (tabId === 'parametres') {
    return role === 'admin';
  }
  return true;
}
