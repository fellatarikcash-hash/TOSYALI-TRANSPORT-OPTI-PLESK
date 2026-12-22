# Benchmarks réels — Analyse selon planning réel & Circuit réel

Date d'exécution : 2026-11-29T09:29:37.389Z
Environnement : Node.js v22.23.5, plateforme linux (x64), jeu synthétique 90 jours (format large).

## Mesures réelles (sans objectifs inventés)

| Employés | Jours | Cellules traitées | Détection format (ms) | Validation & parsing (ms) | Écarts réel/théorique (ms) | Construction `circuit_reel` + rejeu 90j (ms) | Total pipeline local (ms) | Circuits créés | Pic bus | RSS mémoire (Mo) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 500 | 90 | 45 000 | 21 | 130 | 346 | 276 | 772 | 46 | 16 | 262 |
| 2000 | 90 | 180 000 | 20 | 504 | 1027 | 323 | 1874 | 124 | 44 | 290 |
| 5000 | 90 | 450 000 | 49 | 857 | 2149 | 749 | 3804 | 279 | 103 | 359 |

## Notes méthodologiques
- Les mesures ci-dessus reflètent les temps CPU réels exécutés localement (hors latence réseau Supabase pour les lots de 1 000 lignes).
- Dans le navigateur, la validation, la comparaison réel/théorique et la construction `circuit_reel` s’exécutent dans un Web Worker dédié (`src/workers/realPlanning.worker.ts`) avec barre de progression et bouton d’annulation pour préserver la réactivité de l’interface.
- Les agrégations journalières par poste s’exécutent côté base via la RPC PostgreSQL `stats_planning_reel(p_import_id, p_debut, p_fin)` afin d’éviter le rapatriement de centaines de milliers de lignes au chargement initial.
