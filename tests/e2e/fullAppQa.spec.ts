import { expect, Page, test } from '@playwright/test';
import * as fs from 'node:fs';

interface QaMockState {
  employees: any[];
  reperes: any[];
  vehicules: any[];
  utilisateurs: any[];
  scenarios: any[];
  lignesOptimisees: any[];
  nonRamasses: any[];
  projections: any[];
  absences: any[];
  propositions: any[];
  imports: any[];
  lignesPlanning: any[];
  rejets: any[];
  mappings: any[];
  analyses: any[];
  auditLogs: any[];
  parametres: any[];
  centres: any[];
}

function buildQaMockState(): QaMockState {
  const employees: any[] = [];
  for (let i = 1; i <= 24; i++) {
    const badge = `EMP-${String(i).padStart(4, '0')}`;
    const grp = i % 6 === 0 ? 'ADM' : `G${(i % 4) + 1}`;
    employees.push({
      id: `emp-${i}`,
      matricule: badge,
      nom: `Nom${i}`,
      prenom: `Prenom${i}`,
      telephone: `055011${String(i).padStart(4, '0')}`,
      service: 'Production',
      groupe: grp,
      adresse: `Quartier Arzew ${i}`,
      commune: i <= 12 ? 'Arzew' : 'Bethioua',
      daira: i <= 12 ? 'Arzew' : 'Bethioua',
      wilaya: 'Oran',
      latitude: i <= 12 ? 35.8505 + i * 0.0004 : 35.7985 + (i - 12) * 0.0004,
      longitude: i <= 12 ? -0.3165 + i * 0.0004 : -0.2615 + (i - 12) * 0.0004,
      precision_m: i === 2 ? 450 : 12,
      gps_source: i === 2 ? 'commune_defaut' : 'collecte_gps',
      gps_niveau: i === 2 ? 'defaut_commune' : 'precis',
      source_localisation: i === 2 ? 'Position commune par défaut' : 'Saisi Manuel sur APP.',
      repere_id: i <= 12 ? 'rep-sb-1' : 'rep-sb-2',
      mode_ramassage: 'repere',
      actif: true,
      consentement: true,
      annee_naissance: 1990,
      version: 1,
    });
  }

  return {
    employees,
    reperes: [
      {
        id: 1,
        nom: 'Bousfer Plage Départ',
        adresse: 'Bousfer, Oran',
        commune: 'Bousfer',
        daira: 'Aïn El Turck',
        wilaya: 'Oran',
        latitude: 35.7165,
        longitude: -0.7355,
        rayon_marche_m: 700,
        actif: true,
        statut: 'valide',
        verrouille: true,
        est_permanent: true,
        est_depart_circuit: true,
        version: 1,
      },
      {
        id: 2,
        nom: 'Bethioua Rond Point',
        adresse: 'Centre Bethioua',
        commune: 'Bethioua',
        daira: 'Bethioua',
        wilaya: 'Oran',
        latitude: 35.8002,
        longitude: -0.2608,
        rayon_marche_m: 700,
        actif: true,
        statut: 'valide',
        verrouille: true,
        est_permanent: true,
        est_depart_circuit: false,
        version: 1,
      },
    ],
    vehicules: [
      {
        id: 'veh-1',
        nom: 'Bus 29 places A',
        numero_bus: 'GB-1',
        type: 'bus_29',
        capacite: 29,
        nombre_disponible: 3,
        couleur: '#2563eb',
        immatriculation: '00290-126-31',
        statut: 'disponible',
        prestataire: 'Tosyali Transport',
        cout_km_dzd: 90,
        cout_fixe_jour_dzd: 7500,
      },
      {
        id: 'veh-2',
        nom: 'Bus 50 places A',
        numero_bus: 'GB-2',
        type: 'bus_50',
        capacite: 50,
        nombre_disponible: 2,
        couleur: '#059669',
        immatriculation: '00500-126-31',
        statut: 'disponible',
        prestataire: 'Tosyali Transport',
        cout_km_dzd: 120,
        cout_fixe_jour_dzd: 10000,
      },
    ],
    utilisateurs: [
      {
        id: 'usr-admin',
        nom: 'Admin QA',
        email: 'admin.qa@tosyali.dz',
        role: 'admin',
        service: 'IT',
        statut: 'actif',
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'usr-lect',
        nom: 'Lecteur QA',
        email: 'lecteur.qa@tosyali.dz',
        role: 'lecteur',
        service: 'Direction',
        statut: 'actif',
        created_at: '2026-01-01T00:00:00Z',
      },
    ],
    scenarios: [],
    lignesOptimisees: [],
    nonRamasses: [],
    projections: [],
    absences: [
      {
        id: 'abs-1',
        employee_id: 'emp-1',
        matricule: 'EMP-0001',
        date_debut: '2026-11-10',
        date_fin: '2026-11-12',
        motif: 'Conge',
        version: 1,
        cree_par: 'admin.qa@tosyali.dz',
        cree_le: '2026-11-01T00:00:00Z',
        modifie_le: '2026-11-01T00:00:00Z',
      },
    ],
    propositions: [],
    imports: [
      {
        id: 'imp-qa-1',
        nom: 'Planning Novembre QA',
        fichier_nom: 'planning_qa.xlsx',
        periode_debut: '2026-11-10',
        periode_fin: '2026-11-12',
        nb_lignes: 9,
        nb_employes: 3,
        nb_rejets: 0,
        statut: 'termine',
        version: 1,
        importe_par: 'admin.qa@tosyali.dz',
        importe_le: '2026-11-09T09:00:00Z',
        updated_at: '2026-11-09T09:00:00Z',
      },
    ],
    lignesPlanning: [
      { import_id: 'imp-qa-1', matricule: 'EMP-0001', date_jour: '2026-11-10', poste_reel: 'JOUR', code_origine: 'MATIN' },
      { import_id: 'imp-qa-1', matricule: 'EMP-0001', date_jour: '2026-11-11', poste_reel: 'JOUR', code_origine: 'J' },
      { import_id: 'imp-qa-1', matricule: 'EMP-0001', date_jour: '2026-11-12', poste_reel: 'JOUR', code_origine: 'J' },
      { import_id: 'imp-qa-1', matricule: 'EMP-0002', date_jour: '2026-11-10', poste_reel: 'SOIR', code_origine: 'S' },
      { import_id: 'imp-qa-1', matricule: 'EMP-0002', date_jour: '2026-11-11', poste_reel: 'SOIR', code_origine: 'S' },
      { import_id: 'imp-qa-1', matricule: 'EMP-0002', date_jour: '2026-11-12', poste_reel: 'SOIR', code_origine: 'S' },
      { import_id: 'imp-qa-1', matricule: 'EMP-0003', date_jour: '2026-11-10', poste_reel: 'NUIT', code_origine: 'N' },
      { import_id: 'imp-qa-1', matricule: 'EMP-0003', date_jour: '2026-11-11', poste_reel: 'NUIT', code_origine: 'N' },
      { import_id: 'imp-qa-1', matricule: 'EMP-0003', date_jour: '2026-11-12', poste_reel: 'REPOS', code_origine: 'R' },
    ],
    rejets: [],
    mappings: [],
    analyses: [],
    auditLogs: [],
    parametres: [],
    centres: [],
  };
}

