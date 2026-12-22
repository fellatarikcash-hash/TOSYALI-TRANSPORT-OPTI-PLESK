import { jsPDF } from 'jspdf';
import { LigneOptimisee, ScenarioOptimisation, Employee, NonRamasse, Repere, Vehicule, ProjectionMensuelle } from '../types';
import { SITE_TOSYALI } from '../config/site';
import { calculateHaversineDistanceM } from './geo';
import {
  classerPrecisionGps,
  getGpsBadgeMeta,
  GpsClassificationConfig,
  DEFAULT_GPS_CONFIG,
  resolveLocationDataSource,
  buildGpsDuplicateIndex,
  evaluateEmployeeGpsValidity,
} from './gpsPrecision';
import { getEmployeeBirthYear } from './birthYear';
import { getConvergenceSiteEndpoint, resolveScenarioDepartureStops } from './circuitEndpoint';

/**
 * Formula injection prevention (ENF-24)
 * Prefixes cells beginning with =, +, -, @ with an apostrophe
 */
export function sanitizeCsvCell(value: any): string {
  if (value === null || value === undefined) return '';
  let str = String(value).trim();
  // Preserve valid negative numeric literals (e.g., Algerian West longitudes like -0.26139)
  const isSafeNegativeNumber = /^-\d+(\.\d+)?$/.test(str);
  if (/^[=+\-@\t\r]/.test(str) && !isSafeNegativeNumber) {
    str = `'${str}`;
  }
  // Escape quotes and quote cells containing CSV/semicolon delimiters or newlines
  if (str.includes(',') || str.includes(';') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Trigger browser file download with UTF-8 BOM for Excel compatibility
 */
export function downloadFile(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export interface ResolvedEmployeePickup {
  label: string;
  commune: string;
  distanceMarcheM: number | null;
  coordsText: string;
  status: 'rattache' | 'proximite' | 'domicile' | 'non_affecte';
  repereId?: string;
}

/**
 * Resolve an employee's associated pickup point (direct repereId, domicile, or nearest active stop within 700 m).
 */
export function resolveEmployeePickupPoint(
  emp: Employee,
  repereById: Map<string, Repere>,
  activeReperes: Repere[],
  maxWalkM = 700
): ResolvedEmployeePickup {
  if (emp.modeRamassage === 'domicile') {
    return {
      label: 'Ramassage à domicile',
      commune: emp.commune || '',
      distanceMarcheM: 0,
      coordsText: emp.gps ? `${emp.gps.lat.toFixed(5)}, ${emp.gps.lng.toFixed(5)}` : '',
      status: 'domicile',
    };
  }

  if (emp.repereId) {
    const direct = repereById.get(emp.repereId);
    if (direct) {
      const dist =
        emp.gps && direct.gps
          ? Math.round(calculateHaversineDistanceM(emp.gps, direct.gps))
          : null;
      return {
        label: direct.nom,
        commune: direct.commune ? `${direct.commune}${direct.wilaya ? ` (${direct.wilaya})` : ''}` : '',
        distanceMarcheM: dist,
        coordsText: direct.gps ? `${direct.gps.lat.toFixed(5)}, ${direct.gps.lng.toFixed(5)}` : '',
        status: 'rattache',
        repereId: direct.id,
      };
    }
  }

  if (emp.gps && activeReperes.length > 0) {
    let closest: Repere | null = null;
    let minDist = Infinity;
    for (const rep of activeReperes) {
      if (!rep.gps || !Number.isFinite(rep.gps.lat) || !Number.isFinite(rep.gps.lng)) continue;
      if (Math.abs(emp.gps.lat - rep.gps.lat) > 0.015 || Math.abs(emp.gps.lng - rep.gps.lng) > 0.02) {
        continue;
      }
      const d = calculateHaversineDistanceM(emp.gps, rep.gps);
      if (d <= maxWalkM && d < minDist) {
        minDist = d;
        closest = rep;
      }
    }
    if (closest) {
      return {
        label: `${closest.nom} (≤ ${maxWalkM} m)`,
        commune: closest.commune ? `${closest.commune}${closest.wilaya ? ` (${closest.wilaya})` : ''}` : '',
        distanceMarcheM: Math.round(minDist),
        coordsText: closest.gps ? `${closest.gps.lat.toFixed(5)}, ${closest.gps.lng.toFixed(5)}` : '',
        status: 'proximite',
        repereId: closest.id,
      };
    }
  }

  return {
    label: emp.gps ? `Non affecté (hors ${maxWalkM} m)` : 'Non affecté (sans GPS)',
    commune: '',
    distanceMarcheM: null,
    coordsText: '',
    status: 'non_affecte',
  };
}

function sanitizePdfText(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2014|\u2013/g, '-')
    .replace(/\u2192/g, '->')
    .replace(/\u2264/g, '<=')
    .replace(/\u2265/g, '>=')
    .replace(/\u2026/g, '...')
    .replace(/\u00B7/g, '|')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .trim();
}

function truncatePdfText(value: unknown, maxChars: number): string {
  const clean = sanitizePdfText(value);
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 3))}...`;
}

/**
 * Export Employees and their associated Pickup Points to CSV (EF-26, ENF-24)
 */
export function exportEmployeesToCsv(
  employees: Employee[],
  filename = 'employes_tosyali.csv',
  hideSensitive = false,
  config: GpsClassificationConfig = DEFAULT_GPS_CONFIG,
  allEmployeesContext: Employee[] = employees,
  reperes: Repere[] = []
) {
  const repereById = new Map(reperes.map((r) => [r.id, r]));
  const activeReperes = reperes.filter((r) => r.actif !== false && r.gps);

  const headers = [
    'Badge',
    'Nom',
    'Annee de Naissance',
    'Groupe',
    'Mode Ramassage',
    'Point de Ramassage',
    'Commune Point Ramassage',
    'Distance Marche (m)',
    'GPS Point Ramassage',
    'Wilaya',
    'Daira',
    'Commune',
    'Region',
    'Latitude',
    'Longitude',
    'Precision GPS (m)',
    'Niveau GPS',
    'Source Localisation',
    'Telephone',
    'Statut',
  ];

  const rows = employees.map((e) => {
    const cls = classerPrecisionGps(e, allEmployeesContext, config);
    const pickup = resolveEmployeePickupPoint(e, repereById, activeReperes);
    const birthYear = getEmployeeBirthYear(e);
    return [
      sanitizeCsvCell(e.badge),
      sanitizeCsvCell(e.nom),
      sanitizeCsvCell(birthYear ?? ''),
      sanitizeCsvCell(e.groupeId),
      sanitizeCsvCell(e.modeRamassage === 'domicile' ? 'Domicile' : 'Point de repère'),
      sanitizeCsvCell(pickup.label),
      sanitizeCsvCell(pickup.commune),
      sanitizeCsvCell(pickup.distanceMarcheM !== null ? pickup.distanceMarcheM : ''),
      sanitizeCsvCell(hideSensitive && pickup.status === 'domicile' ? 'Masqué' : pickup.coordsText),
      sanitizeCsvCell(e.wilaya),
      sanitizeCsvCell(e.daira),
      sanitizeCsvCell(e.commune),
      sanitizeCsvCell(e.region),
      sanitizeCsvCell(hideSensitive ? 'Masqué' : e.gps?.lat ?? ''),
      sanitizeCsvCell(hideSensitive ? 'Masqué' : e.gps?.lng ?? ''),
      sanitizeCsvCell(e.gpsPrecision ?? ''),
      sanitizeCsvCell(getGpsBadgeMeta(cls.niveau).label),
      sanitizeCsvCell(resolveLocationDataSource(e)),
      sanitizeCsvCell(hideSensitive ? 'Masqué' : e.telephone ?? ''),
      sanitizeCsvCell(e.actif ? 'Actif' : 'Inactif'),
    ];
  });

  const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  downloadFile(csvContent, filename, 'text/csv;charset=utf-8;');
}

export interface ExportEmployeesPdfOptions {
  filename?: string;
  title?: string;
  filterSummary?: string;
  hideSensitive?: boolean;
  allEmployeesContext?: Employee[];
}

export interface ExportEmployeesPdfResult {
  filename: string;
  exportedCount: number;
  attachedCount: number;
  domicileCount: number;
  unassignedCount: number;
}

/**
 * Export Employees and their associated Pickup Points to a structured multi-page A4 Landscape PDF.
 */
export function exportEmployeesToPdf(
  employees: Employee[],
  reperes: Repere[] = [],
  options: ExportEmployeesPdfOptions = {}
): ExportEmployeesPdfResult {
  const filename = options.filename || `employes_points_ramassage_${new Date().toISOString().slice(0, 10)}.pdf`;
  const title = options.title || 'Liste des Employés & Points de Ramassage Associés';
  const hideSensitive = Boolean(options.hideSensitive);
  const contextList = options.allEmployeesContext || employees;

  const repereById = new Map(reperes.map((r) => [r.id, r]));
  const activeReperes = reperes.filter((r) => r.actif !== false && r.gps);
  const dupIndex = buildGpsDuplicateIndex(contextList);

  let attachedCount = 0;
  let domicileCount = 0;
  let unassignedCount = 0;
  const stopHeadcounts = new Map<string, { nom: string; commune: string; count: number }>();

  const preparedRows = employees.map((emp) => {
    const pickup = resolveEmployeePickupPoint(emp, repereById, activeReperes);
    const validity = evaluateEmployeeGpsValidity(emp, dupIndex);

    if (pickup.status === 'rattache' || pickup.status === 'proximite') {
      attachedCount++;
      const key = pickup.repereId || pickup.label;
      const existing = stopHeadcounts.get(key);
      if (existing) {
        existing.count++;
      } else {
        stopHeadcounts.set(key, { nom: pickup.label, commune: pickup.commune, count: 1 });
      }
    } else if (pickup.status === 'domicile') {
      domicileCount++;
    } else {
      unassignedCount++;
    }

    const birthYear = getEmployeeBirthYear(emp);

    return {
      badge: emp.badge || '-',
      nom: emp.nom || '-',
      anneeNaissance: birthYear !== undefined ? String(birthYear) : '-',
      groupe: emp.groupeId || '-',
      localite: [emp.commune, emp.wilaya].filter(Boolean).join(', ') || '-',
      mode: emp.modeRamassage === 'domicile' ? 'Domicile' : 'Repère',
      pickupLabel: pickup.label,
      pickupStatus: pickup.status,
      marcheText: pickup.distanceMarcheM !== null ? `${pickup.distanceMarcheM} m` : '-',
      gpsStatusLabel: validity.label,
      gpsStatus: validity.status,
      telephone: hideSensitive ? 'Masqué' : emp.telephone || '-',
    };
  });

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageW = doc.internal.pageSize.getWidth(); // 297 mm
  const pageH = doc.internal.pageSize.getHeight(); // 210 mm
  const marginX = 10;
  const contentW = pageW - marginX * 2; // 277 mm
  const nowLabel = new Date().toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const cols = [
    { label: 'Badge', x: marginX, w: 21 },
    { label: 'Nom & Prénom', x: marginX + 21, w: 44 },
    { label: 'An. Nais.', x: marginX + 65, w: 15 },
    { label: 'Grp', x: marginX + 80, w: 11 },
    { label: 'Commune / Wilaya', x: marginX + 91, w: 35 },
    { label: 'Mode', x: marginX + 126, w: 18 },
    { label: 'Point de Ramassage Associé', x: marginX + 144, w: 57 },
    { label: 'Marche', x: marginX + 201, w: 16 },
    { label: 'Validité GPS', x: marginX + 217, w: 30 },
    { label: 'Téléphone', x: marginX + 247, w: 30 },
  ];

  const drawPageHeader = (isFirstPage: boolean): number => {
    // Top dark banner
    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, pageW, isFirstPage ? 22 : 15, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(isFirstPage ? 12 : 10);
    doc.text(sanitizePdfText(title), marginX, isFirstPage ? 9.5 : 8.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(203, 213, 225);
    const subtitle = `TransportOptim | ${SITE_TOSYALI.nom} (${SITE_TOSYALI.commune}) | Généré le ${nowLabel}`;
    doc.text(sanitizePdfText(subtitle), marginX, isFirstPage ? 15.5 : 13);

    if (isFirstPage && options.filterSummary) {
      doc.setFontSize(7.5);
      doc.setTextColor(148, 163, 184);
      doc.text(truncatePdfText(`Filtres : ${options.filterSummary}`, 130), marginX, 20);
    }

    let y = isFirstPage ? 26 : 19;

    // KPI summary cards on Page 1
    if (isFirstPage) {
      const kpis = [
        { label: 'Total Employés', value: String(employees.length), bg: [241, 245, 249], fg: [15, 23, 42] },
        { label: 'Rattachés à un Repère', value: String(attachedCount), bg: [239, 246, 255], fg: [29, 78, 216] },
        { label: 'Ramassage Domicile', value: String(domicileCount), bg: [236, 253, 245], fg: [4, 120, 87] },
        { label: 'Non Affectés / Sans GPS', value: String(unassignedCount), bg: [255, 251, 235], fg: [180, 83, 9] },
      ];
      const gap = 4;
      const cardW = (contentW - gap * (kpis.length - 1)) / kpis.length;
      const cardH = 13;

      kpis.forEach((kpi, idx) => {
        const cx = marginX + idx * (cardW + gap);
        doc.setFillColor(kpi.bg[0], kpi.bg[1], kpi.bg[2]);
        doc.setDrawColor(226, 232, 240);
        doc.roundedRect(cx, y, cardW, cardH, 1.8, 1.8, 'FD');

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.2);
        doc.setTextColor(100, 116, 139);
        doc.text(sanitizePdfText(kpi.label), cx + 3, y + 4.8);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        doc.setTextColor(kpi.fg[0], kpi.fg[1], kpi.fg[2]);
        doc.text(kpi.value, cx + 3, y + 10.6);
      });

      y += cardH + 4;
    }

    // Table header row
    doc.setFillColor(30, 41, 59);
    doc.rect(marginX, y, contentW, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(255, 255, 255);
    cols.forEach((col) => {
      doc.text(sanitizePdfText(col.label), col.x + 1.5, y + 4.7);
    });

    return y + 7;
  };

  let y = drawPageHeader(true);
  const rowH = 6.2;
  const maxY = pageH - 13;

  preparedRows.forEach((row, idx) => {
    if (y + rowH > maxY) {
      doc.addPage();
      y = drawPageHeader(false);
    }

    // Zebra striping
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(marginX, y, contentW, rowH, 'F');
    }

    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, y + rowH, marginX + contentW, y + rowH);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(15, 23, 42);
    doc.text(truncatePdfText(row.badge, 12), cols[0].x + 1.5, y + 4.2);

    doc.setFont('helvetica', 'normal');
    doc.text(truncatePdfText(row.nom, 26), cols[1].x + 1.5, y + 4.2);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    doc.text(truncatePdfText(row.anneeNaissance, 6), cols[2].x + 1.5, y + 4.2);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(51, 65, 85);
    doc.text(truncatePdfText(row.groupe, 6), cols[3].x + 1.5, y + 4.2);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    doc.text(truncatePdfText(row.localite, 21), cols[4].x + 1.5, y + 4.2);

    doc.text(truncatePdfText(row.mode, 10), cols[5].x + 1.5, y + 4.2);

    // Pickup point highlighted by status
    if (row.pickupStatus === 'rattache' || row.pickupStatus === 'proximite') {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(29, 78, 216);
    } else if (row.pickupStatus === 'domicile') {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(4, 120, 87);
    } else {
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(180, 83, 9);
    }
    doc.text(truncatePdfText(row.pickupLabel, 34), cols[6].x + 1.5, y + 4.2);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text(truncatePdfText(row.marcheText, 9), cols[7].x + 1.5, y + 4.2);

    // GPS validity color
    if (row.gpsStatus === 'valide') {
      doc.setTextColor(4, 120, 87);
    } else if (row.gpsStatus === 'non_valide') {
      doc.setTextColor(180, 83, 9);
    } else {
      doc.setTextColor(190, 18, 60);
    }
    doc.text(truncatePdfText(row.gpsStatusLabel, 17), cols[8].x + 1.5, y + 4.2);

    doc.setTextColor(71, 85, 105);
    doc.text(truncatePdfText(row.telephone, 18), cols[9].x + 1.5, y + 4.2);

    y += rowH;
  });

  // Compact Pickup Points Headcount Recap if stops are associated
  const topStops = Array.from(stopHeadcounts.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 18);

  if (topStops.length > 0) {
    const neededHeight = 14 + Math.ceil(topStops.length / 3) * 6;
    if (y + neededHeight > maxY) {
      doc.addPage();
      doc.setFillColor(15, 23, 42);
      doc.rect(0, 0, pageW, 15, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.text(sanitizePdfText('Synthèse par Point de Ramassage'), marginX, 9.5);
      y = 20;
    } else {
      y += 6;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(
      sanitizePdfText(`Répartition par Point de Ramassage (${stopHeadcounts.size} point(s) utilisés)`),
      marginX,
      y
    );
    y += 3.5;

    const colCount = 3;
    const cellW = (contentW - 8) / colCount;
    topStops.forEach((stop, i) => {
      const colIdx = i % colCount;
      const rowIdx = Math.floor(i / colCount);
      const cx = marginX + colIdx * (cellW + 4);
      const cy = y + rowIdx * 6;
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.rect(cx, cy, cellW, 5.2, 'FD');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(30, 41, 59);
      doc.text(truncatePdfText(stop.nom, 38), cx + 1.5, cy + 3.6);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(29, 78, 216);
      doc.text(`${stop.count} emp.`, cx + cellW - 2, cy + 3.6, { align: 'right' });
    });
  }

  // Page numbers footer across all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, pageH - 9, pageW - marginX, pageH - 9);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(
      sanitizePdfText(`TransportOptim Tosyali Algérie - Export Employés & Points de Ramassage (${employees.length} salarié(s))`),
      marginX,
      pageH - 4.8
    );
    doc.text(`Page ${p} / ${totalPages}`, pageW - marginX, pageH - 4.8, { align: 'right' });
  }

  doc.save(filename);

  return {
    filename,
    exportedCount: employees.length,
    attachedCount,
    domicileCount,
    unassignedCount,
  };
}

/**
 * Export Scenario Lines to CSV (EF-57)
 */
export function exportLinesToCsv(
  lignes: LigneOptimisee[],
  filename = 'lignes_optimisees.csv',
  periodePlanningReel?: { debut: string; fin: string }
) {
  const periodLabel = periodePlanningReel
    ? `${periodePlanningReel.debut} -> ${periodePlanningReel.fin}`
    : '';
  const headers = [
    'Ligne',
    'Vehicule',
    'Capacite',
    'Tranche',
    'Sens',
    'Heure Depart',
    'Heure Arrivee',
    'Distance (km)',
    'Duree (min)',
    'Passagers',
    'Remplissage (%)',
    'Cout (DZD)',
    'Nombre Arrets',
    ...(periodLabel ? ['Periode Planning Reel'] : []),
  ];

  const rows = lignes.map((l) => [
    sanitizeCsvCell(l.nom),
    sanitizeCsvCell(l.nomVehicule),
    sanitizeCsvCell(l.capaciteMax),
    sanitizeCsvCell(l.tranche),
    sanitizeCsvCell(l.sens),
    sanitizeCsvCell(l.heureDepart),
    sanitizeCsvCell(l.heureArriveeSite),
    sanitizeCsvCell(l.distanceTotaleKm),
    sanitizeCsvCell(l.dureeTotaleMin),
    sanitizeCsvCell(l.passagersTotal),
    sanitizeCsvCell(l.tauxRemplissagePct),
    sanitizeCsvCell(l.coutEstimeDzd),
    sanitizeCsvCell(l.arrets.length),
    ...(periodLabel ? [sanitizeCsvCell(periodLabel)] : []),
  ]);

  const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  downloadFile(csvContent, filename, 'text/csv;charset=utf-8;');
}

/**
 * Export Uncollected Employees to CSV (EF-102)
 */
export function exportNonRamassesToCsv(nonRamasses: NonRamasse[], filename = 'employes_non_ramasses.csv') {
  const headers = ['Badge', 'Nom', 'Groupe', 'Shift', 'Adresse', 'Commune', 'Wilaya', 'Raison', 'Action Suggeree'];
  const rows = nonRamasses.map((nr) => [
    sanitizeCsvCell(nr.badge),
    sanitizeCsvCell(nr.nom),
    sanitizeCsvCell(nr.groupe),
    sanitizeCsvCell(nr.shift),
    sanitizeCsvCell(nr.adresse),
    sanitizeCsvCell(nr.commune),
    sanitizeCsvCell(nr.wilaya),
    sanitizeCsvCell(nr.raison),
    sanitizeCsvCell(nr.actionSuggeree),
  ]);

  const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  downloadFile(csvContent, filename, 'text/csv;charset=utf-8;');
}

function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Export Scenario to KML format for Google Earth / GIS tools (EF-57)
 */
export function exportScenarioToKml(scenario: ScenarioOptimisation, filename = 'tournees_tosyali.kml') {
  const placemarks: string[] = [];
  const siteHub = getConvergenceSiteEndpoint();
  const departureStops = resolveScenarioDepartureStops(scenario);

  // Point de convergence global (toujours Site Tosyali Algérie)
  placemarks.push(`
    <Placemark>
      <name>${escapeXml(siteHub.nom)}</name>
      <description>Point de convergence global (Aller/Retour) — Zone Industrielle ${escapeXml(SITE_TOSYALI.commune)}, Wilaya d'${escapeXml(SITE_TOSYALI.wilaya)} (${siteHub.gps.lat}, ${siteHub.gps.lng})</description>
      <Point>
        <coordinates>${siteHub.gps.lng},${siteHub.gps.lat},0</coordinates>
      </Point>
    </Placemark>`);

  // Points de départ dédiés par ligne (Aller) / Terminus (Retour)
  departureStops.forEach((dp) => {
    placemarks.push(`
    <Placemark>
      <name>★ Départ ligne : ${escapeXml(dp.nom)}</name>
      <description>Point de départ dédié de ligne (Aller) / Terminus (Retour) — ${escapeXml(dp.commune || '')} (${dp.gps.lat}, ${dp.gps.lng})</description>
      <Point>
        <coordinates>${dp.gps.lng},${dp.gps.lat},0</coordinates>
      </Point>
    </Placemark>`);
  });

  scenario.lignes.forEach((ligne) => {
    const safeLigneNom = escapeXml(ligne.nom);
    const safeVehicule = escapeXml(ligne.nomVehicule);

    // Add Stop Placemarks
    ligne.arrets.forEach((arret) => {
      placemarks.push(`
    <Placemark>
      <name>${arret.ordre}. ${escapeXml(arret.nomArret)}</name>
      <description>Ligne: ${safeLigneNom}&#10;Heure: ${escapeXml(arret.heurePassage)}&#10;Passagers: ${arret.nombrePassagers}</description>
      <Point>
        <coordinates>${arret.gps.lng},${arret.gps.lat},0</coordinates>
      </Point>
    </Placemark>`);
    });

    // Add Route Polyline
    const coordinatesString = ligne.polylineCoords.map((coord) => `${coord[1]},${coord[0]},0`).join(' ');
    placemarks.push(`
    <Placemark>
      <name>${safeLigneNom} - Tracé</name>
      <description>Véhicule: ${safeVehicule}&#10;Passagers: ${ligne.passagersTotal}/${ligne.capaciteMax}</description>
      <LineString>
        <tessellate>1</tessellate>
        <coordinates>${coordinatesString}</coordinates>
      </LineString>
    </Placemark>`);
  });

  const periodSuffix = scenario.parametres.periodePlanningReel
    ? ` | Période planning réel : ${scenario.parametres.periodePlanningReel.debut} -> ${scenario.parametres.periodePlanningReel.fin}`
    : '';
  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapeXml(scenario.nom)}</name>
    <description>TransportOptim Tosyali Algérie - ${escapeXml(scenario.dateApplication)} (${escapeXml(scenario.tranche)})${escapeXml(periodSuffix)}</description>
    ${placemarks.join('\n')}
  </Document>
</kml>`;

  downloadFile(kml, filename, 'application/vnd.google-earth.kml+xml');
}

