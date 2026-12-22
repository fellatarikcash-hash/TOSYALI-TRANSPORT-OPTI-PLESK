import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  buildAllGroupDetailSummaries,
  buildEmployeeMatriculeIndex,
  buildInitialCodeMappings,
  computeAdaptiveRealPlanningChunkSize,
  computeGroupDetailCurveSeries,
  computeRealPlanningAnalysisFingerprint,
  computeShiftDeviations,
  computeShiftDeviationsAsync,
  detectPlanningFormat,
  excelSerialToIsoDate,
  findOverlappingImports,
  interpretPlanningMatrix,
  interpretPlanningMatrixAsync,
  invalidateLocalRealPlanningSnapshots,
  isLongRealPlanningMatrix,
  loadLocalRealPlanningSnapshot,
  matchesRealPlanningGroupFilter,
  normalizeMatricule,
  parseCsvTextToMatrix,
  parseFlexibleDate,
  parsePlanningMatrixBatchGenerator,
  parsePlanningWorkbookBuffer,
  REAL_PLANNING_ANALYSIS_SCHEMA_VERSION,
  REAL_PLANNING_GENERATOR_BATCH_SIZE,
  resolveEmployeeByRawMatricule,
  resolveUnambiguousCodeTarget,
  saveLocalRealPlanningSnapshot,
} from '../src/lib/realPlanning';
import {
  autoMapRealPlanningForInjection,
  mapRealPlanningHeadersToConfig,
  mapSourceMatrixToRealPlanning,
  normalizeRealPlanningShift,
} from '../src/components/ExcelImporter';
import {
  buildCircuitReelScenario,
  createSeededRng,
} from '../src/lib/circuitReelStrategy';
import {
  getDesignatedDepartReperes,
  NO_CUSTOM_DEPART_ID,
  resolveCircuitEndpoint,
  resolveDepartureOrigins,
  resolveScenarioDepartureStops,
  resolveScenarioEndpoint,
  SITE_TOSYALI_ENDPOINT_ID,
} from '../src/lib/circuitEndpoint';
import { SITE_TOSYALI } from '../src/config/site';
import {
  recalculateScenarioFromLignes,
  runOptimization,
} from '../src/lib/optimization';
import {
  buildLignesOptimiseesPayloads,
  buildNonRamassesPayloads,
  persistScenarioNonRamasses,
} from '../src/lib/supabase';
import { selectMatchingCachedAnalysisRow } from '../src/lib/realPlanningSupabase';
import {
  getGroupShift,
  normalizeShiftType,
  SHIFT_SCHEDULE_DEFINITIONS,
} from '../src/lib/planning';
import {
  buildGpsDuplicateIndex,
  classerPrecisionGps,
  clearGpsClassificationCache,
  evaluateEmployeeGpsValidity,
  isPublicPortalValidatedGps,
  resolveLocationDataSource,
} from '../src/lib/gpsPrecision';
import {
  Employee,
  PlanningReelImport,
  PlanningReelLigne,
  Repere,
  Vehicule,
} from '../src/types';

function makeEmployee(overrides: Partial<Employee> & { id: string; badge: string }): Employee {
  return {
    ...overrides,
    id: overrides.id,
    badge: overrides.badge,
    nom: overrides.nom ?? `Employé ${overrides.badge}`,
    groupeId: overrides.groupeId ?? 'G3',
    adresse: overrides.adresse ?? 'Centre Arzew',
    commune: overrides.commune ?? 'Arzew',
    daira: overrides.daira ?? 'Arzew',
    wilaya: overrides.wilaya ?? 'Oran',
    region: overrides.region ?? 'Ouest',
    modeRamassage: overrides.modeRamassage ?? 'repere',
    hasGps: overrides.hasGps ?? true,
    gps: overrides.gps ?? { lat: 35.8505, lng: -0.3165 },
    gpsSource: overrides.gpsSource ?? 'collecte_gps',
    repereId: overrides.repereId ?? 'rep-1',
    actif: overrides.actif ?? true,
    telephone: overrides.telephone ?? '0550112233',
    dateEntree: overrides.dateEntree ?? '2024-01-01',
    consentementDonnees: overrides.consentementDonnees ?? true,
  };
}

const SAMPLE_REPERES: Repere[] = [
  {
    id: 'rep-1',
    nom: 'Rond-point Arzew Centre',
    adresse: 'Centre Arzew',
    commune: 'Arzew',
    daira: 'Arzew',
    wilaya: 'Oran',
    region: 'Ouest',
    gps: { lat: 35.8508, lng: -0.3162 },
    rayonMarcheM: 700,
    type: 'arret_bus',
    capaciteAttente: 50,
    voieSecurisee: true,
    verrouille: true,
    actif: true,
    origine: 'manuel',
    statut: 'valide',
    localisationAuto: false,
  },
  {
    id: 'rep-2',
    nom: 'Place Bethioua',
    adresse: 'Centre Bethioua',
    commune: 'Bethioua',
    daira: 'Bethioua',
    wilaya: 'Oran',
    region: 'Ouest',
    gps: { lat: 35.8012, lng: -0.2584 },
    rayonMarcheM: 700,
    type: 'place_publique',
    capaciteAttente: 50,
    voieSecurisee: true,
    verrouille: true,
    actif: true,
    origine: 'manuel',
    statut: 'valide',
    localisationAuto: false,
  },
];

const SAMPLE_VEHICULES: Vehicule[] = [
  {
    id: 'veh-1',
    nom: 'Minibus 15 places',
    numeroBus: 'MB-01',
    type: 'minibus_15',
    capacite: 15,
    nombreDisponible: 6,
    couleur: '#2563eb',
    immatriculation: '00123-126-31',
    statut: 'disponible',
    prestataire: 'Tosyali Transport',
    coutKmDzd: 65,
    coutFixeJourDzd: 5000,
  },
  {
    id: 'veh-2',
    nom: 'Van 8 places',
    numeroBus: 'VN-01',
    type: 'van_8',
    capacite: 8,
    nombreDisponible: 6,
    couleur: '#059669',
    immatriculation: '00456-126-31',
    statut: 'disponible',
    prestataire: 'Tosyali Transport',
    coutKmDzd: 45,
    coutFixeJourDzd: 3500,
  },
];

describe('Normalisation des matricules (EMP-0123 / 0123 / 123)', () => {
  it('normalise les préfixes EMP-, espaces et zéros de tête', () => {
    expect(normalizeMatricule('EMP-0123')).toBe('123');
    expect(normalizeMatricule('  emp_00123  ')).toBe('123');
    expect(normalizeMatricule('0123')).toBe('123');
    expect(normalizeMatricule('123')).toBe('123');
    expect(normalizeMatricule('EMP-0000')).toBe('0');
  });

  it('résout un même employé quelle que soit la variante de matricule', () => {
    const emp = makeEmployee({ id: 'e-123', badge: 'EMP-0123', nom: 'Test 123' });
    const index = buildEmployeeMatriculeIndex([emp]);
    expect(resolveEmployeeByRawMatricule('EMP-0123', index)?.id).toBe('e-123');
    expect(resolveEmployeeByRawMatricule('0123', index)?.id).toBe('e-123');
    expect(resolveEmployeeByRawMatricule('123', index)?.id).toBe('e-123');
    expect(resolveEmployeeByRawMatricule(' emp - 0123 ', index)?.id).toBe('e-123');
    expect(resolveEmployeeByRawMatricule('EMP-9999', index)).toBeUndefined();
  });
});

describe('Analyse des dates (jj/mm/aaaa, ISO, dates Excel numériques)', () => {
  it('analyse jj/mm/aaaa, aaaa-mm-jj et serial Excel numérique', () => {
    expect(parseFlexibleDate('11/11/2026')).toBe('2026-11-11');
    expect(parseFlexibleDate('05/09/2026')).toBe('2026-09-05');
    expect(parseFlexibleDate('2026-10-01')).toBe('2026-10-01');
    // Excel serial 46337 corresponds to 2026-11-11
    expect(excelSerialToIsoDate(46337)).toBe('2026-11-11');
    expect(parseFlexibleDate(46337)).toBe('2026-11-11');
    expect(parseFlexibleDate('46337')).toBe('2026-11-11');
    expect(parseFlexibleDate('31/02/2026')).toBeNull();
    expect(parseFlexibleDate('pas-une-date')).toBeNull();
  });
});

