# Manifeste de Sauvegarde & Référence — TransportOptim `v3.8-stable`

- **Application :** TransportOptim — Tosyali Algérie (Complexe Sidérurgique de Bethioua)
- **Version figée :** `v3.8-stable`
- **Tag de référence :** `stable-reference`
- **Branche de sauvegarde :** `backup/v3.8-stable`
- **Date de création :** 2026-12-10
- **Statut de validation :** Build Vite (`npm run build`) + TypeScript (`tsc --noEmit`) + 40/40 Vitest + 11/11 Playwright E2E + conformité 14/14 tables Supabase validés sans erreur

---

## Contenu validé dans cette version stable

1. **Cahier des Charges & Documentation (`CAHIER_DES_CHARGES.md`, `src/lib/cahierDesCharges.ts`, `CONTEXTE.md`, `README.md`)**
   - Spécifications fonctionnelles, techniques, SQL et critères d'acceptation synchronisés en `v3.8-stable`.
2. **Carte interactive Repères & Regroupement (`src/pages/ReperesPage.tsx`)**
   - Définition du point de ramassage par défaut, validation directe d'un point comme départ de ligne dédiée aller/retour (`est_depart_circuit`), renommage inline sur carte, masquage de la liste flottante « Départ(s) ligne », et protection stricte des repères figés/permanents.
3. **Portail Public trilingue FR / EN / AR (`src/pages/PublicCollectPage.tsx`, `src/lib/birthYear.ts`, `src/lib/publicGuidePdfExport.ts`, `src/lib/publicQrCode.ts`)**
   - Authentification matricule + année de naissance (support chiffres arabes/persans, dates et séries Excel), guide d'utilisation PDF trilingue FR/EN/AR téléchargeable et générateur de Code QR (`?public=1`).
4. **Analyse selon Planning Réel & Circuit Réel (`src/pages/RealPlanningAnalysisPage.tsx`, `src/workers/realPlanning.worker.ts`, `src/lib/circuitReelStrategy.ts`)**
   - Import `.xlsx/.xls/.csv/.tsv` en Web Worker, archivage Storage `planning-reel`, agrégation SQL `stats_planning_reel`, et stratégie déterministe `circuit_reel`.
5. **Résilience serveur & Bot Autonome 48h (`server.ts`, `server/syncBot.ts`, `src/lib/supabase.ts`, `src/pages/SettingsAndAuditPage.tsx`)**
   - Relais serveur `/api/supabase-proxy` automatique si l'accès direct navigateur est bloqué, Bot de synchronisation 48h et diagnostic exact d'état Supabase (`Connecté` / `Hors ligne / Erreur`).

---

## Fichiers de sauvegarde générés

- `backups/transportoptim-v3.8-stable.tar.gz` : archive complète des sources, migrations SQL, tests et Cahier des Charges (hors `node_modules/`, `dist/` et `test-results/`).
- `backups/transportoptim-v3.8-stable.bundle` : bundle Git autonome contenant l'historique complet, les branches (`main`, `backup/v3.8-stable`) et les tags (`v3.8-stable`, `stable-reference`).
- `backups/SHA256SUMS.txt` : empreintes cryptographiques SHA-256 des archives.

---

## Commandes de restauration & export vers GitHub

```bash
# 1. Pousser le dépôt local complet, la branche de backup et les tags vers GitHub
git remote add origin https://github.com/<votre-organisation>/<votre-depot>.git
git push -u origin main backup/v3.8-stable --tags

# 2. Ou restaurer un dépôt Git complet depuis le bundle autonome
git clone backups/transportoptim-v3.8-stable.bundle transportoptim-github
cd transportoptim-github
git remote add origin https://github.com/<votre-organisation>/<votre-depot>.git
git push -u origin --all --tags

# 3. Vérifier l'intégrité des archives de sauvegarde
sha256sum -c backups/SHA256SUMS.txt
```
