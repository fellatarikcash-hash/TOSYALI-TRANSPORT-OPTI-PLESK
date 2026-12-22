import { ShiftType, Employee, AbsencePlanifiee } from '../types';

/**
 * 8-day continuous 3x8 cycle pattern:
 * 2 Repos, 2 Nuit, 2 Jour, 2 Soir
 */
export const CYCLE_3X8_SEQUENCE: ShiftType[] = [
  'REPOS', // 0
  'REPOS', // 1
  'NUIT',  // 2
  'NUIT',  // 3
  'JOUR',  // 4
  'JOUR',  // 5
  'SOIR',  // 6
  'SOIR',  // 7
];

/**
 * Reference calibration date: 2026-11-11
 * Calibrated against factory reality:
 * - Le Groupe 2 a effectué son premier jour de nuit le 11/11 (la nuit du 10 au 11/11 finissant à 07:45).
 * - Le Groupe 2 est sur site le 11/11 à 23:45 au plus tard pour débuter son deuxième jour de nuit (index 3).
 * Offsets for each group at 2026-11-11:
 * - G1: REPOS (index 1 - 2e jour de repos)
 * - G2: NUIT (index 3 - 2e jour de nuit, prise de poste à 23:45)
 * - G3: JOUR (index 5 - 2e jour de matin/jour)
 * - G4: SOIR (index 7 - 2e jour de soir)
 * Exactement 1 groupe en NUIT, 1 en JOUR, 1 en SOIR et 1 en REPOS chaque jour pour une couverture 24/7.
 */
export const GROUP_CYCLE_CONFIG: Record<string, { nom: string; baseOffset: number; couleur: string }> = {
  G1: { nom: 'Groupe 01', baseOffset: 1, couleur: '#2563EB' }, // Blue
  G2: { nom: 'Groupe 02', baseOffset: 3, couleur: '#059669' }, // Emerald (2e jour de Nuit le 11/11, prise à 23:45)
  G3: { nom: 'Groupe 03', baseOffset: 5, couleur: '#D97706' }, // Amber
  G4: { nom: 'Groupe 04', baseOffset: 7, couleur: '#7C3AED' }, // Purple
  ADM: { nom: 'Administration (5x2)', baseOffset: 0, couleur: '#475569' }, // Slate
};

export interface ShiftScheduleDefinition {
  code: ShiftType | 'ADM';
  libelleFr: string;
  libelleEn: string;
  aliases: string[];
  heureDebut: string | null;
  heureFin: string | null;
  plageHoraire: string;
  heureReleve: string | null;
}

/**
 * Référentiel officiel des plages horaires Tosyali :
 * - JOUR / MATIN : même poste, planning 08:00 – 16:00 (arrivée bus à 07:45)
 * - SOIR         : planning 16:00 – 00:00 (arrivée bus à 15:45)
 * - NUIT         : planning 00:00 – 08:00 (arrivée bus à 23:45 la veille)
 * - ADM (5x2)    : Dimanche – Jeudi, planning 08:00 – 16:00 (arrivée bus à 07:45)
 */
export const SHIFT_SCHEDULE_DEFINITIONS: Record<ShiftType | 'ADM', ShiftScheduleDefinition> = {
  JOUR: {
    code: 'JOUR',
    libelleFr: 'JOUR / MATIN (08h–16h)',
    libelleEn: 'DAY / MORNING (08:00–16:00)',
    aliases: ['JOUR', 'MATIN', 'MATINEE', '08:00-16:00', '8h-16h', '07:45'],
    heureDebut: '08:00',
    heureFin: '16:00',
    plageHoraire: '08:00 – 16:00',
    heureReleve: '07:45',
  },
  SOIR: {
    code: 'SOIR',
    libelleFr: 'SOIR (16h–00h)',
    libelleEn: 'EVENING (16:00–00:00)',
    aliases: ['SOIR', 'SOIREE', '16:00-00:00', '16h-00h', '15:45'],
    heureDebut: '16:00',
    heureFin: '00:00',
    plageHoraire: '16:00 – 00:00',
    heureReleve: '15:45',
  },
  NUIT: {
    code: 'NUIT',
    libelleFr: 'NUIT (00h–08h)',
    libelleEn: 'NIGHT (00:00–08:00)',
    aliases: ['NUIT', 'NOCTURNE', '00:00-08:00', '00h-08h', '23:45'],
    heureDebut: '00:00',
    heureFin: '08:00',
    plageHoraire: '00:00 – 08:00',
    heureReleve: '23:45',
  },
  ADM: {
    code: 'ADM',
    libelleFr: 'ADM (5×2 · 08h–16h)',
    libelleEn: 'ADM (5×2 · 08:00–16:00)',
    aliases: ['ADM', 'ADMIN', 'ADMINISTRATION'],
    heureDebut: '08:00',
    heureFin: '16:00',
    plageHoraire: '08:00 – 16:00',
    heureReleve: '07:45',
  },
  REPOS: {
    code: 'REPOS',
    libelleFr: 'REPOS',
    libelleEn: 'REST',
    aliases: ['REPOS', 'OFF', 'RECUP'],
    heureDebut: null,
    heureFin: null,
    plageHoraire: 'Repos',
    heureReleve: null,
  },
};