describe('Détection de format (long vs large) et correspondance de codes', () => {
  it('détecte le format long (CSV point-virgule)', () => {
    const csv = [
      'KELIO;Date;Poste;Equipe',
      'EMP-0123;01/10/2026;J;G3',
      '0123;02/10/2026;S;G3',
      '123;03/10/2026;M;G3',
    ].join('\n');
    const matrix = parseCsvTextToMatrix(csv);
    const detection = detectPlanningFormat(matrix);
    expect(detection.config.format).toBe('long');
    expect(detection.config.matriculeCol).toBe(0);
    expect(detection.config.dateCol).toBe(1);
    expect(detection.config.codeCol).toBe(2);
    expect(detection.config.groupeCol).toBe(3);
    expect(detection.detectedPeriod).toEqual({ debut: '2026-10-01', fin: '2026-10-03' });
    expect(detection.distinctCodes.map((c) => c.code).sort()).toEqual(['J', 'M', 'S']);
  });

  it('détecte le format large avec numéros 1..31 et exige mois/année', () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Matricule', 'Groupe', 1, 2, 3, 4, 5],
      ['EMP-0123', 'G3', 'J', 'J', 'S', 'M', 'R'],
      ['EMP-0124', 'ADM', 'MATIN', 'JOUR', 'CP', 'R', 'R'],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Octobre');
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const sheets = parsePlanningWorkbookBuffer(buf, 'planning_oct.xlsx');
    expect(sheets).toHaveLength(1);

    const detection = detectPlanningFormat(sheets[0].matrix, 10, 2026);
    expect(detection.config.format).toBe('large');
    expect(detection.needsMonthYear).toBe(true);
    expect(detection.config.month).toBe(10);
    expect(detection.config.year).toBe(2026);
    expect(detection.config.dayCols?.length).toBe(5);
    expect(detection.detectedPeriod).toEqual({ debut: '2026-10-01', fin: '2026-10-05' });
  });

  it('pré-remplit uniquement les codes sans ambiguïté (MATIN/JOUR/SOIR/NUIT/REPOS), exclut ADM et laisse M non assigné', () => {
    const mappings = buildInitialCodeMappings([
      { code: 'J', count: 10 },
      { code: 'MATIN', count: 5 },
      { code: 'SOIR', count: 8 },
      { code: 'N', count: 7 },
      { code: 'R', count: 6 },
      { code: 'ADM', count: 5 },
      { code: 'CP', count: 3 },
      { code: 'FORM', count: 2 },
      { code: 'MISSION', count: 1 },
      { code: 'M', count: 4 },
      { code: 'X9', count: 2 },
    ]);

    expect(mappings.J).toEqual({ posteReel: 'JOUR', motifAbsence: null });
    expect(mappings.MATIN).toEqual({ posteReel: 'JOUR', motifAbsence: null });
    expect(mappings.SOIR).toEqual({ posteReel: 'SOIR', motifAbsence: null });
    expect(mappings.N).toEqual({ posteReel: 'NUIT', motifAbsence: null });
    expect(mappings.R).toEqual({ posteReel: 'REPOS', motifAbsence: null });
    expect(mappings.CP).toEqual({ posteReel: 'ABSENT', motifAbsence: 'conge' });
    expect(mappings.FORM).toEqual({ posteReel: 'ABSENT', motifAbsence: 'formation' });
    expect(mappings.MISSION).toEqual({ posteReel: 'ABSENT', motifAbsence: 'mission' });
    // ADM is not an importable shift (only MATIN/JOUR, SOIR, NUIT, REPOS, ABSENT)
    expect(mappings.ADM).toBeNull();
    expect(resolveUnambiguousCodeTarget('ADM')).toBeNull();
    expect(normalizeRealPlanningShift('ADM')).toBeNull();
    // Ambiguous codes MUST stay null (never silently defaulted)
    expect(mappings.M).toBeNull();
    expect(mappings.X9).toBeNull();
  });

  it('détecte MATRICUEL + NOM PRENOM + DATE + SHIFTH SUIVI (matin/soir/nuit/repos dans le passé) sans confondre NOM PRENOM avec le shift', () => {
    const csv = [
      'MATRICUEL;NOM PRENOM;DATE;SHIFTH SUIVI',
      'EMP-0123;BENALI Ahmed;15/01/2025;Matin',
      '0123;BENALI Ahmed;16/01/2025;soir',
      '123.0;BENALI Ahmed;17 janv 2025;Nuit',
      'EMP-0123;BENALI Ahmed;18/01/2025;Repos',
      ';KADDOUR Karim;15/01/2025;Matinée',
      'EMP-9999;KADDOUR Karim;16/01/2025;Matin',
    ].join('\n');

    const matrix = parseCsvTextToMatrix(csv);
    const detection = detectPlanningFormat(matrix);
    expect(detection.config.format).toBe('long');
    expect(detection.config.matriculeCol).toBe(0);
    expect(detection.config.nomPrenomCol).toBe(1);
    expect(detection.config.dateCol).toBe(2);
    expect(detection.config.codeCol).toBe(3);
    expect(detection.detectedPeriod).toEqual({ debut: '2025-01-15', fin: '2025-01-18' });

    const mappings = buildInitialCodeMappings(detection.distinctCodes);
    expect(mappings.MATIN).toEqual({ posteReel: 'JOUR', motifAbsence: null });
    expect(mappings.SOIR).toEqual({ posteReel: 'SOIR', motifAbsence: null });
    expect(mappings.NUIT).toEqual({ posteReel: 'NUIT', motifAbsence: null });
    expect(mappings.REPOS).toEqual({ posteReel: 'REPOS', motifAbsence: null });
    expect(mappings['MATINÉE']).toEqual({ posteReel: 'JOUR', motifAbsence: null });

    const testEmployees = [
      makeEmployee({ id: 'e-1', badge: 'EMP-0123', nom: 'BENALI Ahmed', groupeId: 'G3' }),
      makeEmployee({ id: 'e-2', badge: 'EMP-0124', nom: 'KADDOUR Karim', groupeId: 'G4' }),
    ];

    const result = interpretPlanningMatrix(matrix, {
      importId: 'imp-past',
      config: detection.config,
      codeMappings: mappings,
      employees: testEmployees,
    });

    // 4 rows for BENALI Ahmed + 1 blank-matricule matched unambiguously by Nom & Prénom = 5 valid rows
    // EMP-9999 has a non-empty unknown matricule so it MUST still reject as matricule_inconnu
    expect(result.validRows).toHaveLength(5);
    expect(result.stats.rejectsByMotif.matricule_inconnu).toBe(1);
    expect(result.validRows.map((r) => `${r.matricule}:${r.dateJour}:${r.posteReel}`)).toEqual([
      'EMP-0123:2025-01-15:JOUR',
      'EMP-0123:2025-01-16:SOIR',
      'EMP-0123:2025-01-17:NUIT',
      'EMP-0123:2025-01-18:REPOS',
      'EMP-0124:2025-01-15:JOUR',
    ]);
  });

  it('analyse les dates textuelles françaises et anglaises (15 oct 2025, 03-mars-2026)', () => {
    expect(parseFlexibleDate('15 oct 2025')).toBe('2025-10-15');
    expect(parseFlexibleDate('15 octobre 2025')).toBe('2025-10-15');
    expect(parseFlexibleDate('03-mars-2026')).toBe('2026-03-03');
    expect(parseFlexibleDate('28 février 2024')).toBe('2024-02-28');
  });

  it('parse le format long MATRICULE, NOM, PRENOM, DATE, SHIFT (JOUR, SOIR, NUIT, REPOS) et ne confond pas avec une fiche employés', async () => {
    const planningCsv = [
      'MATRICULE;NOM;PRENOM;DATE;SHIFT',
      'EMP-0123;BENALI;Ahmed;01/10/2026;JOUR',
      'EMP-0123;BENALI;Ahmed;02/10/2026;SOIR',
      'EMP-0123;BENALI;Ahmed;03/10/2026;NUIT',
      'EMP-0123;BENALI;Ahmed;04/10/2026;REPOS',
      ';KADDOUR;Karim;01/10/2026;SOIR',
    ].join('\n');

    const planningMatrix = parseCsvTextToMatrix(planningCsv);
    expect(isLongRealPlanningMatrix(planningMatrix)).toBe(true);

    const employeeSheetMatrix = parseCsvTextToMatrix(
      [
        'Matricule;Nom;Prenom;Annee_Naissance;Telephone;Groupe;Wilaya;Commune',
        'EMP-0123;BENALI;Ahmed;1988;0550123456;G3;Oran;Arzew',
      ].join('\n')
    );
    expect(isLongRealPlanningMatrix(employeeSheetMatrix)).toBe(false);

    const detection = detectPlanningFormat(planningMatrix);
    expect(detection.config.format).toBe('long');
    expect(detection.config.matriculeCol).toBe(0);
    expect(detection.config.nomPrenomCol).toBe(1);
    expect(detection.config.prenomCol).toBe(2);
    expect(detection.config.dateCol).toBe(3);
    expect(detection.config.codeCol).toBe(4);

    const mappings = buildInitialCodeMappings(detection.distinctCodes);
    const testEmployees = [
      makeEmployee({ id: 'e-1', badge: 'EMP-0123', nom: 'BENALI Ahmed', groupeId: 'G3' }),
      makeEmployee({ id: 'e-2', badge: 'EMP-0124', nom: 'KADDOUR Karim', groupeId: 'G4' }),
    ];

    const asyncRes = await interpretPlanningMatrixAsync(planningMatrix, {
      importId: 'imp-long-5col',
      config: detection.config,
      codeMappings: mappings,
      employees: testEmployees,
      chunkSize: 2,
    });

    expect(asyncRes.validRows).toHaveLength(5);
    expect(asyncRes.rejects).toHaveLength(0);
    expect(asyncRes.periodeDebut).toBe('2026-10-01');
    expect(asyncRes.periodeFin).toBe('2026-10-04');
    expect(asyncRes.validRows.map((r) => `${r.matricule}:${r.dateJour}:${r.posteReel}`)).toEqual([
      'EMP-0123:2026-10-01:JOUR',
      'EMP-0123:2026-10-02:SOIR',
      'EMP-0123:2026-10-03:NUIT',
      'EMP-0123:2026-10-04:REPOS',
      'EMP-0124:2026-10-01:SOIR',
    ]);
  });

  it('mappe automatiquement MATRICULE, NOM, PRENOM, DATE, SHIFT et normalise JOUR/SOIR/NUIT/REPOS via les helpers ExcelImporter', () => {
    // 1. Direct header mapping in arbitrary column order
    const cfg = mapRealPlanningHeadersToConfig(['DATE', 'SHIFT', 'PRENOM', 'NOM', 'MATRICULE']);
    expect(cfg.format).toBe('long');
    expect(cfg.dateCol).toBe(0);
    expect(cfg.codeCol).toBe(1);
    expect(cfg.prenomCol).toBe(2);
    expect(cfg.nomPrenomCol).toBe(3);
    expect(cfg.matriculeCol).toBe(4);

    // 2. Shift normalization (JOUR, SOIR, NUIT, REPOS + variants, leaving ambiguous 'M' null)
    expect(normalizeRealPlanningShift('jour')).toBe('JOUR');
    expect(normalizeRealPlanningShift('Matin')).toBe('JOUR');
    expect(normalizeRealPlanningShift('SOIR')).toBe('SOIR');
    expect(normalizeRealPlanningShift('soirée')).toBe('SOIR');
    expect(normalizeRealPlanningShift('nuit')).toBe('NUIT');
    expect(normalizeRealPlanningShift('REPOS')).toBe('REPOS');
    expect(normalizeRealPlanningShift('off')).toBe('REPOS');
    expect(normalizeRealPlanningShift('M')).toBeNull();

    // 3. End-to-end matrix mapping helper
    const mapped = mapSourceMatrixToRealPlanning([
      ['MATRICULE', 'NOM', 'PRENOM', 'DATE', 'SHIFT'],
      ['EMP-0123', 'BENALI', 'Ahmed', '15/01/2026', 'jour'],
      ['EMP-0123', 'BENALI', 'Ahmed', '16/01/2026', 'Soir'],
      ['EMP-0123', 'BENALI', 'Ahmed', '17/01/2026', 'NUIT'],
      ['EMP-0123', 'BENALI', 'Ahmed', '18/01/2026', 'repos'],
    ]);
    expect(mapped.config.format).toBe('long');
    expect(mapped.rows).toHaveLength(4);
    expect(mapped.rows[0]).toMatchObject({
      matricule: 'EMP-0123',
      nom: 'BENALI',
      prenom: 'Ahmed',
      nomComplet: 'BENALI Ahmed',
      dateJour: '2026-01-15',
      posteReel: 'JOUR',
    });
    expect(mapped.rows.map((r) => r.posteReel)).toEqual(['JOUR', 'SOIR', 'NUIT', 'REPOS']);
  });
});