async function installMockInfra(page: Page, state: QaMockState) {
  await page.route('https://tile.openstreetmap.org/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64'
      ),
    })
  );
  await page.route('https://unpkg.com/**', (route) => route.fulfill({ status: 200, body: '' }));
  await page.route('https://router.project-osrm.org/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'Ok', routes: [] }),
    })
  );

  await page.route('**/api/osrm/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: false, entries: [] }),
    })
  );

  await page.route('**/api/sync-bot/**', (route) => {
    const url = route.request().url();
    if (url.endsWith('/status')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: {
            enabled: false,
            running: false,
            intervalHours: 48,
            lastRunAt: null,
            nextRunAt: null,
            recentRuns: [],
          },
        }),
      });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
  });

  await page.route('https://*.supabase.co/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method().toUpperCase();
    const pathname = url.pathname;
    const headers = req.headers();
    const isHead = method === 'HEAD';
    const isSingle = (headers['accept'] || '').includes('application/vnd.pgrst.object+json');

    const jsonResp = (data: any, status = 200, totalCount?: number) => {
      const respHeaders: Record<string, string> = {
        'content-type': 'application/json',
        'access-control-allow-origin': '*',
        'access-control-expose-headers': 'content-range',
      };
      if (typeof totalCount === 'number') {
        respHeaders['content-range'] = `0-${Math.max(0, totalCount - 1)}/${totalCount}`;
      }
      return route.fulfill({
        status,
        headers: respHeaders,
        body: isHead ? '' : JSON.stringify(data),
      });
    };

    const parseEq = (key: string) => {
      const val = url.searchParams.get(key);
      if (!val) return null;
      return val.startsWith('eq.') ? val.slice(3) : val;
    };

    if (pathname.includes('/rest/v1/rpc/')) {
      const rpcName = pathname.split('/rest/v1/rpc/')[1];
      let body: any = {};
      try {
        body = req.postDataJSON() || {};
      } catch {
        body = {};
      }
      if (rpcName === 'stats_planning_reel') {
        const impId = body.p_import_id;
        const grouped = new Map<string, { date_jour: string; poste_reel: string; effectif: number }>();
        for (const r of state.lignesPlanning) {
          if (r.import_id !== impId) continue;
          const k = `${r.date_jour}::${r.poste_reel}`;
          const prev = grouped.get(k);
          if (prev) prev.effectif++;
          else grouped.set(k, { date_jour: r.date_jour, poste_reel: r.poste_reel, effectif: 1 });
        }
        return jsonResp(Array.from(grouped.values()));
      }
      if (rpcName === 'upsert_scenario_non_ramasses') {
        const scenarioId = String(body.p_scenario_id || '');
        const rows = Array.isArray(body.p_rows) ? body.p_rows : [];
        state.nonRamasses = state.nonRamasses.filter((n) => n.scenario_id !== scenarioId);
        state.nonRamasses.push(...rows.map((r: any) => ({ ...r, scenario_id: scenarioId })));
        return jsonResp(rows.length);
      }
      return jsonResp([]);
    }

    const tableMatch = pathname.match(/\/rest\/v1\/([^/?]+)/);
    const table = tableMatch ? tableMatch[1] : '';
    let payload: any = null;
    if (method === 'POST' || method === 'PATCH' || method === 'PUT') {
      try {
        payload = req.postDataJSON();
      } catch {
        payload = null;
      }
    }

    if (table === 'employes') {
      if (method === 'GET' || isHead) {
        const mat = parseEq('matricule');
        const list = mat ? state.employees.filter((e) => e.matricule === mat) : state.employees;
        return jsonResp(isSingle ? list[0] || null : list, 200, list.length);
      }
      if (method === 'POST' && payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          const idx = state.employees.findIndex((e) => e.matricule === item.matricule);
          if (idx >= 0) state.employees[idx] = { ...state.employees[idx], ...item };
          else state.employees.push({ id: `emp-${Date.now()}`, ...item });
        }
        return jsonResp(isSingle ? items[0] : items, 201);
      }
      if ((method === 'PATCH' || method === 'PUT') && payload) {
        const mat = parseEq('matricule');
        state.employees = state.employees.map((e) => (mat && e.matricule !== mat ? e : { ...e, ...payload }));
        return jsonResp(isSingle ? state.employees[0] : state.employees);
      }
      if (method === 'DELETE') {
        const mat = parseEq('matricule');
        if (mat) state.employees = state.employees.filter((e) => e.matricule !== mat);
        return jsonResp([]);
      }
    }

    if (table === 'points_ramassage') {
      if (method === 'GET' || isHead) return jsonResp(state.reperes, 200, state.reperes.length);
      if (method === 'POST' && payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          const idx = state.reperes.findIndex((r) => String(r.id) === String(item.id) || r.nom === item.nom);
          if (idx >= 0) state.reperes[idx] = { ...state.reperes[idx], ...item };
          else state.reperes.push({ id: state.reperes.length + 1, ...item });
        }
        return jsonResp(isSingle ? items[0] : items, 201);
      }
      if ((method === 'PATCH' || method === 'PUT') && payload) {
        const idEq = parseEq('id');
        const nomEq = parseEq('nom');
        state.reperes = state.reperes.map((r) => {
          if (idEq && String(r.id) !== String(idEq)) return r;
          if (!idEq && nomEq && r.nom !== nomEq) return r;
          return { ...r, ...payload };
        });
        const matched = idEq
          ? state.reperes.find((r) => String(r.id) === String(idEq))
          : nomEq
          ? state.reperes.find((r) => r.nom === nomEq)
          : state.reperes[0];
        return jsonResp(isSingle ? matched || null : state.reperes);
      }
    }

    if (table === 'vehicules') {
      if (method === 'GET' || isHead) return jsonResp(state.vehicules, 200, state.vehicules.length);
      if (method === 'POST' && payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          const idx = state.vehicules.findIndex((v) => v.id === item.id);
          if (idx >= 0) state.vehicules[idx] = item;
          else state.vehicules.push(item);
        }
        return jsonResp(items, 201);
      }
      if (method === 'DELETE') return jsonResp([]);
    }

    if (table === 'utilisateurs') {
      if (method === 'GET' || isHead) return jsonResp(state.utilisateurs, 200, state.utilisateurs.length);
      if (method === 'POST' || method === 'PATCH') return jsonResp(payload || state.utilisateurs, 201);
    }

    if (table === 'scenarios_optimisation') {
      if (method === 'GET' || isHead) return jsonResp(state.scenarios, 200, state.scenarios.length);
      if (method === 'POST' && payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          const idx = state.scenarios.findIndex((s) => s.id === item.id);
          if (idx >= 0) state.scenarios[idx] = item;
          else state.scenarios.unshift(item);
        }
        return jsonResp(isSingle ? items[0] : items, 201);
      }
      if (method === 'DELETE') return jsonResp([]);
    }

    if (table === 'lignes_optimisees') {
      if (method === 'GET' || isHead) {
        const scId = parseEq('scenario_id');
        const list = scId ? state.lignesOptimisees.filter((l) => l.scenario_id === scId) : state.lignesOptimisees;
        return jsonResp(list, 200, list.length);
      }
      if (method === 'POST' && payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        state.lignesOptimisees.push(...items);
        return jsonResp(items, 201);
      }
      if (method === 'DELETE') {
        const scId = parseEq('scenario_id');
        if (scId) state.lignesOptimisees = state.lignesOptimisees.filter((l) => l.scenario_id !== scId);
        return jsonResp([]);
      }
    }

    if (table === 'non_ramasses') {
      if (method === 'GET' || isHead) return jsonResp(state.nonRamasses, 200, state.nonRamasses.length);
      if (method === 'POST' && payload) return jsonResp(payload, 201);
      if (method === 'DELETE') return jsonResp([]);
    }

    if (table === 'projections_mensuelles') {
      if (method === 'GET' || isHead) return jsonResp(state.projections, 200, state.projections.length);
      if (method === 'POST' && payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        state.projections.unshift(...items);
        return jsonResp(isSingle ? items[0] : items, 201);
      }
    }

    if (table === 'planning_absences') {
      if (method === 'GET' || isHead) return jsonResp(state.absences, 200, state.absences.length);
      if (method === 'POST' && payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        state.absences.unshift(...items);
        return jsonResp(isSingle ? items[0] : items, 201);
      }
      if (method === 'DELETE') {
        const idEq = parseEq('id');
        if (idEq) state.absences = state.absences.filter((a) => a.id !== idEq);
        return jsonResp([]);
      }
    }

    if (table === 'propositions_position') {
      if (method === 'GET' || isHead) return jsonResp(state.propositions, 200, state.propositions.length);
      if (method === 'POST' && payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        state.propositions.unshift(...items);
        return jsonResp(isSingle ? items[0] : items, 201);
      }
    }

    if (table === 'plannings_reels_imports') {
      if (method === 'GET' || isHead) return jsonResp(state.imports, 200, state.imports.length);
    }
    if (table === 'plannings_reels_lignes') {
      if (method === 'GET' || isHead) {
        const impId = parseEq('import_id');
        const list = impId ? state.lignesPlanning.filter((l) => l.import_id === impId) : state.lignesPlanning;
        return jsonResp(list, 200, list.length);
      }
    }
    if (table === 'plannings_reels_rejets') return jsonResp(state.rejets, 200, state.rejets.length);
    if (table === 'plannings_reels_mappings') return jsonResp(state.mappings, 200, state.mappings.length);
    if (table === 'analyses_planning_reel') return jsonResp(state.analyses, 200, state.analyses.length);
    if (table === 'audit_log') {
      if (method === 'POST' && payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        state.auditLogs.unshift(...items);
        return jsonResp(items, 201);
      }
      return jsonResp(state.auditLogs, 200, state.auditLogs.length);
    }
    if (table === 'parametres_application') {
      if (method === 'GET') return jsonResp(state.parametres, 200, state.parametres.length);
      if (method === 'POST' && payload) {
        state.parametres.push(...(Array.isArray(payload) ? payload : [payload]));
        return jsonResp(payload, 201);
      }
    }
    if (table === 'centres_administratifs') return jsonResp(state.centres, 200, state.centres.length);

    return jsonResp([], 200, 0);
  });
}

