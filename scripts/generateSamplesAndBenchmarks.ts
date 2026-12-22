import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import * as XLSX from 'xlsx';
import {
  buildInitialCodeMappings,
  computeShiftDeviations,
  detectPlanningFormat,
  interpretPlanningMatrix,
} from '../src/lib/realPlanning';
import { buildCircuitReelScenario, createSeededRng } from '../src/lib/circuitReelStrategy';
import { getGroupShift } from '../src/lib/planning';
import {
  Employee,
  PlanningReelImport,
  Repere,
  Vehicule,
} from '../src/types';

const DOCS_DIR = path.resolve(process.cwd(), 'docs');
fs.mkdirSync(DOCS_DIR, { recursive: true });

const GROUPS = ['G1', 'G2', 'G3', 'G4', 'ADM'];
const COMMUNES = [
  { commune: 'Arzew', daira: 'Arzew', wilaya: 'Oran', lat: 35.8508, lng: -0.3162 },
  { commune: 'Bethioua', daira: 'Bethioua', wilaya: 'Oran', lat: 35.8012, lng: -0.2584 },
  { commune: 'Ain El Bia', daira: 'Bethioua', wilaya: 'Oran', lat: 35.7885, lng: -0.2962 },
  { commune: 'Gdyel', daira: 'Gdyel', wilaya: 'Oran', lat: 35.7841, lng: -0.4275 },
  { commune: 'Bir El Djir', daira: 'Bir El Djir', wilaya: 'Oran', lat: 35.7204, lng: -0.5453 },
  { commune: 'Oran', daira: 'Oran', wilaya: 'Oran', lat: 35.6971, lng: -0.6308 },
  { commune: 'Es Senia', daira: 'Es Senia', wilaya: 'Oran', lat: 35.6478, lng: -0.6241 },
  { commune: 'Mostaganem', daira: 'Mostaganem', wilaya: 'Mostaganem', lat: 35.9311, lng: 0.0892 },
];

function generateDates(startIso: string, count: number): string[] {
  const result: string[] = [];
  const [y, m, d] = startIso.split('-').map(Number);
  const startMs = Date.UTC(y, m - 1, d);
  for (let i = 0; i < count; i++) {
    const dt = new Date(startMs + i * 86400000);
    const iso = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
      dt.getUTCDate()
    ).padStart(2, '0')}`;
    result.push(iso);
  }
  return result;
}

function buildSyntheticFleet(empCount: number): Vehicule[] {
  const busesNeeded = Math.max(15, Math.ceil(empCount / 22));
  return [
    {
      id: 'veh-bus50',
      nom: 'Bus 50 places',
      numeroBus: 'B50',
      type: 'bus_50',
      capacite: 50,
      nombreDisponible: Math.ceil(busesNeeded * 0.6),
      couleur: '#1d4ed8',
      immatriculation: '00500-126-31',
      statut: 'disponible',
      prestataire: 'Tosyali Transport',
      coutKmDzd: 120,
      coutFixeJourDzd: 10000,
    },
    {
      id: 'veh-bus29',
      nom: 'Bus 29 places',
      numeroBus: 'B29',
      type: 'bus_29',
      capacite: 29,
      nombreDisponible: Math.ceil(busesNeeded * 0.6),
      couleur: '#047857',
      immatriculation: '00290-126-31',
      statut: 'disponible',
      prestataire: 'Tosyali Transport',
      coutKmDzd: 90,
      coutFixeJourDzd: 7500,
    },
    {
      id: 'veh-mini15',
      nom: 'Minibus 15 places',
      numeroBus: 'M15',
      type: 'minibus_15',
      capacite: 15,
      nombreDisponible: Math.ceil(busesNeeded * 0.5),
      couleur: '#b45309',
      immatriculation: '00150-126-31',
      statut: 'disponible',
      prestataire: 'Tosyali Transport',
      coutKmDzd: 65,
      coutFixeJourDzd: 5000,
    },
  ];
}

function buildSyntheticReperes(): Repere[] {
  const reperes: Repere[] = [];
  COMMUNES.forEach((c, idx) => {
    for (let k = 0; k < 3; k++) {
      reperes.push({
        id: `rep-${idx}-${k}`,
        nom: `Point ${c.commune} #${k + 1}`,
        adresse: `Centre ${c.commune}`,
        commune: c.commune,
        daira: c.daira,
        wilaya: c.wilaya,
        region: 'Ouest',
        gps: {
          lat: Number((c.lat + (k - 1) * 0.0045).toFixed(5)),
          lng: Number((c.lng + (k - 1) * 0.0055).toFixed(5)),
        },
        rayonMarcheM: 700,
        type: 'arret_bus',
        capaciteAttente: 50,
        voieSecurisee: true,
        verrouille: true,
        actif: true,
        origine: 'manuel',
        statut: 'valide',
        localisationAuto: false,
      });
    }
  });
  return reperes;
}