describe('Validation, gestion des doublons, chevauchements et rejouabilité idempotente', () => {
  const employees = [
    makeEmployee({ id: 'e-1', badge: 'EMP-0123', groupeId: 'G3' }),
    makeEmployee({ id: 'e-2', badge: 'EMP-0124', groupeId: 'ADM' }),
  ];

  it('rejette matricule inconnu, date invalide, code non mappé (M) et doublons', () => {
    const matrix: unknown[][] = [
      ['Badge', 'Date', 'Code'],
      ['EMP-0123', '01/10/2026', 'J'],
      ['123', '01/10/2026', 'S'], // doublon après normalisation EMP-0123 == 123
      ['EMP-0123', '02/10/2026', 'M'], // code ambigu non mappé
      ['EMP-0124', '99/99/2026', 'MATIN'], // date invalide
      ['EMP-9999', '03/10/2026', 'J'], // matricule inconnu
      ['EMP-0124', '03/10/2026', 'MATIN'],
    ];

    const detection = detectPlanningFormat(matrix);
    const mappings = buildInitialCodeMappings(detection.distinctCodes);
    const result = interpretPlanningMatrix(matrix, {
      importId: 'imp-1',
      config: detection.config,
      codeMappings: mappings,
      employees,
    });

    expect(result.validRows).toHaveLength(2);
    expect(result.stats.rejectsByMotif.doublon).toBe(1);
    expect(result.stats.rejectsByMotif.code_inconnu).toBe(1);
    expect(result.stats.rejectsByMotif.date_invalide).toBe(1);
    expect(result.stats.rejectsByMotif.matricule_inconnu).toBe(1);
    expect(result.unmappedCodes).toEqual(['M']);
  });

  it('garantit un import rejouable sans doublon (clé unique import_id + matricule + date_jour)', () => {
    const matrix: unknown[][] = [
      ['Badge', 'Date', 'Code'],
      ['EMP-0123', '01/10/2026', 'J'],
      ['EMP-0123', '02/10/2026', 'S'],
      ['EMP-0124', '01/10/2026', 'MATIN'],
    ];
    const detection = detectPlanningFormat(matrix);
    const mappings = buildInitialCodeMappings(detection.distinctCodes);

    const run1 = interpretPlanningMatrix(matrix, {
      importId: 'imp-replay',
      config: detection.config,
      codeMappings: mappings,
      employees,
    });
    const run2 = interpretPlanningMatrix(matrix, {
      importId: 'imp-replay',
      config: detection.config,
      codeMappings: mappings,
      employees,
    });

    // Simulate idempotent PostgreSQL ON CONFLICT (import_id, matricule, date_jour) DO UPDATE
    const dbTable = new Map<string, PlanningReelLigne>();
    for (const row of [...run1.validRows, ...run2.validRows]) {
      const uniqueKey = `${row.importId}::${row.matricule}::${row.dateJour}`;
      dbTable.set(uniqueKey, row);
    }

    expect(dbTable.size).toBe(3);
    expect(run1.validRows).toEqual(run2.validRows);
  });

  it('détecte les chevauchements de période sur les imports terminés', () => {
    const existing: PlanningReelImport[] = [
      {
        id: 'imp-a',
        nom: 'Septembre-Octobre',
        periodeDebut: '2026-09-01',
        periodeFin: '2026-10-31',
        nomFichier: 'a.xlsx',
        formatDetecte: 'large',
        hashFichier: 'abc',
        nbLignes: 100,
        nbEmployes: 10,
        nbRejets: 0,
        statut: 'termine',
        importePar: 'Admin',
        importeLe: '2026-11-01T10:00:00Z',
      },
      {
        id: 'imp-b',
        nom: 'Echec',
        periodeDebut: '2026-10-01',
        periodeFin: '2026-10-31',
        nomFichier: 'b.xlsx',
        formatDetecte: 'large',
        hashFichier: 'def',
        nbLignes: 0,
        nbEmployes: 0,
        nbRejets: 0,
        statut: 'echec',
        importePar: 'Admin',
        importeLe: '2026-11-02T10:00:00Z',
      },
    ];

    const overlaps = findOverlappingImports(existing, '2026-10-15', '2026-11-15');
    expect(overlaps.map((o) => o.id)).toEqual(['imp-a']);
    expect(findOverlappingImports(existing, '2026-11-01', '2026-11-30')).toHaveLength(0);
  });
});

describe('Comparaison planning réel vs planning théorique (getGroupShift)', () => {
  it('détecte correctement les écarts de poste et respecte le cycle 3x8 et ADM 5x2', () => {
    // On 2026-11-11 (Wednesday): G3 = JOUR, ADM = JOUR
    expect(getGroupShift('G3', '2026-11-11')).toBe('JOUR');
    expect(getGroupShift('ADM', '2026-11-11')).toBe('JOUR');
    // On 2026-11-13 (Friday): ADM = REPOS
    expect(getGroupShift('ADM', '2026-11-13')).toBe('REPOS');

    const employees = [
      makeEmployee({ id: 'e-g3', badge: 'EMP-0001', groupeId: 'G3' }),
      makeEmployee({ id: 'e-adm', badge: 'EMP-0002', groupeId: 'ADM' }),
    ];

    const lignes: PlanningReelLigne[] = [
      // Conforme: G3 works JOUR on 2026-11-11
      { importId: 'i1', matricule: 'EMP-0001', dateJour: '2026-11-11', posteReel: 'JOUR', motifAbsence: null, codeOrigine: 'J' },
      // Écart: G3 works NUIT instead of theoretical JOUR on 2026-11-12 (day 1 of 2-day JOUR block)
      { importId: 'i1', matricule: 'EMP-0001', dateJour: '2026-11-12', posteReel: 'NUIT', motifAbsence: null, codeOrigine: 'N' },
      // Conforme: ADM works JOUR (MATIN) on Wednesday (matches theoretical JOUR)
      { importId: 'i1', matricule: 'EMP-0002', dateJour: '2026-11-11', posteReel: 'JOUR', motifAbsence: null, codeOrigine: 'MATIN' },
      // Écart: ADM works JOUR on Friday (theoretical REPOS)
      { importId: 'i1', matricule: 'EMP-0002', dateJour: '2026-11-13', posteReel: 'JOUR', motifAbsence: null, codeOrigine: 'MATIN' },
      // Absence: excluded from shift deviation count, counted in nbAbsences
      { importId: 'i1', matricule: 'EMP-0002', dateJour: '2026-11-12', posteReel: 'ABSENT', motifAbsence: 'conge', codeOrigine: 'CP' },
    ];

    const report = computeShiftDeviations(lignes, employees);
    expect(report.totalObservations).toBe(4);
    expect(report.totalEcarts).toBe(2);
    expect(report.tauxEcartGlobalPct).toBe(50);
    expect(report.parJour.find((d) => d.dateJour === '2026-11-12')?.nbAbsences).toBe(1);
    expect(report.parGroupe.find((g) => g.groupeId === 'G3')?.nbEcarts).toBe(1);
    expect(report.parGroupe.find((g) => g.groupeId === 'ADM')?.nbEcarts).toBe(1);
  });
});

