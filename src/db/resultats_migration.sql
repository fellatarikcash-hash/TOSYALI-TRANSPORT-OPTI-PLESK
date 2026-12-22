-- ============================================================================
-- Migration SQL Supabase : Persistance des Résultats d'Optimisation & Planning
-- TransportOptim — Tosyali Algérie (v3.6)
-- Script 100 % idempotent : à exécuter dans le SQL Editor de Supabase.
-- Note : ne modifie ni l'authentification, ni les rôles, ni les politiques RLS
--        des tables existantes (employes, points_ramassage, utilisateurs).
-- ============================================================================

-- 1. Table scenarios_optimisation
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

-- 2. Table lignes_optimisees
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

-- 3. Table non_ramasses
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

-- Fonction RPC transactionnelle d'upsert idempotent des non_ramasses d'un scénario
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

-- 4. Table projections_mensuelles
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

-- 5. Table planning_absences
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

-- 6. Colonnes de suivi de version / horodatage (non destructives) pour la détection de conflits
ALTER TABLE IF EXISTS public.employes
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS version INTEGER DEFAULT 1,
    ADD COLUMN IF NOT EXISTS source_localisation TEXT DEFAULT 'Dossier';

ALTER TABLE IF EXISTS public.points_ramassage
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS version INTEGER DEFAULT 1;

-- 7. Droits d'accès PostgREST & activation RLS alignés sur les tables existantes (employes, points_ramassage)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.scenarios_optimisation,
    public.lignes_optimisees,
    public.non_ramasses,
    public.projections_mensuelles,
    public.planning_absences
TO anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    public.upsert_scenario_non_ramasses(TEXT, JSONB)
TO anon, authenticated, service_role;

ALTER TABLE public.scenarios_optimisation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lignes_optimisees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.non_ramasses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projections_mensuelles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.planning_absences ENABLE ROW LEVEL SECURITY;

-- scenarios_optimisation
DROP POLICY IF EXISTS "scenarios_optimisation_select_all" ON public.scenarios_optimisation;
DROP POLICY IF EXISTS "scenarios_optimisation_write_all" ON public.scenarios_optimisation;
DROP POLICY IF EXISTS "scenarios_optimisation_insert_all" ON public.scenarios_optimisation;
DROP POLICY IF EXISTS "scenarios_optimisation_update_all" ON public.scenarios_optimisation;
DROP POLICY IF EXISTS "scenarios_optimisation_delete_all" ON public.scenarios_optimisation;
CREATE POLICY "scenarios_optimisation_select_all" ON public.scenarios_optimisation FOR SELECT USING (true);
CREATE POLICY "scenarios_optimisation_insert_all" ON public.scenarios_optimisation FOR INSERT WITH CHECK (true);
CREATE POLICY "scenarios_optimisation_update_all" ON public.scenarios_optimisation FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "scenarios_optimisation_delete_all" ON public.scenarios_optimisation FOR DELETE USING (true);

-- lignes_optimisees
DROP POLICY IF EXISTS "lignes_optimisees_select_all" ON public.lignes_optimisees;
DROP POLICY IF EXISTS "lignes_optimisees_write_all" ON public.lignes_optimisees;
DROP POLICY IF EXISTS "lignes_optimisees_insert_all" ON public.lignes_optimisees;
DROP POLICY IF EXISTS "lignes_optimisees_update_all" ON public.lignes_optimisees;
DROP POLICY IF EXISTS "lignes_optimisees_delete_all" ON public.lignes_optimisees;
CREATE POLICY "lignes_optimisees_select_all" ON public.lignes_optimisees FOR SELECT USING (true);
CREATE POLICY "lignes_optimisees_insert_all" ON public.lignes_optimisees FOR INSERT WITH CHECK (true);
CREATE POLICY "lignes_optimisees_update_all" ON public.lignes_optimisees FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "lignes_optimisees_delete_all" ON public.lignes_optimisees FOR DELETE USING (true);