function buildSyntheticEmployees(count: number, reperes: Repere[], seed: number): Employee[] {
  const rng = createSeededRng(seed);
  const employees: Employee[] = [];
  for (let i = 1; i <= count; i++) {
    const rep = reperes[Math.floor(rng() * reperes.length)];
    const hasGps = rng() > 0.03; // 3% without GPS
    employees.push({
      id: `syn-emp-${i}`,
      badge: `EMP-${String(i).padStart(4, '0')}`,
      nom: `Employé Synthétique ${i}`,
      groupeId: GROUPS[i % GROUPS.length],
      adresse: `Quartier ${rep.commune}`,
      commune: rep.commune,
      daira: rep.daira,
      wilaya: rep.wilaya,
      region: 'Ouest',
      modeRamassage: hasGps ? 'repere' : 'domicile',
      hasGps,
      gps: hasGps
        ? {
            lat: Number((rep.gps.lat + (rng() - 0.5) * 0.004).toFixed(5)),
            lng: Number((rep.gps.lng + (rng() - 0.5) * 0.004).toFixed(5)),
          }
        : undefined,
      gpsSource: hasGps ? 'collecte_gps' : undefined,
      repereId: hasGps ? rep.id : undefined,
      actif: true,
      dateEntree: '2024-01-01',
      consentementDonnees: true,
    });
  }
  return employees;
}

function pickRealCode(groupeId: string, dateIso: string, rng: () => number, includeAmbiguousM: boolean): string {
  const th = getGroupShift(groupeId, dateIso);
  const roll = rng();
  if (roll < 0.05) return 'CP';
  if (roll < 0.07) return includeAmbiguousM ? 'M' : 'FORM';
  if (roll < 0.09) return 'MISSION';
  // 8% shift deviation
  if (roll < 0.17) {
    const alt = ['J', 'S', 'N', 'R'];
    return alt[Math.floor(rng() * alt.length)];
  }
  if (groupeId === 'ADM' && th === 'JOUR') return 'ADM';
  if (th === 'JOUR') return 'J';
  if (th === 'SOIR') return 'S';
  if (th === 'NUIT') return 'N';
  return 'R';
}

// ============================================================================
// 1. GENERATE SAMPLE FILES (2 months = 61 days, 30 synthetic employees)
// ============================================================================

function generateSampleFiles() {
  const reperes = buildSyntheticReperes();
  const sampleEmps = buildSyntheticEmployees(30, reperes, 101);
  const dates2Months = generateDates('2026-09-01', 61); // Sept + Oct 2026
  const rngLong = createSeededRng(202609);

  // Format LONG CSV (semicolon separated, jj/mm/aaaa dates)
  const longLines: string[] = ['Matricule;Date;Poste;Groupe'];
  for (const emp of sampleEmps) {
    for (const d of dates2Months) {
      const [y, m, day] = d.split('-');
      const code = pickRealCode(emp.groupeId, d, rngLong, false);
      longLines.push(`${emp.badge};${day}/${m}/${y};${code};${emp.groupeId}`);
    }
  }
  const longCsvPath = path.join(DOCS_DIR, 'exemple_planning_reel_long.csv');
  fs.writeFileSync(longCsvPath, '\uFEFF' + longLines.join('\n'), 'utf8');

  // Format LARGE XLSX (one row per employee, one column per date, includes ambiguous 'M' code)
  const rngLarge = createSeededRng(202610);
  const headerRow = ['KELIO', 'Equipe', ...dates2Months];
  const aoa: unknown[][] = [headerRow];
  for (const emp of sampleEmps) {
    const row: unknown[] = [emp.badge, emp.groupeId];
    for (const d of dates2Months) {
      row.push(pickRealCode(emp.groupeId, d, rngLarge, true));
    }
    aoa.push(row);
  }
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  XLSX.utils.book_append_sheet(wb, ws, 'Planning_Reel_2Mois');
  const largeXlsxPath = path.join(DOCS_DIR, 'exemple_planning_reel_large.xlsx');
  XLSX.writeFile(wb, largeXlsxPath);

  console.log(`Generated: ${longCsvPath} (${longLines.length - 1} rows)`);
  console.log(`Generated: ${largeXlsxPath} (${sampleEmps.length} employees x ${dates2Months.length} days)`);
}

// ============================================================================
// 2. REAL MEASURED BENCHMARKS: 500, 2000, 5000 EMPLOYEES x 90 DAYS
// ============================================================================

interface BenchResult {
  employees: number;
  days: number;
  totalCells: number;
  validRows: number;
  detectMs: number;
  parseValidateMs: number;
  deviationsMs: number;
  circuitReelMs: number;
  totalPipelineMs: number;
  circuitsBuilt: number;
  peakBuses: number;
  rssMb: number;
}

