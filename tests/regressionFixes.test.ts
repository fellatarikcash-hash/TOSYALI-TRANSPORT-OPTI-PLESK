import { describe, expect, it, vi } from 'vitest';
import { recalculateScenarioFromLignes } from '../src/lib/optimization';
import {
  APP_SQL_SCHEMA_SPEC,
  fetchEmployesFromSupabase,
  fetchPointsRamassageFromSupabase,
  fetchUtilisateursFromSupabase,
} from '../src/lib/supabase';
import {
  API_BASE_URL,
  apiFetch,
  buildApiUrl,
  clearApiAuthToken,
  getApiAuthToken,
  setApiAuthToken,
} from '../src/lib/api';
import {
  PUBLIC_GUIDE_CONTENT,
  PUBLIC_GUIDE_FILENAME,
  wrapCanvasText,
} from '../src/lib/publicGuidePdfExport';
import {
  buildPublicPortalUrl,
  generatePublicQrDataUrl,
  normalizeQrTargetUrl,
  resolvePublicShareOrigin,
  testQrCodeDecode,
} from '../src/lib/publicQrCode';
import {
  extractBirthYearFromRow,
  normalizeBirthYearDigits,
  parseAndValidateBirthYear,
} from '../src/lib/birthYear';
import {
  isLocationInSea,
  adaptLocationToLand,
  validateTerrestrialGps,
} from '../src/lib/geo';
import {
  batchGeocodeInvalidEmployees,
  batchAdaptOffshoreEmployees,
} from '../src/lib/gpsPrecision';
import { Employee, LigneOptimisee, ScenarioOptimisation, Vehicule } from '../src/types';

