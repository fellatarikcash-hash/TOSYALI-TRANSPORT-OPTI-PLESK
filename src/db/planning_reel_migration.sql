-- ============================================================================
-- Migration SQL Supabase : Analyse selon Planning Réel & Circuit Réel
-- TransportOptim — Tosyali Algérie (v3.7)
-- Script 100 % idempotent : à exécuter dans le SQL Editor de Supabase
-- APRÈS src/db/schema_complet_migration.sql (ou src/db/resultats_migration.sql).
-- Note : ne modifie ni l'authentification, ni les rôles, ni les politiques RLS
--        des tables existantes (employes, points_ramassage, utilisateurs, etc.).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 0. Fonction trigger générique de gestion version + updated_at (idempotente)
CREATE OR REPLACE FUNCTION public.transportoptim_bump_version_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    NEW.updated_at := NOW();
    IF TG_OP = 'UPDATE' THEN
        NEW.version := COALESCE(OLD.version, 1) + 1;
    ELSIF NEW.version IS NULL OR NEW.version < 1 THEN
        NEW.version := 1;
    END IF;
    RETURN NEW;
END;
$$;

-- ============================================================================
-- 1. TABLES DU MODULE « ANALYSE SELON PLANNING RÉEL »
-- ============================================================================

-- 1a. Table des imports de plannings réels
CREATE TABLE IF NOT EXISTS public.plannings_reels_imports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nom TEXT NOT NULL,
    periode_debut DATE NOT NULL,
    periode_fin DATE NOT NULL,
    nom_fichier TEXT NOT NULL,
    format_detecte TEXT NOT NULL CHECK (format_detecte IN ('long', 'large')),
    hash_fichier TEXT NOT NULL,
    nb_lignes INTEGER NOT NULL DEFAULT 0,
    nb_employes INTEGER NOT NULL DEFAULT 0,
    nb_rejets INTEGER NOT NULL DEFAULT 0,
    statut TEXT NOT NULL DEFAULT 'en_cours' CHECK (statut IN ('en_cours', 'termine', 'echec', 'annule')),
    fichier_chemin TEXT,
    importe_par TEXT,
    importe_le TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    version INTEGER NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_plannings_reels_imports_statut_date
    ON public.plannings_reels_imports (statut, importe_le DESC);
CREATE INDEX IF NOT EXISTS idx_plannings_reels_imports_hash
    ON public.plannings_reels_imports (hash_fichier);
CREATE INDEX IF NOT EXISTS idx_plannings_reels_imports_periode
    ON public.plannings_reels_imports (periode_debut, periode_fin);

DROP TRIGGER IF EXISTS trg_plannings_reels_imports_version ON public.plannings_reels_imports;
CREATE TRIGGER trg_plannings_reels_imports_version
    BEFORE INSERT OR UPDATE ON public.plannings_reels_imports
    FOR EACH ROW
    EXECUTE FUNCTION public.transportoptim_bump_version_updated_at();

-- 1b. Table des lignes de présence réelle (1 ligne = 1 employé × 1 jour)
CREATE TABLE IF NOT EXISTS public.plannings_reels_lignes (
    id BIGSERIAL PRIMARY KEY,
    import_id UUID NOT NULL REFERENCES public.plannings_reels_imports(id) ON DELETE CASCADE,
    matricule TEXT NOT NULL,
    date_jour DATE NOT NULL,
    poste_reel TEXT NOT NULL CHECK (poste_reel IN ('JOUR', 'SOIR', 'NUIT', 'REPOS', 'ABSENT')),
    motif_absence TEXT CHECK (motif_absence IS NULL OR motif_absence IN ('conge', 'maladie', 'formation', 'mission', 'autre')),
    code_origine TEXT,
    groupe_reel TEXT,
    CONSTRAINT uq_plannings_reels_lignes_import_mat_date UNIQUE (import_id, matricule, date_jour)
);

CREATE INDEX IF NOT EXISTS idx_plannings_reels_lignes_import_date
    ON public.plannings_reels_lignes (import_id, date_jour);
