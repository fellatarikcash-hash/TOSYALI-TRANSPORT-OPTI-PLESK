import cahierDesChargesMarkdown from '../../CAHIER_DES_CHARGES.md?raw';
import { SITE_TOSYALI } from '../config/site';
import { DEFAULT_GPS_CONFIG, GpsClassificationConfig } from './gpsPrecision';
import { Coordinates, UserRole } from '../types';

export interface ExigenceCahier {
  code: string;
  domaine: string;
  titre: string;
  description: string;
  statut: 'implemente';
}

export interface CahierDesChargesData {
  version: string;
  dateRevision: string;
  titre: string;
  siteIndustriel: {
    nom: string;
    commune: string;
    wilaya: string;
    coordonnees: Coordinates;
    portes: { nom: string; coords: Coordinates }[];
  };
  wilayasCouvertes: string[];
  rolesRbac: {
    role: UserRole;
    libelle: string;
    restrictions: string;
  }[];
  cyclesPlanning: {
    production3x8: { nom: string; schema: string[]; referenceDate: string };
    administratif5x2: { nom: string; joursOuvres: string[]; repos: string[] };
    heuresReleve: string[];
  };
  algorithmesOptimisation: {
    moteur: string;
    etapesPipeline: string[];
    heuristiques: string[];
    ameliorationLocale: string[];
    strategies: string[];
    optionsQualite: string[];
  };
  reglesPrecisionGps: {
    seuilsParDefaut: GpsClassificationConfig;
    ordrePriorite: string[];
    sourcesAutoriseesCentres: string[];
  };
  tablesSupabase: string[];
  exigences: ExigenceCahier[];
  markdownComplet: string;
  derniereSynchronisationDonnees?: string;
}

