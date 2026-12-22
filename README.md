# TransportOptim — Tosyali Algérie

Plateforme complète d'optimisation du transport du personnel, de contrôle de qualité GPS et de planification des tournées pour le complexe sidérurgique **Tosyali Algérie (Bethioua, Wilaya d'Oran)**.

- **Cahier des Charges Complet :** [`CAHIER_DES_CHARGES.md`](./CAHIER_DES_CHARGES.md) (également intégré aux données applicatives et consultable dans *Paramètres Système*)
- **Journal de Contexte & Modifications :** [`CONTEXTE.md`](./CONTEXTE.md)

---

## Fonctionnalités principales

- **Tableau de bord analytique :** KPIs temps réel, `% GPS précis`, compteur de positions par défaut, bandeau d'alerte dynamique (> 10 % de positions par défaut), graphiques Recharts et carte globale interactive.
- **Analyse de la Qualité GPS (D3.js) :** Visualisation en barres de la distribution (`Précis`, `Approximatif`, `Défaut`, `Suspect`, `Aucun GPS`) et courbes d'évolution temporelle mensuelle.
- **Gestion des Collaborateurs & Précision GPS :** Classification mémoïsée `classerPrecisionGps()`, badges couleur + libellé textuel, source de localisation (`Dossier`, `Saisi Manuel sur APP.`, `GeoCode`), table virtualisée, **menu de filtrage multi-critères**, modale intégrée Leaflet avec vérification de contour de wilaya, actions en masse et export CSV filtré sécurisé anti-injection (`= + - @`).
- **Portail Public de Collecte Trilingue (FR / EN / AR RTL) :** Accès par matricule, alerte automatique si position par défaut/à revalider, choix d'arrêt existant, capture GPS navigateur, pointage OpenStreetMap et saisie manuelle / lien Google Maps, intégralement traduit via `tr3()` avec protection `notranslate`.
- **Navigation Latérale Gauche & Bilingue FR / EN :** Barre latérale verticale fixe et rétractable (`256 px` / `72 px`) organisée par sections RBAC, tiroir mobile responsive, barre supérieure contextuelle (fil d'Ariane + sélecteur de langue) et redimensionnement automatique des cartes/graphiques.
- **Clustering Spatial & Points de Ramassage :** Regroupement par rayon de marche (700 m, seuil 2 salariés), priorité aux repères verrouillés et prise en charge à domicile des salariés isolés.
- **Planning 6×2 (3×8) & 5×2 (ADM) :** Rotation continue 24/7 calibrée, gestion des absences planifiées et calcul des effectifs par relève (`07:45`, `15:45`, `23:45`).
- **Moteur d'Optimisation Modulaire (`moteurOptimisation`) :** Interface `StrategieConstruction`, *Sweep*, *Clarke & Wright Savings*, *2-opt* / *Or-opt*, 8 stratégies d'objectif dont `minimiser_cout`, contrôle qualité GPS pré-calcul (`inclure_positions_par_defaut`), ajustements manuels inter-lignes et exports CSV / KML (échappement XML strict).
- **Projections Mensuelles & Statistiques :** Simulation calendaire complète avec cache d'empreinte, dimensionnement `bus_50` / `bus_29` / `minibus_15` / `van_8` et suivi budgétaire DZD.
- **Séparation Public / Gestion & Authentification RBAC :** Portail Public Collecte GPS accessible librement (`?public=1`) et Espace Gestion verrouillé par Nom/E-mail + Mot de passe SHA-256 connecté aux profils Supabase (`Administrateur`, `Planificateur`, `Lecteur` avec masquage GPS/téléphone et blocage de *Paramètres & Audit* hors administrateur).
- **Administration, RBAC & Supabase :** Gestion des utilisateurs et mots de passe, journal d'audit exportable, conformité Loi algérienne 18-07, migrations SQL (`src/db/gps_precision_migration.sql`, `src/db/auth_migration.sql`) et synchronisation Supabase Realtime + IndexedDB.

---

## Démarrage rapide

### 1. Installation
```bash
npm install
```

### 2. Variables d'environnement
Copiez `.env.example` vers `.env` et renseignez vos clés si nécessaire (aucun secret dans Git) :
```bash
cp .env.example .env
```

### 3. Lancement en développement (port 3000)
```bash
npm run dev
```

### 4. Vérification & Build de production
```bash
npm run lint
npm run build
```

### 5. Version Stable de Référence & Backup (`v3.8-stable`)
Le dépôt Git local est sauvegardé sur la branche `main`, doublé d'une branche de sauvegarde **`backup/v3.8-stable`**, du tag annoté **`v3.8-stable`**, du tag de référence **`stable-reference`**, ainsi que d'une archive complète horodatée avec empreinte SHA-256 dans `backups/transportoptim-v3.8-stable.tar.gz` et d'un bundle Git dans `backups/transportoptim-v3.8-stable.bundle`.

Pour restaurer la version de référence à tout moment :
```bash
git checkout v3.8-stable
```

Pour pousser la copie complète, la branche de backup, les tags et le Cahier des Charges vers GitHub :
```bash
git remote add origin https://github.com/<votre-organisation>/<votre-depot>.git
git push -u origin main backup/v3.8-stable --tags
```

---

## Structure du projet

```text
├── CAHIER_DES_CHARGES.md           # Cahier des charges fonctionnel & technique (v3.8-stable)
├── CONTEXTE.md                     # Fil chronologique des modifications et étapes
├── README.md                       # Documentation de prise en main, backup et export GitHub
├── backups/                        # Archive tar.gz & bundle Git v3.8-stable + SHA-256 + manifeste
├── docs/                           # Exemples de planning réel & benchmarks
├── server.ts                       # Serveur Express (port 3000), relais proxy Supabase & Bot 48h
├── server/syncBot.ts               # Bot autonome de synchronisation Supabase (toutes les 48h)
├── .env.example                    # Modèle des variables d'environnement
├── src/
│   ├── App.tsx                     # Orchestration principale, Auth Gate, Sidebar Layout, Realtime Supabase
│   ├── types.ts                    # Modèles de données TypeScript
│   ├── db/                         # Scripts SQL idempotents Supabase (schéma complet, planning réel, GPS, auth)
│   ├── components/                 # Sidebar, Navbar, MapViewer, Wizard Planning Réel, Code QR
│   ├── lib/                        # Moteurs métier (optimisation, circuit_reel, birthYear, PDF, QR, Supabase proxy)
│   ├── workers/                    # Web Worker Planning Réel
│   └── pages/                      # Modules applicatifs (Dashboard, Employés, Analyse GPS D3, Portail Public, etc.)
└── tests/                          # Tests unitaires Vitest & tests navigateur E2E Playwright
```

