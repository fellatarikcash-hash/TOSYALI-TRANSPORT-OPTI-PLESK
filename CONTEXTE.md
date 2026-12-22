# CONTEXTE.md — Journal des Modifications et Suivi d'Architecture

**Projet :** TransportOptim — Tosyali Algérie (Complexe Sidérurgique de Bethioua, Oran)  
**Dernière mise à jour :** 2026-12-10 (`v3.8-stable`)  

Ce fichier conserve le fil chronologique des décisions techniques, des modifications de code, des migrations de base de données et des actions réalisées sur le projet. Il est mis à jour après chaque étape terminée.

---

## 1. État Actuel de l'Application (Synthèse)

- **Stack Frontend :** React 19, TypeScript, Vite 8, Tailwind CSS v4, Leaflet + Supercluster, Recharts, D3.js (`d3`), SheetJS (`xlsx`), Lucide React.
- **Persistance & Source de Vérité :** Supabase (PostgreSQL + Realtime WebSocket) couplé à IndexedDB et `localStorage` (éviction LRU + file hors-ligne `offlineQueue`).
- **Site industriel de référence (`SITE_TOSYALI`, `src/config/site.ts`) :** `35.77326, -0.26139` (Bethioua, Wilaya d'Oran).

---

## 2. Historique Consolidé des Réalisations Précédentes

1. **Moteur d'optimisation modulaire (`src/lib/optimization_engine.ts`, `src/lib/optimization.ts`)**
   - Implémentation de l'interface `StrategieConstruction` et du pipeline `moteurOptimisation` en étapes `a` à `g`.
   - Rétrocompatibilité des stratégies existantes (`minimiser_bus`, `remplissage_uniforme`, `minimiser_km`, `minimiser_cout`) et ajout des scénarios `groupement_commune`, `circuits_fixes`, `planning_reel`, `circuits_nommes`.
2. **Synchronisation temps réel & persistance Supabase (`src/lib/supabase.ts`, `src/lib/storage.ts`, `src/App.tsx`)**
   - Sauvegarde automatique et synchronisation temps réel des employés, repères, flotte, ajustements manuels de lignes et paramètres d'optimisation.
3. **Nettoyage des données d'adresse**
   - Suppression des occurrences parasites `Bethioua (Oran)` dans les données adresses des collaborateurs.
4. **Système complet de Précision GPS & Revalidation**
   - Script SQL de migration `src/db/gps_precision_migration.sql` (colonnes `gps_source`, `gps_niveau`, `gps_revalidation_requise`, `gps_revalide_le`, `gps_revalide_par` sur `employes`, et table `centres_administratifs` + RLS).
   - Fonction mémoïsée `classerPrecisionGps(employe)` dans `src/lib/gpsPrecision.ts` (priorités : `aucun` → `defaut_commune/daira/wilaya` → `suspect` → `approximatif` → `precis`), import CSV `centres_administratifs` (OpenStreetMap / GADM), et neutralisation des formules CSV (`= + - @`).
   - `EmployeesPage.tsx` : barre de compteurs cliquables, filtres avancés (« À revalider uniquement », niveau, wilaya/daïra/commune), tri par niveau, colonne « Précision GPS » (badge couleur + texte + infobulle), table virtualisée, actions en masse (« Marquer à revalider », « Exporter la liste à traiter », « Voir sur la carte »), modale intégrée Leaflet « Corriger la position » avec vérification du contour de wilaya (`isPointInWilayaContour`), et masquage RBAC strict pour `lecteur` (coordonnées et téléphones masqués).
   - `DashboardPage.tsx` : KPI `% GPS précis`, compteur de positions par défaut, et bandeau d'alerte dynamique lorsque le taux de GPS par défaut dépasse 10 % avec lien direct vers `Employés > À revalider`.
   - `OptimizationPage.tsx` : avertissement pré-calcul si des employés actifs sont en position par défaut, suspecte ou sans GPS, avec liste nominative et option `inclure_positions_par_defaut` (activée par défaut).
   - `PublicCollectPage.tsx` : bannière bilingue FR/AR invitant l'employé en position par défaut/à revalider à confirmer ou corriger son point de ramassage et mise à jour des métadonnées de précision GPS.
   - `SettingsAndAuditPage.tsx` : édition des 4 seuils de classification GPS et import CSV `centres_administratifs`.
5. **Page d'Analyse de la Qualité GPS avec D3.js (`src/pages/GpsQualityAnalysisPage.tsx`)**
   - Graphique à barres D3.js de distribution des niveaux (`Précis`, `Approximatif`, `Défaut`, `Suspect`, `Aucun GPS`) et graphique multi-séries de tendances mensuelles, avec tableau détaillé respectant le masquage RBAC `lecteur`.

---

## 3. Journal de Progression — Chantier Documentation, Données & Export Git

- [x] **Étape 1 :** Création initiale du fichier `CONTEXTE.md` à la racine du projet.
- [x] **Étape 2 :** Mise à jour complète de `CAHIER_DES_CHARGES.md` (v3.2) et alignement de `RECOMMENDED_SUPABASE_SQL` (`src/lib/supabase.ts` : ajout des 5 colonnes GPS sur `employes`, table `centres_administratifs` et règles RLS).
- [x] **Étape 3 :** Intégration structurée du Cahier des Charges aux données de l'application (`src/lib/cahierDesCharges.ts`, `StorageService`, `App.tsx`, visionneuse/export JSON & Markdown dans `SettingsAndAuditPage.tsx`, mise à jour `README.md`).
- [x] **Étape 4 :** Vérification finale (`npm run build` + `tsc --noEmit` sans erreur), exclusion `.aistudio/` dans `.gitignore`, initialisation du dépôt Git local (`git init -b main`) et commit complet prêt pour `git push` vers GitHub.
- [x] **Étape 5 :** Audit complet et correction de bugs :
  - `src/lib/supabase.ts`, `src/lib/geo.ts` & `src/App.tsx` : nettoyage systématique via `cleanAddressString` (échappement RegExp, suppression définitive de la duplication progressive `, Commune (Wilaya)` et des résidus `Bethioua (Oran)`), propagation des métadonnées GPS (`precision_m`, `gps_source`, `gps_niveau`, `gps_revalidation_requise`) dans `batchUpdateEmployeesGpsInSupabase`, et option `skipRemoteSync` dans `handleSaveEmployees` pour supprimer les upserts complets redondants.
  - `src/lib/geo.ts` (`validateTerrestrialGps`) : correction du contrôle côtier Méditerranée pour ne plus rejeter à tort les communes littorales de Mostaganem (`Mostaganem Ville`, `Kheireddine`, `Sidi Lakhdar`, `Hadjadj`).
  - `src/pages/GpsQualityAnalysisPage.tsx`, `DashboardPage.tsx`, `EmployeesPage.tsx`, `OptimizationPage.tsx` : mémoïsation de `gpsConfig` (`useMemo`), évitant la reconstruction des graphiques D3.js et les recalculs O(N²) au clic/filtrage ; correction du rafraîchissement d'intervalle et garde de capacité sur `DashboardPage.tsx` ; synchronisation `usersList` sur `SettingsAndAuditPage.tsx` ; icône d'erreur sur `ReperesPage.tsx`.
  - `src/lib/optimization_engine.ts` & `src/lib/optimization.ts` : filtrage des employés sans GPS/absents/en `REPOS`, calcul de capacité max flotte, gardes contre la division par zéro, `flotteSimultaneeMax = 0` si 0 lignes, et recalcul de `circuitRetourArrets` après transfert manuel.
  - `src/components/Navbar.tsx` : adaptation responsive mobile (`390×844`) sans débordement horizontal (`scrollWidth === innerWidth`).
  - **Vérifications exécutées :** assertions unitaires (`classerPrecisionGps`, `cleanAddressString`, `sanitizeCsvCell`, `moteurOptimisation`, `validateTerrestrialGps`), audit Playwright sans tête sur les 10 onglets + Portail Collecte GPS (`0` erreur console / `0` exception runtime), build Vite et lint validés.
- [x] **Étape 6 :** Ajout de la **Source des données de localisation** (`Dossier`, `Saisi Manuel sur APP.`, `GeoCode`) :
  - **Modèle & Helpers (`src/types.ts`, `src/lib/gpsPrecision.ts`) :** type `LocationDataSource`, constantes `LOCATION_DATA_SOURCES`, normalisation (`normalizeLocationDataSource`), résolution automatique (`resolveLocationDataSource`) et styles badges (`getLocationDataSourceMeta`).
  - **Supabase & Migration SQL (`src/db/gps_precision_migration.sql`, `src/lib/supabase.ts`, `src/App.tsx`) :** ajout de la colonne `source_localisation` (`VARCHAR(50) DEFAULT 'Dossier'`) dans le script de migration et le schéma SQL, détection automatique des colonnes côté client évitant toute erreur HTTP 400 avant exécution SQL, préservation des éditions en cours lors de la synchronisation initiale (`initApp`), et synchronisation Realtime `INSERT`/`UPDATE`.
  - **Alimentation automatique (`src/lib/geo.ts`, `src/lib/importParser.ts`, `src/pages/PublicCollectPage.tsx`) :** géocodage individuel/masse marqué `GeoCode`, portail public marqué `Saisi Manuel sur APP.`, imports Excel/CSV et modèles téléchargeables supportant `Source_Localisation` (défaut `Dossier`).
  - **Interface `EmployeesPage.tsx` & Export (`src/lib/export.ts`) :**
    - Liste déroulante (`Dossier`, `Saisi Manuel sur APP.`, `GeoCode`) dans la fiche employé, dans la modale Leaflet « Corriger la position », et en édition directe dans la colonne `Source Localisation` du tableau virtualisé (badge en lecture seule pour le rôle `lecteur`).
    - Filtre **« Type de saisie / Source »** avec compteurs dynamiques par catégorie.
    - Boutons **« Sélectionner filtrés »**, **« Exporter filtrés »** et **« Exporter sélection »** (CSV incluant `Source Localisation`, neutralisation des formules `= + - @` et masquage RBAC `lecteur`).
  - **Vérifications exécutées :** compilation Vite, lint strict TypeScript (`tsc --noEmit`), et test E2E Playwright sur `EmployeesPage` (`4 816` employés, mise à jour en ligne, filtrage par source, sélection des filtrés, exports CSV filtré/sélectionné, modales d'édition/correction, masquage RBAC `lecteur`, `0` erreur console / `0` exception page).
- [x] **Étape 7 :** Ajout du **Menu de filtrage multi-critères** et de l'**export CSV sécurisé du résultat filtré** dans `EmployeesPage.tsx` et `src/lib/export.ts` :
  - **Menu déroulant multi-sélection « Source de localisation » :** cases à cocher combinables pour `Dossier`, `Saisi Manuel` (`Saisi Manuel sur APP.`) et `GeoCode` avec compteurs en direct, boutons *« Tout cocher »* / *« Toutes »*, et fermeture automatique au clic extérieur ou touche `Échap`.
  - **Panneau « Menu filtrage multi-critères » repliable :** combine la sélection multiple des sources avec Groupe, Wilaya, Daïra, Commune, Statut GPS, Niveau GPS, À revalider, Mode de ramassage, Complétude/Anomalies et Recherche texte, avec badge compteur de critères actifs, puces supprimables individuellement et bouton *« Réinitialiser tout »*.
  - **Export CSV uniquement du résultat filtré (`src/lib/export.ts`) :** ajout du paramètre `allEmployeesContext` à `exportEmployeesToCsv` pour conserver la détection exacte des doublons `suspect` sur toute la base tout en n'exportant que `filteredEmployees` avec BOM UTF-8 (`\uFEFF`), neutralisation des formules (`sanitizeCsvCell` sur `= + - @ \t \r`), échappement CSV RFC-4180, audit `EXPORT_RESULTAT_FILTRE_CSV` et masquage RBAC strict (`Masqué` pour le rôle `lecteur`).
  - **Vérifications exécutées :** compilation Vite, `tsc --noEmit`, et test Playwright E2E sur filtrage combiné (`Dossier + GeoCode` + `Oran` + `G1` = `941` lignes), contrôle intégral des colonnes/lignes CSV exportées, vérification RBAC `lecteur`, réinitialisation et repli du menu (`0` erreur console / `0` exception page).
- [x] **Étape 8 :** Sauvegarde de la version stable **`v3.3-stable`** et actualisation du Cahier des Charges :
  - Actualisation de `CAHIER_DES_CHARGES.md` (`v3.3 Stable`) et de `src/lib/cahierDesCharges.ts` (intégration des spécifications `source_localisation`, menu de filtrage multi-critères et export CSV filtré sécurisé `EF-23 / EF-26`).
  - Mise à jour de `README.md` et `CONTEXTE.md`.
  - Création du commit de release stable et du tag Git annoté **`v3.3-stable`** sur la branche `main`.
- [x] **Étape 9 :** Activation de la **séparation Public / Gestion & Authentification par nom/e-mail et mot de passe** :
  - **Partie 1 — Portail Public Collecte GPS Employés (`LoginGatePage.tsx`, `Navbar.tsx`, `App.tsx`) :** accessible sans identifiant ni mot de passe via le bouton *« Accéder au portail public »* ou les URL directes (`?public=1`, `?mode=public`, `#public`, `/public`), avec en-tête minimal public (*Connexion Espace Gestion* uniquement, zéro menu d'exploitation).
  - **Partie 2 — Espace Gestion verrouillé par profil (`src/lib/auth.ts`, `src/pages/LoginGatePage.tsx`, `src/lib/storage.ts`) :** authentification par Nom d'utilisateur ou E-mail + Mot de passe (hachage SHA-256 salé) connectée aux profils existants de la table Supabase `public.utilisateurs` (`Fellah Tarik` — Administrateur, `AMINE` — Planificateur, `Lecteur` — Lecteur) avec mots de passe initiaux par rôle (`Admin@2026`, `Planif@2026`, `Lecteur@2026`) personnalisables à tout moment.
  - **Contrôle d'accès strict par profil (RBAC) :**
    - *Administrateur (Accès Total)* : accès complet aux 10 onglets dont *Paramètres & Audit*, gestion des comptes/mots de passe, Supabase et conformité.
    - *Planificateur (Opérationnel)* : accès à l'exploitation, optimisation, planning 3×8, révision GPS et projections ; accès à *Paramètres & Audit* masqué et bloqué.
    - *Lecteur (Consultation)* : accès lecture seule, *Paramètres & Audit* bloqué, et masquage RBAC strict des coordonnées GPS et numéros de téléphone.
    - Suppression du sélecteur libre de rôle dans `Navbar.tsx`, ajout du bouton *« Déconnexion »* et de la modale *« Modifier mon mot de passe »*, et synchronisation temps réel des profils Supabase (déconnexion automatique si compte désactivé/supprimé).
  - **Persistance & Migration SQL (`src/db/auth_migration.sql`, `src/lib/supabase.ts`, `src/pages/SettingsAndAuditPage.tsx`) :** migration idempotente ajoutant `mot_de_passe_hash` et `dernier_acces` sur `public.utilisateurs` avec détection automatique côté client et miroir local SHA-256 pour un fonctionnement immédiat sans erreur HTTP 400.
  - **Vérifications exécutées :** compilation Vite, `tsc --noEmit`, et tests E2E Playwright complets (portail public, `?public=1`, rejet mot de passe erroné, connexions `AMINE`, `Lecteur`, `Fellah Tarik` par nom et e-mail, masquage RBAC, modales mot de passe, `0` erreur console / `0` exception page).

- [x] **Étape 10 :** Préparation de la copie complète pour export GitHub (**`v3.4-stable`**) :
  - Actualisation de `CAHIER_DES_CHARGES.md` (`v3.4`), `src/lib/cahierDesCharges.ts`, `README.md` et `CONTEXTE.md` intégrant la séparation Public/Gestion et `src/db/auth_migration.sql`.
  - Vérification d'absence de secrets suivis (`.gitignore` excluant `.env*`, `node_modules/`, `dist/`, `.aistudio/`).
  - Réinitialisation propre du dépôt Git (`main`), commit complet et tag annoté **`v3.4-stable`** + génération d'une archive Git bundle prête à être importée ou poussée vers GitHub.
- [x] **Étape 11 :** Ajout de l'internationalisation **Français / Anglais** sur toute l'application et **Français / Anglais / Arabe (RTL)** sur la page publique :
  - **Contexte i18n partagé (`src/lib/i18n.tsx`, `src/main.tsx`) :** `I18nProvider` et hook `useI18n()` gérant `appLang` (`'fr' | 'en'`) et `publicLang` (`'fr' | 'en' | 'ar'`) avec persistance `localStorage`, synchronisation de `document.documentElement.lang`, et assistants de traduction (`tr`, `tr3`, `getLocalizedRoleLabel`, `getLocalizedRoleProfiles`, `localizeAuthError`).
  - **Portail Public trilingue (`src/pages/PublicCollectPage.tsx`, `src/components/Navbar.tsx`, `src/App.tsx`) :** sélecteur à 3 langues (**Français | English | العربية**) dans l'en-tête public et sur la carte du portail, bascule automatique `dir="rtl"` en Arabe (`dir="ltr"` en Français et Anglais), et traduction complète des libellés, alertes, étapes GPS et pied de page.
  - **Application de Gestion & Portail de Connexion bilingues FR/EN :** sélecteur **FR | EN** dans `LoginGatePage.tsx` et dans la barre de navigation authentifiée (`Navbar.tsx`), traduction des 10 onglets et de toutes les pages (`DashboardPage.tsx`, `OptimizationPage.tsx`, `PlanningPage.tsx`, `ProjectionPage.tsx`, `ReperesPage.tsx`, `EmployeesPage.tsx`, `GpsQualityAnalysisPage.tsx`, `VehiclesPage.tsx`, `StatisticsPage.tsx`, `SettingsAndAuditPage.tsx`) ainsi que des toasts et de la modale de mot de passe (`App.tsx`).
  - **Vérifications exécutées :** compilation Vite, `tsc --noEmit`, et tests E2E Playwright complets sur le portail de connexion (FR/EN), le portail public (`Français`, `English`, `العربية` + `dir="rtl"`), et les 10 onglets de l'espace gestion (FR/EN, aucun débordement horizontal, `0` erreur console / `0` exception page).
- [x] **Étape 12 :** Audit fonctionnel complet de l'application et correction des anomalies détectées :
  - **Comptage exact Supabase (`src/lib/supabase.ts`) :** remplacement de `data?.length` (plafonné à 1 000 lignes par PostgREST) par `.select('id', { count: 'exact', head: true })` dans `testSupabaseConnection()`, permettant d'afficher le véritable effectif en base (ex. `4 816` employés) et d'alléger la requête de diagnostic.
  - **Échappement XML dans l'export KML (`src/lib/export.ts`) :** ajout d'un utilitaire `escapeXml()` dans `exportScenarioToKml()` afin d'échapper `&`, `<`, `>`, `"` et `'` dans les noms d'arrêts, lignes, véhicules et scénarios (correction d'un fichier KML malformé lorsqu'un nom contient `&`).
  - **Sécurisation & réactivité RBAC des popups cartographiques (`src/components/MapViewer.tsx`) :** ajout d'un échappement HTML (`escapeHtml()`) sur les champs dynamiques des popups/info-bulles Leaflet (badges, noms, adresses, repères) et ajout de `hideSensitiveCoordinates` dans les dépendances de `renderClusters()` pour garantir la mise à jour immédiate du masquage Lecteur.
  - **Sélecteur de langue trilingue cohérent en prévisualisation Portail Public (`src/components/Navbar.tsx`) :** lorsque l'utilisateur connecté ouvre l'onglet *Portail Public*, la barre supérieure bascule automatiquement sur le sélecteur **FR | EN | عربي** relié à `publicLang` (permettant d'activer et quitter le mode Arabe RTL sans friction).
  - **Traduction complète des erreurs & menus (`src/lib/i18n.tsx`, `src/pages/PublicCollectPage.tsx`, `src/pages/EmployeesPage.tsx`) :** correction de `localizeAuthError()` pour traduire en anglais l'erreur *« Identifiant introuvable »*, traduction FR/EN/AR des messages d'erreur GPS / coordonnées manuelles et hors-ligne du Portail Public, et traduction EN des derniers libellés du menu *Source de localisation* et de la barre d'export filtré.
  - **Compteurs de profils actifs (`src/pages/SettingsAndAuditPage.tsx`) :** filtrage strict `u.statut === 'actif'` sur les compteurs des 3 cartes de rôles (*Administrateur*, *Planificateur*, *Lecteur*).
  - **Vérifications exécutées :** tests E2E Playwright couvrant les 3 rôles RBAC (`Administrateur`, `Planificateur`, `Lecteur`), le Portail Public (badge réel + invalide en FR/EN/AR + mobile 390px), les 10 modules de gestion, le filtrage multi-critères & exports CSV/KML (masquage Lecteur + XML valide), D3.js, Leaflet Supercluster, `0` erreur console, `0` avertissement, `0` exception page, `0` erreur HTTP ≥ 400.
- [x] **Étape 13 :** Protection contre la traduction automatique navigateur (Google Translate / Chrome) & correctifs d'affichage du Portail Public en anglais :
  - **Cause identifiée :** `index.html` déclarait `<html lang="en">` sans directive `notranslate`. Lorsque l'utilisateur sélectionnait `EN` sur un navigateur Chrome en français, la traduction automatique du navigateur réécrivait à la volée l'interface anglaise native vers un français approximatif (*« Anglais »*, *« L'arabe »*, *« Béthiopie »*, *« 3x8 quarts de travail »*).
  - **Protection anti-réécriture (`index.html`, `src/lib/i18n.tsx`, `src/pages/PublicCollectPage.tsx`, `src/components/Navbar.tsx`, `src/pages/LoginGatePage.tsx`) :** bascule de `<html lang="fr" translate="no" class="notranslate">`, ajout de `<meta name="google" content="notranslate" />`, synchronisation de `translate="no"` / `notranslate` dans `I18nProvider`, et ajout de `translate="no" className="notranslate"` sur le Portail Public (`lang={lang}`) et les sélecteurs de langue.
  - **Complétude trilingue de l'étape 2 (`src/pages/PublicCollectPage.tsx`) :** traduction FR / EN / AR des 5 derniers libellés résiduels (`Point de ramassage`, `Latitude`, `Longitude`, placeholders Daïra/Commune).
  - **Correction visuelle de la barre de navigation (`src/components/Navbar.tsx`) :** suppression de la troncature du logo `TransportOptim` (`shrink-0 whitespace-nowrap`) et masquage propre de la barre de défilement horizontale sous les onglets (`[scrollbar-width:none] [&::-webkit-scrollbar]:hidden`).
- [x] **Étape 14 :** Refactorisation complète de `PublicCollectPage.tsx` sur le hook `useI18n().tr3` (FR / EN / AR) :
  - **Harmonisation `useI18n().tr3` :** suppression du dictionnaire local redondant et encapsulation de l'ensemble des libellés statiques, titres, boutons, `placeholder`, `aria-label`, options de Wilaya, unités (`km`, `m`) et noms de lieux (`Bethioua`) via `tr3(fr, en, ar)`.
  - **Retraduction instantanée des messages d'état :** passage des erreurs de badge, erreurs GPS, erreurs de validation et bannières de confirmation sur des codes sémantiques résolus via `tr3()`, garantissant leur retraduction immédiate à la volée lors d'un changement de langue, ainsi que la localisation du diagnostic GPS (`localizeGpsDiagnostic`).
- [x] **Étape 15 :** Passage de la barre de navigation des pages sur le côté gauche (Sidebar verticale) dans l'Espace Gestion (`src/components/Sidebar.tsx`, `src/App.tsx`) :
  - **Barre latérale gauche fixe et rétractable (`Sidebar`) :** largeur `256px` déployée / `72px` repliée (préférence persistée dans `localStorage` avec redimensionnement automatique des cartes Leaflet/D3), regroupant les pages autorisées par rôle RBAC en 4 sections claires (*Pilotage*, *Exploitation*, *Données & Flotte*, *Administration*), l'accès rapide au *Portail Public*, ainsi que le profil utilisateur, le changement de mot de passe et la déconnexion en bas de barre.
  - **Tiroir latéral responsive sur mobile/tablette (< 1024px) :** ouverture via le bouton menu dans la barre supérieure compacte et fermeture automatique à la sélection d'une page.
  - **Barre supérieure contextuelle épurée (`WorkspaceTopBar`) :** fil d'Ariane de la page active à gauche, état de synchronisation hors-ligne, sélecteur de langue (`FR | EN`, ou `FR | EN | عربي` en mode Portail Public) et bascule *Portail Public / Retour Gestion* à droite.
- [x] **Étape 16 :** Sauvegarde de la version stable de référence **`v3.5-stable`** + Backup complet :
  - Mise à jour synchronisée des documents de référence (`CAHIER_DES_CHARGES.md` v3.5, `README.md`, `CONTEXTE.md`, pied de page `TransportOptim v3.5`).
  - Commit Git propre sur `main`, création de la branche de sauvegarde **`backup/v3.5-stable`**, du tag annoté **`v3.5-stable`** et du tag de référence **`stable-reference`**.
  - Génération de l'archive de sauvegarde complète **`backups/transportoptim-v3.5-stable.tar.gz`**, du bundle Git **`backups/transportoptim-v3.5-stable.bundle`**, de l'empreinte d'intégrité **`backups/SHA256SUMS.txt`** et du manifeste **`backups/MANIFEST_v3.5-stable.md`**.
- [x] **Étape 17 :** Autorisation Administrateur avec confirmation explicite pour modifier les points de repère figés & interdiction stricte de suppression SQL (`src/pages/ReperesPage.tsx`, `src/lib/supabase.ts`) :
  - **Modification réservée à l'Administrateur après confirmation :** tout point de repère figé (`verrouille === true` ou `estPermanent === true`) reste strictement verrouillé pour les autres profils (`planificateur`, `lecteur`). Pour un **Administrateur**, un clic sur *Modifier* ou *Déverrouiller* ouvre une modale de confirmation dédiée (*Confirmation Administrateur — Point de repère figé*). En cas d'annulation, le point reste figé ; après confirmation, le formulaire s'ouvre avec bandeau de dérogation et journalisation d'audit (`MODIFICATION_ADMIN_REPERE_FIGE`, `DEVERROUILLAGE_ADMIN_REPERE_FIGE`).
  - **Interdiction absolue de suppression SQL des points figés/permanents :** bouton *Supprimer* désactivé dans l'interface pour tout point figé/permanent, blocage en suppression individuelle et en masse, verrou logiciel + filtre SQL `.eq('verrouille', false)` dans `deleteRepereInSupabase()`, et remplacement de la purge destructive de `syncPointsRamassageToSupabase()` par un `UPSERT` non destructif (`batchUpsertReperesInSupabase`).

- [x] **Étape 18 :** Analyse selon planning réel, Web Worker, Storage privé `planning-reel` et stratégie `circuit_reel` (`src/pages/RealPlanningAnalysisPage.tsx`, `src/components/RealPlanningImportWizard.tsx`, `src/lib/realPlanning*.ts`, `src/lib/circuitReelStrategy.ts`, `src/workers/realPlanning.worker.ts`, `src/db/planning_reel_migration.sql`).
- [x] **Étape 19 :** Ergonomie carte *Repères & Regroupement* (point de ramassage par défaut, validation directe comme départ aller/retour `est_depart_circuit` sur carte, renommage inline sur carte, masquage de la liste « Départ(s) ligne ») et outils Portail Public (Guide PDF trilingue FR/EN/AR, générateur de Code QR `?public=1`, authentification matricule + année de naissance `src/lib/birthYear.ts`).
- [x] **Étape 20 :** Serveur Express résilient (`server.ts`), Bot Autonome 48h (`server/syncBot.ts`), relais `/api/supabase-proxy` (`resilientSupabaseFetch`) et correction de l'état de connexion Supabase (`Connecté` / `Hors ligne / Erreur` dans `SettingsAndAuditPage.tsx`).
- [x] **Étape 21 :** Qualification et sauvegarde **`v3.8-stable`** : 40/40 tests unitaires Vitest, 11/11 parcours Playwright E2E, `tsc --noEmit`, `npm run build` et contrôle complet sur la base réelle Supabase (14/14 tables SQL 100 % conformes).

---

## 4. Sauvegarde Stable, Backup & Export GitHub (`v3.8-stable`)

La version stable validée est figée et référencée à plusieurs niveaux :

- **Branche principale :** `main`
- **Branche de sauvegarde figée :** `backup/v3.8-stable`
- **Tag annoté de version :** `v3.8-stable`
- **Tag de référence courante :** `stable-reference`
- **Archive de backup complète :** `backups/transportoptim-v3.8-stable.tar.gz` (hors `node_modules`, `dist` et `test-results`)
- **Bundle Git autonome :** `backups/transportoptim-v3.8-stable.bundle` (historique Git intégral + branches + tags)
- **Contrôle d'intégrité & manifeste :** `backups/SHA256SUMS.txt` et `backups/MANIFEST_v3.8-stable.md`

### Restauration ou export vers GitHub
```bash
# Revenir à la version de référence à tout moment
git checkout v3.8-stable

# Pousser la version stable, la branche de backup et tous les tags vers GitHub
git remote add origin https://github.com/<votre-organisation>/<votre-depot>.git
git push -u origin main backup/v3.8-stable --tags
```