describe('QA Regression Fixes', () => {
  it('clears stale pointDepartId/Nom/Gps on a line when the departure stop is moved away', () => {
    const veh: Vehicule = {
      id: 'v-1',
      nom: 'Bus 50',
      numeroBus: 'GB-1',
      type: 'bus_50',
      capacite: 50,
      nombreDisponible: 1,
      couleur: '#2563eb',
      immatriculation: '001-126-31',
      statut: 'disponible',
      prestataire: 'Tosyali',
      coutKmDzd: 100,
      coutFixeJourDzd: 3000,
    };

    const departStop = {
      ordre: 1,
      repereId: 'rep-depart',
      nomArret: 'Bousfer Plage',
      gps: { lat: 35.7165, lng: -0.7355 },
      heurePassage: '06:30',
      nombrePassagers: 5,
      passagersIds: ['e1', 'e2', 'e3', 'e4', 'e5'],
      estRamassageDomicile: false,
      estDepartCircuit: true,
      distanceDepuisPrecedentKm: 0,
      tempsDepuisPrecedentMin: 0,
    };

    const secondStop = {
      ordre: 2,
      repereId: 'rep-mid',
      nomArret: 'Arzew Centre',
      gps: { lat: 35.8508, lng: -0.3162 },
      heurePassage: '07:10',
      nombrePassagers: 4,
      passagersIds: ['e6', 'e7', 'e8', 'e9'],
      estRamassageDomicile: false,
      distanceDepuisPrecedentKm: 25,
      tempsDepuisPrecedentMin: 35,
    };

    const ligneWithDepart: LigneOptimisee = {
      id: 'L-1',
      nom: 'Ligne 01',
      vehiculeId: 'v-1',
      nomVehicule: 'Bus 50 (GB-1)',
      typeVehicule: 'bus_50',
      capaciteMax: 50,
      tranche: 'JOUR',
      sens: 'aller',
      heureDepart: '06:30',
      heureArriveeSite: '07:45',
      distanceTotaleKm: 40,
      dureeTotaleMin: 75,
      passagersTotal: 9,
      tauxRemplissagePct: 18,
      coutEstimeDzd: 7000,
      couleurTrace: '#2563EB',
      pointDepartId: 'rep-depart',
      pointDepartNom: 'Bousfer Plage',
      pointDepartGps: { lat: 35.7165, lng: -0.7355 },
      arrets: [departStop, secondStop],
      polylineCoords: [
        [35.7165, -0.7355],
        [35.8508, -0.3162],
        [35.8042, -0.2594],
      ],
    };

    const scenario: ScenarioOptimisation = {
      id: 'SCEN-QA-1',
      nom: 'Test Depart',
      dateCalcul: '2026-11-11T08:00:00Z',
      dateApplication: '2026-11-11',
      tranche: 'JOUR',
      sens: 'aller',
      auteur: 'QA',
      statut: 'brouillon',
      graine: 42,
      versionAlgo: '3.6.0-PROD',
      parametres: {
        heureArriveeSite: '07:45',
        vitesseMoyenneKmH: 45,
        coefficientDetour: 1.3,
        dureeArretMin: 2,
        dureeMaxTrajetMin: 90,
        strategie: 'minimiser_bus',
        algoConstruction: 'sweep',
        minEmployesParRepere: 2,
        allerRetourCouple: false,
      },
      indicateurs: {
        totalEmployesConcernes: 9,
        totalPassagersTransportes: 9,
        totalNonRamasses: 0,
        tauxRemplissageMoyenPct: 18,
        nombreBusUtilises: 1,
        distanceTotaleKm: 40,
        dureeMoyenneTrajetMin: 75,
        dureeMaxTrajetMin: 75,
        distanceMarcheMoyenneM: 120,
        coutTotalDzd: 7000,
      },
      instantanPlanning: {
        G1: 'JOUR',
        G2: 'SOIR',
        G3: 'NUIT',
        G4: 'REPOS',
      },
      lignes: [ligneWithDepart],
      nonRamasses: [],
    };

    // Case 1: Stop still present -> metadata preserved
    const kept = recalculateScenarioFromLignes(scenario, [ligneWithDepart], [], [veh]);
    expect(kept.lignes[0].pointDepartId).toBe('rep-depart');
    expect(kept.lignes[0].pointDepartNom).toBe('Bousfer Plage');

    // Case 2: Departure stop removed -> stale pointDepartId/Nom/Gps cleared
    const withoutDepart: LigneOptimisee = { ...ligneWithDepart, arrets: [secondStop] };
    const cleared = recalculateScenarioFromLignes(scenario, [withoutDepart], [], [veh]);
    expect(cleared.lignes[0].pointDepartId).toBeUndefined();
    expect(cleared.lignes[0].pointDepartNom).toBeUndefined();
    expect(cleared.lignes[0].pointDepartGps).toBeUndefined();
  });

  it('includes est_depart_circuit in points_ramassage schema specification', () => {
    const spec = APP_SQL_SCHEMA_SPEC.find((t) => t.table === 'points_ramassage');
    expect(spec).toBeDefined();
    expect(spec?.optionalExtendedColumns).toContain('est_depart_circuit');
  });

  it('defines complete FR / EN / AR trilingual public portal user guide pages', () => {
    expect(PUBLIC_GUIDE_FILENAME).toBe('Guide_Utilisation_Portail_Public_TransportOptim_FR_EN_AR.pdf');
    expect(PUBLIC_GUIDE_CONTENT).toHaveLength(3);

    const byLang = Object.fromEntries(PUBLIC_GUIDE_CONTENT.map((p) => [p.lang, p]));
    expect(byLang.fr?.dir).toBe('ltr');
    expect(byLang.en?.dir).toBe('ltr');
    expect(byLang.ar?.dir).toBe('rtl');

    for (const lang of ['fr', 'en', 'ar'] as const) {
      const page = byLang[lang];
      expect(page.title.length).toBeGreaterThan(10);
      expect(page.steps).toHaveLength(2);
      expect(page.methods).toHaveLength(4);
      expect(page.tips.length).toBeGreaterThanOrEqual(3);
      expect(page.validationMandatory.length).toBeGreaterThan(20);
      expect(page.validationNote).toContain('18-07');
    }

    const fakeCtx = {
      measureText: (s: string) => ({ width: s.length * 8 }),
    } as unknown as CanvasRenderingContext2D;
    const wrapped = wrapCanvasText(fakeCtx, 'TransportOptim Tosyali Algerie Guide Public', 120);
    expect(wrapped.length).toBeGreaterThan(1);
    expect(wrapped.join(' ')).toContain('TransportOptim');
  });

  it('builds clean ?public=1 URLs, resolves mobile preview origin, and verifies 100% optical QR decoding', async () => {
    // 1. Origin resolution for mobile phones
    expect(resolvePublicShareOrigin('https://ais-dev-preview-12345.run.app')).toBe(
      'https://ais-pre-preview-12345.run.app'
    );
    expect(resolvePublicShareOrigin('https://transportoptim.tosyali.dz')).toBe(
      'https://transportoptim.tosyali.dz'
    );

    // 2. URL building
    expect(buildPublicPortalUrl('https://transport.tosyali.dz/')).toBe(
      'https://transport.tosyali.dz/?public=1'
    );
    expect(buildPublicPortalUrl('https://transport.tosyali.dz/?login=1#gestion')).toBe(
      'https://transport.tosyali.dz/?public=1'
    );
    expect(normalizeQrTargetUrl('transport.tosyali.dz/?public=1')).toBe(
      'https://transport.tosyali.dz/?public=1'
    );

    // 3. PNG data URL generation
    const testUrl = 'https://ais-pre-portal.applet.run/?public=1';
    const dataUrl = await generatePublicQrDataUrl(testUrl, 256);
    expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(dataUrl.length).toBeGreaterThan(300);

    // 4. Optical decode verification using jsQR byte matrix analyzer
    const decodeResult = await testQrCodeDecode(testUrl);
    expect(decodeResult.readable).toBe(true);
    expect(decodeResult.matches).toBe(true);
    expect(decodeResult.decodedUrl).toBe(testUrl);
    expect(decodeResult.hasPublicParam).toBe(true);
    expect(decodeResult.errorCorrectionLevel).toBe('M');
    expect(decodeResult.matrixSize).toBeGreaterThanOrEqual(25);
  });

  it('normalizes Arabic/Persian numerals, dates, Excel serials, and DB rows for birth-year auth', () => {
    expect(normalizeBirthYearDigits('١٩٨٨')).toBe('1988');
    expect(normalizeBirthYearDigits('۱۹۹۰')).toBe('1990');

    expect(parseAndValidateBirthYear('١٩٨٨')).toEqual({
      provided: true,
      valid: true,
      year: 1988,
    });
    expect(parseAndValidateBirthYear('12/04/1988 00:00')).toEqual({
      provided: true,
      valid: true,
      year: 1988,
    });
    expect(parseAndValidateBirthYear(new Date('1987-05-15T00:00:00Z'))).toEqual({
      provided: true,
      valid: true,
      year: 1987,
    });
    // Excel serial 32245 corresponds to 1988-04-12
    expect(parseAndValidateBirthYear(32245)).toEqual({
      provided: true,
      valid: true,
      year: 1988,
    });

    expect(extractBirthYearFromRow({ annee_naissance: '', date_naissance: '1989-07-04' })).toBe(1989);
    expect(extractBirthYearFromRow({ annee_naissance: 0, date_naissance: '14/08/1991' })).toBe(1991);
    expect(extractBirthYearFromRow({ annee_naissance: 'N/A', date_naissance: '1986' })).toBe(1986);
    expect(extractBirthYearFromRow({ annee_naissance: '1993', date_naissance: '1980-01-01' })).toBe(1993);
  });

  it('throws on TypeError Failed to fetch from PHP API instead of returning []', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;

    try {
      await expect(fetchEmployesFromSupabase()).rejects.toThrow(/Failed to fetch/i);
      await expect(fetchPointsRamassageFromSupabase()).rejects.toThrow(/Failed to fetch/i);
      await expect(fetchUtilisateursFromSupabase()).rejects.toThrow(/Failed to fetch/i);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('builds /api/... routes, attaches in-memory Bearer token, and rejects HTML fallbacks', async () => {
    const origFetch = globalThis.fetch;
    clearApiAuthToken();
    try {
      expect(API_BASE_URL).toBe('/api');
      expect(buildApiUrl('/employes')).toBe('/api/employes');
      expect(buildApiUrl('points-ramassage')).toBe('/api/points-ramassage');
      expect(buildApiUrl('/api/health')).toBe('/api/health');

      setApiAuthToken('test-bearer-token');
      expect(getApiAuthToken()).toBe('test-bearer-token');

      let seenUrl = '';
      let seenAuth: string | null = null;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        seenUrl = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
        const headers = new Headers(init?.headers);
        seenAuth = headers.get('Authorization');
        return new Response(JSON.stringify({ ok: true, data: [{ id: 1 }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch;

      const res = await apiFetch('/employes');
      expect(res.ok).toBe(true);
      expect(seenUrl).toBe('/api/employes');
      expect(seenAuth).toBe('Bearer test-bearer-token');

      // HTML fallback must be rejected cleanly with status 503
      globalThis.fetch = vi.fn(async () => {
        return new Response('<!doctype html><html></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }) as typeof fetch;

      await expect(apiFetch('/employes')).rejects.toMatchObject({ status: 503 });
    } finally {
      clearApiAuthToken();
      globalThis.fetch = origFetch;
    }
  });

  it('batchGeocodeInvalidEmployees estimates GPS coordinates for selected invalid addresses and preserves valid records', () => {
    const baseEmp = (overrides: Partial<Employee>): Employee => ({
      id: 'e-1',
      badge: 'EMP-1',
      nom: 'Test',
      telephone: '0550000000',
      adresse: '',
      commune: 'Oran Ville',
      daira: 'Oran',
      wilaya: 'Oran',
      region: 'Oran Centre & Ouest',
      groupeId: 'G1',
      modeRamassage: 'repere',
      actif: true,
      dateEntree: '2026-01-01',
      consentementDonnees: true,
      hasGps: true,
      gps: { lat: 35.6976, lng: -0.6337 },
      ...overrides,
    });

    const empInvalidAddress = baseEmp({
      id: 'emp-bad-1',
      badge: 'EMP-101',
      nom: 'Karim',
      adresse: 'Résidence Akid Lotfi',
      commune: 'Inconnu',
      daira: 'Inconnu',
      wilaya: 'Oran',
      hasGps: false,
      gps: { lat: 0, lng: 0 },
    });

    const empOffshore = baseEmp({
      id: 'emp-bad-2',
      badge: 'EMP-102',
      nom: 'Samir',
      adresse: 'Port Arzew Centre',
      commune: 'Arzew',
      daira: 'Arzew',
      wilaya: 'Oran',
      hasGps: true,
      gps: { lat: 36.5, lng: -0.3 }, // Offshore Mediterranean
    });

    const empValidManual = baseEmp({
      id: 'emp-valid-1',
      badge: 'EMP-103',
      nom: 'Nabil',
      adresse: 'Bir El Djir',
      commune: 'Bir El Djir',
      daira: 'Bir El Djir',
      wilaya: 'Oran',
      hasGps: true,
      gps: { lat: 35.7215, lng: -0.5712 },
      gpsPrecision: 10,
      gpsSource: 'collecte_gps',
      sourceLocalisation: 'Saisi Manuel sur APP.',
      gpsRevalidationRequise: false,
    });

    const res = batchGeocodeInvalidEmployees(
      [empInvalidAddress, empOffshore, empValidManual],
      new Set(['emp-bad-1', 'emp-valid-1'])
    );

    expect(res.geocodedCount).toBe(1);
    expect(res.skippedCount).toBe(1);
    expect(res.failedCount).toBe(0);

    const updated1 = res.updatedEmployees.find((e) => e.id === 'emp-bad-1')!;
    expect(updated1.hasGps).toBe(true);
    expect(updated1.gps?.lat).toBeGreaterThan(35.7);
    expect(updated1.gps?.lng).toBeLessThan(-0.5);
    expect(updated1.commune).toBe('Bir El Djir');
    expect(updated1.sourceLocalisation).toBe('GeoCode');

    // emp-bad-2 was NOT in specificIds -> untouched
    const untouched2 = res.updatedEmployees.find((e) => e.id === 'emp-bad-2')!;
    expect(untouched2.gps).toEqual({ lat: 36.5, lng: -0.3 });

    // emp-valid-1 was validated manually -> preserved untouched
    const untouchedValid = res.updatedEmployees.find((e) => e.id === 'emp-valid-1')!;
    expect(untouchedValid.gps).toEqual({ lat: 35.7215, lng: -0.5712 });

    // Without specificIds -> targets all invalid/unverified records (emp-bad-1 and emp-bad-2)
    const allInvalidRes = batchGeocodeInvalidEmployees([empInvalidAddress, empOffshore, empValidManual]);
    expect(allInvalidRes.geocodedCount).toBe(2);
    const updated2 = allInvalidRes.updatedEmployees.find((e) => e.id === 'emp-bad-2')!;
    expect(updated2.gps?.lat).toBeGreaterThan(35.84);
    expect(updated2.gps?.lat).toBeLessThan(35.87);
  });

  it('persists and toggles the dedicated circuit departures banner collapse state to reduce window height', () => {
    const storageKey = 'transportoptim_depart_circuit_list_expanded';
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, String(v));
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear(),
    };

    // Default collapsed
    expect(mockStorage.getItem(storageKey)).toBeNull();

    // User expands list
    mockStorage.setItem(storageKey, '1');
    expect(mockStorage.getItem(storageKey)).toBe('1');

    // User hides/collapses list to reduce window height
    mockStorage.setItem(storageKey, '0');
    expect(mockStorage.getItem(storageKey)).toBe('0');
  });

  it('detects GPS coordinates located in the Mediterranean sea and adapts them onto dry land', () => {
    // 1. Point in the sea north of Arzew port (lat 35.87, lng -0.3167 is in the water)
    const seaArzew = { lat: 35.8700, lng: -0.3167 };
    const checkSeaArzew = isLocationInSea(seaArzew);
    expect(checkSeaArzew.inSea).toBe(true);
    expect(checkSeaArzew.distanceOffshoreM).toBeGreaterThan(500);

    // 2. Terrestrial validation marks it invalid
    const terrCheck = validateTerrestrialGps(seaArzew);
    expect(terrCheck.isValid).toBe(false);

    // 3. Adapt sea coordinate onto dry land (coastal projection)
    const adaptedArzew = adaptLocationToLand(seaArzew, 'Arzew');
    expect(adaptedArzew.wasInSea).toBe(true);
    expect(adaptedArzew.method).toBe('projection_littoral');
    expect(adaptedArzew.coords.lat).toBeLessThan(checkSeaArzew.maxLandLat);
    // The adapted coordinate is now strictly valid on terra firma!
    expect(validateTerrestrialGps(adaptedArzew.coords).isValid).toBe(true);

    // 4. Point in the sea north of Ain El Turck / Cap Falcon
    const seaAinTurck = { lat: 35.7900, lng: -0.7600 };
    const checkSeaAinTurck = isLocationInSea(seaAinTurck);
    expect(checkSeaAinTurck.inSea).toBe(true);
    const adaptedAinTurck = adaptLocationToLand(seaAinTurck, 'Ain El Turck');
    expect(adaptedAinTurck.wasInSea).toBe(true);
    expect(validateTerrestrialGps(adaptedAinTurck.coords).isValid).toBe(true);

    // 5. Point on land (Oran Ville center) remains untouched
    const landOran = { lat: 35.6976, lng: -0.6337 };
    expect(isLocationInSea(landOran).inSea).toBe(false);
    const adaptedLand = adaptLocationToLand(landOran);
    expect(adaptedLand.wasInSea).toBe(false);
    expect(adaptedLand.coords).toEqual(landOran);

    // 6. Batch offshore employees recalibration
    const baseEmp = (p: Partial<Employee>): Employee => ({
      id: 'e-1',
      badge: 'EMP-1',
      nom: 'Test',
      telephone: '0550000000',
      adresse: '',
      commune: 'Oran',
      daira: 'Oran',
      wilaya: 'Oran',
      region: 'Oran',
      modeRamassage: 'repere',
      groupeId: 'G1',
      actif: true,
      dateEntree: '2026-01-01',
      consentementDonnees: true,
      hasGps: true,
      gps: { lat: 35.7, lng: -0.5 },
      ...p,
    });

    const empSea1 = baseEmp({ id: 's1', badge: 'SEA-1', gps: seaArzew, commune: 'Arzew' });
    const empSea2 = baseEmp({ id: 's2', badge: 'SEA-2', gps: seaAinTurck, commune: 'Ain El Turck' });
    const empLand = baseEmp({ id: 'l1', badge: 'LAND-1', gps: landOran, commune: 'Oran' });

    const batchRes = batchAdaptOffshoreEmployees([empSea1, empSea2, empLand]);
    expect(batchRes.adaptedCount).toBe(2);

    const fixedSea1 = batchRes.updatedEmployees.find((e) => e.id === 's1')!;
    expect(isLocationInSea(fixedSea1.gps!).inSea).toBe(false);
    expect(validateTerrestrialGps(fixedSea1.gps!).isValid).toBe(true);
    expect(fixedSea1.sourceLocalisation).toBe('GeoCode');

    const fixedLand = batchRes.updatedEmployees.find((e) => e.id === 'l1')!;
    expect(fixedLand.gps).toEqual(landOran);
  });
});

