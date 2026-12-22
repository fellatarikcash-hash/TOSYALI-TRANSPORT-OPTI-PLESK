-- ============================================================================
-- Structure MySQL / MariaDB — TransportOptim (Tosyali Algérie)
-- Phase 1 : Préparation de migration Supabase (PostgreSQL) -> Plesk (MySQL / MariaDB)
--
-- Encodage : utf8mb4 / utf8mb4_unicode_ci (support complet du français et de l'arabe)
-- Moteur   : InnoDB (transactions & clés étrangères)
-- Conversions appliquées :
--   - UUID        -> VARCHAR(36)
--   - TIMESTAMPTZ -> DATETIME (UTC)
--   - JSONB       -> JSON
--   - TEXT[]      -> JSON
--   - SERIAL      -> INT NOT NULL AUTO_INCREMENT
--   - BIGSERIAL   -> BIGINT NOT NULL AUTO_INCREMENT
--   - BOOLEAN     -> TINYINT(1)
--   - NUMERIC(p,s)-> DECIMAL(p,s)
--   - TEXT indexé -> VARCHAR(...) borné pour compatibilité index InnoDB utf8mb4
--
-- Compatibilité : MySQL 5.7+ / 8.0+ et MariaDB 10.2+ (phpMyAdmin / Plesk)
-- Ordre d'import recommandé dans phpMyAdmin :
--   1. Importer ce fichier : database/structure_mysql.sql
--   2. Importer le fichier de données : donnees_mysql.sql
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET SQL_MODE = 'NO_AUTO_VALUE_ON_ZERO';
SET FOREIGN_KEY_CHECKS = 0;

-- ============================================================================
-- 1. RÉFÉRENTIEL DES SHIFTS
-- ============================================================================

CREATE TABLE IF NOT EXISTS `referentiel_shifts` (
  `code` VARCHAR(32) NOT NULL,
  `libelle` VARCHAR(100) NOT NULL,
  `alias_equivalents` JSON NOT NULL,
  `heure_debut` VARCHAR(10) DEFAULT NULL,
  `heure_fin` VARCHAR(10) DEFAULT NULL,
  `heure_releve` VARCHAR(10) DEFAULT NULL,
  `description` TEXT DEFAULT NULL,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- 2. TABLES PRINCIPALES (CORE)
-- ============================================================================

-- 2a. employes (Personnel & GPS)
CREATE TABLE IF NOT EXISTS `employes` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `matricule` VARCHAR(64) NOT NULL,
  `nom` VARCHAR(191) NOT NULL,
  `prenom` VARCHAR(191) DEFAULT NULL,
  `adresse` TEXT DEFAULT NULL,
  `latitude` DECIMAL(10, 6) DEFAULT NULL,
  `longitude` DECIMAL(10, 6) DEFAULT NULL,
  `telephone` VARCHAR(50) DEFAULT NULL,
  `service` VARCHAR(100) DEFAULT NULL,
  `statut` VARCHAR(40) DEFAULT 'Actif',
  `annee_naissance` INT DEFAULT NULL,
  `wilaya` VARCHAR(60) DEFAULT 'Oran',
  `daira` VARCHAR(80) DEFAULT NULL,
  `commune` VARCHAR(80) DEFAULT NULL,
  `region` VARCHAR(80) DEFAULT 'Oran Est',
  `precision_m` DECIMAL(6, 1) DEFAULT 15.0,
  `mode_ramassage` VARCHAR(30) DEFAULT 'repere',
  `repere_id` VARCHAR(60) DEFAULT NULL,
  `bus_habituel` VARCHAR(80) DEFAULT NULL,
  `gps_source` VARCHAR(50) DEFAULT 'import',
  `source_localisation` VARCHAR(50) DEFAULT 'Dossier',
  `gps_niveau` VARCHAR(30) DEFAULT 'aucun',
  `gps_revalidation_requise` TINYINT(1) DEFAULT 0,
  `gps_revalide_le` DATETIME DEFAULT NULL,
  `gps_revalide_par` VARCHAR(100) DEFAULT NULL,
  `consentement` TINYINT(1) DEFAULT 1,
  `version` INT DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_employes_matricule` (`matricule`),
  INDEX `idx_employes_service` (`service`),
  INDEX `idx_employes_statut` (`statut`),
  INDEX `idx_employes_repere_id` (`repere_id`),
  INDEX `idx_employes_commune` (`commune`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2b. points_ramassage (Repères / arrêts de bus)
CREATE TABLE IF NOT EXISTS `points_ramassage` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `nom` VARCHAR(191) NOT NULL,
  `latitude` DECIMAL(10, 6) NOT NULL,
  `longitude` DECIMAL(10, 6) NOT NULL,
  `adresse` TEXT DEFAULT NULL,
  `wilaya` VARCHAR(60) DEFAULT 'Oran',
  `daira` VARCHAR(80) DEFAULT NULL,
  `commune` VARCHAR(80) DEFAULT NULL,
  `region` VARCHAR(80) DEFAULT 'Oran Est',
  `rayon_marche_m` INT DEFAULT 700,
  `type` VARCHAR(40) DEFAULT 'arret_bus',
  `capacite` INT DEFAULT 50,
  `voie_securisee` TINYINT(1) DEFAULT 1,
  `verrouille` TINYINT(1) DEFAULT 0,
  `actif` TINYINT(1) DEFAULT 1,
  `origine` VARCHAR(30) DEFAULT 'manuel',
  `statut` VARCHAR(30) DEFAULT 'valide',
  `localisation_auto` TINYINT(1) DEFAULT 0,
  `est_permanent` TINYINT(1) DEFAULT 1,
  `est_depart_circuit` TINYINT(1) DEFAULT 0,
  `version` INT DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_points_ramassage_nom` (`nom`),
  INDEX `idx_points_ramassage_statut_actif` (`statut`, `actif`),
  INDEX `idx_points_ramassage_commune` (`commune`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2c. utilisateurs (Authentification & RBAC)
CREATE TABLE IF NOT EXISTS `utilisateurs` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `nom` VARCHAR(191) NOT NULL,
  `email` VARCHAR(191) NOT NULL,
  `telephone` VARCHAR(50) DEFAULT NULL,
  `role` VARCHAR(40) NOT NULL DEFAULT 'lecteur',
  `service` VARCHAR(100) DEFAULT 'Exploitation',
  `statut` VARCHAR(40) NOT NULL DEFAULT 'actif',
  `mot_de_passe_hash` VARCHAR(255) DEFAULT NULL COMMENT 'Empreinte SHA-256 salée du mot de passe utilisateur',
  `dernier_acces` DATETIME DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_utilisateurs_email` (`email`),
  INDEX `idx_utilisateurs_role_statut` (`role`, `statut`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2d. vehicules (Parc Véhicules)
CREATE TABLE IF NOT EXISTS `vehicules` (
  `id` VARCHAR(128) NOT NULL,
  `numero_bus` VARCHAR(64) NOT NULL,
  `nom` VARCHAR(191) NOT NULL,
  `type` VARCHAR(64) NOT NULL DEFAULT 'bus_29',
  `capacite` INT NOT NULL DEFAULT 29,
  `nombre_disponible` INT NOT NULL DEFAULT 1,
  `couleur` VARCHAR(32) NOT NULL DEFAULT '#2563EB',
  `immatriculation` VARCHAR(64) DEFAULT NULL,
  `statut` VARCHAR(40) NOT NULL DEFAULT 'disponible',
  `prestataire` VARCHAR(191) DEFAULT 'Transport Tosyali Interne',
  `cout_km_dzd` DECIMAL(10, 2) DEFAULT 85.00,
  `cout_fixe_jour_dzd` DECIMAL(10, 2) DEFAULT 2000.00,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_vehicules_statut` (`statut`, `capacite` DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- 3. RÉFÉRENTIELS, AUDIT & PARAMÈTRES
-- ============================================================================

-- 3a. centres_administratifs (Chefs-lieux wilayas / daïras / communes)
CREATE TABLE IF NOT EXISTS `centres_administratifs` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `type_centre` VARCHAR(20) NOT NULL,
  `nom` VARCHAR(100) NOT NULL,
  `wilaya` VARCHAR(100) NOT NULL,
  `latitude` DECIMAL(10, 6) NOT NULL,
  `longitude` DECIMAL(10, 6) NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_centres_administratifs_type_nom` (`type_centre`, `nom`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3b. parametres_application (Paramètres globaux JSON)
CREATE TABLE IF NOT EXISTS `parametres_application` (
  `cle` VARCHAR(128) NOT NULL,
  `valeur` JSON NOT NULL,
  `modifie_par` VARCHAR(191) DEFAULT NULL,
  `modifie_le` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`cle`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3c. audit_log (Journal d'audit système)
CREATE TABLE IF NOT EXISTS `audit_log` (
  `id` VARCHAR(128) NOT NULL,
  `timestamp` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `utilisateur` VARCHAR(191) NOT NULL,
  `role` VARCHAR(64) NOT NULL,
  `action` VARCHAR(128) NOT NULL,
  `objet` VARCHAR(191) NOT NULL,
  `details` TEXT DEFAULT NULL,
  PRIMARY KEY (`id`),
  INDEX `idx_audit_log_timestamp` (`timestamp` DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3d. planning_absences (Absences planifiées)
CREATE TABLE IF NOT EXISTS `planning_absences` (
  `id` VARCHAR(128) NOT NULL,
  `employee_id` VARCHAR(128) NOT NULL,
  `matricule` VARCHAR(64) DEFAULT NULL,
  `date_debut` VARCHAR(32) NOT NULL,
  `date_fin` VARCHAR(32) NOT NULL,
  `motif` VARCHAR(64) NOT NULL DEFAULT 'conges',
  `version` INT NOT NULL DEFAULT 1,
  `cree_par` VARCHAR(191) DEFAULT NULL,
  `cree_le` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `modifie_le` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_planning_absences_employee` (`employee_id`, `date_debut`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3e. propositions_position (Collecte GPS terrain & validation)
CREATE TABLE IF NOT EXISTS `propositions_position` (
  `id` VARCHAR(128) NOT NULL,
  `employee_id` VARCHAR(128) NOT NULL,
  `badge` VARCHAR(64) NOT NULL,
  `nom` VARCHAR(191) NOT NULL,
  `ancienne_lat` DECIMAL(10, 6) DEFAULT NULL,
  `ancienne_lng` DECIMAL(10, 6) DEFAULT NULL,
  `nouvelle_lat` DECIMAL(10, 6) NOT NULL,
  `nouvelle_lng` DECIMAL(10, 6) NOT NULL,
  `precision_m` DECIMAL(8, 2) DEFAULT 15.00,
  `distance_km` DECIMAL(8, 2) DEFAULT 0.00,
  `changement_important` TINYINT(1) NOT NULL DEFAULT 0,
  `statut` VARCHAR(40) NOT NULL DEFAULT 'a_valider',
  `date_proposition` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `date_decision` DATETIME DEFAULT NULL,
  `decideur` VARCHAR(191) DEFAULT NULL,
  `motif_rejet` TEXT DEFAULT NULL,
  PRIMARY KEY (`id`),
  INDEX `idx_propositions_position_statut` (`statut`, `date_proposition` DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3f. projections_mensuelles (Projections 30 jours)
CREATE TABLE IF NOT EXISTS `projections_mensuelles` (
  `id` VARCHAR(128) NOT NULL,
  `mois` VARCHAR(20) NOT NULL,
  `scenario_source_id` VARCHAR(128) DEFAULT NULL,
  `parametres` JSON NOT NULL,
  `synthese` JSON NOT NULL,
  `detail_jours` JSON NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `cree_par` VARCHAR(191) DEFAULT NULL,
  `cree_le` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `modifie_le` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_projections_mensuelles_mois` (`mois` DESC, `cree_le` DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- 4. MODULE « ANALYSE SELON PLANNING RÉEL »
-- ============================================================================

-- 4a. plannings_reels_imports (Imports de plannings réels — UUID -> VARCHAR(36))
CREATE TABLE IF NOT EXISTS `plannings_reels_imports` (
  `id` VARCHAR(36) NOT NULL,
  `nom` VARCHAR(191) NOT NULL,
  `periode_debut` DATE NOT NULL,
  `periode_fin` DATE NOT NULL,
  `nom_fichier` VARCHAR(255) NOT NULL,
  `format_detecte` VARCHAR(16) NOT NULL,
  `hash_fichier` VARCHAR(128) NOT NULL,
  `nb_lignes` INT NOT NULL DEFAULT 0,
  `nb_employes` INT NOT NULL DEFAULT 0,
  `nb_rejets` INT NOT NULL DEFAULT 0,
  `statut` VARCHAR(24) NOT NULL DEFAULT 'en_cours',
  `fichier_chemin` TEXT DEFAULT NULL,
  `importe_par` VARCHAR(191) DEFAULT NULL,
  `importe_le` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `version` INT NOT NULL DEFAULT 1,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_plannings_reels_imports_statut_date` (`statut`, `importe_le` DESC),
  INDEX `idx_plannings_reels_imports_hash` (`hash_fichier`),
  INDEX `idx_plannings_reels_imports_periode` (`periode_debut`, `periode_fin`),
  CONSTRAINT `chk_pri_format_detecte` CHECK (`format_detecte` IN ('long', 'large')),
  CONSTRAINT `chk_pri_statut` CHECK (`statut` IN ('en_cours', 'termine', 'echec', 'annule'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4b. plannings_reels_mappings (Correspondances de codes & colonnes)
CREATE TABLE IF NOT EXISTS `plannings_reels_mappings` (
  `id` VARCHAR(36) NOT NULL,
  `nom` VARCHAR(191) NOT NULL,
  `correspondances` JSON NOT NULL,
  `colonnes` JSON NOT NULL,
  `cree_le` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `version` INT NOT NULL DEFAULT 1,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4c. plannings_reels_lignes (Présences réelles employé × jour)
CREATE TABLE IF NOT EXISTS `plannings_reels_lignes` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `import_id` VARCHAR(36) NOT NULL,
  `matricule` VARCHAR(64) NOT NULL,
  `date_jour` DATE NOT NULL,
  `poste_reel` VARCHAR(16) NOT NULL,
  `motif_absence` VARCHAR(24) DEFAULT NULL,
  `code_origine` VARCHAR(64) DEFAULT NULL,
  `groupe_reel` VARCHAR(64) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_plannings_reels_lignes_import_mat_date` (`import_id`, `matricule`, `date_jour`),
  INDEX `idx_plannings_reels_lignes_import_date` (`import_id`, `date_jour`),
  INDEX `idx_plannings_reels_lignes_matricule` (`matricule`),
  CONSTRAINT `fk_prl_import_id`
    FOREIGN KEY (`import_id`) REFERENCES `plannings_reels_imports` (`id`)
    ON DELETE CASCADE,
  CONSTRAINT `chk_prl_poste_reel` CHECK (`poste_reel` IN ('JOUR', 'SOIR', 'NUIT', 'REPOS', 'ABSENT')),
  CONSTRAINT `chk_prl_motif_absence` CHECK (`motif_absence` IS NULL OR `motif_absence` IN ('conge', 'maladie', 'formation', 'mission', 'autre'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4d. plannings_reels_rejets (Rejets d'import)
CREATE TABLE IF NOT EXISTS `plannings_reels_rejets` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `import_id` VARCHAR(36) NOT NULL,
  `numero_ligne` INT NOT NULL,
  `matricule_brut` VARCHAR(128) DEFAULT NULL,
  `motif` VARCHAR(32) NOT NULL,
  `valeur_brute` TEXT DEFAULT NULL,
  PRIMARY KEY (`id`),
  INDEX `idx_plannings_reels_rejets_import` (`import_id`),
  CONSTRAINT `fk_prr_import_id`
    FOREIGN KEY (`import_id`) REFERENCES `plannings_reels_imports` (`id`)
    ON DELETE CASCADE,
  CONSTRAINT `chk_prr_motif` CHECK (`motif` IN ('matricule_inconnu', 'date_invalide', 'code_inconnu', 'doublon', 'hors_periode'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4e. analyses_planning_reel (Cache des résultats d'analyse)
CREATE TABLE IF NOT EXISTS `analyses_planning_reel` (
  `id` VARCHAR(36) NOT NULL,
  `import_id` VARCHAR(36) NOT NULL,
  `parametres` JSON NOT NULL,
  `synthese` JSON NOT NULL,
  `cree_le` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `version` INT NOT NULL DEFAULT 1,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_analyses_planning_reel_import` (`import_id`, `cree_le` DESC),
  CONSTRAINT `fk_apr_import_id`
    FOREIGN KEY (`import_id`) REFERENCES `plannings_reels_imports` (`id`)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- 5. OPTIMISATION & RÉSULTATS
-- ============================================================================

-- 5a. scenarios_optimisation (Scénarios d'optimisation & pondérations)
CREATE TABLE IF NOT EXISTS `scenarios_optimisation` (
  `id` VARCHAR(128) NOT NULL,
  `nom` VARCHAR(191) NOT NULL,
  `strategie` VARCHAR(64) NOT NULL DEFAULT 'minimiser_bus',
  `tranche` VARCHAR(32) DEFAULT 'JOUR',
  `sens` VARCHAR(32) DEFAULT 'aller',
  `date_application` VARCHAR(32) DEFAULT NULL,
  `statut` VARCHAR(40) NOT NULL DEFAULT 'brouillon',
  `type_scenario` VARCHAR(40) DEFAULT 'standard',
  `import_planning_id` VARCHAR(36) DEFAULT NULL,
  `parametres` JSON NOT NULL,
  `indicateurs` JSON NOT NULL,
  `instantan_planning` JSON NOT NULL,
  `version` INT NOT NULL DEFAULT 1,
  `cree_par` VARCHAR(191) DEFAULT NULL,
  `cree_le` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `modifie_le` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_scenarios_optimisation_modifie_le` (`modifie_le` DESC),
  INDEX `idx_scenarios_optimisation_tranche` (`tranche`),
  INDEX `idx_scenarios_optimisation_import_planning` (`import_planning_id`),
  INDEX `idx_scenarios_optimisation_type_import` (`type_scenario`, `import_planning_id`),
  CONSTRAINT `fk_so_import_planning_id`
    FOREIGN KEY (`import_planning_id`) REFERENCES `plannings_reels_imports` (`id`)
    ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5b. lignes_optimisees (Circuits détaillés rattachés à un scénario)
CREATE TABLE IF NOT EXISTS `lignes_optimisees` (
  `id` VARCHAR(128) NOT NULL,
  `scenario_id` VARCHAR(128) NOT NULL,
  `shift` VARCHAR(32) NOT NULL DEFAULT 'JOUR',
  `numero` INT NOT NULL DEFAULT 1,
  `nom` VARCHAR(191) DEFAULT NULL,
  `vehicule_id` VARCHAR(128) DEFAULT NULL,
  `nom_vehicule` VARCHAR(191) DEFAULT NULL,
  `type_vehicule` VARCHAR(64) DEFAULT NULL,
  `capacite_max` INT DEFAULT 29,
  `sens` VARCHAR(32) DEFAULT 'aller',
  `heure_depart` VARCHAR(16) DEFAULT NULL,
  `heure_arrivee_site` VARCHAR(16) DEFAULT NULL,
  `passagers_total` INT DEFAULT 0,
  `couleur_trace` VARCHAR(32) DEFAULT NULL,
  `arrets` JSON NOT NULL,
  `polyline_coords` JSON NOT NULL,
  `distance_km` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
  `duree_min` INT NOT NULL DEFAULT 0,
  `taux_remplissage` DECIMAL(6, 2) NOT NULL DEFAULT 0.00,
  `cout_dzd` DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  `metadata` JSON NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `idx_lignes_optimisees_scenario_id` (`scenario_id`, `numero`),
  CONSTRAINT `fk_lo_scenario_id`
    FOREIGN KEY (`scenario_id`) REFERENCES `scenarios_optimisation` (`id`)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5c. non_ramasses (Employés non couverts par un scénario)
CREATE TABLE IF NOT EXISTS `non_ramasses` (
  `id` VARCHAR(191) NOT NULL,
  `scenario_id` VARCHAR(128) NOT NULL,
  `employee_id` VARCHAR(128) DEFAULT NULL,
  `matricule` VARCHAR(64) NOT NULL,
  `nom` VARCHAR(191) DEFAULT NULL,
  `groupe` VARCHAR(64) DEFAULT NULL,
  `shift` VARCHAR(32) NOT NULL DEFAULT 'JOUR',
  `adresse` TEXT DEFAULT NULL,
  `commune` VARCHAR(100) DEFAULT NULL,
  `daira` VARCHAR(100) DEFAULT NULL,
  `wilaya` VARCHAR(100) DEFAULT NULL,
  `repere_id` VARCHAR(80) NOT NULL DEFAULT '',
  `motif` VARCHAR(80) NOT NULL,
  `action_suggeree` TEXT DEFAULT NULL,
  `gps` JSON DEFAULT NULL,
  PRIMARY KEY (`id`),
  INDEX `idx_non_ramasses_scenario_id` (`scenario_id`),
  INDEX `idx_non_ramasses_matricule` (`matricule`),
  UNIQUE KEY `idx_non_ramasses_business_key` (`scenario_id`, `matricule`, `shift`, `motif`, `repere_id`),
  CONSTRAINT `fk_nr_scenario_id`
    FOREIGN KEY (`scenario_id`) REFERENCES `scenarios_optimisation` (`id`)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5d. lignes (Miroir rétrocompatible des lignes calculées)
CREATE TABLE IF NOT EXISTS `lignes` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `nom_ligne` VARCHAR(191) NOT NULL,
  `distance_km` DECIMAL(10, 2) DEFAULT NULL,
  `scenario_id` VARCHAR(128) DEFAULT NULL,
  `tranche` VARCHAR(30) DEFAULT 'JOUR',
  `sens` VARCHAR(30) DEFAULT 'aller',
  `duree_min` INT DEFAULT NULL,
  `passagers_total` INT DEFAULT NULL,
  `heure_depart` VARCHAR(10) DEFAULT NULL,
  `heure_arrivee` VARCHAR(10) DEFAULT '07:45',
  `taux_remplissage_pct` DECIMAL(5, 2) DEFAULT NULL,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  INDEX `idx_lignes_scenario_id` (`scenario_id`),
  INDEX `idx_lignes_tranche` (`tranche`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- 6. DONNÉES DE RÉFÉRENCE INITIALES (IDEMPOTENTES)
-- ============================================================================

INSERT IGNORE INTO `referentiel_shifts`
  (`code`, `libelle`, `alias_equivalents`, `heure_debut`, `heure_fin`, `heure_releve`, `description`)
VALUES
  ('JOUR',  'JOUR / MATIN', '["JOUR","MATIN","MATINEE","MAT","J","P1","08:00-16:00","8h-16h","07:45"]', '08:00', '16:00', '07:45', 'Poste Jour / Matin : planning 08h à 16h (arrivée bus à 07:45)'),
  ('SOIR',  'SOIR',         '["SOIR","SOIREE","S","P2","16:00-00:00","16h-00h","15:45"]', '16:00', '00:00', '15:45', 'Poste Soir : planning 16h à 00h (arrivée bus à 15:45)'),
  ('NUIT',  'NUIT',         '["NUIT","NOCTURNE","N","P3","00:00-08:00","00h-08h","23:45"]', '00:00', '08:00', '23:45', 'Poste Nuit : planning 00h à 08h (arrivée bus à 23:45)'),
  ('ADM',   'ADM (5x2)',    '["ADM","ADMIN","ADMINISTRATION","5x2"]', '08:00', '16:00', '07:45', 'Administration 5x2 : Dimanche à Jeudi, 08h à 16h (arrivée bus à 07:45)'),
  ('REPOS', 'REPOS',        '["REPOS","REP","R","OFF","RECUP","RECUPERATION"]', NULL, NULL, NULL, 'Jour de repos ou récupération');

SET FOREIGN_KEY_CHECKS = 1;