/**
 * Export Reperes to CSV
 */
export function exportReperesToCsv(reperes: Repere[], filename = 'reperes_tosyali.csv') {
  const headers = [
    'Nom',
    'Adresse',
    'Wilaya',
    'Daira',
    'Commune',
    'Region',
    'Latitude',
    'Longitude',
    'Rayon Marche (m)',
    'Type',
    'Capacite',
    'Verrouille',
    'Depart Circuit',
    'Statut',
    'Effectif Rattache',
  ];

  const rows = reperes.map((r) => [
    sanitizeCsvCell(r.nom),
    sanitizeCsvCell(r.adresse),
    sanitizeCsvCell(r.wilaya),
    sanitizeCsvCell(r.daira),
    sanitizeCsvCell(r.commune),
    sanitizeCsvCell(r.region),
    sanitizeCsvCell(r.gps.lat),
    sanitizeCsvCell(r.gps.lng),
    sanitizeCsvCell(r.rayonMarcheM),
    sanitizeCsvCell(r.type),
    sanitizeCsvCell(r.capaciteAttente),
    sanitizeCsvCell(r.verrouille ? 'Oui' : 'Non'),
    sanitizeCsvCell(r.estDepartCircuit ? 'Oui' : 'Non'),
    sanitizeCsvCell(r.statut),
    sanitizeCsvCell(r.effectifRattache || 0),
  ]);

  const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
  downloadFile(csvContent, filename, 'text/csv;charset=utf-8;');
}