async function seedSession(page: Page, role: 'admin' | 'lecteur') {
  await page.addInitScript((r) => {
    localStorage.setItem(
      'transportoptim_auth_session_v3',
      JSON.stringify({
        userId: r === 'admin' ? 'usr-admin' : 'usr-lect',
        nom: r === 'admin' ? 'Admin QA' : 'Lecteur QA',
        email: r === 'admin' ? 'admin.qa@tosyali.dz' : 'lecteur.qa@tosyali.dz',
        role: r,
        service: 'IT',
        loggedInAt: new Date().toISOString(),
      })
    );
  }, role);
}

test.describe('Full Application Headless QA Sweep', () => {
  test('1. Public Portal (FR/EN/AR), badge+year lookup, confirmation, and Login Gate error handling', async ({ page }) => {
    const state = buildQaMockState();
    await installMockInfra(page, state);

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto('/');
    await expect(page.getByText(/Portail Public · Collecte GPS Employés/i)).toBeVisible();

    // Switch Public language FR -> EN -> AR -> FR
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.getByText(/Public Portal · Employee GPS Collection/i)).toBeVisible();
    await page.getByRole('button', { name: 'عربي', exact: true }).click();
    await expect(page.getByText(/البوابة العامة/i).first()).toBeVisible();
    await page.getByRole('button', { name: 'FR', exact: true }).click();

    // Download trilingual FR/EN/AR user guide PDF from Public Portal
    const guideBtn = page.getByTestId('btn-download-public-guide-pdf');
    await expect(guideBtn).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      guideBtn.click(),
    ]);
    expect(download.suggestedFilename()).toBe('Guide_Utilisation_Portail_Public_TransportOptim_FR_EN_AR.pdf');
    const downloadedPath = await download.path();
    expect(downloadedPath).toBeTruthy();
    if (downloadedPath) {
      const pdfBytes = fs.readFileSync(downloadedPath);
      expect(pdfBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      expect(pdfBytes.length).toBeGreaterThan(30000);
    }

    // Open Public Portal QR Code modal, verify QR image renders, and test PNG + A4 Poster PDF downloads
    await page.getByTestId('btn-open-public-qr').click();
    await expect(page.getByTestId('public-qr-modal')).toBeVisible();
    const qrImg = page.getByTestId('public-qr-image');
    await expect(qrImg).toBeVisible();
    await expect(qrImg).toHaveAttribute('src', /^data:image\/png;base64,/);
    const qrUrlValue = await page.getByTestId('input-public-qr-url').inputValue();
    expect(qrUrlValue).toContain('public=1');

    const [pngDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('btn-download-public-qr-png').click(),
    ]);
    expect(pngDownload.suggestedFilename()).toBe('QR_Code_Portail_Public_TransportOptim.png');
    const pngPath = await pngDownload.path();
    expect(pngPath).toBeTruthy();
    if (pngPath) {
      const pngBytes = fs.readFileSync(pngPath);
      expect(pngBytes[0]).toBe(0x89);
      expect(pngBytes.subarray(1, 4).toString('ascii')).toBe('PNG');
      expect(pngBytes.length).toBeGreaterThan(2000);
    }

    const [posterDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('btn-download-public-qr-poster-pdf').click(),
    ]);
    expect(posterDownload.suggestedFilename()).toBe(
      'Affiche_QR_Portail_Public_TransportOptim_FR_EN_AR.pdf'
    );
    const posterPath = await posterDownload.path();
    expect(posterPath).toBeTruthy();
    if (posterPath) {
      const posterBytes = fs.readFileSync(posterPath);
      expect(posterBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      expect(posterBytes.length).toBeGreaterThan(20000);
    }

    await page.getByTestId('btn-close-public-qr-modal').click();
    await expect(page.getByTestId('public-qr-modal')).toHaveCount(0);

    // Search unknown badge + birth year
    const badgeInput = page.getByPlaceholder('Ex: EMP-1002 ou 1002');
    const yearInput = page.getByPlaceholder('Ex: 1988');
    await badgeInput.fill('EMP-9999');
    await yearInput.fill('1990');
    await page.getByRole('button', { name: /Accéder à mon espace/i }).click();
    await expect(page.getByText(/incorrect|introuvable|vérifier/i).first()).toBeVisible();

    // Search existing EMP-0001 using digits-only badge + Arabic numerals birth year (١٩٩٠)
    await badgeInput.fill('1');
    await yearInput.fill('١٩٩٠');
    await expect(yearInput).toHaveValue('1990');
    await page.getByRole('button', { name: /Accéder à mon espace/i }).click();
    await expect(page.getByText(/Nom1/i).first()).toBeVisible();
    await page.getByRole('button', { name: 'Quitter', exact: true }).click();

    // Verify pasting a full date (15/06/1990) extracts 1990 cleanly, logs in, and preserves DB annee_naissance
    await badgeInput.fill('EMP-0001');
    await yearInput.fill('15/06/1990');
    await expect(yearInput).toHaveValue('1990');
    await page.getByRole('button', { name: /Accéder à mon espace/i }).click();
    await expect(page.getByText(/Nom1/i).first()).toBeVisible();

    // Confirm existing position & ensure no duplicate success banner and annee_naissance isn't cleared
    const confirmBtn = page.getByRole('button', { name: /Confirmer cette position|Confirmer ma position|Mon point actuel est correct/i });
    if (await confirmBtn.count()) {
      await confirmBtn.first().click();
      await page.waitForTimeout(400);
      const successBanners = page.getByText(/Position confirmée|enregistrée avec succès/i);
      expect(await successBanners.count()).toBeLessThanOrEqual(1);
    }
    expect(state.employees[0].annee_naissance).toBe(1990);

    // Open Management Login Gate and test invalid login error
    await page.getByRole('button', { name: /Connexion Espace Gestion/i }).click();
    await expect(page.locator('#login-identifier')).toBeVisible();
    await page.locator('#login-identifier').fill('wrong@tosyali.dz');
    await page.locator('input[type="password"]').fill('wrongpass');
    await page.getByRole('button', { name: /Se connecter/i }).click();
    await expect(page.getByRole('alert')).toBeVisible();

    expect(pageErrors, `Page errors in public portal: ${pageErrors.join(' | ')}`).toEqual([]);
    expect(consoleErrors, `Console errors in public portal: ${consoleErrors.join(' | ')}`).toEqual([]);
  });

  test('2. Full Admin Walkthrough across ALL tabs & features + Regression checks', async ({ page }) => {
    const state = buildQaMockState();
    await installMockInfra(page, state);
    await seedSession(page, 'admin');

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const failedUrls: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('response', (res) => {
      if (res.status() >= 400) failedUrls.push(`${res.status()} ${res.url()}`);
    });

    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Tableau de bord' })).toBeVisible();

    // 1. Dashboard check + TopBar QR Code modal check
    const bodyTextDash = await page.locator('main').innerText();
    expect(bodyTextDash).not.toContain('NaN');
    expect(bodyTextDash).not.toContain('undefined');
    await page.getByTestId('btn-topbar-public-qr').click();
    await expect(page.getByTestId('public-qr-modal')).toBeVisible();
    await expect(page.getByTestId('public-qr-image')).toHaveAttribute('src', /^data:image\/png;base64,/);
    await page.getByTestId('btn-close-public-qr-modal').click();

    // 2. OptimizationPage check: Aller + Retour
    await page.getByRole('button', { name: 'Lignes & Optimisation' }).click();
    const runOptBtn = page.getByRole('button', { name: /Lancer l['’]Optimisation|Calculer/i }).first();
    await expect(runOptBtn).toBeVisible();
    await runOptBtn.click();
    await page.waitForTimeout(600);
    expect(await page.locator('main').innerText()).not.toContain('NaN');

    // Retour
    const retourBtn = page.getByRole('button', { name: /^Retour$/i });
    if (await retourBtn.count()) {
      await retourBtn.first().click();
      await runOptBtn.click();
      await page.waitForTimeout(500);
    }

    // 3. PlanningPage check
    await page.getByRole('button', { name: 'Planning 3×8' }).click();
    await expect(page.getByText(/Planning|Absences|3×8/i).first()).toBeVisible();

    // 4. RealPlanningAnalysisPage check + regression test on filterShift='JOUR'
    await page.getByRole('button', { name: 'Analyse selon planning réel' }).click();
    await page.getByRole('button', { name: 'Planning Novembre QA' }).click();
    await expect(page.getByText('Employés présents (période)')).toBeVisible({ timeout: 15000 });

    const shiftSelect = page.locator('select').filter({ hasText: 'Tous postes' }).first();
    await shiftSelect.selectOption('JOUR');
    await page.waitForTimeout(250);
    // Regression: Filtering by JOUR must update daily breakdown table (2026-11-10 -> JOUR=1, SOIR=0, NUIT=0, Présents=1)
    const nov10Row = page.locator('table tr').filter({ hasText: '2026-11-10' }).last();
    const cells = await nov10Row.locator('td').allInnerTexts();
    expect(cells[1]?.trim()).toBe('1'); // JOUR
    expect(cells[2]?.trim()).toBe('0'); // SOIR
    expect(cells[3]?.trim()).toBe('0'); // NUIT
    expect(cells[6]?.trim()).toBe('1'); // Présents
    await shiftSelect.selectOption('TOUS');

    // Open Circuit Reel modal & close cleanly
    await page.getByRole('button', { name: /Créer le scénario Circuit réel/i }).click();
    await expect(page.getByRole('heading', { name: /Optimiser les circuits selon le planning réel|Créer le scénario/i })).toBeVisible();
    await page.getByRole('button', { name: /Fermer|Annuler/i }).first().click();

    // 5. ProjectionPage check
    await page.getByRole('button', { name: 'Projection mensuelle' }).click();
    const genProjBtn = page.getByRole('button', { name: /Générer la Projection|Calculer la projection/i });
    if (await genProjBtn.count()) {
      await genProjBtn.first().click();
      await page.waitForTimeout(500);
    }
    expect(await page.locator('main').innerText()).not.toContain('NaN');

    // 6. ReperesPage check + Direct on-map validation of dedicated Aller/Retour line departure
    await page.getByRole('button', { name: 'Repères & Regroupement' }).click();
    await expect(page.getByText('Bousfer Plage Départ').first()).toBeVisible();
    const carteTab = page.getByRole('button', { name: 'Carte', exact: true });
    await carteTab.click();
    await page.waitForTimeout(400);
    await expect(page.getByText('Départ(s) ligne :')).toHaveCount(0);

    // Click Bethioua Rond Point marker directly on the Leaflet map
    const bethiouaMarker = page.locator('[data-repere-id="rep-sb-2"]').first();
    await expect(bethiouaMarker).toBeVisible({ timeout: 5000 });
    await bethiouaMarker.click();

    await expect(page.getByTestId('map-overlay-depart-card')).toBeVisible();
    await expect(page.getByTestId('map-overlay-toggle-depart')).toBeVisible();
    await expect(page.getByTestId('btn-map-toggle-depart-circuit')).toBeVisible();

    // Validate directly on the map overlay
    await page.getByTestId('map-overlay-toggle-depart').click();
    await expect(page.getByTestId('banner-depart-circuit')).toContainText('Bethioua Rond Point');
    await expect(page.getByTestId('map-overlay-toggle-depart')).toContainText(/Retirer/i);
    expect(state.reperes.find((r) => r.id === 2)?.est_depart_circuit).toBe(true);

    // Toggle back via map selection bar
    await page.getByTestId('btn-map-toggle-depart-circuit').click();
    await expect(page.getByTestId('map-overlay-toggle-depart')).toContainText(/Valider départ ligne/i);
    expect(state.reperes.find((r) => r.id === 2)?.est_depart_circuit).toBe(false);

    // Rename directly on the map overlay card (frozen SQL stop -> Admin confirmation modal)
    await page.getByTestId('map-overlay-rename-btn').click();
    await page.getByTestId('map-overlay-rename-input').fill('Bethioua Centre Map');
    await page.getByTestId('map-overlay-rename-save').click();
    await expect(page.getByTestId('btn-admin-confirm-override')).toBeVisible();
    await page.getByTestId('btn-admin-confirm-override').click();
    await expect(page.getByTestId('map-overlay-depart-card')).toContainText('Bethioua Centre Map');
    expect(state.reperes.find((r) => r.id === 2)?.nom).toBe('Bethioua Centre Map');

    // Rename back via the map selection toolbar
    await page.getByTestId('btn-map-rename-repere').click();
    await page.getByTestId('input-map-rename-repere').fill('Bethioua Rond Point');
    await page.getByTestId('btn-map-rename-save').click();
    await expect(page.getByTestId('btn-admin-confirm-override')).toBeVisible();
    await page.getByTestId('btn-admin-confirm-override').click();
    await expect(page.getByTestId('map-overlay-depart-card')).toContainText('Bethioua Rond Point');
    expect(state.reperes.find((r) => r.id === 2)?.nom).toBe('Bethioua Rond Point');

    // 7. EmployeesPage check
    await page.getByRole('button', { name: 'Employés', exact: true }).click();
    await expect(page.getByText('EMP-0001').first()).toBeVisible();

    // 8. GpsQualityAnalysisPage check
    await page.getByRole('button', { name: 'Analyse GPS' }).click();
    await expect(page.getByText(/Qualité|Précis|Défaut/i).first()).toBeVisible();
    expect(await page.locator('main').innerText()).not.toContain('NaN');

    // 9. VehiclesPage check + unique numeroBus regression
    await page.getByRole('button', { name: 'Flotte' }).click();
    await expect(page.getByText('Bus 29 places A').first()).toBeVisible();
    await page.getByRole('button', { name: /Ajouter un véhicule/i }).click();
    await expect(page.locator('input[value="GB-3"]')).toBeVisible();
    await page.getByRole('button', { name: /Annuler/i }).first().click();

    // 10. StatisticsPage check
    await page.getByRole('button', { name: 'Statistiques' }).click();
    await expect(page.getByText(/Taux de Remplissage/i).first()).toBeVisible();
    await page.getByRole('button', { name: '7 Jours' }).click();
    expect(await page.locator('main').innerText()).not.toContain('NaN');

    // 11. SettingsAndAuditPage check (all sub-tabs)
    await page.getByRole('button', { name: 'Paramètres & Audit' }).click();
    for (const tabLabel of [/Supabase/i, /Bot Synchro|Bot/i, /Paramètres/i, /Audit/i, /18-07/i, /Hors-ligne|File/i]) {
      const btn = page.locator('main button').filter({ hasText: tabLabel }).first();
      if (await btn.count()) {
        await btn.click();
        await page.waitForTimeout(200);
      }
    }

    expect(pageErrors, `Page errors across admin walkthrough: ${pageErrors.join(' | ')}`).toEqual([]);
    expect(
      consoleErrors,
      `Console errors across admin walkthrough: ${consoleErrors.join(' | ')} (HTTP >=400: ${failedUrls.join(' | ')})`
    ).toEqual([]);
  });

  test('3. RBAC Lecteur role restricts Parameters tab and hides write buttons', async ({ page }) => {
    const state = buildQaMockState();
    await installMockInfra(page, state);
    await seedSession(page, 'lecteur');

    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Tableau de bord' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Paramètres & Audit' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Repères & Regroupement' }).click();
    await page.getByRole('button', { name: 'Carte', exact: true }).click();
    await page.waitForTimeout(300);
    await expect(page.getByTestId('map-overlay-toggle-depart')).toHaveCount(0);
    await expect(page.getByTestId('btn-map-toggle-depart-circuit')).toHaveCount(0);
    await expect(page.getByTestId('map-overlay-rename-btn')).toHaveCount(0);
    await expect(page.getByTestId('btn-map-rename-repere')).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test('4. Unreachable Supabase (Failed to fetch) falls back to local cache without wiping data or emitting app console.errors', async ({ page }) => {
    const pageErrors: string[] = [];
    const appConsoleErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (text.includes('Erreur fetch') || text.includes('Exception fetch')) {
          appConsoleErrors.push(text);
        }
      }
    });

    await page.route('https://*.supabase.co/**', (route) => route.abort('failed'));
    await page.route('**/api/supabase-proxy/**', (route) => route.abort('failed'));
    await page.route('**/api/sync-bot/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ status: { enabled: false, running: false } }),
      })
    );

    // Seed cached employee + repere in localStorage before loading offline
    await page.addInitScript(() => {
      localStorage.setItem(
        'transportoptim_employees_v3',
        JSON.stringify([
          {
            id: 'emp-cached-1',
            badge: 'EMP-0001',
            nom: 'Cached Employee',
            anneeNaissance: 1990,
            dateNaissance: '1990-01-01',
            adresse: 'Arzew',
            wilaya: 'Oran',
            daira: 'Arzew',
            commune: 'Arzew',
            region: 'Oran Est',
            gps: { lat: 35.8508, lng: -0.3162 },
            hasGps: true,
            modeRamassage: 'repere',
            repereId: 'rep-cached-1',
            groupeId: 'G1',
            actif: true,
            dateEntree: '2025-01-01',
            consentementDonnees: true,
          },
        ])
      );
      localStorage.setItem(
        'transportoptim_reperes_v3',
        JSON.stringify([
          {
            id: 'rep-cached-1',
            nom: 'Arzew Centre Cache',
            adresse: 'Arzew',
            wilaya: 'Oran',
            daira: 'Arzew',
            commune: 'Arzew',
            region: 'Oran Est',
            gps: { lat: 35.8508, lng: -0.3162 },
            rayonMarcheM: 700,
            type: 'arret_bus',
            capaciteAttente: 50,
            voieSecurisee: true,
            verrouille: true,
            estPermanent: true,
            actif: true,
            effectifRattache: 1,
          },
        ])
      );
    });

    await page.goto('/');
    await expect(page.getByText(/Portail Public · Collecte GPS Employés/i)).toBeVisible();
    await page.waitForTimeout(500);

    // Verify cached employee wasn't wiped and still authenticates cleanly offline
    await page.getByPlaceholder('Ex: EMP-1002 ou 1002').fill('EMP-0001');
    await page.getByPlaceholder('Ex: 1988').fill('1990');
    await page.getByRole('button', { name: /Accéder à mon espace/i }).click();
    await expect(page.getByText(/Cached Employee/i).first()).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(appConsoleErrors).toEqual([]);
  });

  test('5. Direct Supabase block fails over via /api/supabase-proxy, and total outage shows Hors ligne / Erreur in Settings', async ({ page }) => {
    const state = buildQaMockState();
    const proxyHits: string[] = [];

    // Route mock infra on /api/supabase-proxy/** while completely aborting direct *.supabase.co
    await installMockInfra(page, state);
    await page.route('https://*.supabase.co/**', (route) => route.abort('failed'));
    await page.route('**/api/supabase-proxy/**', async (route) => {
      const req = route.request();
      proxyHits.push(req.url());
      const rewrittenUrl = req
        .url()
        .replace(/^https?:\/\/[^/]+\/api\/supabase-proxy/, 'https://nebqoizyovlxztaepphu.supabase.co');

      const url = new URL(rewrittenUrl);
      const method = req.method().toUpperCase();
      const pathname = url.pathname;
      const isHead = method === 'HEAD';
      const jsonResp = (data: any, status = 200, totalCount?: number) => {
        const respHeaders: Record<string, string> = {
          'content-type': 'application/json',
        };
        if (typeof totalCount === 'number') {
          respHeaders['content-range'] = `0-${Math.max(0, totalCount - 1)}/${totalCount}`;
        }
        return route.fulfill({
          status,
          headers: respHeaders,
          body: isHead ? '' : JSON.stringify(data),
        });
      };

      const tableMatch = pathname.match(/\/rest\/v1\/([^/?]+)/);
      const table = tableMatch ? tableMatch[1] : '';
      if (table === 'employes') return jsonResp(state.employees, 200, state.employees.length);
      if (table === 'points_ramassage') return jsonResp(state.reperes, 200, state.reperes.length);
      if (table === 'utilisateurs') return jsonResp(state.utilisateurs, 200, state.utilisateurs.length);
      if (table === 'vehicules') return jsonResp(state.vehicules, 200, state.vehicules.length);
      return jsonResp([], 200, 0);
    });

    await seedSession(page, 'admin');
    await page.goto('/');

    // Admin loads via /api/supabase-proxy failover
    await expect(page.getByRole('button', { name: 'Paramètres & Audit', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Paramètres & Audit', exact: true }).click();
    await page.getByRole('button', { name: /Base Supabase/i }).click();
    await expect(page.getByText('Connecté', { exact: true }).first()).toBeVisible({ timeout: 10000 });
    expect(proxyHits.length).toBeGreaterThan(0);

    // Now simulate total outage (both direct and proxy blocked) and re-test connection
    await page.unroute('**/api/supabase-proxy/**');
    await page.route('**/api/supabase-proxy/**', (route) => route.abort('failed'));

    await page.getByRole('button', { name: /Tester la connexion/i }).click();
    await expect(page.getByText('Hors ligne / Erreur')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('Connexion Supabase indisponible')).toBeVisible();
    await expect(page.getByText('Vérification...')).toHaveCount(0);
  });
});