CREATE INDEX IF NOT EXISTS idx_plannings_reels_lignes_matricule
    ON public.plannings_reels_lignes (matricule);

-- 1c. Table des rejets d'import
CREATE TABLE IF NOT EXISTS public.plannings_reels_rejets (
    id BIGSERIAL PRIMARY KEY,
    import_id UUID NOT NULL REFERENCES public.plannings_reels_imports(id) ON DELETE CASCADE,
    numero_ligne INTEGER NOT NULL,
    matricule_brut TEXT,
    motif TEXT NOT NULL CHECK (motif IN ('matricule_inconnu', 'date_invalide', 'code_inconnu', 'doublon', 'hors_periode')),
    valeur_brute TEXT
);

CREATE INDEX IF NOT EXISTS idx_plannings_reels_rejets_import
    ON public.plannings_reels_rejets (import_id);

-- 1d. Table des correspondances de codes et colonnes réutilisables
CREATE TABLE IF NOT EXISTS public.plannings_reels_mappings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nom TEXT NOT NULL,
    correspondances JSONB NOT NULL DEFAULT '{}'::jsonb,
    colonnes JSONB NOT NULL DEFAULT '{}'::jsonb,
    cree_le TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    version INTEGER NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_plannings_reels_mappings_version ON public.plannings_reels_mappings;
CREATE TRIGGER trg_plannings_reels_mappings_version
    BEFORE INSERT OR UPDATE ON public.plannings_reels_mappings
    FOR EACH ROW
    EXECUTE FUNCTION public.transportoptim_bump_version_updated_at();

-- 1e. Cache des résultats d'analyse par import
CREATE TABLE IF NOT EXISTS public.analyses_planning_reel (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    import_id UUID NOT NULL REFERENCES public.plannings_reels_imports(id) ON DELETE CASCADE,
    parametres JSONB NOT NULL DEFAULT '{}'::jsonb,
    synthese JSONB NOT NULL DEFAULT '{}'::jsonb,
    cree_le TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    version INTEGER NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_analyses_planning_reel_import
    ON public.analyses_planning_reel (import_id, cree_le DESC);

DROP TRIGGER IF EXISTS trg_analyses_planning_reel_version ON public.analyses_planning_reel;
CREATE TRIGGER trg_analyses_planning_reel_version
    BEFORE INSERT OR UPDATE ON public.analyses_planning_reel
    FOR EACH ROW
    EXECUTE FUNCTION public.transportoptim_bump_version_updated_at();

-- ============================================================================
-- 2. ENRICHISSEMENT NON DESTRUCTIF DE public.scenarios_optimisation
-- ============================================================================

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name = 'scenarios_optimisation'
    ) THEN
        ALTER TABLE public.scenarios_optimisation
            ADD COLUMN IF NOT EXISTS type_scenario TEXT DEFAULT 'standard',
            ADD COLUMN IF NOT EXISTS import_planning_id UUID NULL REFERENCES public.plannings_reels_imports(id) ON DELETE SET NULL;

        CREATE INDEX IF NOT EXISTS idx_scenarios_optimisation_import_planning
            ON public.scenarios_optimisation (import_planning_id);
        CREATE INDEX IF NOT EXISTS idx_scenarios_optimisation_type_import
            ON public.scenarios_optimisation (type_scenario, import_planning_id);
    END IF;

    IF EXISTS (
        SELECT 1
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name = 'non_ramasses'
    ) THEN
        ALTER TABLE public.non_ramasses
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

        CREATE UNIQUE INDEX IF NOT EXISTS idx_non_ramasses_business_key
            ON public.non_ramasses (scenario_id, matricule, shift, motif, repere_id);
    END IF;
END
$$;

-- ============================================================================
-- 3. PROCÉDURES STOCKÉES (RPC) TRANSACTIONNELLES & AGRÉGATION PERFORMANTE
-- ============================================================================

