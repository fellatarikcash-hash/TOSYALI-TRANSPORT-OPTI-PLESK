-- ============================================================================
-- Migration SQL Complète & Unifiée — TransportOptim (Tosyali Algérie v3.6)
-- Aligne 100 % des tables et colonnes SQL sur les données de l'application.
-- Script 100 % idempotent : exécuter dans le SQL Editor de Supabase.
-- Note : ne modifie ni l'authentification, ni les rôles, ni les politiques RLS
--        existantes sur employes, points_ramassage, lignes et utilisateurs.
-- ============================================================================

-- ============================================================================
-- 1. ENRICHISSEMENT NON DESTRUCTIF DES TABLES EXISTANTES
-- ============================================================================

-- 1a. Table employes (colonnes géographiques, ramassage, précision GPS, année de naissance, versioning)
ALTER TABLE IF EXISTS public.employes
    ADD COLUMN IF NOT EXISTS annee_naissance INTEGER,
    ADD COLUMN IF NOT EXISTS wilaya VARCHAR(60) DEFAULT 'Oran',
    ADD COLUMN IF NOT EXISTS daira VARCHAR(80),
    ADD COLUMN IF NOT EXISTS commune VARCHAR(80),
    ADD COLUMN IF NOT EXISTS region VARCHAR(80) DEFAULT 'Oran Est',
    ADD COLUMN IF NOT EXISTS precision_m NUMERIC(6, 1) DEFAULT 15.0,
    ADD COLUMN IF NOT EXISTS mode_ramassage VARCHAR(30) DEFAULT 'repere',
    ADD COLUMN IF NOT EXISTS repere_id VARCHAR(60),
    ADD COLUMN IF NOT EXISTS bus_habituel VARCHAR(80),
    ADD COLUMN IF NOT EXISTS gps_source VARCHAR(50) DEFAULT 'import',
    ADD COLUMN IF NOT EXISTS source_localisation VARCHAR(50) DEFAULT 'Dossier',
    ADD COLUMN IF NOT EXISTS gps_niveau VARCHAR(30) DEFAULT 'aucun',
    ADD COLUMN IF NOT EXISTS gps_revalidation_requise BOOLEAN DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS gps_revalide_le TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS gps_revalide_par VARCHAR(100),
    ADD COLUMN IF NOT EXISTS consentement BOOLEAN DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS version INTEGER DEFAULT 1;

-- 1b. Table points_ramassage (repères / arrêts de ramassage)
ALTER TABLE IF EXISTS public.points_ramassage
    ADD COLUMN IF NOT EXISTS adresse TEXT,
    ADD COLUMN IF NOT EXISTS wilaya VARCHAR(60) DEFAULT 'Oran',
    ADD COLUMN IF NOT EXISTS daira VARCHAR(80),
    ADD COLUMN IF NOT EXISTS commune VARCHAR(80),
    ADD COLUMN IF NOT EXISTS region VARCHAR(80) DEFAULT 'Oran Est',
    ADD COLUMN IF NOT EXISTS rayon_marche_m INTEGER DEFAULT 700,
    ADD COLUMN IF NOT EXISTS type VARCHAR(40) DEFAULT 'arret_bus',
    ADD COLUMN IF NOT EXISTS capacite INTEGER DEFAULT 50,
    ADD COLUMN IF NOT EXISTS voie_securisee BOOLEAN DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS verrouille BOOLEAN DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS actif BOOLEAN DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS origine VARCHAR(30) DEFAULT 'manuel',
    ADD COLUMN IF NOT EXISTS statut VARCHAR(30) DEFAULT 'valide',
    ADD COLUMN IF NOT EXISTS localisation_auto BOOLEAN DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS est_permanent BOOLEAN DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS est_depart_circuit BOOLEAN DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS version INTEGER DEFAULT 1;

-- 1c. Table lignes (miroir rétrocompatible des lignes calculées)
ALTER TABLE IF EXISTS public.lignes
    ADD COLUMN IF NOT EXISTS scenario_id TEXT,
    ADD COLUMN IF NOT EXISTS tranche VARCHAR(30) DEFAULT 'JOUR',
    ADD COLUMN IF NOT EXISTS sens VARCHAR(30) DEFAULT 'aller',
    ADD COLUMN IF NOT EXISTS duree_min INTEGER,
    ADD COLUMN IF NOT EXISTS passagers_total INTEGER,
    ADD COLUMN IF NOT EXISTS heure_depart VARCHAR(10),
    ADD COLUMN IF NOT EXISTS heure_arrivee VARCHAR(10) DEFAULT '07:45',
    ADD COLUMN IF NOT EXISTS taux_remplissage_pct NUMERIC(5, 2);

