-- Migration SQL Supabase : Authentification par nom/e-mail et mot de passe (haché SHA-256)
-- Exécutez ce script dans l'éditeur SQL de Supabase pour persister les mots de passe des profils dans public.utilisateurs.

ALTER TABLE public.utilisateurs
  ADD COLUMN IF NOT EXISTS mot_de_passe_hash TEXT,
  ADD COLUMN IF NOT EXISTS dernier_acces TIMESTAMPTZ;

COMMENT ON COLUMN public.utilisateurs.mot_de_passe_hash IS 'Empreinte SHA-256 salée du mot de passe utilisateur (jamais en clair)';
COMMENT ON COLUMN public.utilisateurs.dernier_acces IS 'Horodatage de la dernière connexion à l espace gestion';
