import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  Employee,
  Repere,
  Vehicule,
  ScenarioOptimisation,
  LigneOptimisee,
  NonRamasse,
  OfflineAction,
  ShiftType,
  OptimizationDirection,
  OptimizationStrategy,
  ConstructionAlgorithm,
  OptimizationWeights,
  UserRole,
} from '../types';
import {
  runOptimization,
  recalculateScenarioFromLignes,
  prefetchRealDistancesFromSiteTosyali,
  getFleetCapacitySummary,
  expandAvailableFleet,
  getDefaultWeightsForStrategy,
  normalizeOptimizationWeights,
} from '../lib/optimization';
import {
  SITE_TOSYALI_ENDPOINT_ID,
  NO_CUSTOM_DEPART_ID,
  ALL_DESIGNATED_DEPARTS_ID,
  getConvergenceSiteEndpoint,
  getDesignatedDepartReperes,
  resolveDepartureOrigins,
  resolveScenarioDepartureStops,
  isSameEndpointCoord,
} from '../lib/circuitEndpoint';
import {
  saveScenarioToSupabase,
  fetchScenariosFromSupabase,
  syncLignesToSupabase,
  isNetworkOfflineError,
} from '../lib/supabase';
import {
  exportLinesToCsv,
  exportNonRamassesToCsv,
  exportScenarioToKml,
  exportPlanRamassageParEmployeToCsv,
  exportScenarioToPdf,
} from '../lib/export';
import { SITE_TOSYALI } from '../config/site';
import { generateGoogleMapsLinks, calculateHaversineDistanceM } from '../lib/geo';
import { MapViewer } from '../components/MapViewer';
import {
  Bus,
  Play,
  Download,
  AlertTriangle,
  Clock,
  Compass,
  ArrowRight,
  ArrowUpDown,
  Printer,
  ChevronDown,
  ChevronUp,
  MapPin,
  CheckCircle,
  ExternalLink,
  Layers,
  Sparkles,
  Sliders,
  X,
  RotateCcw,
  RotateCw,
  Check,
  Zap,
  Save,
  FolderOpen,
  Trash2,
  RefreshCw,
  Scale,
  Route,
  FileText,
  Flag,
} from 'lucide-react';
import {
  StorageService,
  DEFAULT_OPTIM_PARAMS,
  DEFAULT_OPTIM_WEIGHTS,
  generateFleetVehicles,
  FleetSizingSpec,
} from '../lib/storage';
import { classerPrecisionGps, getGpsBadgeMeta } from '../lib/gpsPrecision';
import { useI18n } from '../lib/i18n';

interface OptimizationPageProps {
  employees: Employee[];
  reperes: Repere[];
  vehicules: Vehicule[];
  absences: any[];
  savedScenarios: ScenarioOptimisation[];
  currentScenario: ScenarioOptimisation | null;
  onSaveScenario: (scenario: ScenarioOptimisation) => Promise<{ success: boolean; queued?: boolean; error?: string }> | void;
  onScenarioConfirmed?: (scenario: ScenarioOptimisation) => void;
  onScenariosLoaded?: (scenarios: ScenarioOptimisation[]) => void;
  onEnqueueOffline?: (
    type: OfflineAction['type'],
    payload: any,
    meta?: {
      entityId?: string;
      entityLabel?: string;
      baseVersion?: number;
      baseUpdatedAt?: string;
      baseSnapshot?: Record<string, any>;
      idempotencyKey?: string;
    }
  ) => void;
  actorName?: string;
  onLoadScenario?: (scenario: ScenarioOptimisation) => void;
  onDeleteScenario?: (scenarioId: string) => Promise<{ success: boolean; error?: string }> | void;
  onRefreshScenarios?: () => Promise<void> | void;
  role: UserRole;
  onLogAudit: (action: string, objet: string, details: string) => void;
  onSaveVehicules?: (vehicules: Vehicule[]) => void;
  onOpenRealPlanningAnalysis?: (importId: string) => void;
}

