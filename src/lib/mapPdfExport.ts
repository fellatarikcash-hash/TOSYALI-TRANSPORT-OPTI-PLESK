import L from 'leaflet';
import { jsPDF } from 'jspdf';
import type Supercluster from 'supercluster';
import { ArretLigne, Coordinates, Employee, LigneOptimisee, Repere } from '../types';
import { SITE_TOSYALI } from '../config/site';
import { VALID_ZONE_POLYGON } from './geo';
import {
  evaluateCoordsGpsValidity,
  evaluateRepereGpsValidity,
  GpsValidityResult,
  MapGpsValidityStatus,
} from './gpsPrecision';
import type { CircuitEndpoint } from './circuitEndpoint';

export type MapExportBasemap = 'osm' | 'esri_street' | 'satellite';

export interface MapPdfExportOptions {
  map: L.Map;
  basemap: MapExportBasemap;
  title?: string;
  reperes: Repere[];
  repereValidityMap: Map<string, GpsValidityResult>;
  selectedRepereId?: string;
  lignes: LigneOptimisee[];
  selectedLigneId?: string;
  isolatedStops: ArretLigne[];
  employees: Employee[];
  employeeValidityMap: Map<string, GpsValidityResult>;
  supercluster: Supercluster<any, any> | null;
  enableClustering: boolean;
  showEmployeesLayer: boolean;
  showReperesLayer: boolean;
  showRoutesLayer: boolean;
  showSite: boolean;
  showZoneBoundary: boolean;
  gpsValidityEnabled: boolean;
  markerPosition?: Coordinates;
  hideSensitiveCoordinates?: boolean;
  validityCounts: { valide: number; non_valide: number; invalide: number };
  pickupCircleRadiusM?: number;
  circuitEndpoint?: CircuitEndpoint;
  departureStops?: CircuitEndpoint[];
}

const GROUP_COLORS: Record<string, string> = {
  G1: '#2563EB',
  G2: '#059669',
  G3: '#D97706',
  G4: '#7C3AED',
  ADM: '#475569',
};

function sanitizePdfText(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2014|\u2013/g, '-')
    .replace(/\u2192/g, '->')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .trim();
}

