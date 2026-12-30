# Cahier des Charges Fonctionnel & Technique — TransportOptim (Tosyali Algérie)

**Version :** 3.9-stable (Migration Backend PHP 7.4.33 & MySQL Plesk, Chunks ModSecurity & Portail Public Sécurisé)  
**Date de révision :** 2026-12-30  
**Site industriel cible :** Complexe Sidérurgique Tosyali Algérie — Zone Industrielle de Bethioua, Wilaya d'Oran (`35.77326, -0.26139`)  
**Bassin de couverture :** Oran (31), Mostaganem (27), Mascara (29), Relizane (48), Sidi Bel Abbès (22), Aïn Témouchent (46)

---

## 1. Objet et Contexte du Projet

**TransportOptim** est une plateforme web complète de planification, de géolocalisation, de contrôle qualité GPS et d'optimisation du transport du personnel pour le complexe sidérurgique **Tosyali Algérie** (site cible unique : **`35.77326, -0.26139`**, centralisé dans `SITE_TOSYALI` au sein de `src/config/site.ts`). Elle vise à :
- Centraliser dans **Supabase (PostgreSQL)** — source unique de vérité — le référentiel des collaborateurs, points de ramassage (repères), véhicules, scénarios d'optimisation, lignes optimisées, non-ramassés, projections mensuelles, absences planifiées et journaux d'audit ;
- Garantir la **fiabilité des coordonnées GPS** des salariés via un moteur de classification automatique (`classerPrecisionGps`), la détection des positions par défaut (centres de commune, daïra ou wilaya) ou suspectes, et un workflow de revalidation terrain ;
- Automatiser le calcul des tournées de bus selon les cycles continus **3×8 (6×2)** et administratifs **5×2** via un pipeline modulaire (`moteurOptimisation`, étapes `a` à `g`) ;
- Réduire les coûts en DZD et le kilométrage, optimiser le taux de remplissage et dimensionner précisément la flotte multi-gabarits (`bus_50`, `bus_29`, `minibus_15`, `van_8`) ;
- Projeter les besoins mensuels de flotte et de budget (DZD) jour par jour et persister les résultats en base ;
- Offrir aux salariés un **Portail Public** trilingue (**Français / Anglais / Arabe RTL**) via `tr3()` permettant de confirmer ou corriger leur point de ramassage sur carte interactive, avec protection anti-réécriture navigateur (`notranslate`) ;
- Offrir un **Espace Gestion** bilingue (**Français / Anglais**) structuré autour d'une **barre de navigation latérale gauche rétractable** (`256 px` / `72 px`) + tiroir mobile responsive et d'une barre supérieure contextuelle intégrant l'indicateur permanent d'état de synchronisation ;
- Assurer la traçabilité (audit immuable), le cloisonnement par rôle (**RBAC / RLS**) et la conformité à la **Loi algérienne n° 18-07** relative à la protection des données personnelles.

---

## 2. Acteurs et Gestion des Droits (RBAC & RLS)

L'application est cloisonnée en deux espaces strictement séparés :
1. **Partie 1 — Portail Public (Collecte GPS Employés)** : accessible sans authentification (`?public=1`, `#public` ou bouton dédié) pour permettre aux salariés d'indiquer ou confirmer leur position GPS par matricule, sans exposition d'aucune vue de gestion.
2. **Partie 2 — Espace Gestion (Verrouillé par Nom/E-mail + Mot de passe SHA-256)** : authentifié contre les profils actifs de la table Supabase `public.utilisateurs` (migration `src/db/auth_migration.sql`) avec trois niveaux d'accès strictement appliqués :

| Rôle | Niveau d'accès | Périmètre fonctionnel & restrictions |
| :--- | :--- | :--- |
| **Administrateur (`admin`)** | Accès Total | Contrôle global : création/modification/suppression des utilisateurs & mots de passe, base Supabase, gestion des employés & arrêts (y compris dérogation confirmée sur repères figés sans suppression SQL), seuils GPS, initialisation explicite sur table vide, audit logs et conformité Loi 18-07 (**Paramètres & Audit** exclusif). |
| **Planificateur (`planificateur`)** | Opérationnel | Exploitation & logistique : calcul, enregistrement et chargement des tournées (Sweep/Savings), planning 3×8 et absences, gestion des employés & repères, révision des positions GPS et projections de flotte (**Paramètres & Audit** masqué et bloqué). |
| **Lecteur (`lecteur`)** | Consultation | Lecture seule : consultation du tableau de bord, suivi des circuits de bus, consultation cartographique et export des statistiques. **Restriction stricte (Loi 18-07) :** *Paramètres & Audit* bloqué, coordonnées GPS individuelles et numéros de téléphone masqués sur toutes les vues et exports CSV. |

---

## 3. Architecture Technique et Pile Logicielle

