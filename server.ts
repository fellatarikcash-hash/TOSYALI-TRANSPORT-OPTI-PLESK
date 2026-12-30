import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

async function startServer(): Promise<void> {
  const app = express();
  const PORT = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  app.disable('x-powered-by');

  app.use(express.json({ limit: '256kb' }));

  // En-têtes de sécurité de base
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Route de santé serveur
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'transportoptim-sync-server',
      timestamp: new Date().toISOString(),
    });
  });

  // Proxy de tuiles cartographiques same-origin (sans clé API, cache mémoire borné, fallback résilient)
  const tileCache = new Map<string, { buffer: Buffer; contentType: string; expiresAt: number }>();
  const TILE_CACHE_MAX = 400;
  const TILE_CACHE_TTL_MS = 60 * 60 * 1000; // 1 heure

  const buildUpstreamTileUrls = (provider: string, z: number, x: number, y: number): string[] => {
    const osmUrl = `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
    const esriStreetUrl = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`;
    const esriSatUrl = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;

    if (provider === 'osm' || provider === 'voyager') return [osmUrl, esriStreetUrl];
    if (provider === 'esri_street') return [esriStreetUrl, osmUrl];
    if (provider === 'satellite') return [esriSatUrl];
    return [];
  };

  app.get('/api/tiles/:provider/:z/:x/:y', async (req, res) => {
    const { provider } = req.params;
    const z = Number.parseInt(req.params.z, 10);
    const x = Number.parseInt(req.params.x, 10);
    const y = Number.parseInt(req.params.y, 10);

    const allowedProviders = new Set(['osm', 'voyager', 'esri_street', 'satellite']);
    if (!allowedProviders.has(provider) || !Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y)) {
      res.status(400).json({ ok: false, error: 'Paramètres de tuile invalides.' });
      return;
    }

    const maxCoord = Math.pow(2, z);
    if (z < 0 || z > 20 || x < 0 || y < 0 || x >= maxCoord || y >= maxCoord) {
      res.status(400).json({ ok: false, error: 'Coordonnées de tuile hors limites.' });
      return;
    }

    const cacheKey = `${provider}/${z}/${x}/${y}`;
    const now = Date.now();
    const cached = tileCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      res.setHeader('Content-Type', cached.contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(cached.buffer);
      return;
    }

    const urls = buildUpstreamTileUrls(provider, z, x, y);
    for (const targetUrl of urls) {
      try {
        const upstream = await fetch(targetUrl, {
          headers: {
            'User-Agent': 'TransportOptim-Tosyali/3.6 (https://tosyali-algerie.com)',
            Accept: 'image/png,image/jpeg,image/webp,image/*;q=0.8',
          },
          signal: AbortSignal.timeout(8000),
        });
        if (!upstream.ok) continue;

        const etag = upstream.headers.get('etag') || '';
        if (etag.toLowerCase().includes('wm-')) continue;

        const contentType = upstream.headers.get('content-type') || 'image/png';
        if (!contentType.startsWith('image/')) continue;

        const arrayBuffer = await upstream.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);
        if (buffer.length === 0) continue;

        if (tileCache.size >= TILE_CACHE_MAX) {
          const oldestKey = tileCache.keys().next().value;
          if (oldestKey) tileCache.delete(oldestKey);
        }
        tileCache.set(cacheKey, {
          buffer,
          contentType,
          expiresAt: now + TILE_CACHE_TTL_MS,
        });

        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.send(buffer);
        return;
      } catch {
        // Essayer la source de secours suivante
      }
    }

    res.status(502).json({ ok: false, error: 'Tuile cartographique temporairement indisponible.' });
  });

  // Proxy OSRM Table API same-origin (distances et durées routières réelles vers SITE_TOSYALI)
  const osrmTableCache = new Map<
    string,
    { distances: (number | null)[][]; durations: (number | null)[][]; expiresAt: number }
  >();
  const OSRM_CACHE_MAX = 120;
  const OSRM_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 heures

  app.post('/api/osrm/table', async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const rawPoints = Array.isArray(body.points) ? body.points : [];
    const destinationOnly = body.destinationOnly !== false;

    if (rawPoints.length < 2 || rawPoints.length > 90) {
      res.status(400).json({ ok: false, error: 'Le nombre de points doit être compris entre 2 et 90.' });
      return;
    }

    const points: { lat: number; lng: number }[] = [];
    for (const p of rawPoints) {
      const lat = Number(p?.lat);
      const lng = Number(p?.lng);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < 30 ||
        lat > 38 ||
        lng < -5 ||
        lng > 12
      ) {
        res.status(400).json({ ok: false, error: 'Coordonnées GPS invalides pour le calcul routier.' });
        return;
      }
      points.push({ lat, lng });
    }

    const coordsParam = points.map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
    const cacheKey = `${destinationOnly ? 'dest0' : 'full'}:${coordsParam}`;
    const now = Date.now();
    const cached = osrmTableCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      res.json({ ok: true, cached: true, distances: cached.distances, durations: cached.durations });
      return;
    }

    const destQuery = destinationOnly ? '&destinations=0' : '';
    const targetUrl = `https://router.project-osrm.org/table/v1/driving/${coordsParam}?annotations=distance,duration${destQuery}`;

    try {
      const upstream = await fetch(targetUrl, {
        headers: {
          'User-Agent': 'TransportOptim-Tosyali/3.6 (https://tosyali-algerie.com)',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(2800),
      });

      if (!upstream.ok) {
        res.status(502).json({ ok: false, fallback: true, error: `OSRM HTTP ${upstream.status}` });
        return;
      }

      const data: any = await upstream.json();
      if (data?.code !== 'Ok' || !Array.isArray(data?.distances) || !Array.isArray(data?.durations)) {
        res.status(502).json({ ok: false, fallback: true, error: 'Réponse OSRM invalide.' });
        return;
      }

      if (osrmTableCache.size >= OSRM_CACHE_MAX) {
        const oldestKey = osrmTableCache.keys().next().value;
        if (oldestKey) osrmTableCache.delete(oldestKey);
      }
      osrmTableCache.set(cacheKey, {
        distances: data.distances,
        durations: data.durations,
        expiresAt: now + OSRM_CACHE_TTL_MS,
      });

      res.json({ ok: true, cached: false, distances: data.distances, durations: data.durations });
    } catch {
      res.status(504).json({ ok: false, fallback: true, error: 'Service routier OSRM temporairement injoignable.' });
    }
  });

  // Statut neutre (remplace le bot Supabase en Phase 2 MySQL Plesk)
  app.get('/api/sync-bot/status', (_req, res) => {
    res.json({
      ok: true,
      status: {
        botName: 'TransportOptim MySQL Plesk Sync',
        enabled: false,
        intervalHours: 48,
        forceEvenIfIdentical: false,
        isRunning: false,
        daemonActive: false,
        startedDaemonAt: new Date().toISOString(),
        lastHeartbeatAt: new Date().toISOString(),
        lastRunAt: null,
        nextRunAt: new Date().toISOString(),
        nextRunInMs: 0,
        totalRuns: 0,
        consecutiveErrors: 0,
        supabaseHost: 'MySQL Plesk (API PHP)',
        lastSummary: null,
        history: [],
      },
    });
  });

  // Fallback JSON propre en prévisualisation locale (sur Plesk, Apache route /api/* vers api/index.php)
  app.use('/api', (_req, res) => {
    res.status(503).json({
      ok: false,
      code: 'PHP_API_REQUIRED',
      error: 'API PHP MySQL indisponible en mode prévisualisation. Déployez dist/ et api/ sur Plesk.',
    });
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build dist/introuvable. Exécutez npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Server] TransportOptim prêt sur http://0.0.0.0:${PORT} (Backend cible: API PHP / MySQL Plesk)`);
  });
}

void startServer().catch((err) => {
  console.error('[Server] Échec du démarrage TransportOptim :', err);
  process.exit(1);
});
