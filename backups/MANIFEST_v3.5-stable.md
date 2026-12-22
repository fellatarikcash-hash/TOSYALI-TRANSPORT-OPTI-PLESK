# Manifeste de Sauvegarde & Référence — TransportOptim `v3.5-stable`

- **Application :** TransportOptim — Tosyali Algérie (Complexe Sidérurgique de Bethioua)
- **Version figée :** `v3.5-stable`
- **Tag de référence :** `stable-reference`
- **Branche de sauvegarde :** `backup/v3.5-stable`
- **Date de création :** 2026-11-19
- **Statut de validation :** Build Vite (`npm run build`) + TypeScript (`tsc --noEmit`) + E2E Playwright validés sans erreur

---

## Contenu fonctionnel validé dans cette version de référence

1. **Navigation latérale gauche (`src/components/Sidebar.tsx`, `src/App.tsx`)**
   - Barre latérale fixe sur ordinateur (`256 px` déployée / `72 px` repliée avec persistance `localStorage` et redimensionnement automatique des cartes/graphiques).
   - Sections filtrées selon le rôle RBAC (*Pilotage*, *Exploitation*, *Données & Flotte*, *Administration*, *Accès Employés*), profil utilisateur et déconnexion intégrés en pied de barre.
   - Tiroir latéral responsive sur mobile et tablette (`< 1024 px`) + barre supérieure contextuelle compacte (`56 px`).
2. **Multilingue complet & protection navigateur (`src/lib/i18n.tsx`, `index.html`)**
   - Espace Gestion intégralement bilingue (**Français / Anglais** via `tr()`).
   - Portail Public Employés intégralement trilingue (**Français / Anglais / Arabe RTL** via `tr3()`), y compris retraduction instantanée des messages d’erreur/confirmation et diagnostic GPS.
   - Protection anti-réécriture Chrome/Google Translate (`<meta name="google" content="notranslate" />`, `translate="no"`, `class="notranslate"`).
3. **Séparation Public / Gestion & Sécurité RBAC (`src/lib/auth.ts`, `src/pages/LoginGatePage.tsx`)**
   - Portail Public accessible sans mot de passe (`?public=1`), Espace Gestion verrouillé par Nom/E-mail + Mot de passe SHA-256 connecté aux profils Supabase (*Administrateur*, *Planificateur*, *Lecteur*).
   - Masquage strict des coordonnées GPS et téléphones pour le profil *Lecteur* (vues, popups cartographiques échappées anti-XSS, exports CSV).
4. **Audit, Exports & Qualité GPS**
   - Filtrage multi-critères par **Source de localisation** (`Dossier`, `Saisi Manuel sur APP.`, `GeoCode`) et export CSV filtré anti-injection (`= + - @`).
   - Export KML sécurisé avec échappement XML (`escapeXml`), comptage exact Supabase (`head: true`), et analyse qualité GPS D3.js.

---

## Fichiers de sauvegarde générés

- `backups/transportoptim-v3.5-stable.tar.gz` : archive complète des sources, migrations SQL et documents de référence (hors `node_modules/` et `dist/`).
- `backups/transportoptim-v3.5-stable.bundle` : bundle Git autonome contenant l’intégralité des commits, branches et tags (`main`, `backup/v3.5-stable`, `v3.4-stable`, `v3.5-stable`, `stable-reference`).
- `backups/SHA256SUMS.txt` : empreintes cryptographiques SHA-256 pour vérifier l’intégrité des archives.

---

## Commandes de restauration

```bash
# 1. Restaurer depuis Git local (tag de référence)
git checkout v3.5-stable
# ou
git checkout backup/v3.5-stable

# 2. Vérifier l'intégrité des archives de sauvegarde
sha256sum -c backups/SHA256SUMS.txt

# 3. Restaurer un dépôt Git complet depuis le bundle autonome
git clone backups/transportoptim-v3.5-stable.bundle transportoptim-restore
```
