-- ============================================================================
-- SQL Migration Script: GPS Precision & Revalidation Tracking (Tosyali Algérie)
-- Run this script in your Supabase SQL Editor to add the required columns and reference tables.
-- ============================================================================

-- 1. Add GPS precision & revalidation columns to 'employes' table
ALTER TABLE IF EXISTS employes
  ADD COLUMN IF NOT EXISTS gps_source VARCHAR(50) DEFAULT 'import',
  ADD COLUMN IF NOT EXISTS source_localisation VARCHAR(50) DEFAULT 'Dossier',
  ADD COLUMN IF NOT EXISTS gps_niveau VARCHAR(30) DEFAULT 'aucun',
  ADD COLUMN IF NOT EXISTS gps_revalidation_requise BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS gps_revalide_le TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS gps_revalide_par VARCHAR(100);

-- 2. Create administrative centers reference table ('centres_administratifs')
CREATE TABLE IF NOT EXISTS centres_administratifs (
  id SERIAL PRIMARY KEY,
  type_centre VARCHAR(20) NOT NULL, -- 'wilaya', 'daira', 'commune'
  nom VARCHAR(100) NOT NULL,
  wilaya VARCHAR(100) NOT NULL,
  latitude DECIMAL(10, 6) NOT NULL,
  longitude DECIMAL(10, 6) NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Index for fast spatial center lookup
CREATE INDEX IF NOT EXISTS idx_centres_administratifs_type_nom ON centres_administratifs(type_centre, nom);

-- 3. Enable RLS on centres_administratifs
ALTER TABLE centres_administratifs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow public read access on centres_administratifs"
  ON centres_administratifs FOR SELECT
  USING (true);

CREATE POLICY "Allow admin write access on centres_administratifs"
  ON centres_administratifs FOR ALL
  USING (auth.role() = 'authenticated');

-- 4. Backfill idempotent : les données saisies/confirmées sur le portail public par les employés
-- sont précises, valides et enregistrées sous la source "Saisi Manuel sur APP."
UPDATE employes
SET
  source_localisation = 'Saisi Manuel sur APP.',
  gps_niveau = 'precis',
  gps_revalidation_requise = FALSE,
  gps_source = CASE
    WHEN COALESCE(gps_source, '') IN ('navigateur', 'carte', 'manuel') THEN gps_source
    ELSE 'manuel'
  END,
  precision_m = CASE
    WHEN precision_m IS NOT NULL AND precision_m <= 30 THEN precision_m
    ELSE 10
  END
WHERE
  latitude IS NOT NULL
  AND longitude IS NOT NULL
  AND (
    gps_revalide_par ILIKE '%portail%'
    OR gps_source = 'collecte_gps'
    OR (
      source_localisation = 'Saisi Manuel sur APP.'
      AND COALESCE(gps_revalidation_requise, FALSE) = FALSE
    )
  );

