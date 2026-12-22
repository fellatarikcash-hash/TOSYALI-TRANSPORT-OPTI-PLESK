import { Employee } from '../types';

/**
 * Loi 18-07 Data Lifecycle & Retention Management Module
 * Automates the anonymization / purge of residential addresses and GPS coordinates
 * 30 days after an employee's departure or deactivation.
 */

export interface DataRetentionAudit {
  totalChecked: number;
  anonymizedCount: number;
  details: string[];
}

/**
 * Check and anonymize sensitive personal data (address, GPS, phone) for employees
 * whose departure/deactivation date exceeds 30 days.
 */
export function processLoi1807Retention(
  employees: Employee[],
  currentDateStr = new Date().toISOString().split('T')[0]
): { updatedEmployees: Employee[]; audit: DataRetentionAudit } {
  let anonymizedCount = 0;
  const details: string[] = [];
  const currentDate = new Date(currentDateStr);

  const updatedEmployees = employees.map((emp) => {
    const isInactive = emp.actif === false;
    // Check departure date or fallback to creation / last validation date if inactive
    const departureDateStr = (emp as any).dateSortie || (emp as any).dateDerniereValidation || emp.dateEntree;

    if (isInactive && departureDateStr) {
      const depDate = new Date(departureDateStr);
      const diffTime = currentDate.getTime() - depDate.getTime();
      const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

      // If more than 30 days have passed since departure and not yet anonymized
      if (diffDays >= 30 && emp.adresse !== 'Anonymisé (Loi 18-07)') {
        anonymizedCount++;
        details.push(`Employé ${emp.badge} (${emp.nom}) : Données sensibles anonymisées après ${diffDays} jours (Loi 18-07).`);
        return {
          ...emp,
          adresse: 'Anonymisé (Loi 18-07)',
          telephone: undefined,
          gps: undefined,
          hasGps: false,
          gpsPrecision: undefined,
        };
      }
    }
    return emp;
  });

  return {
    updatedEmployees,
    audit: {
      totalChecked: employees.length,
      anonymizedCount,
      details,
    },
  };
}