-- 3a. Finalisation atomique d'un import : calcule les compteurs, passe à 'termine' et renvoie le résumé
CREATE OR REPLACE FUNCTION public.finaliser_import_planning(p_import_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_nb_lignes INTEGER;
    v_nb_employes INTEGER;
    v_nb_rejets INTEGER;
    v_min_date DATE;
    v_max_date DATE;
    v_row public.plannings_reels_imports%ROWTYPE;
BEGIN
    SELECT COUNT(*)::INTEGER,
           COUNT(DISTINCT matricule)::INTEGER,
           MIN(date_jour),
           MAX(date_jour)
    INTO v_nb_lignes, v_nb_employes, v_min_date, v_max_date
    FROM public.plannings_reels_lignes
    WHERE import_id = p_import_id;

    SELECT COUNT(*)::INTEGER
    INTO v_nb_rejets
    FROM public.plannings_reels_rejets
    WHERE import_id = p_import_id;

    UPDATE public.plannings_reels_imports
    SET nb_lignes = COALESCE(v_nb_lignes, 0),
        nb_employes = COALESCE(v_nb_employes, 0),
        nb_rejets = COALESCE(v_nb_rejets, 0),
        periode_debut = COALESCE(v_min_date, periode_debut),
        periode_fin = COALESCE(v_max_date, periode_fin),
        statut = 'termine',
        updated_at = NOW()
    WHERE id = p_import_id
    RETURNING * INTO v_row;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Import de planning réel introuvable : %', p_import_id;
    END IF;

    RETURN jsonb_build_object(
        'id', v_row.id,
        'nom', v_row.nom,
        'periode_debut', v_row.periode_debut,
        'periode_fin', v_row.periode_fin,
        'nb_lignes', v_row.nb_lignes,
        'nb_employes', v_row.nb_employes,
        'nb_rejets', v_row.nb_rejets,
        'statut', v_row.statut,
        'version', v_row.version,
        'updated_at', v_row.updated_at
    );
END;
$$;

-- 3b. Agrégation SQL performante des effectifs par date et par poste
CREATE OR REPLACE FUNCTION public.stats_planning_reel(
    p_import_id UUID,
    p_debut DATE DEFAULT NULL,
    p_fin DATE DEFAULT NULL
)
RETURNS TABLE (
    date_jour DATE,
    poste_reel TEXT,
    effectif BIGINT
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
    SELECT
        l.date_jour,
        l.poste_reel,
        COUNT(*)::BIGINT AS effectif
    FROM public.plannings_reels_lignes l
    WHERE l.import_id = p_import_id
      AND (p_debut IS NULL OR l.date_jour >= p_debut)
      AND (p_fin IS NULL OR l.date_jour <= p_fin)
    GROUP BY l.date_jour, l.poste_reel
    ORDER BY l.date_jour ASC, l.poste_reel ASC;
$$;

-- 3c. Upsert transactionnel des non_ramasses d'un scénario (évite non_ramasses_pkey sur doublons métier)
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

-- ============================================================================
-- 4. DROITS D'ACCÈS POSTGREST & POLITIQUES RLS ALIGNÉES SUR LES TABLES CORE
-- ============================================================================

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.plannings_reels_imports,
    public.plannings_reels_lignes,
    public.plannings_reels_rejets,
    public.plannings_reels_mappings,
    public.analyses_planning_reel
TO anon, authenticated, service_role;

GRANT USAGE, SELECT ON SEQUENCE
    public.plannings_reels_lignes_id_seq,
    public.plannings_reels_rejets_id_seq
TO anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    public.finaliser_import_planning(UUID),
    public.stats_planning_reel(UUID, DATE, DATE),
    public.upsert_scenario_non_ramasses(TEXT, JSONB)
TO anon, authenticated, service_role;

ALTER TABLE public.plannings_reels_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plannings_reels_lignes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plannings_reels_rejets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plannings_reels_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analyses_planning_reel ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'plannings_reels_imports',
        'plannings_reels_lignes',
        'plannings_reels_rejets',
        'plannings_reels_mappings',
        'analyses_planning_reel'
    ]
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_select_all', tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_insert_all', tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_update_all', tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_delete_all', tbl);

        EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT USING (true)', tbl || '_select_all', tbl);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT WITH CHECK (true)', tbl || '_insert_all', tbl);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE USING (true) WITH CHECK (true)', tbl || '_update_all', tbl);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE USING (true)', tbl || '_delete_all', tbl);
    END LOOP;