function truncateText(text: string, maxLen: number): string {
  const clean = sanitizePdfText(text);
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 3))}...`;
}

function metersPerPixel(lat: number, zoom: number): number {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
}

function loadTileImage(url: string, timeoutMs = 6500): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;

    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    img.onload = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve(img);
      }
    };

    img.onerror = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve(null);
      }
    };

    img.src = url;
  });
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function formatScaleLabel(meters: number): { label: string; meters: number } {
  const steps = [100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000];
  let chosen = steps[0];
  for (const s of steps) {
    if (s <= meters) chosen = s;
  }
  return {
    meters: chosen,
    label: chosen >= 1000 ? `${chosen / 1000} km` : `${chosen} m`,
  };
}

/**
 * Renders the current Leaflet map viewport + all active overlays onto an offscreen high-DPI canvas
 * using same-origin /api/tiles/* proxy tiles to avoid CORS canvas tainting.
 */
async function renderMapSnapshotCanvas(
  opts: MapPdfExportOptions
): Promise<{ dataUrl: string; width: number; height: number; zoom: number; bounds: L.LatLngBounds }> {
  const { map, basemap } = opts;
  const rawSize = map.getSize();
  const viewW = Math.max(640, Math.round(rawSize.x || 960));
  const viewH = Math.max(380, Math.round(rawSize.y || 540));

  // Target crisp print resolution (capped to keep PDF fast & compact)
  const scale = Math.min(2, Math.max(1.25, 1600 / viewW));
  const canvasW = Math.round(viewW * scale);
  const canvasH = Math.round(viewH * scale);

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Impossible de créer le contexte graphique pour l’export PDF.');
  }

  // Neutral map background while tiles draw
  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(0, 0, canvasW, canvasH);

  const zoom = Math.max(2, Math.min(18, Math.round(map.getZoom())));
  const centerLatLng = map.getCenter();
  const centerWorld = map.project(centerLatLng, zoom);
  const topLeftWorldX = centerWorld.x - viewW / 2;
  const topLeftWorldY = centerWorld.y - viewH / 2;
  const bounds = map.getBounds();

  const projectToCanvas = (lat: number, lng: number): { x: number; y: number } => {
    const pt = map.project(L.latLng(lat, lng), zoom);
    return {
      x: (pt.x - topLeftWorldX) * scale,
      y: (pt.y - topLeftWorldY) * scale,
    };
  };

  // 1. Fetch and draw same-origin basemap tiles for current viewport
  const maxTileIdx = Math.pow(2, zoom) - 1;
  const minTx = Math.max(0, Math.floor(topLeftWorldX / 256));
  const maxTx = Math.min(maxTileIdx, Math.floor((topLeftWorldX + viewW) / 256));
  const minTy = Math.max(0, Math.floor(topLeftWorldY / 256));
  const maxTy = Math.min(maxTileIdx, Math.floor((topLeftWorldY + viewH) / 256));

  const tileProviderPath =
    basemap === 'satellite' ? 'satellite' : basemap === 'esri_street' ? 'esri_street' : 'osm';

  const tileTasks: { tx: number; ty: number; promise: Promise<HTMLImageElement | null> }[] = [];
  for (let tx = minTx; tx <= maxTx; tx++) {
    for (let ty = minTy; ty <= maxTy; ty++) {
      const tileUrl = `/api/tiles/${tileProviderPath}/${zoom}/${tx}/${ty}`;
      tileTasks.push({ tx, ty, promise: loadTileImage(tileUrl) });
    }
  }

  const loadedTiles = await Promise.all(
    tileTasks.map(async (t) => ({ tx: t.tx, ty: t.ty, img: await t.promise }))
  );

  for (const tile of loadedTiles) {
    const dx = (tile.tx * 256 - topLeftWorldX) * scale;
    const dy = (tile.ty * 256 - topLeftWorldY) * scale;
    const dw = 256 * scale + 0.5;
    const dh = 256 * scale + 0.5;
    if (tile.img) {
      ctx.drawImage(tile.img, dx, dy, dw, dh);
    } else {
      ctx.fillStyle = '#F1F5F9';
      ctx.fillRect(dx, dy, dw, dh);
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 1;
      ctx.strokeRect(dx, dy, dw, dh);
    }
  }

  // 2. Authorized zone polygon
  if (opts.showZoneBoundary && VALID_ZONE_POLYGON.length > 2) {
    ctx.save();
    ctx.beginPath();
    VALID_ZONE_POLYGON.forEach((p, idx) => {
      const pt = projectToCanvas(p.lat, p.lng);
      if (idx === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    });
    ctx.closePath();
    ctx.fillStyle = 'rgba(147, 197, 253, 0.08)';
    ctx.fill();
    ctx.strokeStyle = '#3B82F6';
    ctx.lineWidth = 1.4 * scale;
    ctx.setLineDash([5 * scale, 6 * scale]);
    ctx.stroke();
    ctx.restore();
  }

  // 3. Site Tosyali 1200m buffer circle
  if (opts.showSite) {
    const sitePt = projectToCanvas(SITE_TOSYALI.coordonnees.lat, SITE_TOSYALI.coordonnees.lng);
    const siteRadiusPx = (1200 / metersPerPixel(SITE_TOSYALI.coordonnees.lat, zoom)) * scale;
    ctx.save();
    ctx.beginPath();
    ctx.arc(sitePt.x, sitePt.y, Math.max(4, siteRadiusPx), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(253, 164, 175, 0.18)';
    ctx.fill();
    ctx.strokeStyle = '#E11D48';
    ctx.lineWidth = 1.5 * scale;
    ctx.stroke();
    ctx.restore();
  }

  // 4. Walking radius circles (fixed 700 m radius) for pickup points (repères)
  const pickupRadiusM = opts.pickupCircleRadiusM && opts.pickupCircleRadiusM > 0 ? opts.pickupCircleRadiusM : 700;
  const drawnPdfStopCircles = new Set<string>();
  if (opts.showReperesLayer && opts.reperes.length > 0) {
    for (const rep of opts.reperes) {
      if (!rep.gps || !Number.isFinite(rep.gps.lat) || !Number.isFinite(rep.gps.lng)) continue;
      drawnPdfStopCircles.add(rep.id);
      drawnPdfStopCircles.add(`${rep.gps.lat.toFixed(4)},${rep.gps.lng.toFixed(4)}`);
      const pt = projectToCanvas(rep.gps.lat, rep.gps.lng);
      const radiusPx = (pickupRadiusM / metersPerPixel(rep.gps.lat, zoom)) * scale;
      if (
        pt.x + radiusPx < -20 ||
        pt.x - radiusPx > canvasW + 20 ||
        pt.y + radiusPx < -20 ||
        pt.y - radiusPx > canvasH + 20
      ) {
        continue;
      }

      const isSelected = opts.selectedRepereId === rep.id;
      const validity = opts.repereValidityMap.get(rep.id) || evaluateRepereGpsValidity(rep);
      const stroke = isSelected
        ? '#E11D48'
        : opts.gpsValidityEnabled && validity.status === 'invalide'
        ? '#E11D48'
        : opts.gpsValidityEnabled && validity.status === 'non_valide'
        ? '#D97706'
        : '#2563EB';
      const fill = isSelected
        ? 'rgba(253, 164, 175, 0.16)'
        : opts.gpsValidityEnabled && validity.status === 'invalide'
        ? 'rgba(253, 164, 175, 0.14)'
        : opts.gpsValidityEnabled && validity.status === 'non_valide'
        ? 'rgba(253, 230, 138, 0.16)'
        : 'rgba(96, 165, 250, 0.11)';

      ctx.save();
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, Math.max(3, radiusPx), 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = (isSelected || validity.status !== 'valide' ? 1.5 : 1) * scale;
      if (opts.gpsValidityEnabled && validity.status !== 'valide' && !isSelected) {
        ctx.setLineDash([5 * scale, 5 * scale]);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  // 5. Optimized bus routes (polylines + ordered stop markers)
  if (opts.showRoutesLayer && opts.lignes.length > 0) {
    for (const ligne of opts.lignes) {
      const isSelected = opts.selectedLigneId ? ligne.id === opts.selectedLigneId : true;
      const opacity = opts.selectedLigneId ? (isSelected ? 1.0 : 0.28) : 0.88;
      const validPolyline = (ligne.polylineCoords || []).filter(
        (c) => Array.isArray(c) && c.length === 2 && Number.isFinite(c[0]) && Number.isFinite(c[1])
      );
      if (validPolyline.length > 1) {
        ctx.save();
        ctx.globalAlpha = opacity;
        ctx.beginPath();
        validPolyline.forEach((coord, idx) => {
          const pt = projectToCanvas(coord[0], coord[1]);
          if (idx === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.strokeStyle = ligne.couleurTrace || '#2563EB';
        ctx.lineWidth = (isSelected ? 4 : 2.5) * scale;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.restore();
      }

      if (isSelected) {
        for (const arret of ligne.arrets) {
          if (!arret.gps || !Number.isFinite(arret.gps.lat) || !Number.isFinite(arret.gps.lng)) continue;
          const pt = projectToCanvas(arret.gps.lat, arret.gps.lng);

          if (!arret.estRamassageDomicile) {
            const coordKey = `${arret.gps.lat.toFixed(4)},${arret.gps.lng.toFixed(4)}`;
            const stopKey = arret.repereId || coordKey;
            if (!drawnPdfStopCircles.has(stopKey) && !drawnPdfStopCircles.has(coordKey)) {
              drawnPdfStopCircles.add(stopKey);
              drawnPdfStopCircles.add(coordKey);
              const radiusPx = (pickupRadiusM / metersPerPixel(arret.gps.lat, zoom)) * scale;
              if (
                pt.x + radiusPx >= -20 &&
                pt.x - radiusPx <= canvasW + 20 &&
                pt.y + radiusPx >= -20 &&
                pt.y - radiusPx <= canvasH + 20
              ) {
                ctx.save();
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, Math.max(3, radiusPx), 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(96, 165, 250, 0.10)';
                ctx.fill();
                ctx.strokeStyle = ligne.couleurTrace || '#2563EB';
                ctx.lineWidth = 1.4 * scale;
                ctx.setLineDash([4 * scale, 4 * scale]);
                ctx.stroke();
                ctx.restore();
              }
            }
          }

          if (pt.x < -30 || pt.x > canvasW + 30 || pt.y < -30 || pt.y > canvasH + 30) continue;

          const r = 11 * scale;
          ctx.save();
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();
          ctx.strokeStyle = ligne.couleurTrace || '#2563EB';
          ctx.lineWidth = 2.2 * scale;
          ctx.stroke();

          ctx.fillStyle = ligne.couleurTrace || '#2563EB';
          ctx.font = `700 ${Math.round(10 * scale)}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(arret.ordre), pt.x, pt.y + 0.5 * scale);
          ctx.restore();
        }
      }
    }
  }

  // 6. Clustered / Individual Employees (when enabled)
  if (opts.enableClustering && opts.showEmployeesLayer && opts.supercluster) {
    const bbox: [number, number, number, number] = [
      bounds.getWest(),
      bounds.getSouth(),
      bounds.getEast(),
      bounds.getNorth(),
    ];
    const clusters = opts.supercluster.getClusters(bbox, zoom);

    for (const feature of clusters) {
      const [lng, lat] = feature.geometry.coordinates;
      const pt = projectToCanvas(lat, lng);
      if (pt.x < -40 || pt.x > canvasW + 40 || pt.y < -40 || pt.y > canvasH + 40) continue;

      if (feature.properties.cluster) {
        const count: number = feature.properties.point_count;
        const validCount: number = feature.properties.validCount || 0;
        const unvalidatedCount: number = feature.properties.unvalidatedCount || 0;
        const invalidCount: number = feature.properties.invalidCount || 0;
        const unverifiedTotal = unvalidatedCount + invalidCount;
        const r = (count >= 100 ? 24 : count >= 15 ? 20 : 17) * scale;
        const label = count >= 1000 ? `${(count / 1000).toFixed(1)}k` : String(count);

        ctx.save();
        if (opts.gpsValidityEnabled && count > 0) {
          // Draw conic ring segments
          const segments = [
            { count: validCount, color: '#059669' },
            { count: unvalidatedCount, color: '#F59E0B' },
            { count: invalidCount, color: '#E11D48' },
          ];
          let startAngle = -Math.PI / 2;
          for (const seg of segments) {
            if (seg.count <= 0) continue;
            const sweep = (seg.count / count) * Math.PI * 2;
            ctx.beginPath();
            ctx.moveTo(pt.x, pt.y);
            ctx.arc(pt.x, pt.y, r, startAngle, startAngle + sweep);
            ctx.closePath();
            ctx.fillStyle = seg.color;
            ctx.fill();
            startAngle += sweep;
          }

          // Inner circle
          const innerBg =
            invalidCount > 0 && invalidCount >= count * 0.5
              ? '#BE123C'
              : unverifiedTotal > 0 && validCount === 0
              ? '#D97706'
              : unverifiedTotal === 0
              ? '#047857'
              : '#0F172A';
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, r - 3.5 * scale, 0, Math.PI * 2);
          ctx.fillStyle = innerBg;
          ctx.fill();
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1.2 * scale;
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
          ctx.fillStyle = count >= 100 ? '#E11D48' : count >= 15 ? '#D97706' : '#059669';
          ctx.fill();
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 2 * scale;
          ctx.stroke();
        }

        ctx.fillStyle = '#FFFFFF';
        ctx.font = `700 ${Math.round((count >= 100 ? 12 : 10.5) * scale)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, pt.x, pt.y + 0.5 * scale);
        ctx.restore();
      } else {
        const p = feature.properties;
        const status: MapGpsValidityStatus = p.gpsValidityStatus || 'non_valide';
        const color = opts.gpsValidityEnabled
          ? p.gpsValidityColor || '#F59E0B'
          : GROUP_COLORS[p.groupeId] || '#475569';
        const r = 11 * scale;

        ctx.save();
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2 * scale;
        ctx.stroke();

        ctx.fillStyle = '#FFFFFF';
        ctx.font = `700 ${Math.round(8.5 * scale)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(p.groupeId || 'E').slice(0, 3), pt.x, pt.y + 0.5 * scale);

        if (opts.gpsValidityEnabled && status !== 'valide') {
          ctx.beginPath();
          ctx.arc(pt.x + r * 0.65, pt.y - r * 0.65, 4.2 * scale, 0, Math.PI * 2);
          ctx.fillStyle = status === 'invalide' ? '#E11D48' : '#F59E0B';
          ctx.fill();
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1 * scale;
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }

  // 7. Pickup Stops (Repères) markers + non-overlapping compact name labels
  const placedLabelBoxes: { x1: number; y1: number; x2: number; y2: number }[] = [];
  if (opts.showReperesLayer && opts.reperes.length > 0) {
    for (const rep of opts.reperes) {
      if (!rep.gps || !Number.isFinite(rep.gps.lat) || !Number.isFinite(rep.gps.lng)) continue;
      const pt = projectToCanvas(rep.gps.lat, rep.gps.lng);
      if (pt.x < -30 || pt.x > canvasW + 30 || pt.y < -30 || pt.y > canvasH + 30) continue;

      const isSelected = opts.selectedRepereId === rep.id;
      const validity = opts.repereValidityMap.get(rep.id) || evaluateRepereGpsValidity(rep);
      const fillColor = isSelected
        ? '#E11D48'
        : opts.gpsValidityEnabled && validity.status === 'invalide'
        ? '#E11D48'
        : opts.gpsValidityEnabled && validity.status === 'non_valide'
        ? '#F59E0B'
        : '#2563EB';
      const r = (isSelected ? 14 : 12.5) * scale;

      ctx.save();
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
      ctx.fillStyle = fillColor;
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.2 * scale;
      ctx.stroke();

      // Count inside marker
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 ${Math.round(9.5 * scale)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(rep.effectifRattache || '•'), pt.x, pt.y + 0.5 * scale);

      // Corner GPS validity micro-badge
      if (opts.gpsValidityEnabled && !isSelected) {
        const bx = pt.x + r * 0.7;
        const by = pt.y - r * 0.7;
        const br = 4.8 * scale;
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fillStyle =
          validity.status === 'valide'
            ? '#059669'
            : validity.status === 'non_valide'
            ? '#D97706'
            : '#BE123C';
        ctx.fill();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.2 * scale;
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `800 ${Math.round(6.5 * scale)}px sans-serif`;
        ctx.fillText(
          validity.status === 'valide' ? '✓' : validity.status === 'non_valide' ? '!' : '✕',
          bx,
          by + 0.4 * scale
        );
      }

      // Draw crisp label pill when it doesn't overlap previously placed labels
      const shortName = rep.nom.length > 24 ? `${rep.nom.slice(0, 22)}…` : rep.nom;
      ctx.font = `600 ${Math.round(9 * scale)}px sans-serif`;
      const textWidth = ctx.measureText(shortName).width;
      const padX = 5 * scale;
      const boxW = textWidth + padX * 2;
      const boxH = 15 * scale;
      const bx1 = pt.x - boxW / 2;
      const by1 = pt.y + r + 3 * scale;
      const bx2 = bx1 + boxW;
      const by2 = by1 + boxH;

      const withinCanvas = bx1 >= 6 && bx2 <= canvasW - 6 && by1 >= 6 && by2 <= canvasH - 36 * scale;
      const overlaps = placedLabelBoxes.some(
        (b) => !(bx2 < b.x1 - 3 || bx1 > b.x2 + 3 || by2 < b.y1 - 2 || by1 > b.y2 + 2)
      );

      if (withinCanvas && !overlaps && placedLabelBoxes.length < 40) {
        placedLabelBoxes.push({ x1: bx1, y1: by1, x2: bx2, y2: by2 });
        drawRoundedRectPath(ctx, bx1, by1, boxW, boxH, 4 * scale);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.7)';
        ctx.lineWidth = 0.8 * scale;
        ctx.stroke();

        ctx.fillStyle = '#0F172A';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(shortName, pt.x, by1 + boxH / 2 + 0.5 * scale);
      }
      ctx.restore();
    }
  }

  // 8. Isolated home pickup stops
  for (const stop of opts.isolatedStops) {
    if (!stop.gps || !Number.isFinite(stop.gps.lat) || !Number.isFinite(stop.gps.lng)) continue;
    const pt = projectToCanvas(stop.gps.lat, stop.gps.lng);
    if (pt.x < -20 || pt.x > canvasW + 20 || pt.y < -20 || pt.y > canvasH + 20) continue;
    const r = 11 * scale;
    ctx.save();
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
    ctx.fillStyle = '#059669';
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2 * scale;
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 ${Math.round(9 * scale)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('D', pt.x, pt.y + 0.5 * scale);
    ctx.restore();
  }

  // 9. Interactive user pin marker (if active)
  if (
    opts.markerPosition &&
    Number.isFinite(opts.markerPosition.lat) &&
    Number.isFinite(opts.markerPosition.lng)
  ) {
    const pt = projectToCanvas(opts.markerPosition.lat, opts.markerPosition.lng);
    const validity = evaluateCoordsGpsValidity(opts.markerPosition);
    const r = 14 * scale;
    ctx.save();
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
    ctx.fillStyle = validity.status === 'invalide' ? '#D97706' : '#E11D48';
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2.5 * scale;
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 ${Math.round(11 * scale)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(validity.status === 'invalide' ? '!' : '★', pt.x, pt.y + 0.5 * scale);
    ctx.restore();
  }

  // 10. Site Tosyali Bethioua industrial badge
  if (opts.showSite) {
    const pt = projectToCanvas(SITE_TOSYALI.coordonnees.lat, SITE_TOSYALI.coordonnees.lng);
    if (pt.x >= -30 && pt.x <= canvasW + 30 && pt.y >= -30 && pt.y <= canvasH + 30) {
      const box = 30 * scale;
      ctx.save();
      drawRoundedRectPath(ctx, pt.x - box / 2, pt.y - box / 2, box, box, 7 * scale);
      ctx.fillStyle = '#0F172A';
      ctx.fill();
      ctx.strokeStyle = '#F43F5E';
      ctx.lineWidth = 2.5 * scale;
      ctx.stroke();

      ctx.fillStyle = '#F43F5E';
      ctx.font = `800 ${Math.round(11 * scale)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('TSY', pt.x, pt.y + 0.5 * scale);

      // Site label pill
      const siteLabel = 'Site Tosyali Bethioua';
      ctx.font = `700 ${Math.round(9.5 * scale)}px sans-serif`;
      const lw = ctx.measureText(siteLabel).width + 12 * scale;
      const lh = 17 * scale;
      drawRoundedRectPath(ctx, pt.x - lw / 2, pt.y - box / 2 - lh - 4 * scale, lw, lh, 4 * scale);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(siteLabel, pt.x, pt.y - box / 2 - lh / 2 - 3.5 * scale);
      ctx.restore();
    }
  }

  // 10b. Dedicated per-line departure stop badges
  const departureList =
    opts.departureStops && opts.departureStops.length > 0
      ? opts.departureStops.filter((d) => !d.isSiteTosyali)
      : opts.circuitEndpoint && !opts.circuitEndpoint.isSiteTosyali
      ? [opts.circuitEndpoint]
      : [];

  for (const ep of departureList) {
    const pt = projectToCanvas(ep.gps.lat, ep.gps.lng);
    if (pt.x >= -30 && pt.x <= canvasW + 30 && pt.y >= -30 && pt.y <= canvasH + 30) {
      const box = 26 * scale;
      ctx.save();
      drawRoundedRectPath(ctx, pt.x - box / 2, pt.y - box / 2, box, box, 7 * scale);
      ctx.fillStyle = '#059669';
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.5 * scale;
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 ${Math.round(11 * scale)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('★', pt.x, pt.y + 0.5 * scale);

      const hubLabel = truncateText(`Départ ligne : ${ep.nom}`, 32);
      ctx.font = `700 ${Math.round(9 * scale)}px sans-serif`;
      const lw = ctx.measureText(hubLabel).width + 12 * scale;
      const lh = 16 * scale;
      drawRoundedRectPath(ctx, pt.x - lw / 2, pt.y - box / 2 - lh - 4 * scale, lw, lh, 4 * scale);
      ctx.fillStyle = 'rgba(5, 150, 105, 0.94)';
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(hubLabel, pt.x, pt.y - box / 2 - lh / 2 - 3.5 * scale);
      ctx.restore();
    }
  }

  // 11. North arrow (top-left) + Scale bar (bottom-left) + Attribution (bottom-right)
  ctx.save();
  const compassX = 24 * scale;
  const compassY = 26 * scale;
  ctx.beginPath();
  ctx.arc(compassX, compassY, 14 * scale, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.fill();
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 1 * scale;
  ctx.stroke();
  ctx.fillStyle = '#0F172A';
  ctx.font = `800 ${Math.round(10 * scale)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('N', compassX, compassY + 3 * scale);
  ctx.beginPath();
  ctx.moveTo(compassX, compassY - 11 * scale);
  ctx.lineTo(compassX - 4 * scale, compassY - 4 * scale);
  ctx.lineTo(compassX + 4 * scale, compassY - 4 * scale);
  ctx.closePath();
  ctx.fillStyle = '#E11D48';
  ctx.fill();

  // Scale bar
  const mPerPx = metersPerPixel(centerLatLng.lat, zoom);
  const scaleInfo = formatScaleLabel(mPerPx * 130);
  const barPx = (scaleInfo.meters / mPerPx) * scale;
  const barX = 14 * scale;
  const barY = canvasH - 18 * scale;
  drawRoundedRectPath(ctx, barX - 6 * scale, barY - 14 * scale, barPx + 14 * scale, 22 * scale, 4 * scale);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.fill();
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 2 * scale;
  ctx.beginPath();
  ctx.moveTo(barX, barY - 4 * scale);
  ctx.lineTo(barX, barY + 2 * scale);
  ctx.lineTo(barX + barPx, barY + 2 * scale);
  ctx.lineTo(barX + barPx, barY - 4 * scale);
  ctx.stroke();
  ctx.fillStyle = '#0F172A';
  ctx.font = `700 ${Math.round(9 * scale)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(scaleInfo.label, barX + barPx / 2, barY - 2 * scale);

  // Attribution pill
  const attrText =
    basemap === 'osm'
      ? '© OpenStreetMap | TransportOptim Tosyali'
      : '© Esri | TransportOptim Tosyali';
  ctx.font = `600 ${Math.round(8.5 * scale)}px sans-serif`;
  const attrW = ctx.measureText(attrText).width + 12 * scale;
  drawRoundedRectPath(ctx, canvasW - attrW - 10 * scale, canvasH - 22 * scale, attrW, 16 * scale, 3 * scale);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
  ctx.fill();
  ctx.fillStyle = '#334155';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(attrText, canvasW - 16 * scale, canvasH - 14 * scale);
  ctx.restore();

  const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
  return { dataUrl, width: canvasW, height: canvasH, zoom, bounds };
}

/**
 * Generates and downloads a print-ready A4 Landscape PDF containing:
 * - Page 1: High-resolution snapshot of the current map view with all visible pickup points, routes & legend
 * - Page 2+: Detailed table of pickup points (and bus lines if present) visible in the exported map
 */
export async function exportMapViewToPdf(opts: MapPdfExportOptions): Promise<string> {
  const snapshot = await renderMapSnapshotCanvas(opts);

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageW = doc.internal.pageSize.getWidth(); // 297 mm
  const pageH = doc.internal.pageSize.getHeight(); // 210 mm
  const margin = 10;
  const now = new Date();
  const dateLabel = now.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const timeLabel = now.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
  });

  const basemapLabel =
    opts.basemap === 'satellite'
      ? 'Vue Satellite (Esri)'
      : opts.basemap === 'esri_street'
      ? 'Fond Routes (Esri)'
      : 'Fond Plan (OpenStreetMap)';

  const autoTitle =
    opts.title ||
    (opts.lignes.length > 0
      ? 'Carte des Tournees & Points de Ramassage'
      : opts.reperes.length > 0
      ? 'Carte des Points de Ramassage'
      : 'Carte Geographique du Personnel');

  const drawHeader = (subtitle: string) => {
    doc.setFillColor(15, 23, 42); // slate-900
    doc.rect(0, 0, pageW, 18, 'F');
    doc.setFillColor(225, 29, 72); // rose-600 accent stripe
    doc.rect(0, 18, pageW, 1.2, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(sanitizePdfText(`TransportOptim - ${autoTitle}`), margin, 8.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(203, 213, 225);
    doc.text(sanitizePdfText(subtitle), margin, 14.5);

    doc.setTextColor(248, 250, 252);
    doc.setFontSize(8.5);
    doc.text(
      sanitizePdfText(`Exporte le ${dateLabel} a ${timeLabel}`),
      pageW - margin,
      8.5,
      { align: 'right' }
    );
    doc.setTextColor(148, 163, 184);
    const activeDeparts =
      opts.departureStops && opts.departureStops.length > 0
        ? opts.departureStops.filter((d) => !d.isSiteTosyali)
        : opts.circuitEndpoint && !opts.circuitEndpoint.isSiteTosyali
        ? [opts.circuitEndpoint]
        : [];
    const hubRightLabel =
      activeDeparts.length > 0
        ? `${SITE_TOSYALI.nom} | Départ(s) : ${activeDeparts.map((d) => d.nom).join(', ')}`
        : SITE_TOSYALI.nom;
    doc.text(
      sanitizePdfText(`${truncateText(hubRightLabel, 55)} (${basemapLabel} | Zoom ${snapshot.zoom})`),
      pageW - margin,
      14.5,
      { align: 'right' }
    );
  };

  // --- PAGE 1: CURRENT MAP VIEW + LEGEND ---
  const visibleReperes = opts.reperes.filter(
    (r) =>
      r.gps &&
      Number.isFinite(r.gps.lat) &&
      Number.isFinite(r.gps.lng) &&
      snapshot.bounds.contains(L.latLng(r.gps.lat, r.gps.lng))
  );
  const reperesForTable = visibleReperes.length > 0 ? visibleReperes : opts.reperes;

  const headerSubtitle = [
    `Points de ramassage dans la vue : ${visibleReperes.length} / ${opts.reperes.length}`,
    opts.lignes.length > 0 ? `Lignes bus : ${opts.lignes.length}` : null,
    opts.enableClustering && opts.showEmployeesLayer && opts.employees.length > 0
      ? `Employes affiches : ${opts.employees.length}`
      : null,
  ]
    .filter(Boolean)
    .join('  |  ');

  drawHeader(headerSubtitle);

  // Map image area
  const mapTop = 23;
  const maxMapW = pageW - margin * 2;
  const maxMapH = pageH - mapTop - 25;
  const imgRatio = snapshot.width / snapshot.height;
  let drawW = maxMapW;
  let drawH = drawW / imgRatio;
  if (drawH > maxMapH) {
    drawH = maxMapH;
    drawW = drawH * imgRatio;
  }
  const drawX = (pageW - drawW) / 2;

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.rect(drawX - 0.5, mapTop - 0.5, drawW + 1, drawH + 1);
  doc.addImage(snapshot.dataUrl, 'JPEG', drawX, mapTop, drawW, drawH);

  // Legend bar under map
  const legendY = mapTop + drawH + 5;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, legendY, pageW - margin * 2, 11.5, 2, 2, 'FD');

  let lx = margin + 4;
  const ly = legendY + 6.8;
  doc.setFontSize(8);

  const drawLegendItem = (r: number, g: number, b: number, text: string) => {
    doc.setFillColor(r, g, b);
    doc.circle(lx, ly - 1, 1.8, 'F');
    doc.setTextColor(30, 41, 59);
    doc.setFont('helvetica', 'bold');
    const clean = sanitizePdfText(text);
    doc.text(clean, lx + 3.5, ly);
    lx += doc.getTextWidth(clean) + 10;
  };

  drawLegendItem(15, 23, 42, 'Site Tosyali Bethioua');
  const legendDeparts =
    opts.departureStops && opts.departureStops.length > 0
      ? opts.departureStops.filter((d) => !d.isSiteTosyali)
      : opts.circuitEndpoint && !opts.circuitEndpoint.isSiteTosyali
      ? [opts.circuitEndpoint]
      : [];
  if (legendDeparts.length > 0) {
    drawLegendItem(5, 150, 105, `Départ ligne : ${legendDeparts.map((d) => d.nom).join(', ')}`);
  }
  if (opts.reperes.length > 0) {
    drawLegendItem(37, 99, 235, `Repere valide`);
  }
  if (opts.gpsValidityEnabled) {
    drawLegendItem(5, 150, 105, `GPS valide (${opts.validityCounts.valide})`);
    drawLegendItem(245, 158, 11, `Non valide (${opts.validityCounts.non_valide})`);
    drawLegendItem(225, 29, 72, `Invalide / Hors zone (${opts.validityCounts.invalide})`);
  }
  if (opts.lignes.length > 0) {
    drawLegendItem(79, 70, 229, `Tournees bus (${opts.lignes.length})`);
  }

  // --- PAGE 2+: PICKUP POINTS TABLE ---
  if (opts.showReperesLayer && reperesForTable.length > 0) {
    doc.addPage('a4', 'landscape');
    const scopeLabel =
      visibleReperes.length > 0
        ? `Points de ramassage visibles dans la vue exportee (${visibleReperes.length} point(s))`
        : `Ensemble des points de ramassage affiches (${reperesForTable.length} point(s))`;
    drawHeader(scopeLabel);

    const cols = [
      { label: '#', x: margin, w: 10 },
      { label: 'Point de ramassage', x: margin + 10, w: 72 },
      { label: 'Commune / Wilaya', x: margin + 82, w: 54 },
      { label: 'Effectif', x: margin + 136, w: 20 },
      { label: 'Rayon', x: margin + 156, w: 20 },
      { label: 'Validite GPS', x: margin + 176, w: 42 },
      { label: 'Coordonnees GPS', x: margin + 218, w: 59 },
    ];

    const drawTableHeader = (y: number) => {
      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(203, 213, 225);
      doc.rect(margin, y, pageW - margin * 2, 7.5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(15, 23, 42);
      for (const c of cols) {
        doc.text(c.label, c.x + 2, y + 5);
      }
    };

    let rowY = 24;
    drawTableHeader(rowY);
    rowY += 7.5;

    const sortedReperes = [...reperesForTable].sort(
      (a, b) => (b.effectifRattache || 0) - (a.effectifRattache || 0) || a.nom.localeCompare(b.nom)
    );

    sortedReperes.forEach((rep, idx) => {
      if (rowY > pageH - 18) {
        doc.addPage('a4', 'landscape');
        drawHeader(`${scopeLabel} (suite)`);
        rowY = 24;
        drawTableHeader(rowY);
        rowY += 7.5;
      }

      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(margin, rowY, pageW - margin * 2, 6.8, 'F');
      }
      doc.setDrawColor(226, 232, 240);
      doc.line(margin, rowY + 6.8, pageW - margin, rowY + 6.8);

      const validity = opts.repereValidityMap.get(rep.id) || evaluateRepereGpsValidity(rep);
      const gpsCoordsStr = opts.hideSensitiveCoordinates
        ? 'Masque (Lecteur)'
        : `${rep.gps.lat.toFixed(5)}, ${rep.gps.lng.toFixed(5)}`;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.setTextColor(51, 65, 85);
      doc.text(String(idx + 1), cols[0].x + 2, rowY + 4.7);

      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(truncateText(rep.nom, 38), cols[1].x + 2, rowY + 4.7);

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(51, 65, 85);
      doc.text(
        truncateText(`${rep.commune || '-'} (${rep.wilaya || '-'})`, 28),
        cols[2].x + 2,
        rowY + 4.7
      );
      doc.text(String(rep.effectifRattache || 0), cols[3].x + 2, rowY + 4.7);
      doc.text(`${rep.rayonMarcheM || 700} m`, cols[4].x + 2, rowY + 4.7);

      // Color-coded GPS status
      if (validity.status === 'valide') doc.setTextColor(5, 150, 105);
      else if (validity.status === 'non_valide') doc.setTextColor(217, 119, 6);
      else doc.setTextColor(225, 29, 72);
      doc.setFont('helvetica', 'bold');
      doc.text(truncateText(validity.label, 22), cols[5].x + 2, rowY + 4.7);

      doc.setFont('courier', 'normal');
      doc.setTextColor(71, 85, 105);
      doc.text(sanitizePdfText(gpsCoordsStr), cols[6].x + 2, rowY + 4.7);

      rowY += 6.8;
    });
  }

  // --- OPTIONAL PAGE: OPTIMIZED BUS LINES SUMMARY ---
  if (opts.showRoutesLayer && opts.lignes.length > 0) {
    doc.addPage('a4', 'landscape');
    drawHeader(`Synthese des tournees bus affichees (${opts.lignes.length} ligne(s))`);

    const lCols = [
      { label: 'Ligne', x: margin, w: 68 },
      { label: 'Vehicule', x: margin + 68, w: 40 },
      { label: 'Depart -> Site', x: margin + 108, w: 34 },
      { label: 'Passagers', x: margin + 142, w: 30 },
      { label: 'Distance', x: margin + 172, w: 24 },
      { label: 'Duree', x: margin + 196, w: 22 },
      { label: 'Arrets', x: margin + 218, w: 59 },
    ];

    const drawLinesHeader = (y: number) => {
      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(203, 213, 225);
      doc.rect(margin, y, pageW - margin * 2, 7.5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(15, 23, 42);
      for (const c of lCols) {
        doc.text(c.label, c.x + 2, y + 5);
      }
    };

    let rowY = 24;
    drawLinesHeader(rowY);
    rowY += 7.5;

    opts.lignes.forEach((ligne, idx) => {
      if (rowY > pageH - 18) {
        doc.addPage('a4', 'landscape');
        drawHeader(`Synthese des tournees bus affichees (suite)`);
        rowY = 24;
        drawLinesHeader(rowY);
        rowY += 7.5;
      }

      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(margin, rowY, pageW - margin * 2, 7, 'F');
      }
      doc.setDrawColor(226, 232, 240);
      doc.line(margin, rowY + 7, pageW - margin, rowY + 7);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(15, 23, 42);
      doc.text(truncateText(ligne.nom, 36), lCols[0].x + 2, rowY + 4.8);

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(51, 65, 85);
      doc.text(truncateText(ligne.nomVehicule, 20), lCols[1].x + 2, rowY + 4.8);
      doc.text(
        sanitizePdfText(`${ligne.heureDepart} -> ${ligne.heureArriveeSite}`),
        lCols[2].x + 2,
        rowY + 4.8
      );
      doc.text(
        `${ligne.passagersTotal}/${ligne.capaciteMax} (${ligne.tauxRemplissagePct}%)`,
        lCols[3].x + 2,
        rowY + 4.8
      );
      doc.text(`${ligne.distanceTotaleKm} km`, lCols[4].x + 2, rowY + 4.8);
      doc.text(`${ligne.dureeTotaleMin} min`, lCols[5].x + 2, rowY + 4.8);

      const stopSummary = `${ligne.arrets.length} arret(s) : ${ligne.arrets
        .slice(0, 2)
        .map((a) => a.nomArret)
        .join(', ')}${ligne.arrets.length > 2 ? '...' : ''}`;
      doc.text(truncateText(stopSummary, 34), lCols[6].x + 2, rowY + 4.8);

      rowY += 7;
    });
  }

  // --- FOOTERS WITH PAGE NUMBERS ON EVERY PAGE ---
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      sanitizePdfText(
        `Complexe Siderurgique Tosyali Algerie - ${SITE_TOSYALI.latitude}, ${SITE_TOSYALI.longitude}`
      ),
      margin,
      pageH - 4.5
    );
    doc.text(`Page ${p} / ${totalPages}`, pageW - margin, pageH - 4.5, { align: 'right' });
  }

  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}h${String(
    now.getMinutes()
  ).padStart(2, '0')}`;
  const filename = `carte_tosyali_${stamp}.pdf`;
  doc.save(filename);
  return filename;
}