/**
 * Export Vehicles to CSV
 */
export function exportVehiculesToCsv(vehicules: Vehicule[], filename = 'vehicules_tosyali.csv') {
  const headers = [
    'Numero Bus',
    'Nom',
    'Type',
    'Capacite',
    'Immatriculation',
    'Prestataire',
    'Cout / Km (DZD)',
    'Cout Fixe / Jour (DZD)',
    'Statut',
  ];

  const rows = vehicules.map((v) => [
    sanitizeCsvCell(v.numeroBus),
    sanitizeCsvCell(v.nom),
    sanitizeCsvCell(v.type),
    sanitizeCsvCell(v.capacite),
    sanitizeCsvCell(v.immatriculation),
    sanitizeCsvCell(v.prestataire),
    sanitizeCsvCell(v.coutKmDzd ?? ''),
    sanitizeCsvCell(v.coutFixeJourDzd ?? ''),
    sanitizeCsvCell(v.statut),
  ]);

  const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
  downloadFile(csvContent, filename, 'text/csv;charset=utf-8;');
}

/**
 * Export Monthly Projection to CSV
 */
export function exportProjectionsToCsv(proj: ProjectionMensuelle, filename = 'projection_mensuelle_tosyali.csv') {
  const headers = [
    'Date',
    'Jour',
    'Groupe en Repos',
    'Effectif Repos',
    'Shift Nuit',
    'Shift Jour',
    'Shift Soir',
    'Lignes Requises',
    'Passagers Total',
    'Km Total',
    'Cout Jour (DZD)',
  ];

  const rows = proj.jours.map((j) => [
    sanitizeCsvCell(j.date),
    sanitizeCsvCell(j.jourNom),
    sanitizeCsvCell(j.groupeEnRepos),
    sanitizeCsvCell(j.effectifRepos),
    sanitizeCsvCell(j.effectifsShift.NUIT),
    sanitizeCsvCell(j.effectifsShift.JOUR),
    sanitizeCsvCell(j.effectifsShift.SOIR),
    sanitizeCsvCell(j.lignesRequises),
    sanitizeCsvCell(j.passagersTotal),
    sanitizeCsvCell(j.kmTotal),
    sanitizeCsvCell(j.coutJourDzd),
  ]);

  const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
  downloadFile(csvContent, filename, 'text/csv;charset=utf-8;');
}