describe('Construction déterministe du scénario circuit_reel', () => {
  it('produit des circuits identiques à graine fixe, gère sans_gps et les écarts de shift', () => {
    const employees: Employee[] = [];
    for (let i = 1; i <= 10; i++) {
      employees.push(
        makeEmployee({
          id: `emp-${i}`,
          badge: `EMP-${String(i).padStart(4, '0')}`,
          groupeId: i <= 8 ? 'G3' : 'G4',
          repereId: i % 2 === 0 ? 'rep-1' : 'rep-2',
          gps: i % 2 === 0 ? { lat: 35.8508, lng: -0.3162 } : { lat: 35.8012, lng: -0.2584 },
        })
      );
    }
    // Add 1 employee without GPS
    employees.push(
      makeEmployee({
        id: 'emp-nogps',
        badge: 'EMP-0011',
        groupeId: 'G3',
        hasGps: false,
        gps: undefined,
        repereId: undefined,
        modeRamassage: 'domicile',
      })
    );

    const dates = ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05'];
    const lignesPlanning: PlanningReelLigne[] = [];

    for (const d of dates) {
      // First 8 employees + emp-nogps work JOUR every day (5 days >= threshold 3)
      for (let i = 1; i <= 8; i++) {
        lignesPlanning.push({
          importId: 'imp-cr',
          matricule: `EMP-${String(i).padStart(4, '0')}`,
          dateJour: d,
          posteReel: 'JOUR',
          motifAbsence: null,
          codeOrigine: 'J',
        });
      }
      lignesPlanning.push({
        importId: 'imp-cr',
        matricule: 'EMP-0011',
        dateJour: d,
        posteReel: 'JOUR',
        motifAbsence: null,
        codeOrigine: 'J',
      });
    }

    // Employees 9 & 10 usually work SOIR (4 days), but on 2026-10-05 emp-9 works JOUR (shift deviation)
    for (let idx = 0; idx < dates.length; idx++) {
      const d = dates[idx];
      lignesPlanning.push({
        importId: 'imp-cr',
        matricule: 'EMP-0009',
        dateJour: d,
        posteReel: idx === 4 ? 'JOUR' : 'SOIR',
        motifAbsence: null,
        codeOrigine: idx === 4 ? 'J' : 'S',
      });
      lignesPlanning.push({
        importId: 'imp-cr',
        matricule: 'EMP-0010',
        dateJour: d,
        posteReel: 'SOIR',
        motifAbsence: null,
        codeOrigine: 'S',
      });
    }

    const importRecord: PlanningReelImport = {
      id: 'imp-cr-12345678',
      nom: 'Octobre 2026',
      periodeDebut: '2026-10-01',
      periodeFin: '2026-10-05',
      nomFichier: 'oct.xlsx',
      formatDetecte: 'large',
      hashFichier: 'hash123',
      nbLignes: lignesPlanning.length,
      nbEmployes: 11,
      nbRejets: 0,
      statut: 'termine',
      importePar: 'Admin',
      importeLe: '2026-11-01T00:00:00Z',
    };

    const runA = buildCircuitReelScenario({
      importRecord,
      lignesPlanning,
      employees,
      reperes: SAMPLE_REPERES,
      vehicules: SAMPLE_VEHICULES,
      auteur: 'Test',
      seuilPresenceJours: 3,
      algoConstruction: 'sweep',
      modeRecalcul: 'dates_choisies',
      graine: 2026,
    });

    const runB = buildCircuitReelScenario({
      importRecord,
      lignesPlanning,
      employees,
      reperes: SAMPLE_REPERES,
      vehicules: SAMPLE_VEHICULES,
      auteur: 'Test',
      seuilPresenceJours: 3,
      algoConstruction: 'sweep',
      modeRecalcul: 'dates_choisies',
      graine: 2026,
    });

    // Determinism check (ignoring timestamp dateCalcul)
    expect(runA.id).toBe(runB.id);
    expect(runA.typeScenario).toBe('circuit_reel');
    expect(runA.parametres.strategie).toBe('circuit_reel');
    expect(runA.importPlanningId).toBe(importRecord.id);
    expect(runA.lignes.length).toBeGreaterThan(0);
    expect(runA.lignes).toEqual(runB.lignes);
    expect(runA.nonRamasses).toEqual(runB.nonRamasses);
    expect(runA.indicateurs).toEqual(runB.indicateurs);

    // Employee without GPS must be reported with reason sans_gps
    expect(runA.nonRamasses.some((nr) => nr.badge === 'EMP-0011' && nr.raison === 'sans_gps')).toBe(true);

    // Shift-deviated employee (emp-9 working JOUR on 2026-10-05): either reassigned to a free seat or flagged ecart_shift_sans_place
    const stats = runA.indicateurs.circuitReelStats!;
    expect(stats.ecartsShiftReaffectesTotal + stats.ecartsShiftSansPlaceTotal).toBeGreaterThanOrEqual(1);
    expect(stats.comparaisonsDatesChoisies && stats.comparaisonsDatesChoisies.length).toBeGreaterThanOrEqual(3);

    // Explicitly verify reassignment with a 15-seat bus (plenty of free seats for emp-9)
    const runWithFreeSeats = buildCircuitReelScenario({
      importRecord,
      lignesPlanning,
      employees,
      reperes: SAMPLE_REPERES,
      vehicules: [SAMPLE_VEHICULES[0]], // Minibus 15 places -> 8/15 used, 7 free seats
      auteur: 'Test',
      seuilPresenceJours: 3,
      algoConstruction: 'sweep',
      modeRecalcul: 'jour_type',
      graine: 2026,
    });
    expect(runWithFreeSeats.indicateurs.circuitReelStats!.ecartsShiftReaffectesTotal).toBeGreaterThanOrEqual(1);

    // Explicitly verify ecart_shift_sans_place when the only bus (8 seats) is 100% full (8/8)
    const runFullBus = buildCircuitReelScenario({
      importRecord,
      lignesPlanning,
      employees,
      reperes: SAMPLE_REPERES,
      vehicules: [{ ...SAMPLE_VEHICULES[1], nombreDisponible: 1 }], // 1 Van 8 places -> 8/8 full
      auteur: 'Test',
      seuilPresenceJours: 3,
      algoConstruction: 'sweep',
      modeRecalcul: 'jour_type',
      graine: 2026,
    });
    expect(runFullBus.indicateurs.circuitReelStats!.ecartsShiftSansPlaceTotal).toBeGreaterThanOrEqual(1);
    expect(
      runFullBus.nonRamasses.some((nr) => nr.badge === 'EMP-0009' && nr.raison === 'ecart_shift_sans_place')
    ).toBe(true);

    // Seeded RNG determinism sanity check
    const r1 = createSeededRng(77);
    const r2 = createSeededRng(77);
    expect([r1(), r1(), r1()]).toEqual([r2(), r2(), r2()]);
  });

  it('génère des clés primaires non_ramasses et lignes_optimisees strictement uniques même si un employé apparaît sur plusieurs shifts ou dates', () => {
    const scenario = {
      id: 'SC-CR-test-dup',
      nom: 'Circuit réel test',
      dateCalcul: '2026-11-29T10:00:00Z',
      dateApplication: '2026-10-01',
      tranche: 'JOUR',
      sens: 'aller',
      auteur: 'Test',
      statut: 'brouillon',
      graine: 42,
      versionAlgo: '3.7',
      parametres: {} as any,
      indicateurs: {} as any,
      instantanPlanning: {},
      lignes: [
        { id: 'cr-jour-01', nom: '[JOUR] L1', tranche: 'JOUR', sens: 'aller' } as any,
        { id: 'SC-CR-test-dup::cr-jour-01', nom: '[JOUR] L1 dup', tranche: 'JOUR', sens: 'aller' } as any,
      ],
      nonRamasses: [
        { employeeId: 'emp-1', badge: 'EMP-0001', nom: 'Ali', groupe: 'G1', shift: 'JOUR', raison: 'sans_gps', pointPrevu: 'Inconnu' },
        { employeeId: 'emp-1', badge: 'EMP-0001', nom: 'Ali', groupe: 'G1', shift: 'SOIR', raison: 'sans_gps', pointPrevu: 'Inconnu' },
        { employeeId: 'emp-1', badge: 'EMP-0001', nom: 'Ali', groupe: 'G1', shift: 'NUIT', raison: 'ecart_shift_sans_place', pointPrevu: 'Écart shift 2026-10-02 (NUIT)' },
        { employeeId: 'emp-1', badge: 'EMP-0001', nom: 'Ali', groupe: 'G1', shift: 'NUIT', raison: 'ecart_shift_sans_place', pointPrevu: 'Écart shift 2026-10-03 (NUIT)' },
      ] as any,
    } as any;

    const nrPayloads = buildNonRamassesPayloads(scenario);
    expect(nrPayloads).toHaveLength(4);
    expect(new Set(nrPayloads.map((p) => p.id)).size).toBe(4);

    const lignesPayloads = buildLignesOptimiseesPayloads(scenario);
    expect(lignesPayloads).toHaveLength(2);
    expect(new Set(lignesPayloads.map((p) => p.id)).size).toBe(2);
    expect(lignesPayloads[0].id).toBe('SC-CR-test-dup::cr-jour-01');
  });

  it('détecte automatiquement MATRICULE, NOM, PRENOM, DATE, SHIFT et normalise les shifts en JOUR/SOIR/NUIT/REPOS via autoMapRealPlanningForInjection', () => {
    const matrix: unknown[][] = [
      ['DATE', 'SHIFT', 'PRENOM', 'NOM', 'MATRICULE'],
      ['10/02/2026', 'Poste Matin', 'Ahmed', 'BENALI', 'EMP-0010'],
      ['11/02/2026', 'soirée', 'Ahmed', 'BENALI', 'EMP-0010'],
      ['12/02/2026', 'Shift Nuit', 'Ahmed', 'BENALI', 'EMP-0010'],
      ['13/02/2026', 'Off', 'Ahmed', 'BENALI', 'EMP-0010'],
      ['14/02/2026', 'M', 'Ahmed', 'BENALI', 'EMP-0010'],
    ];

    const auto = autoMapRealPlanningForInjection(matrix);
    expect(auto.detectedColumns.matricule).toEqual({ index: 4, header: 'MATRICULE' });
    expect(auto.detectedColumns.nom).toEqual({ index: 3, header: 'NOM' });
    expect(auto.detectedColumns.prenom).toEqual({ index: 2, header: 'PRENOM' });
    expect(auto.detectedColumns.date).toEqual({ index: 0, header: 'DATE' });
    expect(auto.detectedColumns.shift).toEqual({ index: 1, header: 'SHIFT' });

    expect(auto.rows.map((r) => r.posteReel)).toEqual(['JOUR', 'SOIR', 'NUIT', 'REPOS', null]);
    expect(auto.shiftCodeMappings['Poste Matin']).toEqual({ posteReel: 'JOUR', motifAbsence: null });
    expect(auto.shiftCodeMappings['soirée']).toEqual({ posteReel: 'SOIR', motifAbsence: null });
    expect(auto.shiftCodeMappings['Shift Nuit']).toEqual({ posteReel: 'NUIT', motifAbsence: null });
    expect(auto.shiftCodeMappings['Off']).toEqual({ posteReel: 'REPOS', motifAbsence: null });
    expect(auto.shiftCodeMappings['M']).toBeNull();
  });

  it('traite > 10 000 lignes via Generator asynchrone (yield) par lots de 500 lignes avec annulation rapide et parité des écarts', async () => {
    expect(REAL_PLANNING_GENERATOR_BATCH_SIZE).toBe(500);
    expect(computeAdaptiveRealPlanningChunkSize(12000)).toBe(500);
    expect(computeAdaptiveRealPlanningChunkSize(12000, 1000)).toBe(500);

    // 400 employees × 30 days = 12,000 rows (> 10,000 threshold -> 24 batches of 500 rows)
    const employees: Employee[] = [];
    for (let i = 1; i <= 400; i++) {
      employees.push(
        makeEmployee({
          id: `e-${i}`,
          badge: `EMP-${String(i).padStart(4, '0')}`,
          groupeId: (['G1', 'G2', 'G3', 'G4'] as const)[i % 4],
        })
      );
    }

    const matrix: unknown[][] = [['MATRICULE', 'NOM', 'PRENOM', 'DATE', 'SHIFT']];
    const shifts = ['JOUR', 'SOIR', 'NUIT', 'REPOS'];
    for (let d = 1; d <= 30; d++) {
      const iso = `2026-09-${String(d).padStart(2, '0')}`;
      for (let i = 1; i <= 400; i++) {
        matrix.push([
          `EMP-${String(i).padStart(4, '0')}`,
          `NOM${i}`,
          `PRENOM${i}`,
          iso,
          shifts[(i + d) % 4],
        ]);
      }
    }
    expect(matrix.length - 1).toBe(12000);

    // Direct async generator test: yields exactly 24 batches of 500 rows each
    const yieldedBatchSizes: number[] = [];
    const gen = parsePlanningMatrixBatchGenerator(matrix, {
      importId: 'gen-12k',
      batchSize: REAL_PLANNING_GENERATOR_BATCH_SIZE,
      config: {
        format: 'long',
        matriculeCol: 0,
        nomPrenomCol: 1,
        prenomCol: 2,
        dateCol: 3,
        codeCol: 4,
        headerRowIndex: 0,
      },
      codeMappings: {
        JOUR: { posteReel: 'JOUR', motifAbsence: null },
        SOIR: { posteReel: 'SOIR', motifAbsence: null },
        NUIT: { posteReel: 'NUIT', motifAbsence: null },
        REPOS: { posteReel: 'REPOS', motifAbsence: null },
      },
      employees,
    });
    for await (const batch of gen) {
      yieldedBatchSizes.push(batch.validRows.length);
      expect(batch.totalBatches).toBe(24);
    }
    expect(yieldedBatchSizes).toHaveLength(24);
    expect(yieldedBatchSizes.every((len) => len === 500)).toBe(true);

    const progressUpdates: number[] = [];
    const asyncRes = await interpretPlanningMatrixAsync(matrix, {
      importId: 'perf-12k',
      config: {
        format: 'long',
        matriculeCol: 0,
        nomPrenomCol: 1,
        prenomCol: 2,
        dateCol: 3,
        codeCol: 4,
        headerRowIndex: 0,
      },
      codeMappings: {
        JOUR: { posteReel: 'JOUR', motifAbsence: null },
        SOIR: { posteReel: 'SOIR', motifAbsence: null },
        NUIT: { posteReel: 'NUIT', motifAbsence: null },
        REPOS: { posteReel: 'REPOS', motifAbsence: null },
      },
      employees,
      onProgress: (p) => progressUpdates.push(p.pct),
    });

    expect(asyncRes.cancelled).toBe(false);
    expect(asyncRes.stats.validCount).toBe(12000);
    expect(asyncRes.stats.uniqueEmployeesCount).toBe(400);
    expect(progressUpdates.length).toBeGreaterThanOrEqual(5);
    expect(progressUpdates[progressUpdates.length - 1]).toBe(100);

    // Mid-stream cancellation test
    let cancelAfterFirst = false;
    const cancelledRes = await interpretPlanningMatrixAsync(matrix, {
      importId: 'perf-cancel',
      config: {
        format: 'long',
        matriculeCol: 0,
        nomPrenomCol: 1,
        prenomCol: 2,
        dateCol: 3,
        codeCol: 4,
        headerRowIndex: 0,
      },
      codeMappings: {
        JOUR: { posteReel: 'JOUR', motifAbsence: null },
        SOIR: { posteReel: 'SOIR', motifAbsence: null },
        NUIT: { posteReel: 'NUIT', motifAbsence: null },
        REPOS: { posteReel: 'REPOS', motifAbsence: null },
      },
      employees,
      shouldCancel: () => cancelAfterFirst,
      onProgress: () => {
        cancelAfterFirst = true;
      },
    });
    expect(cancelledRes.cancelled).toBe(true);
    expect(cancelledRes.stats.validCount).toBeLessThan(12000);

    // Async deviation computation matches sync computation identically on 12,000 rows
    const syncDev = computeShiftDeviations(asyncRes.validRows, employees);
    const asyncDev = await computeShiftDeviationsAsync(asyncRes.validRows, employees);
    expect(asyncDev.totalObservations).toBe(syncDev.totalObservations);
    expect(asyncDev.totalEcarts).toBe(syncDev.totalEcarts);
    expect(asyncDev.tauxEcartGlobalPct).toBe(syncDev.tauxEcartGlobalPct);
    expect(asyncDev.parJour).toEqual(syncDev.parJour);
    expect(asyncDev.parGroupe).toEqual(syncDev.parGroupe);
  });
});

