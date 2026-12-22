import {
  Employee,
  Repere,
  Vehicule,
  ShiftType,
  ProjectionMensuelle,
  ProjectionJour,
} from '../types';
import { getDayPlanningDetails, getGroupShift, isEmployeeAbsent } from './planning';
import { runOptimization } from './optimization';

/**
 * Generate optimized monthly projection with composition fingerprint cache (EF-60 to EF-65, EF-105)
 */
export function generateMonthlyProjection(
  yearMonth: string, // e.g. "2026-11"
  employees: Employee[],
  reperes: Repere[],
  vehicules: Vehicule[],
  absences: any[],
  scenarioSourceId = 'SCEN-DEFAULT'
): ProjectionMensuelle {
  const validMonthMatch = typeof yearMonth === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth.trim());
  const safeYearMonth = validMonthMatch
    ? yearMonth.trim()
    : `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
  const [yearStr, monthStr] = safeYearMonth.split('-');
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10);

  // Number of days in month
  const numDays = new Date(year, month, 0).getDate();
  const days: ProjectionJour[] = [];

  // Composition Cache (EF-65): maps fingerprint string to pre-calculated shift summary
  const cache = new Map<
    string,
    {
      lignesRequises: number;
      passagersTotal: number;
      flotteParType: { bus_50: number; bus_29: number; minibus_15: number; van_8: number };
      kmTotal: number;
      coutDzd: number;
      nonRamassesCount: number;
      avgOccupancyPct: number;
    }
  >();

  let passagersMoisTotal = 0;
  let kmMoisTotal = 0;
  let coutMoisTotalDzd = 0;
  let totalRestingHeadcount = 0;
  let sumDailyOccupancy = 0;

  const maxFlotte = {
    bus_50: 0,
    bus_29: 0,
    minibus_15: 0,
    van_8: 0,
    total: 0,
  };

  const dayNamesFr = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];

  for (let d = 1; d <= numDays; d++) {
    const dayDateStr = `${yearStr}-${monthStr.padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const dateObj = new Date(Date.UTC(year, month - 1, d));
    const dayName = dayNamesFr[dateObj.getUTCDay()];

    const planning = getDayPlanningDetails(dayDateStr);
    const admShift = getGroupShift('ADM', dayDateStr);

    // Count shifts for active employees & detect daily absences affecting composition
    const counts: Record<ShiftType, number> = { NUIT: 0, JOUR: 0, SOIR: 0, REPOS: 0 };
    const absentIds: string[] = [];
    employees.forEach((emp) => {
      if (emp.actif) {
        const s = getGroupShift(emp.groupeId, dayDateStr);
        counts[s]++;
        if (isEmployeeAbsent(emp.id, dayDateStr, absences)) {
          absentIds.push(emp.id);
        }
      }
    });

    totalRestingHeadcount += counts.REPOS;

    // Composition fingerprint includes 3x8 shift assignments, ADM (5x2 weekend vs weekday), and daily absences
    const absentHash = absentIds.length > 0 ? `ABS:${absentIds.sort().join(',')}` : 'NOABS';
    const fingerprint = `${planning.nuitGroupe}-${planning.jourGroupe}-${planning.soirGroupe}-${planning.groupeEnRepos}-${admShift}-${absentHash}`;
    let utiliseCache = false;

    let dayLignes = 0;
    let dayPassagers = 0;
    let dayKm = 0;
    let dayCost = 0;
    let dayNonRamasses = 0;
    let dayAvgOccupancy = 0;
    const dayFlotte = { bus_50: 0, bus_29: 0, minibus_15: 0, van_8: 0 };

    if (cache.has(fingerprint)) {
      utiliseCache = true;
      const cached = cache.get(fingerprint)!;
      dayLignes = cached.lignesRequises;
      dayPassagers = cached.passagersTotal;
      dayKm = cached.kmTotal;
      dayCost = cached.coutDzd;
      dayNonRamasses = cached.nonRamassesCount;
      dayAvgOccupancy = cached.avgOccupancyPct;
      dayFlotte.bus_50 = cached.flotteParType.bus_50;
      dayFlotte.bus_29 = cached.flotteParType.bus_29;
      dayFlotte.minibus_15 = cached.flotteParType.minibus_15;
      dayFlotte.van_8 = cached.flotteParType.van_8;
    } else {
      const shiftsToCalc: ShiftType[] = ['JOUR', 'SOIR', 'NUIT'];
      let totalCapDay = 0;
      for (const shift of shiftsToCalc) {
        const result = runOptimization(employees, reperes, vehicules, absences, {
          dateApplication: dayDateStr,
          tranche: shift,
          sens: 'aller',
          algoConstruction: 'sweep',
        });

        dayLignes += result.lignes.length;
        dayPassagers += result.indicateurs.totalPassagersTransportes;
        dayKm += result.indicateurs.distanceTotaleKm;
        dayCost += result.indicateurs.coutTotalDzd;
        dayNonRamasses += result.indicateurs.totalNonRamasses;

        // Peak simultaneous fleet: vehicles are reused across JOUR (07:45), SOIR (15:45), and NUIT (23:45)
        const shiftFlotte = { bus_50: 0, bus_29: 0, minibus_15: 0, van_8: 0 };
        result.lignes.forEach((l) => {
          totalCapDay += l.capaciteMax;
          if (l.typeVehicule === 'bus_50' || l.capaciteMax >= 50) shiftFlotte.bus_50++;
          else if (l.typeVehicule === 'bus_29' || l.capaciteMax >= 25) shiftFlotte.bus_29++;
          else if (l.typeVehicule === 'minibus_15' || l.capaciteMax >= 12) shiftFlotte.minibus_15++;
          else shiftFlotte.van_8++;
        });
        dayFlotte.bus_50 = Math.max(dayFlotte.bus_50, shiftFlotte.bus_50);
        dayFlotte.bus_29 = Math.max(dayFlotte.bus_29, shiftFlotte.bus_29);
        dayFlotte.minibus_15 = Math.max(dayFlotte.minibus_15, shiftFlotte.minibus_15);
        dayFlotte.van_8 = Math.max(dayFlotte.van_8, shiftFlotte.van_8);
      }

      dayAvgOccupancy = totalCapDay > 0 ? Math.round((dayPassagers / totalCapDay) * 100) : 0;

      cache.set(fingerprint, {
        lignesRequises: dayLignes,
        passagersTotal: dayPassagers,
        flotteParType: { ...dayFlotte },
        kmTotal: dayKm,
        coutDzd: dayCost,
        nonRamassesCount: dayNonRamasses,
        avgOccupancyPct: dayAvgOccupancy,
      });
    }

    passagersMoisTotal += dayPassagers;
    kmMoisTotal += dayKm;
    coutMoisTotalDzd += dayCost;
    sumDailyOccupancy += dayAvgOccupancy;

    maxFlotte.bus_50 = Math.max(maxFlotte.bus_50, dayFlotte.bus_50);
    maxFlotte.bus_29 = Math.max(maxFlotte.bus_29, dayFlotte.bus_29);
    maxFlotte.minibus_15 = Math.max(maxFlotte.minibus_15, dayFlotte.minibus_15);
    maxFlotte.van_8 = Math.max(maxFlotte.van_8, dayFlotte.van_8);

    days.push({
      date: dayDateStr,
      jourNom: dayName,
      groupeEnRepos: planning.groupeEnReposNom,
      effectifRepos: counts.REPOS,
      effectifsShift: counts,
      lignesRequises: dayLignes,
      passagersTotal: dayPassagers,
      flotteParType: dayFlotte,
      kmTotal: Number(dayKm.toFixed(1)),
      coutJourDzd: dayCost,
      nonRamassesCount: dayNonRamasses,
      empreinteComposition: fingerprint,
      utiliseCache,
    });
  }

  maxFlotte.total = maxFlotte.bus_50 + maxFlotte.bus_29 + maxFlotte.minibus_15 + maxFlotte.van_8;

  const sortedByPax = [...days].sort((a, b) => b.passagersTotal - a.passagersTotal);
  const joursCritiques = sortedByPax.slice(0, 3).map((d) => d.date);

  return {
    id: `PROJ-${safeYearMonth}-${Date.now().toString().slice(-4)}`,
    mois: safeYearMonth,
    scenarioSourceId,
    dateCalcul: new Date().toISOString(),
    auteur: 'Planificateur Transport',
    synthese: {
      totalJours: numDays,
      passagersMoisTotal,
      kmMoisTotal: Number(kmMoisTotal.toFixed(1)),
      coutMoisTotalDzd,
      flotteMaxRequise: maxFlotte,
      tauxRemplissageMoyenMoisPct: numDays > 0 ? Math.round(sumDailyOccupancy / numDays) : 0,
      joursCritiques,
      effectifMoyenReposJour: numDays > 0 ? Math.round(totalRestingHeadcount / numDays) : 0,
    },
    jours: days,
  };
}
