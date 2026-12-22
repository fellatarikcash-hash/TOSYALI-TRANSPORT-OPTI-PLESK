import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import L from 'leaflet';
import * as d3 from 'd3';
import Supercluster from 'supercluster';
import { Coordinates, Repere, LigneOptimisee, ArretLigne, Employee } from '../types';
import { SITE_TOSYALI } from '../config/site';
import { VALID_ZONE_POLYGON, estimateRoadDistanceKm, isLocationInSea } from '../lib/geo';
import {
  computeD3DensityContours,
  createD3HeatmapColorScale,
  getD3HeatmapLegendStops,
} from '../lib/d3DensityHeatmap';
import {
  buildGpsDuplicateIndex,
  evaluateCoordsGpsValidity,
  evaluateEmployeeGpsValidity,
  evaluateRepereGpsValidity,
  GpsValidityResult,
  MapGpsValidityStatus,
  resolveLocationDataSource,
} from '../lib/gpsPrecision';
import { exportMapViewToPdf, MapExportBasemap } from '../lib/mapPdfExport';
import {
  CircuitEndpoint,
  getDefaultSiteTosyaliEndpoint,
  getDesignatedDepartReperes,
  NO_CUSTOM_DEPART_ID,
  repereToCircuitEndpoint,
  SITE_TOSYALI_ENDPOINT_ID,
} from '../lib/circuitEndpoint';
import {
  Users,
  MapPin,
  Factory,
  Flag,
  Layers,
  Flame,
  ShieldCheck,
  ShieldAlert,
  FileDown,
  Loader2,
  Check,
  X,
  Edit2,
  Filter,
  AlertTriangle,
  Sparkles,
  Crosshair,
  Anchor,
} from 'lucide-react';

interface MapViewerProps {
  center?: Coordinates;
  zoom?: number;
  employees?: Employee[];
  enableClustering?: boolean;
  enableHeatmap?: boolean;
  showHeatmap?: boolean;
  onToggleHeatmap?: (visible: boolean) => void;
  heatmapBandwidth?: number;
  heatmapOpacity?: number;
  heatmapEmployeeIds?: Set<string>;
  onSelectEmployee?: (emp: Employee) => void;
  highlightEmployeeId?: string;
  reperes?: Repere[];
  selectedRepereId?: string;
  onSelectRepere?: (rep: Repere) => void;
  onDeselectRepere?: () => void;
  onToggleRepereDepartCircuit?: (rep: Repere) => void | Promise<void>;
  isTogglingDepartCircuit?: boolean;
  onRenameRepere?: (
    rep: Repere,
    newName: string
  ) => Promise<{ ok: boolean; pendingConfirm?: boolean; error?: string }>;
  isRenamingRepere?: boolean;
  lignes?: LigneOptimisee[];
  selectedLigneId?: string;
  markerPosition?: Coordinates;
  onMarkerChange?: (coords: Coordinates) => void;
  isDraggableMarker?: boolean;
  repositionOrigin?: Coordinates;
  repositionPreviewRadiusM?: number;
  pickupCircleRadiusM?: number;
  isolatedStops?: ArretLigne[];
  height?: string;
  showSite?: boolean;
  showZoneBoundary?: boolean;
  showLayerControls?: boolean;
  showLegend?: boolean;
  showGpsValidity?: boolean;
  showPdfExport?: boolean;
  exportTitle?: string;
  autoFitBounds?: boolean;
  hideSensitiveCoordinates?: boolean;
  circuitEndpoint?: CircuitEndpoint;
  departureStops?: CircuitEndpoint[];
  onBatchGeocodeInvalid?: (
    employeeIds: string[],
    filterStatus: 'invalide' | 'non_valide' | 'all_invalid'
  ) => Promise<void> | void;
  isBatchGeocodingInvalid?: boolean;
  onAdaptOffshore?: (employeeIds?: string[]) => Promise<void> | void;
  isAdaptingOffshore?: boolean;
}

const PICKUP_POINT_CIRCLE_RADIUS_M = 700;

const GROUP_COLORS: Record<string, string> = {
  G1: '#2563EB', // Blue
  G2: '#059669', // Emerald
  G3: '#D97706', // Amber
  G4: '#7C3AED', // Purple
  ADM: '#475569', // Slate
};

const EMPTY_EMPLOYEES: Employee[] = [];
const EMPTY_REPERES: Repere[] = [];
const EMPTY_LIGNES: LigneOptimisee[] = [];
const EMPTY_ISOLATED_STOPS: ArretLigne[] = [];

type BasemapKey =
  | 'osm'
  | 'proxy_osm'
  | 'esri_street'
  | 'proxy_esri_street'
  | 'satellite'
  | 'proxy_satellite';

const BASEMAP_PROVIDERS: Record<
  BasemapKey,
  { url: string; attribution: string; subdomains?: string; maxZoom: number; nextFallback?: BasemapKey }
