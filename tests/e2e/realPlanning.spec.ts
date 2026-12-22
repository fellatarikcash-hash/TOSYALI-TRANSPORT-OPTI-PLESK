import { expect, Page, test } from '@playwright/test';
import * as XLSX from 'xlsx';

interface MockSupabaseState {
  employees: any[];
  reperes: any[];
  vehicules: any[];
  utilisateurs: any[];
  scenarios: any[];
  lignesOptimisees: any[];
  nonRamasses: any[];
  imports: any[];
  lignesPlanning: Map<string, any>; // key = `${import_id}::${matricule}::${date_jour}`
  rejets: any[];
  mappings: any[];
  analyses: any[];
  storage: Map<string, Buffer>;
  auditLogs: any[];
  parametres: any[];
  // Fault injection for chunked upsert test
  failOnLignesPostNumber?: number;
  lignesPostCount: number;
}

function createInitialMockState(): MockSupabaseState {
  const employees: any[] = [];
  for (let i = 1; i <= 15; i++) {
    const badge = `EMP-${String(i).padStart(4, '0')}`;
    employees.push({
      id: `emp-${i}`,
      matricule: badge,
      nom: `Employe Test ${i}`,
      telephone: `055099${String(i).padStart(4, '0')}`,
      service: 'Production',
      groupe: i % 4 === 0 ? 'ADM' : `G${(i % 4) + 1}`,
      adresse: `Quartier Arzew ${i}`,
      commune: 'Arzew',
      daira: 'Arzew',
      wilaya: 'Oran',
      latitude: 35.8505 + i * 0.0002,
      longitude: -0.3165 + i * 0.0002,
      precision_m: 15,
      gps_source: 'collecte_gps',
      gps_niveau: 'precis',
      source_localisation: 'Saisi Manuel sur APP.',
      repere_id: 'rep-1',
      mode_ramassage: 'repere',
      actif: true,
      consentement_donnees: true,
      annee_naissance: 1990,
      version: 1,
    });
  }

  return {
    employees,
    reperes: [
      {
        id: 'rep-1',
        nom: 'Arzew Centre',
        adresse: 'Centre Arzew',
        commune: 'Arzew',
        daira: 'Arzew',
        wilaya: 'Oran',
        latitude: 35.8508,
        longitude: -0.3162,
        rayon_marche_m: 700,
        actif: true,
        statut_validation: 'valide',
        verrouille: true,
        est_depart_circuit: false,
        version: 1,
      },
    ],
    vehicules: [
      {
        id: 'veh-1',
        nom: 'Bus 29 places',
        numero_bus: 'B29-1',
        type: 'bus_29',
        capacite: 29,
        nombre_disponible: 5,
        couleur: '#2563eb',
        immatriculation: '00290-126-31',
        statut: 'disponible',
        prestataire: 'Tosyali Transport',
        cout_km_dzd: 90,
        cout_fixe_jour_dzd: 7500,
      },
    ],
    utilisateurs: [
      {
        id: 'usr-admin',
        nom: 'Admin E2E',
        email: 'admin.e2e@tosyali.dz',
        role: 'admin',
        service: 'IT',
        statut: 'actif',
        date_creation: '2026-01-01T00:00:00Z',
      },
      {
        id: 'usr-lecteur',
        nom: 'Lecteur E2E',
        email: 'lecteur.e2e@tosyali.dz',
        role: 'lecteur',
        service: 'Direction',
        statut: 'actif',
        date_creation: '2026-01-01T00:00:00Z',
      },
    ],
    scenarios: [],
    lignesOptimisees: [],
    nonRamasses: [],
    imports: [],
    lignesPlanning: new Map(),
    rejets: [],
    mappings: [],
    analyses: [],
    storage: new Map(),
    auditLogs: [],
    parametres: [],
    lignesPostCount: 0,
  };
}

function parseEqParam(url: URL, key: string): string | null {
  const val = url.searchParams.get(key);
  if (!val) return null;
  return val.startsWith('eq.') ? val.slice(3) : val;
}