END
$$;

-- ============================================================================
-- 5. BUCKET STORAGE PRIVÉ « planning-reel » (tentative SQL idempotente)
--    Si les privilèges sur storage.* sont restreints, créer le bucket privé
--    « planning-reel » depuis Supabase Dashboard > Storage > New Bucket.
-- ============================================================================

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'buckets') THEN
        BEGIN
            INSERT INTO storage.buckets (id, name, public)
            VALUES ('planning-reel', 'planning-reel', false)
            ON CONFLICT (id) DO NOTHING;
        EXCEPTION
            WHEN insufficient_privilege THEN
                RAISE NOTICE 'Créez le bucket privé planning-reel depuis Supabase Dashboard > Storage > New Bucket.';
        END;

        BEGIN
            DROP POLICY IF EXISTS "planning_reel_storage_select" ON storage.objects;
            DROP POLICY IF EXISTS "planning_reel_storage_insert" ON storage.objects;
            DROP POLICY IF EXISTS "planning_reel_storage_update" ON storage.objects;
            DROP POLICY IF EXISTS "planning_reel_storage_delete" ON storage.objects;

            CREATE POLICY "planning_reel_storage_select"
                ON storage.objects FOR SELECT
                USING (bucket_id = 'planning-reel');

            CREATE POLICY "planning_reel_storage_insert"
                ON storage.objects FOR INSERT
                WITH CHECK (bucket_id = 'planning-reel');

            CREATE POLICY "planning_reel_storage_update"
                ON storage.objects FOR UPDATE
                USING (bucket_id = 'planning-reel')
                WITH CHECK (bucket_id = 'planning-reel');

            CREATE POLICY "planning_reel_storage_delete"
                ON storage.objects FOR DELETE
                USING (bucket_id = 'planning-reel');
        EXCEPTION
            WHEN insufficient_privilege THEN
                RAISE NOTICE 'Configurez les politiques du bucket privé planning-reel depuis Supabase Dashboard > Storage > Policies.';
        END;
    END IF;
END
$$;

-- ============================================================================
-- 6. RÉFÉRENTIEL DES SHIFTS (MATIN = JOUR : 08h–16h) & NORMALISATION DONNÉES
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

-- ============================================================================
-- 7. SUPABASE REALTIME & RECHARGEMENT DU CACHE POSTGREST
-- ============================================================================

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        BEGIN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.plannings_reels_imports;
        EXCEPTION
            WHEN duplicate_object THEN NULL;
        END;
    END IF;
END
$$;

-- Migration idempotente : les plannings réels n'injectent que JOUR/MATIN, SOIR, NUIT, REPOS, ABSENT (pas de poste ADM)
DO $$
DECLARE
    v_con RECORD;
BEGIN
    IF to_regclass('public.plannings_reels_lignes') IS NOT NULL THEN
        UPDATE public.plannings_reels_lignes
        SET poste_reel = 'JOUR'
        WHERE UPPER(BTRIM(poste_reel)) IN ('ADM', 'ADMIN', 'ADMINISTRATION', 'ADMINISTRATIF', 'MATIN', 'MATINEE');

        FOR v_con IN
            SELECT conname
            FROM pg_constraint
            WHERE conrelid = 'public.plannings_reels_lignes'::regclass
              AND contype = 'c'
              AND pg_get_constraintdef(oid) ILIKE '%poste_reel%'
        LOOP
            EXECUTE format('ALTER TABLE public.plannings_reels_lignes DROP CONSTRAINT IF EXISTS %I', v_con.conname);
        END LOOP;

        ALTER TABLE public.plannings_reels_lignes
            ADD CONSTRAINT plannings_reels_lignes_poste_reel_check
            CHECK (poste_reel IN ('JOUR', 'SOIR', 'NUIT', 'REPOS', 'ABSENT'));
    END IF;
END
$$;

NOTIFY pgrst, 'reload schema';