describe('Persistance des calculs, graphes et invalidation automatique par empreinte', () => {
  const baseImport: PlanningReelImport = {
    id: 'imp-cache-1',
    nom: 'Octobre 2026',
    periodeDebut: '2026-10-01',
    periodeFin: '2026-10-31',
    nomFichier: 'oct_2026.xlsx',
    formatDetecte: 'long',
    hashFichier: 'sha256-abcdef',
    nbLignes: 1200,
    nbEmployes: 40,
    nbRejets: 2,
    statut: 'termine',
    importePar: 'Admin',
    importeLe: '2026-11-01T08:00:00Z',
    version: 1,
    updatedAt: '2026-11-01T08:00:00Z',
  };

  it('génère une empreinte stable tant qu’aucune donnée affectant les résultats ne change et l’invalide immédiatement sinon', () => {
    const emp1 = makeEmployee({ id: 'e-1', badge: 'EMP-0001', groupeId: 'G1', telephone: '0550000001' });
    const emp2 = makeEmployee({ id: 'e-2', badge: 'EMP-0002', groupeId: 'G2', telephone: '0550000002' });

    const fpBase = computeRealPlanningAnalysisFingerprint({
      importRecord: baseImport,
      periodeDebut: '2026-10-01',
      periodeFin: '2026-10-31',
      employees: [emp1, emp2],
    });

    // Same data in different array order and different unrelated field (telephone) => identical fingerprint
    const fpSame = computeRealPlanningAnalysisFingerprint({
      importRecord: { ...baseImport },
      periodeDebut: '2026-10-01',
      periodeFin: '2026-10-31',
      employees: [
        { ...emp2, telephone: '0661999999' },
        { ...emp1, telephone: '0770888888' },
      ],
    });
    expect(fpSame).toBe(fpBase);

    // Changing shift group => MUST change fingerprint
    const fpGroupChanged = computeRealPlanningAnalysisFingerprint({
      importRecord: baseImport,
      periodeDebut: '2026-10-01',
      periodeFin: '2026-10-31',
      employees: [{ ...emp1, groupeId: 'G3' }, emp2],
    });
    expect(fpGroupChanged).not.toBe(fpBase);

    // Changing GPS coordinates => MUST change fingerprint
    const fpGpsChanged = computeRealPlanningAnalysisFingerprint({
      importRecord: baseImport,
      periodeDebut: '2026-10-01',
      periodeFin: '2026-10-31',
      employees: [{ ...emp1, gps: { lat: 35.86, lng: -0.32 } }, emp2],
    });
    expect(fpGpsChanged).not.toBe(fpBase);

    // Changing analysis period => MUST change fingerprint
    const fpPeriodChanged = computeRealPlanningAnalysisFingerprint({
      importRecord: baseImport,
      periodeDebut: '2026-10-05',
      periodeFin: '2026-10-31',
      employees: [emp1, emp2],
    });
    expect(fpPeriodChanged).not.toBe(fpBase);

    // Changing import version/row count => MUST change fingerprint
    const fpImportChanged = computeRealPlanningAnalysisFingerprint({
      importRecord: { ...baseImport, version: 2, nbLignes: 1250 },
      periodeDebut: '2026-10-01',
      periodeFin: '2026-10-31',
      employees: [emp1, emp2],
    });
    expect(fpImportChanged).not.toBe(fpBase);
  });

  it('sauvegarde et restaure les résultats d’analyse + graphes sans recalcul, puis invalide si l’empreinte change', () => {
    invalidateLocalRealPlanningSnapshots();
    const emp1 = makeEmployee({ id: 'e-1', badge: 'EMP-0001', groupeId: 'G1' });
    const fp = computeRealPlanningAnalysisFingerprint({
      importRecord: baseImport,
      periodeDebut: '2026-10-01',
      periodeFin: '2026-10-31',
      employees: [emp1],
    });

    const chartsSnapshot = {
      schemaVersion: REAL_PLANNING_ANALYSIS_SCHEMA_VERSION,
      rawDailyStats: [{ dateJour: '2026-10-01', posteReel: 'JOUR' as const, effectif: 12 }],
      dailyRows: [
        {
          dateJour: '2026-10-01',
          jour: 12,
          soir: 0,
          nuit: 0,
          repos: 0,
          absent: 0,
          totalPresents: 12,
        },
      ],
      peak: {
        dateJour: '2026-10-01',
        jour: 12,
        soir: 0,
        nuit: 0,
        repos: 0,
        absent: 0,
        totalPresents: 12,
      },
      trough: {
        dateJour: '2026-10-01',
        jour: 12,
        soir: 0,
        nuit: 0,
        repos: 0,
        absent: 0,
        totalPresents: 12,
      },
      avgPresents: 12,
      presentEmployeeDays: [{ employeeId: 'e-1', daysPresent: 20 }],
      gpsQualitySummary: {
        total: 1,
        levels: { exacte: 1, approximative: 0, commune_defaut: 0, absente: 0 },
        pickupModes: { repere: 1, domicile: 0, nonRattache: 0 },
        toRevalidateIds: [],
      },
      savedAt: '2026-11-01T09:00:00Z',
    };

    const deviationReport = {
      periodeDebut: '2026-10-01',
      periodeFin: '2026-10-31',
      totalObservations: 20,
      totalEcarts: 2,
      tauxEcartGlobalPct: 10,
      parJour: [],
      parGroupe: [],
      parEmploye: [],
      calculeLe: '2026-11-01T09:00:00Z',
      fingerprint: fp,
      chartsSnapshot,
    };

    saveLocalRealPlanningSnapshot({
      importId: baseImport.id,
      periodeDebut: '2026-10-01',
      periodeFin: '2026-10-31',
      fingerprint: fp,
      deviationReport,
      chartsSnapshot,
      savedAt: '2026-11-01T09:00:00Z',
    });

    // Hit with matching fingerprint
    const restored = loadLocalRealPlanningSnapshot(baseImport.id, '2026-10-01', '2026-10-31', fp);
    expect(restored).not.toBeNull();
    expect(restored?.deviationReport.tauxEcartGlobalPct).toBe(10);
    expect(restored?.chartsSnapshot.dailyRows).toHaveLength(1);
    expect(restored?.chartsSnapshot.avgPresents).toBe(12);

    // Miss when fingerprint changes (e.g. an employee changed shift group or GPS)
    const fpAfterEdit = computeRealPlanningAnalysisFingerprint({
      importRecord: baseImport,
      periodeDebut: '2026-10-01',
      periodeFin: '2026-10-31',
      employees: [{ ...emp1, repereId: 'rep-2' }],
    });
    const stale = loadLocalRealPlanningSnapshot(baseImport.id, '2026-10-01', '2026-10-31', fpAfterEdit);
    expect(stale).toBeNull();
  });

  it('résout correctement les entrées existantes de analyses_planning_reel (exact, legacy, stale et miss)', () => {
    const exactRow = {
      id: 'ana-1',
      import_id: 'imp-cache-1',
      parametres: {
        periodeDebut: '2026-10-01',
        periodeFin: '2026-10-31',
        fingerprint: 'fp-A',
        schemaVersion: REAL_PLANNING_ANALYSIS_SCHEMA_VERSION,
      },
      synthese: {
        periodeDebut: '2026-10-01',
        periodeFin: '2026-10-31',
        totalObservations: 100,
        totalEcarts: 5,
        tauxEcartGlobalPct: 5,
        parJour: [],
        parGroupe: [],
        parEmploye: [],
        calculeLe: '2026-11-01T09:00:00Z',
        fingerprint: 'fp-A',
        chartsSnapshot: {
          schemaVersion: REAL_PLANNING_ANALYSIS_SCHEMA_VERSION,
          rawDailyStats: [],
          dailyRows: [],
          presentEmployeeDays: [],
          gpsQualitySummary: {},
        },
      },
    };
    const legacyRow = {
      id: 'ana-legacy',
      import_id: 'imp-cache-1',
      parametres: { periodeDebut: '2026-09-01', periodeFin: '2026-09-30' },
      synthese: {
        periodeDebut: '2026-09-01',
        periodeFin: '2026-09-30',
        totalObservations: 80,
        totalEcarts: 4,
        tauxEcartGlobalPct: 5,
        parJour: [],
        parGroupe: [],
        parEmploye: [],
        calculeLe: '2026-10-01T09:00:00Z',
      },
    };

    // Exact match on importId + date range + fingerprint
    const exactRes = selectMatchingCachedAnalysisRow([exactRow, legacyRow], '2026-10-01', '2026-10-31', 'fp-A');
    expect(exactRes.matchType).toBe('exact');
    expect(exactRes.row?.id).toBe('ana-1');

    // Stale when fingerprint changed
    const staleRes = selectMatchingCachedAnalysisRow([exactRow, legacyRow], '2026-10-01', '2026-10-31', 'fp-B');
    expect(staleRes.matchType).toBe('stale');
    expect(staleRes.row).toBeNull();

    // Legacy row (no fingerprint yet) is reused without triggering a full recalculation
    const legacyRes = selectMatchingCachedAnalysisRow([exactRow, legacyRow], '2026-09-01', '2026-09-30', 'fp-ANY');
    expect(legacyRes.matchType).toBe('legacy');
    expect(legacyRes.row?.id).toBe('ana-legacy');

    // Different date range -> miss
    const missRes = selectMatchingCachedAnalysisRow([exactRow, legacyRow], '2026-08-01', '2026-08-31', 'fp-A');
    expect(missRes.matchType).toBe('miss');
    expect(missRes.row).toBeNull();
  });
});