async function installMockSupabaseRoutes(page: Page, state: MockSupabaseState) {
  await page.route('https://*.supabase.co/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method().toUpperCase();
    const pathname = url.pathname;
    const headers = req.headers();
    const prefer = headers['prefer'] || '';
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

    // Storage routes
    if (pathname.includes('/storage/v1/object/')) {
      const idx = pathname.indexOf('/storage/v1/object/');
      const key = decodeURIComponent(pathname.slice(idx + '/storage/v1/object/'.length));
      if (method === 'POST' || method === 'PUT') {
        const bodyBuf = req.postDataBuffer() || Buffer.from('');
        state.storage.set(key, bodyBuf);
        return jsonResp({ Key: key, Id: key });
      }
      if (method === 'GET') {
        const stored = state.storage.get(key) || Buffer.from('mock-xlsx-content');
        return route.fulfill({
          status: 200,
          headers: {
            'content-type': 'application/octet-stream',
            'access-control-allow-origin': '*',
          },
          body: stored,
        });
      }
      if (method === 'DELETE') {
        state.storage.delete(key);
        return jsonResp([]);
      }
      return jsonResp({});
    }

    // RPC routes
    if (pathname.includes('/rest/v1/rpc/')) {
      const rpcName = pathname.split('/rest/v1/rpc/')[1];
      let body: any = {};
      try {
        body = req.postDataJSON() || {};
      } catch {
        body = {};
      }

      if (rpcName === 'finaliser_import_planning') {
        const importId = body.p_import_id;
        const rows = Array.from(state.lignesPlanning.values()).filter((r) => r.import_id === importId);
        const uniqueEmps = new Set(rows.map((r) => r.matricule)).size;
        const nbRejets = state.rejets.filter((r) => r.import_id === importId).length;
        const imp = state.imports.find((i) => i.id === importId);
        if (imp) {
          imp.nb_lignes = rows.length;
          imp.nb_employes = uniqueEmps;
          imp.nb_rejets = nbRejets;
          imp.statut = 'termine';
          imp.version = (imp.version || 1) + 1;
          imp.updated_at = new Date().toISOString();
        }
        return jsonResp({
          import_id: importId,
          nb_lignes: rows.length,
          nb_employes: uniqueEmps,
          nb_rejets: nbRejets,
          statut: 'termine',
        });
      }

      if (rpcName === 'stats_planning_reel') {
        const importId = body.p_import_id;
        const pDebut = body.p_debut;
        const pFin = body.p_fin;
        const grouped = new Map<string, { date_jour: string; poste_reel: string; effectif: number }>();
        for (const row of state.lignesPlanning.values()) {
          if (row.import_id !== importId) continue;
          if (pDebut && row.date_jour < pDebut) continue;
          if (pFin && row.date_jour > pFin) continue;
          const k = `${row.date_jour}::${row.poste_reel}`;
          const prev = grouped.get(k);
          if (prev) prev.effectif++;
          else grouped.set(k, { date_jour: row.date_jour, poste_reel: row.poste_reel, effectif: 1 });
        }
        return jsonResp(
          Array.from(grouped.values()).sort(
            (a, b) => a.date_jour.localeCompare(b.date_jour) || a.poste_reel.localeCompare(b.poste_reel)
          )
        );
      }

      if (rpcName === 'upsert_scenario_non_ramasses') {
        const scenarioId = String(body.p_scenario_id || '');
        const rows = Array.isArray(body.p_rows) ? body.p_rows : [];
        state.nonRamasses = state.nonRamasses.filter((n) => n.scenario_id !== scenarioId);
        const seen = new Set<string>();
        let inserted = 0;
        for (const r of rows) {
          const key = `${scenarioId}::${r.matricule || ''}::${r.shift || 'JOUR'}::${r.motif || 'capacite'}::${r.repere_id || ''}`;
          if (seen.has(key)) continue;
          seen.add(key);
          state.nonRamasses.push({ ...r, scenario_id: scenarioId });
          inserted++;
        }
        return jsonResp(inserted);
      }

      return jsonResp([]);
    }

    // REST table routes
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
        const matEq = parseEqParam(url, 'matricule');
        const list = matEq
          ? state.employees.filter((e) => e.matricule === matEq)
          : state.employees;
        return jsonResp(isSingle ? list[0] || null : list, 200, list.length);
      }
      if ((method === 'PATCH' || method === 'PUT') && payload) {
        const matEq = parseEqParam(url, 'matricule');
        const updatedRows: any[] = [];
        state.employees = state.employees.map((e) => {
          if (!matEq || e.matricule === matEq) {
            const next = { ...e, ...payload, updated_at: new Date().toISOString() };
            updatedRows.push(next);
            return next;
          }
          return e;
        });
        return jsonResp(isSingle ? updatedRows[0] || null : updatedRows);
      }
      return jsonResp(Array.isArray(payload) ? payload : [payload]);
    }
    if (table === 'points_ramassage') {
      if (method === 'GET' || isHead) return jsonResp(state.reperes, 200, state.reperes.length);
      if ((method === 'PATCH' || method === 'PUT') && payload) {
        const idEq = parseEqParam(url, 'id');
        const nomEq = parseEqParam(url, 'nom');
        const updated: any[] = [];
        state.reperes = state.reperes.map((r) => {
          const matchesId = idEq !== null && String(r.id) === String(idEq);
          const matchesNom = nomEq !== null && r.nom === nomEq;
          if (matchesId || matchesNom || (idEq === null && nomEq === null)) {
            const next = { ...r, ...payload, updated_at: new Date().toISOString() };
            updated.push(next);
            return next;
          }
          return r;
        });
        return jsonResp(isSingle ? updated[0] || null : updated);
      }
      if (method === 'POST' && payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        const saved: any[] = [];
        for (const item of items) {
          const idx = state.reperes.findIndex(
            (r) =>
              (item.id !== undefined && String(r.id) === String(item.id)) ||
              (item.nom && r.nom === item.nom)
          );
          if (idx >= 0) {
            state.reperes[idx] = { ...state.reperes[idx], ...item, updated_at: new Date().toISOString() };
            saved.push(state.reperes[idx]);
          } else {
            const created = {
              id: item.id || `rep-${Date.now()}`,
              version: 1,
              ...item,
            };
            state.reperes.push(created);
            saved.push(created);
          }
        }
        return jsonResp(isSingle ? saved[0] : saved, 201);
      }
      return jsonResp(state.reperes);
    }
    if (table === 'vehicules') {
      if (method === 'GET' || isHead) return jsonResp(state.vehicules, 200, state.vehicules.length);
      return jsonResp(state.vehicules);
    }
    if (table === 'utilisateurs') {
      if (method === 'GET' || isHead) return jsonResp(state.utilisateurs, 200, state.utilisateurs.length);
      return jsonResp(state.utilisateurs);
    }
    if (table === 'centres_administratifs' || table === 'propositions_position' || table === 'projections_mensuelles' || table === 'planning_absences') {
      return jsonResp([], 200, 0);
    }
    if (table === 'audit_log') {
      if (method === 'POST' && payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        state.auditLogs.push(...items);
        return jsonResp(items, 201);
      }
      return jsonResp(state.auditLogs, 200, state.auditLogs.length);
    }
    if (table === 'parametres_application') {
      if (method === 'GET') return jsonResp(state.parametres, 200, state.parametres.length);
      if (method === 'POST' && payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          const idx = state.parametres.findIndex((p) => p.cle === item.cle);
          if (idx >= 0) state.parametres[idx] = item;
          else state.parametres.push(item);
        }
        return jsonResp(items, 201);
      }
      return jsonResp([]);
    }

    // Scenarios & children
    if (table === 'scenarios_optimisation') {
      if (method === 'GET' || isHead) {
        const idEq = parseEqParam(url, 'id');
        const list = idEq ? state.scenarios.filter((s) => s.id === idEq) : state.scenarios;
        return jsonResp(isSingle ? list[0] || null : list, 200, list.length);
      }
      if (method === 'POST' && payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          const row = { ...item, version: item.version || 1, modifie_le: new Date().toISOString() };
          const idx = state.scenarios.findIndex((s) => s.id === row.id);
          if (idx >= 0) state.scenarios[idx] = row;
          else state.scenarios.unshift(row);
        }
        return jsonResp(isSingle ? items[0] : items, 201);
      }
      if (method === 'DELETE') {
        const idEq = parseEqParam(url, 'id');
        state.scenarios = state.scenarios.filter((s) => s.id !== idEq);
        return jsonResp([]);
      }
    }
    if (table === 'lignes_optimisees') {
      if (method === 'GET' || isHead) {
        const scId = parseEqParam(url, 'scenario_id');
        const list = scId ? state.lignesOptimisees.filter((l) => l.scenario_id === scId) : state.lignesOptimisees;
        return jsonResp(list, 200, list.length);
      }
      if (method === 'DELETE') {
        const scId = parseEqParam(url, 'scenario_id');
        state.lignesOptimisees = state.lignesOptimisees.filter((l) => l.scenario_id !== scId);
        return jsonResp([]);
      }
      if (method === 'POST' && payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          const idx = state.lignesOptimisees.findIndex((l) => l.id === item.id);
          if (idx >= 0) state.lignesOptimisees[idx] = item;
          else state.lignesOptimisees.push(item);
        }
        return jsonResp(items, 201);
      }
    }
    if (table === 'non_ramasses') {
      if (method === 'GET' || isHead) {
        const scId = parseEqParam(url, 'scenario_id');
        const list = scId ? state.nonRamasses.filter((n) => n.scenario_id === scId) : state.nonRamasses;
        return jsonResp(list, 200, list.length);
      }
      if (method === 'DELETE') {
        const scId = parseEqParam(url, 'scenario_id');
        if (scId) {
          state.nonRamasses = state.nonRamasses.filter((n) => n.scenario_id !== scId);
        }
        return jsonResp([]);
      }
      if (method === 'POST' && payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          const idx = state.nonRamasses.findIndex(
            (n) =>
              n.id === item.id ||
              (n.scenario_id === item.scenario_id &&
                n.matricule === item.matricule &&
                (n.shift || 'JOUR') === (item.shift || 'JOUR') &&
                n.motif === item.motif &&
                (n.repere_id || '') === (item.repere_id || ''))
          );
          if (idx >= 0) state.nonRamasses[idx] = item;
          else state.nonRamasses.push(item);
        }
        return jsonResp(items, 201);
      }
    }

    // Real planning tables
    if (table === 'plannings_reels_imports') {
      if (method === 'GET' || isHead) {
        const idEq = parseEqParam(url, 'id');
        const list = idEq ? state.imports.filter((i) => i.id === idEq) : state.imports;
        return jsonResp(isSingle ? list[0] || null : list, 200, list.length);
      }
      if (method === 'POST' && payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        const created: any[] = [];
        for (const item of items) {
          const row = {
            id: item.id || `imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            importe_le: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            version: 1,
            ...item,
          };
          state.imports.unshift(row);
          created.push(row);
        }
        return jsonResp(isSingle ? created[0] : created, 201);
      }
      if (method === 'PATCH' && payload) {
        const idEq = parseEqParam(url, 'id');
        const imp = state.imports.find((i) => i.id === idEq);
        if (imp) {
          Object.assign(imp, payload, { updated_at: new Date().toISOString() });
          return jsonResp(isSingle ? imp : [imp]);
        }
        return jsonResp(isSingle ? null : []);
      }
      if (method === 'DELETE') {
        const idEq = parseEqParam(url, 'id');
        state.imports = state.imports.filter((i) => i.id !== idEq);
        for (const [k, v] of state.lignesPlanning.entries()) {
          if (v.import_id === idEq) state.lignesPlanning.delete(k);
        }
        state.rejets = state.rejets.filter((r) => r.import_id !== idEq);
        state.analyses = state.analyses.filter((a) => a.import_id !== idEq);
        return jsonResp([]);
      }
    }

    if (table === 'plannings_reels_lignes') {
      if (method === 'POST' && payload) {
        state.lignesPostCount++;
        if (
          state.failOnLignesPostNumber &&
          state.lignesPostCount === state.failOnLignesPostNumber
        ) {
          return route.abort('failed');
        }
        const items = Array.isArray(payload) ? payload : [payload];
        for (const row of items) {
          const key = `${row.import_id}::${row.matricule}::${row.date_jour}`;
          state.lignesPlanning.set(key, { id: key, ...row });
        }
        return jsonResp(prefer.includes('return=representation') ? items : [], 201);
      }
      if (method === 'GET' || isHead) {
        const impId = parseEqParam(url, 'import_id');
        const all = Array.from(state.lignesPlanning.values()).filter(
          (r) => !impId || r.import_id === impId
        );
        const rangeHeader = headers['range'];
        let slice = all;
        if (rangeHeader && rangeHeader.includes('-')) {
          const [s, e] = rangeHeader.replace(/[^\d-]/g, '').split('-').map(Number);
          slice = all.slice(s, e + 1);
        }
        return jsonResp(slice, 200, all.length);
      }
      if (method === 'DELETE') {
        const rawImp = url.searchParams.get('import_id') || '';
        const impIds = rawImp.startsWith('in.(')
          ? rawImp.slice(4, -1).split(',').map((s) => s.replace(/^"|"$/g, '').trim())
          : rawImp.startsWith('eq.')
          ? [rawImp.slice(3)]
          : [];
        const dateFilters = url.searchParams.getAll('date_jour');
        let minDate: string | null = null;
        let maxDate: string | null = null;
        for (const f of dateFilters) {
          if (f.startsWith('gte.')) minDate = f.slice(4);
          if (f.startsWith('lte.')) maxDate = f.slice(4);
        }
        for (const [k, v] of state.lignesPlanning.entries()) {
          if (impIds.length > 0 && !impIds.includes(v.import_id)) continue;
          if (minDate && v.date_jour < minDate) continue;
          if (maxDate && v.date_jour > maxDate) continue;
          state.lignesPlanning.delete(k);
        }
        return jsonResp([]);
      }
    }

    if (table === 'plannings_reels_rejets') {
      if (method === 'GET') {
        const impId = parseEqParam(url, 'import_id');
        const list = impId ? state.rejets.filter((r) => r.import_id === impId) : state.rejets;
        return jsonResp(list, 200, list.length);
      }
      if (method === 'DELETE') {
        const impId = parseEqParam(url, 'import_id');
        state.rejets = state.rejets.filter((r) => r.import_id !== impId);
        return jsonResp([]);
      }
      if (method === 'POST' && payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        state.rejets.push(...items);
        return jsonResp(items, 201);
      }
    }

    if (table === 'plannings_reels_mappings') {
      if (method === 'GET') return jsonResp(state.mappings, 200, state.mappings.length);
      if (method === 'POST' && payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        const created = items.map((m) => ({
          id: `map-${Date.now()}`,
          cree_le: new Date().toISOString(),
          ...m,
        }));
        state.mappings.unshift(...created);
        return jsonResp(isSingle ? created[0] : created, 201);
      }
    }

    if (table === 'analyses_planning_reel') {
      if (method === 'GET') {
        const impId = parseEqParam(url, 'import_id');
        const list = impId ? state.analyses.filter((a) => a.import_id === impId) : state.analyses;
        return jsonResp(list, 200, list.length);
      }
      if (method === 'POST' && payload) {
        const items = Array.isArray(payload) ? payload : [payload];
        state.analyses.unshift(...items);
        return jsonResp(items, 201);
      }
    }

    return jsonResp([], 200, 0);
  });
}

async function seedSession(page: Page, role: 'admin' | 'lecteur') {
  const session =
    role === 'admin'
      ? {
          userId: 'usr-admin',
          nom: 'Admin E2E',
          email: 'admin.e2e@tosyali.dz',
          role: 'admin',
          service: 'IT',
          loggedInAt: new Date().toISOString(),
        }
      : {
          userId: 'usr-lecteur',
          nom: 'Lecteur E2E',
          email: 'lecteur.e2e@tosyali.dz',
          role: 'lecteur',
          service: 'Direction',
          loggedInAt: new Date().toISOString(),
        };

  await page.addInitScript((sess) => {
    localStorage.setItem('transportoptim_auth_session_v3', JSON.stringify(sess));
  }, session);
}

function buildWideXlsxBuffer(dates: string[], includeAmbiguousM: boolean): Buffer {
  const header = ['KELIO', 'Equipe', ...dates];
  const aoa: unknown[][] = [header];
  for (let i = 1; i <= 12; i++) {
    const badge = `EMP-${String(i).padStart(4, '0')}`;
    const grp = i % 4 === 0 ? 'ADM' : `G${(i % 4) + 1}`;
    const row: unknown[] = [badge, grp];
    dates.forEach((_, dIdx) => {
      if (includeAmbiguousM && i === 1 && dIdx === 0) {
        row.push('M'); // Ambiguous code that must be mapped by user
      } else if (i % 4 === 0) {
        row.push('MATIN');
      } else if (i % 3 === 0) {
        row.push('S');
      } else {
        row.push('J');
      }
    });
    aoa.push(row);
  }
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  XLSX.utils.book_append_sheet(wb, ws, 'Planning');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

test.describe('Analyse selon planning réel — Parcours E2E complets (données isolées)', () => {
  test('1. Import format large (.xlsx) + mapping code M + analyse + création scénario circuit_reel + persistance après rechargement', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const state = createInitialMockState();
    await installMockSupabaseRoutes(page, state);
    await seedSession(page, 'admin');

    await page.goto('/');
    await page.getByRole('button', { name: /Analyse selon planning réel/i }).click();
    await page.getByTestId('btn-open-import-wizard').click();
    await expect(page.getByTestId('real-planning-import-wizard')).toBeVisible();

    const xlsxBuf = buildWideXlsxBuffer(
      ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05'],
      true
    );
    await page.getByTestId('real-planning-file-input').setInputFiles({
      name: 'planning_octobre_large.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: xlsxBuf,
    });

    await expect(page.getByTestId('real-planning-import-name')).toBeVisible();
    await page.getByTestId('wizard-next-step-1').click();
    await page.getByTestId('wizard-next-step-2').click();

    // Ambiguous code 'M' must be unassigned -> Next button disabled until mapped
    const selectM = page.getByTestId('code-mapping-select-M');
    await expect(selectM).toBeVisible();
    await expect(selectM).toHaveValue('');
    await expect(page.getByTestId('wizard-next-step-3')).toBeDisabled();

    // Map 'M' to ABSENT:maladie
    await selectM.selectOption('ABSENT:maladie');
    await expect(page.getByTestId('wizard-next-step-3')).toBeEnabled();
    await page.getByTestId('wizard-next-step-3').click();

    await expect(page.getByTestId('validation-valid-count')).toHaveText('60');
    await page.getByTestId('wizard-confirm-import').click();

    // Wizard closes on completion & analysis workspace appears
    await expect(page.getByTestId('real-planning-import-wizard')).toBeHidden({ timeout: 20_000 });
    await expect(page.getByTestId('real-planning-analysis-workspace')).toBeVisible();
    await expect(page.getByTestId('analysis-saved-badge')).toBeVisible();
    expect(state.imports).toHaveLength(1);
    const createdImportId = state.imports[0].id;
    await expect(page.getByTestId(`btn-download-import-${createdImportId}`)).toBeVisible();

    // Switch to Détail par groupe and test ADM / 3X8 views
    await page.getByTestId('btn-curves-mode-group').click();
    await expect(page.getByTestId('group-detail-panel')).toBeVisible();
    await page.getByTestId('btn-detail-group-ADM').click();
    await page.getByTestId('btn-curves-mode-global').click();

    // Create Circuit réel scenario & test contextual hover help
    await page.getByTestId('btn-create-circuit-reel').click();
    await expect(page.getByTestId('create-circuit-reel-modal')).toBeVisible();
    await page.getByTestId('circuit-reel-seuil-input').hover();
    await expect(page.getByTestId('circuit-reel-hover-help-bar')).toContainText(/Seuil de présence/i);
    await page.getByTestId('btn-confirm-build-circuit-reel').click();

    // Redirected to OptimizationPage with 'Circuit réel' badge
    await expect(page.getByTestId('badge-circuit-reel')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('btn-open-source-analysis')).toBeVisible();
    expect(state.scenarios).toHaveLength(1);
    expect(state.scenarios[0].type_scenario).toBe('circuit_reel');

    // Full page reload -> verify cached analysis restore & persistence of scenario + import
    await page.reload();
    await page.getByRole('button', { name: /Analyse selon planning réel/i }).click();
    await expect(page.getByTestId(`planning-import-row-${createdImportId}`)).toBeVisible();
    await expect(page.getByTestId(`btn-download-import-${createdImportId}`)).toBeVisible();
    await expect(page.getByTestId('analysis-saved-badge')).toBeVisible();

    await page.getByRole('button', { name: /Lignes & Optimisation/i }).click();
    await expect(page.getByTestId('badge-circuit-reel')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('2. Coupure réseau simulée sur le lot 2 + reprise sans aucun doublon', async ({ page }) => {
    const state = createInitialMockState();
    // Fail on the 2nd chunk POST to plannings_reels_lignes
    state.failOnLignesPostNumber = 2;
    await installMockSupabaseRoutes(page, state);
    await seedSession(page, 'admin');

    // Build a long CSV with 1,200 unique rows (15 employees x 80 days -> 2 chunks: 1000 + 200)
    const lines = ['Matricule;Date;Code'];
    const startMs = Date.UTC(2026, 7, 1);
    for (let d = 0; d < 80; d++) {
      const dt = new Date(startMs + d * 86400000);
      const iso = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
        dt.getUTCDate()
      ).padStart(2, '0')}`;
      for (let i = 1; i <= 15; i++) {
        lines.push(`EMP-${String(i).padStart(4, '0')};${iso};J`);
      }
    }

    await page.goto('/');
    await page.getByRole('button', { name: /Analyse selon planning réel/i }).click();
    await page.getByTestId('btn-open-import-wizard').click();

    await page.getByTestId('real-planning-file-input').setInputFiles({
      name: 'planning_1200_lignes.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(lines.join('\n'), 'utf8'),
    });

    await page.getByTestId('wizard-next-step-1').click();
    await page.getByTestId('wizard-next-step-2').click();
    await page.getByTestId('wizard-next-step-3').click();
    await expect(page.getByTestId('validation-valid-count')).toHaveText(/1[\s\u00a0\u202f,]?200/);
    await page.getByTestId('wizard-confirm-import').click();

    // Chunk 2 fails -> error panel + Resume button appear
    await expect(page.getByTestId('import-upload-error')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('btn-resume-import')).toBeVisible();

    // Restore network and resume import
    state.failOnLignesPostNumber = undefined;
    await page.getByTestId('btn-resume-import').click();

    // Wizard finishes cleanly
    await expect(page.getByTestId('real-planning-import-wizard')).toBeHidden({ timeout: 20_000 });
    expect(state.lignesPlanning.size).toBe(1200);
    expect(state.imports[0].statut).toBe('termine');
    expect(state.imports[0].nb_lignes).toBe(1200);
  });

  test('3. Ré-import sur une période chevauchante -> modale de confirmation -> remplacement propre', async ({
    page,
  }) => {
    const state = createInitialMockState();
    state.imports.push({
      id: 'imp-existing-oct',
      nom: 'Import Existant Octobre',
      periode_debut: '2026-10-01',
      periode_fin: '2026-10-10',
      nom_fichier: 'ancien.xlsx',
      format_detecte: 'large',
      hash_fichier: 'old-hash-111',
      nb_lignes: 10,
      nb_employes: 2,
      nb_rejets: 0,
      statut: 'termine',
      fichier_chemin: 'imp-existing-oct/ancien.xlsx',
      importe_par: 'Admin E2E',
      importe_le: '2026-10-11T09:00:00Z',
      version: 1,
    });
    state.lignesPlanning.set('imp-existing-oct::EMP-0001::2026-10-06', {
      id: 'old-1',
      import_id: 'imp-existing-oct',
      matricule: 'EMP-0001',
      date_jour: '2026-10-06',
      poste_reel: 'JOUR',
      motif_absence: null,
      code_origine: 'J',
    });

    await installMockSupabaseRoutes(page, state);
    await seedSession(page, 'admin');

    await page.goto('/');
    await page.getByRole('button', { name: /Analyse selon planning réel/i }).click();
    await page.getByTestId('btn-open-import-wizard').click();

    // Overlapping period: 2026-10-05..2026-10-09
    const xlsxBuf = buildWideXlsxBuffer(
      ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09'],
      false
    );
    await page.getByTestId('real-planning-file-input').setInputFiles({
      name: 'planning_chevauchement.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: xlsxBuf,
    });

    await page.getByTestId('wizard-next-step-1').click();
    await page.getByTestId('wizard-next-step-2').click();
    await page.getByTestId('wizard-next-step-3').click();
    await page.getByTestId('wizard-confirm-import').click();

    // Overlap confirmation modal must appear
    await expect(page.getByTestId('overlap-confirmation-modal')).toBeVisible();
    await page.getByTestId('btn-overlap-replace').click();

    await expect(page.getByTestId('real-planning-import-wizard')).toBeHidden({ timeout: 20_000 });
    // Old overlapping row on 2026-10-06 was removed from imp-existing-oct and replaced by new import
    expect(state.lignesPlanning.has('imp-existing-oct::EMP-0001::2026-10-06')).toBe(false);
    const newImport = state.imports.find((i) => i.id !== 'imp-existing-oct');
    expect(newImport?.statut).toBe('termine');
    expect(newImport?.nb_lignes).toBe(60);
  });

  test('4. Profil lecteur -> lecture seule et masquage strict des coordonnées GPS et téléphones', async ({
    page,
  }) => {
    const state = createInitialMockState();
    state.imports.push({
      id: 'imp-lecteur-test',
      nom: 'Octobre Consultation',
      periode_debut: '2026-10-01',
      periode_fin: '2026-10-03',
      nom_fichier: 'oct.xlsx',
      format_detecte: 'large',
      hash_fichier: 'hash-lecteur',
      nb_lignes: 6,
      nb_employes: 2,
      nb_rejets: 0,
      statut: 'termine',
      fichier_chemin: 'imp-lecteur-test/oct.xlsx',
      importe_par: 'Admin E2E',
      importe_le: '2026-10-04T09:00:00Z',
      version: 1,
    });
    for (const d of ['2026-10-01', '2026-10-02', '2026-10-03']) {
      state.lignesPlanning.set(`imp-lecteur-test::EMP-0001::${d}`, {
        id: `l1-${d}`,
        import_id: 'imp-lecteur-test',
        matricule: 'EMP-0001',
        date_jour: d,
        poste_reel: 'JOUR',
        motif_absence: null,
        code_origine: 'J',
      });
      state.lignesPlanning.set(`imp-lecteur-test::EMP-0002::${d}`, {
        id: `l2-${d}`,
        import_id: 'imp-lecteur-test',
        matricule: 'EMP-0002',
        date_jour: d,
        poste_reel: 'SOIR',
        motif_absence: null,
        code_origine: 'S',
      });
    }

    await installMockSupabaseRoutes(page, state);
    await seedSession(page, 'lecteur');

    await page.goto('/');
    await page.getByRole('button', { name: /Analyse selon planning réel/i }).click();
    await expect(page.getByTestId('real-planning-analysis-workspace')).toBeVisible();

    // No write actions for lecteur
    await expect(page.getByTestId('btn-open-import-wizard')).toHaveCount(0);
    await expect(page.getByTestId('btn-create-circuit-reel')).toHaveCount(0);

    // Switch to GPS & Localization sub-tab and verify GPS & phone are strictly masked
    await page.getByTestId('analysis-subtab-gps').click();
    const gpsCells = page.getByTestId('present-emp-gps-cell');
    await expect(gpsCells.first()).toBeVisible();
    const pageText = await page.locator('body').innerText();
    expect(pageText).not.toContain('35.8507');
    expect(pageText).not.toContain('0550990001');
    expect(pageText).not.toContain('0550990002');
    await expect(gpsCells.first()).toContainText(/Masqué|Hidden/i);
  });

  test('5. Portail public employé -> saisie/validation enregistrée en « Saisi Manuel sur APP. », précise et valide', async ({
    page,
  }) => {
    const state = createInitialMockState();
    // Simulate EMP-0001 initially having an imported approximate/default position
    state.employees[0] = {
      ...state.employees[0],
      gps_source: 'import',
      source_localisation: 'Dossier',
      gps_niveau: 'approximatif',
      precision_m: 150,
      gps_revalidation_requise: true,
    };

    await installMockSupabaseRoutes(page, state);
    await page.goto('/');

    // Verify identity on Public Employee Portal (Badge + Birth Year)
    await page.getByPlaceholder(/EMP-1002/i).fill('EMP-0001');
    await page.getByPlaceholder(/1988/i).fill('1990');
    await page.getByRole('button', { name: /Accéder à mon espace/i }).click();

    // Confirm existing point on the public portal
    await expect(page.getByRole('button', { name: /Mon point actuel est correct/i })).toBeVisible();
    await page.getByRole('button', { name: /Mon point actuel est correct/i }).click();

    await expect.poll(() => state.employees[0].source_localisation).toBe('Saisi Manuel sur APP.');
    expect(state.employees[0].gps_niveau).toBe('precis');
    expect(state.employees[0].gps_revalidation_requise).toBe(false);
    expect(state.employees[0].gps_revalide_par).toContain('Portail');
    await expect(page.getByText(/Action requise : votre position GPS actuelle/i)).toHaveCount(0);

    // Now test manual coordinate entry & submission on the public portal
    await page.getByRole('button', { name: /Choisir \/ Corriger mon point de ramassage/i }).click();
    await page.getByRole('button', { name: /Coordonnées manuelles/i }).click();
    await page.getByPlaceholder(/35\.80420/i).fill('35.80420');
    await page.getByPlaceholder(/-0\.25940/i).fill('-0.25940');
    await page.getByRole('button', { name: /Enregistrer et valider mon point de ramassage/i }).click();

    await expect.poll(() => Number(state.employees[0].latitude)).toBeCloseTo(35.8042, 4);
    expect(state.employees[0].source_localisation).toBe('Saisi Manuel sur APP.');
    expect(state.employees[0].gps_niveau).toBe('precis');
    expect(state.employees[0].gps_revalidation_requise).toBe(false);
    expect(state.employees[0].precision_m).toBeLessThanOrEqual(30);
    expect(state.employees[0].gps_revalide_par).toContain('Portail');
  });

  test('6. Désignation d’un point de ramassage comme départ d’une ligne dédiée + convergence Tosyali maintenue sur la flotte', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const state = createInitialMockState();
    state.reperes.push({
      id: 2,
      nom: 'Bousfer Village',
      adresse: 'Centre Bousfer',
      commune: 'Bousfer',
      daira: 'Ain El Turk',
      wilaya: 'Oran',
      latitude: 35.7105,
      longitude: -0.822,
      rayon_marche_m: 700,
      actif: true,
      statut_validation: 'valide',
      verrouille: false,
      est_depart_circuit: false,
      version: 1,
    });
    // Ajouter 3 employés G3 (shift JOUR le 2026-11-11) rattachés à Bousfer Village
    for (let j = 1; j <= 3; j++) {
      state.employees.push({
        id: `emp-bousfer-${j}`,
        matricule: `EMP-90${j}`,
        nom: `Employe Bousfer ${j}`,
        telephone: `055077000${j}`,
        service: 'Production',
        groupe: 'G3',
        adresse: `Centre Bousfer ${j}`,
        commune: 'Bousfer',
        daira: 'Ain El Turk',
        wilaya: 'Oran',
        latitude: 35.7105,
        longitude: -0.822,
        precision_m: 15,
        gps_source: 'collecte_gps',
        gps_niveau: 'precis',
        source_localisation: 'Saisi Manuel sur APP.',
        repere_id: 'rep-sb-2',
        mode_ramassage: 'repere',
        actif: true,
        consentement_donnees: true,
        annee_naissance: 1990,
        version: 1,
      });
    }

    await installMockSupabaseRoutes(page, state);
    await seedSession(page, 'admin');

    await page.goto('/');
    await page.getByRole('button', { name: /Points de Ramassage/i }).click();

    // Désigner « Bousfer Village » (rep-sb-2) comme départ d’une ligne dédiée
    const toggleBtn = page.getByTestId('btn-toggle-depart-circuit-rep-sb-2');
    await expect(toggleBtn).toBeVisible();
    await toggleBtn.click();

    await expect(page.getByTestId('banner-depart-circuit')).toBeVisible();
    await expect(page.getByTestId('banner-depart-circuit')).toContainText('Bousfer Village');
    await expect(page.getByTestId('badge-depart-circuit-rep-sb-2')).toBeVisible();
    await expect.poll(() => Boolean(state.reperes.find((r) => String(r.id) === '2')?.est_depart_circuit)).toBe(true);

    // Aller sur Lignes & Optimisation -> le sélecteur pré-sélectionne rep-sb-2 et affiche la convergence Tosyali
    await page.getByRole('button', { name: /Lignes & Optimisation/i }).click();
    const departSelect = page.getByTestId('select-point-depart-circuit');
    await expect(departSelect).toBeVisible();
    await expect(departSelect).toHaveValue('rep-sb-2');
    await expect(page.getByTestId('active-optimization-endpoint-label')).toContainText('SITE_TOSYALI');
    await expect(page.getByTestId('active-optimization-endpoint-label')).toContainText('Bousfer Village');

    // Lancer le calcul d'optimisation et vérifier que seule la ligne Bousfer est dédiée tandis que toute la flotte converge sur Tosyali
    await page.getByRole('button', { name: /Calculer tournées/i }).first().click();
    await expect(page.getByTestId('badge-scenario-depart-point')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('badge-scenario-depart-point')).toContainText('Bousfer Village');

    expect(state.scenarios).toHaveLength(1);
    const savedScenario = state.scenarios[0];
    expect(savedScenario.parametres?.pointDepartId).toBe('rep-sb-2');
    expect(savedScenario.parametres?.pointDepartNom).toBe('Bousfer Village');

    const lines = state.lignesOptimisees.filter((l) => l.scenario_id === savedScenario.id);
    const dedicatedLine = lines.find((l) => l.metadata?.pointDepartId === 'rep-sb-2');
    const standardLine = lines.find((l) => !l.metadata?.pointDepartId);
    expect(dedicatedLine).toBeTruthy();
    expect(standardLine).toBeTruthy();
    expect(dedicatedLine.arrets[0].repereId).toBe('rep-sb-2');

    const dedicatedEnd = dedicatedLine.polyline_coords[dedicatedLine.polyline_coords.length - 1];
    expect(dedicatedEnd[0]).toBeCloseTo(35.77326, 4);
    expect(dedicatedEnd[1]).toBeCloseTo(-0.26139, 4);

    const standardEnd = standardLine.polyline_coords[standardLine.polyline_coords.length - 1];
    expect(standardEnd[0]).toBeCloseTo(35.77326, 4);
    expect(standardEnd[1]).toBeCloseTo(-0.26139, 4);

    const dedicatedRawId = String(dedicatedLine.id).split('::').pop()!;
    const standardRawId = String(standardLine.id).split('::').pop()!;
    await expect(page.getByTestId(`badge-ligne-depart-${dedicatedRawId}`)).toBeVisible();
    await expect(page.getByTestId(`badge-ligne-depart-${standardRawId}`)).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });
});