/**
 * Normalise un libellé de shift ou plage horaire vers le code interne `ShiftType`
 * (`MATIN`, `JOUR`, `8h à 16h`, `08:00-16:00`, `07:45` -> `'JOUR'`, etc.).
 */
export function normalizeShiftType(raw: unknown, fallback: ShiftType = 'JOUR'): ShiftType {
  const cleaned = String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[_/\\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return fallback;

  if (
    cleaned === 'JOUR' ||
    cleaned === 'J' ||
    cleaned === 'JOURNEE' ||
    cleaned === 'MATIN' ||
    cleaned === 'MATINEE' ||
    cleaned === 'MAT' ||
    cleaned === 'JOUR MATIN' ||
    cleaned === 'MATIN JOUR' ||
    cleaned === 'POSTE JOUR' ||
    cleaned === 'POSTE MATIN' ||
    cleaned === 'SHIFT JOUR' ||
    cleaned === 'SHIFT MATIN' ||
    cleaned === 'DAY' ||
    cleaned === 'MORNING' ||
    cleaned === 'P1' ||
    cleaned === '07:45' ||
    cleaned === '08:00' ||
    cleaned === '8H' ||
    cleaned === '08H' ||
    /^0?8(?:H|H00|:00)?\s*(?:A|AU|-|\/)?\s*16(?:H|H00|:00)?$/.test(cleaned) ||
    /^07:45\s*(?:A|-|\/)?\s*15:45$/.test(cleaned) ||
    cleaned.includes('8H 16H') ||
    cleaned.includes('8H A 16H') ||
    cleaned.includes('08:00 16:00')
  ) {
    return 'JOUR';
  }

  if (
    cleaned === 'SOIR' ||
    cleaned === 'S' ||
    cleaned === 'SOIREE' ||
    cleaned === 'APRES MIDI' ||
    cleaned === 'APM' ||
    cleaned === 'POSTE SOIR' ||
    cleaned === 'SHIFT SOIR' ||
    cleaned === 'EVENING' ||
    cleaned === 'AFTERNOON' ||
    cleaned === 'P2' ||
    cleaned === '15:45' ||
    cleaned === '16:00' ||
    cleaned === '16H' ||
    /^16(?:H|H00|:00)?\s*(?:A|AU|-|\/)?\s*(?:00|24|0)(?:H|H00|:00)?$/.test(cleaned) ||
    /^15:45\s*(?:A|-|\/)?\s*23:45$/.test(cleaned)
  ) {
    return 'SOIR';
  }

  if (
    cleaned === 'NUIT' ||
    cleaned === 'N' ||
    cleaned === 'NOCTURNE' ||
    cleaned === 'POSTE NUIT' ||
    cleaned === 'SHIFT NUIT' ||
    cleaned === 'NIGHT' ||
    cleaned === 'P3' ||
    cleaned === '23:45' ||
    cleaned === '00:00' ||
    cleaned === '00H' ||
    /^0?0(?:H|H00|:00)?\s*(?:A|AU|-|\/)?\s*0?8(?:H|H00|:00)?$/.test(cleaned) ||
    /^23:45\s*(?:A|-|\/)?\s*07:45$/.test(cleaned)
  ) {
    return 'NUIT';
  }

  if (
    cleaned === 'REPOS' ||
    cleaned === 'R' ||
    cleaned === 'REP' ||
    cleaned === 'OFF' ||
    cleaned === 'REST' ||
    cleaned === 'RECUP' ||
    cleaned === 'RECUPERATION' ||
    cleaned === 'WEEKEND' ||
    cleaned === 'WE'
  ) {
    return 'REPOS';
  }

  return fallback;
}

export const BENCHMARK_REF_DATE = '2026-11-11';

function normalizeIsoDate(dateStr: string, fallback = BENCHMARK_REF_DATE): string {
  if (typeof dateStr !== 'string') return fallback;
  const trimmed = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return fallback;
  const [y, m, d] = trimmed.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return fallback;
  }
  return trimmed;
}