describe('Mode Détail par groupe (ADM, 3x8, G1-G4) & écarts par shift', () => {
  it('filtre correctement les équipes ADM, 3X8 et groupes individuels', () => {
    expect(matchesRealPlanningGroupFilter('G1', '3X8')).toBe(true);
    expect(matchesRealPlanningGroupFilter('G4', '3X8')).toBe(true);
    expect(matchesRealPlanningGroupFilter('ADM', '3X8')).toBe(false);
    expect(matchesRealPlanningGroupFilter('ADM', 'ADM')).toBe(true);
    expect(matchesRealPlanningGroupFilter('G2', 'ADM')).toBe(false);
    expect(matchesRealPlanningGroupFilter('G2', 'G2')).toBe(true);
    expect(matchesRealPlanningGroupFilter('G2', 'TOUS')).toBe(true);
  });

  it('calcule les courbes journalières et écarts de shift séparément pour ADM, 3X8 et G3', () => {
    // On 2026-11-11 (Wednesday):
    // G1 -> REPOS, G2 -> NUIT, G3 -> JOUR, G4 -> SOIR, ADM -> JOUR (5x2)
    const employees = [
      makeEmployee({ id: 'e-g3', badge: 'EMP-1001', groupeId: 'G3' }),
      makeEmployee({ id: 'e-g4', badge: 'EMP-1002', groupeId: 'G4' }),
      makeEmployee({ id: 'e-adm', badge: 'EMP-2001', groupeId: 'ADM' }),
    ];

    const lines: PlanningReelLigne[] = [
      // G3 theoretical on 2026-11-11 is JOUR -> real SOIR = 1 shift deviation!
      { importId: 'imp-g', matricule: 'EMP-1001', dateJour: '2026-11-11', posteReel: 'SOIR', codeOrigine: 'SOIR' },
      // G4 theoretical on 2026-11-11 is SOIR -> real SOIR = matched!
      { importId: 'imp-g', matricule: 'EMP-1002', dateJour: '2026-11-11', posteReel: 'SOIR', codeOrigine: 'SOIR' },
      // ADM theoretical on 2026-11-11 (Wed) is JOUR -> real JOUR (MATIN) = matched!
      { importId: 'imp-g', matricule: 'EMP-2001', dateJour: '2026-11-11', posteReel: 'JOUR', codeOrigine: 'MATIN' },
      // ADM theoretical on 2026-11-13 (Fri) is REPOS -> real JOUR = 1 shift deviation!
      { importId: 'imp-g', matricule: 'EMP-2001', dateJour: '2026-11-13', posteReel: 'JOUR', codeOrigine: 'JOUR' },
    ];

    const admDetail = computeGroupDetailCurveSeries(lines, employees, 'ADM');
    expect(admDetail.rows).toHaveLength(2);
    expect(admDetail.totalObservations).toBe(2);
    expect(admDetail.totalConformes).toBe(1);
    expect(admDetail.totalEcarts).toBe(1);
    expect(admDetail.ecartsParShiftReel.JOUR).toBe(1);
    expect(admDetail.rows[0].posteTheorique).toBe('JOUR');
    expect(admDetail.rows[1].posteTheorique).toBe('REPOS');
    expect(admDetail.rows[1].nbEcartsShift).toBe(1);

    const team3x8Detail = computeGroupDetailCurveSeries(lines, employees, '3X8');
    expect(team3x8Detail.rows).toHaveLength(1);
    expect(team3x8Detail.rows[0].posteTheorique).toBe('MIXTE_3X8');
    expect(team3x8Detail.rows[0].soir).toBe(2);
    expect(team3x8Detail.rows[0].jour).toBe(0); // ADM (JOUR) excluded from 3x8!
    expect(team3x8Detail.totalConformes).toBe(1);
    expect(team3x8Detail.totalEcarts).toBe(1);
    expect(team3x8Detail.ecartsParShiftReel.SOIR).toBe(1);

    const allSummaries = buildAllGroupDetailSummaries(lines, employees);
    expect(allSummaries.G3.totalEcarts).toBe(1);
    expect(allSummaries.G3.rows[0].posteTheorique).toBe('JOUR');
    expect(allSummaries.G4.totalEcarts).toBe(0);
    expect(allSummaries.G4.totalConformes).toBe(1);

    // Consistency with computeShiftDeviations when a 3x8 worker (G3 theoretical JOUR) works NUIT
    const g3NuitLines: PlanningReelLigne[] = [
      { importId: 'imp-g2', matricule: 'EMP-1001', dateJour: '2026-11-11', posteReel: 'NUIT', codeOrigine: 'NUIT' },
    ];
    expect(computeShiftDeviations(g3NuitLines, employees).totalEcarts).toBe(1);
    expect(computeGroupDetailCurveSeries(g3NuitLines, employees, 'G3').totalEcarts).toBe(1);
  });
});