/**
 * Export Plan de ramassage par employé (CSV) with formula neutralization (ENF-24)
 */
export function exportPlanRamassageParEmployeToCsv(
  scenario: ScenarioOptimisation,
  employees: Employee[],
  filename = 'plan_ramassage_par_employe.csv'
) {
  const periodLabel = scenario.parametres.periodePlanningReel
    ? `${scenario.parametres.periodePlanningReel.debut} -> ${scenario.parametres.periodePlanningReel.fin}`
    : '';
  const headers = [
    'Badge',
    'Nom',
    'Annee de Naissance',
    'Commune',
    'Ligne',
    'Numero Bus',
    'Arret',
    'Heure de Passage',
    ...(periodLabel ? ['Periode Planning Reel'] : []),
  ];
  const empMap = new Map(employees.map((e) => [e.id, e]));
  const rows: string[][] = [];

  scenario.lignes.forEach((ligne) => {
    ligne.arrets.forEach((arret) => {
      arret.passagersIds.forEach((empId) => {
        const emp = empMap.get(empId);
        const birthYear = getEmployeeBirthYear(emp);
        rows.push([
          sanitizeCsvCell(emp?.badge || empId),
          sanitizeCsvCell(emp?.nom || 'Employé Inconnu'),
          sanitizeCsvCell(birthYear ?? ''),
          sanitizeCsvCell(emp?.commune || ligne.communesDesservies?.[0] || 'Inconnue'),
          sanitizeCsvCell(ligne.nom),
          sanitizeCsvCell(ligne.nomVehicule),
          sanitizeCsvCell(arret.nomArret),
          sanitizeCsvCell(arret.heurePassage),
          ...(periodLabel ? [sanitizeCsvCell(periodLabel)] : []),
        ]);
      });
    });
  });

  const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  downloadFile(csvContent, filename, 'text/csv;charset=utf-8;');
}

/**
 * Export employees to process / revalidate to CSV with formula neutralisation
 * Columns: Badge (Matricule), Nom, Commune, Daïra, Wilaya, Niveau (badge), Source, Téléphone
 */