/**
 * Calculate difference in calendar days between two YYYY-MM-DD date strings
 * Avoids any timezone jitter (EF-72)
 */
export function getDaysDiff(dateStr: string, baseDateStr = BENCHMARK_REF_DATE): number {
  const safeDate = normalizeIsoDate(dateStr, BENCHMARK_REF_DATE);
  const safeBase = normalizeIsoDate(baseDateStr, BENCHMARK_REF_DATE);
  const [y1, m1, d1] = safeDate.split('-').map(Number);
  const [y2, m2, d2] = safeBase.split('-').map(Number);

  const utc1 = Date.UTC(y1, m1 - 1, d1);
  const utc2 = Date.UTC(y2, m2 - 1, d2);

  return Math.floor((utc1 - utc2) / (1000 * 60 * 60 * 24));
}

/**
 * Get shift of a given group on a specific date (EF-72, EF-110)
 */
export function getGroupShift(groupeId: string, dateStr: string): ShiftType {
  const safeDate = normalizeIsoDate(dateStr, BENCHMARK_REF_DATE);
  if (groupeId === 'ADM') {
    // 5x2 day shift: Sunday to Thursday = JOUR, Friday & Saturday = REPOS
    const [y, m, d] = safeDate.split('-').map(Number);
    const dayOfWeek = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 is Sunday, 5 is Friday, 6 is Saturday
    if (dayOfWeek === 5 || dayOfWeek === 6) {
      return 'REPOS';
    }
    return 'JOUR';
  }

  const groupConfig = GROUP_CYCLE_CONFIG[groupeId];
  if (!groupConfig) return 'JOUR';

  const diffDays = getDaysDiff(safeDate, BENCHMARK_REF_DATE);
  // Modulo in JS can be negative, handle negative modulo correctly
  const cycleIndex = (((groupConfig.baseOffset + diffDays) % 8) + 8) % 8;
  return CYCLE_3X8_SEQUENCE[cycleIndex] || 'JOUR';
}

/**
 * Get the daily shift breakdown for all 4 production groups + resting group (EF-110 to EF-112)
 */
export function getDayPlanningDetails(dateStr: string): {
  shifts: Record<string, ShiftType>;
  groupeEnRepos: string;
  groupeEnReposNom: string;
  nuitGroupe: string;
  jourGroupe: string;
  soirGroupe: string;
} {
  const shifts: Record<string, ShiftType> = {};
  let groupeEnRepos = 'G2';
  let nuitGroupe = 'G3';
  let jourGroupe = 'G4';
  let soirGroupe = 'G1';

  ['G1', 'G2', 'G3', 'G4'].forEach((gId) => {
    const shift = getGroupShift(gId, dateStr);
    shifts[gId] = shift;
    if (shift === 'REPOS') groupeEnRepos = gId;
    if (shift === 'NUIT') nuitGroupe = gId;
    if (shift === 'JOUR') jourGroupe = gId;
    if (shift === 'SOIR') soirGroupe = gId;
  });

  return {
    shifts,
    groupeEnRepos,
    groupeEnReposNom: GROUP_CYCLE_CONFIG[groupeEnRepos]?.nom || groupeEnRepos,
    nuitGroupe,
    jourGroupe,
    soirGroupe,
  };
}

/**
 * Check if employee is absent on date (EF-27)
 */