### 3.1 Stack applicative
- **Frontend & Internationalisation :** React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, moteur `I18nProvider` (`tr` FR/EN pour l'Espace Gestion et `tr3` FR/EN/AR + RTL pour le Portail Public) protégé par `notranslate` / `<meta name="google" content="notranslate">`.
- **Ergonomie & Navigation :** Barre latérale verticale gauche fixe et rétractable (`src/components/Sidebar.tsx`, 4 groupes RBAC, persistance `localStorage`, tiroir mobile < 1024 px) + barre supérieure contextuelle (`WorkspaceTopBar`) avec indicateur d'état de synchronisation (`synchronisé` / `en attente (n)` / `erreur`).
- **Visualisations & SIG :**
  - Cartographie : **Leaflet** (fonds conformes CARTO Voyager / Esri Street / Esri Satellite, popups échappées anti-XSS) + **Supercluster** (agrégation haute densité) + couche de carte thermique **D3.js KDE** (`d3-contour`).
  - Graphiques : **Recharts** (Tableau de bord / Projections / Statistiques) et **D3.js (`d3`)** (Page *Analyse de la qualité GPS* : distribution en barres et évolution temporelle mensuelle ; analyse de densité autour des arrêts).
  - Référentiel site unique : `SITE_TOSYALI` (`src/config/site.ts`, `35.77326, -0.26139`) consommé par tous les moteurs, cartes, exports KML et liens Google Maps.
- **Moteur d'Optimisation (`src/lib/optimization_engine.ts`, `src/lib/optimization.ts`, `src/lib/circuitReelStrategy.ts`) :** Pipeline modulaire `moteurOptimisation` avec interface `StrategieConstruction` (étapes `a` à `g`), intégrant la stratégie `circuit_reel` (rejeu jour par jour du planning réel) sans altérer les stratégies existantes.
- **Calculs déportés (Web Worker) :** Traitement en arrière-plan via `src/workers/realPlanning.worker.ts` (validation des fichiers de planning réel, calcul des écarts réel/théorique, construction du scénario `circuit_reel`) avec barre de progression et annulation utilisateur.
- **Import / Export :** SheetJS (`xlsx`) pour `.xlsx`/`.xls`, parseur CSV/TSV multi-délimiteurs, export CSV sécurisé anti-injection de formules (`= + - @ \t \r`), export SIG **KML** avec échappement XML strict (`escapeXml`) et repère site `SITE_TOSYALI`, export PDF de coordination terrain et génération de liens multi-étapes Google Maps pointant vers `35.77326,-0.26139`.
- **Base de données, Stockage & Temps réel :** **Supabase** (PostgreSQL / PostgREST avec comptage exact `{ count: 'exact', head: true }`, fonctions RPC `finaliser_import_planning` et `stats_planning_reel`, bucket **Supabase Storage privé `planning-reel`** pour l'archivage des fichiers d'origine + abonnements WebSocket **Realtime** sur `employes`, `points_ramassage`, `utilisateurs`, `scenarios_optimisation` et `plannings_reels_imports`).
- **Résilience locale :** Cache `IndexedDB` + miroir `localStorage` (éviction LRU sécurisée) subordonnés à Supabase, et file hors ligne idempotente (`offlineQueue`) avec détection de conflits serveur.

### 3.2 Schéma des données principales (PostgreSQL / TypeScript)
- **`Employee` (`public.employes`)** : `matricule` (`badge`), `nom`, `telephone`, `adresse`, `commune`, `daira`, `wilaya`, `region`, `latitude`/`longitude` (WGS84), `precision_m` (`gpsPrecision` en mètres), `gps_source`, `gps_niveau`, `source_localisation` (`Dossier` | `Saisi Manuel sur APP.` | `GeoCode`), `gps_revalidation_requise`, `gps_revalide_le`, `gps_revalide_par`, `repereId`, `modeRamassage` (`repere` | `domicile`), `groupeId` (`G1`..`G4`, `ADM`), `actif`, `consentementDonnees`, `updated_at`, `version`.
- **`centres_administratifs`** : Table de référence (`type_centre` : `wilaya` | `daira` | `commune`, `nom`, `wilaya`, `latitude`, `longitude`) alimentée par import CSV depuis **GADM** ou **OpenStreetMap** (sans coordonnées inventées).
- **`Repere` (`public.points_ramassage`)** : identifiant, libellé, localisation, GPS, `rayonMarcheM` (défaut `700 m`), `capaciteAttente`, `statut` (`a_valider` | `valide`), `verrouille`, `origine` (`manuel` | `genere`), `effectifRattache`, `updated_at`, `version`.
- **`Vehicule` (`public.vehicules`)** : numéro de bus, catégorie (`bus_50`, `bus_29`, `minibus_15`, `van_8`), capacité, statut (`disponible` | `maintenance`), prestataire, `coutKmDzd`, `coutFixeJourDzd`.
- **Tables de résultats persistés (`src/db/resultats_migration.sql`)** :
  - `public.scenarios_optimisation` (`id`, `nom`, `strategie`, `type_scenario`, `import_planning_id` FK `ON DELETE SET NULL`, `parametres jsonb`, `indicateurs jsonb`, `cree_par`, `cree_le`, `modifie_le`) ;
  - `public.lignes_optimisees` (`id`, `scenario_id` FK `ON DELETE CASCADE`, `shift`, `numero`, `vehicule_id`, `arrets jsonb`, `distance_km`, `duree_min`, `taux_remplissage`, `cout_dzd`) ;
  - `public.non_ramasses` (`id`, `scenario_id` FK `ON DELETE CASCADE`, `matricule`, `groupe`, `adresse`, `repere_id`, `motif`) ;
  - `public.projections_mensuelles` (`id`, `mois`, `parametres jsonb`, `synthese jsonb`, `detail_jours jsonb`, `cree_par`, `cree_le`) ;
  - `public.planning_absences` (`id`, `employee_id`, `matricule`, `date_debut`, `date_fin`, `motif`, `cree_par`, `cree_le`).
- **Tables Analyse selon Planning Réel (`src/db/planning_reel_migration.sql`)** :
  - `public.plannings_reels_imports` (`id uuid`, `nom`, `periode_debut`, `periode_fin`, `nom_fichier`, `format_detecte` : `long` | `large`, `hash_fichier` SHA-256, `nb_lignes`, `nb_employes`, `nb_rejets`, `statut` : `en_cours` | `termine` | `echec` | `annule`, `fichier_chemin` Storage, `importe_par`, `importe_le`, `version`, `updated_at`) ;
  - `public.plannings_reels_lignes` (`id`, `import_id` FK `ON DELETE CASCADE`, `matricule`, `date_jour`, `poste_reel` : `JOUR` | `SOIR` | `NUIT` | `ADM` | `REPOS` | `ABSENT`, `motif_absence`, `code_origine`, `groupe_reel`, contrainte d'unicité `(import_id, matricule, date_jour)`) ;
  - `public.plannings_reels_rejets` (`id`, `import_id` FK `ON DELETE CASCADE`, `numero_ligne`, `matricule_brut`, `motif`, `valeur_brute`) ;
  - `public.plannings_reels_mappings` (`id`, `nom`, `correspondances jsonb`, `colonnes jsonb`, `cree_le`) ;
  - `public.analyses_planning_reel` (`id`, `import_id` FK `ON DELETE CASCADE`, `parametres jsonb`, `synthese jsonb`, `cree_le`) ;
  - Fonctions RPC `finaliser_import_planning(p_import_id uuid)` et `stats_planning_reel(p_import_id uuid, p_debut date, p_fin date)` + bucket Storage privé `planning-reel`.
- **`AuditLogEntry` (`public.audit_log`)** & **`PropositionPosition` (`public.propositions_position`)** : traçabilité immuable et validation des propositions GPS.

---

## 4. Spécifications Fonctionnelles Détaillées

### 4.1 Système de Précision GPS & Revalidation (`classerPrecisionGps`)
Règles de classement évaluées par ordre strict de priorité (mémoïsées via cache invalidable) :
1. **`aucun` (Gris — « Aucun GPS »)** : coordonnées absentes, nulles ou invalides (`revalidationRequise = true`).
2. **`defaut_commune` / `defaut_daira` / `defaut_wilaya` (Rouge — « Défaut commune / daïra / wilaya »)** : `gpsSource` vaut `defaut_*` OU distance `<= tolerance_centre_admin_m` (défaut `100 m`) d'un centre administratif de référence (`revalidationRequise = true`).
3. **`suspect` (Violet — « Suspect »)** : mêmes coordonnées exactes partagées par au moins `seuil_doublons_gps` employés (défaut `10`) ayant des adresses différentes (`revalidationRequise = true`).
4. **`approximatif` (Orange — « Approximatif »)** : `gpsPrecision > seuil_precision_moyenne_m` (défaut `100 m`), ou source `geocodage_adresse` / `import` sans validation terrain.
5. **`precis` (Vert — « Précis »)** : `gpsPrecision <= seuil_precision_bonne_m` (défaut `30 m`) avec source `navigateur`, `carte` ou `manuel` validée.

Les 4 seuils sont configurables dans **Paramètres Système** et recalculent immédiatement les niveaux.

### 4.2 Gestion des Collaborateurs (`EmployeesPage`)
- **Barre de compteurs cliquables** par niveau (`Précis`, `Approximatif`, `Défaut`, `Suspect`, `Aucun GPS`, `À revalider`) filtrant instantanément la liste.
- **Menu de filtrage multi-critères (`EF-23`)** : panneau repliable avec compteur de critères actifs, puces de filtres retirables et bouton *« Réinitialiser tout »*, incluant un **menu déroulant multi-sélection « Source de localisation »** (`Dossier`, `Saisi Manuel` / `Saisi Manuel sur APP.`, `GeoCode`) avec compteurs en direct, combinable avec recherche texte, groupe, wilaya/daïra/commune en cascade, statut GPS, niveau GPS, interrupteur **« À revalider uniquement »**, mode de ramassage, complétude/anomalies et tri par niveau GPS.
- **Source des données de localisation (`sourceLocalisation`)** : sélectionnable par liste déroulante directement en ligne dans le tableau (lecture seule pour `lecteur`), dans la fiche employé et dans la modale de correction GPS ; alimentée automatiquement par l'import (`Dossier`), le géocodage (`GeoCode`) et le portail public / saisie sur application (`Saisi Manuel sur APP.`).
- **Colonne « Précision GPS »** : badge couleur + libellé textuel explicite et infobulle (source, précision en mètres, date de validation, diagnostic détaillé).
- **Table virtualisée** pour l'affichage fluide des grands effectifs sans troncature arbitraire.
- **Export CSV ciblé & sécurisé (`EF-26`, `ENF-24`)** : bouton **« Exporter résultat filtré »** exportant strictement la vue filtrée active (en conservant la détection globale `suspect`), **« Exporter sélection »**, **« Exporter la liste à traiter »**, encodage UTF-8 BOM, neutralisation systématique des formules (`= + - @ \t \r`), journalisation d'audit (`EXPORT_RESULTAT_FILTRE_CSV`) et masquage RBAC `lecteur`.
- **Actions en masse** : « Sélectionner filtrés », « Marquer à revalider », « Voir sur la carte », activation/désactivation et affectation de groupe avec confirmation Supabase avant mise à jour de l'interface (ou mise en file hors ligne en cas de coupure réseau).
- **Modale intégrée « Corriger la position »** : carte Leaflet interactive avec marqueur déplaçable, saisie décimale / DMS / lien Google Maps ou OpenStreetMap, vérification d'appartenance au contour de la wilaya déclarée (`isPointInWilayaContour`), mise à jour vers `gpsSource = manuel` et `sourceLocalisation = Saisi Manuel sur APP.`, recalcul du niveau, écriture Supabase confirmée et entrée dans le journal d'audit.

### 4.3 Tableau de Bord & Analyse de la Qualité GPS (`DashboardPage` & `GpsQualityAnalysisPage`)
- **Tableau de bord** :
  - Panneau KPI de synthèse en tête de page (employés géolocalisés vs non géolocalisés, taux de précision GPS, positions par défaut) ;
  - **Bandeau d'alerte dynamique** déclenché dès que le taux de positions par défaut dépasse **10 %**, avec bouton de redirection directe vers `Employés` pré-filtré sur **« À revalider »**.
- **Page « Analyse GPS » (D3.js)** :
  - Graphique à barres D3.js de répartition des niveaux (`Précis`, `Approximatif`, `Défaut`, `Suspect`, `Aucun GPS`) ;
  - Graphique multi-séries D3.js d'évolution mensuelle de la qualité GPS ;
  - Tableau récapitulatif des dossiers prioritaires (coordonnées masquées pour `lecteur`).

### 4.4 Portail Public Salarié (FR / EN / AR)
- Le portail public (`PublicCollectPage`), accessible sans authentification (`?public=1`), est disponible en **Français, Anglais et Arabe (avec bascule RTL automatique)** et offre **4 modes de localisation** : sélection dans la **liste des repères** existants, **géolocalisation GPS** du navigateur, pointage/déplacement sur **carte interactive**, et **saisie manuelle** (coordonnées décimales, DMS ou lien Google Maps / OpenStreetMap), accompagnés d'un **bandeau d'alerte trilingue** affiché automatiquement lorsque la position enregistrée du salarié est par défaut, suspecte ou marquée à revalider.
- **Authentification matricule + année de naissance (`src/lib/birthYear.ts`) :** saisie souple (`EMP-XXXX` ou chiffres) et normalisation automatique des chiffres arabes/persans (`١٩٨٨` / `۱۹۹۰`), dates complètes et numéros série Excel, avec recherche en base et repli local hors-ligne fiable sans effacer le cache existant.
- **Documentation & accès terrain instantané (`src/lib/publicGuidePdfExport.ts`, `src/lib/publicQrCode.ts`) :** téléchargement en un clic du **Guide d'Utilisation PDF Trilingue (FR / EN / AR)** et génération intégrée d'un **Code QR** pointant directement vers le portail public (`?public=1`).
- Sauvegarde directe dans Supabase (ou mise en file hors ligne si déconnecté) avec mise à jour de `gpsSource`, `gpsNiveau`, `sourceLocalisation = Saisi Manuel sur APP.`, `gpsRevalidationRequise = false`, `gpsRevalideLe` et `gpsRevalidePar`.

### 4.5 Points de Ramassage & Clustering Spatial (`ReperesPage`)
- Algorithme inspiré DBSCAN + sélection du médoïde :
  - Priorité aux repères verrouillés ;
  - Seuil minimum de **2 salariés (EF-95)** dans le rayon de marche (`700 m` par défaut) ;
  - Salariés isolés basculés automatiquement en `modeRamassage = 'domicile'` (**EF-96**).
- **Contrôles directs sur la carte interactive (`ReperesPage`) :**
  - Recherche rapide, sélection et définition d'un **point de ramassage par défaut** dans l'application ;
  - Validation directe d'un arrêt comme **départ de ligne dédiée aller/retour (`est_depart_circuit`)** et **renommage direct sur la carte**, tout en masquant la liste superposée « Départ(s) ligne » afin de préserver la lisibilité de la carte ;
  - Déplacement direct d'un marqueur sur la carte, enregistrement confirmé des nouvelles coordonnées, couche thermique **D3.js** de densité des salariés autour des points de ramassage, dérogation Administrateur avec modale de confirmation pour modifier un repère figé et interdiction absolue de suppression SQL des repères figés/permanents.

### 4.6 Planning 6×2 / 5×2 & Absences (`PlanningPage`)
- Cycle continu **3×8 (6×2 sur 8 jours)** : `REPOS, REPOS, NUIT, NUIT, JOUR, JOUR, SOIR, SOIR` garantissant 24h/24 exactement 1 groupe en NUIT, 1 en JOUR, 1 en SOIR et 1 en REPOS (calibré sur `2026-11-11`).
- Équipe `ADM` en **5×2** (`JOUR` du dimanche au jeudi, `REPOS` vendredi et samedi).
- Déduction automatique des absences planifiées (`congés`, `formation`, `maladie`, `mission`) persistées dans `public.planning_absences`.

### 4.7 Moteur d'Optimisation Modulaire (`OptimizationPage` & `optimization_engine.ts`)
- **Contrôle qualité GPS pré-calcul** : avertissement avant lancement si des employés actifs sont en position par défaut, suspecte ou sans GPS, avec liste nominative et option **`inclure_positions_par_defaut`** (activée par défaut).
- **Pipeline `moteurOptimisation` (étapes `a` à `g`)** et interface `StrategieConstruction` :
  - Algorithmes : **Sweep** (balayage polaire) et **Clarke & Wright Savings** ;
  - Amélioration locale **2-opt** et **Or-opt**, calcul rétrograde des horaires et gestion du mode aller-retour couplé ;
  - Stratégies : `minimiser_bus`, `remplissage_uniforme`, `minimiser_km`, `minimiser_cout` (coût fixe + coût/km en DZD), `groupement_commune`, `circuits_fixes`, `planning_reel`, `circuits_nommes` ;
  - Partage multi-bus des repères saturés, ajustements manuels inter-lignes, réaffectation manuelle des non-ramassés, exports CSV, KML et Google Maps pointant vers `SITE_TOSYALI` (`35.77326, -0.26139`).

### 4.8 Parc Véhicules, Projections Mensuelles & Statistiques
- Gestion du parc (`Vehicules`) et redimensionnement en masse multi-gabarits (`50`, `29`, `15`, `8` places).
- Simulation mensuelle complète sur les 3 relèves (`JOUR`, `SOIR`, `NUIT`) avec cache d'empreinte de composition, pics de flotte par type, budget DZD et sauvegarde persistante dans `public.projections_mensuelles`.
- Statistiques multi-wilayas filtrables (`jour`, `7j`, `30j`, `tout`).

### 4.9 Persistance des Résultats, Synchronisation & Résilience Hors Ligne
**Source unique de vérité :** Supabase est la source unique de vérité pour l'ensemble des données métier et des résultats calculés ; le stockage local (`IndexedDB` / `localStorage`) n'agit qu'en tant que cache de lecture et file d'attente hors ligne.

1. **Tables Supabase dédiées (`src/db/resultats_migration.sql`) :**
   - `public.scenarios_optimisation` (`id`, `nom`, `strategie`, `parametres jsonb`, `indicateurs jsonb`, `cree_par`, `cree_le`, `modifie_le`) ;
   - `public.lignes_optimisees` (`id`, `scenario_id` FK `ON DELETE CASCADE`, `shift`, `numero`, `vehicule_id`, `arrets jsonb`, `distance_km`, `duree_min`, `taux_remplissage`, `cout_dzd`) ;
   - `public.non_ramasses` (`id`, `scenario_id` FK `ON DELETE CASCADE`, `matricule`, `groupe`, `adresse`, `repere_id`, `motif`) ;
   - `public.projections_mensuelles` (`id`, `mois`, `parametres jsonb`, `synthese jsonb`, `detail_jours jsonb`, `cree_par`, `cree_le`) ;
   - `public.planning_absences` (`id`, `employee_id`, `matricule`, `date_debut`, `date_fin`, `motif`, `cree_par`, `cree_le`).
2. **Sauvegarde & chargement dans l'interface :**
   - Boutons **« Enregistrer le scénario »** et **« Charger un scénario »** dans `OptimizationPage` ;
   - Persistance systématique des scénarios, projections mensuelles, absences planifiées et ajustements manuels (réaffectations d'arrêts, partage multi-bus, réaffectations de non-ramassés).
3. **Écritures confirmées avant affichage :**
   - Toute opération d'écriture attend la confirmation effective de Supabase avant d'être validée dans l'interface ;
   - En cas d'échec serveur, la modification locale est annulée (rollback) et une erreur explicite est affichée directement dans la page (jamais de `window.alert`, `window.confirm` ou `window.open`).
4. **Aucun réécrasement par les données d'origine :**
   - Au démarrage, les données sont chargées en priorité depuis Supabase ;
   - Aucune donnée de démonstration ou d'origine ne s'injecte ni ne réécrase des données existantes ; l'initialisation d'un jeu de démonstration n'est autorisée que si les tables sont **vides** ET sur **action explicite d'un Administrateur** dans *Paramètres & Audit*.
5. **Realtime étendu :**
   - Conservation des abonnements temps réel existants sur `employes`, `points_ramassage` et `utilisateurs`, et ajout d'un abonnement temps réel sur `scenarios_optimisation`.
6. **File hors ligne idempotente (`offlineQueue`) & gestion des conflits :**
   - Chaque opération en attente comporte un identifiant unique d'idempotence (`idempotencyKey`), un horodatage (`timestamp`) et un numéro de version (`baseVersion` / `baseUpdatedAt`) ;
   - À la reconnexion, les opérations sont rejouées dans leur ordre chronologique exact (FIFO), sans doublon ;
   - En cas de conflit détecté (ligne modifiée côté serveur entre-temps), aucun écrasement silencieux n'a lieu : une modale intégrée propose explicitement **« Garder ma version »** ou **« Garder la version serveur »** ;
   - Un **indicateur permanent d'état de synchronisation** dans la barre supérieure affiche en continu **`synchronisé`**, **`en attente (n)`** ou **`erreur`**.

### 4.12 Analyse selon planning réel & Scénario « Circuit réel » (`RealPlanningAnalysisPage` & `circuitReelStrategy.ts`)
1. **Import guidé en 4 étapes & archivage d'origine (`RealPlanningImportWizard`) :**
   - Lecture de fichiers `.xlsx`, `.xls`, `.csv` ou `.tsv` (sélection de la feuille), calcul de l'empreinte **SHA-256** avec détection de doublon d'import (choix explicite *« Annuler »* ou *« Importer quand même »*) et archivage du fichier source dans le bucket privé Supabase Storage **`planning-reel`** ;
   - Détection automatique du format **`long`** (1 ligne par employé × jour) ou **`large`** (1 ligne par employé, 1 colonne par jour : dates complètes ou numéros `1..31` avec sélection du mois et de l'année), normalisation souple des matricules (`EMP-0123` / `0123` / `123`) et des dates (`jj/mm/aaaa`, `aaaa-mm-jj`, dates numériques Excel) ;
   - Écran de **correspondance des codes** listant chaque code distinct et son nombre d'occurrences : pré-remplissage strictement limité aux codes sans ambiguïté (`J`, `JOUR`, `S`, `SOIR`, `N`, `NUIT`, `R`, `REPOS`, `ADM`, `CP`, `CONGE`, `FORM`, `MISSION`) ; les codes ambigus (tel que `M`) restent obligatoirement à arbitrer par l'utilisateur, avec sauvegarde et réutilisation de profils dans `plannings_reels_mappings` ;
   - Aperçu des 20 premières lignes interprétées, compteurs de validation, téléchargement CSV sécurisé des rejets, traitement dans un **Web Worker** avec progression et annulation, écriture par **lots de 1 000 lignes** idempotents (`ON CONFLICT (import_id, matricule, date_jour)`) permettant la reprise après coupure réseau sans doublon, finalisation transactionnelle via **`finaliser_import_planning`**, et modale de confirmation en cas de **chevauchement de période**.
2. **Tableau de bord d'analyse & écarts réel / théorique (`RealPlanningAnalysisPage`) :**
   - Agrégation côté base via la RPC **`stats_planning_reel`** pour tracer les courbes d'effectifs réels journaliers par poste (`JOUR`, `SOIR`, `NUIT`, `ADM`, `REPOS`, `ABSENT`), mettre en évidence les pics et creux et exporter le tableau détaillé ;
   - Comparaison **planning réel vs planning théorique** (`getGroupShift`, cycle `6×2` calibré sur `2026-11-11` et `ADM 5×2`) calculée en Web Worker et mise en cache dans `analyses_planning_reel` (taux d'écart par jour, par groupe et par employé) ;
   - Contrôle qualité GPS des employés réellement présents (`classerPrecisionGps`), répartition par mode de ramassage (`repere` vs `domicile`), action groupée *« Marquer à revalider »*, et cartographie **Leaflet + Supercluster + couche thermique D3 KDE** filtrable par poste, date, groupe et découpage administratif ;
   - Masquage strict des coordonnées GPS individuelles et numéros de téléphone pour le rôle **`lecteur`** (vues, carte, exports CSV).
3. **Scénario d'optimisation « Circuit réel » (`circuit_reel`) :**
   - Nouvelle stratégie **`circuit_reel`** implémentant `StrategieConstruction` sans modifier `planning_reel` ni les autres stratégies existantes ; nom par défaut modifiable *« Circuit réel selon planning réel — {début} → {fin} »*, `type_scenario = 'circuit_reel'`, `import_planning_id` renseigné, statut initial `brouillon` ;
   - Paramètres configurables : seuil de présence minimal par poste (défaut `3` jours), algorithme (`sweep` / `savings`), option `inclure_positions_par_defaut` (avec avertissement nominatif), mode `jour_type` (défaut) ou comparaison `dates_choisies` (3 à 5 dates représentatives), graine déterministe ;
   - Construction déterministe par poste (`JOUR`, `SOIR`, `NUIT`) via le moteur existant, signalement des circuits sous `seuil_min_employes`, puis **rejeu jour par jour** du planning réel affectant les employés en écart de shift au circuit le plus proche ayant une place libre (ou en non-ramassés `ecart_shift_sans_place`) ;
   - Affichage du badge **« Circuit réel »**, du lien vers l'analyse source dans `OptimizationPage` et mention de la période analysée dans les exports existants (CSV, KML, Google Maps, PDF).
4. **Traçabilité & conservation :**
   - Journalisation dans `audit_log` (`IMPORT_PLANNING_REEL`, `SUPPRESSION_IMPORT_PLANNING_REEL`, `TELECHARGEMENT_FICHIER_PLANNING`, `CREATION_SCENARIO_CIRCUIT_REEL`) et paramètre de durée de conservation des fichiers et lignes de planning réel dans *Paramètres & Audit* (affiché `« à définir »` tant que l'administrateur n'a pas fixé de durée explicite).

---

## 5. Règles Métier, Sécurité & Conformité

| Code | Exigence | Mise en œuvre |
| :--- | :--- | :--- |
| **EF-03 / EF-05** | Qualité & Zone GPS | Validation dans les contours de wilaya et contrôle hors-mer (`34.0–37.5`, `-1.5–1.5`). |
| **GPS-01..05** | Précision & Revalidation | Classification mémoïsée `classerPrecisionGps`, détection centres admin OSM/GADM, alerte > 10 % Dashboard, bandeau Portail Public et pré-check Optimisation. |
| **EF-14 / ENF-05** | Traçabilité | Journal d'audit (`audit_log`) immuable, pseudonymisé et horodaté des opérations critiques, exportable en CSV. |
| **EF-94** | Déplacement important | Signalement prioritaire des propositions GPS > 5 km. |
| **EF-95 / EF-96** | Clustering & Isolés | Minimum 2 employés par repère (rayon 700 m), prise en charge à domicile en premier arrêt pour les isolés. |
| **ENF-24** | Sécurité Export CSV | Neutralisation systématique des préfixes de formules (`=`, `+`, `-`, `@`, `\t`, `\r`). |
| **PERS-01..06** | Persistance & Hors Ligne | Source unique Supabase (`resultats_migration.sql`), écritures confirmées avec rollback, interdiction d'écrasement par seed, file hors ligne idempotente FIFO, résolution explicite des conflits serveur et indicateur permanent de synchronisation. |
| **SITE-01** | Coordonnées Site Unique | Constante unique `SITE_TOSYALI` (`src/config/site.ts` : `35.77326, -0.26139`) utilisée par tous les moteurs, cartes, exports KML et liens Google Maps. |
| **AUTH-01 / RBAC** | Séparation Public / Gestion | Portail Public ouvert sans mot de passe (`?public=1`), Espace Gestion verrouillé par Nom/E-mail + Mot de passe SHA-256 contre `public.utilisateurs` (auto-déconnexion temps réel si compte désactivé). |
| **Sécurité (à venir)** | Durcissement Auth & RLS | La migration vers **Supabase Auth**, les **politiques RLS différenciées par rôle** et le **renforcement des mots de passe** sont prévus dans une version ultérieure. |
| **Loi 18-07** | Protection & Rétention des Données | Consentement explicite et cloisonnement RBAC (`lecteur` sans coordonnées ni téléphone). Politique de conservation et d'anonymisation : **données conservées pendant toute la durée d'emploi actif** ; **numéro de téléphone supprimé sous 30 jours après désactivation** ; **anonymisation des comptes désactivés sous 30 jours avec identifiant irréversible** ; **coordonnées GPS brutes des propositions traitées purgées sous 30 jours** ; **journal `audit_log` immuable et pseudonymisé** ; **retrait de consentement appliqué sous 30 jours et journalisé dans `audit_log`**. *Note : l'exécution automatique planifiée de ces purges et anonymisations est prévue dans une version ultérieure.* |
| **I18N-01** | Multilingue & Anti-réécriture | Espace Gestion bilingue FR/EN, Portail Public trilingue FR/EN/AR (RTL) via `tr3()`, directives `notranslate` et `<meta name="google" content="notranslate">` empêchant Google Translate d'altérer l'interface. |
| **Iframe-Safe UI** | Ergonomie | Aucune boîte de dialogue bloquante (`window.alert` / `confirm` / `open`), modales intégrées, navigation latérale gauche rétractable (`256 px` / `72 px`) et tiroir mobile responsive. |
| **PR-01** | Import multi-formats & SHA-256 | Prise en charge `.xlsx`/`.xls`/`.csv`/`.tsv`, détection auto `long` / `large` (dates ou jours `1..31` + mois/année), empreinte SHA-256 anti-doublon et archivage du fichier original dans le bucket privé `planning-reel`. |
| **PR-02** | Correspondance sans invention | Pré-remplissage limité aux codes non ambigus ; codes ambigus (`M`, etc.) obligatoirement choisis par l'utilisateur avant import ; profils réutilisables dans `plannings_reels_mappings`. |
| **PR-03** | Résilience & idempotence d'import | Exécution Web Worker annulable, upsert par lots de 1 000 lignes sur clé unique `(import_id, matricule, date_jour)`, reprise après coupure réseau sans doublon, finalisation transactionnelle `finaliser_import_planning` et confirmation sur chevauchement de période. |
| **PR-04** | Agrégation SQL & écarts théoriques | Courbes d'effectifs calculées via la RPC `stats_planning_reel` ; écarts réel vs théorique (`getGroupShift`) calculés en Web Worker et mis en cache dans `analyses_planning_reel`. |
| **PR-05** | Qualité GPS & cartographie | Diagnostic GPS des présents (`classerPrecisionGps`), action groupée *« Marquer à revalider »* et carte Leaflet + Supercluster + D3 KDE filtrable par poste, date et territoire. |
| **PR-06** | Stratégie `circuit_reel` | Stratégie déterministe `circuit_reel` (`StrategieConstruction`) construisant les circuits par poste (`>= N` jours), rejouant jour par jour avec réaffectation des écarts de shift (ou `ecart_shift_sans_place`) et comparaison optionnelle `dates_choisies`. |
| **PR-07** | Traçabilité & intégration scénario | Scénario enregistré avec `type_scenario = 'circuit_reel'` et `import_planning_id`, badge dédié, lien vers l'analyse source et mention de période dans les exports CSV/KML/Google Maps/PDF. |
| **PR-08** | RBAC & confidentialité `lecteur` | Écriture réservée à `admin` et `planificateur` ; rôle `lecteur` en lecture seule avec masquage strict des coordonnées GPS et numéros de téléphone sur les tableaux, la carte et les exports CSV. |
| **PR-09** | Audit & rétention explicite | Événements d'audit (`IMPORT_PLANNING_REEL`, `SUPPRESSION_IMPORT_PLANNING_REEL`, `TELECHARGEMENT_FICHIER_PLANNING`, `CREATION_SCENARIO_CIRCUIT_REEL`) et durée de conservation affichée « à définir » jusqu'au choix explicite de l'administrateur. |
| **PR-10** | Indicateur temps réel & sync | Abonnement Realtime sur `plannings_reels_imports` et reflet de l'import en cours ou en erreur dans l'indicateur de synchronisation de `WorkspaceTopBar`. |
| **MAP-01..03** | Carte interactive Repères | Définition du point de ramassage par défaut, validation directe comme départ de ligne dédiée aller/retour (`est_depart_circuit`), renommage sur carte et masquage de la liste flottante « Départ(s) ligne ». |
| **PUB-01..03** | Portail Public, PDF & QR | Connexion matricule + année de naissance normalisée (`birthYear.ts`), téléchargement PDF du guide trilingue FR/EN/AR (`publicGuidePdfExport.ts`) et génération de Code QR (`publicQrCode.ts`). |
| **SYNC-01..02** | Relais Proxy & Bot 48h | Bascule automatique vers `/api/supabase-proxy` (`server.ts`, `resilientSupabaseFetch`) lorsque le navigateur ne joint pas directement Supabase, Bot Autonome 48h (`server/syncBot.ts`) et statut réseau exact (`Connecté` / `Hors ligne / Erreur`). |

---

## 6. Critères d'Acceptation et Tests de Vérification

1. Compilation TypeScript stricte (`npm run lint` / `tsc --noEmit`) et build de production Vite (`npm run build`) sans erreur.
2. Tests unitaires de classification GPS validés :
   - Centre commune → badge rouge `Défaut commune` ;
   - GPS navigateur `15 m` → badge vert `Précis` ;
   - Géocodage adresse `250 m` → badge orange `Approximatif` ;
   - ≥ 10 employés aux mêmes coordonnées avec adresses différentes → badge violet `Suspect` ;
   - Neutralisation CSV des formules (`=SUM(...)` → `'=SUM(...)`) et échappement XML strict dans les exports KML.
3. Cohérence des compteurs, comptage exact Supabase (`head: true`), filtres (« À revalider uniquement ») et mise à jour temps réel multi-onglets via Supabase Realtime (`employes`, `points_ramassage`, `utilisateurs`, `scenarios_optimisation`).
4. Masquage effectif des coordonnées GPS et téléphones pour le rôle `lecteur` sur toutes les vues, popups cartographiques et exports CSV filtrés ou sélectionnés.
5. Filtrage multi-critères par **Source de localisation** (`Dossier`, `Saisi Manuel`, `GeoCode`) combiné aux filtres géographiques/groupes et export CSV strictement limité au résultat filtré avec neutralisation des formules.
6. Cloisonnement strict Portail Public (matricule + année de naissance, trilingue FR/EN/AR + RTL, Guide PDF + Code QR) vs Espace Gestion (connexion Nom/E-mail + Mot de passe par profil Administrateur / Planificateur / Lecteur, onglet *Paramètres & Audit* réservé à l'Administrateur).
7. Navigation latérale gauche validée sur desktop (`1440 px`, `1280 px`, mode réduit `72 px`) et tiroir mobile (`390 px`), sans débordement horizontal ni erreur console.
8. Non-régression des scénarios du moteur d'optimisation (< 1 % de variance entre l'ancien et le nouveau pipeline modulaire).
9. **Persistance** : toute écriture (modification d'employé ou de repère, enregistrement et rechargement de scénario d'optimisation, projection mensuelle, absence planifiée, ajustement manuel) attend la confirmation de Supabase (rollback + erreur intégrée en cas d'échec), persiste après un rechargement complet de la page et est visible depuis un second navigateur ; aucune donnée d'origine ou de démonstration ne réécrase jamais les données présentes.
10. **Coupure réseau & Relais Serveur** : en mode hors ligne complet, le cache local reste préservé sans effacement ni `console.error` parasite, et les opérations passent en file `offlineQueue` (rejeu FIFO + résolution des conflits serveur). Lorsque seul le trajet navigateur → Supabase est bloqué, le relais `/api/supabase-proxy` prend le relais automatiquement et *Paramètres & Audit* affiche l'état exact (`Connecté` ou `Hors ligne / Erreur`).
11. **Site** : les coordonnées finales **`35.77326, -0.26139`** sont centralisées exclusivement dans `SITE_TOSYALI` (`src/config/site.ts`) ; une recherche globale confirme l'absence totale d'anciennes coordonnées du site dans le code et la documentation ; les cartes Leaflet, l'écran Paramètres, les exports KML et les liens Google Maps pointent exactement vers **`35.77326, -0.26139`**.
12. **Import Planning Réel & archivage** : un fichier au format large (`.xlsx`) contenant un code ambigu (`M`) est détecté automatiquement, bloque la validation tant que `M` n'est pas mappé, archive le fichier source dans `planning-reel`, crée l'import finalisé via `finaliser_import_planning` et reste téléchargeable après rechargement complet.
13. **Résilience réseau & chevauchement** : une coupure réseau survenant pendant l'envoi d'un lot affiche l'erreur intégrée et le bouton *« Reprendre l'import »*, puis termine l'import sans créer aucun doublon ; un ré-import sur une période chevauchante affiche la modale de confirmation de remplacement avant écriture.
14. **Analyse & scénario `circuit_reel`** : les écarts réel/théorique correspondent exactement au cycle 3×8/5×2 (`getGroupShift`) ; à graine identique, `buildCircuitReelScenario` produit des circuits et indicateurs strictement déterministes, réaffecte les écarts de shift sur les places libres (ou classe `ecart_shift_sans_place`), enregistre le scénario (`type_scenario = 'circuit_reel'`, `import_planning_id`) et affiche le badge « Circuit réel » après rechargement.
15. **Confidentialité `lecteur` & benchmarks** : sous le rôle `lecteur`, les actions d'import/création sont absentes et aucune coordonnée GPS brute ni aucun numéro de téléphone n'est exposé dans la vue « Analyse selon planning réel » ou ses exports ; les mesures réelles de performance (500, 2 000 et 5 000 employés × 90 jours) sont documentées dans `docs/BENCHMARKS_PLANNING_REEL.md`.
16. **Suite de tests automatisés `v3.8-stable`** : **40/40** tests unitaires Vitest et **11/11** parcours E2E Playwright validés sans erreur, ainsi que la conformité **14/14** des tables SQL Supabase.

---

## 7. Journal de Révision `v3.9-stable` (2026-12-30) — Architecture Plesk / AI Studio & Contrôles Obligatoires

### 7.1 Répartition exacte des hébergements
- **Application publiée AI Studio (`https://ttaopti.ai.studio`)** : hébergée sur l'infrastructure **Google Frontend / Cloud Run** (processus `node server.ts` servant `dist/` + proxy tuiles/OSRM).
- **Serveur API & Base MySQL (`https://transport.opti.geocimetiere.org/api`)** : hébergé sur **Plesk** (`nginx` / `PleskLin`, **PHP 7.4.33** strict, PDO MySQL `utf8mb4`).
- **Protection bot Plesk (`Imunify360 WebShield / wsidchk`)** : les requêtes `fetch` cross-origin non exemptées depuis AI Studio ou `curl` peuvent recevoir un défi HTML (`One moment, please...`) au lieu de JSON, provoquant `TypeError: Failed to fetch` côté navigateur. Le domaine principal (`same-origin`) franchit le défi une fois le navigateur validé.

### 7.2 Changements vérifiés (2026-12-30)
- **`src/App.tsx`** : garde `if (!getApiAuthToken()) return;` en tête de `handleRefreshFromSupabase` pour supprimer les rafales `401` sur les routes admin lorsque l'utilisateur est sur le portail public (`?public=1`) ou déconnecté.
- **`api/index.php`** : maintien de la compatibilité stricte PHP 7.4.33 (`declare(strict_types=1);`, aucune syntaxe PHP 8, aucune fuite `$e->getMessage()`), route publique dédiée `POST /api/public/collect` (validation matricule + année de naissance + bornes GPS Algérie), et **liste blanche CORS stricte** (orig. AI Studio `*.ai.studio` + URLs Cloud Run explicites de cette application uniquement, sans wildcard `*.run.app`).
- **`src/lib/supabase.ts`** : conservation des erreurs réseau propagées (`TypeError: Failed to fetch`) conformément au contrat des tests de régression.
- **`server.ts`** : chargement dynamique (`await import('vite')`) uniquement hors production (`!isProd`) et journalisation propre des erreurs fatales au démarrage pour fiabiliser les démarrages à froid Cloud Run.

### 7.3 Protocole de contrôle obligatoire après chaque modification
1. Tests unitaires & régression : `npx vitest run` (**43/43** requis).
2. Contrôle TypeScript strict : `npm run lint` (`tsc --noEmit`).
3. Compilation production : `npm run build` (`vite build`, vérifier `dist/index.html`).
4. Vérification serveur production : démarrage court `NODE_ENV=production node server.ts` (`GET /` → `200`, `GET /api/health` → `200`).
5. Audit statique PHP 7.4.33 (`api/index.php`, `api/config.php`) : `declare(strict_types=1);`, zéro mot-clé/fonction PHP 8, zéro fuite `getMessage()`, delta accolades = `0` (et `php -l` réel exécuté par `.github/workflows/build-plesk.yml`).
6. Vérification de disponibilité en ligne : contrôler le code HTTP de `https://ttaopti.ai.studio` et l'absence de défi HTML (`wsidchk`) sur `https://transport.opti.geocimetiere.org/api/health`.