export function exportEmployeesATraiterToCsv(
  employees: Employee[],
  allEmployees: Employee[] = employees,
  hideSensitive = false,
  filename = 'employes_a_revalider.csv',
  config: GpsClassificationConfig = DEFAULT_GPS_CONFIG
) {
  const headers = [
    'Badge',
    'Nom',
    'Année de Naissance',
    'Commune',
    'Daïra',
    'Wilaya',
    'Niveau',
    'Source Localisation',
    'Source',
    'Téléphone',
  ];

  const rows = employees.map((e) => {
    const cls = classerPrecisionGps(e, allEmployees, config);
    const meta = getGpsBadgeMeta(cls.niveau);
    const birthYear = getEmployeeBirthYear(e);
    return [
      sanitizeCsvCell(e.badge),
      sanitizeCsvCell(e.nom),
      sanitizeCsvCell(birthYear ?? ''),
      sanitizeCsvCell(e.commune),
      sanitizeCsvCell(e.daira),
      sanitizeCsvCell(e.wilaya),
      sanitizeCsvCell(meta.label),
      sanitizeCsvCell(resolveLocationDataSource(e)),
      sanitizeCsvCell(e.gpsSource || 'import'),
      sanitizeCsvCell(hideSensitive ? 'Masqué' : e.telephone || ''),
    ];
  });

  const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  downloadFile(csvContent, filename, 'text/csv;charset=utf-8;');
}

export interface ExportScenarioPdfOptions {
  filename?: string;
  vehicules?: Vehicule[];
  hideSensitive?: boolean;
  includePassengerLists?: boolean;
  singleLigneId?: string;
}

export interface ExportScenarioPdfResult {
  filename: string;
  linesCount: number;
  passengersCount: number;
  nonRamassesCount: number;
  pagesCount: number;
}

function formatPdfNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

function parseHexToRgb(hex?: string): [number, number, number] {
  const clean = String(hex || '').replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return [29, 78, 216]; // Default TransportOptim blue
}

function sanitizeFilenameSlug(value: string): string {
  return (
    String(value || 'scenario')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'scenario'
  );
}

function formatDirectionLabel(sens: ScenarioOptimisation['sens']): string {
  if (sens === 'aller') return 'Aller (Domicile -> Site)';
  if (sens === 'retour') return 'Retour (Site -> Domicile)';
  return 'Aller-Retour Couplé';
}

function formatNonRamasseReason(raison: NonRamasse['raison']): string {
  const labels: Record<NonRamasse['raison'], string> = {
    capacite: 'Capacité flotte',
    duree_max: 'Durée max dépassée',
    hors_zone: 'Hors zone',
    sans_gps: 'Sans GPS',
    aucun_vehicule: 'Aucun véhicule',
    absent: 'Absent',
    ecart_shift_sans_place: 'Écart de shift sans place',
  };
  return labels[raison] || raison;
}

/**
 * Export the active Optimization Scenario to a printable multi-page A4 Landscape PDF
 * designed for field coordination (list of bus lines, KPIs, stops, schedules, and associated employee headcounts).
 */