export const CAHIER_DES_CHARGES_DATA: CahierDesChargesData = {
  version: '3.8-stable',
  dateRevision: '2026-12-10',
  titre: 'Cahier des Charges Fonctionnel & Technique — TransportOptim (Tosyali Algérie)',
  siteIndustriel: {
    nom: SITE_TOSYALI.nom,
    commune: SITE_TOSYALI.commune,
    wilaya: SITE_TOSYALI.wilaya,
    coordonnees: SITE_TOSYALI.coordonnees,
    portes: SITE_TOSYALI.portes,
  },
  wilayasCouvertes: [
    'Oran (31)',
    'Mostaganem (27)',
    'Mascara (29)',
    'Relizane (48)',
    'Sidi Bel Abbès (22)',
    'Aïn Témouchent (46)',
  ],
  rolesRbac: [
    {
      role: 'admin',
      libelle: 'Administrateur',
      restrictions: 'Accès complet (utilisateurs, paramètres, seuils GPS, audit, Supabase, suppression).',
    },
    {
      role: 'planificateur',
      libelle: 'Planificateur',
      restrictions: 'Gestion opérationnelle (employés, repères, optimisation, planning, validation GPS).',
    },
    {
      role: 'lecteur',
      libelle: 'Lecteur',
      restrictions: 'Lecture seule. Coordonnées GPS et téléphones individuels masqués (Loi 18-07).',
    },
  ],
  cyclesPlanning: {
    production3x8: {
      nom: 'Cycle continu 6×2 sur 8 jours (G1..G4)',
      schema: ['REPOS', 'REPOS', 'NUIT', 'NUIT', 'JOUR', 'JOUR', 'SOIR', 'SOIR'],
      referenceDate: '2026-11-11',
    },
    administratif5x2: {
      nom: 'Régime administratif 5×2 (ADM)',
      joursOuvres: ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi'],
      repos: ['Vendredi', 'Samedi'],
    },
    heuresReleve: ['07:45 (JOUR / MATIN · 08h–16h)', '15:45 (SOIR · 16h–00h)', '23:45 (NUIT · 00h–08h)'],
  },
  algorithmesOptimisation: {
    moteur: 'moteurOptimisation (src/lib/optimization_engine.ts)',
    etapesPipeline: [
      'a. Filtrage des employés actifs et non absents',
      'b. Résolution du point de ramassage effectif (repère ou domicile)',
      'c. Groupement et construction des tournées selon StrategieConstruction',
      'd. Affectation optimale aux véhicules disponibles de la flotte',
      'e. Amélioration locale 2-opt et Or-opt des séquences d’arrêts',
      'f. Calcul rétrograde des horaires, kilométrages et coûts DZD',
      'g. Consolidation des indicateurs globaux et liste des non-ramassés',
    ],
    heuristiques: ['Sweep (balayage polaire)', 'Clarke & Wright (Savings)'],
    ameliorationLocale: ['2-opt', 'Or-opt', 'Partage multi-bus des repères'],
    strategies: [
      'minimiser_bus',
      'remplissage_uniforme',
      'minimiser_km',
      'minimiser_cout',
      'groupement_commune',
      'circuits_fixes',
      'planning_reel',
      'circuits_nommes',
      'circuit_reel',
    ],
    optionsQualite: ['inclure_positions_par_defaut (défaut: true avec avertissement)'],
  },
  reglesPrecisionGps: {
    seuilsParDefaut: { ...DEFAULT_GPS_CONFIG },
    ordrePriorite: [
      'a. aucun (GPS absent ou invalide)',
      'b. defaut_commune / defaut_daira / defaut_wilaya (source defaut_* ou <= tolerance_centre_admin_m)',
      'c. suspect (coordonnées exactes partagées >= seuil_doublons_gps employés avec adresses différentes)',
      'd. approximatif (précision > seuil_precision_moyenne_m ou geocodage_adresse non validé)',
      'e. precis (précision <= seuil_precision_bonne_m avec source navigateur, carte ou manuel validée)',
    ],
    sourcesAutoriseesCentres: [
      'GADM v4.1 Algérie (gadm41_DZA niveaux 1/2/3)',
      'OpenStreetMap (Overpass Turbo / Nominatim boundary=administrative)',
      'Polygones contours zones_wilaya existants',
    ],
  },
  tablesSupabase: [
    'public.employes',
    'public.centres_administratifs',
    'public.points_ramassage',
    'public.vehicules',
    'public.lignes',
    'public.scenarios_optimisation',
    'public.lignes_optimisees',
    'public.non_ramasses',
    'public.projections_mensuelles',
    'public.planning_absences',
    'public.plannings_reels_imports',
    'public.plannings_reels_lignes',
    'public.plannings_reels_rejets',
    'public.plannings_reels_mappings',
    'public.analyses_planning_reel',
    'public.propositions_position',
    'public.audit_log',
    'public.parametres_application',
    'public.utilisateurs',
  ],
  exigences: [
    {
      code: 'EF-03 / EF-05',
      domaine: 'Géolocalisation',
      titre: 'Validation géographique par contour de wilaya et contrôle hors-mer',
      description: 'Vérification des coordonnées dans les contours autorisés de l’Ouest algérien.',
      statut: 'implemente',
    },
    {
      code: 'GPS-01..05',
      domaine: 'Qualité GPS & D3.js',
      titre: 'Classification, revalidation terrain et analyse D3.js',
      description: 'Badges couleur+texte, table virtualisée, modale Leaflet, alerte Dashboard >10%, analyse D3.js et carte thermique des arrêts.',
      statut: 'implemente',
    },
    {
      code: 'EF-14 / ENF-05',
      domaine: 'Traçabilité',
      titre: 'Journal d’audit immuable et pseudonymisé',
      description: 'Journalisation horodatée des mutations critiques, validations, retraits de consentement et exports.',
      statut: 'implemente',
    },
    {
      code: 'EF-95 / EF-96',
      domaine: 'Clustering Spatial',
      titre: 'Seuil 2 salariés par repère (700 m) et prise en charge des isolés à domicile',
      description: 'Priorité aux repères verrouillés et bascule automatique des isolés au domicile.',
      statut: 'implemente',
    },
    {
      code: 'EF-23 / EF-26',
      domaine: 'Filtrage Multi-Critères & Export',
      titre: 'Source de localisation (Dossier, Saisi Manuel, GeoCode) et export CSV filtré',
      description: 'Menu multi-critères avec sélection multiple des sources de localisation, sélection des filtrés et export CSV sécurisé limité au résultat filtré.',
      statut: 'implemente',
    },
    {
      code: 'ENF-24',
      domaine: 'Sécurité CSV',
      titre: 'Neutralisation des injections de formules CSV',
      description: 'Échappement systématique des préfixes =, +, -, @, tabulation et retour chariot.',
      statut: 'implemente',
    },
    {
      code: 'PERS-01..06',
      domaine: 'Persistance & Hors Ligne',
      titre: 'Persistance Supabase des résultats, file hors ligne idempotente et résolution des conflits',
      description: 'Tables scenarios_optimisation, lignes_optimisees, non_ramasses, projections_mensuelles et planning_absences ; écritures confirmées avec rollback ; aucun seed automatique ; rejeu FIFO et arbitrage conflits serveur.',
      statut: 'implemente',
    },
    {
      code: 'SITE-01',
      domaine: 'Référentiel Géographique',
      titre: `Coordonnées centralisées du site Tosyali (${SITE_TOSYALI.latitude}, ${SITE_TOSYALI.longitude})`,
      description: 'Constante unique SITE_TOSYALI dans src/config/site.ts utilisée par le moteur d’optimisation, les cartes, les exports KML et les liens Google Maps.',
      statut: 'implemente',
    },
    {
      code: 'AUTH-01',
      domaine: 'Authentification & Cloisonnement',
      titre: 'Séparation Portail Public (FR/EN/AR) / Espace Gestion par profil Supabase',
      description: 'Portail Public ouvert sans mot de passe (?public=1, 4 modes de saisie) et Espace Gestion protégé par Nom/E-mail + Mot de passe SHA-256. Migration Supabase Auth et RLS par rôle prévues dans une version ultérieure.',
      statut: 'implemente',
    },
    {
      code: 'Loi 18-07',
      domaine: 'Conformité & Rétention',
      titre: 'Protection, rétention et anonymisation des données personnelles',
      description: 'Durée d’emploi actif ; téléphone et anonymisation irréversible à 30 j après désactivation ; purge GPS propositions traitées à 30 j ; audit_log immuable pseudonymisé ; retrait de consentement à 30 j journalisé (automatisation planifiée en version ultérieure).',
      statut: 'implemente',
    },
    {
      code: 'PR-01..03',
      domaine: 'Import Planning Réel',
      titre: 'Import guidé 4 étapes, SHA-256, Storage privé et reprise idempotente',
      description: 'Formats long/large (.xlsx/.xls/.csv/.tsv), mapping sans valeur silencieuse pour codes ambigus, archivage Storage planning-reel, Web Worker annulable, lots de 1 000 lignes rejouables sans doublon, finaliser_import_planning et confirmation de chevauchement.',
      statut: 'implemente',
    },
    {
      code: 'PR-04..05',
      domaine: 'Analyse Planning Réel',
      titre: 'Courbes RPC SQL, écarts réel/théorique, qualité GPS et carte KDE',
      description: 'Agrégation stats_planning_reel, comparaison getGroupShift mise en cache (analyses_planning_reel), diagnostic GPS et action Marquer à revalider, carte Leaflet + Supercluster + D3 KDE filtrable.',
      statut: 'implemente',
    },
    {
      code: 'PR-06..07',
      domaine: 'Scénario Circuit Réel',
      titre: 'Stratégie déterministe circuit_reel et rejeu jour par jour',
      description: 'Construction par poste (>= N jours), réaffectation des écarts de shift ou non-ramassé ecart_shift_sans_place, mode jour_type / dates_choisies, persistance type_scenario = circuit_reel & import_planning_id, exports enrichis de la période.',
      statut: 'implemente',
    },
    {
      code: 'PR-08..10',
      domaine: 'Sécurité, Audit & Sync Planning Réel',
      titre: 'Masquage lecteur, audit dédié, rétention explicite et Realtime',
      description: 'Lecture seule sans GPS/téléphone pour lecteur, 4 événements audit_log dédiés, durée de conservation affichée « à définir » jusqu’à choix administrateur, Realtime plannings_reels_imports et indicateur WorkspaceTopBar.',
      statut: 'implemente',
    },
    {
      code: 'MAP-01..03',
      domaine: 'Carte Interactive Repères',
      titre: 'Point par défaut, départ de ligne dédiée et renommage direct sur carte',
      description: 'Recherche et sélection du point de ramassage par défaut, validation directe d’un point comme départ de circuit aller/retour (est_depart_circuit) et renommage inline depuis la carte de Repères & Regroupement sans surcharge visuelle (liste Départs masquée).',
      statut: 'implemente',
    },
    {
      code: 'PUB-01..03',
      domaine: 'Portail Public & Accessibilité',
      titre: 'Auth matricule + année de naissance, Code QR et Guide PDF FR/EN/AR',
      description: 'Authentification fiabilisée (chiffres arabes/persans, dates, séries Excel), générateur de Code QR (?public=1) et téléchargement en un clic du guide d’utilisation PDF trilingue FR/EN/AR.',
      statut: 'implemente',
    },
    {
      code: 'SYNC-01..02',
      domaine: 'Résilience Serveur & Bot 48h',
      titre: 'Relais proxy /api/supabase-proxy, Bot Autonome 48h et état réseau exact',
      description: 'Bascule transparente vers le relais serveur Express si l’accès direct navigateur vers Supabase échoue, synchronisation périodique 48h (server/syncBot.ts) et diagnostic exact Connecté / Hors ligne dans Paramètres & Audit.',
      statut: 'implemente',
    },
  ],
  markdownComplet: cahierDesChargesMarkdown,
};

export function getCahierDesChargesMarkdown(): string {
  return cahierDesChargesMarkdown;
}