export function isEmployeeAbsent(employeeId: string, dateStr: string, absences: AbsencePlanifiee[]): boolean {
  return absences.some(
    (a) => a.employeeId === employeeId && dateStr >= a.dateDebut && dateStr <= a.dateFin
  );
}

/**
 * Compute active headcount per shift for a given date and filters (EF-108, EF-109, EF-112)
 */
export function computeHeadcountsForDate(
  dateStr: string,
  employees: Employee[],
  absences: AbsencePlanifiee[],
  filters?: {
    region?: string;
    wilaya?: string;
    daira?: string;
    commune?: string;
    groupeId?: string;
  }
): {
  totalActifs: number;
  totalPresents: number;
  totalAbsents: number;
  parShift: Record<ShiftType, number>;
  groupeEnReposNom: string;
  groupeEnReposCount: number;
  byGroupShift: Record<string, Record<ShiftType, number>>;
  byRegionShift: Record<string, Record<ShiftType, number>>;
} {
  const filteredEmployees = employees.filter((emp) => {
    if (!emp.actif) return false;
    if (filters?.region && emp.region !== filters.region) return false;
    if (filters?.wilaya && emp.wilaya !== filters.wilaya) return false;
    if (filters?.daira && emp.daira !== filters.daira) return false;
    if (filters?.commune && emp.commune !== filters.commune) return false;
    if (filters?.groupeId && emp.groupeId !== filters.groupeId) return false;
    return true;
  });

  const planning = getDayPlanningDetails(dateStr);
  const parShift: Record<ShiftType, number> = { NUIT: 0, JOUR: 0, SOIR: 0, REPOS: 0 };
  const byGroupShift: Record<string, Record<ShiftType, number>> = {};
  const byRegionShift: Record<string, Record<ShiftType, number>> = {};

  ['G1', 'G2', 'G3', 'G4', 'ADM'].forEach((g) => {
    byGroupShift[g] = { NUIT: 0, JOUR: 0, SOIR: 0, REPOS: 0 };
  });

  let totalAbsents = 0;
  let groupeEnReposCount = 0;

  filteredEmployees.forEach((emp) => {
    const isAbsent = isEmployeeAbsent(emp.id, dateStr, absences);
    if (isAbsent) totalAbsents++;

    const shift = getGroupShift(emp.groupeId, dateStr);
    parShift[shift]++;

    if (byGroupShift[emp.groupeId]) {
      byGroupShift[emp.groupeId][shift]++;
    }

    const reg = emp.region || 'Non définie';
    if (!byRegionShift[reg]) {
      byRegionShift[reg] = { NUIT: 0, JOUR: 0, SOIR: 0, REPOS: 0 };
    }
    byRegionShift[reg][shift]++;

    if (emp.groupeId === planning.groupeEnRepos) {
      groupeEnReposCount++;
    }
  });

  return {
    totalActifs: filteredEmployees.length,
    totalPresents: filteredEmployees.length - totalAbsents,
    totalAbsents,
    parShift,
    groupeEnReposNom: planning.groupeEnReposNom,
    groupeEnReposCount,
    byGroupShift,
    byRegionShift,
  };
}

/**
 * Consistency Check for Planning (EF-114)
 * Ensures every day has exactly 1 group per shift and 1 group resting
 */
export function validatePlanningConsistency(dateStr: string): {
  valide: boolean;
  message?: string;
} {
  const details = getDayPlanningDetails(dateStr);
  const counts: Record<ShiftType, number> = { NUIT: 0, JOUR: 0, SOIR: 0, REPOS: 0 };

  ['G1', 'G2', 'G3', 'G4'].forEach((gId) => {
    const shift = details.shifts[gId];
    counts[shift] = (counts[shift] || 0) + 1;
  });

  if (counts.REPOS !== 1) {
    return { valide: false, message: `Anomalie: ${counts.REPOS} groupes en repos le ${dateStr} au lieu de 1` };
  }
  if (counts.NUIT !== 1 || counts.JOUR !== 1 || counts.SOIR !== 1) {
    return { valide: false, message: `Anomalie: Répartition anormale des shifts le ${dateStr}` };
  }

  return { valide: true };
}