export function exportScenarioToPdf(
  scenario: ScenarioOptimisation,
  employees: Employee[],
  options: ExportScenarioPdfOptions = {}
): ExportScenarioPdfResult {
  const hideSensitive = Boolean(options.hideSensitive);
  const includePassengerLists = options.includePassengerLists !== false;
  const targetLignes = options.singleLigneId
    ? scenario.lignes.filter((l) => l.id === options.singleLigneId)
    : scenario.lignes;

  const isSingleLineMode = Boolean(options.singleLigneId && targetLignes.length === 1);
  const dateTag = scenario.dateApplication || new Date().toISOString().slice(0, 10);
  const slug = sanitizeFilenameSlug(isSingleLineMode ? targetLignes[0].nom : scenario.nom);
  const filename =
    options.filename ||
    (isSingleLineMode
      ? `feuille_route_${slug}_${dateTag}.pdf`
      : `coordination_terrain_${slug}_${dateTag}.pdf`);

  const empById = new Map<string, Employee>();
  const empByBadge = new Map<string, Employee>();
  employees.forEach((emp) => {
    empById.set(emp.id, emp);
    if (emp.badge) {
      empByBadge.set(emp.badge.trim().toUpperCase(), emp);
    }
  });

  const vehiculeById = new Map<string, Vehicule>();
  (options.vehicules || []).forEach((v) => vehiculeById.set(v.id, v));

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageW = doc.internal.pageSize.getWidth(); // 297 mm
  const pageH = doc.internal.pageSize.getHeight(); // 210 mm
  const marginX = 10;
  const contentW = pageW - marginX * 2; // 277 mm
  const maxY = pageH - 14;

  const nowLabel = new Date().toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const totalPassengers = targetLignes.reduce((sum, l) => sum + (l.passagersTotal || 0), 0);
  const totalCapacity = targetLignes.reduce((sum, l) => sum + (l.capaciteMax || 0), 0);
  const totalStops = targetLignes.reduce((sum, l) => sum + l.arrets.length, 0);
  const totalDistanceKm = Number(
    targetLignes.reduce((sum, l) => sum + (l.distanceTotaleKm || 0), 0).toFixed(1)
  );
  const avgFillPct = totalCapacity > 0 ? Math.round((totalPassengers / totalCapacity) * 100) : 0;
  const nonRamassesList = isSingleLineMode ? [] : scenario.nonRamasses || [];

  const drawBanner = (titleText: string, subtitleText: string, compact = false): number => {
    const h = compact ? 15 : 21;
    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, pageW, h, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(compact ? 10 : 12);
    doc.text(sanitizePdfText(titleText), marginX, compact ? 8.2 : 9.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(203, 213, 225);
    doc.text(sanitizePdfText(subtitleText), marginX, compact ? 12.8 : 15.2);

    if (!compact) {
      doc.setFontSize(7.2);
      doc.setTextColor(148, 163, 184);
      doc.text(
        sanitizePdfText(
          `Statut : ${String(scenario.statut || 'brouillon').toUpperCase()} | Sens : ${formatDirectionLabel(scenario.sens)} | Auteur : ${scenario.auteur || 'Planificateur'} | Généré le ${nowLabel}`
        ),
        marginX,
        19.2
      );
    }

    return h + 4;
  };

  const siteHub = getConvergenceSiteEndpoint();
  const departureStops = resolveScenarioDepartureStops(scenario);
  const endpointLocationLabel = `${siteHub.nom} (${siteHub.commune})`;
  const mainTitle = isSingleLineMode
    ? `Feuille de Route & Effectifs — ${targetLignes[0].nom}`
    : `Plan de Transport & Coordination Terrain — ${scenario.nom}`;
  const departPdfSuffix =
    departureStops.length > 0
      ? ` | Départ(s) dédié(s) : ${departureStops.map((d) => d.nom).join(', ')}`
      : '';
  const periodPdfSuffix = scenario.parametres.periodePlanningReel
    ? ` | Période planning réel : ${scenario.parametres.periodePlanningReel.debut} -> ${scenario.parametres.periodePlanningReel.fin}`
    : '';
  const mainSubtitle = `TransportOptim | Convergence : ${endpointLocationLabel} | Date : ${dateTag} | Tranche : ${scenario.tranche} | ${scenario.sens === 'retour' ? 'Départ site' : 'Arrivée site'} : ${scenario.parametres.heureArriveeSite}${departPdfSuffix}${periodPdfSuffix}`;

  let y = drawBanner(mainTitle, mainSubtitle, false);

  // =========================================================================
  // KPI SUMMARY CARDS (Page 1)
  // =========================================================================
  const kpis = isSingleLineMode
    ? [
        {
          label: 'Véhicule Assigné',
          value: truncatePdfText(targetLignes[0].nomVehicule, 22),
          bg: [241, 245, 249],
          fg: [15, 23, 42],
        },
        {
          label: 'Effectif à Bord',
          value: `${targetLignes[0].passagersTotal} / ${targetLignes[0].capaciteMax} (${targetLignes[0].tauxRemplissagePct}%)`,
          bg: [239, 246, 255],
          fg: [29, 78, 216],
        },
        {
          label: 'Horaires',
          value: `${targetLignes[0].heureDepart} -> ${targetLignes[0].heureArriveeSite}`,
          bg: [236, 253, 245],
          fg: [4, 120, 87],
        },
        {
          label: 'Arrêts',
          value: `${targetLignes[0].arrets.length} point(s)`,
          bg: [248, 250, 252],
          fg: [51, 65, 85],
        },
        {
          label: 'Distance / Durée',
          value: `${targetLignes[0].distanceTotaleKm} km | ${targetLignes[0].dureeTotaleMin} min`,
          bg: [248, 250, 252],
          fg: [51, 65, 85],
        },
      ]
    : [
        {
          label: 'Bus Mobilisés',
          value: String(scenario.indicateurs.nombreBusUtilises || targetLignes.length),
          bg: [241, 245, 249],
          fg: [15, 23, 42],
        },
        {
          label: 'Passagers Transportés',
          value: `${formatPdfNumber(totalPassengers)} / ${formatPdfNumber(totalCapacity)} (${avgFillPct}%)`,
          bg: [239, 246, 255],
          fg: [29, 78, 216],
        },
        {
          label: 'Non Ramassés',
          value: String(nonRamassesList.length),
          bg: nonRamassesList.length > 0 ? [255, 241, 242] : [236, 253, 245],
          fg: nonRamassesList.length > 0 ? [190, 18, 60] : [4, 120, 87],
        },
        {
          label: 'Distance / Arrêts',
          value: `${totalDistanceKm} km | ${totalStops} arrêts`,
          bg: [248, 250, 252],
          fg: [51, 65, 85],
        },
        {
          label: 'Durée Max / Coût Est.',
          value: `${scenario.indicateurs.dureeMaxTrajetMin} min | ${formatPdfNumber(scenario.indicateurs.coutTotalDzd)} DZD`,
          bg: [248, 250, 252],
          fg: [51, 65, 85],
        },
      ];

  const kpiGap = 3.5;
  const kpiW = (contentW - kpiGap * (kpis.length - 1)) / kpis.length;
  const kpiH = 13;

  kpis.forEach((kpi, idx) => {
    const cx = marginX + idx * (kpiW + kpiGap);
    doc.setFillColor(kpi.bg[0], kpi.bg[1], kpi.bg[2]);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(cx, y, kpiW, kpiH, 1.6, 1.6, 'FD');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(sanitizePdfText(kpi.label), cx + 2.5, y + 4.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(kpi.fg[0], kpi.fg[1], kpi.fg[2]);
    doc.text(sanitizePdfText(kpi.value), cx + 2.5, y + 10.3);
  });

  y += kpiH + 5;

  // =========================================================================
  // SECTION 1: SUMMARY TABLE OF BUS LINES & HEADCOUNTS (Full Scenario Mode)
  // =========================================================================
  if (!isSingleLineMode) {
    const summaryCols = [
      { label: '#', x: marginX, w: 9 },
      { label: 'Ligne de Bus', x: marginX + 9, w: 56 },
      { label: 'Véhicule / Immat.', x: marginX + 65, w: 40 },
      { label: 'Horaires', x: marginX + 105, w: 28 },
      { label: 'Effectif', x: marginX + 133, w: 22 },
      { label: 'Rempl.', x: marginX + 155, w: 16 },
      { label: 'Arrêts', x: marginX + 171, w: 14 },
      { label: 'Dist. / Durée', x: marginX + 185, w: 28 },
      { label: 'Communes / Zones Desservies', x: marginX + 213, w: 64 },
    ];

    const drawSummaryHeader = () => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text(
        sanitizePdfText(`1. Synthèse des Lignes de Bus & Effectifs Associés (${targetLignes.length} ligne(s))`),
        marginX,
        y
      );
      y += 3;

      doc.setFillColor(30, 41, 59);
      doc.rect(marginX, y, contentW, 6.8, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.3);
      doc.setTextColor(255, 255, 255);
      summaryCols.forEach((col) => {
        doc.text(sanitizePdfText(col.label), col.x + 1.5, y + 4.5);
      });
      y += 6.8;
    };

    drawSummaryHeader();

    const sumRowH = 6.5;
    targetLignes.forEach((ligne, idx) => {
      if (y + sumRowH > maxY) {
        doc.addPage();
        y = drawBanner(mainTitle, mainSubtitle, true);
        drawSummaryHeader();
      }

      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(marginX, y, contentW, sumRowH, 'F');
      }

      doc.setDrawColor(226, 232, 240);
      doc.line(marginX, y + sumRowH, marginX + contentW, y + sumRowH);

      // Color bar matching route
      const [r, g, b] = parseHexToRgb(ligne.couleurTrace);
      doc.setFillColor(r, g, b);
      doc.rect(marginX, y, 1.5, sumRowH, 'F');

      const veh = vehiculeById.get(ligne.vehiculeId);
      const vehLabel = veh?.immatriculation
        ? `${ligne.nomVehicule} (${veh.immatriculation})`
        : ligne.nomVehicule;
      const zonesRaw =
        ligne.communesDesservies && ligne.communesDesservies.length > 0
          ? ligne.communesDesservies.join(', ')
          : ligne.arrets
              .slice(0, 3)
              .map((a) => a.nomArret)
              .join(' · ');
      const zones = ligne.pointDepartNom
        ? `[Départ : ${ligne.pointDepartNom}] ${zonesRaw}`
        : zonesRaw;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(71, 85, 105);
      doc.text(String(idx + 1).padStart(2, '0'), summaryCols[0].x + 2.2, y + 4.4);

      doc.setTextColor(15, 23, 42);
      doc.text(truncatePdfText(ligne.nom, 34), summaryCols[1].x + 1.5, y + 4.4);

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(51, 65, 85);
      doc.text(truncatePdfText(vehLabel, 24), summaryCols[2].x + 1.5, y + 4.4);

      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(
        truncatePdfText(`${ligne.heureDepart} -> ${ligne.heureArriveeSite}`, 16),
        summaryCols[3].x + 1.5,
        y + 4.4
      );

      doc.setTextColor(29, 78, 216);
      doc.text(`${ligne.passagersTotal} / ${ligne.capaciteMax}`, summaryCols[4].x + 1.5, y + 4.4);

      if (ligne.tauxRemplissagePct >= 80) {
        doc.setTextColor(4, 120, 87);
      } else if (ligne.tauxRemplissagePct >= 50) {
        doc.setTextColor(29, 78, 216);
      } else {
        doc.setTextColor(180, 83, 9);
      }
      doc.text(`${ligne.tauxRemplissagePct}%`, summaryCols[5].x + 1.5, y + 4.4);

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(51, 65, 85);
      doc.text(String(ligne.arrets.length), summaryCols[6].x + 1.5, y + 4.4);

      doc.text(
        truncatePdfText(`${ligne.distanceTotaleKm} km | ${ligne.dureeTotaleMin} min`, 18),
        summaryCols[7].x + 1.5,
        y + 4.4
      );

      doc.setTextColor(71, 85, 105);
      doc.text(truncatePdfText(zones || '-', 42), summaryCols[8].x + 1.5, y + 4.4);

      y += sumRowH;
    });

    // Totals row
    if (y + 7 > maxY) {
      doc.addPage();
      y = drawBanner(mainTitle, mainSubtitle, true);
    }
    doc.setFillColor(241, 245, 249);
    doc.rect(marginX, y, contentW, 7, 'F');
    doc.setDrawColor(148, 163, 184);
    doc.line(marginX, y, marginX + contentW, y);
    doc.line(marginX, y + 7, marginX + contentW, y + 7);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(15, 23, 42);
    doc.text(
      sanitizePdfText(`TOTAL FLOTTE (${targetLignes.length} bus)`),
      summaryCols[1].x + 1.5,
      y + 4.7
    );
    doc.setTextColor(29, 78, 216);
    doc.text(
      `${formatPdfNumber(totalPassengers)} / ${formatPdfNumber(totalCapacity)}`,
      summaryCols[4].x + 1.5,
      y + 4.7
    );
    doc.setTextColor(4, 120, 87);
    doc.text(`${avgFillPct}%`, summaryCols[5].x + 1.5, y + 4.7);
    doc.setTextColor(15, 23, 42);
    doc.text(String(totalStops), summaryCols[6].x + 1.5, y + 4.7);
    doc.text(`${totalDistanceKm} km`, summaryCols[7].x + 1.5, y + 4.7);

    y += 11;
  }

  // =========================================================================
  // SECTION 2: DETAILED LINE SHEETS (STOPS, SCHEDULES & PASSENGER LISTS)
  // =========================================================================
  if (includePassengerLists && targetLignes.length > 0) {
    // Start detailed sheets on a clean new page for multi-line scenarios
    if (!isSingleLineMode && y > 65) {
      doc.addPage();
      y = drawBanner(
        `Fiches Détaillées par Ligne & Effectifs — ${scenario.nom}`,
        mainSubtitle,
        true
      );
    }

    const stopCols = [
      { label: 'Ord.', x: marginX, w: 11 },
      { label: 'Heure', x: marginX + 11, w: 16 },
      { label: "Point d'Arrêt / Repère", x: marginX + 27, w: 66 },
      { label: 'Eff.', x: marginX + 93, w: 15 },
      {
        label: hideSensitive
          ? 'Effectif Associé (Matricule · Nom · Groupe)'
          : 'Effectif Associé (Matricule · Nom · Groupe · Tél.)',
        x: marginX + 108,
        w: 169,
      },
    ];

    const drawLineBlockHeader = (ligne: LigneOptimisee, lineIndex: number, continued = false) => {
      const [r, g, b] = parseHexToRgb(ligne.couleurTrace);
      const veh = vehiculeById.get(ligne.vehiculeId);
      const vehInfo = [
        ligne.nomVehicule,
        veh?.immatriculation ? `Immat: ${veh.immatriculation}` : '',
        veh?.prestataire ? veh.prestataire : '',
      ]
        .filter(Boolean)
        .join(' | ');

      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(203, 213, 225);
      doc.rect(marginX, y, contentW, 10.5, 'FD');

      doc.setFillColor(r, g, b);
      doc.rect(marginX, y, 2.5, 10.5, 'F');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      const titleSuffix = continued ? ' (suite)' : '';
      const departBadgeText = ligne.pointDepartNom ? ` [Départ : ${ligne.pointDepartNom}]` : '';
      doc.text(
        truncatePdfText(`Ligne ${String(lineIndex + 1).padStart(2, '0')} : ${ligne.nom}${departBadgeText}${titleSuffix}`, 74),
        marginX + 4.5,
        y + 4.5
      );

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(71, 85, 105);
      doc.text(truncatePdfText(vehInfo, 72), marginX + 4.5, y + 8.8);

      // Right-aligned metrics on line banner
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(29, 78, 216);
      doc.text(
        sanitizePdfText(
          `Effectif : ${ligne.passagersTotal} / ${ligne.capaciteMax} (${ligne.tauxRemplissagePct}%)`
        ),
        marginX + contentW - 2.5,
        y + 4.5,
        { align: 'right' }
      );

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(51, 65, 85);
      doc.text(
        sanitizePdfText(
          `Départ ${ligne.heureDepart} -> Arrivée ${ligne.heureArriveeSite} | ${ligne.distanceTotaleKm} km | ${ligne.dureeTotaleMin} min`
        ),
        marginX + contentW - 2.5,
        y + 8.8,
        { align: 'right' }
      );

      y += 10.5;

      // Table column header
      doc.setFillColor(30, 41, 59);
      doc.rect(marginX, y, contentW, 6, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(255, 255, 255);
      stopCols.forEach((col) => {
        doc.text(sanitizePdfText(col.label), col.x + 1.5, y + 4.1);
      });
      y += 6;
    };

    targetLignes.forEach((ligne, lineIdx) => {
      // Ensure at least header + 1 stop fits on current page
      if (y + 28 > maxY) {
        doc.addPage();
        y = drawBanner(
          isSingleLineMode ? mainTitle : `Fiches Détaillées par Ligne & Effectifs — ${scenario.nom}`,
          mainSubtitle,
          true
        );
      }

      drawLineBlockHeader(ligne, lineIdx, false);

      ligne.arrets.forEach((arret, stopIdx) => {
        // Resolve passengers for this stop
        const passengerEntries = (arret.passagersIds || []).map((pid) => {
          const emp = empById.get(pid) || empByBadge.get(String(pid).trim().toUpperCase());
          if (!emp) return sanitizePdfText(pid);
          const parts = [emp.badge, emp.nom, emp.groupeId];
          if (!hideSensitive && emp.telephone) {
            parts.push(emp.telephone);
          }
          return sanitizePdfText(parts.filter(Boolean).join(' - '));
        });

        const passengersText =
          passengerEntries.length > 0
            ? passengerEntries.join('  |  ')
            : `${arret.nombrePassagers} passager(s) affecté(s)`;

        const stopTag = arret.estRamassageDomicile
          ? ' [Domicile]'
          : (arret.busPartagesCount || 1) > 1
          ? ` [Partagé ${arret.lotPickupIndex || 1}/${arret.busPartagesCount}]`
          : '';
        const stopNameText = sanitizePdfText(`${arret.nomArret}${stopTag}`);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.8);
        const stopNameLines = doc.splitTextToSize(stopNameText, stopCols[2].w - 3) as string[];
        const passengerLines = doc.splitTextToSize(passengersText, stopCols[4].w - 3) as string[];
        const maxLines = Math.max(1, stopNameLines.length, passengerLines.length);
        const lineHeight = 3.5;
        const rowH = Math.max(6.2, maxLines * lineHeight + 2.4);

        if (y + rowH > maxY) {
          doc.addPage();
          y = drawBanner(
            isSingleLineMode ? mainTitle : `Fiches Détaillées par Ligne & Effectifs — ${scenario.nom}`,
            mainSubtitle,
            true
          );
          drawLineBlockHeader(ligne, lineIdx, true);
        }

        if (stopIdx % 2 === 1) {
          doc.setFillColor(248, 250, 252);
          doc.rect(marginX, y, contentW, rowH, 'F');
        }

        doc.setDrawColor(226, 232, 240);
        doc.line(marginX, y + rowH, marginX + contentW, y + rowH);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7);
        doc.setTextColor(71, 85, 105);
        doc.text(String(arret.ordre), stopCols[0].x + 2, y + 4.1);

        doc.setTextColor(15, 23, 42);
        doc.text(sanitizePdfText(arret.heurePassage || '-'), stopCols[1].x + 1.5, y + 4.1);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.9);
        doc.setTextColor(30, 41, 59);
        stopNameLines.forEach((ln, lIdx) => {
          doc.text(ln, stopCols[2].x + 1.5, y + 4.0 + lIdx * lineHeight);
        });

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.2);
        doc.setTextColor(29, 78, 216);
        doc.text(`+${arret.nombrePassagers}`, stopCols[3].x + 1.5, y + 4.1);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.7);
        doc.setTextColor(51, 65, 85);
        passengerLines.forEach((ln, lIdx) => {
          doc.text(ln, stopCols[4].x + 1.5, y + 4.0 + lIdx * lineHeight);
        });

        y += rowH;
      });

      // For Retour lines, departure from SITE_TOSYALI appears before stops and ends at last address/origin;
      // For Aller lines, final row is arrival/unloading at Site Tosyali Algérie.
      if (ligne.sens !== 'retour') {
        const arrivalH = 6.2;
        if (y + arrivalH > maxY) {
          doc.addPage();
          y = drawBanner(
            isSingleLineMode ? mainTitle : `Fiches Détaillées par Ligne & Effectifs — ${scenario.nom}`,
            mainSubtitle,
            true
          );
          drawLineBlockHeader(ligne, lineIdx, true);
        }

        doc.setFillColor(236, 253, 245);
        doc.rect(marginX, y, contentW, arrivalH, 'F');
        doc.setDrawColor(167, 243, 208);
        doc.line(marginX, y + arrivalH, marginX + contentW, y + arrivalH);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7);
        doc.setTextColor(4, 120, 87);
        doc.text(String(ligne.arrets.length + 1), stopCols[0].x + 2, y + 4.2);
        doc.text(sanitizePdfText(ligne.heureArriveeSite || '-'), stopCols[1].x + 1.5, y + 4.2);
        doc.text(sanitizePdfText(endpointLocationLabel), stopCols[2].x + 1.5, y + 4.2);
        doc.text(String(ligne.passagersTotal), stopCols[3].x + 1.5, y + 4.2);
        const coupledNote =
          ligne.estAllerRetourCouple && ligne.passagersSortantsTotal !== undefined
            ? `Débarquement total | Aller-retour couplé : ${ligne.passagersSortantsTotal} sortant(s) (${ligne.tauxRemplissageRetourPct ?? 0}%)`
            : 'Débarquement total au site — Visa coordinateur terrain : _______________';
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.8);
        doc.text(sanitizePdfText(coupledNote), stopCols[4].x + 1.5, y + 4.2);

        y += arrivalH + 6;
      } else {
        const terminusH = 6.2;
        if (y + terminusH > maxY) {
          doc.addPage();
          y = drawBanner(
            isSingleLineMode ? mainTitle : `Fiches Détaillées par Ligne & Effectifs — ${scenario.nom}`,
            mainSubtitle,
            true
          );
          drawLineBlockHeader(ligne, lineIdx, true);
        }
        doc.setFillColor(236, 253, 245);
        doc.rect(marginX, y, contentW, terminusH, 'F');
        doc.setDrawColor(167, 243, 208);
        doc.line(marginX, y + terminusH, marginX + contentW, y + terminusH);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.9);
        doc.setTextColor(4, 120, 87);
        const lastStopLabel = ligne.pointDepartNom || ligne.arrets[ligne.arrets.length - 1]?.nomArret || 'Terminus';
        doc.text(
          sanitizePdfText(
            `Départ Retour depuis ${endpointLocationLabel} (${ligne.heureDepart}) -> Terminus : ${lastStopLabel}`
          ),
          marginX + 3,
          y + 4.2
        );
        y += terminusH + 6;
      }
    });
  }

  // =========================================================================
  // SECTION 3: NON RAMASSÉS ALERT TABLE (If any)
  // =========================================================================
  if (nonRamassesList.length > 0) {
    if (y + 26 > maxY) {
      doc.addPage();
      y = drawBanner(`Alertes Terrain : Non Ramassés — ${scenario.nom}`, mainSubtitle, true);
    }

    const nrCols = [
      { label: 'Badge', x: marginX, w: 24 },
      { label: 'Nom & Prénom', x: marginX + 24, w: 50 },
      { label: 'Grp', x: marginX + 74, w: 14 },
      { label: 'Commune / Wilaya', x: marginX + 88, w: 46 },
      { label: 'Motif', x: marginX + 134, w: 38 },
      { label: 'Action Suggérée (Coordination)', x: marginX + 172, w: 105 },
    ];

    const drawNrHeader = () => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(190, 18, 60);
      doc.text(
        sanitizePdfText(`Collaborateurs Non Ramassés à Traiter (${nonRamassesList.length})`),
        marginX,
        y
      );
      y += 3;

      doc.setFillColor(159, 18, 57);
      doc.rect(marginX, y, contentW, 6.5, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(255, 255, 255);
      nrCols.forEach((col) => {
        doc.text(sanitizePdfText(col.label), col.x + 1.5, y + 4.4);
      });
      y += 6.5;
    };

    drawNrHeader();

    const nrRowH = 6.2;
    nonRamassesList.forEach((nr, idx) => {
      if (y + nrRowH > maxY) {
        doc.addPage();
        y = drawBanner(`Alertes Terrain : Non Ramassés — ${scenario.nom}`, mainSubtitle, true);
        drawNrHeader();
      }

      if (idx % 2 === 1) {
        doc.setFillColor(255, 241, 242);
        doc.rect(marginX, y, contentW, nrRowH, 'F');
      }
      doc.setDrawColor(254, 205, 211);
      doc.line(marginX, y + nrRowH, marginX + contentW, y + nrRowH);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(15, 23, 42);
      doc.text(truncatePdfText(nr.badge, 14), nrCols[0].x + 1.5, y + 4.2);

      doc.setFont('helvetica', 'normal');
      doc.text(truncatePdfText(nr.nom, 30), nrCols[1].x + 1.5, y + 4.2);

      doc.setFont('helvetica', 'bold');
      doc.setTextColor(51, 65, 85);
      doc.text(truncatePdfText(nr.groupe, 6), nrCols[2].x + 1.5, y + 4.2);

      doc.setFont('helvetica', 'normal');
      doc.text(truncatePdfText(`${nr.commune || '-'}, ${nr.wilaya || '-'}`, 28), nrCols[3].x + 1.5, y + 4.2);

      doc.setFont('helvetica', 'bold');
      doc.setTextColor(180, 83, 9);
      doc.text(truncatePdfText(formatNonRamasseReason(nr.raison), 22), nrCols[4].x + 1.5, y + 4.2);

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(71, 85, 105);
      doc.text(truncatePdfText(nr.actionSuggeree, 68), nrCols[5].x + 1.5, y + 4.2);

      y += nrRowH;
    });
  }

  // =========================================================================
  // RUNNING PAGE FOOTERS ACROSS ALL PAGES
  // =========================================================================
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, pageH - 9, pageW - marginX, pageH - 9);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(
      sanitizePdfText(
        `TransportOptim Tosyali Algérie - Coordination Terrain | ${scenario.nom} (${dateTag} · ${scenario.tranche})`
      ),
      marginX,
      pageH - 4.8
    );
    doc.text(`Page ${p} / ${totalPages}`, pageW - marginX, pageH - 4.8, { align: 'right' });
  }

  doc.save(filename);

  return {
    filename,
    linesCount: targetLignes.length,
    passengersCount: totalPassengers,
    nonRamassesCount: nonRamassesList.length,
    pagesCount: totalPages,
  };
}