export const OptimizationPage: React.FC<OptimizationPageProps> = ({
  employees,
  reperes,
  vehicules,
  absences,
  savedScenarios,
  currentScenario,
  onSaveScenario,
  onScenarioConfirmed,
  onScenariosLoaded,
  onEnqueueOffline,
  actorName,
  onLoadScenario,
  onDeleteScenario,
  role,
  onLogAudit,
  onSaveVehicules,
  onOpenRealPlanningAnalysis,
}) => {
  const { tr } = useI18n();
  const initialParams = StorageService.getOptimizationParams();

  // Optimization Parameters with automatic persistence
  const [dateApplication, setDateApplication] = useState('2026-11-11');
  const [tranche, setTranche] = useState<ShiftType>('JOUR');
  const [sens, setSens] = useState<OptimizationDirection>('aller');
  const [heureArriveeSite, setHeureArriveeSiteState] = useState(initialParams.heureArriveeSite || '07:45');
  const [dureeMaxTrajetMin, setDureeMaxTrajetMinState] = useState(initialParams.dureeMaxTrajetMin ?? 60);
  const [vitesseMoyenneKmH, setVitesseMoyenneKmHState] = useState(initialParams.vitesseMoyenneKmH ?? 45);
  const [coefficientDetour, setCoefficientDetourState] = useState(initialParams.coefficientDetour ?? 1.30);
  const [dureeArretMin, setDureeArretMinState] = useState(initialParams.dureeArretMin ?? 2);
  const [strategie, setStrategieState] = useState<OptimizationStrategy>(initialParams.strategie || 'minimiser_bus');
  const [algoConstruction, setAlgoConstructionState] = useState<ConstructionAlgorithm>(initialParams.algoConstruction || 'sweep');
  const [allerRetourCouple, setAllerRetourCoupleState] = useState(initialParams.allerRetourCouple ?? false);
  const [ponderations, setPonderationsState] = useState<OptimizationWeights>(
    initialParams.ponderations || getDefaultWeightsForStrategy(initialParams.strategie || 'minimiser_bus')
  );
  const [showWeightSliders, setShowWeightSliders] = useState(false);
  const [routeSortBy, setRouteSortBy] = useState<'ordre' | 'distance' | 'passagers' | 'remplissage' | 'duree' | 'cout'>('ordre');
  const [routeSortDir, setRouteSortDir] = useState<'asc' | 'desc'>('asc');
  const [uniteRegroupement, setUniteRegroupement] = useState<'repere' | 'commune' | 'daira'>('commune');
  const [maxCommunesParLigne, setMaxCommunesParLigne] = useState<number>(2);
  const [tauxRemplissageMin, setTauxRemplissageMin] = useState<number>(60);
  const [surcoutMaxAccepte, setSurcoutMaxAccepte] = useState<number>(15);
  const [stabiliserLignes, setStabiliserLignes] = useState<boolean>(true);
  const [circuitsAdmDedies, setCircuitsAdmDedies] = useState<boolean>(false);
  const [heureArriveeAdm, setHeureArriveeAdm] = useState<string>('07:45');
  const [reserveFlotte, setReserveFlotte] = useState<number>(10);
  const [horizonAnalyseJours, setHorizonAnalyseJours] = useState<number>(16);
  const [seuilExploitationMin, setSeuilExploitationMin] = useState<number>(20);
  const [strategieBase, setStrategieBase] = useState<OptimizationStrategy>('minimiser_bus');
  const [margeTolerancePct, setMargeTolerancePct] = useState<number>(10);
  const [politiqueHorsPlanning, setPolitiqueHorsPlanning] = useState<'declaration_requise' | 'places_reservees'>('places_reservees');
  const [vehiculeReservePerShift, setVehiculeReservePerShift] = useState<boolean>(false);
  const [simulerEcartsPct, setSimulerEcartsPct] = useState<number>(5);
  const [seuilMinEmployes, setSeuilMinEmployes] = useState<number>(5);
  const [sauterArretsVides, setSauterArretsVides] = useState<boolean>(false);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const convergenceSite = useMemo(() => getConvergenceSiteEndpoint(), []);
  const designatedDepartReperes = useMemo(() => getDesignatedDepartReperes(reperes), [reperes]);
  const getDefaultDepartSelection = useCallback((list: Repere[]): string => {
    const designated = getDesignatedDepartReperes(list);
    if (designated.length === 0) return NO_CUSTOM_DEPART_ID;
    if (designated.length === 1) return designated[0].id;
    return ALL_DESIGNATED_DEPARTS_ID;
  }, []);

  const [pointDepartId, setPointDepartIdState] = useState<string>(() =>
    getDefaultDepartSelection(reperes)
  );
  const [manualDepartSelection, setManualDepartSelection] = useState<boolean>(false);

  useEffect(() => {
    if (!manualDepartSelection) {
      setPointDepartIdState(getDefaultDepartSelection(reperes));
    } else if (
      pointDepartId !== NO_CUSTOM_DEPART_ID &&
      pointDepartId !== ALL_DESIGNATED_DEPARTS_ID &&
      pointDepartId !== SITE_TOSYALI_ENDPOINT_ID &&
      !reperes.some((r) => r.id === pointDepartId && r.actif !== false)
    ) {
      setManualDepartSelection(false);
      setPointDepartIdState(getDefaultDepartSelection(reperes));
    }
  }, [reperes, getDefaultDepartSelection, manualDepartSelection, pointDepartId]);

  const setPointDepartId = (val: string) => {
    setManualDepartSelection(true);
    setPointDepartIdState(val);
    triggerSaveNotification();
  };

  const selectedDepartureOrigins = useMemo(
    () => resolveDepartureOrigins(reperes, pointDepartId),
    [reperes, pointDepartId]
  );

  const fleetSummary = useMemo(() => getFleetCapacitySummary(vehicules), [vehicules]);
  const normalizedWeights = useMemo(
    () => normalizeOptimizationWeights(ponderations, strategie),
    [ponderations, strategie]
  );

  const showFeedback = (type: 'success' | 'error', message: string) => {
    setActionFeedback({ type, message });
    setTimeout(() => setActionFeedback(null), 4000);
  };

  const buildCurrentFleetSpec = (): FleetSizingSpec => {
    if (vehicules.length === 0) {
      return { bus50Count: 15, bus29Count: 15, minibus15Count: 8, van8Count: 5 };
    }
    const expanded = expandAvailableFleet(vehicules);
    return {
      bus50Count: expanded.filter((v) => v.type === 'bus_50' || v.capacite >= 50).length,
      bus29Count: expanded.filter((v) => v.type === 'bus_29' || (v.capacite >= 25 && v.capacite < 50)).length,
      minibus15Count: expanded.filter((v) => v.type === 'minibus_15' || (v.capacite >= 12 && v.capacite < 25)).length,
      van8Count: expanded.filter((v) => v.type === 'van_8' || v.capacite < 12).length,
    };
  };

  // Fleet Quick Sizing Modal State
  const [isFleetModalOpen, setIsFleetModalOpen] = useState(false);
  const [fleetSpec, setFleetSpec] = useState<FleetSizingSpec>(buildCurrentFleetSpec);

  const triggerSaveNotification = () => {
    setSavedFeedback(true);
    setTimeout(() => setSavedFeedback(false), 2000);
  };

  const setVitesseMoyenneKmH = (val: number) => {
    setVitesseMoyenneKmHState(val);
    StorageService.saveOptimizationParams({ vitesseMoyenneKmH: val });
    triggerSaveNotification();
  };

  const setDureeMaxTrajetMin = (val: number) => {
    setDureeMaxTrajetMinState(val);
    StorageService.saveOptimizationParams({ dureeMaxTrajetMin: val });
    triggerSaveNotification();
  };

  const setCoefficientDetour = (val: number) => {
    setCoefficientDetourState(val);
    StorageService.saveOptimizationParams({ coefficientDetour: val });
    triggerSaveNotification();
  };

  const setDureeArretMin = (val: number) => {
    setDureeArretMinState(val);
    StorageService.saveOptimizationParams({ dureeArretMin: val });
    triggerSaveNotification();
  };

  const setStrategie = (val: OptimizationStrategy, syncWeights = true) => {
    setStrategieState(val);
    if (syncWeights) {
      const presetWeights = getDefaultWeightsForStrategy(val);
      setPonderationsState(presetWeights);
      StorageService.saveOptimizationParams({ strategie: val, ponderations: presetWeights });
    } else {
      StorageService.saveOptimizationParams({ strategie: val });
    }
    triggerSaveNotification();
  };

  const setPonderations = (next: OptimizationWeights) => {
    setPonderationsState(next);
    StorageService.saveOptimizationParams({ ponderations: next });
    triggerSaveNotification();
  };

  const applyStrategyPreset = (preset: 'vehicules' | 'distance' | 'equilibre' | 'cout') => {
    if (preset === 'vehicules') {
      const w: OptimizationWeights = { poidsVehicules: 80, poidsDistance: 10, poidsCout: 10, poidsEquilibre: 0 };
      setStrategieState('minimiser_bus');
      setAlgoConstructionState('sweep');
      setPonderationsState(w);
      StorageService.saveOptimizationParams({ strategie: 'minimiser_bus', algoConstruction: 'sweep', ponderations: w });
    } else if (preset === 'distance') {
      const w: OptimizationWeights = { poidsVehicules: 10, poidsDistance: 80, poidsCout: 10, poidsEquilibre: 0 };
      setStrategieState('minimiser_km');
      setAlgoConstructionState('savings');
      setPonderationsState(w);
      StorageService.saveOptimizationParams({ strategie: 'minimiser_km', algoConstruction: 'savings', ponderations: w });
    } else if (preset === 'equilibre') {
      const w: OptimizationWeights = { poidsVehicules: 40, poidsDistance: 40, poidsCout: 10, poidsEquilibre: 10 };
      setStrategieState('remplissage_uniforme');
      setAlgoConstructionState('savings');
      setPonderationsState(w);
      StorageService.saveOptimizationParams({ strategie: 'remplissage_uniforme', algoConstruction: 'savings', ponderations: w });
    } else {
      const w: OptimizationWeights = { poidsVehicules: 15, poidsDistance: 20, poidsCout: 65, poidsEquilibre: 0 };
      setStrategieState('minimiser_cout');
      setAlgoConstructionState('savings');
      setPonderationsState(w);
      StorageService.saveOptimizationParams({ strategie: 'minimiser_cout', algoConstruction: 'savings', ponderations: w });
    }
    triggerSaveNotification();
  };

  const setAlgoConstruction = (val: ConstructionAlgorithm) => {
    setAlgoConstructionState(val);
    StorageService.saveOptimizationParams({ algoConstruction: val });
    triggerSaveNotification();
  };

  const setHeureArriveeSite = (val: string) => {
    setHeureArriveeSiteState(val);
    StorageService.saveOptimizationParams({ heureArriveeSite: val });
    triggerSaveNotification();
  };

  const setAllerRetourCouple = (val: boolean) => {
    setAllerRetourCoupleState(val);
    StorageService.saveOptimizationParams({ allerRetourCouple: val });
    triggerSaveNotification();
  };

  const handleResetParams = () => {
    StorageService.saveOptimizationParams(DEFAULT_OPTIM_PARAMS);
    setDureeMaxTrajetMinState(DEFAULT_OPTIM_PARAMS.dureeMaxTrajetMin);
    setVitesseMoyenneKmHState(DEFAULT_OPTIM_PARAMS.vitesseMoyenneKmH);
    setCoefficientDetourState(DEFAULT_OPTIM_PARAMS.coefficientDetour);
    setDureeArretMinState(DEFAULT_OPTIM_PARAMS.dureeArretMin);
    setStrategieState(DEFAULT_OPTIM_PARAMS.strategie);
    setAlgoConstructionState(DEFAULT_OPTIM_PARAMS.algoConstruction);
    setHeureArriveeSiteState(DEFAULT_OPTIM_PARAMS.heureArriveeSite);
    setAllerRetourCoupleState(DEFAULT_OPTIM_PARAMS.allerRetourCouple);
    setPonderationsState({ ...DEFAULT_OPTIM_WEIGHTS });
    setManualDepartSelection(false);
    setPointDepartIdState(getDefaultDepartSelection(reperes));
    triggerSaveNotification();
  };

  const handleApplyFleetSizing = (specs: FleetSizingSpec) => {
    if (!onSaveVehicules) return;
    const newFleet = generateFleetVehicles(specs);
    onSaveVehicules(newFleet);
    onLogAudit(
      'REDIMENSIONNEMENT_FLOTTE',
      `${newFleet.length} bus`,
      `Redimensionnement de la flotte: ${specs.bus50Count} grands bus 50 pl, ${specs.bus29Count} bus 29 pl, ${specs.minibus15Count} minibus 15 pl, ${specs.van8Count} vans 8 pl.`
    );
    setIsFleetModalOpen(false);
  };

  // UI state
  const [isParamDrawerOpen, setIsParamDrawerOpen] = useState(false);
  const [selectedLigneId, setSelectedLigneId] = useState<string | null>(null);
  const [expandedLigneId, setExpandedLigneId] = useState<string | null>(null);
  const [isUncollectedDrawerOpen, setIsUncollectedDrawerOpen] = useState(false);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [printingLigne, setPrintingLigne] = useState<LigneOptimisee | null>(null);
  const [isComparing, setIsComparing] = useState(false);
  const [compareScenarioId, setCompareScenarioId] = useState<string>('');

  const [isCalculating, setIsCalculating] = useState(false);
  const [calculationProgress, setCalculationProgress] = useState(0);
  const [inclurePositionsParDefaut, setInclurePositionsParDefaut] = useState<boolean>(true);
  const [showGpsAlertList, setShowGpsAlertList] = useState<boolean>(false);

  // Save & Load Scenario Modals state (Supabase direct persistence)
  const [localScenarios, setLocalScenarios] = useState<ScenarioOptimisation[]>(savedScenarios);
  const [scenarioSyncError, setScenarioSyncError] = useState<string | null>(null);
  const [isSaveScenarioModalOpen, setIsSaveScenarioModalOpen] = useState(false);
  const [scenarioNameInput, setScenarioNameInput] = useState('');
  const [isSavingScenario, setIsSavingScenario] = useState(false);
  const [saveScenarioError, setSaveScenarioError] = useState<string | null>(null);
  const [isLoadScenarioModalOpen, setIsLoadScenarioModalOpen] = useState(false);
  const [isRefreshingScenarios, setIsRefreshingScenarios] = useState(false);
  const [deletingScenarioId, setDeletingScenarioId] = useState<string | null>(null);
  const [confirmDeleteScenarioId, setConfirmDeleteScenarioId] = useState<string | null>(null);
  const [loadScenarioError, setLoadScenarioError] = useState<string | null>(null);
  const [draftScenario, setDraftScenario] = useState<ScenarioOptimisation | null>(null);

  useEffect(() => {
    setLocalScenarios(savedScenarios);
  }, [savedScenarios]);

  const gpsConfig = useMemo(() => StorageService.getGpsConfig(), []);

  const gpsQualityAlerts = useMemo(() => {
    const flagged: {
      employee: Employee;
      niveau: ReturnType<typeof classerPrecisionGps>['niveau'];
      raison: string;
    }[] = [];
    for (const emp of employees) {
      if (!emp.actif) continue;
      const cls = classerPrecisionGps(emp, employees, gpsConfig);
      if (cls.niveau.includes('defaut') || cls.niveau === 'suspect' || cls.niveau === 'aucun') {
        flagged.push({ employee: emp, niveau: cls.niveau, raison: cls.raison });
      }
    }
    return flagged;
  }, [employees, gpsConfig]);

  const computeDataFingerprint = () => {
    const activeEmps = employees.filter((e) => e.actif).length;
    const fleetSig = vehicules
      .map((v) => `${v.id}:${v.statut}:${v.capacite}:${v.nombreDisponible ?? 1}:${v.coutKmDzd ?? 0}:${v.coutFixeJourDzd ?? 0}`)
      .join('|');
    const weightSig = `${ponderations.poidsVehicules}-${ponderations.poidsDistance}-${ponderations.poidsCout}-${ponderations.poidsEquilibre}`;
    const originsSig = selectedDepartureOrigins
      .map((o) => `${o.id}:${o.gps.lat.toFixed(5)},${o.gps.lng.toFixed(5)}`)
      .join(',');
    const strategyOptsSig = `${uniteRegroupement}-${maxCommunesParLigne}-${tauxRemplissageMin}-${stabiliserLignes}-${circuitsAdmDedies}-${reserveFlotte}-${seuilMinEmployes}-${sauterArretsVides}-${pointDepartId}[${originsSig}]`;
    return `${dateApplication}-${heureArriveeSite}-${absences.length}-${activeEmps}-${reperes.length}-${fleetSig}-${tranche}-${sens}-${dureeMaxTrajetMin}-${vitesseMoyenneKmH}-${coefficientDetour}-${dureeArretMin}-${strategie}-${algoConstruction}-${allerRetourCouple}-${inclurePositionsParDefaut}-${weightSig}-${strategyOptsSig}`;
  };

  const handleLaunchOptimization = (force = false) => {
    const currentFingerprint = computeDataFingerprint();
    const activeScen = draftScenario || currentScenario || (savedScenarios.length > 0 ? savedScenarios[0] : null);

    if (!force && activeScen && activeScen.tranche === tranche) {
      const lastFingerprint = (activeScen as any)._fingerprint;
      if (lastFingerprint === currentFingerprint && activeScen.lignes.length > 0) {
        showFeedback(
          'success',
          'Les trajets actuels sont déjà les plus optimaux pour ces données, cette flotte et ces pondérations. Cliquez « Forcer » pour relancer.'
        );
        return;
      }
    }

    setIsCalculating(true);
    setCalculationProgress(15);

    void (async () => {
      try {
        const flaggedIds = new Set(gpsQualityAlerts.map((a) => a.employee.id));
        const eligibleEmployees = inclurePositionsParDefaut
          ? employees
          : employees.filter((e) => !flaggedIds.has(e.id));

        // Précharger les distances routières réelles vers le site de convergence (TOSYALI ALGERIE) via OSRM
        setCalculationProgress(35);
        const stopCoordsToPrefetch = [
          ...reperes.filter((r) => r.actif !== false && r.gps).map((r) => r.gps),
          ...eligibleEmployees
            .filter((e) => e.actif && e.hasGps && e.gps && (e.modeRamassage === 'domicile' || !e.repereId))
            .map((e) => e.gps!),
        ];
        const prefetchResult = await prefetchRealDistancesFromSiteTosyali(stopCoordsToPrefetch);

        setCalculationProgress(70);

        // Respecter strictement la flotte configurée dans VehiclesPage (ne jamais écraser les véhicules en maintenance)
        const effectiveFleet =
          vehicules.length > 0
            ? vehicules
            : generateFleetVehicles({ bus50Count: 25, bus29Count: 20, minibus15Count: 8, van8Count: 5 });

        const activeClusteringRules = StorageService.getClusteringRules();
        const singleOrigin = selectedDepartureOrigins.length === 1 ? selectedDepartureOrigins[0] : undefined;
        const scenario = runOptimization(eligibleEmployees, reperes, effectiveFleet, absences, {
          dateApplication,
          tranche,
          sens: allerRetourCouple ? 'aller_retour_couple' : sens,
          heureArriveeSite,
          dureeMaxTrajetMin,
          vitesseMoyenneKmH,
          coefficientDetour,
          dureeArretMin,
          strategie,
          algoConstruction,
          allerRetourCouple,
          ponderations,
          pointDepartId,
          pointDepartNom: singleOrigin?.nom,
          pointDepartCoords: singleOrigin?.gps,
          unite_regroupement: uniteRegroupement,
          max_communes_par_ligne: maxCommunesParLigne,
          taux_remplissage_min: tauxRemplissageMin,
          surcout_max_accepte: surcoutMaxAccepte,
          stabiliser_lignes: stabiliserLignes,
          circuits_adm_dedies: circuitsAdmDedies,
          heure_arrivee_adm: heureArriveeAdm,
          reserve_flotte: reserveFlotte,
          horizon_analyse_jours: horizonAnalyseJours,
          seuil_exploitation_min: seuilExploitationMin,
          strategie_base: strategieBase,
          marge_tolerance_pct: margeTolerancePct,
          politique_hors_planning: politiqueHorsPlanning,
          vehicule_reserve_per_shift: vehiculeReservePerShift,
          simuler_ecarts_pct: simulerEcartsPct,
          seuil_min_employes: seuilMinEmployes,
          sauter_arrets_vides: sauterArretsVides,
          rayonMarcheMaxM: activeClusteringRules.rayonMarcheM,
          minEmployesParRepere: activeClusteringRules.minEmployesParRepere,
        });

        (scenario as any)._fingerprint = currentFingerprint;

        setCalculationProgress(100);
        setIsCalculating(false);
        setCalculationProgress(0);

        const res = await onSaveScenario(scenario);
        if (res && !res.success) {
          setDraftScenario(scenario);
          showFeedback(
            'error',
            `Calcul terminé mais non enregistré dans Supabase : ${res.error || 'Erreur API'}. Cliquez « Enregistrer le scénario » après correction.`
          );
          return;
        }

        setDraftScenario(null);
        const distTag = prefetchResult.source === 'osrm' ? 'OSRM routier réel' : 'géodésique routier';
        const departSummary =
          selectedDepartureOrigins.length > 0
            ? `Départ(s) dédié(s): ${selectedDepartureOrigins.map((o) => o.nom).join(', ')} → ${convergenceSite.nom}`
            : `Convergence: ${convergenceSite.nom}`;
        onLogAudit(
          'OPTIMISATION_LIGNES',
          scenario.id,
          `Calcul tournée ${tranche} (${scenario.lignes.length} lignes, ${scenario.indicateurs.totalPassagersTransportes} passagers, ${scenario.indicateurs.distanceTotaleKm} km [${distTag}] · ${departSummary}, pondérations V=${ponderations.poidsVehicules}/D=${ponderations.poidsDistance}/C=${ponderations.poidsCout}/E=${ponderations.poidsEquilibre}).`
        );
        showFeedback(
          'success',
          res?.queued
            ? `Optimisation calculée (${scenario.lignes.length} lignes · ${scenario.indicateurs.distanceTotaleKm} km) et mise en file hors ligne.`
            : `Optimisation réussie : ${scenario.lignes.length} lignes · ${scenario.indicateurs.distanceTotaleKm} km (${distTag} · ${departSummary}), enregistrée dans Supabase.`
        );
      } catch (err: any) {
        setIsCalculating(false);
        setCalculationProgress(0);
        showFeedback('error', `Erreur lors du calcul d'optimisation : ${err?.message || 'Erreur inconnue'}`);
      }
    })();
  };

  const loadScenariosDirectlyFromSupabase = useCallback(async () => {
    setIsRefreshingScenarios(true);
    setLoadScenarioError(null);
    setScenarioSyncError(null);
    try {
      const res = await fetchScenariosFromSupabase();
      if (res.error) {
        const msg = res.tableMissing
          ? tr(
              'Table scenarios_optimisation absente dans Supabase. Exécutez src/db/schema_complet_migration.sql dans le SQL Editor.',
              'Table scenarios_optimisation is missing in Supabase. Run src/db/schema_complet_migration.sql in the SQL Editor.'
            )
          : tr(
              `Impossible de charger les scénarios depuis Supabase : ${res.error}`,
              `Unable to load scenarios from Supabase: ${res.error}`
            );
        setLoadScenarioError(msg);
        setScenarioSyncError(msg);
        const cached = StorageService.getScenarios();
        if (cached.length > 0 && localScenarios.length === 0) {
          setLocalScenarios(cached);
        }
        return;
      }

      setLocalScenarios(res.data);
      StorageService.saveScenarios(res.data);
      onScenariosLoaded?.(res.data);
    } catch (err: any) {
      const offline = isNetworkOfflineError(err);
      const msg = offline
        ? tr(
            'Mode hors ligne : impossible de contacter Supabase. Affichage des scénarios en cache local.',
            'Offline mode: unable to reach Supabase. Showing locally cached scenarios.'
          )
        : tr(
            `Erreur lors du chargement des scénarios depuis Supabase : ${err?.message || 'Erreur réseau'}`,
            `Error loading scenarios from Supabase: ${err?.message || 'Network error'}`
          );
      setLoadScenarioError(msg);
      setScenarioSyncError(msg);
      const cached = StorageService.getScenarios();
      if (cached.length > 0) {
        setLocalScenarios(cached);
      }
    } finally {
      setIsRefreshingScenarios(false);
    }
  }, [localScenarios.length, onScenariosLoaded, tr]);

  // Explicit "Enregistrer le scénario" modal trigger & direct saveScenarioToSupabase submit
  const handleOpenSaveScenarioModal = () => {
    const target = draftScenario || currentScenario || localScenarios[0] || null;
    if (!target) {
      const msg = tr(
        'Aucun scénario calculé à enregistrer. Lancez d’abord un calcul d’optimisation.',
        'No computed scenario to save. Run an optimization calculation first.'
      );
      setScenarioSyncError(msg);
      showFeedback('error', msg);
      return;
    }
    setScenarioSyncError(null);
    setScenarioNameInput(target.nom || `Scénario ${target.tranche} ${target.dateApplication}`);
    setSaveScenarioError(null);
    setIsSaveScenarioModalOpen(true);
  };

  const handleConfirmSaveScenario = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = draftScenario || currentScenario || localScenarios[0] || null;
    if (!target) return;
    const trimmedName = scenarioNameInput.trim();
    if (!trimmedName) {
      setSaveScenarioError(tr('Veuillez saisir un nom de scénario.', 'Please enter a scenario name.'));
      return;
    }

    setIsSavingScenario(true);
    setSaveScenarioError(null);
    setScenarioSyncError(null);

    const actor = actorName || 'Planificateur Transport';
    const existing = localScenarios.find((s) => s.id === target.id);
    const nowIso = new Date().toISOString();
    const toSave: ScenarioOptimisation = {
      ...target,
      nom: trimmedName,
      auteur: target.auteur || existing?.auteur || actor,
      modifieLe: nowIso,
      version: (existing?.version || target.version || 0) + 1,
    };

    const queueLocallyIfOffline = () => {
      const meta = {
        entityId: toSave.id,
        entityLabel: `Scénario ${toSave.nom}`,
        baseUpdatedAt: existing?.modifieLe,
        baseVersion: existing?.version,
        baseSnapshot: existing as Record<string, any> | undefined,
      };
      if (onEnqueueOffline) {
        onEnqueueOffline('scenario_save', toSave, meta);
      } else {
        StorageService.enqueueOfflineAction('scenario_save', toSave, meta);
      }
      setLocalScenarios((prev) => [toSave, ...prev.filter((s) => s.id !== toSave.id)]);
      StorageService.saveScenario(toSave);
      onScenarioConfirmed?.(toSave);
      setDraftScenario(null);
      setIsSaveScenarioModalOpen(false);
      onLogAudit('ENREGISTREMENT_SCENARIO', toSave.id, `Scénario « ${toSave.nom} » mis en file hors ligne.`);
      showFeedback(
        'success',
        tr(
          `Scénario « ${toSave.nom} » enregistré en file hors ligne (en attente de reconnexion).`,
          `Scenario "${toSave.nom}" queued offline (pending reconnection).`
        )
      );
    };

    try {
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (isOffline) {
        queueLocallyIfOffline();
        return;
      }

      const res = await saveScenarioToSupabase(toSave, actor);
      if (!res.success) {
        if (res.isOffline || isNetworkOfflineError(res.error)) {
          queueLocallyIfOffline();
          return;
        }

        const errMsg = tr(
          `Échec de l'enregistrement dans Supabase : ${res.error || 'Erreur API'}. Modification annulée.`,
          `Failed to save to Supabase: ${res.error || 'API error'}. Change rolled back.`
        );
        setSaveScenarioError(errMsg);
        setScenarioSyncError(errMsg);
        return;
      }

      // Confirmed by Supabase -> commit to UI and local cache
      setLocalScenarios((prev) => [toSave, ...prev.filter((s) => s.id !== toSave.id)]);
      StorageService.saveScenario(toSave);
      onScenarioConfirmed?.(toSave);
      setDraftScenario(null);
      setIsSaveScenarioModalOpen(false);

      if (toSave.lignes && toSave.lignes.length > 0) {
        syncLignesToSupabase(toSave.lignes).catch((err) =>
          console.warn('Legacy lignes sync warning:', err)
        );
      }

      onLogAudit('ENREGISTREMENT_SCENARIO', toSave.id, `Scénario « ${toSave.nom} » enregistré dans Supabase.`);
      showFeedback(
        'success',
        tr(
          `Scénario « ${toSave.nom} » enregistré avec succès dans Supabase !`,
          `Scenario "${toSave.nom}" saved successfully to Supabase!`
        )
      );
    } catch (err: any) {
      const errMsg = tr(
        `Erreur inattendue lors de l'enregistrement Supabase : ${err?.message || 'inconnue'}`,
        `Unexpected error saving to Supabase: ${err?.message || 'unknown'}`
      );
      setSaveScenarioError(errMsg);
      setScenarioSyncError(errMsg);
    } finally {
      setIsSavingScenario(false);
    }
  };

  const handleOpenLoadScenarioModal = async () => {
    setLoadScenarioError(null);
    setConfirmDeleteScenarioId(null);
    setIsLoadScenarioModalOpen(true);
    await loadScenariosDirectlyFromSupabase();
  };

  const handleSelectScenarioToLoad = (sc: ScenarioOptimisation) => {
    setDraftScenario(null);
    setSelectedLigneId(null);
    setExpandedLigneId(null);
    setScenarioSyncError(null);
    if (onLoadScenario) {
      onLoadScenario(sc);
    }
    setIsLoadScenarioModalOpen(false);
    showFeedback('success', `Scénario « ${sc.nom} » chargé (${sc.lignes.length} lignes).`);
  };

  const handleConfirmDeleteScenario = async (scenarioId: string) => {
    if (!onDeleteScenario) return;
    setDeletingScenarioId(scenarioId);
    setLoadScenarioError(null);
    try {
      const res = await onDeleteScenario(scenarioId);
      if (res && !res.success) {
        setLoadScenarioError(`Échec de suppression Supabase : ${res.error || 'Erreur API'}`);
      } else {
        setConfirmDeleteScenarioId(null);
        onLogAudit('SUPPRESSION_SCENARIO', scenarioId, `Scénario ${scenarioId} supprimé de Supabase.`);
      }
    } finally {
      setDeletingScenarioId(null);
    }
  };

  // Publish scenario as official reference (EF-106)
  const handlePublishScenario = async () => {
    const target = draftScenario || currentScenario;
    if (!target) return;
    const published: ScenarioOptimisation = {
      ...target,
      statut: 'publie',
    };
    const res = await onSaveScenario(published);
    if (res && !res.success) {
      showFeedback('error', `Publication annulée (erreur Supabase) : ${res.error || 'Erreur API'}`);
      return;
    }
    setDraftScenario(null);
    onLogAudit('PUBLICATION_SCENARIO', published.id, `Scénario ${published.nom} publié comme référence officielle.`);
    showFeedback('success', `Scénario « ${published.nom} » publié dans Supabase.`);
  };

  // Manual Line Adjustment: move stop between lines (EF-55)
  const handleMoveStopToLine = async (sourceLigneId: string, targetLigneId: string, stopOrder: number) => {
    const scenario = draftScenario || currentScenario || (savedScenarios.length > 0 ? savedScenarios[0] : null);
    if (!scenario || !sourceLigneId || sourceLigneId === targetLigneId) return;

    const sourceLigne = scenario.lignes.find((l) => l.id === sourceLigneId);
    const destLigne = scenario.lignes.find((l) => l.id === targetLigneId);
    if (!sourceLigne || !destLigne) return;

    const stopToMove = sourceLigne.arrets.find((a) => a.ordre === stopOrder);
    if (!stopToMove) return;

    // Check capacity
    if (destLigne.passagersTotal + stopToMove.nombrePassagers > destLigne.capaciteMax) {
      showFeedback('error', `Impossible : Capacité dépassée sur ${destLigne.nom} (${destLigne.capaciteMax} places max).`);
      return;
    }

    const newSourceArrets = sourceLigne.arrets
      .filter((a) => a.ordre !== stopOrder)
      .map((a, idx) => ({ ...a, ordre: idx + 1 }));

    const existingDestIdx =
      !stopToMove.estRamassageDomicile && stopToMove.repereId
        ? destLigne.arrets.findIndex((a) => !a.estRamassageDomicile && a.repereId === stopToMove.repereId)
        : -1;

    const newDestArrets =
      existingDestIdx !== -1
        ? destLigne.arrets.map((a, idx) =>
            idx === existingDestIdx
              ? {
                  ...a,
                  nombrePassagers: a.nombrePassagers + stopToMove.nombrePassagers,
                  passagersIds: Array.from(new Set([...a.passagersIds, ...stopToMove.passagersIds])),
                }
              : a
          )
        : [...destLigne.arrets, stopToMove].map((a, idx) => ({
            ...a,
            ordre: idx + 1,
          }));

    const movedDepartRep =
      !stopToMove.estRamassageDomicile && stopToMove.repereId
        ? reperes.find((r) => r.id === stopToMove.repereId && Boolean(r.estDepartCircuit))
        : undefined;

    const rawLignes = scenario.lignes.map((l) => {
      if (l.id === sourceLigne.id) return { ...l, arrets: newSourceArrets };
      if (l.id === destLigne.id) {
        return {
          ...l,
          arrets: newDestArrets,
          ...(movedDepartRep && !l.pointDepartId
            ? {
                pointDepartId: movedDepartRep.id,
                pointDepartNom: movedDepartRep.nom,
                pointDepartGps: movedDepartRep.gps,
              }
            : {}),
        };
      }
      return l;
    });

    const updatedScenario = recalculateScenarioFromLignes(
      scenario,
      rawLignes,
      scenario.nonRamasses,
      vehicules
    );

    const res = await onSaveScenario(updatedScenario);
    if (res && !res.success) {
      showFeedback('error', `Transfert annulé (erreur Supabase) : ${res.error || 'Erreur API'}`);
      return;
    }

    if (newSourceArrets.length === 0 && selectedLigneId === sourceLigne.id) {
      setSelectedLigneId(destLigne.id);
    }

    setDraftScenario(null);
    onLogAudit(
      'AJUSTEMENT_MANUEL_LIGNE',
      scenario.id,
      `Arrêt ${stopToMove.nomArret} déplacé de ${sourceLigne.nom} vers ${destLigne.nom} (EF-55).`
    );
    showFeedback(
      'success',
      res?.queued
        ? `Arrêt "${stopToMove.nomArret}" transféré vers ${destLigne.nom} (en attente hors ligne).`
        : `Arrêt "${stopToMove.nomArret}" transféré vers ${destLigne.nom} et sauvegardé dans Supabase.`
    );
  };

  // Manual reassignment of an uncollected worker (EF-103) with multi-bus repère sharing
  const handleManualAssignUncollected = async (nr: NonRamasse) => {
    if (!activeScenario) {
      showFeedback('error', 'Aucun scénario actif disponible pour cette réaffectation.');
      return;
    }

    const emp = employees.find((e) => e.id === nr.employeeId);
    const attachedRepere =
      emp && emp.modeRamassage !== 'domicile' && emp.repereId
        ? reperes.find((r) => r.id === emp.repereId)
        : undefined;
    const stopCoords = attachedRepere?.gps || nr.gps;

    const candidates = activeScenario.lignes.filter((l) => l.passagersTotal + 1 <= l.capaciteMax);

    if (candidates.length === 0) {
      const usedVehIds = new Set(activeScenario.lignes.map((l) => l.vehiculeId));
      const spareVeh = expandAvailableFleet(vehicules)
        .filter((v) => !usedVehIds.has(v.id) && v.capacite >= 1)
        .sort((a, b) => a.capacite - b.capacite)[0];

      if (!spareVeh || !stopCoords) {
        showFeedback('error', `Toutes les lignes actuelles ont atteint leur capacité maximale. Augmentez la flotte pour réaffecter ${nr.nom}.`);
        return;
      }

      const routeColors = ['#2563EB', '#DC2626', '#059669', '#D97706', '#7C3AED', '#0891B2', '#E11D48', '#4F46E5', '#16A34A'];
      const newIdx = activeScenario.lignes.length;
      const newStopNom = attachedRepere
        ? attachedRepere.nom
        : `Domicile: ${nr.nom} (Ajout manuel EF-103)`;
      const reservePoly: [number, number][] = isSameEndpointCoord(stopCoords, SITE_TOSYALI.coordonnees)
        ? [[stopCoords.lat, stopCoords.lng]]
        : [
            [stopCoords.lat, stopCoords.lng],
            [SITE_TOSYALI.coordonnees.lat, SITE_TOSYALI.coordonnees.lng],
          ];
      const newLigne: LigneOptimisee = {
        id: `LIGNE-${Date.now().toString().slice(-4)}-${newIdx + 1}`,
        nom: `Ligne ${String(newIdx + 1).padStart(2, '0')} - ${newStopNom.replace('Arrêt ', '').split('-')[0].trim()}`,
        vehiculeId: spareVeh.id,
        nomVehicule: `${spareVeh.nom} (${spareVeh.numeroBus})`,
        typeVehicule: spareVeh.type,
        capaciteMax: spareVeh.capacite,
        tranche: activeScenario.tranche,
        sens: activeScenario.sens,
        heureDepart: activeScenario.parametres.heureArriveeSite,
        heureArriveeSite: activeScenario.parametres.heureArriveeSite,
        distanceTotaleKm: 0,
        dureeTotaleMin: 0,
        passagersTotal: 1,
        tauxRemplissagePct: Math.round((1 / spareVeh.capacite) * 100),
        coutEstimeDzd: spareVeh.coutFixeJourDzd || 1500,
        couleurTrace: routeColors[newIdx % routeColors.length],
        arrets: [
          {
            ordre: 1,
            repereId: attachedRepere?.id,
            nomArret: newStopNom,
            gps: stopCoords,
            heurePassage: activeScenario.parametres.heureArriveeSite,
            nombrePassagers: 1,
            passagersIds: [nr.employeeId],
            estRamassageDomicile: !attachedRepere,
            distanceDepuisPrecedentKm: 0,
            tempsDepuisPrecedentMin: 0,
          },
        ],
        polylineCoords: reservePoly,
      };

      const updatedNonRamasses = activeScenario.nonRamasses.filter((x) => x.employeeId !== nr.employeeId);
      const updatedScenario = recalculateScenarioFromLignes(
        activeScenario,
        [...activeScenario.lignes, newLigne],
        updatedNonRamasses,
        vehicules
      );

      const res = await onSaveScenario(updatedScenario);
      if (res && !res.success) {
        showFeedback('error', `Réaffectation annulée (erreur Supabase) : ${res.error || 'Erreur API'}`);
        return;
      }
      setDraftScenario(null);
      onLogAudit(
        'REAFFECTATION_MANUELLE',
        nr.badge,
        `${nr.nom} affecté manuellement à un véhicule de réserve (${spareVeh.numeroBus}).`
      );
      showFeedback(
        'success',
        res?.queued
          ? `${nr.nom} (${nr.badge}) affecté sur réserve (${spareVeh.numeroBus}, en attente hors ligne).`
          : `${nr.nom} (${nr.badge}) affecté sur un véhicule de réserve (${spareVeh.numeroBus}) et sauvegardé dans Supabase.`
      );
      if (updatedNonRamasses.length === 0) {
        setIsUncollectedDrawerOpen(false);
      }
      return;
    }

    // Prefer a line that already visits the employee's repère, otherwise closest route
    let bestLigne = candidates[0];
    let bestScore = Infinity;
    for (const l of candidates) {
      if (attachedRepere && l.arrets.some((a) => !a.estRamassageDomicile && a.repereId === attachedRepere.id)) {
        bestLigne = l;
        bestScore = -1;
        break;
      }
      if (stopCoords && l.arrets.length > 0) {
        const minDist = Math.min(...l.arrets.map((a) => calculateHaversineDistanceM(stopCoords, a.gps)));
        if (minDist < bestScore) {
          bestScore = minDist;
          bestLigne = l;
        }
      } else {
        const freeSeats = l.capaciteMax - l.passagersTotal;
        const score = -freeSeats;
        if (score < bestScore) {
          bestScore = score;
          bestLigne = l;
        }
      }
    }

    const updatedLignes = activeScenario.lignes.map((l) => {
      if (l.id !== bestLigne.id) return l;

      if (attachedRepere) {
        const existingIdx = l.arrets.findIndex((a) => !a.estRamassageDomicile && a.repereId === attachedRepere.id);
        if (existingIdx !== -1) {
          return {
            ...l,
            arrets: l.arrets.map((a, idx) =>
              idx === existingIdx
                ? {
                    ...a,
                    nombrePassagers: a.nombrePassagers + 1,
                    passagersIds: Array.from(new Set([...a.passagersIds, nr.employeeId])),
                  }
                : a
            ),
          };
        }

        const newSharedStop = {
          ordre: l.arrets.length + 1,
          repereId: attachedRepere.id,
          nomArret: attachedRepere.nom,
          gps: attachedRepere.gps,
          heurePassage: l.heureDepart,
          nombrePassagers: 1,
          passagersIds: [nr.employeeId],
          estRamassageDomicile: false,
          distanceDepuisPrecedentKm: 0,
          tempsDepuisPrecedentMin: 0,
        };
        return { ...l, arrets: [...l.arrets, newSharedStop] };
      }

      if (nr.gps) {
        const newStop = {
          ordre: l.arrets.length + 1,
          nomArret: `Domicile: ${nr.nom} (Ajout manuel EF-103)`,
          gps: nr.gps,
          heurePassage: l.heureDepart,
          nombrePassagers: 1,
          passagersIds: [nr.employeeId],
          estRamassageDomicile: true,
          distanceDepuisPrecedentKm: 0,
          tempsDepuisPrecedentMin: 0,
        };
        return { ...l, arrets: [newStop, ...l.arrets] };
      } else if (l.arrets.length > 0) {
        const updatedArrets = l.arrets.map((a, idx) =>
          idx === 0
            ? {
                ...a,
                nombrePassagers: a.nombrePassagers + 1,
                passagersIds: [...a.passagersIds, nr.employeeId],
              }
            : a
        );
        return { ...l, arrets: updatedArrets };
      }
      return l;
    });

    const updatedNonRamasses = activeScenario.nonRamasses.filter((x) => x.employeeId !== nr.employeeId);
    const updatedScenario = recalculateScenarioFromLignes(
      activeScenario,
      updatedLignes,
      updatedNonRamasses,
      vehicules
    );

    const res = await onSaveScenario(updatedScenario);
    if (res && !res.success) {
      showFeedback('error', `Réaffectation annulée (erreur Supabase) : ${res.error || 'Erreur API'}`);
      return;
    }
    setDraftScenario(null);
    onLogAudit(
      'REAFFECTATION_MANUELLE',
      nr.badge,
      `${nr.nom} affecté manuellement à ${bestLigne.nom} (EF-103).`
    );
    showFeedback(
      'success',
      res?.queued
        ? `${nr.nom} (${nr.badge}) affecté à ${bestLigne.nom} (en attente hors ligne).`
        : `${nr.nom} (${nr.badge}) affecté manuellement à ${bestLigne.nom} et sauvegardé dans Supabase.`
    );
    if (updatedNonRamasses.length === 0) {
      setIsUncollectedDrawerOpen(false);
    }
  };

  const activeScenario = draftScenario || currentScenario || (localScenarios.length > 0 ? localScenarios[0] : null);
  const activeScenarioDepartureStops = useMemo(
    () => resolveScenarioDepartureStops(activeScenario, reperes),
    [activeScenario, reperes]
  );
  const comparedScenario = localScenarios.find((s) => s.id === compareScenarioId);

  const sortedLignes = useMemo(() => {
    if (!activeScenario) return [];
    const list = [...activeScenario.lignes];
    if (routeSortBy === 'ordre') {
      return routeSortDir === 'desc' ? list.reverse() : list;
    }
    const factor = routeSortDir === 'asc' ? 1 : -1;
    return list.sort((a, b) => {
      switch (routeSortBy) {
        case 'distance':
          return (a.distanceTotaleKm - b.distanceTotaleKm) * factor;
        case 'passagers':
          return (a.passagersTotal - b.passagersTotal) * factor;
        case 'remplissage':
          return (a.tauxRemplissagePct - b.tauxRemplissagePct) * factor;
        case 'duree':
          return (a.dureeTotaleMin - b.dureeTotaleMin) * factor;
        case 'cout':
          return (a.coutEstimeDzd - b.coutEstimeDzd) * factor;
        default:
          return 0;
      }
    });
  }, [activeScenario, routeSortBy, routeSortDir]);

  // Non-ramassés banner (EF-101 to EF-103)
  const nonRamassesCount = activeScenario ? activeScenario.indicateurs.totalNonRamasses : 0;

  const handleExportScenarioPdf = (singleLigneId?: string) => {
    if (!activeScenario) return;
    try {
      const res = exportScenarioToPdf(activeScenario, employees, {
        vehicules,
        hideSensitive: role === 'lecteur',
        includePassengerLists: true,
        singleLigneId,
      });
      onLogAudit(
        'EXPORT_SCENARIO_PDF',
        activeScenario.nom,
        singleLigneId
          ? `Export PDF feuille de route (${res.linesCount} ligne, ${res.passengersCount} passagers, ${res.pagesCount} page(s)) : ${res.filename}`
          : `Export PDF coordination terrain (${res.linesCount} lignes, ${res.passengersCount} passagers, ${res.nonRamassesCount} non ramassés, ${res.pagesCount} page(s)) : ${res.filename}`
      );
      showFeedback(
        'success',
        tr(
          `PDF généré : ${res.linesCount} ligne(s), ${res.passengersCount} passager(s) (${res.pagesCount} page(s)).`,
          `PDF generated: ${res.linesCount} route(s), ${res.passengersCount} passenger(s) (${res.pagesCount} page(s)).`
        )
      );
    } catch (err: any) {
      showFeedback(
        'error',
        tr(
          `Erreur lors de l'export PDF : ${err?.message || 'Erreur inconnue'}`,
          `PDF export failed: ${err?.message || 'Unknown error'}`
        )
      );
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {scenarioSyncError && (
        <div
          role="alert"
          data-testid="scenario-sync-error"
          className="p-3.5 rounded-lg text-xs font-semibold flex items-center justify-between gap-3 shadow-sm border bg-rose-50 border-rose-200 text-rose-900"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{scenarioSyncError}</span>
          </div>
          <button
            type="button"
            onClick={() => setScenarioSyncError(null)}
            className="text-rose-500 hover:text-rose-800 cursor-pointer shrink-0"
            aria-label={tr('Fermer l’alerte', 'Dismiss alert')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {actionFeedback && (
        <div
          role="status"
          className={`p-3 rounded-lg text-xs font-semibold flex items-center justify-between shadow-sm border ${
            actionFeedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{actionFeedback.message}</span>
          <button
            type="button"
            onClick={() => setActionFeedback(null)}
            className="text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Non-ramassés Header Banner (EF-101 to EF-103) */}
      {nonRamassesCount > 0 && (
        <div className="bg-amber-500 text-slate-950 px-4 py-3 rounded-xl font-medium text-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm border border-amber-600/30">
          <div className="flex items-center gap-2.5">
            <div className="w-6 h-6 rounded-full bg-slate-950 text-amber-400 flex items-center justify-center font-bold text-xs shrink-0">
              {nonRamassesCount}
            </div>
            <div>
              <strong className="font-bold text-sm">
                {nonRamassesCount} {tr('employé(s) non ramassé(s) sur ce shift (EF-101)', 'unassigned employee(s) on this shift (EF-101)')}
              </strong>
              <span className="block text-[11px] text-slate-900/80">
                {tr(
                  'Les employés isolés sont ramassés à domicile (EF-96). Cliquez pour examiner les motifs et réaffecter.',
                  'Isolated employees are picked up at home (EF-96). Click to review reasons and reassign.'
                )}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setIsUncollectedDrawerOpen(true)}
              className="px-3 py-1.5 bg-slate-950 hover:bg-slate-900 text-white rounded-lg text-xs font-semibold shadow-sm transition-colors"
            >
              {tr('Voir la liste nominative & Réaffecter (EF-102)', 'View List & Reassign (EF-102)')}
            </button>
          </div>
        </div>
      )}

      {/* Main Control Strip */}
      <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">
            <span>{tr('Heuristique VRP · Sweep / Clarke-Wright & 2-Opt', 'VRP Heuristic · Sweep / Clarke-Wright & 2-Opt')}</span>
            <span aria-hidden="true">·</span>
            <span>{tr('Site Tosyali Bethioua', 'Tosyali Bethioua Site')}</span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight mt-0.5">
            {tr('Optimisation des Lignes de Transport', 'Transport Route Optimization')}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {tr(
              'Paramétrez la tranche, les contraintes de temps et lancez le calcul automatique',
              'Configure shift, travel constraints, and launch automatic route optimization'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Shift Selector */}
          <div className="flex items-center p-1 bg-slate-100 rounded-lg border border-slate-200 text-xs">
            {(['JOUR', 'SOIR', 'NUIT'] as ShiftType[]).map((s) => (
              <button
                key={s}
                onClick={() => {
                  setTranche(s);
                  setHeureArriveeSite(s === 'JOUR' ? '07:45' : s === 'SOIR' ? '15:45' : '23:45');
                }}
                className={`px-3 py-1 font-semibold rounded-md transition-colors ${
                  tranche === s ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                {s === 'JOUR'
                  ? tr('Jour / Matin (08h–16h · 07:45)', 'Day / Morning (08:00–16:00 · 07:45)')
                  : s === 'SOIR'
                  ? tr('Soir (16h–00h · 15:45)', 'Evening (16:00–00:00 · 15:45)')
                  : tr('Nuit (00h–08h · 23:45)', 'Night (00:00–08:00 · 23:45)')}
              </button>
            ))}
          </div>

          {/* Fleet Quick Sizing Trigger Button */}
          {role !== 'lecteur' && (
            <button
              onClick={() => {
                setFleetSpec(buildCurrentFleetSpec());
                setIsFleetModalOpen(true);
              }}
              className="px-3 py-1.5 bg-blue-50 border border-blue-200 hover:bg-blue-100 text-blue-900 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-colors"
              title={tr('Ajuster la taille de la flotte en masse (50 pl, 29 pl, etc.)', 'Bulk adjust fleet size (50-seat, 29-seat, etc.)')}
            >
              <Bus className="w-3.5 h-3.5 text-blue-700" />
              <span>
                {tr('Flotte :', 'Fleet:')} {fleetSummary.availableUnits} {tr('bus dispo', 'avail. buses')} ({fleetSummary.totalAvailableSeats} {tr('pl.', 'seats')})
              </span>
            </button>
          )}

          {/* Coupled Round-Trip Checkbox */}
          <button
            onClick={() => setAllerRetourCouple(!allerRetourCouple)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors flex items-center gap-1.5 ${
              allerRetourCouple
                ? 'bg-purple-50 border-purple-300 text-purple-800'
                : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
            title={tr("Active l'aller-retour couplé et la réutilisation des bus aux relèves", 'Enable coupled round-trips and bus reuse across shifts')}
          >
            <Clock className="w-3.5 h-3.5 text-purple-600" />
            <span>{tr('Aller-retour couplé', 'Coupled Round-Trip')}</span>
          </button>

          {/* Parameter Settings Drawer Button */}
          <button
            onClick={() => setIsParamDrawerOpen(!isParamDrawerOpen)}
            className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm"
          >
            <Sliders className="w-3.5 h-3.5 text-slate-500" />
            <span>{tr('Paramètres', 'Parameters')}</span>
          </button>

          {/* Load Scenario Button (Supabase - fetchScenariosFromSupabase) */}
          <button
            type="button"
            data-testid="btn-load-scenario"
            onClick={() => void handleOpenLoadScenarioModal()}
            disabled={isRefreshingScenarios}
            className="px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 text-slate-800 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-blue-600" />
            <span>
              {tr('Charger un scénario', 'Load Scenario')}
              {localScenarios.length > 0 ? ` (${localScenarios.length})` : ''}
            </span>
          </button>

          {/* Save Scenario Button (Supabase - saveScenarioToSupabase) */}
          {role !== 'lecteur' && (
            <button
              type="button"
              data-testid="btn-save-scenario"
              onClick={handleOpenSaveScenarioModal}
              disabled={!activeScenario || isSavingScenario}
              title={
                !activeScenario
                  ? tr('Calculez ou chargez un scénario avant de l’enregistrer', 'Compute or load a scenario before saving')
                  : tr('Enregistrer le scénario actif dans Supabase', 'Save active scenario to Supabase')
              }
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{tr('Enregistrer le scénario', 'Save Scenario')}</span>
            </button>
          )}

          {/* Launch Optimization Button */}
          {role !== 'lecteur' && (
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => handleLaunchOptimization(false)}
                disabled={isCalculating}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white rounded-lg text-xs font-bold flex items-center gap-2 shadow-sm transition-colors cursor-pointer"
              >
                {isCalculating ? (
                  <RotateCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Play className="w-4 h-4 fill-current" />
                )}
                <span>{isCalculating ? tr('Calcul en cours...', 'Calculating...') : tr('Calculer tournées', 'Run Optimization')}</span>
              </button>
              <button
                onClick={() => handleLaunchOptimization(true)}
                disabled={isCalculating}
                className="px-2.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold cursor-pointer"
                title={tr('Forcer le recalcul complet', 'Force full recalculation')}
              >
                {tr('Forcer', 'Force')}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* STRATÉGIE & PONDÉRATION D'OPTIMISATION (Véhicules vs Distance SITE_TOSYALI vs Coût vs Remplissage) */}
      <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-sm space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 mr-1">
              <Scale className="w-4 h-4 text-rose-600" />
              <span>{tr('Stratégie & Pondération :', 'Strategy & Weighting:')}</span>
            </div>

            <button
              type="button"
              onClick={() => applyStrategyPreset('vehicules')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                strategie === 'minimiser_bus'
                  ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
              title={tr('Privilégie le nombre minimal de véhicules du parc', 'Minimizes total number of dispatched vehicles')}
            >
              {tr('Minimiser les véhicules', 'Minimize Vehicles')}
            </button>

            <button
              type="button"
              onClick={() => applyStrategyPreset('distance')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                strategie === 'minimiser_km'
                  ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
              title={tr('Privilégie la distance routière minimale depuis Site Tosyali', 'Minimizes total road distance to Tosyali Site')}
            >
              {tr('Minimiser la distance (km)', 'Minimize Distance (km)')}
            </button>

            <button
              type="button"
              onClick={() => applyStrategyPreset('equilibre')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                strategie === 'remplissage_uniforme'
                  ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
              title={tr('Équilibre nombre de bus, distance totale et remplissage', 'Balances vehicle count, distance, and occupancy')}
            >
              {tr('Équilibré (Bus / Distance)', 'Balanced (Bus / Distance)')}
            </button>

            <button
              type="button"
              onClick={() => applyStrategyPreset('cout')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                strategie === 'minimiser_cout'
                  ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
              title={tr('Minimise le coût total estimé (forfait + tarif km)', 'Minimizes estimated daily cost (fixed + per-km)')}
            >
              {tr('Minimiser le coût (DZD)', 'Minimize Cost (DZD)')}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="flex items-center gap-1.5 bg-emerald-50/80 border border-emerald-200 rounded-lg px-2 py-1">
              <Flag className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              <label
                htmlFor="select-point-depart-circuit"
                className="text-[11px] font-semibold text-emerald-900 whitespace-nowrap"
              >
                {tr('Départ ligne dédiée :', 'Dedicated Line Origin:')}
              </label>
              <select
                id="select-point-depart-circuit"
                data-testid="select-point-depart-circuit"
                value={pointDepartId === SITE_TOSYALI_ENDPOINT_ID ? NO_CUSTOM_DEPART_ID : pointDepartId}
                onChange={(e) => setPointDepartId(e.target.value)}
                className="bg-transparent text-xs font-semibold text-emerald-950 focus:outline-none max-w-[260px]"
              >
                <option value={NO_CUSTOM_DEPART_ID}>
                  {tr(
                    'Aucune ligne dédiée — Optimisation standard (Convergence Tosyali)',
                    'No dedicated line — Standard optimization (Tosyali Hub)'
                  )}
                </option>
                {designatedDepartReperes.length >= 2 && (
                  <option value={ALL_DESIGNATED_DEPARTS_ID}>
                    ★{' '}
                    {tr(
                      `Tous les départs désignés (${designatedDepartReperes.length} points) → Tosyali`,
                      `All designated origins (${designatedDepartReperes.length} stops) → Tosyali`
                    )}
                  </option>
                )}
                {reperes
                  .filter((r) => r.actif !== false && r.gps)
                  .slice()
                  .sort((a, b) => Number(Boolean(b.estDepartCircuit)) - Number(Boolean(a.estDepartCircuit)) || a.nom.localeCompare(b.nom))
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.estDepartCircuit ? '★ ' : ''}
                      {tr('Départ ligne :', 'Line origin:')} {r.nom} ({r.commune}) → Tosyali
                      {r.estDepartCircuit ? tr(' [Désigné]', ' [Designated]') : ''}
                    </option>
                  ))}
              </select>
            </div>

            <select
              aria-label={tr('Stratégie avancée', 'Advanced strategy')}
              value={strategie}
              onChange={(e) => setStrategie(e.target.value as OptimizationStrategy)}
              className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-700"
            >
              <option value="minimiser_bus">{tr('Mode : Minimiser les bus', 'Mode: Minimize buses')}</option>
              <option value="minimiser_km">{tr('Mode : Minimiser les km', 'Mode: Minimize km')}</option>
              <option value="minimiser_cout">{tr('Mode : Minimiser le coût DZD', 'Mode: Minimize cost DZD')}</option>
              <option value="remplissage_uniforme">{tr('Mode : Équilibré / Remplissage', 'Mode: Balanced / Occupancy')}</option>
              <option value="groupement_commune">{tr('Scénario : Regroupement commune', 'Scenario: Group by municipality')}</option>
              <option value="circuits_fixes">{tr('Scénario : Circuits fixes', 'Scenario: Fixed circuits')}</option>
              <option value="planning_reel">{tr('Scénario : Planning réel', 'Scenario: Actual schedule')}</option>
              <option value="circuits_nommes">{tr('Scénario : Circuits nommés', 'Scenario: Named circuits')}</option>
            </select>

            <button
              type="button"
              onClick={() => setShowWeightSliders(!showWeightSliders)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1.5 transition-colors cursor-pointer ${
                showWeightSliders
                  ? 'bg-rose-50 border-rose-300 text-rose-800'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>{tr('Pondération fine', 'Custom Weights')}</span>
              {showWeightSliders ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Barre de répartition visuelle des pondérations + repère pôle actif */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 text-[11px] text-slate-600">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-slate-900" />
              <span>{tr('Véhicules', 'Vehicles')}: <strong className="font-mono text-slate-900">{Math.round(normalizedWeights.wVeh * 100)}%</strong></span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-blue-600" />
              <span>
                {tr('Distance Site Tosyali', 'Tosyali Distance')}:{' '}
                <strong className="font-mono text-slate-900">{Math.round(normalizedWeights.wDist * 100)}%</strong>
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-600" />
              <span>{tr('Coût DZD', 'Cost DZD')}: <strong className="font-mono text-slate-900">{Math.round(normalizedWeights.wCost * 100)}%</strong></span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-amber-500" />
              <span>{tr('Équilibre', 'Balance')}: <strong className="font-mono text-slate-900">{Math.round(normalizedWeights.wBal * 100)}%</strong></span>
            </span>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-500 font-mono">
            <Route className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span data-testid="active-optimization-endpoint-label">
              {tr('Convergence :', 'Convergence:')} SITE_TOSYALI ({convergenceSite.gps.lat.toFixed(5)}, {convergenceSite.gps.lng.toFixed(5)})
              {selectedDepartureOrigins.length > 0
                ? ` · ${tr('Départ(s) ligne :', 'Dedicated line(s):')} ${selectedDepartureOrigins.map((o) => o.nom).join(', ')}`
                : ''}{' '}
              · {fleetSummary.availableUnits} {tr('véhicules', 'vehicles')} / {fleetSummary.totalAvailableSeats} {tr('places', 'seats')}
            </span>
          </div>
        </div>

        <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
          <div style={{ width: `${normalizedWeights.wVeh * 100}%` }} className="bg-slate-900 transition-all" />
          <div style={{ width: `${normalizedWeights.wDist * 100}%` }} className="bg-blue-600 transition-all" />
          <div style={{ width: `${normalizedWeights.wCost * 100}%` }} className="bg-emerald-600 transition-all" />
          <div style={{ width: `${normalizedWeights.wBal * 100}%` }} className="bg-amber-500 transition-all" />
        </div>

        {/* Curseurs de pondération personnalisée */}
        {showWeightSliders && (
          <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="font-semibold text-slate-700">{tr('Priorité Véhicules', 'Vehicle Priority')}</label>
                <span className="font-mono font-bold text-slate-900">{ponderations.poidsVehicules}</span>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={ponderations.poidsVehicules}
                onChange={(e) =>
                  setPonderations({ ...ponderations, poidsVehicules: Number(e.target.value) })
                }
                className="w-full accent-slate-900 cursor-pointer"
              />
              <span className="text-[10px] text-slate-500 block">
                {tr('Regroupe au maximum pour réduire la flotte mobilisée', 'Packs routes tightly to minimize dispatched buses')}
              </span>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="font-semibold text-slate-700">{tr('Priorité Distance (km)', 'Distance Priority (km)')}</label>
                <span className="font-mono font-bold text-blue-700">{ponderations.poidsDistance}</span>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={ponderations.poidsDistance}
                onChange={(e) =>
                  setPonderations({ ...ponderations, poidsDistance: Number(e.target.value) })
                }
                className="w-full accent-blue-600 cursor-pointer"
              />
              <span className="text-[10px] text-slate-500 block">
                {tr('Limite les détours latéraux sur la distance réelle vers Site Tosyali', 'Limits lateral detours on real road distance to Tosyali')}
              </span>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="font-semibold text-slate-700">{tr('Priorité Coût (DZD)', 'Cost Priority (DZD)')}</label>
                <span className="font-mono font-bold text-emerald-700">{ponderations.poidsCout}</span>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={ponderations.poidsCout}
                onChange={(e) =>
                  setPonderations({ ...ponderations, poidsCout: Number(e.target.value) })
                }
                className="w-full accent-emerald-600 cursor-pointer"
              />
              <span className="text-[10px] text-slate-500 block">
                {tr('Ajuste les gabarits (bus, minibus, van) selon tarif km + forfait', 'Right-sizes buses, minibuses & vans by per-km + fixed cost')}
              </span>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="font-semibold text-slate-700">{tr('Équilibrage Remplissage', 'Fill-Rate Balance')}</label>
                <span className="font-mono font-bold text-amber-700">{ponderations.poidsEquilibre}</span>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={ponderations.poidsEquilibre}
                onChange={(e) =>
                  setPonderations({ ...ponderations, poidsEquilibre: Number(e.target.value) })
                }
                className="w-full accent-amber-500 cursor-pointer"
              />
              <span className="text-[10px] text-slate-500 block">
                {tr('Répartit la charge passagers plus uniformément sur la flotte', 'Distributes passenger load evenly across vehicles')}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* PARAMETERS DRAWER */}
      {isParamDrawerOpen && (
        <div className="bg-slate-50 rounded-xl p-5 border border-slate-200 shadow-inner space-y-4 text-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-rose-600" />
              <h3 className="font-bold text-slate-900 text-sm">
                Contraintes et Paramètres d'Optimisation
              </h3>
              {savedFeedback && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-semibold animate-pulse">
                  <Check className="w-3 h-3" />
                  <span>Sauvegardé</span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleResetParams}
                className="px-2.5 py-1 text-slate-600 hover:text-slate-900 bg-white border border-slate-300 rounded text-xs font-medium flex items-center gap-1 hover:bg-slate-50"
                title="Rétablir les paramètres par défaut"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Réinitialiser</span>
              </button>
              <button onClick={() => setIsParamDrawerOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Date d'application</label>
              <input
                type="date"
                value={dateApplication}
                onChange={(e) => setDateApplication(e.target.value)}
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Heure d'arrivée au site</label>
              <input
                type="time"
                value={heureArriveeSite}
                onChange={(e) => setHeureArriveeSite(e.target.value)}
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">
                Durée max de trajet (min)
              </label>
              <input
                type="number"
                min="15"
                max="180"
                value={dureeMaxTrajetMin}
                onChange={(e) => setDureeMaxTrajetMin(Number(e.target.value))}
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded font-mono"
              />
              <span className="text-[10px] text-slate-500">Cible &le; 60 minutes à bord</span>
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">
                Vitesse moyenne (km/h)
              </label>
              <input
                type="number"
                min="20"
                max="90"
                value={vitesseMoyenneKmH}
                onChange={(e) => setVitesseMoyenneKmH(Number(e.target.value))}
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded font-mono"
              />
              <span className="text-[10px] text-slate-500">Sauvegardée automatiquement</span>
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Coefficient de détour</label>
              <input
                type="number"
                step="0.05"
                min="1.0"
                max="2.5"
                value={coefficientDetour}
                onChange={(e) => setCoefficientDetour(Number(e.target.value))}
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Arrêt par repère (min)</label>
              <input
                type="number"
                min="1"
                max="10"
                value={dureeArretMin}
                onChange={(e) => setDureeArretMin(Number(e.target.value))}
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Stratégie d'objectif</label>
              <select
                value={strategie}
                onChange={(e) => setStrategie(e.target.value as any)}
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded"
              >
                <option value="minimiser_bus">Minimiser le nombre de bus (Défaut)</option>
                <option value="remplissage_uniforme">Remplissage uniforme</option>
                <option value="minimiser_km">Minimiser les kilomètres totaux</option>
                <option value="minimiser_cout">Minimiser le coût total (DZD)</option>
                <option value="groupement_commune">« Regroupement par commune » (Nouveau scénario)</option>
                <option value="circuits_fixes">« Circuits fixes » (Nouveau scénario)</option>
                <option value="planning_reel">« Planning réel (écarts de shift) » (Nouveau scénario)</option>
                <option value="circuits_nommes">« Circuits nommés par shift » (Nouveau scénario)</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-700 font-semibold mb-1">Heuristique de construction</label>
              <select
                value={algoConstruction}
                onChange={(e) => setAlgoConstruction(e.target.value as any)}
                className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded"
              >
                <option value="sweep">Sweep (Tri polaire autour du site)</option>
                <option value="savings">Clarke & Wright (Savings)</option>
              </select>
            </div>
          </div>

          {/* Quick Fleet summary inside drawer */}
          <div className="mt-4 pt-3 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 rounded-lg border">
            <div>
              <span className="font-semibold text-slate-900 block">Flotte de transport mobilisée (Parc Véhicules)</span>
              <span className="text-[11px] text-slate-500">
                {fleetSummary.availableUnits} véhicules disponibles ({fleetSummary.maintenanceUnits} en maintenance) · {fleetSummary.totalAvailableSeats} places disponibles pour ce calcul.
              </span>
            </div>
            {role !== 'lecteur' && (
              <button
                type="button"
                onClick={() => {
                  setFleetSpec(buildCurrentFleetSpec());
                  setIsFleetModalOpen(true);
                }}
                className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded text-xs font-semibold flex items-center gap-1.5 shadow-sm shrink-0"
              >
                <Zap className="w-3.5 h-3.5 text-amber-400" />
                <span>Dimensionner la flotte en masse</span>
              </button>
            )}
           </div>

           {strategie === 'circuits_fixes' && (
             <div className="mt-4 bg-indigo-50/80 border border-indigo-200 p-4 rounded-xl space-y-3">
               <h4 className="font-bold text-xs text-indigo-900 uppercase tracking-wide">
                 Paramètres du scénario « Circuits fixes »
               </h4>
               <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                 <div>
                   <label className="block text-slate-700 font-semibold mb-1">Heure arrivée ADM</label>
                   <input
                     type="time"
                     value={heureArriveeAdm}
                     onChange={(e) => setHeureArriveeAdm(e.target.value)}
                     className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono"
                   />
                 </div>
                 <div>
                   <label className="block text-slate-700 font-semibold mb-1">Réserve flotte (%)</label>
                   <input
                     type="number"
                     min="0"
                     max="30"
                     value={reserveFlotte}
                     onChange={(e) => setReserveFlotte(Number(e.target.value))}
                     className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono"
                   />
                 </div>
                 <div>
                   <label className="block text-slate-700 font-semibold mb-1">Horizon analyse (jours)</label>
                   <input
                     type="number"
                     min="5"
                     max="30"
                     value={horizonAnalyseJours}
                     onChange={(e) => setHorizonAnalyseJours(Number(e.target.value))}
                     className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono"
                   />
                 </div>
                 <div>
                   <label className="block text-slate-700 font-semibold mb-1">Seuil exploitation min (%)</label>
                   <input
                     type="number"
                     min="5"
                     max="50"
                     value={seuilExploitationMin}
                     onChange={(e) => setSeuilExploitationMin(Number(e.target.value))}
                     className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono"
                   />
                 </div>
               </div>
               <div className="flex items-center gap-2 pt-1">
                 <input
                   type="checkbox"
                   id="circuitsAdmDedies"
                   checked={circuitsAdmDedies}
                   onChange={(e) => setCircuitsAdmDedies(e.target.checked)}
                   className="rounded text-indigo-600 focus:ring-indigo-500"
                 />
                 <label htmlFor="circuitsAdmDedies" className="text-xs text-slate-700 font-semibold">
                   Circuits ADM dédiés séparés (dimanche au jeudi)
                 </label>
               </div>
             </div>
           )}
           {strategie === 'planning_reel' && (
             <div className="mt-4 bg-amber-50/80 border border-amber-200 p-4 rounded-xl space-y-3">
               <h4 className="font-bold text-xs text-amber-900 uppercase tracking-wide">
                 Paramètres du scénario « Planning réel (écarts de shift) »
               </h4>
               <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                 <div>
                   <label className="block text-slate-700 font-semibold mb-1">Stratégie de base</label>
                   <select
                     value={strategieBase}
                     onChange={(e) => setStrategieBase(e.target.value as any)}
                     className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                   >
                     <option value="minimiser_bus">Minimiser le bus</option>
                     <option value="remplissage_uniforme">Remplissage uniforme</option>
                     <option value="minimiser_km">Minimiser les km</option>
                     <option value="minimiser_cout">Minimiser le coût (DZD)</option>
                     <option value="groupement_commune">Regroupement par commune</option>
                     <option value="circuits_fixes">Circuits fixes</option>
                   </select>
                 </div>
                 <div>
                   <label className="block text-slate-700 font-semibold mb-1">Marge tolérance (%)</label>
                   <input
                     type="number"
                     min="2"
                     max="30"
                     value={margeTolerancePct}
                     onChange={(e) => setMargeTolerancePct(Number(e.target.value))}
                     className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono"
                   />
                 </div>
                 <div>
                   <label className="block text-slate-700 font-semibold mb-1">Politique hors planning</label>
                   <select
                     value={politiqueHorsPlanning}
                     onChange={(e) => setPolitiqueHorsPlanning(e.target.value as any)}
                     className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                   >
                     <option value="places_reservees">Places réservées (Défaut)</option>
                     <option value="declaration_requise">Déclaration requise</option>
                   </select>
                 </div>
                 <div>
                   <label className="block text-slate-700 font-semibold mb-1">Simuler écarts (%)</label>
                   <input
                     type="number"
                     min="0"
                     max="25"
                     value={simulerEcartsPct}
                     onChange={(e) => setSimulerEcartsPct(Number(e.target.value))}
                     className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono"
                   />
                 </div>
               </div>
               <div className="flex items-center gap-2 pt-1">
                 <input
                   type="checkbox"
                   id="vehiculeReservePerShift"
                   checked={vehiculeReservePerShift}
                   onChange={(e) => setVehiculeReservePerShift(e.target.checked)}
                   className="rounded text-amber-600 focus:ring-amber-500"
                 />
                 <label htmlFor="vehiculeReservePerShift" className="text-xs text-slate-700 font-semibold">
                   Véhicule de réserve par shift pour les dépassements de capacité
                 </label>
               </div>
             </div>
           )}

           {strategie === 'circuits_nommes' && (
             <div className="mt-4 bg-purple-50/80 border border-purple-200 p-4 rounded-xl space-y-3">
               <h4 className="font-bold text-xs text-purple-900 uppercase tracking-wide">
                 Paramètres du scénario « Circuits nommés par shift »
               </h4>
               <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                 <div>
                   <label className="block text-slate-700 font-semibold mb-1">Seuil minimum employés par passage</label>
                   <input
                     type="number"
                     min="1"
                     max="20"
                     value={seuilMinEmployes}
                     onChange={(e) => setSeuilMinEmployes(Number(e.target.value))}
                     className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono"
                   />
                   <span className="text-[10px] text-slate-500">Sous ce seuil, le passage n'est pas opéré et va en validation</span>
                 </div>
                 <div className="flex items-center pt-5">
                   <input
                     type="checkbox"
                     id="sauterArretsVides"
                     checked={sauterArretsVides}
                     onChange={(e) => setSauterArretsVides(e.target.checked)}
                     className="rounded text-purple-600 focus:ring-purple-500"
                   />
                   <label htmlFor="sauterArretsVides" className="text-xs text-slate-700 font-semibold ml-2">
                     Sauter les arrêts vides sans passagers (horaires stables)
                   </label>
                 </div>
               </div>
             </div>
           )}
         </div>
      )}

      {/* GPS Quality Pre-Optimization Warning Banner */}
      {gpsQualityAlerts.length > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 shadow-sm space-y-3 text-xs">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-bold text-amber-950 text-sm">
                  {tr(
                    `Avertissement qualité GPS : ${gpsQualityAlerts.length} employé(s) actif(s) avec position par défaut, suspecte ou sans GPS`,
                    `GPS Quality Warning: ${gpsQualityAlerts.length} active employee(s) with default, suspect, or missing GPS`
                  )}
                </div>
                <div className="text-amber-800 flex flex-wrap gap-2">
                  <span>
                    {tr('Par défaut :', 'Default:')} <strong>{gpsQualityAlerts.filter((a) => a.niveau.includes('defaut')).length}</strong>
                  </span>
                  <span>·</span>
                  <span>
                    {tr('Suspects :', 'Suspect:')} <strong>{gpsQualityAlerts.filter((a) => a.niveau === 'suspect').length}</strong>
                  </span>
                  <span>·</span>
                  <span>
                    {tr('Sans GPS :', 'No GPS:')} <strong>{gpsQualityAlerts.filter((a) => a.niveau === 'aucun').length}</strong>
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 px-3 py-1.5 bg-white border border-amber-300 rounded-lg cursor-pointer select-none font-semibold text-amber-950">
                <input
                  type="checkbox"
                  checked={inclurePositionsParDefaut}
                  onChange={(e) => setInclurePositionsParDefaut(e.target.checked)}
                  className="rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                />
                <span>{tr('Inclure positions par défaut', 'Include default positions')}</span>
              </label>

              <button
                type="button"
                onClick={() => setShowGpsAlertList(!showGpsAlertList)}
                className="px-3 py-1.5 bg-amber-900 hover:bg-amber-800 text-white rounded-lg font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                {showGpsAlertList ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                <span>
                  {showGpsAlertList
                    ? tr('Masquer la liste', 'Hide list')
                    : tr(`Voir les ${gpsQualityAlerts.length} concerné(s)`, `View ${gpsQualityAlerts.length} affected`)}
                </span>
              </button>
            </div>
          </div>

          {!inclurePositionsParDefaut && (
            <div className="text-[11px] font-semibold text-rose-800 bg-rose-50 border border-rose-200 px-3 py-1.5 rounded-lg">
              {tr(
                `Option désactivée : ces ${gpsQualityAlerts.length} employé(s) seront exclus du prochain calcul d'optimisation.`,
                `Disabled: these ${gpsQualityAlerts.length} employee(s) will be excluded from the next optimization run.`
              )}
            </div>
          )}

          {showGpsAlertList && (
            <div className="bg-white border border-amber-200 rounded-lg max-h-48 overflow-y-auto divide-y divide-slate-100">
              {gpsQualityAlerts.slice(0, 100).map((item) => {
                const meta = getGpsBadgeMeta(item.niveau);
                return (
                  <div key={item.employee.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-slate-900">{item.employee.badge}</span>
                      <span className="font-medium text-slate-800">{item.employee.nom}</span>
                      <span className="text-slate-500">({item.employee.commune || item.employee.wilaya})</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-semibold ${meta.bgClass} ${meta.textClass} ${meta.borderClass}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${meta.dotClass}`} />
                        <span>{meta.label}</span>
                      </span>
                      <span className="text-slate-500 hidden sm:inline">{item.raison}</span>
                    </div>
                  </div>
                );
              })}
              {gpsQualityAlerts.length > 100 && (
                <div className="px-3 py-1.5 text-center text-[11px] text-slate-500 bg-slate-50">
                  ... et {gpsQualityAlerts.length - 100} autre(s) collaborateur(s). Consultez « Personnel &gt; À revalider uniquement ».
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* MODAL: Fleet Bulk Sizing */}
      {isFleetModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl max-w-xl w-full p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center">
                  <Bus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Dimensionnement de la Flotte de Transport
                  </h3>
                  <p className="text-xs text-slate-500">
                    Modifiez le nombre de bus en masse. La flotte est sauvegardée immédiatement.
                  </p>
                </div>
              </div>
              <button onClick={() => setIsFleetModalOpen(false)} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Presets */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wide block">
                Modèles de dimensionnement rapide
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={() => setFleetSpec({ bus50Count: 10, bus29Count: 10, minibus15Count: 5, van8Count: 4 })}
                  className="p-2 border border-slate-200 rounded-lg hover:border-blue-500 hover:bg-blue-50/50 text-left transition-colors"
                >
                  <span className="block text-xs font-bold text-slate-900">Standard</span>
                  <span className="block text-[11px] text-slate-500">29 bus · 897 pl.</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFleetSpec({ bus50Count: 20, bus29Count: 20, minibus15Count: 8, van8Count: 5 })}
                  className="p-2 border border-slate-200 rounded-lg hover:border-blue-500 hover:bg-blue-50/50 text-left transition-colors"
                >
                  <span className="block text-xs font-bold text-slate-900">Flotte 53 bus</span>
                  <span className="block text-[11px] text-slate-500">1 740 pl.</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFleetSpec({ bus50Count: 35, bus29Count: 25, minibus15Count: 10, van8Count: 6 })}
                  className="p-2 border border-slate-200 rounded-lg hover:border-blue-500 hover:bg-blue-50/50 text-left transition-colors"
                >
                  <span className="block text-xs font-bold text-slate-900">Renforcée 76 bus</span>
                  <span className="block text-[11px] text-slate-500">2 673 pl.</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFleetSpec({ bus50Count: 55, bus29Count: 30, minibus15Count: 12, van8Count: 8 })}
                  className="p-2 border border-slate-200 rounded-lg hover:border-blue-500 hover:bg-blue-50/50 text-left transition-colors"
                >
                  <span className="block text-xs font-bold text-slate-900">Haute Capacité</span>
                  <span className="block text-[11px] text-slate-500">105 bus · 3 864 pl.</span>
                </button>
              </div>
            </div>

            {/* Inputs per vehicle category */}
            <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-lg border border-slate-200">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Grands Bus 50 places
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min="0"
                    max="150"
                    value={fleetSpec.bus50Count}
                    onChange={(e) => setFleetSpec((prev) => ({ ...prev, bus50Count: Math.max(0, Number(e.target.value)) }))}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setFleetSpec((prev) => ({ ...prev, bus50Count: prev.bus50Count + 5 }))}
                    className="px-2 py-1.5 text-xs font-bold bg-white border border-slate-300 rounded hover:bg-slate-100"
                    title="+5 bus"
                  >
                    +5
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Bus Standard 29 places
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min="0"
                    max="150"
                    value={fleetSpec.bus29Count}
                    onChange={(e) => setFleetSpec((prev) => ({ ...prev, bus29Count: Math.max(0, Number(e.target.value)) }))}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setFleetSpec((prev) => ({ ...prev, bus29Count: prev.bus29Count + 5 }))}
                    className="px-2 py-1.5 text-xs font-bold bg-white border border-slate-300 rounded hover:bg-slate-100"
                    title="+5 bus"
                  >
                    +5
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Minibus 15 places
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={fleetSpec.minibus15Count}
                    onChange={(e) => setFleetSpec((prev) => ({ ...prev, minibus15Count: Math.max(0, Number(e.target.value)) }))}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setFleetSpec((prev) => ({ ...prev, minibus15Count: prev.minibus15Count + 2 }))}
                    className="px-2 py-1.5 text-xs font-bold bg-white border border-slate-300 rounded hover:bg-slate-100"
                    title="+2 bus"
                  >
                    +2
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Vans Navettes 8 places
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={fleetSpec.van8Count}
                    onChange={(e) => setFleetSpec((prev) => ({ ...prev, van8Count: Math.max(0, Number(e.target.value)) }))}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setFleetSpec((prev) => ({ ...prev, van8Count: prev.van8Count + 2 }))}
                    className="px-2 py-1.5 text-xs font-bold bg-white border border-slate-300 rounded hover:bg-slate-100"
                    title="+2 vans"
                  >
                    +2
                  </button>
                </div>
              </div>
            </div>

            {/* Total calculation banner */}
            {(() => {
              const totalBuses = fleetSpec.bus50Count + fleetSpec.bus29Count + fleetSpec.minibus15Count + fleetSpec.van8Count;
              const totalPlaces = (fleetSpec.bus50Count * 50) + (fleetSpec.bus29Count * 29) + (fleetSpec.minibus15Count * 15) + (fleetSpec.van8Count * 8);
              return (
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 flex items-center justify-between text-xs">
                  <div>
                    <span className="font-semibold text-blue-900 block">Capacité Flotte Générée</span>
                    <span className="text-blue-700">
                      <strong>{totalBuses} véhicules</strong> au total
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-xl font-bold font-mono text-blue-900">{totalPlaces}</span>
                    <span className="text-[11px] text-blue-700 block">places assises</span>
                  </div>
                </div>
              );
            })()}

            {/* Actions */}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setIsFleetModalOpen(false)}
                className="px-3 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => handleApplyFleetSizing(fleetSpec)}
                className="px-4 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 rounded-lg shadow-sm flex items-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Appliquer et Sauvegarder la Flotte</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Empty state when no scenario is loaded yet (no automatic startup mock generation) */}
      {!activeScenario && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center mx-auto">
            <Bus className="w-6 h-6" />
          </div>
          <h2 className="text-base font-bold text-slate-900">
            {tr('Aucun scénario d’optimisation actif', 'No Active Optimization Scenario')}
          </h2>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {tr(
              'Chargez un scénario déjà enregistré dans Supabase ou lancez un nouveau calcul de tournées à partir des données réelles.',
              'Load a scenario saved in Supabase or launch a new route calculation from live data.'
            )}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => void handleOpenLoadScenarioModal()}
              className="px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <FolderOpen className="w-4 h-4 text-blue-600" />
              <span>{tr('Charger un scénario', 'Load Scenario')}</span>
            </button>
            {role !== 'lecteur' && (
              <button
                type="button"
                onClick={() => handleLaunchOptimization(true)}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>{tr('Calculer tournées', 'Run Optimization')}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Active Scenario Results Overview */}
      {activeScenario && (
        <div className="space-y-6">
          {/* Indicators Bar (EF-53, §10) */}
          <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-sm font-bold text-slate-900">{activeScenario.nom}</span>
                {(activeScenario.typeScenario === 'circuit_reel' ||
                  activeScenario.parametres.strategie === 'circuit_reel') && (
                  <span
                    data-testid="badge-circuit-reel"
                    className="px-2 py-0.5 text-[10px] font-bold rounded bg-rose-100 text-rose-800 border border-rose-200 uppercase"
                  >
                    {tr('Circuit réel', 'Real circuit')}
                  </span>
                )}
                {activeScenario.parametres.periodePlanningReel && (
                  <span className="px-2 py-0.5 text-[10px] font-mono font-semibold rounded bg-slate-100 text-slate-700 border border-slate-200">
                    {activeScenario.parametres.periodePlanningReel.debut} → {activeScenario.parametres.periodePlanningReel.fin}
                  </span>
                )}
                {activeScenarioDepartureStops.length > 0 && (
                  <span
                    data-testid="badge-scenario-depart-point"
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold rounded bg-emerald-100 text-emerald-800 border border-emerald-300"
                  >
                    <Flag className="w-2.5 h-2.5" />
                    <span>
                      {tr('Départ(s) ligne :', 'Dedicated line(s):')}{' '}
                      {activeScenarioDepartureStops.map((s) => s.nom).join(', ')} → {SITE_TOSYALI.nom}
                    </span>
                  </span>
                )}
                {activeScenario.importPlanningId && onOpenRealPlanningAnalysis && (
                  <button
                    type="button"
                    data-testid="btn-open-source-analysis"
                    onClick={() => onOpenRealPlanningAnalysis(activeScenario.importPlanningId!)}
                    className="px-2.5 py-0.5 text-[11px] font-semibold rounded bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 cursor-pointer"
                  >
                    {tr('Voir analyse source', 'View source analysis')}
                  </button>
                )}
                {savedScenarios.length > 1 && (
                  <select
                    value={activeScenario.id}
                    onChange={(e) => {
                      const found = savedScenarios.find((s) => s.id === e.target.value);
                      if (found) {
                        handleSelectScenarioToLoad(found);
                      }
                    }}
                    className="text-xs bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1 font-semibold text-slate-800"
                    aria-label="Sélectionner un scénario d'optimisation"
                  >
                    {savedScenarios.map((sc) => (
                      <option key={sc.id} value={sc.id}>
                        {sc.typeScenario === 'circuit_reel' ? '[Circuit réel] ' : ''}
                        {sc.nom} ({sc.tranche} · {sc.indicateurs.nombreBusUtilises} bus)
                      </option>
                    ))}
                  </select>
                )}
                <span
                  className={`px-2 py-0.5 text-[10px] font-bold rounded uppercase ${
                    activeScenario.statut === 'publie'
                      ? 'bg-emerald-100 text-emerald-800'
                      : activeScenario.statut === 'valide'
                      ? 'bg-blue-100 text-blue-800'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {activeScenario.statut}
                </span>
                <span className="text-xs text-slate-400 font-mono">v{activeScenario.versionAlgo}</span>
                {(() => {
                  const sharedReperes = new Set(
                    activeScenario.lignes.flatMap((l) =>
                      l.arrets
                        .filter((a) => !a.estRamassageDomicile && a.repereId && (a.busPartagesCount || 1) > 1)
                        .map((a) => a.repereId!)
                    )
                  );
                  if (sharedReperes.size === 0) return null;
                  return (
                    <span className="px-2 py-0.5 text-[10px] font-semibold rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                      Multi-bus : {sharedReperes.size} point(s) partagé(s)
                    </span>
                  );
                })()}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeScenario.statut !== 'publie' && role === 'admin' && (
                  <button
                    onClick={handlePublishScenario}
                    className="px-3 py-1 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-md shadow-sm"
                  >
                    {tr('Publier le scénario', 'Publish Scenario')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleExportScenarioPdf()}
                  className="px-2.5 py-1 text-xs font-semibold border border-rose-300 bg-rose-50 text-rose-800 rounded hover:bg-rose-100 flex items-center gap-1 cursor-pointer"
                  title={tr(
                    'Exporter le scénario complet en PDF (lignes de bus, arrêts et effectifs nominatifs pour la coordination terrain)',
                    'Export active scenario to PDF (bus routes, stops, and assigned employees for field coordination)'
                  )}
                >
                  <FileText className="w-3.5 h-3.5 text-rose-600" />
                  <span>{tr('Exporter PDF', 'Export PDF')}</span>
                </button>
                <button
                  onClick={() =>
                    exportLinesToCsv(
                      activeScenario.lignes,
                      undefined,
                      activeScenario.parametres.periodePlanningReel
                    )
                  }
                  className="px-2.5 py-1 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" />
                  <span>{tr('CSV Lignes', 'Routes CSV')}</span>
                </button>
                <button
                  onClick={() => exportPlanRamassageParEmployeToCsv(activeScenario, employees)}
                  className="px-2.5 py-1 text-xs font-medium border border-emerald-300 bg-emerald-50 text-emerald-800 rounded hover:bg-emerald-100 flex items-center gap-1"
                  title={tr('Plan de ramassage par employé (CSV)', 'Employee pickup plan (CSV)')}
                >
                  <Download className="w-3.5 h-3.5 text-emerald-600" />
                  <span>{tr('Plan Employé CSV', 'Employee Plan CSV')}</span>
                </button>
                <button
                  onClick={() => exportScenarioToKml(activeScenario)}
                  className="px-2.5 py-1 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" />
                  <span>KML</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
                <span className="text-slate-500 block">{tr('Bus Mobilisés :', 'Buses Mobilized:')}</span>
                <span className="text-lg font-bold text-slate-900 font-mono">
                  {activeScenario.indicateurs.nombreBusUtilises}
                </span>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
                <span className="text-slate-500 block">{tr('Passagers Transportés :', 'Passengers Transported:')}</span>
                <span className="text-lg font-bold text-blue-700 font-mono">
                  {activeScenario.indicateurs.totalPassagersTransportes}
                </span>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
                <span className="text-slate-500 block">{tr('Taux Remplissage :', 'Occupancy Rate:')}</span>
                <span className="text-lg font-bold text-emerald-700 font-mono">
                  {activeScenario.indicateurs.tauxRemplissageMoyenPct}%
                </span>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
                <span className="text-slate-500 block">{tr('Distance Totale :', 'Total Distance:')}</span>
                <span className="text-lg font-bold text-slate-900 font-mono">
                  {activeScenario.indicateurs.distanceTotaleKm} km
                </span>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
                <span className="text-slate-500 block">{tr('Durée Max Trajet :', 'Max Trip Duration:')}</span>
                <span className="text-lg font-bold text-slate-900 font-mono">
                  {activeScenario.indicateurs.dureeMaxTrajetMin} min
                </span>
              </div>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-100">
                <span className="text-slate-500 block">{tr('Coût Estimé :', 'Estimated Cost:')}</span>
                <span className="text-lg font-bold text-slate-900 font-mono">
                  {activeScenario.indicateurs.coutTotalDzd.toLocaleString()} DZD
                </span>
              </div>
            </div>

            {activeScenario.indicateurs.circuitReelStats && (
              <div className="pt-3 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-[11px]">
                <div className="p-2.5 rounded-lg bg-rose-50/70 border border-rose-100">
                  <span className="text-rose-700 block">{tr('Bus au pic', 'Peak buses')}</span>
                  <strong className="font-mono text-sm text-rose-950">
                    {activeScenario.indicateurs.circuitReelStats.busNecessairesAuPic}
                  </strong>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <span className="text-slate-600 block">{tr('Remplissage moy.', 'Avg occupancy')}</span>
                  <strong className="font-mono text-sm text-slate-900">
                    {activeScenario.indicateurs.circuitReelStats.remplissageMoyenPct}%
                  </strong>
                </div>
                <div className="p-2.5 rounded-lg bg-emerald-50/70 border border-emerald-100">
                  <span className="text-emerald-700 block">{tr('Écarts réaffectés', 'Deviations reassigned')}</span>
                  <strong className="font-mono text-sm text-emerald-950">
                    {activeScenario.indicateurs.circuitReelStats.ecartsShiftReaffectesTotal}
                  </strong>
                </div>
                <div className="p-2.5 rounded-lg bg-amber-50/70 border border-amber-100">
                  <span className="text-amber-800 block">{tr('Écarts sans place', 'Deviations unseated')}</span>
                  <strong className="font-mono text-sm text-amber-950">
                    {activeScenario.indicateurs.circuitReelStats.ecartsShiftSansPlaceTotal}
                  </strong>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <span className="text-slate-600 block">{tr('Circuits sous seuil', 'Circuits below min')}</span>
                  <strong className="font-mono text-sm text-slate-900">
                    {activeScenario.indicateurs.circuitReelStats.circuitsSousSeuilMin.length}
                  </strong>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <span className="text-slate-600 block">{tr('Km moy./jour', 'Avg km/day')}</span>
                  <strong className="font-mono text-sm text-slate-900">
                    {activeScenario.indicateurs.circuitReelStats.kmMoyenJour} km
                  </strong>
                </div>
              </div>
            )}
          </div>

          {/* Interactive Route Map & Lines List Split */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left Column: Lines List */}
            <div className="lg:col-span-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="font-semibold text-slate-500">
                  <span>{activeScenario.lignes.length} {tr('LIGNES CALCULÉES', 'COMPUTED ROUTES')}</span>
                  {activeScenario.parametres.distanceSource && (
                    <span className="ml-2 px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-semibold">
                      {activeScenario.parametres.distanceSource === 'osrm'
                        ? tr('Distance routière OSRM', 'OSRM Road Distance')
                        : tr('Distance routière estimée', 'Estimated Road Distance')}
                    </span>
                  )}
                </div>

                {/* Tri des lignes calculées */}
                <div className="flex items-center gap-1.5">
                  <select
                    aria-label={tr('Trier les lignes calculées', 'Sort computed routes')}
                    value={routeSortBy}
                    onChange={(e) => {
                      const nextSort = e.target.value as typeof routeSortBy;
                      setRouteSortBy(nextSort);
                      setRouteSortDir(nextSort === 'ordre' ? 'asc' : 'desc');
                    }}
                    className="px-2 py-1 bg-white border border-slate-200 rounded-md text-[11px] font-semibold text-slate-700"
                  >
                    <option value="ordre">{tr('Tri : Ordre initial', 'Sort: Default order')}</option>
                    <option value="distance">{tr('Tri : Distance (km)', 'Sort: Distance (km)')}</option>
                    <option value="passagers">{tr('Tri : Passagers', 'Sort: Passengers')}</option>
                    <option value="remplissage">{tr('Tri : Remplissage (%)', 'Sort: Occupancy (%)')}</option>
                    <option value="duree">{tr('Tri : Durée (min)', 'Sort: Duration (min)')}</option>
                    <option value="cout">{tr('Tri : Coût (DZD)', 'Sort: Cost (DZD)')}</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => setRouteSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                    className="p-1 bg-white border border-slate-200 hover:bg-slate-50 rounded-md text-slate-600 cursor-pointer"
                    title={routeSortDir === 'asc' ? tr('Ordre croissant', 'Ascending') : tr('Ordre décroissant', 'Descending')}
                  >
                    <ArrowUpDown className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="space-y-3 max-h-[640px] overflow-y-auto pr-1">
                {sortedLignes.map((ligne) => {
                  const isSelected = selectedLigneId === ligne.id;
                  const isExpanded = expandedLigneId === ligne.id;

                  return (
                    <div
                      key={ligne.id}
                      className={`bg-white rounded-xl border transition-all shadow-sm overflow-hidden ${
                        isSelected
                          ? 'border-rose-500 ring-2 ring-rose-500/10'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div
                        onClick={() => setSelectedLigneId(isSelected ? null : ligne.id)}
                        className="p-4 cursor-pointer flex items-start justify-between gap-3 select-none"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className="w-3 h-3 rounded-full shrink-0"
                              style={{ backgroundColor: ligne.couleurTrace }}
                            />
                            <h3 className="font-bold text-slate-900 text-xs">{ligne.nom}</h3>
                            {ligne.pointDepartId &&
                              ligne.pointDepartId !== SITE_TOSYALI_ENDPOINT_ID &&
                              ligne.pointDepartId !== NO_CUSTOM_DEPART_ID && (
                                <span
                                  data-testid={`badge-ligne-depart-${ligne.id}`}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-bold"
                                >
                                  <Flag className="w-2.5 h-2.5" />
                                  <span>
                                    {ligne.sens === 'retour'
                                      ? `${tr('Retour →', 'Return →')} ${ligne.pointDepartNom || ligne.arrets[ligne.arrets.length - 1]?.nomArret || ''}`
                                      : `${tr('Départ :', 'Start:')} ${ligne.pointDepartNom || ligne.arrets[0]?.nomArret || ''}`}
                                  </span>
                                </span>
                              )}
                          </div>
                          <div className="text-[11px] text-slate-500 space-y-0.5">
                            <div>
                              {ligne.nomVehicule} ·{' '}
                              <strong className="text-slate-700 font-mono">
                                {ligne.passagersTotal}/{ligne.capaciteMax} passagers ({ligne.tauxRemplissagePct}%)
                              </strong>
                            </div>
                            {ligne.estLigneMixte ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                                Ligne mixte ({ligne.communesDesservies?.length || 2} communes: {(ligne.communesDesservies || []).join(', ')})
                              </span>
                            ) : ligne.communesDesservies && ligne.communesDesservies.length > 0 ? (
                              <span className="text-[11px] text-slate-600">
                                Commune : <strong>{ligne.communesDesservies[0]}</strong>
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                            <span>Départ: <strong className="font-mono">{ligne.heureDepart}</strong></span>
                            <span>Arrivée: <strong className="font-mono">{ligne.heureArriveeSite}</strong></span>
                            <span className="font-mono font-semibold text-blue-700">{ligne.distanceTotaleKm} km</span>
                            <span className="font-mono text-slate-500">{ligne.dureeTotaleMin} min</span>
                            <span className="font-mono text-emerald-700">{ligne.coutEstimeDzd.toLocaleString()} DZD</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setPrintingLigne(ligne);
                              setIsPrintModalOpen(true);
                            }}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded"
                            title="Feuille de route chauffeur (EF-57)"
                          >
                            <Printer className="w-4 h-4" />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedLigneId(isExpanded ? null : ligne.id);
                            }}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded"
                          >
                            {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      {/* Expandable Stops Sequence (EF-53, EF-55) */}
                      {isExpanded && (
                        <div className="bg-slate-50 border-t border-slate-100 p-3.5 space-y-2 text-xs">
                          <div className="text-[10px] font-bold uppercase text-slate-500 tracking-wider">
                            Séquence des {ligne.arrets.length} arrêts
                          </div>

                          <div className="divide-y divide-slate-200/60 max-h-48 overflow-y-auto">
                            {ligne.arrets.map((arret) => (
                              <div key={arret.ordre} className="py-2 flex items-center justify-between text-[11px]">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-bold text-slate-500 w-4">
                                    {arret.ordre}.
                                  </span>
                                    <div>
                                      <span className="font-semibold text-slate-800 block">
                                        {arret.nomArret}
                                      </span>
                                      {arret.estRamassageDomicile && (
                                        <span className="text-[10px] text-emerald-700 font-medium block">
                                          Ramassage individuel à domicile (EF-96)
                                        </span>
                                      )}
                                      {!arret.estRamassageDomicile && (arret.busPartagesCount || 1) > 1 && (
                                        <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-semibold">
                                          Multi-bus : {arret.busPartagesCount} bus · Passage {arret.lotPickupIndex || 1}/{arret.busPartagesCount}
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                <div className="flex items-center gap-2 text-right">
                                  <div>
                                    <span className="font-mono font-bold text-slate-800 block">
                                      {arret.heurePassage}
                                    </span>
                                    <span className="text-[10px] text-slate-500">
                                      +{arret.nombrePassagers} passager(s)
                                    </span>
                                  </div>

                                  {/* Manual Reassignment Dropdown (EF-55) */}
                                  {role !== 'lecteur' && activeScenario.lignes.length > 1 && (
                                    <select
                                      aria-label={`Déplacer l'arrêt ${arret.nomArret} vers une autre ligne`}
                                      onChange={(e) => {
                                        if (e.target.value) {
                                          handleMoveStopToLine(ligne.id, e.target.value, arret.ordre);
                                        }
                                      }}
                                      value=""
                                      className="text-[10px] bg-white border border-slate-200 rounded px-1 py-0.5"
                                    >
                                      <option value="" disabled>
                                        Transférer...
                                      </option>
                                      {activeScenario.lignes
                                        .filter((l) => l.id !== ligne.id)
                                        .map((other) => (
                                          <option key={other.id} value={other.id}>
                                            Vers {other.nom}
                                          </option>
                                        ))}
                                    </select>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>

                          {/* Google Maps External Navigation Link (EF-57) */}
                          <div className="pt-2 border-t border-slate-200">
                            {(() => {
                              const links =
                                ligne.sens === 'retour' && ligne.arrets.length > 0
                                  ? generateGoogleMapsLinks(
                                      [
                                        SITE_TOSYALI.coordonnees,
                                        ...ligne.arrets.slice(0, -1).map((a) => a.gps),
                                      ],
                                      ligne.arrets[ligne.arrets.length - 1].gps
                                    )
                                  : generateGoogleMapsLinks(
                                      ligne.arrets.map((a) => a.gps),
                                      SITE_TOSYALI.coordonnees
                                    );
                              return (
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <a
                                    href={links[0]}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1.5 text-xs text-blue-600 hover:underline font-semibold"
                                  >
                                    <span>Ouvrir itinéraire dans Google Maps GPS</span>
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </a>
                                  {activeScenario.parametres.periodePlanningReel && (
                                    <span className="text-[10px] font-mono text-slate-500">
                                      Planning réel : {activeScenario.parametres.periodePlanningReel.debut} →{' '}
                                      {activeScenario.parametres.periodePlanningReel.fin}
                                    </span>
                                  )}
                                </div>
                              );
                            })()}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right Column: Interactive Leaflet Map */}
            <div className="lg:col-span-7">
              <div className="sticky top-20">
                <MapViewer
                  lignes={activeScenario.lignes}
                  circuitEndpoint={convergenceSite}
                  departureStops={activeScenarioDepartureStops}
                  selectedLigneId={selectedLigneId || undefined}
                  isolatedStops={activeScenario.lignes.flatMap((l) =>
                    l.arrets.filter((a) => a.estRamassageDomicile)
                  )}
                  height="640px"
                  autoFitBounds={true}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* DRAWER: Non-Ramassés Nominative List (EF-101 to EF-103) */}
      {isUncollectedDrawerOpen && activeScenario && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl max-w-4xl w-full p-6 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  <span>Employés Non Ramassés ({activeScenario.nonRamasses.length})</span>
                </h3>
                <p className="text-xs text-slate-500">
                  Triable et exportable. Pour chaque employé: motif exact et action recommandée.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => exportNonRamassesToCsv(activeScenario.nonRamasses)}
                  className="px-2.5 py-1 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50 flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" />
                  <span>Export CSV</span>
                </button>
                <button
                  onClick={() => setIsUncollectedDrawerOpen(false)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="p-2.5">Matricule</th>
                    <th className="p-2.5">Nom & Groupe</th>
                    <th className="p-2.5">Adresse / Commune</th>
                    <th className="p-2.5">Raison de non-ramassage</th>
                    <th className="p-2.5">Action Suggérée</th>
                    {role !== 'lecteur' && <th className="p-2.5 text-right">Réaffectation</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeScenario.nonRamasses.map((nr, idx) => (
                    <tr
                      key={`${nr.employeeId}-${nr.shift}-${nr.raison}-${nr.pointPrevu}-${idx}`}
                      className="hover:bg-slate-50"
                    >
                      <td className="p-2.5 font-mono font-bold text-slate-900">{nr.badge}</td>
                      <td className="p-2.5">
                        <span className="font-semibold text-slate-800 block">{nr.nom}</span>
                        <span className="text-[11px] text-blue-700 font-mono">
                          Groupe {nr.groupe} • {nr.shift}
                        </span>
                      </td>
                      <td className="p-2.5">
                        <span className="block text-slate-800">{nr.commune} ({nr.wilaya})</span>
                        <span className="text-[10px] text-slate-400">{nr.adresse}</span>
                      </td>
                      <td className="p-2.5">
                        <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-amber-100 text-amber-800 uppercase">
                          {nr.raison.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="p-2.5 text-slate-600 text-[11px] max-w-xs">{nr.actionSuggeree}</td>
                      {role !== 'lecteur' && (
                        <td className="p-2.5 text-right">
                          <button
                            onClick={() => handleManualAssignUncollected(nr)}
                            className="px-2 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded text-[11px] font-semibold"
                          >
                            Affecter à la main
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Printable Driver Route Sheet (Feuille de Route Chauffeur EF-57, EF-120) */}
      {isPrintModalOpen && printingLigne && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl max-w-2xl w-full p-6 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 no-print">
              <h3 className="text-sm font-bold text-slate-900">
                Feuille de Route Chauffeur (EF-57, EF-120)
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleExportScenarioPdf(printingLigne.id)}
                  className="px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 shadow-sm cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Télécharger PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 shadow-sm cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Imprimer</span>
                </button>
                <button
                  onClick={() => setIsPrintModalOpen(false)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Printable Document Layout */}
            <div className="space-y-4 text-xs font-sans p-4 border border-slate-200 rounded-lg">
              <div className="flex items-center justify-between border-b pb-3 border-slate-200">
                <div>
                  <h2 className="text-base font-bold text-slate-900">TOSYALI ALGÉRIE · TRANSPORT PERSONNEL</h2>
                  <div className="text-slate-500 text-[11px]">Site Sidérurgique Bethioua · Feuille de Route Officielle</div>
                </div>
                <div className="text-right">
                  <div className="text-sm font-bold text-slate-900 font-mono">{printingLigne.nom}</div>
                  <div className="text-[11px] text-slate-600">Tranche {printingLigne.tranche} · {dateApplication}</div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 bg-slate-50 p-3 rounded border border-slate-200 text-[11px]">
                <div>Véhicule: <strong>{printingLigne.nomVehicule}</strong></div>
                <div>Capacité: <strong>{printingLigne.capaciteMax} places</strong></div>
                <div>Passagers à bord: <strong>{printingLigne.passagersTotal}</strong></div>
                <div>
                  {printingLigne.sens === 'retour'
                    ? `Départ ${SITE_TOSYALI.nom} :`
                    : `Départ ${printingLigne.pointDepartNom ? `(${printingLigne.pointDepartNom})` : 'premier arrêt'} :`}{' '}
                  <strong>{printingLigne.heureDepart}</strong>
                </div>
                <div>
                  {printingLigne.sens === 'retour'
                    ? `Terminus Retour (${printingLigne.pointDepartNom || printingLigne.arrets[printingLigne.arrets.length - 1]?.nomArret || 'Fin de ligne'}) :`
                    : `Arrivée site (${SITE_TOSYALI.nom}) :`}{' '}
                  <strong>{printingLigne.heureArriveeSite}</strong>
                </div>
                <div>Distance: <strong>{printingLigne.distanceTotaleKm} km</strong></div>
              </div>

              <div>
                <h4 className="font-bold text-slate-900 mb-2">ORDRE DES ARRÊTS & HORAIRES DE PASSAGE:</h4>
                <table className="w-full text-left border border-slate-200 text-[11px]">
                  <thead className="bg-slate-100 font-semibold">
                    <tr>
                      <th className="p-2">Ordre</th>
                      <th className="p-2">Arrêt / Lieu</th>
                      <th className="p-2">Heure Prévue</th>
                      <th className="p-2">Passagers</th>
                      <th className="p-2">Type</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {printingLigne.sens === 'retour' && (
                      <tr className="bg-rose-50/60 font-bold">
                        <td className="p-2 font-mono">0</td>
                        <td className="p-2">{SITE_TOSYALI.nom} ({SITE_TOSYALI.commune})</td>
                        <td className="p-2 font-mono">{printingLigne.heureDepart}</td>
                        <td className="p-2 font-mono">Embarquement site</td>
                        <td className="p-2">Site Usine (Départ Retour)</td>
                      </tr>
                    )}
                    {printingLigne.arrets.map((a) => (
                      <tr key={a.ordre}>
                        <td className="p-2 font-mono font-bold">{a.ordre}</td>
                        <td className="p-2 font-medium">{a.nomArret}</td>
                        <td className="p-2 font-mono font-bold">{a.heurePassage}</td>
                        <td className="p-2 font-mono">
                          {printingLigne.sens === 'retour' ? `-${a.nombrePassagers}` : `+${a.nombrePassagers}`}
                        </td>
                        <td className="p-2">
                          {a.estRamassageDomicile
                            ? 'Domicile (Isolé)'
                            : (a.busPartagesCount || 1) > 1
                            ? `Repère partagé (${a.lotPickupIndex || 1}/${a.busPartagesCount} bus)`
                            : a.ordre === 1 && printingLigne.sens !== 'retour' && printingLigne.pointDepartId
                            ? 'Départ ligne dédiée'
                            : a.ordre === printingLigne.arrets.length && printingLigne.sens === 'retour'
                            ? 'Terminus Retour'
                            : 'Repère groupé'}
                        </td>
                      </tr>
                    ))}
                    {printingLigne.sens !== 'retour' && (
                      <tr className="bg-slate-50 font-bold">
                        <td className="p-2 font-mono">{printingLigne.arrets.length + 1}</td>
                        <td className="p-2">
                          {SITE_TOSYALI.nom} ({SITE_TOSYALI.commune})
                        </td>
                        <td className="p-2 font-mono">{printingLigne.heureArriveeSite}</td>
                        <td className="p-2 font-mono">Débarquement total</td>
                        <td className="p-2">Site Usine (Convergence)</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="pt-4 flex justify-between text-[11px] text-slate-500 border-t border-slate-200">
                <div>Visa Responsable Transport: __________________</div>
                <div>Signature Chauffeur: __________________</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CALCULATING PROGRESS MODAL OVERLAY */}
      {isCalculating && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-5 shadow-2xl text-center">
            <div className="w-14 h-14 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto animate-bounce">
              <Sparkles className="w-7 h-7" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Optimisation des Tournées en Cours
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                Application des algorithmes Sweep, Clarke-Wright et Or-opt pour Tosyali Algérie...
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-mono font-semibold text-slate-700">
                <span>Progression du calcul</span>
                <span>{calculationProgress}%</span>
              </div>
              <div className="w-full bg-slate-100 h-3 rounded-full overflow-hidden border border-slate-200">
                <div
                  className="bg-rose-600 h-full rounded-full transition-all duration-300"
                  style={{ width: `${calculationProgress}%` }}
                />
              </div>
            </div>

            <div className="text-[11px] text-slate-400">
              Veuillez patienter pendant la génération des matrices et l attribution des bus.
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Enregistrer le scénario dans Supabase */}
      {isSaveScenarioModalOpen && activeScenario && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Save className="w-4 h-4 text-emerald-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  {tr('Enregistrer le scénario dans Supabase', 'Save Scenario to Supabase')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsSaveScenarioModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {saveScenarioError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 font-medium">
                {saveScenarioError}
              </div>
            )}

            <form onSubmit={handleConfirmSaveScenario} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {tr('Nom du scénario *', 'Scenario Name *')}
                </label>
                <input
                  type="text"
                  required
                  value={scenarioNameInput}
                  onChange={(e) => setScenarioNameInput(e.target.value)}
                  placeholder="ex: Tournée Jour 07h45 — Référence Novembre"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none"
                />
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1 text-[11px] text-slate-600">
                <div>
                  Shift : <strong className="text-slate-900">{activeScenario.tranche}</strong> · Stratégie :{' '}
                  <strong className="text-slate-900">{activeScenario.parametres.strategie}</strong>
                </div>
                <div>
                  Contenu persisté :{' '}
                  <strong className="text-slate-900">{activeScenario.lignes.length} ligne(s)</strong>,{' '}
                  <strong className="text-slate-900">{activeScenario.indicateurs.totalPassagersTransportes} passager(s)</strong>,{' '}
                  <strong className="text-slate-900">{activeScenario.nonRamasses.length} non-ramassé(s)</strong>.
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsSaveScenarioModalOpen(false)}
                  disabled={isSavingScenario}
                  className="px-3.5 py-1.5 border border-slate-300 text-slate-700 rounded-lg font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  {tr('Annuler', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={isSavingScenario}
                  data-testid="btn-confirm-save-scenario"
                  className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{isSavingScenario ? tr('Enregistrement...', 'Saving...') : tr('Enregistrer dans Supabase', 'Save to Supabase')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Charger un scénario depuis Supabase */}
      {isLoadScenarioModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl max-w-2xl w-full p-6 space-y-4 shadow-2xl border border-slate-200 max-h-[88vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-blue-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  {tr('Charger un scénario enregistré (Supabase)', 'Load Saved Scenario (Supabase)')}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadScenariosDirectlyFromSupabase()}
                  disabled={isRefreshingScenarios}
                  className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingScenarios ? 'animate-spin' : ''}`} />
                  <span>{tr('Actualiser', 'Refresh')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsLoadScenarioModalOpen(false)}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {loadScenarioError && (
              <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 font-medium flex items-center justify-between gap-2">
                <span>{loadScenarioError}</span>
                <button
                  type="button"
                  onClick={() => void loadScenariosDirectlyFromSupabase()}
                  className="px-2.5 py-1 rounded bg-white border border-rose-300 text-rose-800 hover:bg-rose-100 text-[11px] font-bold shrink-0 cursor-pointer"
                >
                  {tr('Réessayer', 'Retry')}
                </button>
              </div>
            )}

            <div className="flex-1 overflow-y-auto space-y-2.5 text-xs">
              {isRefreshingScenarios && localScenarios.length === 0 ? (
                <div className="p-8 text-center text-slate-500 bg-slate-50 rounded-lg border border-slate-200 flex items-center justify-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin text-blue-600" />
                  <span>{tr('Chargement des scénarios depuis Supabase...', 'Loading scenarios from Supabase...')}</span>
                </div>
              ) : localScenarios.length === 0 ? (
                <div className="p-8 text-center text-slate-500 bg-slate-50 rounded-lg border border-slate-200">
                  {tr(
                    'Aucun scénario enregistré dans Supabase pour le moment.',
                    'No scenarios saved in Supabase yet.'
                  )}
                </div>
              ) : (
                localScenarios.map((sc) => {
                  const isActive = activeScenario?.id === sc.id;
                  const isConfirmingDel = confirmDeleteScenarioId === sc.id;
                  return (
                    <div
                      key={sc.id}
                      className={`p-3.5 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        isActive ? 'border-blue-400 bg-blue-50/40' : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-slate-900">{sc.nom}</span>
                          <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-slate-100 text-slate-700">
                            {sc.tranche}
                          </span>
                          {isActive && (
                            <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-blue-100 text-blue-800">
                              Actif
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 flex flex-wrap gap-2.5 font-mono">
                          <span>{sc.indicateurs.nombreBusUtilises} bus</span>
                          <span>·</span>
                          <span>{sc.indicateurs.totalPassagersTransportes} passagers</span>
                          <span>·</span>
                          <span>{sc.indicateurs.distanceTotaleKm} km</span>
                          <span>·</span>
                          <span>{sc.nonRamasses.length} non-ramassés</span>
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Modifié le {new Date(sc.modifieLe || sc.dateCalcul).toLocaleString('fr-FR')}
                          {sc.auteur ? ` · par ${sc.auteur}` : ''}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleSelectScenarioToLoad(sc)}
                          className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md font-semibold cursor-pointer"
                        >
                          {tr('Charger', 'Load')}
                        </button>
                        {role !== 'lecteur' && onDeleteScenario && (
                          isConfirmingDel ? (
                            <button
                              type="button"
                              disabled={deletingScenarioId === sc.id}
                              onClick={() => void handleConfirmDeleteScenario(sc.id)}
                              className="px-2.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-md font-bold cursor-pointer"
                            >
                              {deletingScenarioId === sc.id ? '...' : tr('Confirmer', 'Confirm')}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteScenarioId(sc.id)}
                              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                              title={tr('Supprimer ce scénario', 'Delete scenario')}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