> = {
  osm: {
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors | Tosyali Algérie',
    maxZoom: 19,
    nextFallback: 'proxy_osm',
  },
  proxy_osm: {
    url: '/api/tiles/osm/{z}/{x}/{y}',
    attribution: '&copy; OpenStreetMap contributors | Tosyali Algérie',
    maxZoom: 19,
    nextFallback: 'esri_street',
  },
  esri_street: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri | Tosyali Algérie',
    maxZoom: 19,
    nextFallback: 'proxy_esri_street',
  },
  proxy_esri_street: {
    url: '/api/tiles/esri_street/{z}/{x}/{y}',
    attribution: 'Tiles &copy; Esri | Tosyali Algérie',
    maxZoom: 19,
  },
  satellite: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; Imagery | Tosyali Algérie',
    maxZoom: 19,
    nextFallback: 'proxy_satellite',
  },
  proxy_satellite: {
    url: '/api/tiles/satellite/{z}/{x}/{y}',
    attribution: 'Tiles &copy; Esri &mdash; Imagery | Tosyali Algérie',
    maxZoom: 19,
  },
};

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const MapViewer: React.FC<MapViewerProps> = ({
  center = SITE_TOSYALI.coordonnees,
  zoom = 11,
  employees = EMPTY_EMPLOYEES,
  enableClustering = true,
  enableHeatmap = false,
  showHeatmap,
  onToggleHeatmap,
  heatmapBandwidth = 28,
  heatmapOpacity = 0.68,
  heatmapEmployeeIds,
  onSelectEmployee,
  highlightEmployeeId,
  reperes = EMPTY_REPERES,
  selectedRepereId,
  onSelectRepere,
  onDeselectRepere,
  onToggleRepereDepartCircuit,
  isTogglingDepartCircuit = false,
  onRenameRepere,
  isRenamingRepere = false,
  lignes = EMPTY_LIGNES,
  selectedLigneId,
  markerPosition,
  onMarkerChange,
  isDraggableMarker = false,
  repositionOrigin,
  repositionPreviewRadiusM,
  pickupCircleRadiusM = PICKUP_POINT_CIRCLE_RADIUS_M,
  isolatedStops = EMPTY_ISOLATED_STOPS,
  height = '500px',
  showSite = true,
  showZoneBoundary = true,
  showLayerControls = true,
  showLegend = true,
  showGpsValidity = true,
  showPdfExport = true,
  exportTitle,
  autoFitBounds = false,
  hideSensitiveCoordinates = false,
  circuitEndpoint,
  departureStops,
  onBatchGeocodeInvalid,
  isBatchGeocodingInvalid = false,
  onAdaptOffshore,
  isAdaptingOffshore = false,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const staticLayersRef = useRef<L.LayerGroup | null>(null);
  const clusterLayersRef = useRef<L.LayerGroup | null>(null);
  const heatmapSvgRef = useRef<SVGSVGElement | null>(null);
  const superclusterRef = useRef<Supercluster<any, any> | null>(null);

  // Always keep latest callbacks and lists in refs to avoid stale closures and unstable effect deps
  const onMarkerChangeRef = useRef(onMarkerChange);
  onMarkerChangeRef.current = onMarkerChange;
  const onSelectRepereRef = useRef(onSelectRepere);
  onSelectRepereRef.current = onSelectRepere;
  const onSelectEmployeeRef = useRef(onSelectEmployee);
  onSelectEmployeeRef.current = onSelectEmployee;
  const employeesRef = useRef(employees);
  employeesRef.current = employees;
  const hideSensitiveRef = useRef(hideSensitiveCoordinates);
  hideSensitiveRef.current = hideSensitiveCoordinates;
  const prevCenterRef = useRef<{ lat: number; lng: number; zoom: number } | null>(null);

  // Layer toggle states
  const [basemapKey, setBasemapKey] = useState<BasemapKey>('osm');
  const [showEmployeesLayer, setShowEmployeesLayer] = useState<boolean>(true);
  const [showReperesLayer, setShowReperesLayer] = useState<boolean>(true);
  const [showRoutesLayer, setShowRoutesLayer] = useState<boolean>(true);
  const [internalShowHeatmap, setInternalShowHeatmap] = useState<boolean>(enableHeatmap);
  const [gpsValidityEnabled, setGpsValidityEnabled] = useState<boolean>(showGpsValidity);
  const [gpsValidityFilter, setGpsValidityFilter] = useState<'all' | MapGpsValidityStatus>('all');
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [pdfFeedback, setPdfFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const pdfFeedbackTimerRef = useRef<number | null>(null);
  const [isEditingOverlayName, setIsEditingOverlayName] = useState<boolean>(false);
  const [overlayNameDraft, setOverlayNameDraft] = useState<string>('');
  const [overlayRenameError, setOverlayRenameError] = useState<string | null>(null);
  const [showInvalidSelectionDrawer, setShowInvalidSelectionDrawer] = useState<boolean>(false);
  const [selectedInvalidEmployeeIds, setSelectedInvalidEmployeeIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    setIsEditingOverlayName(false);
    setOverlayNameDraft('');
    setOverlayRenameError(null);
  }, [selectedRepereId]);

  useEffect(() => {
    setGpsValidityEnabled(showGpsValidity);
  }, [showGpsValidity]);

  useEffect(() => {
    return () => {
      if (pdfFeedbackTimerRef.current !== null) {
        window.clearTimeout(pdfFeedbackTimerRef.current);
      }
    };
  }, []);

  const isHeatmapVisible = enableHeatmap && (showHeatmap !== undefined ? showHeatmap : internalShowHeatmap);

  const handleToggleHeatmapLayer = () => {
    const next = !isHeatmapVisible;
    if (onToggleHeatmap) {
      onToggleHeatmap(next);
    } else {
      setInternalShowHeatmap(next);
    }
  };

  // Count employees with finite GPS coordinates
  const validEmployees = useMemo(
    () =>
      employees.filter(
        (e) =>
          e.gps &&
          typeof e.gps.lat === 'number' &&
          typeof e.gps.lng === 'number' &&
          !isNaN(e.gps.lat) &&
          !isNaN(e.gps.lng)
      ),
    [employees]
  );

  // Precompute O(N) GPS validity classification for all map employees
  const { employeeValidityMap, employeeValidityCounts } = useMemo(() => {
    const map = new Map<string, GpsValidityResult>();
    const counts = { valide: 0, non_valide: 0, invalide: 0 };
    if (validEmployees.length === 0) {
      return { employeeValidityMap: map, employeeValidityCounts: counts };
    }
    const duplicateIndex = buildGpsDuplicateIndex(validEmployees);
    for (const emp of validEmployees) {
      const res = evaluateEmployeeGpsValidity(emp, duplicateIndex);
      map.set(emp.id, res);
      counts[res.status] += 1;
    }
    return { employeeValidityMap: map, employeeValidityCounts: counts };
  }, [validEmployees]);

  // Precompute GPS & validation status for all pickup stops (repères)
  const { repereValidityMap, repereValidityCounts } = useMemo(() => {
    const map = new Map<string, GpsValidityResult>();
    const counts = { valide: 0, non_valide: 0, invalide: 0 };
    for (const rep of reperes) {
      const res = evaluateRepereGpsValidity(rep);
      map.set(rep.id, res);
      counts[res.status] += 1;
    }
    return { repereValidityMap: map, repereValidityCounts: counts };
  }, [reperes]);

  // Combined GPS validity counts for active map layers
  const combinedValidityCounts = useMemo(() => {
    const includeEmployees = enableClustering && showEmployeesLayer && validEmployees.length > 0;
    const includeReperes = showReperesLayer && reperes.length > 0;
    return {
      valide:
        (includeEmployees ? employeeValidityCounts.valide : 0) +
        (includeReperes ? repereValidityCounts.valide : 0),
      non_valide:
        (includeEmployees ? employeeValidityCounts.non_valide : 0) +
        (includeReperes ? repereValidityCounts.non_valide : 0),
      invalide:
        (includeEmployees ? employeeValidityCounts.invalide : 0) +
        (includeReperes ? repereValidityCounts.invalide : 0),
    };
  }, [
    enableClustering,
    showEmployeesLayer,
    validEmployees.length,
    showReperesLayer,
    reperes.length,
    employeeValidityCounts,
    repereValidityCounts,
  ]);

  // Employees displayed in clusters after optional GPS validity filter
  const displayedEmployees = useMemo(() => {
    if (!gpsValidityEnabled || gpsValidityFilter === 'all') return validEmployees;
    return validEmployees.filter((e) => employeeValidityMap.get(e.id)?.status === gpsValidityFilter);
  }, [validEmployees, gpsValidityEnabled, gpsValidityFilter, employeeValidityMap]);

  // Repères displayed after optional GPS validity filter (always retain selectedRepereId)
  const displayedReperes = useMemo(() => {
    if (!gpsValidityEnabled || gpsValidityFilter === 'all') return reperes;
    return reperes.filter(
      (r) => r.id === selectedRepereId || repereValidityMap.get(r.id)?.status === gpsValidityFilter
    );
  }, [reperes, selectedRepereId, gpsValidityEnabled, gpsValidityFilter, repereValidityMap]);

  // Invalid / unverified employees list corresponding to the active map filter
  const filteredInvalidEmployees = useMemo(() => {
    const targetStatus =
      gpsValidityFilter === 'invalide' || gpsValidityFilter === 'non_valide'
        ? gpsValidityFilter
        : null;
    return employees.filter((e) => {
      const status = employeeValidityMap.get(e.id)?.status ?? (!e.hasGps || !e.gps ? 'invalide' : null);
      if (targetStatus) {
        return status === targetStatus;
      }
      return status === 'invalide' || status === 'non_valide';
    });
  }, [employees, employeeValidityMap, gpsValidityFilter]);

  const offshoreInvalidEmployees = useMemo(() => {
    return filteredInvalidEmployees.filter(
      (e) => e.hasGps && e.gps && isLocationInSea(e.gps).inSea
    );
  }, [filteredInvalidEmployees]);

  useEffect(() => {
    if (gpsValidityFilter === 'invalide' || gpsValidityFilter === 'non_valide') {
      setSelectedInvalidEmployeeIds(new Set(filteredInvalidEmployees.map((e) => e.id)));
    } else {
      setSelectedInvalidEmployeeIds(new Set());
      setShowInvalidSelectionDrawer(false);
    }
  }, [gpsValidityFilter, filteredInvalidEmployees]);

  const selectedMapRepere = useMemo(
    () => (selectedRepereId ? reperes.find((r) => r.id === selectedRepereId) || null : null),
    [reperes, selectedRepereId]
  );

  const activeDepartureStops = useMemo<CircuitEndpoint[]>(() => {
    if (departureStops) {
      return departureStops.filter((d) => !d.isSiteTosyali);
    }
    const byId = new Map<string, CircuitEndpoint>();
    for (const l of lignes) {
      if (
        l.pointDepartId &&
        l.pointDepartId !== SITE_TOSYALI_ENDPOINT_ID &&
        l.pointDepartId !== NO_CUSTOM_DEPART_ID &&
        l.pointDepartGps &&
        Number.isFinite(l.pointDepartGps.lat) &&
        Number.isFinite(l.pointDepartGps.lng) &&
        l.pointDepartNom &&
        !byId.has(l.pointDepartId)
      ) {
        const rep = reperes.find((r) => r.id === l.pointDepartId);
        byId.set(
          l.pointDepartId,
          rep
            ? repereToCircuitEndpoint(rep)
            : {
                id: l.pointDepartId,
                nom: l.pointDepartNom,
                commune: '',
                wilaya: '',
                gps: l.pointDepartGps,
                isSiteTosyali: false,
              }
        );
      }
    }
    if (byId.size > 0) return Array.from(byId.values());
    if (circuitEndpoint && !circuitEndpoint.isSiteTosyali) return [circuitEndpoint];
    if (lignes.length === 0) {
      return getDesignatedDepartReperes(reperes).map(repereToCircuitEndpoint);
    }
    return [];
  }, [departureStops, circuitEndpoint, lignes, reperes]);

  const effectiveEndpoint = useMemo<CircuitEndpoint>(() => {
    return getDefaultSiteTosyaliEndpoint();
  }, []);

  const handleExportPdf = useCallback(async () => {
    const map = mapInstanceRef.current;
    if (!map || isExportingPdf) return;
    setIsExportingPdf(true);
    setPdfFeedback(null);
    try {
      const activeBasemap: MapExportBasemap =
        basemapKey === 'satellite' || basemapKey === 'proxy_satellite'
          ? 'satellite'
          : basemapKey === 'esri_street' || basemapKey === 'proxy_esri_street'
          ? 'esri_street'
          : 'osm';
      const filename = await exportMapViewToPdf({
        map,
        basemap: activeBasemap,
        title: exportTitle,
        reperes: displayedReperes,
        repereValidityMap,
        selectedRepereId,
        lignes,
        selectedLigneId,
        isolatedStops,
        employees: displayedEmployees,
        employeeValidityMap,
        supercluster: superclusterRef.current,
        enableClustering,
        showEmployeesLayer,
        showReperesLayer,
        showRoutesLayer,
        showSite,
        showZoneBoundary,
        gpsValidityEnabled,
        markerPosition,
        hideSensitiveCoordinates,
        validityCounts: combinedValidityCounts,
        pickupCircleRadiusM,
        circuitEndpoint: effectiveEndpoint,
        departureStops: activeDepartureStops,
      });
      setPdfFeedback({ type: 'success', message: `PDF généré : ${filename}` });
    } catch (err) {
      setPdfFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? `Erreur export PDF : ${err.message}`
            : 'Erreur lors de la génération du PDF.',
      });
    } finally {
      setIsExportingPdf(false);
      if (pdfFeedbackTimerRef.current !== null) {
        window.clearTimeout(pdfFeedbackTimerRef.current);
      }
      pdfFeedbackTimerRef.current = window.setTimeout(() => {
        setPdfFeedback(null);
      }, 4500);
    }
  }, [
    isExportingPdf,
    basemapKey,
    exportTitle,
    displayedReperes,
    repereValidityMap,
    selectedRepereId,
    lignes,
    selectedLigneId,
    isolatedStops,
    displayedEmployees,
    employeeValidityMap,
    enableClustering,
    showEmployeesLayer,
    showReperesLayer,
    showRoutesLayer,
    showSite,
    showZoneBoundary,
    gpsValidityEnabled,
    markerPosition,
    hideSensitiveCoordinates,
    combinedValidityCounts,
    pickupCircleRadiusM,
    effectiveEndpoint,
    activeDepartureStops,
  ]);

  // Employees included in the D3 heatmap (all valid employees or filtered to pickup-stop catchments)
  const heatmapEmployees = useMemo(() => {
    if (!heatmapEmployeeIds) return validEmployees;
    return validEmployees.filter((e) => heatmapEmployeeIds.has(e.id));
  }, [validEmployees, heatmapEmployeeIds]);

  const heatmapLegendGradient = useMemo(() => {
    const stops = getD3HeatmapLegendStops(7);
    return `linear-gradient(90deg, ${stops.join(', ')})`;
  }, []);

  const isFiniteLatLng = (lat: unknown, lng: unknown): lat is number =>
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180;

  // 1. Initialize Map
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return;

    const initialLat = isFiniteLatLng(center?.lat, center?.lng)
      ? center.lat
      : SITE_TOSYALI.coordonnees.lat;
    const initialLng = isFiniteLatLng(center?.lat, center?.lng)
      ? center.lng
      : SITE_TOSYALI.coordonnees.lng;
    const initialZoom = Number.isFinite(zoom) ? zoom : 11;

    const map = L.map(container, {
      center: [initialLat, initialLng],
      zoom: initialZoom,
      zoomControl: true,
    });
    prevCenterRef.current = { lat: initialLat, lng: initialLng, zoom: initialZoom };

    // Initial basemap tile layer is managed by the basemapKey effect below (OpenStreetMap + Esri fallback)

    // Dedicated non-interactive Leaflet pane for D3.js KDE Heatmap SVG (above tiles 200, below overlays 400 & markers 600)
    const heatmapPane = map.createPane('d3HeatmapPane');
    heatmapPane.style.zIndex = '350';
    heatmapPane.style.pointerEvents = 'none';

    const svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svgEl.setAttribute('class', 'leaflet-zoom-hide d3-heatmap-overlay');
    svgEl.style.pointerEvents = 'none';
    svgEl.style.overflow = 'visible';
    const gEl = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    gEl.setAttribute('class', 'd3-heatmap-contours');
    svgEl.appendChild(gEl);
    heatmapPane.appendChild(svgEl);
    heatmapSvgRef.current = svgEl;

    staticLayersRef.current = L.layerGroup().addTo(map);
    clusterLayersRef.current = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;

    // Handle map clicks cleanly using the live ref
    map.on('click', (e: L.LeafletMouseEvent) => {
      if (onMarkerChangeRef.current) {
        onMarkerChangeRef.current({
          lat: Number(e.latlng.lat.toFixed(6)),
          lng: Number(e.latlng.lng.toFixed(6)),
        });
      }
    });

    // Ensure Leaflet calculates exact dimensions after CSS layout settles
    const invalidateTimer = setTimeout(() => {
      map.invalidateSize();
    }, 150);
    const invalidateTimerLate = setTimeout(() => {
      map.invalidateSize();
    }, 550);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        map.invalidateSize();
      });
      resizeObserver.observe(container);
    }

    return () => {
      clearTimeout(invalidateTimer);
      clearTimeout(invalidateTimerLate);
      if (resizeObserver) resizeObserver.disconnect();
      map.remove();
      mapInstanceRef.current = null;
      tileLayerRef.current = null;
      staticLayersRef.current = null;
      clusterLayersRef.current = null;
      heatmapSvgRef.current = null;
    };
  }, []);

  // 1b. Attach resilient keyless basemap tile layer (OpenStreetMap -> Same-Origin Proxy -> Esri World Street / Satellite)
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    const provider = BASEMAP_PROVIDERS[basemapKey] || BASEMAP_PROVIDERS.osm;
    let errorCount = 0;
    let switched = false;

    const layer = L.tileLayer(provider.url, {
      attribution: provider.attribution,
      maxZoom: provider.maxZoom,
      detectRetina: false,
      ...(provider.subdomains ? { subdomains: provider.subdomains } : {}),
    });

    // Automatic resilient fallback across direct CDN and same-origin /api/tiles proxy
    layer.on('tileerror', () => {
      if (switched) return;
      errorCount += 1;
      if (errorCount >= 2 && provider.nextFallback) {
        switched = true;
        setBasemapKey(provider.nextFallback);
      }
    });

    layer.addTo(map);
    tileLayerRef.current = layer;

    return () => {
      if (tileLayerRef.current === layer && mapInstanceRef.current) {
        mapInstanceRef.current.removeLayer(layer);
        tileLayerRef.current = null;
      }
    };
  }, [basemapKey]);

  // Update cursor when point selection is active
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return;
    container.style.cursor = onMarkerChange ? 'crosshair' : '';
  }, [onMarkerChange]);

  // Update map center/zoom only when explicitly changed externally
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !center || !isFiniteLatLng(center.lat, center.lng)) return;
    const safeZoom = Number.isFinite(zoom) ? zoom : 11;
    const prev = prevCenterRef.current;
    if (!prev || prev.lat !== center.lat || prev.lng !== center.lng || prev.zoom !== safeZoom) {
      prevCenterRef.current = { lat: center.lat, lng: center.lng, zoom: safeZoom };
      try {
        map.setView([center.lat, center.lng], safeZoom, { animate: false });
      } catch {
        // Ignore transient view errors if container is hidden
      }
    }
  }, [center.lat, center.lng, zoom]);

  // Auto-fit bounds when map initializes or when reperes/lignes change if autoFitBounds is enabled
  useEffect(() => {
    const map = mapInstanceRef.current;
    const container = mapContainerRef.current;
    if (!map || !container) return;

    if (autoFitBounds && (reperes.length > 0 || lignes.length > 0)) {
      const points: [number, number][] = [];
      reperes.forEach((r) => {
        if (r.gps && isFiniteLatLng(r.gps.lat, r.gps.lng)) {
          points.push([r.gps.lat, r.gps.lng]);
        }
      });
      lignes.forEach((l) => {
        if (l.polylineCoords) {
          l.polylineCoords.forEach((coord) => {
            if (coord && coord.length === 2 && isFiniteLatLng(coord[0], coord[1])) {
              points.push([coord[0], coord[1]]);
            }
          });
        }
      });
      if (isFiniteLatLng(SITE_TOSYALI.coordonnees.lat, SITE_TOSYALI.coordonnees.lng)) {
        points.push([SITE_TOSYALI.coordonnees.lat, SITE_TOSYALI.coordonnees.lng]);
      }
      for (const depStop of activeDepartureStops) {
        if (isFiniteLatLng(depStop.gps.lat, depStop.gps.lng)) {
          points.push([depStop.gps.lat, depStop.gps.lng]);
        }
      }

      if (points.length === 0) return;

      const fitSafely = () => {
        if (!mapInstanceRef.current || !mapContainerRef.current) return;
        const rect = mapContainerRef.current.getBoundingClientRect();
        if (rect.width < 120 || rect.height < 120) return;
        map.invalidateSize(false);
        const size = map.getSize();
        if (!size || size.x < 120 || size.y < 120) return;

        const bounds = L.latLngBounds(points);
        if (!bounds.isValid()) return;

        const sw = bounds.getSouthWest();
        const ne = bounds.getNorthEast();
        if (!isFiniteLatLng(sw.lat, sw.lng) || !isFiniteLatLng(ne.lat, ne.lng)) return;

        try {
          if (sw.equals(ne)) {
            map.setView(bounds.getCenter(), Math.min(14, Number.isFinite(zoom) ? zoom : 12), {
              animate: false,
            });
            return;
          }
          const pad = Math.min(45, Math.floor(Math.min(size.x, size.y) * 0.2));
          const targetZoom = map.getBoundsZoom(bounds, false, L.point(pad * 2, pad * 2));
          if (!Number.isFinite(targetZoom)) return;
          map.fitBounds(bounds, {
            padding: [pad, pad],
            maxZoom: 14,
            animate: false,
          });
        } catch {
          // Fallback safely if container is transitioning out of DOM
        }
      };

      const rafId = window.requestAnimationFrame(fitSafely);
      return () => window.cancelAnimationFrame(rafId);
    }
  }, [autoFitBounds, reperes, lignes, zoom, activeDepartureStops]);

  // 2. Build Supercluster Index whenever displayed employees or validity data change
  useEffect(() => {
    if (!enableClustering || displayedEmployees.length === 0) {
      superclusterRef.current = null;
      if (clusterLayersRef.current) clusterLayersRef.current.clearLayers();
      return;
    }

    const geojsonFeatures = displayedEmployees.map((emp) => {
      const validity = employeeValidityMap.get(emp.id) || evaluateEmployeeGpsValidity(emp);
      return {
        type: 'Feature' as const,
        properties: {
          cluster: false,
          id: emp.id,
          badge: emp.badge,
          nom: emp.nom,
          telephone: emp.telephone,
          adresse: emp.adresse,
          commune: emp.commune,
          daira: emp.daira,
          wilaya: emp.wilaya,
          region: emp.region,
          groupeId: emp.groupeId,
          modeRamassage: emp.modeRamassage,
          actif: emp.actif,
          gpsPrecision: emp.gpsPrecision,
          sourceLocalisation: resolveLocationDataSource(emp),
          gpsValidityStatus: validity.status,
          gpsValidityLabel: validity.label,
          gpsValidityReason: validity.reason,
          gpsValidityColor: validity.colorHex,
          distanceUsineKm: emp.distanceUsineKm ?? estimateRoadDistanceKm(emp.gps!, effectiveEndpoint.gps),
        },
        geometry: {
          type: 'Point' as const,
          coordinates: [emp.gps!.lng, emp.gps!.lat],
        },
      };
    });

    const sc = new Supercluster({
      radius: 55, // Cluster radius in px
      maxZoom: 16,
      minPoints: 2,
      map: (props: any) => ({
        validCount: props.gpsValidityStatus === 'valide' ? 1 : 0,
        unvalidatedCount: props.gpsValidityStatus === 'non_valide' ? 1 : 0,
        invalidCount: props.gpsValidityStatus === 'invalide' ? 1 : 0,
      }),
      reduce: (accumulated: any, props: any) => {
        accumulated.validCount += props.validCount;
        accumulated.unvalidatedCount += props.unvalidatedCount;
        accumulated.invalidCount += props.invalidCount;
      },
    });

    sc.load(geojsonFeatures);
    superclusterRef.current = sc;

    renderClusters();
  }, [displayedEmployees, enableClustering, employeeValidityMap, effectiveEndpoint]);

  // 3. Render Clusters based on map viewport and zoom
  const renderClusters = useCallback(() => {
    const map = mapInstanceRef.current;
    const clusterLayer = clusterLayersRef.current;
    const sc = superclusterRef.current;

    if (!map || !clusterLayer) return;

    clusterLayer.clearLayers();

    if (!showEmployeesLayer || !sc) {
      return;
    }

    const bounds = map.getBounds();
    const bbox: [number, number, number, number] = [
      bounds.getWest(),
      bounds.getSouth(),
      bounds.getEast(),
      bounds.getNorth(),
    ];
    const currentZoom = Math.floor(map.getZoom());

    const clusters = sc.getClusters(bbox, currentZoom);

    clusters.forEach((feature) => {
      const [lng, lat] = feature.geometry.coordinates;

      if (feature.properties.cluster) {
        // CLUSTER BUBBLE
        const count: number = feature.properties.point_count;
        const clusterId = feature.properties.cluster_id;
        const validCount: number = feature.properties.validCount || 0;
        const unvalidatedCount: number = feature.properties.unvalidatedCount || 0;
        const invalidCount: number = feature.properties.invalidCount || 0;
        const unverifiedTotal = unvalidatedCount + invalidCount;

        const sizePx = count >= 100 ? 52 : count >= 15 ? 44 : 36;
        const countText = count >= 1000 ? `${(count / 1000).toFixed(1)}k` : String(count);

        let clusterHtml: string;

        if (gpsValidityEnabled) {
          const validPct = count > 0 ? (validCount / count) * 100 : 0;
          const unvalEndPct = count > 0 ? ((validCount + unvalidatedCount) / count) * 100 : 0;
          const conicBg = `conic-gradient(#059669 0% ${validPct.toFixed(1)}%, #F59E0B ${validPct.toFixed(1)}% ${unvalEndPct.toFixed(1)}%, #E11D48 ${unvalEndPct.toFixed(1)}% 100%)`;

          const innerBg =
            invalidCount > 0 && invalidCount >= count * 0.5
              ? '#BE123C'
              : unverifiedTotal > 0 && validCount === 0
              ? '#D97706'
              : unverifiedTotal === 0
              ? '#047857'
              : '#0F172A';

          const statusCornerBadge =
            invalidCount > 0
              ? `<span class="absolute -top-1 -right-1 flex items-center justify-center w-4 h-4 rounded-full bg-rose-600 border border-white text-[9px] font-black text-white shadow">!</span>`
              : unvalidatedCount > 0
              ? `<span class="absolute -top-1 -right-1 flex items-center justify-center w-4 h-4 rounded-full bg-amber-500 border border-white text-[9px] font-black text-white shadow">!</span>`
              : `<span class="absolute -top-1 -right-1 flex items-center justify-center w-4 h-4 rounded-full bg-emerald-600 border border-white text-[8px] font-black text-white shadow">✓</span>`;

          clusterHtml = `
            <div class="relative flex items-center justify-center rounded-full shadow-xl cursor-pointer transition-transform duration-150 hover:scale-110 select-none ${
              count >= 100 ? 'cluster-dense-pulse' : ''
            }" style="width:${sizePx}px;height:${sizePx}px;padding:4px;background:${conicBg};">
              <div class="flex items-center justify-center w-full h-full rounded-full text-white font-bold border border-white/90 ${
                count >= 100 ? 'text-xs' : 'text-[11px]'
              }" style="background-color:${innerBg};">
                <span>${countText}</span>
              </div>
              ${statusCornerBadge}
            </div>
          `;
        } else {
          // Classic density styling: <15 Emerald, 15-99 Amber, 100+ Rose/Pulse
          let sizeClass = 'w-9 h-9 text-xs';
          let bgClass = 'bg-emerald-600 ring-2 ring-emerald-300';
          let pulseClass = '';

          if (count >= 100) {
            sizeClass = 'w-13 h-13 text-sm';
            bgClass = 'bg-rose-600 ring-4 ring-rose-300';
            pulseClass = 'cluster-dense-pulse';
          } else if (count >= 15) {
            sizeClass = 'w-11 h-11 text-xs';
            bgClass = 'bg-amber-600 ring-2 ring-amber-300';
          }

          clusterHtml = `
            <div class="flex items-center justify-center rounded-full text-white font-bold border-2 border-white shadow-xl cursor-pointer transition-transform duration-150 hover:scale-110 select-none ${sizeClass} ${bgClass} ${pulseClass}">
              <span>${countText}</span>
            </div>
          `;
        }

        const clusterIcon = L.divIcon({
          className: 'custom-cluster-node',
          html: clusterHtml,
          iconSize: [sizePx, sizePx],
          iconAnchor: [sizePx / 2, sizePx / 2],
        });

        const clusterMarker = L.marker([lat, lng], { icon: clusterIcon });

        clusterMarker.bindTooltip(
          `<div class="text-[11px] leading-snug">
            <strong>${count} employé${count > 1 ? 's' : ''}</strong><br/>
            <span style="color:#059669;font-weight:700;">● ${validCount} validé${validCount > 1 ? 's' : ''}</span> ·
            <span style="color:#D97706;font-weight:700;">● ${unvalidatedCount} non validé${unvalidatedCount > 1 ? 's' : ''}</span>${
              invalidCount > 0
                ? ` · <span style="color:#E11D48;font-weight:700;">● ${invalidCount} invalide${invalidCount > 1 ? 's' : ''}</span>`
                : ''
            }
          </div>`,
          { direction: 'top', offset: [0, -(sizePx / 2)] }
        );

        clusterMarker.on('click', (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e);
          try {
            const expansionZoom = Math.min(sc.getClusterExpansionZoom(clusterId), 17);
            map.setView([lat, lng], expansionZoom, { animate: true });
          } catch {
            map.setView([lat, lng], map.getZoom() + 2, { animate: true });
          }
        });

        clusterLayer.addLayer(clusterMarker);
      } else {
        // INDIVIDUAL EMPLOYEE MARKER
        const p = feature.properties;
        const groupColor = GROUP_COLORS[p.groupeId] || '#475569';
        const validityStatus: MapGpsValidityStatus = p.gpsValidityStatus || 'non_valide';
        const validityColor: string = p.gpsValidityColor || '#F59E0B';
        const isHighlighted = highlightEmployeeId === p.id;

        const safeBadge = escapeHtml(p.badge);
        const safeGroupe = escapeHtml(p.groupeId || 'EMP');
        const safeNom = escapeHtml(p.nom);
        const safeCommune = escapeHtml(p.commune || '-');
        const safeWilaya = escapeHtml(p.wilaya || '-');
        const safeDaira = p.daira ? escapeHtml(p.daira) : '';
        const safeAdresse = p.adresse ? escapeHtml(p.adresse) : '';
        const safeValidityLabel = escapeHtml(p.gpsValidityLabel || 'GPS non validé');
        const safeValidityReason = escapeHtml(p.gpsValidityReason || '');
        const safeSource = escapeHtml(p.sourceLocalisation || 'Dossier');

        const markerBg = gpsValidityEnabled ? validityColor : groupColor;
        const markerRingStyle =
          !isHighlighted && gpsValidityEnabled && validityStatus === 'non_valide'
            ? 'box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.35), 0 2px 6px rgba(15, 23, 42, 0.25);'
            : !isHighlighted && gpsValidityEnabled && validityStatus === 'invalide'
            ? 'box-shadow: 0 0 0 3px rgba(225, 29, 72, 0.38), 0 2px 6px rgba(15, 23, 42, 0.25);'
            : '';

        const cornerSymbol =
          validityStatus === 'valide' ? '✓' : validityStatus === 'non_valide' ? '!' : '✕';
        const cornerBg =
          validityStatus === 'valide'
            ? 'bg-emerald-600'
            : validityStatus === 'non_valide'
            ? 'bg-amber-500'
            : 'bg-rose-600';

        const empIcon = L.divIcon({
          className: 'custom-emp-marker',
          html: `
            <div class="relative flex items-center justify-center w-7 h-7 rounded-full text-white font-bold text-[10px] border-2 shadow-md cursor-pointer transition-transform hover:scale-125 select-none ${
              isHighlighted ? 'border-amber-400 ring-4 ring-amber-300 scale-125' : 'border-white'
            }" style="background-color: ${markerBg}; ${markerRingStyle}">
              <span>${safeGroupe}</span>
              <span class="absolute -top-1 -right-1 flex items-center justify-center w-3.5 h-3.5 rounded-full ${cornerBg} border border-white text-[8px] font-black text-white shadow-sm">${cornerSymbol}</span>
            </div>
          `,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        });

        const validityBannerClasses =
          validityStatus === 'valide'
            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
            : validityStatus === 'non_valide'
            ? 'bg-amber-50 border-amber-200 text-amber-900'
            : 'bg-rose-50 border-rose-200 text-rose-800';

        const popupContent = `
          <div class="p-2 min-w-[240px] text-slate-900 font-sans">
            <div class="flex items-center justify-between gap-2 border-b border-slate-200 pb-1 mb-1.5">
              <span class="font-bold text-xs text-slate-900">${safeBadge}</span>
              <span class="px-2 py-0.5 rounded text-[10px] font-bold text-white" style="background-color: ${groupColor};">
                Groupe ${safeGroupe}
              </span>
            </div>
            <strong class="block text-sm font-bold text-slate-800 leading-tight">${safeNom}</strong>
            <div class="text-xs text-slate-600 mt-1">
              <strong>${safeCommune}</strong> (${safeWilaya})
              ${safeDaira ? `<span class="text-slate-500"> · ${safeDaira}</span>` : ''}
            </div>
            ${safeAdresse ? `<div class="text-[11px] text-slate-500 mt-0.5 line-clamp-2" title="${safeAdresse}">${safeAdresse}</div>` : ''}
            <div class="mt-2 px-2 py-1.5 rounded-md border text-[11px] ${validityBannerClasses}">
              <div class="flex items-center justify-between gap-2 font-bold">
                <span class="inline-flex items-center gap-1">
                  <span class="inline-block w-2 h-2 rounded-full" style="background-color:${validityColor};"></span>
                  ${safeValidityLabel}
                </span>
                ${
                  typeof p.gpsPrecision === 'number' && Number.isFinite(p.gpsPrecision)
                    ? `<span class="font-mono text-[10px] opacity-80">±${Math.round(p.gpsPrecision)} m</span>`
                    : ''
                }
              </div>
              ${safeValidityReason ? `<div class="text-[10px] mt-0.5 opacity-90 leading-snug">${safeValidityReason}</div>` : ''}
              <div class="text-[10px] mt-0.5 opacity-75">Source : ${safeSource}</div>
            </div>
            <div class="flex items-center justify-between text-[11px] text-slate-600 mt-2 pt-1.5 border-t border-slate-100">
              <span>Ramassage: <strong>${p.modeRamassage === 'domicile' ? '🏠 Domicile' : '🚏 Repère'}</strong></span>
              <span>${p.distanceUsineKm ? `${p.distanceUsineKm} km usine` : ''}</span>
            </div>
            ${
              hideSensitiveRef.current
                ? `<div class="mt-2 pt-1.5 border-t border-slate-200 text-[10px] text-slate-400 italic">Coordonnées masquées (Rôle Lecteur)</div>`
                : `<div class="mt-2 pt-1.5 border-t border-slate-200 flex items-center justify-between gap-2">
                    <a href="https://www.google.com/maps/search/?api=1&query=${lat},${lng}" target="_blank" rel="noopener noreferrer" class="text-xs text-blue-600 hover:underline inline-flex items-center gap-1">
                      Google Maps ↗
                    </a>
                    <span class="text-[10px] font-mono text-slate-400">${lat.toFixed(4)}, ${lng.toFixed(4)}</span>
                  </div>`
            }
          </div>
        `;

        const empMarker = L.marker([lat, lng], { icon: empIcon }).bindPopup(popupContent);

        if (onSelectEmployeeRef.current) {
          empMarker.on('click', () => {
            const originalEmp = employeesRef.current.find((e) => e.id === p.id);
            if (originalEmp && onSelectEmployeeRef.current) onSelectEmployeeRef.current(originalEmp);
          });
        }

        clusterLayer.addLayer(empMarker);
      }
    });
  }, [showEmployeesLayer, highlightEmployeeId, hideSensitiveCoordinates, gpsValidityEnabled]);

  // 3b. Render D3.js KDE Heatmap SVG Overlay aligned with current Leaflet viewport
  const renderD3Heatmap = useCallback(() => {
    const map = mapInstanceRef.current;
    const svgEl = heatmapSvgRef.current;
    if (!map || !svgEl) return;

    const svgSelection = d3.select(svgEl);
    const contourGroup = svgSelection.select<SVGGElement>('g.d3-heatmap-contours');

    if (!isHeatmapVisible || heatmapEmployees.length === 0) {
      contourGroup.selectAll('path').remove();
      return;
    }

    const size = map.getSize();
    if (size.x <= 0 || size.y <= 0) return;

    const topLeft = map.containerPointToLayerPoint([0, 0]);
    L.DomUtil.setPosition(svgEl as unknown as HTMLElement, topLeft);
    svgEl.setAttribute('width', String(size.x));
    svgEl.setAttribute('height', String(size.y));
    svgEl.setAttribute('viewBox', `0 0 ${size.x} ${size.y}`);

    // Project employees within padded viewport bounds for fast, edge-seamless D3 KDE
    const pad = Math.max(60, heatmapBandwidth * 2.5);
    const projectedPoints: [number, number][] = [];

    for (const emp of heatmapEmployees) {
      if (!emp.gps) continue;
      const pt = map.latLngToContainerPoint([emp.gps.lat, emp.gps.lng]);
      if (pt.x >= -pad && pt.x <= size.x + pad && pt.y >= -pad && pt.y <= size.y + pad) {
        projectedPoints.push([pt.x, pt.y]);
      }
    }

    if (projectedPoints.length === 0) {
      contourGroup.selectAll('path').remove();
      return;
    }

    const { contours, maxValue } = computeD3DensityContours(
      projectedPoints,
      size.x,
      size.y,
      heatmapBandwidth,
      18
    );

    if (contours.length === 0 || maxValue <= 0) {
      contourGroup.selectAll('path').remove();
      return;
    }

    const colorScale = createD3HeatmapColorScale(maxValue);
    const geoPath = d3.geoPath();
    const clampedOpacity = Math.max(0.15, Math.min(0.95, heatmapOpacity));

    contourGroup
      .selectAll<SVGPathElement, d3.ContourMultiPolygon>('path')
      .data(contours)
      .join('path')
      .attr('d', (d) => geoPath(d) || '')
      .attr('fill', (d) => colorScale(d.value))
      .attr('fill-opacity', (d) => {
        const ratio = Math.min(1, Math.max(0, d.value / maxValue));
        return Number(((0.14 + 0.86 * Math.pow(ratio, 0.72)) * clampedOpacity).toFixed(3));
      })
      .attr('stroke', (d) => {
        const ratio = d.value / maxValue;
        return ratio >= 0.45 ? colorScale(Math.min(maxValue, d.value * 1.15)) : 'none';
      })
      .attr('stroke-width', (d) => (d.value / maxValue >= 0.45 ? 0.75 : 0))
      .attr('stroke-opacity', (d) => (d.value / maxValue >= 0.45 ? 0.35 : 0));
  }, [isHeatmapVisible, heatmapEmployees, heatmapBandwidth, heatmapOpacity]);

  // Bind moveend, zoomend, and resize map events to renderClusters and renderD3Heatmap
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    let rafId: number | null = null;
    const scheduleRender = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        renderClusters();
        renderD3Heatmap();
      });
    };

    map.on('moveend', scheduleRender);
    map.on('zoomend', scheduleRender);
    map.on('resize', scheduleRender);

    // Initial render
    scheduleRender();

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      map.off('moveend', scheduleRender);
      map.off('zoomend', scheduleRender);
      map.off('resize', scheduleRender);
    };
  }, [renderClusters, renderD3Heatmap]);

  // 4. Redraw Static Layers (Tosyali Site, Zone, Repères, Routes, User Marker)
  useEffect(() => {
    const layerGroup = staticLayersRef.current;
    if (!layerGroup) return;

    layerGroup.clearLayers();

    // Site Tosyali Bethioua
    if (showSite) {
      const siteIcon = L.divIcon({
        className: 'custom-site-icon',
        html: `
          <div class="flex items-center justify-center w-10 h-10 rounded-xl bg-slate-900 border-2 border-rose-500 shadow-xl text-white font-bold text-xs" title="Site Sidérurgique Tosyali Bethioua">
            <svg class="w-6 h-6 text-rose-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4"></path>
            </svg>
          </div>
        `,
        iconSize: [40, 40],
        iconAnchor: [20, 20],
      });

      const siteMarker = L.marker([SITE_TOSYALI.coordonnees.lat, SITE_TOSYALI.coordonnees.lng], {
        icon: siteIcon,
      }).bindPopup(`
        <div class="p-2 text-slate-900">
          <strong class="font-bold text-sm text-rose-700">${SITE_TOSYALI.nom}</strong>
          <div class="text-xs text-slate-600 mt-1">Zone Industrielle Bethioua, Wilaya d'Oran</div>
          <div class="text-[11px] font-mono text-slate-500 mt-0.5">${SITE_TOSYALI.latitude}, ${SITE_TOSYALI.longitude}</div>
          <div class="text-xs font-mono mt-1 text-slate-500">Heures relèves: 07:45 / 15:45 / 23:45</div>
        </div>
      `);
      layerGroup.addLayer(siteMarker);

      // Site buffer
      const siteCircle = L.circle([SITE_TOSYALI.coordonnees.lat, SITE_TOSYALI.coordonnees.lng], {
        radius: 1200,
        color: '#E11D48',
        fillColor: '#FDA4AF',
        fillOpacity: 0.15,
        weight: 1.5,
        interactive: false,
      });
      layerGroup.addLayer(siteCircle);
    }

    // Zone polygon (Oran, Mostaganem, Mascara & communes limitrophes)
    if (showZoneBoundary) {
      const polygonCoords: [number, number][] = VALID_ZONE_POLYGON.map((p) => [p.lat, p.lng]);
      const zonePoly = L.polygon(polygonCoords, {
        color: '#3B82F6',
        fillColor: '#93C5FD',
        fillOpacity: 0.04,
        weight: 1,
        dashArray: '4, 6',
        interactive: false,
      });
      layerGroup.addLayer(zonePoly);
    }


    // Repères (Points de ramassage)
    if (showReperesLayer && displayedReperes.length > 0) {
      displayedReperes.forEach((rep) => {
        if (!rep.gps || !isFiniteLatLng(rep.gps.lat, rep.gps.lng)) return;
        const isSelectedRep = selectedRepereId === rep.id;
        const isBeingRepositioned = Boolean(isSelectedRep && isDraggableMarker && markerPosition);
        const isSelectable = Boolean(onSelectRepereRef.current);
        const repValidity = repereValidityMap.get(rep.id) || evaluateRepereGpsValidity(rep);
        const safeRepNom = escapeHtml(rep.nom);
        const safeRepCommune = escapeHtml(rep.commune);
        const safeRepWilaya = escapeHtml(rep.wilaya);
        const safeRepRegion = escapeHtml(rep.region);
        const safeValidityLabel = escapeHtml(repValidity.label);
        const safeValidityReason = escapeHtml(repValidity.reason);

        if (isBeingRepositioned) {
          // Subtle ghost marker at original coordinates so the user sees displacement clearly
          const ghostIcon = L.divIcon({
            className: 'custom-repere-origin-icon',
            html: `
              <div class="flex items-center justify-center w-5 h-5 rounded-full bg-slate-500/70 border-2 border-white shadow text-white text-[9px] font-bold" title="Position initiale : ${safeRepNom}">
                •
              </div>
            `,
            iconSize: [20, 20],
            iconAnchor: [10, 10],
          });
          const originMarker = L.marker([rep.gps.lat, rep.gps.lng], {
            icon: ghostIcon,
            interactive: false,
            zIndexOffset: 200,
          });
          layerGroup.addLayer(originMarker);
          return;
        }

        const isDepartHub =
          Boolean(rep.estDepartCircuit) ||
          activeDepartureStops.some((d) => d.id === rep.id);

        const repMarkerStyleClass = isSelectedRep
          ? 'bg-rose-600 ring-4 ring-rose-300 scale-110'
          : isDepartHub
          ? 'bg-emerald-600 hover:bg-emerald-700 ring-4 ring-emerald-200 scale-105'
          : gpsValidityEnabled && repValidity.status === 'invalide'
          ? 'bg-rose-600 hover:bg-rose-700 ring-2 ring-rose-300'
          : gpsValidityEnabled && repValidity.status === 'non_valide'
          ? 'bg-amber-500 hover:bg-amber-600 ring-2 ring-amber-300'
          : 'bg-blue-600 hover:bg-blue-700';

        const repCornerBadge = isDepartHub
          ? '<span class="absolute -top-1.5 -right-1.5 flex items-center justify-center w-4 h-4 rounded-full bg-amber-400 border border-white text-[9px] font-black text-slate-950 shadow-sm" title="Départ de ligne dédiée (Aller) / Terminus (Retour)">★</span>'
          : gpsValidityEnabled && !isSelectedRep
          ? repValidity.status === 'valide'
            ? '<span class="absolute -top-1 -right-1 flex items-center justify-center w-3.5 h-3.5 rounded-full bg-emerald-600 border border-white text-[8px] font-black text-white shadow-sm">✓</span>'
            : repValidity.status === 'non_valide'
            ? '<span class="absolute -top-1 -right-1 flex items-center justify-center w-3.5 h-3.5 rounded-full bg-amber-600 border border-white text-[8px] font-black text-white shadow-sm">!</span>'
            : '<span class="absolute -top-1 -right-1 flex items-center justify-center w-3.5 h-3.5 rounded-full bg-rose-700 border border-white text-[8px] font-black text-white shadow-sm">✕</span>'
          : '';

        const markerDim = isDepartHub ? 32 : 28;
        const repereIcon = L.divIcon({
          className: 'custom-repere-icon',
          html: `
            <div data-repere-id="${escapeHtml(rep.id)}" class="relative flex items-center justify-center ${
              isDepartHub ? 'w-8 h-8' : 'w-7 h-7'
            } rounded-full ${repMarkerStyleClass} border-2 border-white shadow-md text-white font-semibold text-xs ${
              isSelectable ? 'cursor-pointer' : ''
            }" title="${
              isDepartHub
                ? `${safeRepNom} — Départ de ligne dédiée (Aller) / Terminus (Retour)`
                : gpsValidityEnabled
                ? `${safeRepNom} — ${safeValidityLabel}`
                : safeRepNom
            }">
              ${rep.effectifRattache || (isDepartHub ? '★' : isSelectable ? '•' : '')}
              ${repCornerBadge}
            </div>
          `,
          iconSize: [markerDim, markerDim],
          iconAnchor: [markerDim / 2, markerDim / 2],
        });

        const marker = L.marker([rep.gps.lat, rep.gps.lng], {
          icon: repereIcon,
          title: rep.nom,
          zIndexOffset: isSelectedRep
            ? 500
            : isDepartHub
            ? 420
            : !gpsValidityEnabled || repValidity.status === 'valide'
            ? 100
            : 180,
        });

        const repValidityBadgeHtml = !gpsValidityEnabled
          ? ''
          : repValidity.status === 'valide'
          ? `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800">✓ ${safeValidityLabel}</span>`
          : repValidity.status === 'non_valide'
          ? `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-900">! ${safeValidityLabel}</span>`
          : `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800">✕ ${safeValidityLabel}</span>`;

        const departBadgeHtml = isDepartHub
          ? '<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-600 text-white">★ Départ ligne dédiée (Aller) / Terminus (Retour)</span>'
          : '';

        if (isSelectable) {
          marker.on('click', (e: L.LeafletMouseEvent) => {
            L.DomEvent.stopPropagation(e);
            if (onSelectRepereRef.current) {
              onSelectRepereRef.current(rep);
            }
          });
          marker.bindTooltip(
            gpsValidityEnabled
              ? `<strong>${safeRepNom}</strong>${isDepartHub ? ' <span style="color:#047857;">(★ Départ ligne dédiée)</span>' : ''}<br/>${safeRepCommune} (${safeRepWilaya})<br/>${repValidityBadgeHtml} · Cliquer pour valider départ ligne / déplacer`
              : `<strong>${safeRepNom}</strong>${isDepartHub ? ' (★ Départ ligne dédiée)' : ''}<br/>${safeRepCommune} (${safeRepWilaya})<br/>Cliquer pour valider départ ligne / sélectionner`,
            { direction: 'top', offset: [0, -12] }
          );
        } else {
          marker.bindPopup(`
            <div class="p-2 text-slate-900 min-w-[225px]">
              <div class="flex flex-wrap items-center justify-between gap-1.5 mb-1">
                <span class="inline-block px-1.5 py-0.5 rounded text-[10px] font-bold ${
                  isDepartHub ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800'
                }">${isDepartHub ? '★ Départ ligne dédiée' : 'Point de Ramassage'}</span>
                ${repValidityBadgeHtml}
              </div>
              ${departBadgeHtml ? `<div class="mb-1">${departBadgeHtml}</div>` : ''}
              <strong class="block font-bold text-sm ${isDepartHub ? 'text-emerald-700' : 'text-blue-700'}">${safeRepNom}</strong>
              <div class="text-xs text-slate-600 mt-0.5">${safeRepCommune} (${safeRepWilaya}) · Région ${safeRepRegion}</div>
              ${gpsValidityEnabled ? `<div class="text-[11px] text-slate-500 mt-1">${safeValidityReason}</div>` : ''}
              <div class="text-xs font-medium mt-1.5 text-slate-800">
                Effectif rattaché: <span class="font-bold text-blue-600">${rep.effectifRattache || 0}</span> employés
              </div>
              <div class="text-xs text-slate-600 mt-1">Cercle de ramassage : <strong class="font-mono text-blue-700">${pickupCircleRadiusM} m</strong></div>
              <div class="mt-2 pt-1 border-t border-slate-200">
                <a href="https://www.google.com/maps/search/?api=1&query=${rep.gps.lat},${rep.gps.lng}" target="_blank" rel="noopener noreferrer" class="text-xs text-blue-600 hover:underline">
                  Ouvrir dans Google Maps ↗
                </a>
              </div>
            </div>
          `);
        }

        layerGroup.addLayer(marker);

        // Walking radius circle fixed at 700 m (color-coded by GPS validity status, non-interactive so map clicks pass through)
        const walkStroke = isSelectedRep
          ? '#E11D48'
          : isDepartHub
          ? '#059669'
          : gpsValidityEnabled && repValidity.status === 'invalide'
          ? '#E11D48'
          : gpsValidityEnabled && repValidity.status === 'non_valide'
          ? '#D97706'
          : '#2563EB';
        const walkFill = isSelectedRep
          ? '#FDA4AF'
          : isDepartHub
          ? '#6EE7B7'
          : gpsValidityEnabled && repValidity.status === 'invalide'
          ? '#FDA4AF'
          : gpsValidityEnabled && repValidity.status === 'non_valide'
          ? '#FDE68A'
          : '#60A5FA';

        const walkCircle = L.circle([rep.gps.lat, rep.gps.lng], {
          radius: pickupCircleRadiusM,
          color: walkStroke,
          fillColor: walkFill,
          fillOpacity: isSelectedRep || isDepartHub ? 0.16 : repValidity.status === 'valide' ? 0.1 : 0.13,
          weight: isSelectedRep || isDepartHub ? 2.5 : 1.75,
          dashArray: gpsValidityEnabled && repValidity.status !== 'valide' && !isSelectedRep && !isDepartHub ? '5, 5' : undefined,
          interactive: false,
        });
        layerGroup.addLayer(walkCircle);
      });
    }

    // Dedicated flagship marker(s) for designated departure stops not already drawn in displayedReperes
    for (const depStop of activeDepartureStops) {
      if (
        !depStop.isSiteTosyali &&
        isFiniteLatLng(depStop.gps.lat, depStop.gps.lng) &&
        !(showReperesLayer && displayedReperes.some((r) => r.id === depStop.id))
      ) {
        const safeHubNom = escapeHtml(depStop.nom);
        const safeHubCommune = escapeHtml(depStop.commune || '');
        const hubIcon = L.divIcon({
          className: 'custom-depart-hub-icon',
          html: `
            <div class="relative flex items-center justify-center w-9 h-9 rounded-xl bg-emerald-600 border-2 border-white ring-4 ring-emerald-300/60 shadow-xl text-white font-black text-sm" title="Départ ligne dédiée (Aller) / Terminus (Retour) : ${safeHubNom}">
              ★
            </div>
          `,
          iconSize: [36, 36],
          iconAnchor: [18, 18],
        });
        const hubMarker = L.marker([depStop.gps.lat, depStop.gps.lng], {
          icon: hubIcon,
          zIndexOffset: 650,
        }).bindPopup(`
          <div class="p-2 text-slate-900 min-w-[220px]">
            <span class="inline-block px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 mb-1">★ Départ de ligne dédiée (Aller) / Terminus (Retour)</span>
            <strong class="block font-bold text-sm text-emerald-700">${safeHubNom}</strong>
            ${safeHubCommune ? `<div class="text-xs text-slate-600 mt-0.5">${safeHubCommune}</div>` : ''}
            <div class="text-[11px] font-mono text-slate-500 mt-1">${depStop.gps.lat.toFixed(5)}, ${depStop.gps.lng.toFixed(5)}</div>
          </div>
        `);
        layerGroup.addLayer(hubMarker);

        const hubCircle = L.circle([depStop.gps.lat, depStop.gps.lng], {
          radius: pickupCircleRadiusM,
          color: '#059669',
          fillColor: '#6EE7B7',
          fillOpacity: 0.14,
          weight: 2,
          dashArray: '5, 5',
          interactive: false,
        });
        layerGroup.addLayer(hubCircle);
      }
    }

    // Isolated stops
    isolatedStops.forEach((stop) => {
      if (!stop.gps || !isFiniteLatLng(stop.gps.lat, stop.gps.lng)) return;
      const homeIcon = L.divIcon({
        className: 'custom-home-icon',
        html: `
          <div class="flex items-center justify-center w-7 h-7 rounded-full bg-emerald-600 border-2 border-white shadow-md text-white font-bold text-xs" title="Ramassage individuel">
            🏠
          </div>
        `,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });

      const m = L.marker([stop.gps.lat, stop.gps.lng], { icon: homeIcon }).bindPopup(`
        <div class="p-2 text-slate-900">
          <span class="inline-block px-1.5 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-800 rounded mb-1">Ramassage individuel à domicile</span>
          <strong class="block font-bold text-sm text-slate-900">${stop.nomArret}</strong>
          <div class="text-xs text-slate-600 mt-1">Premier arrêt de la ligne · Heure de passage: ${stop.heurePassage}</div>
        </div>
      `);
      layerGroup.addLayer(m);
    });

    // Lignes (Bus Routes)
    if (showRoutesLayer && lignes.length > 0) {
      const drawnRouteStopCircles = new Set<string>();
      if (showReperesLayer && displayedReperes.length > 0) {
        displayedReperes.forEach((rep) => {
          if (rep.gps && isFiniteLatLng(rep.gps.lat, rep.gps.lng)) {
            drawnRouteStopCircles.add(rep.id);
            drawnRouteStopCircles.add(`${rep.gps.lat.toFixed(4)},${rep.gps.lng.toFixed(4)}`);
          }
        });
      }

      lignes.forEach((ligne) => {
        const isSelected = selectedLigneId ? ligne.id === selectedLigneId : true;
        const opacity = selectedLigneId ? (isSelected ? 1.0 : 0.25) : 0.85;
        const weight = isSelected ? 4 : 2.5;

        const validPolyline = (ligne.polylineCoords || []).filter(
          (coord) => Array.isArray(coord) && coord.length === 2 && isFiniteLatLng(coord[0], coord[1])
        );
        if (validPolyline.length > 1) {
          const polyline = L.polyline(validPolyline, {
            color: ligne.couleurTrace,
            weight,
            opacity,
            lineJoin: 'round',
          }).bindTooltip(
            `<strong>${ligne.nom}</strong><br/>${ligne.passagersTotal}/${ligne.capaciteMax} passagers · ${ligne.distanceTotaleKm} km · ${ligne.dureeTotaleMin} min`,
            { sticky: true }
          );
          layerGroup.addLayer(polyline);
        }

        if (isSelected) {
          ligne.arrets.forEach((arret) => {
            if (!arret.gps || !isFiniteLatLng(arret.gps.lat, arret.gps.lng)) return;

            // Draw a 700 m pickup circle around each shared route stop if not already drawn by reperes layer
            if (!arret.estRamassageDomicile) {
              const coordKey = `${arret.gps.lat.toFixed(4)},${arret.gps.lng.toFixed(4)}`;
              const stopKey = arret.repereId || coordKey;
              if (!drawnRouteStopCircles.has(stopKey) && !drawnRouteStopCircles.has(coordKey)) {
                drawnRouteStopCircles.add(stopKey);
                drawnRouteStopCircles.add(coordKey);
                const routeStopCircle = L.circle([arret.gps.lat, arret.gps.lng], {
                  radius: pickupCircleRadiusM,
                  color: ligne.couleurTrace || '#2563EB',
                  fillColor: ligne.couleurTrace || '#60A5FA',
                  fillOpacity: 0.09,
                  weight: 1.5,
                  dashArray: '4, 4',
                  interactive: false,
                });
                layerGroup.addLayer(routeStopCircle);
              }
            }

            const stopNumberIcon = L.divIcon({
              className: 'custom-stop-number-icon',
              html: `
                <div class="flex items-center justify-center w-6 h-6 rounded-full bg-white border-2 shadow-sm font-bold text-[11px]" style="border-color: ${ligne.couleurTrace}; color: ${ligne.couleurTrace}">
                  ${arret.ordre}
                </div>
              `,
              iconSize: [24, 24],
              iconAnchor: [12, 12],
            });

            const stopMarker = L.marker([arret.gps.lat, arret.gps.lng], { icon: stopNumberIcon }).bindPopup(`
              <div class="p-1.5 text-slate-900">
                <div class="text-[10px] font-bold uppercase tracking-wider text-slate-500">${ligne.nom} - Arrêt ${arret.ordre}</div>
                <strong class="font-bold text-sm block mt-0.5">${arret.nomArret}</strong>
                <div class="text-xs text-slate-600 mt-1">Passage prévu à <strong class="text-slate-900">${arret.heurePassage}</strong></div>
                <div class="text-xs text-slate-600">Montée: <strong class="text-blue-600">${arret.nombrePassagers}</strong> employé(s)</div>
                ${!arret.estRamassageDomicile ? `<div class="text-xs text-slate-500 mt-0.5">Cercle de ramassage : <strong class="font-mono text-blue-700">${pickupCircleRadiusM} m</strong></div>` : ''}
              </div>
            `);
            layerGroup.addLayer(stopMarker);
          });
        }
      });
    }

    // Interactive user marker (no CSS transform animations that break Leaflet dragging)
    if (markerPosition && isFiniteLatLng(markerPosition.lat, markerPosition.lng)) {
      if (repositionPreviewRadiusM && repositionPreviewRadiusM > 0) {
        const previewCircle = L.circle([markerPosition.lat, markerPosition.lng], {
          radius: repositionPreviewRadiusM,
          color: '#E11D48',
          fillColor: '#FDA4AF',
          fillOpacity: 0.16,
          weight: 2,
          dashArray: '6, 6',
          interactive: false,
        });
        layerGroup.addLayer(previewCircle);
      }

      if (
        repositionOrigin &&
        isFiniteLatLng(repositionOrigin.lat, repositionOrigin.lng) &&
        (Math.abs(repositionOrigin.lat - markerPosition.lat) > 0.000001 ||
          Math.abs(repositionOrigin.lng - markerPosition.lng) > 0.000001)
      ) {
        const moveLine = L.polyline(
          [
            [repositionOrigin.lat, repositionOrigin.lng],
            [markerPosition.lat, markerPosition.lng],
          ],
          {
            color: '#E11D48',
            weight: 2,
            dashArray: '5, 5',
            opacity: 0.85,
            interactive: false,
          }
        );
        layerGroup.addLayer(moveLine);
      }

      const markerValidity = evaluateCoordsGpsValidity(markerPosition);
      const isMarkerInvalid = markerValidity.status === 'invalide';

      const pinIcon = L.divIcon({
        className: 'custom-pin-icon',
        html: `
          <div class="relative flex items-center justify-center w-9 h-9 rounded-full ${
            isMarkerInvalid ? 'bg-amber-600 ring-4 ring-rose-500/40' : 'bg-rose-600'
          } border-2 border-white shadow-xl text-white ${
            isDraggableMarker ? 'cursor-grab active:cursor-grabbing ring-4 ring-rose-500/30' : ''
          }">
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="white" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3" fill="white"/></svg>
            <span class="absolute -top-1 -right-1 flex items-center justify-center w-4 h-4 rounded-full ${
              isMarkerInvalid ? 'bg-rose-600' : 'bg-emerald-600'
            } border border-white text-[9px] font-black text-white shadow">${isMarkerInvalid ? '!' : '✓'}</span>
          </div>
        `,
        iconSize: [36, 36],
        iconAnchor: [18, 18],
      });

      const userMarker = L.marker([markerPosition.lat, markerPosition.lng], {
        icon: pinIcon,
        draggable: isDraggableMarker,
        zIndexOffset: 1000,
      }).addTo(layerGroup);

      if (isDraggableMarker) {
        const safeMarkerReason = escapeHtml(markerValidity.reason);
        userMarker.bindTooltip(
          isMarkerInvalid
            ? `<strong style="color:#BE123C;">✕ Position GPS invalide</strong><br/>${safeMarkerReason}`
            : `<strong style="color:#047857;">✓ Position GPS valide</strong><br/>Glissez ce repère ou cliquez sur la carte pour déplacer`,
          {
            direction: 'top',
            offset: [0, -18],
          }
        );
        userMarker.on('dragend', (e: any) => {
          const latlng = e.target.getLatLng();
          if (onMarkerChangeRef.current) {
            onMarkerChangeRef.current({
              lat: Number(latlng.lat.toFixed(6)),
              lng: Number(latlng.lng.toFixed(6)),
            });
          }
        });
      }
    }
  }, [
    displayedReperes,
    repereValidityMap,
    gpsValidityEnabled,
    selectedRepereId,
    lignes,
    selectedLigneId,
    markerPosition,
    isDraggableMarker,
    repositionOrigin,
    repositionPreviewRadiusM,
    pickupCircleRadiusM,
    isolatedStops,
    showSite,
    showZoneBoundary,
    showReperesLayer,
    showRoutesLayer,
    activeDepartureStops,
  ]);

  return (
    <div className="relative w-full rounded-xl overflow-hidden border border-slate-200 shadow-sm" style={{ height }}>
      {/* Map container */}
      <div ref={mapContainerRef} className="w-full h-full" />

      {/* Visible Map Address & GPS Validity Filter Toolbar */}
      {showLayerControls && (
        <div className="absolute top-3 left-3 z-[400] bg-white/95 backdrop-blur-md p-2 rounded-xl border border-slate-300 shadow-xl text-xs font-semibold flex flex-wrap items-center gap-1.5 max-w-[calc(100%-200px)]">
          <div className="flex items-center gap-1.5 text-slate-900 font-bold pr-2 border-r border-slate-200">
            <Filter className="w-3.5 h-3.5 text-blue-600" />
            <span>Filtrer adresses & GPS :</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setGpsValidityEnabled(true);
              setGpsValidityFilter('all');
            }}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              gpsValidityFilter === 'all'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Tous ({validEmployees.length + reperes.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setGpsValidityEnabled(true);
              setGpsValidityFilter('invalide');
            }}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              gpsValidityFilter === 'invalide'
                ? 'bg-rose-600 text-white shadow-md'
                : 'bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200'
            }`}
            title="Sélectionner les adresses / GPS invalides à vérifier et modifier"
          >
            <ShieldAlert className="w-3.5 h-3.5 text-rose-600" />
            <span>Invalides ({combinedValidityCounts.invalide})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setGpsValidityEnabled(true);
              setGpsValidityFilter('non_valide');
            }}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              gpsValidityFilter === 'non_valide'
                ? 'bg-amber-500 text-white shadow-md'
                : 'bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200'
            }`}
            title="Sélectionner les adresses / GPS non validés à vérifier"
          >
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
            <span>À vérifier ({combinedValidityCounts.non_valide})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setGpsValidityEnabled(true);
              setGpsValidityFilter('valide');
            }}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              gpsValidityFilter === 'valide'
                ? 'bg-emerald-600 text-white shadow-md'
                : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200'
            }`}
          >
            <Check className="w-3.5 h-3.5 text-emerald-600" />
            <span>Valides ({combinedValidityCounts.valide})</span>
          </button>

          {filteredInvalidEmployees.length > 0 && (
            <button
              type="button"
              onClick={() => setShowInvalidSelectionDrawer((prev) => !prev)}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer border ${
                showInvalidSelectionDrawer
                  ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                  : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
              }`}
              title="Afficher la liste pour sélectionner, inspecter ou modifier les adresses invalides"
            >
              <Crosshair className="w-3.5 h-3.5" />
              <span>
                Sélectionner ({selectedInvalidEmployeeIds.size > 0 ? selectedInvalidEmployeeIds.size : filteredInvalidEmployees.length})
              </span>
            </button>
          )}

          {onBatchGeocodeInvalid && filteredInvalidEmployees.length > 0 && (
            <button
              type="button"
              disabled={isBatchGeocodingInvalid}
              onClick={() => {
                const ids =
                  selectedInvalidEmployeeIds.size > 0
                    ? Array.from(selectedInvalidEmployeeIds)
                    : filteredInvalidEmployees.map((e) => e.id);
                const mode =
                  gpsValidityFilter === 'invalide'
                    ? 'invalide'
                    : gpsValidityFilter === 'non_valide'
                    ? 'non_valide'
                    : 'all_invalid';
                void onBatchGeocodeInvalid(ids, mode);
              }}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm transition-colors cursor-pointer disabled:opacity-50"
              title="Estimer automatiquement les coordonnées GPS par géocodage inversé pour les adresses invalides sélectionnées"
            >
              {isBatchGeocodingInvalid ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>
                Estimer GPS (
                {selectedInvalidEmployeeIds.size > 0
                  ? selectedInvalidEmployeeIds.size
                  : filteredInvalidEmployees.length}
                )
              </span>
            </button>
          )}

          {onAdaptOffshore && offshoreInvalidEmployees.length > 0 && (
            <button
              type="button"
              disabled={isAdaptingOffshore}
              onClick={() => {
                const ids =
                  selectedInvalidEmployeeIds.size > 0
                    ? Array.from(selectedInvalidEmployeeIds).filter((id) =>
                        offshoreInvalidEmployees.some((e) => e.id === id)
                      )
                    : offshoreInvalidEmployees.map((e) => e.id);
                void onAdaptOffshore(ids.length > 0 ? ids : offshoreInvalidEmployees.map((e) => e.id));
              }}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-cyan-700 hover:bg-cyan-800 text-white shadow-sm transition-colors cursor-pointer disabled:opacity-50"
              title="Recaler les adresses situées en mer Méditerranée sur la terre ferme (correction de la dérive GPS)"
            >
              {isAdaptingOffshore ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Anchor className="w-3.5 h-3.5 text-cyan-300" />
              )}
              <span>
                Recaler terre ({offshoreInvalidEmployees.length})
              </span>
            </button>
          )}
        </div>
      )}

      {/* Collapsible Selection & Quick-Edit Drawer for Invalid / Unverified Addresses on Map */}
      {showLayerControls && showInvalidSelectionDrawer && filteredInvalidEmployees.length > 0 && (
        <div className="absolute top-[60px] left-3 z-[405] w-[340px] max-w-[calc(100%-24px)] bg-white/95 backdrop-blur-md rounded-xl border border-slate-300 shadow-2xl text-xs overflow-hidden">
          <div className="px-3 py-2 bg-slate-900 text-white flex items-center justify-between gap-2">
            <label className="flex items-center gap-2 font-bold cursor-pointer select-none">
              <input
                type="checkbox"
                checked={
                  filteredInvalidEmployees.length > 0 &&
                  selectedInvalidEmployeeIds.size === filteredInvalidEmployees.length
                }
                onChange={(e) => {
                  if (e.target.checked) {
                    setSelectedInvalidEmployeeIds(new Set(filteredInvalidEmployees.map((emp) => emp.id)));
                  } else {
                    setSelectedInvalidEmployeeIds(new Set());
                  }
                }}
                className="rounded border-slate-400 text-indigo-500 focus:ring-indigo-500 cursor-pointer"
              />
              <span>
                Adresses à vérifier ({selectedInvalidEmployeeIds.size}/{filteredInvalidEmployees.length})
              </span>
            </label>
            <button
              type="button"
              onClick={() => setShowInvalidSelectionDrawer(false)}
              className="p-0.5 rounded hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
              aria-label="Fermer la liste"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
            {filteredInvalidEmployees.slice(0, 120).map((emp) => {
              const validity = employeeValidityMap.get(emp.id);
              const isChecked = selectedInvalidEmployeeIds.has(emp.id);
              return (
                <div
                  key={emp.id}
                  className="px-3 py-2 hover:bg-slate-50 flex items-start justify-between gap-2"
                >
                  <label className="flex items-start gap-2 min-w-0 flex-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => {
                        setSelectedInvalidEmployeeIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(emp.id)) next.delete(emp.id);
                          else next.add(emp.id);
                          return next;
                        });
                      }}
                      className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                    />
                    <div
                      className="min-w-0 flex-1"
                      onClick={(e) => {
                        e.preventDefault();
                        if (emp.gps && mapInstanceRef.current) {
                          mapInstanceRef.current.setView([emp.gps.lat, emp.gps.lng], 16, { animate: true });
                        }
                      }}
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-bold text-[10px] text-slate-500">{emp.badge}</span>
                        <span className="font-bold text-slate-900 truncate">{emp.nom}</span>
                      </div>
                      <div className="text-[11px] text-slate-600 truncate" title={emp.adresse}>
                        {emp.adresse || `${emp.commune || '—'} (${emp.wilaya || '—'})`}
                      </div>
                      <div className="text-[10px] font-medium text-rose-700 truncate">
                        {validity?.label || 'GPS manquant / invalide'}
                      </div>
                    </div>
                  </label>
                  {onSelectEmployee && (
                    <button
                      type="button"
                      onClick={() => onSelectEmployee(emp)}
                      className="px-2 py-1 rounded bg-slate-100 hover:bg-blue-100 text-slate-700 hover:text-blue-800 font-semibold text-[10px] shrink-0 cursor-pointer"
                      title="Modifier / repositionner sur la carte"
                    >
                      Modifier
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {onBatchGeocodeInvalid && (
            <div className="p-2 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
              <span className="text-[10px] text-slate-500">
                Géocodage inversé par lots
              </span>
              <button
                type="button"
                disabled={isBatchGeocodingInvalid || selectedInvalidEmployeeIds.size === 0}
                onClick={() => {
                  const ids = Array.from(selectedInvalidEmployeeIds);
                  const mode =
                    gpsValidityFilter === 'invalide'
                      ? 'invalide'
                      : gpsValidityFilter === 'non_valide'
                      ? 'non_valide'
                      : 'all_invalid';
                  void onBatchGeocodeInvalid(ids, mode);
                }}
                className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                {isBatchGeocodingInvalid ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Sparkles className="w-3 h-3" />
                )}
                <span>Estimer GPS ({selectedInvalidEmployeeIds.size})</span>
              </button>
            </div>
          )}

          {onAdaptOffshore && offshoreInvalidEmployees.length > 0 && (
            <div className="p-2 bg-cyan-50 border-t border-cyan-200 flex items-center justify-between gap-2">
              <span className="text-[10px] text-cyan-800 font-semibold flex items-center gap-1">
                <Anchor className="w-3 h-3 text-cyan-700" />
                <span>{offshoreInvalidEmployees.length} en mer</span>
              </span>
              <button
                type="button"
                disabled={isAdaptingOffshore}
                onClick={() => {
                  void onAdaptOffshore(offshoreInvalidEmployees.map((e) => e.id));
                }}
                className="px-2.5 py-1 rounded-lg bg-cyan-700 hover:bg-cyan-800 text-white font-bold text-[11px] flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                {isAdaptingOffshore ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Recaler sur terre'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Direct on-map validation & rename card when a pickup point is selected */}
      {selectedMapRepere && (onToggleRepereDepartCircuit || onRenameRepere) && (
        <div
          data-testid="map-overlay-depart-card"
          className={`absolute top-[92px] left-3 z-[410] max-w-[330px] min-w-[260px] rounded-xl border shadow-xl backdrop-blur-md p-2.5 text-xs ${
            selectedMapRepere.estDepartCircuit
              ? 'bg-emerald-50/95 border-emerald-400 text-emerald-950'
              : 'bg-white/95 border-slate-300 text-slate-900'
          }`}
        >
          {isEditingOverlayName && onRenameRepere ? (
            <form
              className="space-y-1.5"
              onSubmit={async (e) => {
                e.preventDefault();
                if (isRenamingRepere) return;
                const trimmed = overlayNameDraft.trim();
                if (trimmed.length < 2) {
                  setOverlayRenameError('Nom trop court (min. 2 caractères).');
                  return;
                }
                if (trimmed === selectedMapRepere.nom) {
                  setIsEditingOverlayName(false);
                  setOverlayRenameError(null);
                  return;
                }
                const res = await onRenameRepere(selectedMapRepere, trimmed);
                if (res.ok) {
                  setIsEditingOverlayName(false);
                  setOverlayRenameError(null);
                } else if (res.error) {
                  setOverlayRenameError(res.error);
                }
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-700">
                  Renommer ce point
                </span>
                {onDeselectRepere && (
                  <button
                    type="button"
                    onClick={onDeselectRepere}
                    className="p-0.5 rounded hover:bg-slate-200/70 text-slate-500 hover:text-slate-800 cursor-pointer shrink-0"
                    title="Fermer la sélection"
                    aria-label="Fermer la sélection"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  data-testid="map-overlay-rename-input"
                  autoFocus
                  value={overlayNameDraft}
                  onChange={(e) => {
                    setOverlayNameDraft(e.target.value);
                    if (overlayRenameError) setOverlayRenameError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setIsEditingOverlayName(false);
                      setOverlayRenameError(null);
                    }
                  }}
                  disabled={isRenamingRepere}
                  placeholder="Nouveau nom du point..."
                  className="flex-1 min-w-0 px-2 py-1 bg-white border border-slate-300 rounded-md text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
                <button
                  type="submit"
                  data-testid="map-overlay-rename-save"
                  disabled={isRenamingRepere || overlayNameDraft.trim().length < 2}
                  className="p-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 cursor-pointer shrink-0"
                  title="Enregistrer le nouveau nom"
                  aria-label="Enregistrer le nouveau nom"
                >
                  {isRenamingRepere ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  data-testid="map-overlay-rename-cancel"
                  disabled={isRenamingRepere}
                  onClick={() => {
                    setIsEditingOverlayName(false);
                    setOverlayRenameError(null);
                  }}
                  className="p-1.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer shrink-0"
                  title="Annuler le renommage"
                  aria-label="Annuler le renommage"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              {overlayRenameError && (
                <div className="text-[11px] font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded px-2 py-1">
                  {overlayRenameError}
                </div>
              )}
            </form>
          ) : (
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1 flex-wrap">
                  <span className="font-bold text-xs truncate max-w-[195px]">
                    {selectedMapRepere.nom}
                  </span>
                  {onRenameRepere && (
                    <button
                      type="button"
                      data-testid="map-overlay-rename-btn"
                      onClick={() => {
                        setOverlayNameDraft(selectedMapRepere.nom);
                        setOverlayRenameError(null);
                        setIsEditingOverlayName(true);
                      }}
                      className="p-1 rounded hover:bg-slate-200/80 text-slate-500 hover:text-slate-900 cursor-pointer shrink-0"
                      title="Renommer ce point de ramassage"
                      aria-label="Renommer ce point de ramassage"
                    >
                      <Edit2 className="w-3 h-3" />
                    </button>
                  )}
                  {selectedMapRepere.estDepartCircuit && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold">
                      ★ Départ A/R
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-600 truncate">
                  {selectedMapRepere.commune} ({selectedMapRepere.wilaya}) · {selectedMapRepere.effectifRattache || 0} emp.
                </div>
              </div>
              {onDeselectRepere && (
                <button
                  type="button"
                  onClick={onDeselectRepere}
                  className="p-1 rounded hover:bg-slate-200/70 text-slate-500 hover:text-slate-800 cursor-pointer shrink-0"
                  title="Fermer la sélection"
                  aria-label="Fermer la sélection"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {onToggleRepereDepartCircuit && (
            <button
              type="button"
              data-testid="map-overlay-toggle-depart"
              disabled={isTogglingDepartCircuit || isRenamingRepere}
              onClick={() => void onToggleRepereDepartCircuit(selectedMapRepere)}
              className={`mt-2 w-full px-2.5 py-1.5 rounded-lg font-bold text-[11px] inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-wait ${
                selectedMapRepere.estDepartCircuit
                  ? 'bg-white hover:bg-rose-50 text-emerald-800 hover:text-rose-700 border border-emerald-400 hover:border-rose-300'
                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
              }`}
            >
              {isTogglingDepartCircuit ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : selectedMapRepere.estDepartCircuit ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Flag className="w-3.5 h-3.5" />
              )}
              <span>
                {selectedMapRepere.estDepartCircuit
                  ? 'Départ ligne dédiée (A/R) ✓ · Retirer'
                  : 'Valider départ ligne (Aller / Retour)'}
              </span>
            </button>
          )}
        </div>
      )}

      {/* Top Floating Layer Controls */}
      {showLayerControls && (
        <div className="absolute top-3 right-3 z-[400] flex flex-wrap items-center gap-1.5 bg-white/95 backdrop-blur-md p-1.5 rounded-lg border border-slate-200 shadow-lg text-xs font-semibold">
          {enableHeatmap && validEmployees.length > 0 && (
            <button
              type="button"
              onClick={handleToggleHeatmapLayer}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                isHeatmapVisible
                  ? 'bg-orange-600 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
              title="Activer/Désactiver la carte thermique D3.js"
            >
              <Flame className="w-3.5 h-3.5" />
              <span>Thermique D3</span>
            </button>
          )}

          {validEmployees.length > 0 && (
            <button
              type="button"
              onClick={() => setShowEmployeesLayer(!showEmployeesLayer)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                showEmployeesLayer
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
              title="Activer/Désactiver le clustering des employés"
            >
              <Users className="w-3.5 h-3.5" />
              <span>Employés ({validEmployees.length})</span>
            </button>
          )}

          {reperes.length > 0 && (
            <button
              type="button"
              onClick={() => setShowReperesLayer(!showReperesLayer)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                showReperesLayer
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>Repères ({reperes.length})</span>
            </button>
          )}

          {((enableClustering && validEmployees.length > 0) || reperes.length > 0) && (
            <button
              type="button"
              onClick={() => {
                const next = !gpsValidityEnabled;
                setGpsValidityEnabled(next);
                if (!next) setGpsValidityFilter('all');
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                gpsValidityEnabled
                  ? combinedValidityCounts.non_valide + combinedValidityCounts.invalide > 0
                    ? 'bg-amber-500 text-white shadow-sm hover:bg-amber-600'
                    : 'bg-emerald-600 text-white shadow-sm hover:bg-emerald-700'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
              title="Colorer les marqueurs selon leur validité GPS (Validé / Non validé / Invalide)"
            >
              {combinedValidityCounts.non_valide + combinedValidityCounts.invalide > 0 ? (
                <ShieldAlert className="w-3.5 h-3.5" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5" />
              )}
              <span>Validité GPS</span>
              {gpsValidityEnabled &&
                combinedValidityCounts.non_valide + combinedValidityCounts.invalide > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-white/25 text-[10px] font-bold leading-none">
                    {combinedValidityCounts.non_valide + combinedValidityCounts.invalide}
                  </span>
                )}
            </button>
          )}

          <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 rounded-md border border-slate-200">
            <button
              type="button"
              onClick={() => setBasemapKey('osm')}
              className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
                basemapKey === 'osm' || basemapKey === 'proxy_osm'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Plan
            </button>
            <button
              type="button"
              onClick={() => setBasemapKey('esri_street')}
              className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
                basemapKey === 'esri_street' || basemapKey === 'proxy_esri_street'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Routes
            </button>
            <button
              type="button"
              onClick={() => setBasemapKey('satellite')}
              className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
                basemapKey === 'satellite' || basemapKey === 'proxy_satellite'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Satellite
            </button>
          </div>

          {showPdfExport && (
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={isExportingPdf}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white shadow-sm transition-colors cursor-pointer disabled:cursor-wait"
              title="Exporter la vue actuelle de la carte et les points de ramassage en PDF"
            >
              {isExportingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileDown className="w-3.5 h-3.5" />
              )}
              <span>{isExportingPdf ? 'Export PDF...' : 'Exporter en PDF'}</span>
            </button>
          )}

          <div
            className="flex items-center gap-1 px-2 py-1 border rounded-md text-slate-700 bg-slate-50 border-slate-200"
            title="Point de convergence global de la flotte (Aller/Retour) : Site Sidérurgique Tosyali Algérie"
          >
            <Factory className="w-3.5 h-3.5 text-rose-600" />
            <span className="hidden sm:inline truncate max-w-[140px]">Tosyali Bethioua</span>
          </div>

          {activeDepartureStops.length > 0 && (
            <div
              className="flex items-center gap-1 px-2 py-1 border rounded-md text-emerald-900 bg-emerald-50 border-emerald-300 font-bold"
              title={`Départ(s) de ligne dédiée : ${activeDepartureStops.map((d) => d.nom).join(', ')}`}
            >
              <Flag className="w-3.5 h-3.5 text-emerald-600" />
              <span className="hidden sm:inline truncate max-w-[155px]">
                {activeDepartureStops.length === 1
                  ? `Départ : ${activeDepartureStops[0].nom}`
                  : `${activeDepartureStops.length} départs ligne`}
              </span>
            </div>
          )}
        </div>
      )}

      {!showLayerControls && (
        <div className="absolute top-3 right-3 z-[400] flex items-center gap-1 bg-white/95 backdrop-blur-md p-1 rounded-lg border border-slate-200 shadow-md text-[11px] font-semibold">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setBasemapKey('osm')}
              className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                basemapKey === 'osm' || basemapKey === 'proxy_osm'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Plan
            </button>
            <button
              type="button"
              onClick={() => setBasemapKey('esri_street')}
              className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                basemapKey === 'esri_street' || basemapKey === 'proxy_esri_street'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Routes
            </button>
            <button
              type="button"
              onClick={() => setBasemapKey('satellite')}
              className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                basemapKey === 'satellite' || basemapKey === 'proxy_satellite'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Satellite
            </button>
          </div>
          {showPdfExport && (
            <button
              type="button"
              onClick={handleExportPdf}
              disabled={isExportingPdf}
              className="flex items-center gap-1 px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white cursor-pointer disabled:cursor-wait transition-colors"
              title="Exporter la vue actuelle de la carte en PDF"
            >
              {isExportingPdf ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <FileDown className="w-3 h-3" />
              )}
              <span>{isExportingPdf ? 'PDF...' : 'Exporter en PDF'}</span>
            </button>
          )}
        </div>
      )}

      {pdfFeedback && (
        <div
          className={`absolute top-14 right-3 z-[405] px-3 py-1.5 rounded-lg border shadow-md text-xs font-medium backdrop-blur-md ${
            pdfFeedback.type === 'success'
              ? 'bg-emerald-50/95 border-emerald-300 text-emerald-900'
              : 'bg-rose-50/95 border-rose-300 text-rose-900'
          }`}
        >
          {pdfFeedback.message}
        </div>
      )}

      {/* Bottom Floating Legend (GPS Validity + 700 m Pickup Circle + Density + Heatmap) */}
      {showLegend &&
        (isHeatmapVisible ||
          (enableClustering && showEmployeesLayer && validEmployees.length > 0) ||
          (showReperesLayer && reperes.length > 0) ||
          (showRoutesLayer && lignes.length > 0)) && (
          <div className="absolute bottom-3 left-3 right-3 sm:right-auto z-[400] bg-white/95 backdrop-blur-md px-3 py-2 rounded-lg border border-slate-200 shadow-lg text-[11px] text-slate-700 flex flex-wrap items-center gap-3">
            {((showReperesLayer && reperes.length > 0) || (showRoutesLayer && lignes.length > 0)) && (
              <div className="flex items-center gap-1.5 pr-3 border-r border-slate-200">
                <span className="w-3.5 h-3.5 rounded-full border-2 border-blue-600 bg-blue-400/25 shrink-0" />
                <span className="font-semibold text-slate-800">
                  Cercle repère : <strong className="font-mono text-blue-700">{pickupCircleRadiusM} m</strong>
                </span>
              </div>
            )}
            {gpsValidityEnabled &&
              ((enableClustering && showEmployeesLayer && validEmployees.length > 0) ||
                (showReperesLayer && reperes.length > 0)) && (
                <div
                  className={`flex flex-wrap items-center gap-2 ${
                    isHeatmapVisible ? 'pr-3 border-r border-slate-200' : ''
                  }`}
                >
                  <span className="flex items-center gap-1 font-bold text-slate-900">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>Validité GPS :</span>
                  </span>

                  <button
                    type="button"
                    onClick={() =>
                      setGpsValidityFilter((prev) => (prev === 'valide' ? 'all' : 'valide'))
                    }
                    className={`flex items-center gap-1.5 px-1.5 py-0.5 rounded border transition-colors cursor-pointer ${
                      gpsValidityFilter === 'valide'
                        ? 'bg-emerald-100 border-emerald-400 text-emerald-900 font-bold'
                        : 'bg-transparent border-transparent hover:bg-slate-100'
                    }`}
                    title="Filtrer : points avec GPS validé"
                  >
                    <span className="inline-flex items-center -space-x-1">
                      {enableClustering && showEmployeesLayer && validEmployees.length > 0 && (
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 border border-white shadow-xs" />
                      )}
                      {showReperesLayer && reperes.length > 0 && (
                        <span className="w-2.5 h-2.5 rounded-full bg-blue-600 border border-white shadow-xs" />
                      )}
                    </span>
                    <span>
                      Validés (<strong>{combinedValidityCounts.valide}</strong>)
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setGpsValidityFilter((prev) => (prev === 'non_valide' ? 'all' : 'non_valide'))
                    }
                    className={`flex items-center gap-1.5 px-1.5 py-0.5 rounded border transition-colors cursor-pointer ${
                      gpsValidityFilter === 'non_valide'
                        ? 'bg-amber-100 border-amber-400 text-amber-900 font-bold'
                        : 'bg-transparent border-transparent hover:bg-slate-100'
                    }`}
                    title="Filtrer : points non validés / à revalider"
                  >
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-500 border border-white ring-1 ring-amber-300" />
                    <span className="text-amber-800 font-medium">
                      Non validés (<strong>{combinedValidityCounts.non_valide}</strong>)
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setGpsValidityFilter((prev) => (prev === 'invalide' ? 'all' : 'invalide'))
                    }
                    className={`flex items-center gap-1.5 px-1.5 py-0.5 rounded border transition-colors cursor-pointer ${
                      gpsValidityFilter === 'invalide'
                        ? 'bg-rose-100 border-rose-400 text-rose-900 font-bold'
                        : 'bg-transparent border-transparent hover:bg-slate-100'
                    }`}
                    title="Filtrer : GPS hors zone, par défaut ou suspect"
                  >
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-600 border border-white ring-1 ring-rose-300" />
                    <span className="text-rose-700 font-medium">
                      Invalides / Défaut (<strong>{combinedValidityCounts.invalide}</strong>)
                    </span>
                  </button>

                  {gpsValidityFilter !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setGpsValidityFilter('all')}
                      className="px-1.5 py-0.5 rounded bg-slate-200 hover:bg-slate-300 text-slate-800 font-semibold text-[10px] cursor-pointer"
                    >
                      Tout afficher
                    </button>
                  )}
                </div>
              )}

            {isHeatmapVisible && (
              <div className="flex items-center gap-2 pr-3 border-r border-slate-200">
                <Flame className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                <span className="font-bold text-slate-900">Carte thermique D3 :</span>
                <span className="text-[10px] text-slate-500">Faible</span>
                <span
                  className="inline-block w-24 h-2.5 rounded-sm border border-slate-200"
                  style={{ background: heatmapLegendGradient }}
                  aria-label="Échelle thermique D3 de faible à forte densité"
                />
                <span className="text-[10px] font-semibold text-rose-700">Pic</span>
              </div>
            )}

            {enableClustering && showEmployeesLayer && validEmployees.length > 0 && !gpsValidityEnabled && (
              <>
                <div className="flex items-center gap-1.5 font-bold text-slate-900 border-r border-slate-200 pr-3">
                  <Layers className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Densité Supercluster :</span>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-full bg-emerald-600 border border-white"></span>
                  <span>&lt; 15</span>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-full bg-amber-600 border border-white"></span>
                  <span>15 - 99</span>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-full bg-rose-600 border border-white animate-pulse"></span>
                  <span className="font-semibold text-rose-700">≥ 100 (Forte)</span>
                </div>

                <div className="hidden xl:flex items-center gap-2 pl-2 border-l border-slate-200">
                  <span className="text-slate-400 font-normal">Groupes :</span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-blue-600"></span> G1
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-emerald-600"></span> G2
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-amber-600"></span> G3
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-purple-600"></span> G4
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-slate-600"></span> ADM
                  </span>
                </div>
              </>
            )}
          </div>
        )}
    </div>
  );
};