-- ============================================================================
-- 2. CRÉATION DES TABLES APPLICATIVES MANQUANTES
-- ============================================================================

-- 2a. Table vehicules (Parc Véhicules — VehiclesPage & moteur d'optimisation)
CREATE TABLE IF NOT EXISTS public.vehicules (
    id TEXT PRIMARY KEY,
    numero_bus TEXT NOT NULL,
    nom TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'bus_29',
    capacite INTEGER NOT NULL DEFAULT 29,
    nombre_disponible INTEGER NOT NULL DEFAULT 1,
    couleur TEXT NOT NULL DEFAULT '#2563EB',
    immatriculation TEXT,
    statut TEXT NOT NULL DEFAULT 'disponible',
    prestataire TEXT DEFAULT 'Transport Tosyali Interne',
    cout_km_dzd NUMERIC(10, 2) DEFAULT 85.0,
    cout_fixe_jour_dzd NUMERIC(10, 2) DEFAULT 2000.0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_vehicules_statut
    ON public.vehicules (statut, capacite DESC);

-- 2b. Table scenarios_optimisation (Scénarios d'optimisation & pondérations)
CREATE TABLE IF NOT EXISTS public.scenarios_optimisation (
    id TEXT PRIMARY KEY,
    nom TEXT NOT NULL,
    strategie TEXT NOT NULL DEFAULT 'minimiser_bus',
    tranche TEXT DEFAULT 'JOUR',
    sens TEXT DEFAULT 'aller',
    date_application TEXT,
    statut TEXT NOT NULL DEFAULT 'brouillon',
    parametres JSONB NOT NULL DEFAULT '{}'::jsonb,
    indicateurs JSONB NOT NULL DEFAULT '{}'::jsonb,
    instantan_planning JSONB NOT NULL DEFAULT '{}'::jsonb,
    version INTEGER NOT NULL DEFAULT 1,
    cree_par TEXT,
    cree_le TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    modifie_le TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scenarios_optimisation_modifie_le
    ON public.scenarios_optimisation (modifie_le DESC);
CREATE INDEX IF NOT EXISTS idx_scenarios_optimisation_tranche
    ON public.scenarios_optimisation (tranche);

-- 2c. Table lignes_optimisees (Circuits détaillés rattachés à un scénario)
CREATE TABLE IF NOT EXISTS public.lignes_optimisees (
    id TEXT PRIMARY KEY,
    scenario_id TEXT NOT NULL REFERENCES public.scenarios_optimisation(id) ON DELETE CASCADE,
    shift TEXT NOT NULL DEFAULT 'JOUR',
    numero INTEGER NOT NULL DEFAULT 1,
    nom TEXT,
    vehicule_id TEXT,
    nom_vehicule TEXT,
    type_vehicule TEXT,
    capacite_max INTEGER DEFAULT 29,
    sens TEXT DEFAULT 'aller',
    heure_depart TEXT,
    heure_arrivee_site TEXT,
    passagers_total INTEGER DEFAULT 0,
    couleur_trace TEXT,
    arrets JSONB NOT NULL DEFAULT '[]'::jsonb,
    polyline_coords JSONB NOT NULL DEFAULT '[]'::jsonb,
    distance_km NUMERIC(10, 2) NOT NULL DEFAULT 0,
    duree_min INTEGER NOT NULL DEFAULT 0,
    taux_remplissage NUMERIC(6, 2) NOT NULL DEFAULT 0,
    cout_dzd NUMERIC(12, 2) NOT NULL DEFAULT 0,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_lignes_optimisees_scenario_id
    ON public.lignes_optimisees (scenario_id, numero);

-- 2d. Table non_ramasses (Employés non couverts par un scénario)
CREATE TABLE IF NOT EXISTS public.non_ramasses (
    id TEXT PRIMARY KEY,
    scenario_id TEXT NOT NULL REFERENCES public.scenarios_optimisation(id) ON DELETE CASCADE,
    employee_id TEXT,
    matricule TEXT NOT NULL,
    nom TEXT,
    groupe TEXT,
    shift TEXT NOT NULL DEFAULT 'JOUR',
    adresse TEXT,
    commune TEXT,
    daira TEXT,
    wilaya TEXT,
    repere_id TEXT NOT NULL DEFAULT '',
    motif TEXT NOT NULL,
    action_suggeree TEXT,
    gps JSONB
);

-- Normalisation et déduplication idempotente sur la clé métier (scenario_id, matricule, shift, motif, repere_id)
ALTER TABLE IF EXISTS public.non_ramasses
    ALTER COLUMN shift SET DEFAULT 'JOUR',
    ALTER COLUMN repere_id SET DEFAULT '';

UPDATE public.non_ramasses
SET shift = 'JOUR'
WHERE shift IS NULL OR BTRIM(shift) = '';

UPDATE public.non_ramasses
SET repere_id = ''
WHERE repere_id IS NULL;

ALTER TABLE public.non_ramasses
    ALTER COLUMN shift SET NOT NULL,
    ALTER COLUMN repere_id SET NOT NULL;

DELETE FROM public.non_ramasses a
USING public.non_ramasses b
WHERE a.ctid < b.ctid
  AND a.scenario_id = b.scenario_id
  AND a.matricule = b.matricule
  AND a.shift = b.shift
  AND a.motif = b.motif
  AND a.repere_id = b.repere_id;

CREATE INDEX IF NOT EXISTS idx_non_ramasses_scenario_id
    ON public.non_ramasses (scenario_id);
CREATE INDEX IF NOT EXISTS idx_non_ramasses_matricule
    ON public.non_ramasses (matricule);
CREATE UNIQUE INDEX IF NOT EXISTS idx_non_ramasses_business_key
    ON public.non_ramasses (scenario_id, matricule, shift, motif, repere_id);

CREATE OR REPLACE FUNCTION public.upsert_scenario_non_ramasses(
    p_scenario_id TEXT,
    p_rows JSONB DEFAULT '[]'::jsonb
)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_count INTEGER := 0;
BEGIN
    IF p_scenario_id IS NULL OR BTRIM(p_scenario_id) = '' THEN
        RAISE EXCEPTION 'p_scenario_id ne peut pas être vide';
    END IF;

    DELETE FROM public.non_ramasses
    WHERE scenario_id = p_scenario_id;

    IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
        RETURN 0;
    END IF;

    DELETE FROM public.non_ramasses nr
    USING (
        SELECT DISTINCT NULLIF(BTRIM(r.id), '') AS id
        FROM jsonb_to_recordset(p_rows) AS r(id TEXT)
        WHERE r.id IS NOT NULL AND BTRIM(r.id) <> ''
    ) incoming_ids
    WHERE nr.id = incoming_ids.id;

    WITH dedup AS (
        SELECT DISTINCT ON (
            COALESCE(NULLIF(BTRIM(r.matricule), ''), 'INCONNU'),
            COALESCE(NULLIF(UPPER(BTRIM(r.shift)), ''), 'JOUR'),
            COALESCE(NULLIF(BTRIM(r.motif), ''), 'capacite'),
            COALESCE(BTRIM(r.repere_id), '')
        )
            COALESCE(
                NULLIF(BTRIM(r.id), ''),
                p_scenario_id || '::NR::' ||
                COALESCE(NULLIF(UPPER(BTRIM(r.shift)), ''), 'JOUR') || '::' ||
                COALESCE(NULLIF(BTRIM(r.matricule), ''), 'INCONNU') || '::' ||
                COALESCE(NULLIF(BTRIM(r.motif), ''), 'capacite') || '::' ||
                COALESCE(BTRIM(r.repere_id), '')
            ) AS id,
            p_scenario_id AS scenario_id,
            r.employee_id,
            COALESCE(NULLIF(BTRIM(r.matricule), ''), 'INCONNU') AS matricule,
            r.nom,
            r.groupe,
            COALESCE(NULLIF(UPPER(BTRIM(r.shift)), ''), 'JOUR') AS shift,
            r.adresse,
            r.commune,
            r.daira,
            r.wilaya,
            COALESCE(BTRIM(r.repere_id), '') AS repere_id,
            COALESCE(NULLIF(BTRIM(r.motif), ''), 'capacite') AS motif,
            r.action_suggeree,
            r.gps
        FROM jsonb_to_recordset(p_rows) AS r(
            id TEXT,
            scenario_id TEXT,
            employee_id TEXT,
            matricule TEXT,
            nom TEXT,
            groupe TEXT,
            shift TEXT,
            adresse TEXT,
            commune TEXT,
            daira TEXT,
            wilaya TEXT,
            repere_id TEXT,
            motif TEXT,
            action_suggeree TEXT,
            gps JSONB
        )
        ORDER BY
            COALESCE(NULLIF(BTRIM(r.matricule), ''), 'INCONNU'),
            COALESCE(NULLIF(UPPER(BTRIM(r.shift)), ''), 'JOUR'),
            COALESCE(NULLIF(BTRIM(r.motif), ''), 'capacite'),
            COALESCE(BTRIM(r.repere_id), '')
    ),
    upserted AS (
        INSERT INTO public.non_ramasses (
            id, scenario_id, employee_id, matricule, nom, groupe, shift,
            adresse, commune, daira, wilaya, repere_id, motif, action_suggeree, gps
        )
        SELECT
            id, scenario_id, employee_id, matricule, nom, groupe, shift,
            adresse, commune, daira, wilaya, repere_id, motif, action_suggeree, gps
        FROM dedup
        ON CONFLICT (scenario_id, matricule, shift, motif, repere_id) DO UPDATE SET
            employee_id = COALESCE(EXCLUDED.employee_id, public.non_ramasses.employee_id),
            nom = COALESCE(EXCLUDED.nom, public.non_ramasses.nom),
            groupe = COALESCE(EXCLUDED.groupe, public.non_ramasses.groupe),
            adresse = COALESCE(EXCLUDED.adresse, public.non_ramasses.adresse),
            commune = COALESCE(EXCLUDED.commune, public.non_ramasses.commune),
            daira = COALESCE(EXCLUDED.daira, public.non_ramasses.daira),
            wilaya = COALESCE(EXCLUDED.wilaya, public.non_ramasses.wilaya),
            action_suggeree = COALESCE(EXCLUDED.action_suggeree, public.non_ramasses.action_suggeree),
            gps = COALESCE(EXCLUDED.gps, public.non_ramasses.gps)
        RETURNING 1
    )
    SELECT COUNT(*)::INTEGER INTO v_count FROM upserted;

    RETURN COALESCE(v_count, 0);
END;
$$;

-- 2e. Table projections_mensuelles (Projections 30 jours — ProjectionPage)
CREATE TABLE IF NOT EXISTS public.projections_mensuelles (
    id TEXT PRIMARY KEY,
    mois TEXT NOT NULL,
    scenario_source_id TEXT,
    parametres JSONB NOT NULL DEFAULT '{}'::jsonb,
    synthese JSONB NOT NULL DEFAULT '{}'::jsonb,
    detail_jours JSONB NOT NULL DEFAULT '[]'::jsonb,
    version INTEGER NOT NULL DEFAULT 1,
    cree_par TEXT,
    cree_le TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    modifie_le TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_projections_mensuelles_mois
    ON public.projections_mensuelles (mois DESC, cree_le DESC);

-- 2f. Table planning_absences (Absences planifiées — PlanningPage)
CREATE TABLE IF NOT EXISTS public.planning_absences (
    id TEXT PRIMARY KEY,
    employee_id TEXT NOT NULL,
    matricule TEXT,
    date_debut TEXT NOT NULL,
    date_fin TEXT NOT NULL,
    motif TEXT NOT NULL DEFAULT 'conges',
    version INTEGER NOT NULL DEFAULT 1,
    cree_par TEXT,
    cree_le TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    modifie_le TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_planning_absences_employee
    ON public.planning_absences (employee_id, date_debut);

-- 2g. Table propositions_position (Collecte GPS terrain & validation — EF-91 à EF-94)
CREATE TABLE IF NOT EXISTS public.propositions_position (
    id TEXT PRIMARY KEY,
    employee_id TEXT NOT NULL,
    badge TEXT NOT NULL,
    nom TEXT NOT NULL,
    ancienne_lat NUMERIC(10, 6),
    ancienne_lng NUMERIC(10, 6),
    nouvelle_lat NUMERIC(10, 6) NOT NULL,
    nouvelle_lng NUMERIC(10, 6) NOT NULL,
    precision_m NUMERIC(8, 2) DEFAULT 15,
    distance_km NUMERIC(8, 2) DEFAULT 0,
    changement_important BOOLEAN NOT NULL DEFAULT FALSE,
    statut TEXT NOT NULL DEFAULT 'a_valider',
    date_proposition TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    date_decision TIMESTAMPTZ,
    decideur TEXT,
    motif_rejet TEXT
);

CREATE INDEX IF NOT EXISTS idx_propositions_position_statut
    ON public.propositions_position (statut, date_proposition DESC);

-- 2h. Table audit_log (Journal d'audit système — EF-14)
CREATE TABLE IF NOT EXISTS public.audit_log (
    id TEXT PRIMARY KEY,
    timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    utilisateur TEXT NOT NULL,
    role TEXT NOT NULL,
    action TEXT NOT NULL,
    objet TEXT NOT NULL,
    details TEXT
);

CREATE INDEX IF NOT EXISTS idx_audit_log_timestamp
    ON public.audit_log (timestamp DESC);

-- 2i. Table parametres_application (Paramètres optimisation, pondérations, config GPS)
CREATE TABLE IF NOT EXISTS public.parametres_application (
    cle TEXT PRIMARY KEY,
    valeur JSONB NOT NULL DEFAULT '{}'::jsonb,
    modifie_par TEXT,
    modifie_le TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2j. Table centres_administratifs (Référentiel GPS des chefs-lieux — GpsQualityAnalysisPage)
CREATE TABLE IF NOT EXISTS public.centres_administratifs (
    id SERIAL PRIMARY KEY,
    type_centre VARCHAR(20) NOT NULL,
    nom VARCHAR(100) NOT NULL,
    wilaya VARCHAR(100) NOT NULL,
    latitude DECIMAL(10, 6) NOT NULL,
    longitude DECIMAL(10, 6) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_centres_administratifs_type_nom
    ON public.centres_administratifs (type_centre, nom);

-- ============================================================================
-- 3. DROITS D'ACCÈS POSTGREST & POLITIQUES RLS ALIGNÉES SUR LES TABLES CORE
--    (employes, points_ramassage) — sans toucher à utilisateurs ni à l'auth.
-- ============================================================================

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.vehicules,
    public.scenarios_optimisation,
    public.lignes_optimisees,
    public.non_ramasses,
    public.projections_mensuelles,
    public.planning_absences,
    public.propositions_position,
    public.audit_log,
    public.parametres_application,
    public.centres_administratifs
TO anon, authenticated, service_role;

GRANT USAGE, SELECT ON SEQUENCE public.centres_administratifs_id_seq
TO anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    public.upsert_scenario_non_ramasses(TEXT, JSONB)
TO anon, authenticated, service_role;

ALTER TABLE public.vehicules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scenarios_optimisation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lignes_optimisees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.non_ramasses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projections_mensuelles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.planning_absences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.propositions_position ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parametres_application ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.centres_administratifs ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'vehicules',
        'scenarios_optimisation',
        'lignes_optimisees',
        'non_ramasses',
        'projections_mensuelles',
        'planning_absences',
        'propositions_position',
        'audit_log',
        'parametres_application',
        'centres_administratifs'
    ]
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_select_all', tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_insert_all', tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_update_all', tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_delete_all', tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_write_all', tbl);

        EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT USING (true)', tbl || '_select_all', tbl);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT WITH CHECK (true)', tbl || '_insert_all', tbl);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE USING (true) WITH CHECK (true)', tbl || '_update_all', tbl);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE USING (true)', tbl || '_delete_all', tbl);
    END LOOP;
END
$$;

-- ============================================================================
-- 4. RÉFÉRENTIEL DES SHIFTS & NORMALISATION DES DONNÉES (MATIN = JOUR : 08h–16h)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.referentiel_shifts (
    code TEXT PRIMARY KEY,
    libelle TEXT NOT NULL,
    alias_equivalents TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
    heure_debut TEXT,
    heure_fin TEXT,
    heure_releve TEXT,
    description TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.referentiel_shifts (code, libelle, alias_equivalents, heure_debut, heure_fin, heure_releve, description)
VALUES
    ('JOUR', 'JOUR / MATIN', ARRAY['JOUR', 'MATIN', 'MATINEE', 'MAT', 'J', 'P1', '08:00-16:00', '8h-16h', '07:45'], '08:00', '16:00', '07:45', 'Poste Jour / Matin : planning 08h à 16h (arrivée bus à 07:45)'),
    ('SOIR', 'SOIR', ARRAY['SOIR', 'SOIREE', 'S', 'P2', '16:00-00:00', '16h-00h', '15:45'], '16:00', '00:00', '15:45', 'Poste Soir : planning 16h à 00h (arrivée bus à 15:45)'),
    ('NUIT', 'NUIT', ARRAY['NUIT', 'NOCTURNE', 'N', 'P3', '00:00-08:00', '00h-08h', '23:45'], '00:00', '08:00', '23:45', 'Poste Nuit : planning 00h à 08h (arrivée bus à 23:45)'),
    ('ADM', 'ADM (5x2)', ARRAY['ADM', 'ADMIN', 'ADMINISTRATION', '5x2'], '08:00', '16:00', '07:45', 'Administration 5x2 : Dimanche à Jeudi, 08h à 16h (arrivée bus à 07:45)'),
    ('REPOS', 'REPOS', ARRAY['REPOS', 'REP', 'R', 'OFF', 'RECUP', 'RECUPERATION'], NULL, NULL, NULL, 'Jour de repos ou récupération')
ON CONFLICT (code) DO UPDATE SET
    libelle = EXCLUDED.libelle,
    alias_equivalents = EXCLUDED.alias_equivalents,
    heure_debut = EXCLUDED.heure_debut,
    heure_fin = EXCLUDED.heure_fin,
    heure_releve = EXCLUDED.heure_releve,
    description = EXCLUDED.description,
    updated_at = NOW();

GRANT SELECT ON TABLE public.referentiel_shifts TO anon, authenticated, service_role;
ALTER TABLE public.referentiel_shifts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "referentiel_shifts_select_all" ON public.referentiel_shifts;
CREATE POLICY "referentiel_shifts_select_all" ON public.referentiel_shifts FOR SELECT USING (true);

CREATE OR REPLACE FUNCTION public.normaliser_code_shift(p_val TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
    v_clean TEXT;
BEGIN
    v_clean := UPPER(BTRIM(COALESCE(p_val, '')));
    v_clean := REPLACE(REPLACE(REPLACE(v_clean, 'É', 'E'), 'È', 'E'), 'À', 'A');
    v_clean := REGEXP_REPLACE(v_clean, '[_/\\()\-–—]+', ' ', 'g');
    v_clean := REGEXP_REPLACE(v_clean, '\s+', ' ', 'g');
    v_clean := BTRIM(v_clean);

    IF v_clean = '' THEN
        RETURN NULL;
    END IF;

    IF v_clean IN (
        'JOUR', 'J', 'JOURNEE', 'MATIN', 'MATINEE', 'MAT',
        'JOUR MATIN', 'MATIN JOUR', 'POSTE JOUR', 'POSTE MATIN',
        'SHIFT JOUR', 'SHIFT MATIN', 'DAY', 'MORNING', 'P1',
        '07:45', '08:00', '8:00', '8H', '08H', '08H00',
        '8H 16H', '08H 16H', '8H A 16H', '08H A 16H',
        '08:00 16:00', '8:00 16:00', '08:00 A 16:00', '08H00 16H00', '07:45 15:45'
    ) OR v_clean ~ '^(POSTE |SHIFT )?(JOUR |MATIN |MATINEE )?0?8(H|H00|:00)?\s*(A|AU)?\s*16(H|H00|:00)?$' THEN
        RETURN 'JOUR';
    END IF;

    IF v_clean IN (
        'SOIR', 'S', 'SOIREE', 'APRES MIDI', 'APM', 'POSTE SOIR', 'SHIFT SOIR',
        'EVENING', 'AFTERNOON', 'P2', '15:45', '16:00', '16H',
        '16H 00H', '16H A 00H', '16H 24H', '16:00 00:00', '16:00 24:00', '15:45 23:45'
    ) OR v_clean ~ '^(POSTE |SHIFT )?(SOIR |SOIREE )?16(H|H00|:00)?\s*(A|AU)?\s*(00|24|0)(H|H00|:00)?$' THEN
        RETURN 'SOIR';
    END IF;

    IF v_clean IN (
        'NUIT', 'N', 'NOCTURNE', 'POSTE NUIT', 'SHIFT NUIT', 'NIGHT', 'P3',
        '23:45', '00:00', '00H', '00H 08H', '00H A 08H', '00:00 08:00', '23:45 07:45'
    ) OR v_clean ~ '^(POSTE |SHIFT )?(NUIT |NOCTURNE )?0?0(H|H00|:00)?\s*(A|AU)?\s*0?8(H|H00|:00)?$' THEN
        RETURN 'NUIT';
    END IF;

    IF v_clean IN ('REPOS', 'R', 'REP', 'OFF', 'REST', 'RECUP', 'RECUPERATION', 'WEEKEND', 'WE') THEN
        RETURN 'REPOS';
    END IF;

    IF v_clean IN ('ADM', 'ADMIN', 'ADMINISTRATION', 'ADMINISTRATIF') THEN
        RETURN 'ADM';
    END IF;

    RETURN UPPER(BTRIM(p_val));
END;
$$;

GRANT EXECUTE ON FUNCTION public.normaliser_code_shift(TEXT) TO anon, authenticated, service_role;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'scenarios_optimisation') THEN
        UPDATE public.scenarios_optimisation
        SET tranche = public.normaliser_code_shift(tranche)
        WHERE tranche IS NOT NULL
          AND public.normaliser_code_shift(tranche) IN ('JOUR', 'SOIR', 'NUIT', 'REPOS')
          AND tranche IS DISTINCT FROM public.normaliser_code_shift(tranche);
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'lignes_optimisees') THEN
        UPDATE public.lignes_optimisees
        SET shift = public.normaliser_code_shift(shift)
        WHERE shift IS NOT NULL
          AND public.normaliser_code_shift(shift) IN ('JOUR', 'SOIR', 'NUIT', 'REPOS')
          AND shift IS DISTINCT FROM public.normaliser_code_shift(shift);
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'lignes') THEN
        UPDATE public.lignes
        SET tranche = public.normaliser_code_shift(tranche)
        WHERE tranche IS NOT NULL
          AND public.normaliser_code_shift(tranche) IN ('JOUR', 'SOIR', 'NUIT', 'REPOS')
          AND tranche IS DISTINCT FROM public.normaliser_code_shift(tranche);

        UPDATE public.lignes
        SET heure_arrivee = CASE public.normaliser_code_shift(tranche)
            WHEN 'SOIR' THEN '15:45'
            WHEN 'NUIT' THEN '23:45'
            ELSE '07:45'
        END
        WHERE heure_arrivee IS NULL OR BTRIM(heure_arrivee) = '';
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'non_ramasses') THEN
        DELETE FROM public.non_ramasses legacy
        USING public.non_ramasses canonical
        WHERE public.normaliser_code_shift(legacy.shift) = 'JOUR'
          AND legacy.shift IS DISTINCT FROM 'JOUR'
          AND canonical.scenario_id = legacy.scenario_id
          AND canonical.matricule = legacy.matricule
          AND canonical.shift = 'JOUR'
          AND canonical.motif = legacy.motif
          AND canonical.repere_id = legacy.repere_id;

        UPDATE public.non_ramasses
        SET shift = public.normaliser_code_shift(shift)
        WHERE shift IS NOT NULL
          AND public.normaliser_code_shift(shift) IN ('JOUR', 'SOIR', 'NUIT', 'REPOS')
          AND shift IS DISTINCT FROM public.normaliser_code_shift(shift);
    END IF;
END
$$;

-- ============================================================================
-- 5. SUPABASE REALTIME & RECHARGEMENT DU CACHE POSTGREST
-- ============================================================================

DO $$
DECLARE
    rt_tbl TEXT;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        FOREACH rt_tbl IN ARRAY ARRAY['scenarios_optimisation', 'vehicules', 'propositions_position']
        LOOP
            BEGIN
                EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', rt_tbl);
            EXCEPTION
                WHEN duplicate_object THEN NULL;
            END;
        END LOOP;
    END IF;
END
$$;

NOTIFY pgrst, 'reload schema';