function runBenchmarks(): BenchResult[] {
  const reperes = buildSyntheticReperes();
  const dates90 = generateDates('2026-08-01', 90);
  const sizes = [500, 2000, 5000];
  const results: BenchResult[] = [];

  for (const empCount of sizes) {
    const rng = createSeededRng(9000 + empCount);
    const employees = buildSyntheticEmployees(empCount, reperes, 5000 + empCount);
    const vehicules = buildSyntheticFleet(empCount);

    // Build wide matrix (empCount x 90 days)
    const matrix: unknown[][] = [['Matricule', 'Groupe', ...dates90]];
    for (const emp of employees) {
      const row: unknown[] = [emp.badge, emp.groupeId];
      for (const d of dates90) {
        row.push(pickRealCode(emp.groupeId, d, rng, false));
      }
      matrix.push(row);
    }

    const t0 = performance.now();
    const detection = detectPlanningFormat(matrix);
    const t1 = performance.now();

    const codeMappings = buildInitialCodeMappings(detection.distinctCodes);
    const parsed = interpretPlanningMatrix(matrix, {
      importId: `bench-${empCount}`,
      config: detection.config,
      codeMappings,
      employees,
    });
    const t2 = performance.now();

    const deviations = computeShiftDeviations(parsed.validRows, employees);
    const t3 = performance.now();

    const importRecord: PlanningReelImport = {
      id: `bench-${empCount}`,
      nom: `Benchmark ${empCount}x90`,
      periodeDebut: dates90[0],
      periodeFin: dates90[dates90.length - 1],
      nomFichier: `bench_${empCount}.xlsx`,
      formatDetecte: 'large',
      hashFichier: `bench-hash-${empCount}`,
      nbLignes: parsed.validRows.length,
      nbEmployes: empCount,
      nbRejets: parsed.rejects.length,
      statut: 'termine',
      importePar: 'Benchmark',
      importeLe: new Date().toISOString(),
    };

    const scenario = buildCircuitReelScenario({
      importRecord,
      lignesPlanning: parsed.validRows,
      employees,
      reperes,
      vehicules,
      auteur: 'Benchmark',
      seuilPresenceJours: 3,
      algoConstruction: 'sweep',
      modeRecalcul: 'jour_type',
      graine: 42,
    });
    const t4 = performance.now();

    void deviations;
    const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));

    const res: BenchResult = {
      employees: empCount,
      days: dates90.length,
      totalCells: empCount * dates90.length,
      validRows: parsed.validRows.length,
      detectMs: Math.round(t1 - t0),
      parseValidateMs: Math.round(t2 - t1),
      deviationsMs: Math.round(t3 - t2),
      circuitReelMs: Math.round(t4 - t3),
      totalPipelineMs: Math.round(t4 - t0),
      circuitsBuilt: scenario.lignes.length,
      peakBuses: scenario.indicateurs.circuitReelStats?.busNecessairesAuPic ?? scenario.lignes.length,
      rssMb: memMb,
    };
    results.push(res);
    console.log(
      `[Benchmark ${empCount} emp x 90j] cells=${res.totalCells} detect=${res.detectMs}ms validate=${res.parseValidateMs}ms dev=${res.deviationsMs}ms circuit_reel=${res.circuitReelMs}ms total=${res.totalPipelineMs}ms circuits=${res.circuitsBuilt} rss=${res.rssMb}MB`
    );
  }

  const md = [
    '# Benchmarks réels — Analyse selon planning réel & Circuit réel',
    '',
    `Date d'exécution : ${new Date().toISOString()}`,
    `Environnement : Node.js ${process.version}, plateforme ${process.platform} (${process.arch}), jeu synthétique 90 jours (format large).`,
    '',
    '## Mesures réelles (sans objectifs inventés)',
    '',
    '| Employés | Jours | Cellules traitées | Détection format (ms) | Validation & parsing (ms) | Écarts réel/théorique (ms) | Construction `circuit_reel` + rejeu 90j (ms) | Total pipeline local (ms) | Circuits créés | Pic bus | RSS mémoire (Mo) |',
    '|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...results.map(
      (r) =>
        `| ${r.employees} | ${r.days} | ${r.totalCells.toLocaleString('fr-FR')} | ${r.detectMs} | ${r.parseValidateMs} | ${r.deviationsMs} | ${r.circuitReelMs} | ${r.totalPipelineMs} | ${r.circuitsBuilt} | ${r.peakBuses} | ${r.rssMb} |`
    ),
    '',
    '## Notes méthodologiques',
    '- Les mesures ci-dessus reflètent les temps CPU réels exécutés localement (hors latence réseau Supabase pour les lots de 1 000 lignes).',
    '- Dans le navigateur, la validation, la comparaison réel/théorique et la construction `circuit_reel` s’exécutent dans un Web Worker dédié (`src/workers/realPlanning.worker.ts`) avec barre de progression et bouton d’annulation pour préserver la réactivité de l’interface.',
    '- Les agrégations journalières par poste s’exécutent côté base via la RPC PostgreSQL `stats_planning_reel(p_import_id, p_debut, p_fin)` afin d’éviter le rapatriement de centaines de milliers de lignes au chargement initial.',
    '',
  ].join('\n');

  const benchPath = path.join(DOCS_DIR, 'BENCHMARKS_PLANNING_REEL.md');
  fs.writeFileSync(benchPath, md, 'utf8');
  console.log(`Written benchmark report: ${benchPath}`);
  return results;
}

generateSampleFiles();
runBenchmarks();