-- non_ramasses
DROP POLICY IF EXISTS "non_ramasses_select_all" ON public.non_ramasses;
DROP POLICY IF EXISTS "non_ramasses_write_all" ON public.non_ramasses;
DROP POLICY IF EXISTS "non_ramasses_insert_all" ON public.non_ramasses;
DROP POLICY IF EXISTS "non_ramasses_update_all" ON public.non_ramasses;
DROP POLICY IF EXISTS "non_ramasses_delete_all" ON public.non_ramasses;
CREATE POLICY "non_ramasses_select_all" ON public.non_ramasses FOR SELECT USING (true);
CREATE POLICY "non_ramasses_insert_all" ON public.non_ramasses FOR INSERT WITH CHECK (true);
CREATE POLICY "non_ramasses_update_all" ON public.non_ramasses FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "non_ramasses_delete_all" ON public.non_ramasses FOR DELETE USING (true);

-- projections_mensuelles
DROP POLICY IF EXISTS "projections_mensuelles_select_all" ON public.projections_mensuelles;
DROP POLICY IF EXISTS "projections_mensuelles_write_all" ON public.projections_mensuelles;
DROP POLICY IF EXISTS "projections_mensuelles_insert_all" ON public.projections_mensuelles;
DROP POLICY IF EXISTS "projections_mensuelles_update_all" ON public.projections_mensuelles;
DROP POLICY IF EXISTS "projections_mensuelles_delete_all" ON public.projections_mensuelles;
CREATE POLICY "projections_mensuelles_select_all" ON public.projections_mensuelles FOR SELECT USING (true);
CREATE POLICY "projections_mensuelles_insert_all" ON public.projections_mensuelles FOR INSERT WITH CHECK (true);
CREATE POLICY "projections_mensuelles_update_all" ON public.projections_mensuelles FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "projections_mensuelles_delete_all" ON public.projections_mensuelles FOR DELETE USING (true);

-- planning_absences
DROP POLICY IF EXISTS "planning_absences_select_all" ON public.planning_absences;
DROP POLICY IF EXISTS "planning_absences_write_all" ON public.planning_absences;
DROP POLICY IF EXISTS "planning_absences_insert_all" ON public.planning_absences;
DROP POLICY IF EXISTS "planning_absences_update_all" ON public.planning_absences;
DROP POLICY IF EXISTS "planning_absences_delete_all" ON public.planning_absences;
CREATE POLICY "planning_absences_select_all" ON public.planning_absences FOR SELECT USING (true);
CREATE POLICY "planning_absences_insert_all" ON public.planning_absences FOR INSERT WITH CHECK (true);
CREATE POLICY "planning_absences_update_all" ON public.planning_absences FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "planning_absences_delete_all" ON public.planning_absences FOR DELETE USING (true);

-- 8. Référentiel des shifts & normalisation des données (MATIN = JOUR : 08h–16h)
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
    UPDATE public.scenarios_optimisation
    SET tranche = public.normaliser_code_shift(tranche)
    WHERE tranche IS NOT NULL
      AND public.normaliser_code_shift(tranche) IN ('JOUR', 'SOIR', 'NUIT', 'REPOS')
      AND tranche IS DISTINCT FROM public.normaliser_code_shift(tranche);

    UPDATE public.lignes_optimisees
    SET shift = public.normaliser_code_shift(shift)
    WHERE shift IS NOT NULL
      AND public.normaliser_code_shift(shift) IN ('JOUR', 'SOIR', 'NUIT', 'REPOS')
      AND shift IS DISTINCT FROM public.normaliser_code_shift(shift);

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
END
$$;

-- 9. Activation Supabase Realtime sur scenarios_optimisation (idempotent)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.scenarios_optimisation;
        EXCEPTION
            WHEN duplicate_object THEN NULL;
        END;
    END IF;
END
$$;

-- 10. Rechargement immédiat du cache de schéma PostgREST
NOTIFY pgrst, 'reload schema';