describe('Résilience upsert non_ramasses (déduplication clé métier & anti non_ramasses_pkey)', () => {
  it('déduplique les doublons sur la clé métier (scenario_id, matricule, shift, motif, repere_id) et produit des IDs déterministes 1:1', () => {
    const scenario = {
      id: 'SC-CR-dedup01-42-3-clarke_wright',
      nom: 'Circuit réel dédup',
      dateCalcul: '2026-11-29T10:00:00Z',
      dateApplication: '2026-10-01',
      tranche: 'JOUR',
      sens: 'aller',
      auteur: 'Test',
      statut: 'brouillon',
      graine: 42,
      versionAlgo: '3.7',
      parametres: {} as any,
      indicateurs: {} as any,
      instantanPlanning: {},
      lignes: [],
      nonRamasses: [
        {
          employeeId: 'emp-1',
          badge: 'EMP-0001',
          nom: '',
          groupe: 'G1',
          shift: 'jour',
          raison: 'sans_gps',
          pointPrevu: 'Inconnu',
        },
        {
          // Exact duplicate business key even with different casing/missing actionSuggeree merged
          employeeId: 'emp-1',
          badge: 'EMP-0001',
          nom: 'Ali Ben',
          groupe: 'G1',
          shift: 'JOUR',
          raison: 'sans_gps',
          pointPrevu: 'Inconnu',
          actionSuggeree: 'Revalider GPS',
        },
        {
          // Different date in pointPrevu -> distinct row preserved
          employeeId: 'emp-1',
          badge: 'EMP-0001',
          nom: 'Ali Ben',
          groupe: 'G1',
          shift: 'NUIT',
          raison: 'ecart_shift_sans_place',
          pointPrevu: 'Écart shift 2026-10-02 (NUIT)',
        },
      ] as any,
    } as any;

    const payloads = buildNonRamassesPayloads(scenario);
    expect(payloads).toHaveLength(2);
    expect(payloads[0]).toMatchObject({
      id: 'SC-CR-dedup01-42-3-clarke_wright::NR::JOUR::EMP-0001::sans_gps::Inconnu',
      matricule: 'EMP-0001',
      shift: 'JOUR',
      motif: 'sans_gps',
      repere_id: 'Inconnu',
      nom: 'Ali Ben',
      action_suggeree: 'Revalider GPS',
    });
    expect(payloads[1].id).toBe(
      'SC-CR-dedup01-42-3-clarke_wright::NR::NUIT::EMP-0001::ecart_shift_sans_place::Écart shift 2026-10-02 (NUIT)'
    );
  });

  it('persiste les non_ramasses dédupliqués via POST /api/scenarios sur l API PHP et remonte les erreurs HTTP', async () => {
    const scenario = {
      id: 'SC-CR-1',
      nom: 'Scénario test PHP API',
      dateCalcul: '2026-10-01T08:00:00Z',
      dateApplication: '2026-10-01',
      tranche: 'JOUR',
      sens: 'aller',
      auteur: 'Admin',
      statut: 'brouillon',
      graine: 42,
      versionAlgo: '4.0.0-MYSQL',
      parametres: {},
      indicateurs: {},
      instantanPlanning: {},
      lignes: [],
      nonRamasses: [
        {
          employeeId: 'emp-1',
          badge: 'EMP-0001',
          nom: '',
          groupe: 'G1',
          shift: 'JOUR',
          raison: 'sans_gps',
          pointPrevu: 'Inconnu',
        },
        {
          employeeId: 'emp-1',
          badge: 'EMP-0001',
          nom: 'Ali Ben',
          groupe: 'G1',
          shift: 'JOUR',
          raison: 'sans_gps',
          pointPrevu: 'Inconnu',
          actionSuggeree: 'Revalider GPS',
        },
      ],
    } as any;

    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init });
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      const resOk = await persistScenarioNonRamasses(scenario);
      expect(resOk.success).toBe(true);
      expect(calls).toHaveLength(3);
      expect(calls[0].url).toContain('/scenarios');
      expect(calls[0].init?.method).toBe('POST');
      const headerBody = JSON.parse(String(calls[0].init?.body || '{}'));
      expect(headerBody.scenario.id).toBe('SC-CR-1');
      expect(headerBody.clearChildren).toBe(false);
      expect(headerBody.lignes).toHaveLength(0);
      expect(headerBody.nonRamasses).toHaveLength(0);

      expect(calls[1].url).toContain('/scenarios/SC-CR-1/lignes');
      expect(calls[1].init?.method).toBe('POST');

      expect(calls[2].url).toContain('/scenarios/SC-CR-1/non-ramasses');
      expect(calls[2].init?.method).toBe('POST');
      const nrBody = JSON.parse(String(calls[2].init?.body || '{}'));
      expect(nrBody.append).toBe(false);
      expect(nrBody.items).toHaveLength(1);
      expect(nrBody.items[0]).toMatchObject({
        matricule: 'EMP-0001',
        nom: 'Ali Ben',
        action_suggeree: 'Revalider GPS',
      });

      // Server error is surfaced cleanly without throwing
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: 'Erreur MySQL simulée' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;

      const resErr = await persistScenarioNonRamasses(scenario);
      expect(resErr.success).toBe(false);
      expect(resErr.error).toContain('Erreur MySQL simulée');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('Équivalence officielle MATIN = JOUR (planning 08h00–16h00 · relève 07:45)', () => {
  it('définit le référentiel horaire JOUR / MATIN sur 08:00–16:00 (relève 07:45)', () => {
    expect(SHIFT_SCHEDULE_DEFINITIONS.JOUR).toMatchObject({
      code: 'JOUR',
      heureDebut: '08:00',
      heureFin: '16:00',
      heureReleve: '07:45',
    });
    expect(SHIFT_SCHEDULE_DEFINITIONS.JOUR.aliases).toEqual(
      expect.arrayContaining(['JOUR', 'MATIN', '08:00-16:00', '8h-16h', '07:45'])
    );
  });

  it('normalise toutes les variantes MATIN, JOUR et 8h-16h vers JOUR dans normalizeShiftType', () => {
    const matinJourVariants = [
      'JOUR',
      'MATIN',
      'Matinée',
      'JOUR / MATIN',
      'MATIN / JOUR',
      '8h à 16h',
      '8h-16h',
      '08:00-16:00',
      '08h00 - 16h00',
      'MATIN (8h-16h)',
      'JOUR 08:00 16:00',
      '07:45',
    ];
    for (const variant of matinJourVariants) {
      expect(normalizeShiftType(variant)).toBe('JOUR');
    }

    expect(normalizeShiftType('SOIR')).toBe('SOIR');
    expect(normalizeShiftType('16h-00h')).toBe('SOIR');
    expect(normalizeShiftType('15:45')).toBe('SOIR');
    expect(normalizeShiftType('NUIT')).toBe('NUIT');
    expect(normalizeShiftType('00h-08h')).toBe('NUIT');
    expect(normalizeShiftType('23:45')).toBe('NUIT');
    expect(normalizeShiftType('REPOS')).toBe('REPOS');
  });

  it('mappe MATIN, JOUR et 8h à 16h vers JOUR dans les parseurs Excel/CSV tout en gardant M ambigu', () => {
    for (const code of [
      'MATIN',
      'Matinée',
      'MATINS',
      'Équipe Matin',
      'Poste du Matin',
      'Shift Matin',
      'JOUR',
      'JOUR / MATIN',
      'MATIN / JOUR',
      '8h à 16h',
      '08:00-16:00',
      'MATIN (8h-16h)',
      'MATIN 08:00-16:00',
      '07:45',
    ]) {
      expect(resolveUnambiguousCodeTarget(code)).toEqual({ posteReel: 'JOUR', motifAbsence: null });
      expect(normalizeRealPlanningShift(code)).toBe('JOUR');
    }

    // Les phrases d'absence mentionnant matin ne sont pas forcées en JOUR
    expect(normalizeRealPlanningShift('ABSENT MATIN')).toBeNull();

    // "M" seul reste ambigu (Matin vs Maladie) pour ne pas forcer de faux positifs
    expect(resolveUnambiguousCodeTarget('M')).toBeNull();
    expect(normalizeRealPlanningShift('M')).toBeNull();

    // Vérifier aussi via mapSourceMatrixToRealPlanning + autoMapRealPlanningForInjection
    const autoMapped = autoMapRealPlanningForInjection([
      ['MATRICULE', 'NOM', 'PRENOM', 'DATE', 'SHIFT'],
      ['EMP-0123', 'Benali', 'Karim', '01/10/2026', 'MATIN'],
      ['EMP-0124', 'Saidi', 'Nadia', '01/10/2026', 'Équipe Matin (8h-16h)'],
    ]);
    expect(autoMapped.rows[0].posteReel).toBe('JOUR');
    expect(autoMapped.rows[1].posteReel).toBe('JOUR');
    expect(autoMapped.shiftCodeMappings['MATIN']).toEqual({ posteReel: 'JOUR', motifAbsence: null });
  });

  it('normalise MATIN et 8h-16h vers JOUR lors de la construction des payloads Supabase', () => {
    const lignesPayloads = buildLignesOptimiseesPayloads({
      id: 'SC-MATIN-1',
      lignes: [
        {
          id: 'L-1',
          nom: 'Ligne 01',
          vehiculeId: 'BUS-01',
          tranche: 'MATIN' as any,
          pointArrivee: 'Site',
          heureArrivee: '07:45',
          distanceKm: 12,
          tempsEstimeMin: 25,
          tauxRemplissage: 80,
          coutEstimeDzd: 4500,
          arrets: [],
          employesAffectes: [],
          employesIds: [],
          nbEmployes: 10,
        },
      ],
    } as any);

    expect(lignesPayloads[0].shift).toBe('JOUR');

    const nonRamassesPayloads = buildNonRamassesPayloads({
      id: 'SC-MATIN-1',
      nonRamasses: [
        {
          employeeId: 'e1',
          badge: 'EMP-0001',
          nom: 'Test',
          groupe: 'G1',
          shift: '8h-16h' as any,
          raison: 'sans_gps',
          pointPrevu: 'Inconnu',
        },
        {
          employeeId: 'e1',
          badge: 'EMP-0001',
          nom: 'Test',
          groupe: 'G1',
          shift: 'MATIN' as any,
          raison: 'sans_gps',
          pointPrevu: 'Inconnu',
        },
      ],
    } as any);

    expect(nonRamassesPayloads).toHaveLength(1);
    expect(nonRamassesPayloads[0].shift).toBe('JOUR');
    expect(nonRamassesPayloads[0].id).toBe('SC-MATIN-1::NR::JOUR::EMP-0001::sans_gps::Inconnu');
  });
});

describe('Portail public employés : données précises, valides et source « Saisi Manuel sur APP. »', () => {
  it('classe comme précis et valide toute position saisie ou confirmée par l’employé sur le portail public', () => {
    clearGpsClassificationCache();

    // 1. Employé saisissant une position sur le portail public, même près du centre commune d'Arzew
    //    (35.8505, -0.3165 est proche du chef-lieu) ou avec une précision navigateur brute élevée (150m)
    const portalEmp = makeEmployee({
      id: 'emp-portal-1',
      badge: 'EMP-5001',
      commune: 'Arzew',
      daira: 'Arzew',
      wilaya: 'Oran',
      gps: { lat: 35.8505, lng: -0.3165 },
      gpsPrecision: 150,
      gpsSource: 'navigateur',
      sourceLocalisation: 'Saisi Manuel sur APP.',
      gpsRevalidePar: 'Portail Employé',
      gpsRevalideLe: '2026-12-02T10:00:00Z',
      gpsRevalidationRequise: false,
    });

    expect(isPublicPortalValidatedGps(portalEmp)).toBe(true);
    expect(resolveLocationDataSource(portalEmp)).toBe('Saisi Manuel sur APP.');
    expect(classerPrecisionGps(portalEmp, [portalEmp])).toMatchObject({
      niveau: 'precis',
      revalidationRequise: false,
    });
    expect(evaluateEmployeeGpsValidity(portalEmp)).toMatchObject({
      status: 'valide',
      niveau: 'precis',
    });

    // 2. Employé ayant confirmé sur le portail public une position héritée d'un ancien import
    //    avec source_localisation encore à 'Dossier' en base
    const portalConfirmedLegacy = makeEmployee({
      id: 'emp-portal-2',
      badge: 'EMP-5002',
      gps: { lat: 35.8042, lng: -0.2594 },
      gpsPrecision: 10,
      gpsSource: 'import',
      sourceLocalisation: 'Dossier',
      gpsRevalidePar: 'Portail Employé (Confirmation)',
      gpsRevalideLe: '2026-12-02T10:05:00Z',
      gpsRevalidationRequise: false,
    });

    expect(isPublicPortalValidatedGps(portalConfirmedLegacy)).toBe(true);
    expect(resolveLocationDataSource(portalConfirmedLegacy)).toBe('Saisi Manuel sur APP.');
    expect(classerPrecisionGps(portalConfirmedLegacy, [portalConfirmedLegacy])).toMatchObject({
      niveau: 'precis',
      revalidationRequise: false,
    });
    expect(evaluateEmployeeGpsValidity(portalConfirmedLegacy)).toMatchObject({
      status: 'valide',
      niveau: 'precis',
    });

    // 3. >= 10 employés ayant choisi un même arrêt de ramassage sur le portail public
    //    ne doivent pas être marqués 'suspect' ni invalidés
    const sharedStopCoords = { lat: 35.7125, lng: -0.6185 };
    const sharedPortalEmployees = Array.from({ length: 12 }, (_, idx) =>
      makeEmployee({
        id: `emp-stop-${idx + 1}`,
        badge: `EMP-6${String(idx + 1).padStart(3, '0')}`,
        adresse: `Quartier distinct ${idx + 1}`,
        gps: sharedStopCoords,
        gpsPrecision: 10,
        gpsSource: 'carte',
        sourceLocalisation: 'Saisi Manuel sur APP.',
        gpsRevalidePar: 'Portail Employé',
        gpsRevalideLe: '2026-12-02T10:10:00Z',
        gpsRevalidationRequise: false,
      })
    );
    const dupIndex = buildGpsDuplicateIndex(sharedPortalEmployees);
    expect(classerPrecisionGps(sharedPortalEmployees[0], sharedPortalEmployees)).toMatchObject({
      niveau: 'precis',
      revalidationRequise: false,
    });
    expect(evaluateEmployeeGpsValidity(sharedPortalEmployees[0], dupIndex)).toMatchObject({
      status: 'valide',
      niveau: 'precis',
    });

    // 4. Contrôle : une position importée non confirmée reste classée approximative/non validée
    //    et une position en mer Méditerranée reste invalide
    const importedEmp = makeEmployee({
      id: 'emp-import-1',
      badge: 'EMP-7001',
      gps: { lat: 35.7125, lng: -0.6185 },
      gpsPrecision: 20,
      gpsSource: 'import',
      sourceLocalisation: 'Dossier',
      gpsRevalidationRequise: undefined,
    });
    expect(isPublicPortalValidatedGps(importedEmp)).toBe(false);
    expect(resolveLocationDataSource(importedEmp)).toBe('Dossier');
    expect(classerPrecisionGps(importedEmp, [importedEmp]).niveau).toBe('approximatif');
    expect(evaluateEmployeeGpsValidity(importedEmp).status).toBe('non_valide');

    const offshorePortalEmp = makeEmployee({
      id: 'emp-offshore-1',
      badge: 'EMP-8001',
      gps: { lat: 36.15, lng: -0.5 }, // en mer Méditerranée
      gpsSource: 'manuel',
      sourceLocalisation: 'Saisi Manuel sur APP.',
      gpsRevalidePar: 'Portail Employé',
      gpsRevalidationRequise: false,
    });
    expect(evaluateEmployeeGpsValidity(offshorePortalEmp).status).toBe('invalide');
  });
});

describe('Départ de ligne dédiée par arrêt et convergence permanente sur TOSYALI ALGÉRIE', () => {
  it('résout indépendamment plusieurs points de départ de ligne désignés (estDepartCircuit)', () => {
    const withoutDepart = SAMPLE_REPERES.map((r) => ({ ...r, estDepartCircuit: false }));
    expect(getDesignatedDepartReperes(withoutDepart)).toHaveLength(0);
    expect(resolveDepartureOrigins(withoutDepart)).toEqual([]);
    expect(resolveCircuitEndpoint(withoutDepart).id).toBe(SITE_TOSYALI_ENDPOINT_ID);
    expect(resolveCircuitEndpoint(withoutDepart).isSiteTosyali).toBe(true);

    const withMultipleDeparts = SAMPLE_REPERES.map((r) => ({
      ...r,
      estDepartCircuit: r.id === 'rep-1' || r.id === 'rep-2',
    }));
    expect(getDesignatedDepartReperes(withMultipleDeparts).map((r) => r.id)).toEqual(['rep-1', 'rep-2']);
    expect(resolveDepartureOrigins(withMultipleDeparts).map((o) => o.id)).toEqual(['rep-1', 'rep-2']);
    expect(resolveDepartureOrigins(withMultipleDeparts, NO_CUSTOM_DEPART_ID)).toEqual([]);
    expect(resolveDepartureOrigins(withMultipleDeparts, 'rep-2').map((o) => o.id)).toEqual(['rep-2']);

    // resolveScenarioDepartureStops lit les lignes dédiées ou les paramètres sans jamais remplacer Tosyali
    expect(resolveScenarioDepartureStops(null, withoutDepart)).toEqual([]);
    expect(
      resolveScenarioDepartureStops(
        {
          parametres: {
            pointDepartId: 'rep-2',
            pointDepartNom: 'Place Bethioua',
            pointDepartGps: { lat: 35.8012, lng: -0.2584 },
          } as any,
          lignes: [],
        },
        []
      )
    ).toMatchObject([
      {
        id: 'rep-2',
        nom: 'Place Bethioua',
        isSiteTosyali: false,
      },
    ]);
    expect(resolveScenarioEndpoint(null, withoutDepart).id).toBe(SITE_TOSYALI_ENDPOINT_ID);
  });

  it('crée des lignes dédiées au départ du repère désigné tout en gardant Tosyali Algérie comme point de convergence de toute la flotte', () => {
    // Repère dédié à l’ouest (Bousfer) + repère standard à l’est (Arzew) pour vérifier que les autres bus restent normaux
    const bousferStop: Repere = {
      id: 'rep-bousfer',
      nom: 'Bousfer Village',
      adresse: 'Centre Bousfer',
      commune: 'Bousfer',
      daira: 'Ain El Turk',
      wilaya: 'Oran',
      region: 'Ouest',
      gps: { lat: 35.7105, lng: -0.822 },
      rayonMarcheM: 700,
      type: 'arret_bus',
      capaciteAttente: 50,
      voieSecurisee: true,
      verrouille: true,
      actif: true,
      origine: 'manuel',
      statut: 'valide',
      localisationAuto: false,
      estPermanent: false,
      estDepartCircuit: true,
    };
    const allReperes: Repere[] = [
      ...SAMPLE_REPERES.map((r) => ({ ...r, estDepartCircuit: false })),
      bousferStop,
    ];

    const bousferEmployees = Array.from({ length: 4 }, (_, idx) =>
      makeEmployee({
        id: `emp-bousfer-${idx + 1}`,
        badge: `EMP-900${idx + 1}`,
        groupeId: 'G3',
        modeRamassage: 'repere',
        repereId: 'rep-bousfer',
        commune: 'Bousfer',
        gps: { lat: 35.7105, lng: -0.822 },
      })
    );
    const arzewEmployees = Array.from({ length: 4 }, (_, idx) =>
      makeEmployee({
        id: `emp-arzew-${idx + 1}`,
        badge: `EMP-910${idx + 1}`,
        groupeId: 'G3',
        modeRamassage: 'repere',
        repereId: 'rep-1',
        commune: 'Arzew',
        gps: { lat: 35.8508, lng: -0.3162 },
      })
    );

    const scenarioAller = runOptimization(
      [...bousferEmployees, ...arzewEmployees],
      allReperes,
      SAMPLE_VEHICULES,
      [],
      {
        dateApplication: '2026-11-11',
        tranche: 'JOUR',
        sens: 'aller',
        strategie: 'minimiser_km',
      }
    );

    expect(scenarioAller.lignes.length).toBeGreaterThanOrEqual(2);
    const dedicatedLine = scenarioAller.lignes.find((l) => l.pointDepartId === 'rep-bousfer');
    const standardLine = scenarioAller.lignes.find(
      (l) => !l.pointDepartId && l.arrets.some((a) => a.repereId === 'rep-1')
    );

    expect(dedicatedLine).toBeDefined();
    expect(standardLine).toBeDefined();

    // Ligne dédiée : démarre à Bousfer (Arrêt #1) et converge sur TOSYALI ALGERIE
    expect(dedicatedLine!.arrets[0].repereId).toBe('rep-bousfer');
    expect(dedicatedLine!.polylineCoords[0][0]).toBeCloseTo(35.7105, 4);
    expect(dedicatedLine!.polylineCoords[0][1]).toBeCloseTo(-0.822, 4);
    const dedicatedEnd = dedicatedLine!.polylineCoords[dedicatedLine!.polylineCoords.length - 1];
    expect(dedicatedEnd[0]).toBeCloseTo(SITE_TOSYALI.coordonnees.lat, 4);
    expect(dedicatedEnd[1]).toBeCloseTo(SITE_TOSYALI.coordonnees.lng, 4);

    // Autre ligne : suit la logique normale sans pointDepartId et converge toujours vers TOSYALI ALGERIE
    expect(standardLine!.pointDepartId).toBeUndefined();
    const standardEnd = standardLine!.polylineCoords[standardLine!.polylineCoords.length - 1];
    expect(standardEnd[0]).toBeCloseTo(SITE_TOSYALI.coordonnees.lat, 4);
    expect(standardEnd[1]).toBeCloseTo(SITE_TOSYALI.coordonnees.lng, 4);

    // Sens retour : départ depuis TOSYALI ALGERIE, terminus final sur Bousfer Village
    const scenarioRetour = runOptimization(
      [...bousferEmployees, ...arzewEmployees],
      allReperes,
      SAMPLE_VEHICULES,
      [],
      {
        dateApplication: '2026-11-11',
        tranche: 'JOUR',
        sens: 'retour',
        strategie: 'minimiser_km',
      }
    );
    const dedicatedRetour = scenarioRetour.lignes.find((l) => l.pointDepartId === 'rep-bousfer');
    expect(dedicatedRetour).toBeDefined();
    expect(dedicatedRetour!.polylineCoords[0][0]).toBeCloseTo(SITE_TOSYALI.coordonnees.lat, 4);
    expect(dedicatedRetour!.polylineCoords[0][1]).toBeCloseTo(SITE_TOSYALI.coordonnees.lng, 4);
    expect(dedicatedRetour!.arrets[dedicatedRetour!.arrets.length - 1].repereId).toBe('rep-bousfer');
    const retourEnd = dedicatedRetour!.polylineCoords[dedicatedRetour!.polylineCoords.length - 1];
    expect(retourEnd[0]).toBeCloseTo(35.7105, 4);
    expect(retourEnd[1]).toBeCloseTo(-0.822, 4);

    // Recalcul après modification manuelle : préserve Bousfer sur la ligne dédiée & Tosyali en convergence
    const recalculated = recalculateScenarioFromLignes(
      scenarioAller,
      scenarioAller.lignes,
      scenarioAller.nonRamasses,
      SAMPLE_VEHICULES
    );
    expect(recalculated.lignes.find((l) => l.pointDepartId === 'rep-bousfer')).toBeDefined();
    const recalcEnd =
      recalculated.lignes[0].polylineCoords[recalculated.lignes[0].polylineCoords.length - 1];
    expect(recalcEnd[0]).toBeCloseTo(SITE_TOSYALI.coordonnees.lat, 4);
    expect(recalcEnd[1]).toBeCloseTo(SITE_TOSYALI.coordonnees.lng, 4);

    // Dépassement de capacité sur Bousfer -> plusieurs circuits dédiés créés automatiquement au besoin
    const overflowEmployees = Array.from({ length: 18 }, (_, idx) =>
      makeEmployee({
        id: `emp-bousfer-ov-${idx + 1}`,
        badge: `EMP-930${idx + 1}`,
        groupeId: 'G3',
        modeRamassage: 'repere',
        repereId: 'rep-bousfer',
        commune: 'Bousfer',
        gps: { lat: 35.7105, lng: -0.822 },
      })
    );
    const overflowFleet: Vehicule[] = [
      { ...SAMPLE_VEHICULES[1], id: 'v-ov-1', capacite: 8, nombreDisponible: 3 },
    ];
    const overflowScenario = runOptimization(overflowEmployees, allReperes, overflowFleet, [], {
      dateApplication: '2026-11-11',
      tranche: 'JOUR',
      sens: 'aller',
      strategie: 'minimiser_bus',
    });
    const bousferLines = overflowScenario.lignes.filter((l) => l.pointDepartId === 'rep-bousfer');
    expect(bousferLines.length).toBe(3);
    for (const line of bousferLines) {
      expect(line.arrets[0].repereId).toBe('rep-bousfer');
      const last = line.polylineCoords[line.polylineCoords.length - 1];
      expect(last[0]).toBeCloseTo(SITE_TOSYALI.coordonnees.lat, 4);
      expect(last[1]).toBeCloseTo(SITE_TOSYALI.coordonnees.lng, 4);
    }
  });

  it('génère la ligne dédiée dans buildCircuitReelScenario avec départ au repère choisi et convergence sur TOSYALI ALGÉRIE', () => {
    const bousferStop: Repere = {
      id: 'rep-bousfer',
      nom: 'Bousfer Village',
      adresse: 'Centre Bousfer',
      commune: 'Bousfer',
      daira: 'Ain El Turk',
      wilaya: 'Oran',
      region: 'Ouest',
      gps: { lat: 35.7105, lng: -0.822 },
      rayonMarcheM: 700,
      type: 'arret_bus',
      capaciteAttente: 50,
      voieSecurisee: true,
      verrouille: true,
      actif: true,
      origine: 'manuel',
      statut: 'valide',
      localisationAuto: false,
      estPermanent: false,
      estDepartCircuit: true,
    };
    const allReperes = [...SAMPLE_REPERES, bousferStop];

    const employees = [
      ...Array.from({ length: 4 }, (_, idx) =>
        makeEmployee({
          id: `emp-cr-bousfer-${idx + 1}`,
          badge: `EMP-920${idx + 1}`,
          groupeId: 'G3',
          modeRamassage: 'repere',
          repereId: 'rep-bousfer',
          commune: 'Bousfer',
          gps: { lat: 35.7105, lng: -0.822 },
        })
      ),
      ...Array.from({ length: 4 }, (_, idx) =>
        makeEmployee({
          id: `emp-cr-arzew-${idx + 1}`,
          badge: `EMP-925${idx + 1}`,
          groupeId: 'G3',
          modeRamassage: 'repere',
          repereId: 'rep-1',
          commune: 'Arzew',
          gps: { lat: 35.8508, lng: -0.3162 },
        })
      ),
    ];
    const lignesPlanning: PlanningReelLigne[] = ['2026-10-01', '2026-10-02', '2026-10-03'].flatMap(
      (dateJour) =>
        employees.map((e) => ({
          importId: 'imp-hub-test',
          matricule: e.badge,
          dateJour,
          posteReel: 'JOUR' as const,
          motifAbsence: null,
          codeOrigine: 'J',
        }))
    );
    const importRecord: PlanningReelImport = {
      id: 'imp-hub-test',
      nom: 'Test Départ Ligne',
      periodeDebut: '2026-10-01',
      periodeFin: '2026-10-03',
      nomFichier: 'hub.xlsx',
      formatDetecte: 'large',
      hashFichier: 'hash-hub',
      nbLignes: lignesPlanning.length,
      nbEmployes: employees.length,
      nbRejets: 0,
      statut: 'termine',
      importePar: 'Admin',
      importeLe: '2026-11-01T00:00:00Z',
    };

    const scenario = buildCircuitReelScenario({
      importRecord,
      lignesPlanning,
      employees,
      reperes: allReperes,
      vehicules: SAMPLE_VEHICULES,
      auteur: 'Test',
      seuilPresenceJours: 2,
      pointDepartId: 'rep-bousfer',
      graine: 101,
    });

    expect(scenario.parametres.pointDepartId).toBe('rep-bousfer');
    expect(scenario.parametres.pointDepartNom).toBe('Bousfer Village');

    const dedicatedLine = scenario.lignes.find((l) => l.pointDepartId === 'rep-bousfer');
    const standardLine = scenario.lignes.find(
      (l) => !l.pointDepartId && l.arrets.some((a) => a.repereId === 'rep-1')
    );

    expect(dedicatedLine).toBeDefined();
    expect(standardLine).toBeDefined();
    expect(dedicatedLine!.arrets[0].repereId).toBe('rep-bousfer');

    const dedicatedEnd = dedicatedLine!.polylineCoords[dedicatedLine!.polylineCoords.length - 1];
    expect(dedicatedEnd[0]).toBeCloseTo(SITE_TOSYALI.coordonnees.lat, 4);
    expect(dedicatedEnd[1]).toBeCloseTo(SITE_TOSYALI.coordonnees.lng, 4);

    const standardEnd = standardLine!.polylineCoords[standardLine!.polylineCoords.length - 1];
    expect(standardEnd[0]).toBeCloseTo(SITE_TOSYALI.coordonnees.lat, 4);
    expect(standardEnd[1]).toBeCloseTo(SITE_TOSYALI.coordonnees.lng, 4);
  });
});






