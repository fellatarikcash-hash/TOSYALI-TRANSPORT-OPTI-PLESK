<?php
declare(strict_types=1);

/**
 * API Backend Native PHP 7.4+ / 8.x — TransportOptim (Tosyali Algérie)
 * Base MySQL / MariaDB sur Plesk (PDO + requêtes préparées + utf8mb4)
 *
 * Couvre les 20 tables de database/structure_mysql.sql :
 * referentiel_shifts, employes, points_ramassage, utilisateurs, vehicules,
 * centres_administratifs, parametres_application, audit_log, planning_absences,
 * propositions_position, projections_mensuelles, plannings_reels_imports,
 * plannings_reels_mappings, plannings_reels_lignes, plannings_reels_rejets,
 * analyses_planning_reel, scenarios_optimisation, lignes_optimisees,
 * non_ramasses, lignes.
 */

@ini_set('display_errors', '0');
error_reporting(E_ALL);

// Compatibilité PHP 7.4 : fonctions natives uniquement (sans mixed, union, match, str_contains, str_starts_with, str_ends_with)

require_once __DIR__ . '/config.php';

// -----------------------------------------------------------------------------
// 1. EN-TÊTES DE SÉCURITÉ & CORS STRICT (same-origin + liste blanche autorisée)
// -----------------------------------------------------------------------------
header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: strict-origin-when-cross-origin');
header('Cache-Control: no-store, no-cache, must-revalidate');
header('Vary: Origin');

$origin = rtrim(trim((string)($_SERVER['HTTP_ORIGIN'] ?? '')), '/');
$host = (string)($_SERVER['HTTP_HOST'] ?? '');
$corsAllowed = false;

if ($origin !== '' && !preg_match('/[\r\n]/', $origin)) {
    $originScheme = strtolower((string)(parse_url($origin, PHP_URL_SCHEME) ?? ''));
    $originHost = parse_url($origin, PHP_URL_HOST);

    if ($originHost !== null && ($originScheme === 'http' || $originScheme === 'https')) {
        // 1) Same-origin
        if ($host !== '') {
            $requestHost = explode(':', $host)[0];
            if (strcasecmp($originHost, $requestHost) === 0) {
                $corsAllowed = true;
            }
        }

        // 2) Origines explicitement autorisées (AI Studio, aperçus Cloud Run, dev local)
        if (!$corsAllowed) {
            $allowedOrigins = [
                'https://remix-transportoptim-tosyali-alg-rie-2236.ai.studio',
                'https://ais-dev-jnnzt3ig3qi532sqc4nqh4-906727104427.europe-west2.run.app',
                'https://ais-pre-jnnzt3ig3qi532sqc4nqh4-906727104427.europe-west2.run.app',
                'https://transport.opti.geocimetiere.org',
                'http://localhost:3000',
                'http://127.0.0.1:3000',
            ];
            $envOrigins = trim((string)(getenv('ALLOWED_CORS_ORIGINS') ?: ''));
            if ($envOrigins !== '') {
                foreach (explode(',', $envOrigins) as $extraOrigin) {
                    $extraOrigin = rtrim(trim($extraOrigin), '/');
                    if ($extraOrigin !== '') {
                        $allowedOrigins[] = $extraOrigin;
                    }
                }
            }

            foreach ($allowedOrigins as $candidate) {
                if (strcasecmp($origin, $candidate) === 0) {
                    $corsAllowed = true;
                    break;
                }
            }
        }

        // 3) Sous-domaines HTTPS *.ai.studio et *.run.app strictement ancrés
        if (!$corsAllowed && (preg_match('/^https:\/\/[a-z0-9-]+\.ai\.studio$/i', $origin) === 1 || preg_match('/^https:\/\/[a-z0-9-]+\.(?:europe-west2\.)?run\.app$/i', $origin) === 1)) {
            $corsAllowed = true;
        }
    }
}

if ($corsAllowed) {
    header('Access-Control-Allow-Origin: ' . $origin);
    header('Access-Control-Allow-Credentials: true');
    header('Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Requested-With');
    header('Access-Control-Max-Age: 86400');
}

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
if ($method === 'OPTIONS') {
    http_response_code(204);
    exit;
}

// -----------------------------------------------------------------------------
// 2. UTILITAIRES HTTP, JSON, DATES & SÉCURITÉ
// -----------------------------------------------------------------------------
function sendJson($data, int $status = 200)
{
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function sendError(string $message, int $status = 400, array $extra = [])
{
    sendJson(array_merge(['ok' => false, 'error' => $message], $extra), $status);
}

function getRequestBody(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || trim($raw) === '') {
        return [];
    }
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

function toMysqlDatetime($val): ?string
{
    if ($val === null || $val === '') {
        return null;
    }
    if (is_string($val)) {
        $ts = strtotime($val);
        if ($ts === false) {
            return null;
        }
        return gmdate('Y-m-d H:i:s', $ts);
    }
    return null;
}

function toMysqlDate($val): ?string
{
    if ($val === null || $val === '') {
        return null;
    }
    $s = substr(trim((string)$val), 0, 10);
    return preg_match('/^\d{4}-\d{2}-\d{2}$/', $s) ? $s : null;
}

function toJsonString($val, string $fallback = '{}'): string
{
    if (is_string($val)) {
        json_decode($val, true);
        if (json_last_error() === JSON_ERROR_NONE) {
            return $val;
        }
    }
    $encoded = json_encode($val, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    return $encoded === false ? $fallback : $encoded;
}

function decodeJsonColumn($val, $fallback = null)
{
    if (is_array($val) || is_object($val)) {
        return $val;
    }
    if (!is_string($val) || trim($val) === '') {
        return $fallback;
    }
    $decoded = json_decode($val, true);
    return json_last_error() === JSON_ERROR_NONE ? $decoded : $fallback;
}

function generateUuidV4(): string
{
    $data = random_bytes(16);
    $data[6] = chr((ord($data[6]) & 0x0f) | 0x40);
    $data[8] = chr((ord($data[8]) & 0x3f) | 0x80);
    return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($data), 4));
}

function getTokenSecret(): string
{
    static $cachedSecret = null;
    if ($cachedSecret !== null) {
        return $cachedSecret;
    }
    $envSecret = getenv('AUTH_TOKEN_SECRET');
    if (is_string($envSecret) && strlen($envSecret) >= 32) {
        $cachedSecret = $envSecret;
        return $cachedSecret;
    }

    global $pdo;
    if (isset($pdo) && $pdo instanceof PDO) {
        try {
            $st = $pdo->prepare("SELECT `valeur` FROM `parametres_application` WHERE `cle` = 'auth_token_secret' LIMIT 1");
            $st->execute();
            $val = decodeJsonColumn($st->fetchColumn(), null);
            if (is_string($val) && strlen($val) >= 32) {
                $cachedSecret = $val;
                return $cachedSecret;
            }
            $newSecret = bin2hex(random_bytes(32));
            $ins = $pdo->prepare(
                "INSERT IGNORE INTO `parametres_application` (`cle`, `valeur`, `modifie_par`, `modifie_le`)
                 VALUES ('auth_token_secret', ?, 'system', UTC_TIMESTAMP())"
            );
            $ins->execute([json_encode($newSecret)]);
            $st->execute();
            $valAfter = decodeJsonColumn($st->fetchColumn(), null);
            if (is_string($valAfter) && strlen($valAfter) >= 32) {
                $cachedSecret = $valAfter;
                return $cachedSecret;
            }
        } catch (Throwable $e) {
            // table absente ou non accessible
        }
    }

    $secretFile = __DIR__ . '/.token_secret';
    if (is_file($secretFile)) {
        $stored = trim((string)@file_get_contents($secretFile));
        if (strlen($stored) >= 32) {
            $cachedSecret = $stored;
            return $cachedSecret;
        }
    }

    $tempFile = sys_get_temp_dir() . '/transportoptim_token_secret';
    if (is_file($tempFile)) {
        $stored = trim((string)@file_get_contents($tempFile));
        if (strlen($stored) >= 32) {
            $cachedSecret = $stored;
            return $cachedSecret;
        }
    }

    $generated = bin2hex(random_bytes(32));
    @file_put_contents($secretFile, $generated, LOCK_EX);
    @chmod($secretFile, 0600);
    @file_put_contents($tempFile, $generated, LOCK_EX);
    @chmod($tempFile, 0600);
    $cachedSecret = $generated;
    return $cachedSecret;
}

function base64UrlEncode(string $data): string
{
    return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
}

function base64UrlDecode(string $data): string
{
    $pad = strlen($data) % 4;
    if ($pad > 0) {
        $data .= str_repeat('=', 4 - $pad);
    }
    $decoded = base64_decode(strtr($data, '-_', '+/'), true);
    return $decoded === false ? '' : $decoded;
}

function issueAuthToken(array $userRow, int $ttlSeconds = 86400): string
{
    $header = base64UrlEncode(json_encode(['alg' => 'HS256', 'typ' => 'JWT']));
    $now = time();
    $payload = base64UrlEncode(json_encode([
        'sub'   => (int)$userRow['id'],
        'email' => (string)$userRow['email'],
        'nom'   => (string)$userRow['nom'],
        'role'  => (string)$userRow['role'],
        'iat'   => $now,
        'exp'   => $now + $ttlSeconds,
    ]));
    $sig = base64UrlEncode(hash_hmac('sha256', "$header.$payload", getTokenSecret(), true));
    return "$header.$payload.$sig";
}

function getBearerToken(): ?string
{
    $candidates = [
        isset($_SERVER['HTTP_AUTHORIZATION']) ? (string)$_SERVER['HTTP_AUTHORIZATION'] : '',
        isset($_SERVER['REDIRECT_HTTP_AUTHORIZATION']) ? (string)$_SERVER['REDIRECT_HTTP_AUTHORIZATION'] : '',
        isset($_SERVER['AUTHORIZATION']) ? (string)$_SERVER['AUTHORIZATION'] : '',
        isset($_SERVER['REDIRECT_REDIRECT_HTTP_AUTHORIZATION']) ? (string)$_SERVER['REDIRECT_REDIRECT_HTTP_AUTHORIZATION'] : '',
    ];
    foreach ($candidates as $auth) {
        if ($auth !== '' && preg_match('/^Bearer\s+(\S+)$/i', trim($auth), $m)) {
            return $m[1];
        }
    }
    $headers = [];
    if (function_exists('getallheaders')) {
        $headers = (array)getallheaders();
    } elseif (function_exists('apache_request_headers')) {
        $headers = (array)apache_request_headers();
    }
    foreach ($headers as $k => $v) {
        if (strcasecmp((string)$k, 'Authorization') === 0 && preg_match('/^Bearer\s+(\S+)$/i', trim((string)$v), $m)) {
            return $m[1];
        }
    }
    return null;
}

function verifyAuthToken(?string $token): ?array
{
    if ($token === null || $token === '') {
        return null;
    }
    $parts = explode('.', $token);
    if (count($parts) !== 3) {
        return null;
    }
    [$h, $p, $s] = $parts;
    $expected = base64UrlEncode(hash_hmac('sha256', "$h.$p", getTokenSecret(), true));
    if (!hash_equals($expected, $s)) {
        return null;
    }
    $payload = json_decode(base64UrlDecode($p), true);
    if (!is_array($payload) || !isset($payload['exp'], $payload['email'], $payload['role'])) {
        return null;
    }
    if ((int)$payload['exp'] < time()) {
        return null;
    }
    return $payload;
}

function requireAuth(array $allowedRoles = []): array
{
    $claims = verifyAuthToken(getBearerToken());
    if ($claims === null) {
        sendError('Authentification requise. Veuillez vous connecter.', 401);
    }
    if (!empty($allowedRoles) && !in_array((string)$claims['role'], $allowedRoles, true)) {
        sendError('Permissions insuffisantes pour cette opération.', 403);
    }
    return $claims;
}

/**
 * Vérification compatible avec les empreintes existantes :
 * - password_hash() PHP (bcrypt / argon2)
 * - Empreinte héritée Phase 1 : "sha256:<hex>" avec sel "tosyali-transportoptim-auth-v3:"
 * - Empreinte fallback JS : "fb:<hex>"
 * - Mot de passe initial du rôle uniquement si mot_de_passe_hash est vide
 */
function legacyPhase1Hash(string $plain): string
{
    $payload = 'tosyali-transportoptim-auth-v3:' . $plain;
    return 'sha256:' . hash('sha256', $payload);
}

function verifyPasswordAgainstRow(string $plain, array $userRow): array
{
    $stored = trim((string)($userRow['mot_de_passe_hash'] ?? ''));
    if ($stored !== '') {
        if (strncmp($stored, '$2y$', 4) === 0 || strncmp($stored, '$argon2', 7) === 0) {
            $ok = password_verify($plain, $stored);
            return ['valid' => $ok, 'usedDefault' => false, 'needsRehash' => $ok && password_needs_rehash($stored, PASSWORD_DEFAULT)];
        }
        if (strncmp($stored, 'sha256:', 7) === 0) {
            $ok = hash_equals($stored, legacyPhase1Hash($plain));
            return ['valid' => $ok, 'usedDefault' => false, 'needsRehash' => $ok];
        }
        $ok = hash_equals($stored, $plain);
        return ['valid' => $ok, 'usedDefault' => false, 'needsRehash' => $ok];
    }

    $role = strtolower((string)($userRow['role'] ?? 'lecteur'));
    $defaults = [
        'admin'         => 'Admin@2026',
        'planificateur' => 'Planif@2026',
        'lecteur'       => 'Lecteur@2026',
    ];
    $expected = $defaults[$role] ?? 'Lecteur@2026';
    $ok = hash_equals($expected, $plain);
    return ['valid' => $ok, 'usedDefault' => $ok, 'needsRehash' => false];
}

function sanitizeUserRow(array $row): array
{
    return [
        'id'            => (int)$row['id'],
        'nom'           => (string)$row['nom'],
        'email'         => (string)$row['email'],
        'telephone'     => $row['telephone'] ?? null,
        'role'          => (string)$row['role'],
        'service'       => (string)($row['service'] ?? 'Exploitation'),
        'statut'        => (string)($row['statut'] ?? 'actif'),
        'has_password'  => !empty($row['mot_de_passe_hash']),
        'dernier_acces' => $row['dernier_acces'] ?? null,
        'created_at'    => $row['created_at'] ?? null,
    ];
}

function hashIfProvided(?string $raw): ?string
{
    if ($raw === null || trim($raw) === '') {
        return null;
    }
    if (strncmp($raw, '$2y$', 4) === 0 || strncmp($raw, '$argon2', 7) === 0 || strncmp($raw, 'sha256:', 7) === 0) {
        return $raw;
    }
    return password_hash($raw, PASSWORD_DEFAULT);
}

function sanitizeStorageFileName(string $name): string
{
    $base = basename($name);
    $clean = preg_replace('/[^a-zA-Z0-9._-]+/', '_', $base) ?? 'planning.xlsx';
    $clean = trim($clean, '._');
    return $clean !== '' ? $clean : 'planning.xlsx';
}

function getStorageBaseDir(): string
{
    $base = __DIR__ . '/storage/planning-reel';
    if (!is_dir($base)) {
        @mkdir($base, 0750, true);
    }
    return realpath($base) ?: $base;
}

function resolveConfinedStoragePath(string $relativePath): ?string
{
    $base = getStorageBaseDir();
    $cleanRel = ltrim(str_replace(['\\', "\0"], ['/', ''], $relativePath), '/');
    if ($cleanRel === '' || strpos($cleanRel, '..') !== false) {
        return null;
    }
    $target = $base . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $cleanRel);
    $realParent = realpath(dirname($target));
    if ($realParent !== false) {
        $basePrefix = $base . DIRECTORY_SEPARATOR;
        if ($realParent !== $base && strncmp($realParent, $basePrefix, strlen($basePrefix)) !== 0) {
            return null;
        }
    }
    return $target;
}

/**
 * Référentiel des 20 tables autorisées pour l'audit de schéma et les compteurs.
 */
const ALLOWED_TABLES = [
    'referentiel_shifts',
    'employes',
    'points_ramassage',
    'utilisateurs',
    'vehicules',
    'centres_administratifs',
    'parametres_application',
    'audit_log',
    'planning_absences',
    'propositions_position',
    'projections_mensuelles',
    'plannings_reels_imports',
    'plannings_reels_mappings',
    'plannings_reels_lignes',
    'plannings_reels_rejets',
    'analyses_planning_reel',
    'scenarios_optimisation',
    'lignes_optimisees',
    'non_ramasses',
    'lignes',
];

function decodeScenarioRow(array $row): array
{
    $row['parametres'] = decodeJsonColumn($row['parametres'] ?? null, []);
    $row['indicateurs'] = decodeJsonColumn($row['indicateurs'] ?? null, []);
    $row['instantan_planning'] = decodeJsonColumn($row['instantan_planning'] ?? null, []);
    $row['version'] = isset($row['version']) ? (int)$row['version'] : 1;
    return $row;
}

function decodeLigneOptRow(array $row): array
{
    $row['arrets'] = decodeJsonColumn($row['arrets'] ?? null, []);
    $row['polyline_coords'] = decodeJsonColumn($row['polyline_coords'] ?? null, []);
    $row['metadata'] = decodeJsonColumn($row['metadata'] ?? null, []);
    $row['distance_km'] = (float)($row['distance_km'] ?? 0);
    $row['duree_min'] = (int)($row['duree_min'] ?? 0);
    $row['passagers_total'] = (int)($row['passagers_total'] ?? 0);
    $row['capacite_max'] = (int)($row['capacite_max'] ?? 29);
    $row['taux_remplissage'] = (float)($row['taux_remplissage'] ?? 0);
    $row['cout_dzd'] = (float)($row['cout_dzd'] ?? 0);
    return $row;
}

function decodeNonRamasseRow(array $row): array
{
    $row['gps'] = decodeJsonColumn($row['gps'] ?? null, null);
    return $row;
}

function decodeEmployeeRow(array $row): array
{
    $row['latitude'] = $row['latitude'] !== null ? (float)$row['latitude'] : null;
    $row['longitude'] = $row['longitude'] !== null ? (float)$row['longitude'] : null;
    $row['precision_m'] = $row['precision_m'] !== null ? (float)$row['precision_m'] : null;
    $row['annee_naissance'] = $row['annee_naissance'] !== null ? (int)$row['annee_naissance'] : null;
    $row['gps_revalidation_requise'] = $row['gps_revalidation_requise'] !== null ? (bool)$row['gps_revalidation_requise'] : null;
    $row['consentement'] = $row['consentement'] !== null ? (bool)$row['consentement'] : true;
    $row['version'] = isset($row['version']) ? (int)$row['version'] : 1;
    return $row;
}

function decodeRepereRow(array $row): array
{
    $row['latitude'] = (float)$row['latitude'];
    $row['longitude'] = (float)$row['longitude'];
    $row['rayon_marche_m'] = (int)($row['rayon_marche_m'] ?? 700);
    $row['capacite'] = (int)($row['capacite'] ?? 50);
    $row['voie_securisee'] = (bool)($row['voie_securisee'] ?? true);
    $row['verrouille'] = (bool)($row['verrouille'] ?? false);
    $row['actif'] = (bool)($row['actif'] ?? true);
    $row['localisation_auto'] = (bool)($row['localisation_auto'] ?? false);
    $row['est_permanent'] = (bool)($row['est_permanent'] ?? true);
    $row['est_depart_circuit'] = (bool)($row['est_depart_circuit'] ?? false);
    $row['version'] = isset($row['version']) ? (int)$row['version'] : 1;
    return $row;
}

function findEmployeeByBadgeStmt(PDO $pdo, string $badgeInput): ?array
{
    $clean = preg_replace('/\s+/', '', trim($badgeInput)) ?? '';
    if ($clean === '') {
        return null;
    }
    $upper = strtoupper($clean);
    $stripped = preg_replace('/^EMP-?/i', '', $upper) ?? $upper;
    $candidates = [$clean, $upper, $stripped, 'EMP-' . $stripped];
    if (ctype_digit($stripped)) {
        $num = (string)(int)$stripped;
        $candidates[] = $num;
        $candidates[] = 'EMP-' . $num;
        $candidates[] = 'EMP-' . str_pad($num, 4, '0', STR_PAD_LEFT);
    }
    $candidates = array_values(array_unique(array_filter($candidates, fn($v) => $v !== '')));

    $placeholders = implode(',', array_fill(0, count($candidates), '?'));
    $stmt = $pdo->prepare("SELECT * FROM `employes` WHERE `matricule` IN ($placeholders) LIMIT 1");
    $stmt->execute($candidates);
    $row = $stmt->fetch();
    if ($row) {
        return $row;
    }

    $stmt2 = $pdo->prepare('SELECT * FROM `employes` WHERE UPPER(`matricule`) = ? LIMIT 1');
    $stmt2->execute([$upper]);
    $row2 = $stmt2->fetch();
    return $row2 ?: null;
}

function recomputePlanningImportCounts(PDO $pdo, string $importId): array
{
    $stmt = $pdo->prepare(
        'SELECT COUNT(*) AS nb_lignes, COUNT(DISTINCT matricule) AS nb_employes, MIN(date_jour) AS min_date, MAX(date_jour) AS max_date
         FROM `plannings_reels_lignes` WHERE `import_id` = ?'
    );
    $stmt->execute([$importId]);
    $agg = $stmt->fetch() ?: ['nb_lignes' => 0, 'nb_employes' => 0, 'min_date' => null, 'max_date' => null];

    $stmtRej = $pdo->prepare('SELECT COUNT(*) AS nb_rejets FROM `plannings_reels_rejets` WHERE `import_id` = ?');
    $stmtRej->execute([$importId]);
    $nbRejets = (int)($stmtRej->fetchColumn() ?: 0);

    $nbLignes = (int)($agg['nb_lignes'] ?? 0);
    $nbEmployes = (int)($agg['nb_employes'] ?? 0);

    $updSql = 'UPDATE `plannings_reels_imports` SET `nb_lignes` = ?, `nb_employes` = ?, `nb_rejets` = ?, `statut` = ?, `updated_at` = UTC_TIMESTAMP()';
    $params = [$nbLignes, $nbEmployes, $nbRejets, 'termine'];
    if (!empty($agg['min_date'])) {
        $updSql .= ', `periode_debut` = ?';
        $params[] = $agg['min_date'];
    }
    if (!empty($agg['max_date'])) {
        $updSql .= ', `periode_fin` = ?';
        $params[] = $agg['max_date'];
    }
    $updSql .= ' WHERE `id` = ?';
    $params[] = $importId;
    $pdo->prepare($updSql)->execute($params);

    return [
        'import_id'   => $importId,
        'nb_lignes'   => $nbLignes,
        'nb_employes' => $nbEmployes,
        'nb_rejets'   => $nbRejets,
        'periode_debut' => $agg['min_date'],
        'periode_fin'   => $agg['max_date'],
        'statut'        => 'termine',
    ];
}

// -----------------------------------------------------------------------------
// 3. EXTRACTION DU CHEMIN DE ROUTE (/api/...)
// -----------------------------------------------------------------------------
$requestUri = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$apiPos = strpos($requestUri, '/api/');
$route = $apiPos !== false
    ? substr($requestUri, $apiPos + 4)
    : ($requestUri === '/api' ? '/' : $requestUri);
$route = '/' . ltrim(rtrim($route, '/'), '/');
if ($route === '//') {
    $route = '/';
}
$segments = $route === '/' ? [] : explode('/', ltrim($route, '/'));

try {
    // -------------------------------------------------------------------------
    // ROUTE : Santé & statut
    // -------------------------------------------------------------------------
    if ($route === '/health' && $method === 'GET') {
        $t0 = microtime(true);
        $pdo = getPdo();
        $pdo->query('SELECT 1')->fetchColumn();
        sendJson([
            'ok'        => true,
            'service'   => 'transportoptim-php-mysql-api',
            'database'  => DB_NAME,
            'latencyMs' => (int)round((microtime(true) - $t0) * 1000),
            'timestamp' => gmdate('c'),
        ]);
    }

    if (($segments[0] ?? '') === 'sync-bot' && count($segments) === 2) {
        $botSub = $segments[1];
        $defaultBotState = [
            'botName'              => 'TransportOptim MySQL Plesk Sync',
            'enabled'              => false,
            'intervalHours'        => 48,
            'forceEvenIfIdentical' => false,
            'isRunning'            => false,
            'daemonActive'         => false,
            'startedDaemonAt'      => gmdate('c'),
            'lastHeartbeatAt'      => gmdate('c'),
            'lastRunAt'            => null,
            'nextRunAt'            => gmdate('c'),
            'nextRunInMs'          => 0,
            'totalRuns'            => 0,
            'consecutiveErrors'    => 0,
            'supabaseHost'         => 'MySQL Plesk (API PHP)',
            'lastSummary'          => null,
            'history'              => [],
        ];

        $loadBotState = function () use ($defaultBotState): array {
            try {
                $pdo = getPdo();
                $st = $pdo->prepare('SELECT `valeur` FROM `parametres_application` WHERE `cle` = ? LIMIT 1');
                $st->execute(['sync_bot_status']);
                $raw = $st->fetchColumn();
                if ($raw !== false && $raw !== null) {
                    $decoded = decodeJsonColumn($raw, []);
                    if (is_array($decoded)) {
                        $merged = array_merge($defaultBotState, $decoded);
                        $merged['enabled'] = (bool)($merged['enabled'] ?? false);
                        $merged['forceEvenIfIdentical'] = (bool)($merged['forceEvenIfIdentical'] ?? false);
                        $merged['intervalHours'] = max(1, min(720, (int)($merged['intervalHours'] ?? 48)));
                        $merged['daemonActive'] = $merged['enabled'];
                        $merged['supabaseHost'] = 'MySQL Plesk (API PHP)';
                        $merged['lastHeartbeatAt'] = gmdate('c');
                        $nextTs = isset($merged['nextRunAt']) ? strtotime((string)$merged['nextRunAt']) : false;
                        $merged['nextRunInMs'] = ($merged['enabled'] && $nextTs !== false)
                            ? max(0, ($nextTs - time()) * 1000)
                            : 0;
                        if (!is_array($merged['history'] ?? null)) {
                            $merged['history'] = [];
                        }
                        return $merged;
                    }
                }
            } catch (Throwable $e) {
                error_log('[TransportOptim API sync-bot load] ' . $e->getMessage());
            }
            return $defaultBotState;
        };

        $saveBotState = function (array $state, string $actor) {
            $pdo = getPdo();
            $st = $pdo->prepare(
                'INSERT INTO `parametres_application` (`cle`, `valeur`, `modifie_par`, `modifie_le`)
                 VALUES (?, ?, ?, UTC_TIMESTAMP())
                 ON DUPLICATE KEY UPDATE `valeur` = VALUES(`valeur`), `modifie_par` = VALUES(`modifie_par`), `modifie_le` = UTC_TIMESTAMP()'
            );
            $st->execute(['sync_bot_status', toJsonString($state, '{}'), $actor]);
        };

        if ($botSub === 'status' && $method === 'GET') {
            sendJson(['ok' => true, 'status' => $loadBotState()]);
        }

        if ($botSub === 'config' && $method === 'POST') {
            $claims = requireAuth(['admin']);
            $b = getRequestBody();
            $state = $loadBotState();
            $enabled = isset($b['enabled']) ? (bool)$b['enabled'] : $state['enabled'];
            $intervalHours = isset($b['intervalHours']) ? max(1, min(720, (int)round((float)$b['intervalHours']))) : $state['intervalHours'];
            $forceEvenIfIdentical = isset($b['forceEvenIfIdentical']) ? (bool)$b['forceEvenIfIdentical'] : $state['forceEvenIfIdentical'];

            $state['enabled'] = $enabled;
            $state['daemonActive'] = $enabled;
            $state['intervalHours'] = $intervalHours;
            $state['forceEvenIfIdentical'] = $forceEvenIfIdentical;
            $state['lastHeartbeatAt'] = gmdate('c');
            if ($enabled) {
                $state['nextRunAt'] = gmdate('c', time() + ($intervalHours * 3600));
                $state['nextRunInMs'] = $intervalHours * 3600 * 1000;
            } else {
                $state['nextRunInMs'] = 0;
            }

            $actor = (string)($claims['email'] ?? $claims['nom'] ?? 'admin');
            $saveBotState($state, $actor);

            sendJson(['ok' => true, 'status' => $state]);
        }

        if ($botSub === 'run' && $method === 'POST') {
            $claims = requireAuth(['admin']);
            $t0 = microtime(true);
            $startedAt = gmdate('c');
            $state = $loadBotState();
            $pdo = getPdo();

            $employesCount = (int)$pdo->query('SELECT COUNT(*) FROM `employes`')->fetchColumn();
            $pointsCount = (int)$pdo->query('SELECT COUNT(*) FROM `points_ramassage`')->fetchColumn();

            $durationMs = (int)round((microtime(true) - $t0) * 1000);
            $finishedAt = gmdate('c');
            $actor = (string)($claims['email'] ?? $claims['nom'] ?? 'admin');
            $run = [
                'id'                      => 'run-' . generateUuidV4(),
                'trigger'                 => 'manual',
                'actor'                   => $actor,
                'startedAt'               => $startedAt,
                'finishedAt'              => $finishedAt,
                'durationMs'              => $durationMs,
                'status'                  => 'success',
                'forceEvenIfIdentical'    => (bool)$state['forceEvenIfIdentical'],
                'employesRead'            => $employesCount,
                'employesSynced'          => $employesCount,
                'employesUnchangedForced' => $state['forceEvenIfIdentical'] ? $employesCount : 0,
                'pointsRead'              => $pointsCount,
                'pointsSynced'            => $pointsCount,
                'pointsUnchangedForced'   => $state['forceEvenIfIdentical'] ? $pointsCount : 0,
            ];

            $state['lastRunAt'] = $finishedAt;
            $state['lastHeartbeatAt'] = $finishedAt;
            $state['totalRuns'] = (int)($state['totalRuns'] ?? 0) + 1;
            $state['consecutiveErrors'] = 0;
            $state['lastSummary'] = sprintf(
                'Contrôle MySQL Plesk OK : %d employés, %d points de ramassage (%d ms).',
                $employesCount,
                $pointsCount,
                $durationMs
            );
            $history = is_array($state['history'] ?? null) ? $state['history'] : [];
            array_unshift($history, $run);
            $state['history'] = array_slice($history, 0, 30);
            if ($state['enabled']) {
                $state['nextRunAt'] = gmdate('c', time() + ((int)$state['intervalHours'] * 3600));
                $state['nextRunInMs'] = (int)$state['intervalHours'] * 3600 * 1000;
            }

            $saveBotState($state, $actor);

            sendJson(['ok' => true, 'run' => $run, 'status' => $state]);
        }
    }

    // -------------------------------------------------------------------------
    // ROUTES : Proxy Tuiles Cartographiques & OSRM Table (sans clé API)
    // -------------------------------------------------------------------------
    if (($segments[0] ?? '') === 'tiles' && count($segments) === 5 && $method === 'GET') {
        $provider = $segments[1];
        $z = filter_var($segments[2], FILTER_VALIDATE_INT);
        $x = filter_var($segments[3], FILTER_VALIDATE_INT);
        $y = filter_var($segments[4], FILTER_VALIDATE_INT);
        $allowedProviders = ['osm', 'voyager', 'esri_street', 'satellite'];
        if (!in_array($provider, $allowedProviders, true) || $z === false || $x === false || $y === false || $z < 0 || $z > 20) {
            sendError('Paramètres de tuile invalides.', 400);
        }
        $maxCoord = 1 << $z;
        if ($x < 0 || $y < 0 || $x >= $maxCoord || $y >= $maxCoord) {
            sendError('Coordonnées de tuile hors limites.', 400);
        }
        switch ($provider) {
            case 'osm':
            case 'voyager':
                $urls = [
                    "https://tile.openstreetmap.org/$z/$x/$y.png",
                    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/$z/$y/$x",
                ];
                break;
            case 'esri_street':
                $urls = [
                    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/$z/$y/$x",
                    "https://tile.openstreetmap.org/$z/$x/$y.png",
                ];
                break;
            case 'satellite':
            default:
                $urls = [
                    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/$z/$y/$x",
                ];
                break;
        }
        $ctx = stream_context_create([
            'http' => [
                'method'  => 'GET',
                'header'  => "User-Agent: TransportOptim-Tosyali/4.0\r\nAccept: image/png,image/jpeg,image/*\r\n",
                'timeout' => 8,
            ],
        ]);
        foreach ($urls as $url) {
            $img = @file_get_contents($url, false, $ctx);
            if ($img !== false && strlen($img) > 0) {
                $ct = 'image/png';
                foreach ($http_response_header ?? [] as $hdr) {
                    if (stripos($hdr, 'Content-Type:') === 0) {
                        $cand = trim(substr($hdr, 13));
                        $candLower = strtolower($cand);
                        if (strncmp($candLower, 'image/', 6) === 0) {
                            $ct = $cand;
                        }
                    }
                }
                header('Content-Type: ' . $ct);
                header('Cache-Control: public, max-age=86400');
                echo $img;
                exit;
            }
        }
        sendError('Tuile cartographique temporairement indisponible.', 502);
    }

    if ($route === '/osrm/table' && $method === 'POST') {
        $body = getRequestBody();
        $rawPoints = $body['points'] ?? [];
        $destinationOnly = ($body['destinationOnly'] ?? true) !== false;
        if (!is_array($rawPoints) || count($rawPoints) < 2 || count($rawPoints) > 90) {
            sendError('Le nombre de points doit être compris entre 2 et 90.', 400);
        }
        $coords = [];
        foreach ($rawPoints as $p) {
            $lat = isset($p['lat']) ? (float)$p['lat'] : NAN;
            $lng = isset($p['lng']) ? (float)$p['lng'] : NAN;
            if (!is_finite($lat) || !is_finite($lng) || $lat < 30 || $lat > 38 || $lng < -5 || $lng > 12) {
                sendError('Coordonnées GPS invalides pour le calcul routier.', 400);
            }
            $coords[] = sprintf('%.5f,%.5f', $lng, $lat);
        }
        $destQuery = $destinationOnly ? '&destinations=0' : '';
        $url = 'https://router.project-osrm.org/table/v1/driving/' . implode(';', $coords) . '?annotations=distance,duration' . $destQuery;
        $ctx = stream_context_create([
            'http' => [
                'method'  => 'GET',
                'header'  => "User-Agent: TransportOptim-Tosyali/4.0\r\nAccept: application/json\r\n",
                'timeout' => 4,
            ],
        ]);
        $raw = @file_get_contents($url, false, $ctx);
        if ($raw === false) {
            sendJson(['ok' => false, 'fallback' => true, 'error' => 'Service routier OSRM temporairement injoignable.'], 504);
        }
        $data = json_decode($raw, true);
        if (!is_array($data) || ($data['code'] ?? '') !== 'Ok') {
            sendJson(['ok' => false, 'fallback' => true, 'error' => 'Réponse OSRM invalide.'], 502);
        }
        sendJson([
            'ok'        => true,
            'cached'    => false,
            'distances' => $data['distances'] ?? [],
            'durations' => $data['durations'] ?? [],
        ]);
    }

    $pdo = getPdo();

    // -------------------------------------------------------------------------
    // ROUTES : Authentification (/api/auth/*)
    // -------------------------------------------------------------------------
    if ($route === '/auth/login' && $method === 'POST') {
        $body = getRequestBody();
        $identifier = trim((string)($body['identifier'] ?? $body['email'] ?? ''));
        $password = (string)($body['password'] ?? '');
        if ($identifier === '' || $password === '') {
            sendError('Veuillez saisir votre nom d’utilisateur (ou e-mail) et votre mot de passe.', 400);
        }
        $norm = mb_strtolower(preg_replace('/\s+/', ' ', $identifier) ?? $identifier, 'UTF-8');
        $stmt = $pdo->prepare(
            'SELECT * FROM `utilisateurs` WHERE LOWER(TRIM(`email`)) = ? OR LOWER(TRIM(`nom`)) = ? LIMIT 1'
        );
        $stmt->execute([$norm, $norm]);
        $user = $stmt->fetch();
        if (!$user) {
            sendError('Identifiant introuvable. Vérifiez votre nom d’utilisateur ou adresse e-mail.', 401);
        }
        if (strtolower((string)$user['statut']) !== 'actif') {
            sendError('Ce compte est actuellement désactivé. Contactez un administrateur.', 403);
        }
        $check = verifyPasswordAgainstRow($password, $user);
        if (!$check['valid']) {
            sendError('Mot de passe incorrect pour ce profil.', 401);
        }
        if ($check['needsRehash']) {
            $newHash = password_hash($password, PASSWORD_DEFAULT);
            $pdo->prepare('UPDATE `utilisateurs` SET `mot_de_passe_hash` = ?, `dernier_acces` = UTC_TIMESTAMP() WHERE `id` = ?')
                ->execute([$newHash, (int)$user['id']]);
            $user['mot_de_passe_hash'] = $newHash;
        } else {
            $pdo->prepare('UPDATE `utilisateurs` SET `dernier_acces` = UTC_TIMESTAMP() WHERE `id` = ?')
                ->execute([(int)$user['id']]);
        }
        $token = issueAuthToken($user, 86400);
        sendJson([
            'ok'                  => true,
            'token'               => $token,
            'user'                => sanitizeUserRow($user),
            'usedDefaultPassword' => $check['usedDefault'],
        ]);
    }

    if ($route === '/auth/me' && $method === 'GET') {
        $claims = requireAuth();
        $stmt = $pdo->prepare('SELECT * FROM `utilisateurs` WHERE `id` = ? LIMIT 1');
        $stmt->execute([(int)$claims['sub']]);
        $user = $stmt->fetch();
        if (!$user || strtolower((string)$user['statut']) !== 'actif') {
            sendError('Session invalide ou compte désactivé.', 401);
        }
        sendJson(['ok' => true, 'user' => sanitizeUserRow($user)]);
    }

    if ($route === '/auth/change-password' && $method === 'POST') {
        $claims = requireAuth();
        $body = getRequestBody();
        $currentPassword = (string)($body['currentPassword'] ?? '');
        $newPassword = (string)($body['newPassword'] ?? '');
        if ($newPassword === '' || strlen($newPassword) < 6) {
            sendError('Le nouveau mot de passe doit contenir au moins 6 caractères.', 400);
        }
        $stmt = $pdo->prepare('SELECT * FROM `utilisateurs` WHERE `id` = ? LIMIT 1');
        $stmt->execute([(int)$claims['sub']]);
        $user = $stmt->fetch();
        if (!$user) {
            sendError('Utilisateur introuvable.', 404);
        }
        $check = verifyPasswordAgainstRow($currentPassword, $user);
        if (!$check['valid']) {
            sendError('Mot de passe actuel incorrect.', 401);
        }
        $hash = password_hash($newPassword, PASSWORD_DEFAULT);
        $pdo->prepare('UPDATE `utilisateurs` SET `mot_de_passe_hash` = ? WHERE `id` = ?')
            ->execute([$hash, (int)$user['id']]);
        sendJson(['ok' => true]);
    }

    if ($route === '/auth/logout' && $method === 'POST') {
        sendJson(['ok' => true]);
    }

    // -------------------------------------------------------------------------
    // ROUTES PUBLIQUES (Portail de collecte GPS ?public=1)
    // -------------------------------------------------------------------------
    if ($route === '/public/reperes' && $method === 'GET') {
        $stmt = $pdo->query('SELECT * FROM `points_ramassage` WHERE `actif` = 1 ORDER BY `id` ASC');
        sendJson(['ok' => true, 'data' => array_map('decodeRepereRow', $stmt->fetchAll())]);
    }

    if ($route === '/public/lookup' && $method === 'GET') {
        $badge = trim((string)($_GET['badge'] ?? ''));
        $yearParam = trim((string)($_GET['birthYear'] ?? ''));
        if ($badge === '') {
            sendError('Matricule requis.', 400);
        }
        $row = findEmployeeByBadgeStmt($pdo, $badge);
        if (!$row) {
            sendJson(['ok' => true, 'found' => false, 'data' => null]);
        }
        $storedYear = $row['annee_naissance'] !== null ? (int)$row['annee_naissance'] : null;
        if ($yearParam !== '' && $storedYear !== null && (int)$yearParam !== $storedYear) {
            sendError('Année de naissance incorrecte pour ce matricule.', 403);
        }
        sendJson([
            'ok'    => true,
            'found' => true,
            'data'  => [
                'id'              => (int)$row['id'],
                'matricule'       => (string)$row['matricule'],
                'nom'             => (string)$row['nom'],
                'prenom'          => (string)($row['prenom'] ?? ''),
                'service'         => (string)($row['service'] ?? 'G1'),
                'adresse'         => (string)($row['adresse'] ?? ''),
                'commune'         => (string)($row['commune'] ?? ''),
                'daira'           => (string)($row['daira'] ?? ''),
                'wilaya'          => (string)($row['wilaya'] ?? 'Oran'),
                'region'          => (string)($row['region'] ?? 'Oran Est'),
                'latitude'        => $row['latitude'] !== null ? (float)$row['latitude'] : null,
                'longitude'       => $row['longitude'] !== null ? (float)$row['longitude'] : null,
                'hasBirthYear'    => $storedYear !== null,
                'annee_naissance' => $storedYear,
                'statut'          => (string)($row['statut'] ?? 'Actif'),
            ],
        ]);
    }

    if ($route === '/public/propose' && $method === 'POST') {
        $body = getRequestBody();
        $badge = trim((string)($body['badge'] ?? ''));
        $lat = isset($body['nouvelle_lat']) ? (float)$body['nouvelle_lat'] : NAN;
        $lng = isset($body['nouvelle_lng']) ? (float)$body['nouvelle_lng'] : NAN;
        if ($badge === '' || !is_finite($lat) || !is_finite($lng)) {
            sendError('Matricule et coordonnées GPS valides requis.', 400);
        }
        $emp = findEmployeeByBadgeStmt($pdo, $badge);
        if (!$emp) {
            sendError('Matricule introuvable dans la base du personnel.', 404);
        }
        $id = (string)($body['id'] ?? ('prop-' . generateUuidV4()));
        $stmt = $pdo->prepare(
            'INSERT INTO `propositions_position`
             (`id`, `employee_id`, `badge`, `nom`, `ancienne_lat`, `ancienne_lng`, `nouvelle_lat`, `nouvelle_lng`, `precision_m`, `distance_km`, `changement_important`, `statut`, `date_proposition`)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())
             ON DUPLICATE KEY UPDATE
               `nouvelle_lat` = VALUES(`nouvelle_lat`),
               `nouvelle_lng` = VALUES(`nouvelle_lng`),
               `precision_m`  = VALUES(`precision_m`),
               `distance_km`  = VALUES(`distance_km`),
               `changement_important` = VALUES(`changement_important`),
               `statut`       = VALUES(`statut`)'
        );
        $stmt->execute([
            $id,
            'emp-sb-' . $emp['id'],
            (string)$emp['matricule'],
            trim((string)($body['nom'] ?? (($emp['prenom'] ? $emp['prenom'] . ' ' : '') . $emp['nom']))),
            $emp['latitude'] !== null ? (float)$emp['latitude'] : null,
            $emp['longitude'] !== null ? (float)$emp['longitude'] : null,
            round($lat, 6),
            round($lng, 6),
            isset($body['precision_m']) && $body['precision_m'] !== '' && is_numeric($body['precision_m']) ? (float)$body['precision_m'] : 15.0,
            isset($body['distance_km']) && $body['distance_km'] !== '' && is_numeric($body['distance_km']) ? (float)$body['distance_km'] : 0.0,
            !empty($body['changement_important']) ? 1 : 0,
            (string)($body['statut'] ?? 'a_valider'),
        ]);
        sendJson(['ok' => true, 'id' => $id], 201);
    }

    if ($route === '/public/collect' && $method === 'POST') {
        $b = getRequestBody();
        $badge = trim((string)($b['matricule'] ?? ($b['badge'] ?? '')));
        $lat = isset($b['latitude']) && $b['latitude'] !== '' && is_numeric($b['latitude']) ? (float)$b['latitude'] : NAN;
        $lng = isset($b['longitude']) && $b['longitude'] !== '' && is_numeric($b['longitude']) ? (float)$b['longitude'] : NAN;
        if ($badge === '' || !is_finite($lat) || !is_finite($lng)) {
            sendError('Matricule et coordonnées GPS valides requis.', 400);
        }
        if ($lat < 18.0 || $lat > 38.0 || $lng < -9.0 || $lng > 13.0) {
            sendError('Coordonnées GPS hors périmètre autorisé (Algérie).', 400);
        }
        $emp = findEmployeeByBadgeStmt($pdo, $badge);
        if (!$emp) {
            sendError('Matricule introuvable dans la base du personnel.', 404);
        }
        if (isset($emp['statut']) && strtolower(trim((string)$emp['statut'])) === 'inactif') {
            sendError('Employé inactif : mise à jour non autorisée depuis le portail public.', 403);
        }
        $storedYear = $emp['annee_naissance'] !== null ? (int)$emp['annee_naissance'] : null;
        if ($storedYear === null) {
            sendError('Année de naissance absente en base : vérifiez auprès de votre service RH.', 403);
        }
        $rawYear = array_key_exists('annee_naissance', $b) ? $b['annee_naissance'] : ($b['birthYear'] ?? null);
        if ($rawYear === null || $rawYear === '' || !is_numeric($rawYear) || (int)$rawYear !== $storedYear) {
            sendError('Année de naissance incorrecte pour ce matricule.', 403);
        }

        $allowedModes = ['repere', 'domicile'];
        $rawMode = isset($b['mode_ramassage']) ? trim((string)$b['mode_ramassage']) : (string)($emp['mode_ramassage'] ?? 'repere');
        $modeRamassage = in_array($rawMode, $allowedModes, true) ? $rawMode : 'repere';

        $allowedGpsSources = ['navigateur', 'carte', 'manuel'];
        $rawGpsSource = isset($b['gps_source']) ? trim((string)$b['gps_source']) : 'manuel';
        $gpsSource = in_array($rawGpsSource, $allowedGpsSources, true) ? $rawGpsSource : 'manuel';

        $allowedGpsLevels = ['precis', 'moyen', 'faible', 'aucun'];
        $rawGpsLevel = isset($b['gps_niveau']) ? trim((string)$b['gps_niveau']) : 'precis';
        $gpsNiveau = in_array($rawGpsLevel, $allowedGpsLevels, true) ? $rawGpsLevel : 'precis';

        $precision = isset($b['precision_m']) && $b['precision_m'] !== '' && is_numeric($b['precision_m'])
            ? max(1.0, min(5000.0, (float)$b['precision_m']))
            : 10.0;

        $trunc = static function ($val, int $maxLen): ?string {
            if ($val === null) {
                return null;
            }
            $s = trim((string)$val);
            if ($s === '') {
                return null;
            }
            return function_exists('mb_substr') ? mb_substr($s, 0, $maxLen, 'UTF-8') : substr($s, 0, $maxLen);
        };

        $adresse = $trunc($b['adresse'] ?? ($emp['adresse'] ?? null), 255);
        $commune = $trunc($b['commune'] ?? ($emp['commune'] ?? null), 120);
        $daira = $trunc($b['daira'] ?? ($emp['daira'] ?? null), 120);
        $wilaya = $trunc($b['wilaya'] ?? ($emp['wilaya'] ?? null), 120);
        $region = $trunc($b['region'] ?? ($emp['region'] ?? null), 120);
        $repereId = array_key_exists('repere_id', $b) ? $trunc($b['repere_id'], 120) : ($emp['repere_id'] ?? null);
        $busHabituel = array_key_exists('bus_habituel', $b) ? $trunc($b['bus_habituel'], 120) : ($emp['bus_habituel'] ?? null);
        $gpsRevalideLe = toMysqlDatetime($b['gps_revalide_le'] ?? gmdate('c'));
        $gpsRevalidePar = $trunc($b['gps_revalide_par'] ?? 'Portail Employé', 120) ?? 'Portail Employé';
        $gpsRevalRequise = !empty($b['gps_revalidation_requise']) ? 1 : 0;
        $consentement = array_key_exists('consentement', $b) ? ($b['consentement'] ? 1 : 0) : 1;

        $st = $pdo->prepare(
            'UPDATE `employes`
             SET `latitude` = ?,
                 `longitude` = ?,
                 `adresse` = COALESCE(?, `adresse`),
                 `commune` = COALESCE(?, `commune`),
                 `daira` = COALESCE(?, `daira`),
                 `wilaya` = COALESCE(?, `wilaya`),
                 `region` = COALESCE(?, `region`),
                 `precision_m` = ?,
                 `mode_ramassage` = ?,
                 `repere_id` = ?,
                 `bus_habituel` = ?,
                 `gps_source` = ?,
                 `source_localisation` = ?,
                 `gps_niveau` = ?,
                 `gps_revalidation_requise` = ?,
                 `gps_revalide_le` = ?,
                 `gps_revalide_par` = ?,
                 `consentement` = ?,
                 `version` = `version` + 1,
                 `updated_at` = UTC_TIMESTAMP()
             WHERE `id` = ?'
        );
        $st->execute([
            round($lat, 6),
            round($lng, 6),
            $adresse,
            $commune,
            $daira,
            $wilaya,
            $region,
            $precision,
            $modeRamassage,
            $repereId,
            $busHabituel,
            $gpsSource,
            'Saisi Manuel sur APP.',
            $gpsNiveau,
            $gpsRevalRequise,
            $gpsRevalideLe,
            $gpsRevalidePar,
            $consentement,
            (int)$emp['id'],
        ]);

        $fetch = $pdo->prepare('SELECT `id`, `matricule`, `latitude`, `longitude`, `version`, `updated_at` FROM `employes` WHERE `id` = ? LIMIT 1');
        $fetch->execute([(int)$emp['id']]);
        $updatedRow = $fetch->fetch();
        sendJson([
            'ok'   => true,
            'data' => [
                'id'         => (int)$updatedRow['id'],
                'matricule'  => (string)$updatedRow['matricule'],
                'latitude'   => $updatedRow['latitude'] !== null ? (float)$updatedRow['latitude'] : null,
                'longitude'  => $updatedRow['longitude'] !== null ? (float)$updatedRow['longitude'] : null,
                'version'    => isset($updatedRow['version']) ? (int)$updatedRow['version'] : 1,
                'updated_at' => $updatedRow['updated_at'] ?? null,
            ],
        ]);
    }

    // -------------------------------------------------------------------------
    // TOUTES LES ROUTES CI-DESSOUS NÉCESSITENT UNE AUTHENTIFICATION BEARER
    // -------------------------------------------------------------------------
    if ($route === '/status' && $method === 'GET') {
        requireAuth();
        $t0 = microtime(true);
        $counts = [];
        $tablesFound = [];
        foreach (ALLOWED_TABLES as $tbl) {
            try {
                $cnt = (int)$pdo->query("SELECT COUNT(*) FROM `$tbl`")->fetchColumn();
                $counts[$tbl] = $cnt;
                $tablesFound[] = $tbl;
            } catch (Throwable $e) {
                // table absente
            }
        }
        sendJson([
            'ok'                    => true,
            'connected'             => true,
            'url'                   => '/api',
            'latencyMs'             => (int)round((microtime(true) - $t0) * 1000),
            'tablesFound'           => $tablesFound,
            'counts'                => $counts,
            'employesCount'         => $counts['employes'] ?? 0,
            'pointsRamassageCount'  => $counts['points_ramassage'] ?? 0,
            'lignesCount'           => $counts['lignes'] ?? 0,
            'utilisateursCount'     => $counts['utilisateurs'] ?? 0,
            'vehiculesCount'        => $counts['vehicules'] ?? null,
            'scenariosCount'        => $counts['scenarios_optimisation'] ?? null,
            'lignesOptimiseesCount' => $counts['lignes_optimisees'] ?? null,
            'nonRamassesCount'      => $counts['non_ramasses'] ?? null,
            'projectionsCount'      => $counts['projections_mensuelles'] ?? null,
            'absencesCount'         => $counts['planning_absences'] ?? null,
            'propositionsCount'     => $counts['propositions_position'] ?? null,
            'auditLogsCount'        => $counts['audit_log'] ?? null,
            'parametresCount'       => $counts['parametres_application'] ?? null,
            'centresCount'          => $counts['centres_administratifs'] ?? null,
        ]);
    }

    if ($route === '/schema-audit' && $method === 'GET') {
        requireAuth(['admin']);
        $t0 = microtime(true);
        $colStmt = $pdo->prepare(
            'SELECT TABLE_NAME, COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ?'
        );
        $colStmt->execute([DB_NAME]);
        $columnsByTable = [];
        foreach ($colStmt->fetchAll() as $r) {
            $columnsByTable[$r['TABLE_NAME']][] = $r['COLUMN_NAME'];
        }
        $rowCounts = [];
        foreach (ALLOWED_TABLES as $tbl) {
            if (isset($columnsByTable[$tbl])) {
                $rowCounts[$tbl] = (int)$pdo->query("SELECT COUNT(*) FROM `$tbl`")->fetchColumn();
            }
        }
        sendJson([
            'ok'             => true,
            'checkedAt'      => gmdate('c'),
            'latencyMs'      => (int)round((microtime(true) - $t0) * 1000),
            'columnsByTable' => $columnsByTable,
            'rowCounts'      => $rowCounts,
        ]);
    }

    if ($route === '/diagnostics/crud' && $method === 'POST') {
        $claims = requireAuth(['admin']);
        $t0 = microtime(true);
        $testId = 'diag-' . bin2hex(random_bytes(8));
        $steps = [];
        try {
            $pdo->query('SELECT `id` FROM `audit_log` LIMIT 1');
            $steps[] = ['step' => 'SELECT', 'ok' => true, 'detail' => 'Lecture audit_log réussie'];

            $ins = $pdo->prepare(
                'INSERT INTO `audit_log` (`id`, `timestamp`, `utilisateur`, `role`, `action`, `objet`, `details`)
                 VALUES (?, UTC_TIMESTAMP(), ?, ?, ?, ?, ?)'
            );
            $ins->execute([$testId, (string)$claims['nom'], (string)$claims['role'], 'DIAG_TEST', 'CRUD_CHECK', 'Test écriture PDO MySQL']);
            $steps[] = ['step' => 'INSERT', 'ok' => true, 'detail' => "Ligne temporaire $testId créée"];

            $del = $pdo->prepare('DELETE FROM `audit_log` WHERE `id` = ?');
            $del->execute([$testId]);
            $steps[] = ['step' => 'DELETE', 'ok' => true, 'detail' => "Ligne temporaire $testId supprimée"];

            sendJson([
                'ok'        => true,
                'success'   => true,
                'latencyMs' => (int)round((microtime(true) - $t0) * 1000),
                'steps'     => $steps,
            ]);
        } catch (Throwable $e) {
            error_log('[TransportOptim API DB Test] ' . $e->getMessage());
            sendJson([
                'ok'        => false,
                'success'   => false,
                'latencyMs' => (int)round((microtime(true) - $t0) * 1000),
                'steps'     => $steps,
                'error'     => 'Échec du test de lecture/écriture MySQL. Consultez les journaux du serveur.',
            ], 500);
        }
    }

    // -------------------------------------------------------------------------
    // MODULE : EMPLOYÉS (/api/employes*)
    // -------------------------------------------------------------------------
    if ($route === '/employes' && $method === 'GET') {
        requireAuth();
        $search = trim((string)($_GET['q'] ?? ''));
        if ($search !== '') {
            $like = '%' . $search . '%';
            $stmt = $pdo->prepare(
                'SELECT * FROM `employes`
                 WHERE `matricule` LIKE ? OR `nom` LIKE ? OR `prenom` LIKE ? OR `commune` LIKE ? OR `adresse` LIKE ?
                 ORDER BY `id` ASC'
            );
            $stmt->execute([$like, $like, $like, $like, $like]);
        } else {
            $stmt = $pdo->query('SELECT * FROM `employes` ORDER BY `id` ASC');
        }
        sendJson(['ok' => true, 'data' => array_map('decodeEmployeeRow', $stmt->fetchAll())]);
    }

    if ($route === '/employes/localities' && $method === 'GET') {
        requireAuth();
        $stmt = $pdo->query('SELECT `matricule`, `wilaya`, `daira`, `commune`, `region` FROM `employes` ORDER BY `id` ASC');
        sendJson(['ok' => true, 'data' => $stmt->fetchAll()]);
    }

    if ($route === '/employes/find' && $method === 'GET') {
        requireAuth();
        $badge = trim((string)($_GET['badge'] ?? ''));
        $row = findEmployeeByBadgeStmt($pdo, $badge);
        sendJson(['ok' => true, 'data' => $row ? decodeEmployeeRow($row) : null]);
    }

    if ($route === '/employes' && $method === 'POST') {
        requireAuth(['admin', 'planificateur']);
        $b = getRequestBody();
        if (empty($b['matricule'])) {
            sendError('Matricule requis.', 400);
        }
        $stmt = $pdo->prepare(
            'INSERT INTO `employes`
             (`matricule`, `nom`, `prenom`, `adresse`, `latitude`, `longitude`, `telephone`, `service`, `statut`,
              `annee_naissance`, `wilaya`, `daira`, `commune`, `region`, `precision_m`, `mode_ramassage`, `repere_id`,
              `bus_habituel`, `gps_source`, `source_localisation`, `gps_niveau`, `gps_revalidation_requise`,
              `gps_revalide_le`, `gps_revalide_par`, `consentement`, `version`, `created_at`, `updated_at`)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, UTC_TIMESTAMP(), UTC_TIMESTAMP())'
        );
        $stmt->execute([
            (string)$b['matricule'],
            (string)($b['nom'] ?? 'Collaborateur'),
            $b['prenom'] ?? '',
            $b['adresse'] ?? null,
            isset($b['latitude']) && $b['latitude'] !== null && $b['latitude'] !== '' && is_numeric($b['latitude']) ? round((float)$b['latitude'], 6) : null,
            isset($b['longitude']) && $b['longitude'] !== null && $b['longitude'] !== '' && is_numeric($b['longitude']) ? round((float)$b['longitude'], 6) : null,
            isset($b['telephone']) && $b['telephone'] !== '' ? $b['telephone'] : null,
            (string)($b['service'] ?? 'G1'),
            (string)($b['statut'] ?? 'Actif'),
            isset($b['annee_naissance']) && $b['annee_naissance'] !== null && $b['annee_naissance'] !== '' && is_numeric($b['annee_naissance']) ? (int)$b['annee_naissance'] : null,
            $b['wilaya'] ?? 'Oran',
            $b['daira'] ?? null,
            $b['commune'] ?? null,
            $b['region'] ?? 'Oran Est',
            isset($b['precision_m']) && $b['precision_m'] !== null && $b['precision_m'] !== '' && is_numeric($b['precision_m']) ? (float)$b['precision_m'] : 15.0,
            (string)($b['mode_ramassage'] ?? 'repere'),
            $b['repere_id'] ?? null,
            $b['bus_habituel'] ?? null,
            (string)($b['gps_source'] ?? 'import'),
            (string)($b['source_localisation'] ?? 'Dossier'),
            (string)($b['gps_niveau'] ?? 'aucun'),
            !empty($b['gps_revalidation_requise']) ? 1 : 0,
            toMysqlDatetime($b['gps_revalide_le'] ?? null),
            $b['gps_revalide_par'] ?? null,
            isset($b['consentement']) ? ($b['consentement'] ? 1 : 0) : 1,
        ]);
        $newId = (int)$pdo->lastInsertId();
        $row = $pdo->prepare('SELECT * FROM `employes` WHERE `id` = ?');
        $row->execute([$newId]);
        sendJson(['ok' => true, 'data' => decodeEmployeeRow($row->fetch() ?: ['id' => $newId])], 201);
    }

    if ($route === '/employes/bulk-delete' && $method === 'POST') {
        requireAuth(['admin', 'planificateur']);
        $b = getRequestBody();
        $badges = array_values(array_unique(array_filter(array_map('strval', $b['badges'] ?? []))));
        $ids = array_values(array_unique(array_filter(array_map('intval', $b['ids'] ?? []), fn($v) => $v > 0)));
        $deleted = 0;
        if (!empty($badges)) {
            $ph = implode(',', array_fill(0, count($badges), '?'));
            $st = $pdo->prepare("DELETE FROM `employes` WHERE `matricule` IN ($ph)");
            $st->execute($badges);
            $deleted += $st->rowCount();
        }
        if (!empty($ids)) {
            $ph = implode(',', array_fill(0, count($ids), '?'));
            $st = $pdo->prepare("DELETE FROM `employes` WHERE `id` IN ($ph)");
            $st->execute($ids);
            $deleted += $st->rowCount();
        }
        sendJson(['ok' => true, 'count' => $deleted]);
    }

    if ($route === '/employes/batch-upsert' && $method === 'POST') {
        requireAuth(['admin', 'planificateur']);
        $b = getRequestBody();
        $items = $b['items'] ?? [];
        if (!is_array($items)) {
            sendError('Tableau items requis.', 400);
        }
        $inserted = 0;
        $updated = 0;
        $pdo->beginTransaction();
        try {
            $findStmt = $pdo->prepare('SELECT `id` FROM `employes` WHERE `matricule` = ? LIMIT 1');
            $insStmt = $pdo->prepare(
                'INSERT INTO `employes`
                 (`matricule`, `nom`, `prenom`, `adresse`, `latitude`, `longitude`, `telephone`, `service`, `statut`,
                  `annee_naissance`, `wilaya`, `daira`, `commune`, `region`, `precision_m`, `mode_ramassage`, `repere_id`,
                  `bus_habituel`, `gps_source`, `source_localisation`, `gps_niveau`, `gps_revalidation_requise`,
                  `gps_revalide_le`, `gps_revalide_par`, `consentement`, `version`, `created_at`, `updated_at`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, UTC_TIMESTAMP(), UTC_TIMESTAMP())'
            );
            $updStmt = $pdo->prepare(
                'UPDATE `employes`
                 SET `nom` = ?, `prenom` = ?, `adresse` = ?, `latitude` = ?, `longitude` = ?, `telephone` = ?,
                     `service` = ?, `statut` = ?, `annee_naissance` = COALESCE(?, `annee_naissance`),
                     `wilaya` = ?, `daira` = ?, `commune` = ?, `region` = ?,
                     `precision_m` = ?, `mode_ramassage` = ?, `repere_id` = ?, `bus_habituel` = ?,
                     `gps_source` = ?, `source_localisation` = ?, `gps_niveau` = ?,
                     `gps_revalidation_requise` = ?, `gps_revalide_le` = ?, `gps_revalide_par` = ?,
                     `consentement` = ?, `version` = `version` + 1, `updated_at` = UTC_TIMESTAMP()
                 WHERE `id` = ?'
            );
            foreach ($items as $item) {
                $mat = trim((string)($item['matricule'] ?? ''));
                if ($mat === '') {
                    continue;
                }
                $findStmt->execute([$mat]);
                $existingId = $findStmt->fetchColumn();
                $params = [
                    (string)($item['nom'] ?? 'Collaborateur'),
                    $item['prenom'] ?? '',
                    $item['adresse'] ?? null,
                    isset($item['latitude']) && $item['latitude'] !== null && $item['latitude'] !== '' && is_numeric($item['latitude']) ? round((float)$item['latitude'], 6) : null,
                    isset($item['longitude']) && $item['longitude'] !== null && $item['longitude'] !== '' && is_numeric($item['longitude']) ? round((float)$item['longitude'], 6) : null,
                    isset($item['telephone']) && $item['telephone'] !== '' ? $item['telephone'] : null,
                    (string)($item['service'] ?? 'G1'),
                    (string)($item['statut'] ?? 'Actif'),
                    isset($item['annee_naissance']) && $item['annee_naissance'] !== null && $item['annee_naissance'] !== '' && is_numeric($item['annee_naissance']) ? (int)$item['annee_naissance'] : null,
                    $item['wilaya'] ?? 'Oran',
                    $item['daira'] ?? null,
                    $item['commune'] ?? null,
                    $item['region'] ?? 'Oran Est',
                    isset($item['precision_m']) && $item['precision_m'] !== null && $item['precision_m'] !== '' && is_numeric($item['precision_m']) ? (float)$item['precision_m'] : 15.0,
                    (string)($item['mode_ramassage'] ?? 'repere'),
                    $item['repere_id'] ?? null,
                    $item['bus_habituel'] ?? null,
                    (string)($item['gps_source'] ?? 'import'),
                    (string)($item['source_localisation'] ?? 'Dossier'),
                    (string)($item['gps_niveau'] ?? 'aucun'),
                    !empty($item['gps_revalidation_requise']) ? 1 : 0,
                    toMysqlDatetime($item['gps_revalide_le'] ?? null),
                    $item['gps_revalide_par'] ?? null,
                    isset($item['consentement']) ? ($item['consentement'] ? 1 : 0) : 1,
                ];
                if ($existingId) {
                    $updStmt->execute(array_merge($params, [(int)$existingId]));
                    $updated++;
                } else {
                    $insStmt->execute(array_merge([$mat], $params));
                    $inserted++;
                }
            }
            $pdo->commit();
            sendJson(['ok' => true, 'inserted' => $inserted, 'updated' => $updated]);
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            error_log('[TransportOptim API employes/batch] ' . $e->getMessage());
            sendError('Erreur lors de l’enregistrement groupé des employés.', 500);
        }
    }

    if ($route === '/employes/batch-gps' && $method === 'POST') {
        requireAuth(['admin', 'planificateur']);
        $items = getRequestBody()['items'] ?? [];
        $updated = 0;
        $st = $pdo->prepare(
            'UPDATE `employes`
             SET `latitude` = ?, `longitude` = ?, `commune` = COALESCE(?, `commune`),
                 `daira` = COALESCE(?, `daira`), `wilaya` = COALESCE(?, `wilaya`),
                 `region` = COALESCE(?, `region`), `adresse` = COALESCE(?, `adresse`),
                 `precision_m` = COALESCE(?, `precision_m`), `gps_source` = COALESCE(?, `gps_source`),
                 `source_localisation` = COALESCE(?, `source_localisation`),
                 `gps_niveau` = COALESCE(?, `gps_niveau`),
                 `gps_revalidation_requise` = COALESCE(?, `gps_revalidation_requise`),
                 `version` = `version` + 1, `updated_at` = UTC_TIMESTAMP()
             WHERE `matricule` = ?'
        );
        foreach ($items as $it) {
            $mat = trim((string)($it['matricule'] ?? ''));
            if ($mat === '') continue;
            $st->execute([
                isset($it['latitude']) && $it['latitude'] !== '' && is_numeric($it['latitude']) ? round((float)$it['latitude'], 6) : null,
                isset($it['longitude']) && $it['longitude'] !== '' && is_numeric($it['longitude']) ? round((float)$it['longitude'], 6) : null,
                $it['commune'] ?? null,
                $it['daira'] ?? null,
                $it['wilaya'] ?? null,
                $it['region'] ?? null,
                $it['adresse'] ?? null,
                isset($it['precision_m']) && $it['precision_m'] !== '' && is_numeric($it['precision_m']) ? (float)$it['precision_m'] : null,
                $it['gps_source'] ?? null,
                $it['source_localisation'] ?? null,
                $it['gps_niveau'] ?? null,
                array_key_exists('gps_revalidation_requise', $it) ? ($it['gps_revalidation_requise'] ? 1 : 0) : null,
                $mat,
            ]);
            $updated += $st->rowCount();
        }
        sendJson(['ok' => true, 'updatedCount' => $updated]);
    }

    if ($route === '/employes/detach-reperes' && $method === 'POST') {
        requireAuth(['admin', 'planificateur']);
        $repereIds = array_values(array_filter(array_map('strval', getRequestBody()['repereIds'] ?? [])));
        if (empty($repereIds)) {
            sendJson(['ok' => true, 'count' => 0]);
        }
        $ph = implode(',', array_fill(0, count($repereIds), '?'));
        $st = $pdo->prepare("UPDATE `employes` SET `repere_id` = NULL, `updated_at` = UTC_TIMESTAMP() WHERE `repere_id` IN ($ph)");
        $st->execute($repereIds);
        sendJson(['ok' => true, 'count' => $st->rowCount()]);
    }

    if ($route === '/employes/cleanup' && $method === 'POST') {
        requireAuth(['admin']);
        $st1 = $pdo->prepare("DELETE FROM `employes` WHERE `matricule` = 'EMP-1005' OR `nom` IS NULL OR TRIM(`nom`) = '' OR `nom` = 'Nom manquant'");
        $st1->execute();
        sendJson(['ok' => true, 'deletedCount' => $st1->rowCount()]);
    }

    if (($segments[0] ?? '') === 'employes' && count($segments) === 2 && !in_array($segments[1], ['localities', 'find', 'bulk-delete', 'batch-upsert', 'batch-gps', 'detach-reperes', 'cleanup'], true)) {
        $key = urldecode($segments[1]);
        if ($method === 'PUT' || $method === 'PATCH') {
            requireAuth(['admin', 'planificateur']);
            $b = getRequestBody();
            $allowedCols = [
                'nom', 'prenom', 'adresse', 'latitude', 'longitude', 'telephone', 'service', 'statut',
                'annee_naissance', 'wilaya', 'daira', 'commune', 'region', 'precision_m', 'mode_ramassage',
                'repere_id', 'bus_habituel', 'gps_source', 'source_localisation', 'gps_niveau',
                'gps_revalidation_requise', 'gps_revalide_le', 'gps_revalide_par', 'consentement',
            ];
            $sets = [];
            $params = [];
            foreach ($allowedCols as $col) {
                if (array_key_exists($col, $b)) {
                    $sets[] = "`$col` = ?";
                    $val = $b[$col];
                    if ($col === 'latitude' || $col === 'longitude') {
                        $params[] = ($val !== null && $val !== '' && is_numeric($val)) ? round((float)$val, 6) : null;
                    } elseif ($col === 'gps_revalidation_requise' || $col === 'consentement') {
                        $params[] = $val === null ? null : ($val ? 1 : 0);
                    } elseif ($col === 'gps_revalide_le') {
                        $params[] = toMysqlDatetime($val);
                    } elseif ($col === 'annee_naissance') {
                        $params[] = ($val !== null && $val !== '' && is_numeric($val)) ? (int)$val : null;
                    } elseif ($col === 'precision_m') {
                        $params[] = ($val !== null && $val !== '' && is_numeric($val)) ? (float)$val : null;
                    } else {
                        $params[] = $val;
                    }
                }
            }
            if (empty($sets)) {
                sendError('Aucun champ valide à mettre à jour.', 400);
            }
            $sets[] = '`version` = `version` + 1';
            $sets[] = '`updated_at` = UTC_TIMESTAMP()';
            $sql = 'UPDATE `employes` SET ' . implode(', ', $sets) . ' WHERE `matricule` = ?';
            $params[] = $key;
            $st = $pdo->prepare($sql);
            $st->execute($params);

            $fetch = $pdo->prepare('SELECT * FROM `employes` WHERE `matricule` = ? LIMIT 1');
            $fetch->execute([$key]);
            $row = $fetch->fetch();
            if (!$row) {
                sendJson(['ok' => true, 'data' => null, 'notFound' => true]);
            }
            sendJson(['ok' => true, 'data' => decodeEmployeeRow($row)]);
        }

        if ($method === 'DELETE') {
            requireAuth(['admin', 'planificateur']);
            $idParam = isset($_GET['id']) ? (int)$_GET['id'] : 0;
            if ($idParam > 0) {
                $st = $pdo->prepare('DELETE FROM `employes` WHERE `matricule` = ? OR `id` = ?');
                $st->execute([$key, $idParam]);
            } else {
                $st = $pdo->prepare('DELETE FROM `employes` WHERE `matricule` = ?');
                $st->execute([$key]);
            }
            sendJson(['ok' => true, 'deleted' => $st->rowCount()]);
        }
    }

    // -------------------------------------------------------------------------
    // MODULE : POINTS DE RAMASSAGE (/api/points-ramassage*)
    // -------------------------------------------------------------------------
    if ($route === '/points-ramassage' && $method === 'GET') {
        requireAuth();
        $stmt = $pdo->query('SELECT * FROM `points_ramassage` ORDER BY `id` ASC');
        sendJson(['ok' => true, 'data' => array_map('decodeRepereRow', $stmt->fetchAll())]);
    }

    if ($route === '/points-ramassage/snapshot' && $method === 'GET') {
        requireAuth();
        $idParam = isset($_GET['id']) ? (int)$_GET['id'] : 0;
        $nom = trim((string)($_GET['nom'] ?? ''));
        if ($idParam > 0) {
            $st = $pdo->prepare('SELECT * FROM `points_ramassage` WHERE `id` = ? LIMIT 1');
            $st->execute([$idParam]);
            $r = $st->fetch();
            sendJson(['ok' => true, 'data' => $r ? decodeRepereRow($r) : null]);
        }
        if ($nom !== '') {
            $st = $pdo->prepare('SELECT * FROM `points_ramassage` WHERE `nom` = ? LIMIT 1');
            $st->execute([$nom]);
            $r = $st->fetch();
            sendJson(['ok' => true, 'data' => $r ? decodeRepereRow($r) : null]);
        }
        sendJson(['ok' => true, 'data' => null]);
    }

    if ($route === '/points-ramassage' && $method === 'POST') {
        requireAuth(['admin', 'planificateur']);
        $b = getRequestBody();
        $st = $pdo->prepare(
            'INSERT INTO `points_ramassage`
             (`nom`, `latitude`, `longitude`, `adresse`, `wilaya`, `daira`, `commune`, `region`,
              `rayon_marche_m`, `type`, `capacite`, `voie_securisee`, `verrouille`, `actif`,
              `origine`, `statut`, `localisation_auto`, `est_permanent`, `est_depart_circuit`, `version`, `created_at`, `updated_at`)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, UTC_TIMESTAMP(), UTC_TIMESTAMP())'
        );
        $st->execute([
            (string)($b['nom'] ?? 'Point de ramassage'),
            round((float)($b['latitude'] ?? 0), 6),
            round((float)($b['longitude'] ?? 0), 6),
            $b['adresse'] ?? null,
            (string)($b['wilaya'] ?? 'Oran'),
            $b['daira'] ?? null,
            $b['commune'] ?? null,
            (string)($b['region'] ?? 'Oran Est'),
            (int)($b['rayon_marche_m'] ?? 700),
            (string)($b['type'] ?? 'arret_bus'),
            (int)($b['capacite'] ?? 50),
            isset($b['voie_securisee']) ? ($b['voie_securisee'] ? 1 : 0) : 1,
            !empty($b['verrouille']) ? 1 : 0,
            isset($b['actif']) ? ($b['actif'] ? 1 : 0) : 1,
            (string)($b['origine'] ?? 'manuel'),
            (string)($b['statut'] ?? 'valide'),
            !empty($b['localisation_auto']) ? 1 : 0,
            isset($b['est_permanent']) ? ($b['est_permanent'] ? 1 : 0) : 1,
            !empty($b['est_depart_circuit']) ? 1 : 0,
        ]);
        $newId = (int)$pdo->lastInsertId();
        $row = $pdo->prepare('SELECT * FROM `points_ramassage` WHERE `id` = ?');
        $row->execute([$newId]);
        sendJson(['ok' => true, 'data' => decodeRepereRow($row->fetch() ?: ['id' => $newId, 'latitude' => 0, 'longitude' => 0])], 201);
    }

    if ($route === '/points-ramassage/batch-upsert' && $method === 'POST') {
        requireAuth(['admin', 'planificateur']);
        $items = getRequestBody()['items'] ?? [];
        $inserted = 0;
        $updated = 0;
        $pdo->beginTransaction();
        try {
            $findById = $pdo->prepare('SELECT `id` FROM `points_ramassage` WHERE `id` = ? LIMIT 1');
            $findByNom = $pdo->prepare('SELECT `id` FROM `points_ramassage` WHERE `nom` = ? LIMIT 1');
            $ins = $pdo->prepare(
                'INSERT INTO `points_ramassage`
                 (`nom`, `latitude`, `longitude`, `adresse`, `wilaya`, `daira`, `commune`, `region`,
                  `rayon_marche_m`, `type`, `capacite`, `voie_securisee`, `verrouille`, `actif`,
                  `origine`, `statut`, `localisation_auto`, `est_permanent`, `est_depart_circuit`, `version`, `created_at`, `updated_at`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, UTC_TIMESTAMP(), UTC_TIMESTAMP())'
            );
            $upd = $pdo->prepare(
                'UPDATE `points_ramassage`
                 SET `nom` = ?, `latitude` = ?, `longitude` = ?, `adresse` = ?, `wilaya` = ?, `daira` = ?, `commune` = ?, `region` = ?,
                     `rayon_marche_m` = ?, `type` = ?, `capacite` = ?, `voie_securisee` = ?, `verrouille` = ?, `actif` = ?,
                     `origine` = ?, `statut` = ?, `localisation_auto` = ?, `est_permanent` = ?, `est_depart_circuit` = ?,
                     `version` = `version` + 1, `updated_at` = UTC_TIMESTAMP()
                 WHERE `id` = ?'
            );
            foreach ($items as $it) {
                $existingId = null;
                if (!empty($it['id']) && (int)$it['id'] > 0) {
                    $findById->execute([(int)$it['id']]);
                    $existingId = $findById->fetchColumn() ?: null;
                }
                if (!$existingId && !empty($it['nom'])) {
                    $findByNom->execute([(string)$it['nom']]);
                    $existingId = $findByNom->fetchColumn() ?: null;
                }
                $params = [
                    (string)($it['nom'] ?? 'Repère'),
                    round((float)($it['latitude'] ?? 0), 6),
                    round((float)($it['longitude'] ?? 0), 6),
                    $it['adresse'] ?? null,
                    (string)($it['wilaya'] ?? 'Oran'),
                    $it['daira'] ?? null,
                    $it['commune'] ?? null,
                    (string)($it['region'] ?? 'Oran Est'),
                    (int)($it['rayon_marche_m'] ?? 700),
                    (string)($it['type'] ?? 'arret_bus'),
                    (int)($it['capacite'] ?? 50),
                    isset($it['voie_securisee']) ? ($it['voie_securisee'] ? 1 : 0) : 1,
                    !empty($it['verrouille']) ? 1 : 0,
                    isset($it['actif']) ? ($it['actif'] ? 1 : 0) : 1,
                    (string)($it['origine'] ?? 'manuel'),
                    (string)($it['statut'] ?? 'valide'),
                    !empty($it['localisation_auto']) ? 1 : 0,
                    isset($it['est_permanent']) ? ($it['est_permanent'] ? 1 : 0) : 1,
                    !empty($it['est_depart_circuit']) ? 1 : 0,
                ];
                if ($existingId) {
                    $upd->execute(array_merge($params, [(int)$existingId]));
                    $updated++;
                } else {
                    $ins->execute($params);
                    $inserted++;
                }
            }
            $pdo->commit();
            sendJson(['ok' => true, 'inserted' => $inserted, 'updated' => $updated]);
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            error_log('[TransportOptim API points-ramassage/batch] ' . $e->getMessage());
            sendError('Erreur lors de l’enregistrement groupé des points de ramassage.', 500);
        }
    }

    if (($segments[0] ?? '') === 'points-ramassage' && count($segments) === 2 && !in_array($segments[1], ['batch-upsert', 'snapshot'], true)) {
        $idOrNom = urldecode($segments[1]);
        if ($method === 'PUT' || $method === 'PATCH') {
            requireAuth(['admin', 'planificateur']);
            $b = getRequestBody();
            $whereCol = ctype_digit($idOrNom) ? 'id' : 'nom';
            $whereVal = ctype_digit($idOrNom) ? (int)$idOrNom : $idOrNom;
            $st = $pdo->prepare(
                "UPDATE `points_ramassage`
                 SET `nom` = ?, `latitude` = ?, `longitude` = ?, `adresse` = ?, `wilaya` = ?, `daira` = ?, `commune` = ?, `region` = ?,
                     `rayon_marche_m` = ?, `type` = ?, `capacite` = ?, `voie_securisee` = ?, `verrouille` = ?, `actif` = ?,
                     `origine` = ?, `statut` = ?, `localisation_auto` = ?, `est_permanent` = ?, `est_depart_circuit` = ?,
                     `version` = `version` + 1, `updated_at` = UTC_TIMESTAMP()
                 WHERE `$whereCol` = ?"
            );
            $st->execute([
                (string)($b['nom'] ?? $idOrNom),
                round((float)($b['latitude'] ?? 0), 6),
                round((float)($b['longitude'] ?? 0), 6),
                $b['adresse'] ?? null,
                (string)($b['wilaya'] ?? 'Oran'),
                $b['daira'] ?? null,
                $b['commune'] ?? null,
                (string)($b['region'] ?? 'Oran Est'),
                (int)($b['rayon_marche_m'] ?? 700),
                (string)($b['type'] ?? 'arret_bus'),
                (int)($b['capacite'] ?? 50),
                isset($b['voie_securisee']) ? ($b['voie_securisee'] ? 1 : 0) : 1,
                !empty($b['verrouille']) ? 1 : 0,
                isset($b['actif']) ? ($b['actif'] ? 1 : 0) : 1,
                (string)($b['origine'] ?? 'manuel'),
                (string)($b['statut'] ?? 'valide'),
                !empty($b['localisation_auto']) ? 1 : 0,
                isset($b['est_permanent']) ? ($b['est_permanent'] ? 1 : 0) : 1,
                !empty($b['est_depart_circuit']) ? 1 : 0,
                $whereVal,
            ]);
            if ($st->rowCount() === 0) {
                sendJson(['ok' => true, 'data' => null, 'notFound' => true]);
            }
            $rowStmt = $pdo->prepare("SELECT * FROM `points_ramassage` WHERE `$whereCol` = ? LIMIT 1");
            $rowStmt->execute([$whereVal]);
            $row = $rowStmt->fetch();
            sendJson(['ok' => true, 'data' => $row ? decodeRepereRow($row) : null]);
        }

        if ($method === 'DELETE') {
            requireAuth(['admin', 'planificateur']);
            $nom = isset($_GET['nom']) ? trim((string)$_GET['nom']) : '';
            if (ctype_digit($idOrNom)) {
                $st = $pdo->prepare('DELETE FROM `points_ramassage` WHERE `id` = ?');
                $st->execute([(int)$idOrNom]);
            } elseif ($nom !== '') {
                $st = $pdo->prepare('DELETE FROM `points_ramassage` WHERE `nom` = ?');
                $st->execute([$nom]);
            } else {
                $st = $pdo->prepare('DELETE FROM `points_ramassage` WHERE `nom` = ?');
                $st->execute([$idOrNom]);
            }
            sendJson(['ok' => true, 'deleted' => $st->rowCount()]);
        }
    }

    // -------------------------------------------------------------------------
    // MODULE : VÉHICULES (/api/vehicules*)
    // -------------------------------------------------------------------------
    if ($route === '/vehicules' && $method === 'GET') {
        requireAuth();
        $st = $pdo->query('SELECT * FROM `vehicules` ORDER BY `capacite` DESC, `nom` ASC');
        sendJson(['ok' => true, 'data' => $st->fetchAll()]);
    }

    if ($route === '/vehicules/sync' && $method === 'POST') {
        requireAuth(['admin', 'planificateur']);
        $b = getRequestBody();
        $items = is_array($b['items'] ?? null) ? $b['items'] : [];
        $append = !empty($b['append']);
        $prune = array_key_exists('prune', $b) ? (bool)$b['prune'] : !$append;
        $pruneBefore = toMysqlDatetime($b['pruneBefore'] ?? null);
        $serverStartedAt = (string)($pdo->query('SELECT UTC_TIMESTAMP()')->fetchColumn() ?: gmdate('Y-m-d H:i:s'));
        $pdo->beginTransaction();
        try {
            $keepIds = [];
            $upsert = $pdo->prepare(
                'INSERT INTO `vehicules`
                 (`id`, `numero_bus`, `nom`, `type`, `capacite`, `nombre_disponible`, `couleur`, `immatriculation`, `statut`, `prestataire`, `cout_km_dzd`, `cout_fixe_jour_dzd`, `updated_at`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())
                 ON DUPLICATE KEY UPDATE
                   `numero_bus` = VALUES(`numero_bus`), `nom` = VALUES(`nom`), `type` = VALUES(`type`),
                   `capacite` = VALUES(`capacite`), `nombre_disponible` = VALUES(`nombre_disponible`),
                   `couleur` = VALUES(`couleur`), `immatriculation` = VALUES(`immatriculation`),
                   `statut` = VALUES(`statut`), `prestataire` = VALUES(`prestataire`),
                   `cout_km_dzd` = VALUES(`cout_km_dzd`), `cout_fixe_jour_dzd` = VALUES(`cout_fixe_jour_dzd`),
                   `updated_at` = UTC_TIMESTAMP()'
            );
            foreach ($items as $v) {
                $id = trim((string)($v['id'] ?? ''));
                if ($id === '') continue;
                $keepIds[] = $id;
                $upsert->execute([
                    $id,
                    (string)($v['numero_bus'] ?? $id),
                    (string)($v['nom'] ?? $id),
                    (string)($v['type'] ?? 'bus_29'),
                    (int)($v['capacite'] ?? 29),
                    (int)($v['nombre_disponible'] ?? 1),
                    (string)($v['couleur'] ?? '#2563EB'),
                    $v['immatriculation'] ?? null,
                    (string)($v['statut'] ?? 'disponible'),
                    (string)($v['prestataire'] ?? 'Transport Tosyali Interne'),
                    isset($v['cout_km_dzd']) && $v['cout_km_dzd'] !== '' && is_numeric($v['cout_km_dzd']) ? (float)$v['cout_km_dzd'] : 85.0,
                    isset($v['cout_fixe_jour_dzd']) && $v['cout_fixe_jour_dzd'] !== '' && is_numeric($v['cout_fixe_jour_dzd']) ? (float)$v['cout_fixe_jour_dzd'] : 2000.0,
                ]);
            }
            if ($pruneBefore !== null) {
                $del = $pdo->prepare('DELETE FROM `vehicules` WHERE `updated_at` < ?');
                $del->execute([$pruneBefore]);
            } elseif ($prune && !$append && !empty($keepIds)) {
                $ph = implode(',', array_fill(0, count($keepIds), '?'));
                $del = $pdo->prepare("DELETE FROM `vehicules` WHERE `id` NOT IN ($ph)");
                $del->execute($keepIds);
            }
            $pdo->commit();
            sendJson(['ok' => true, 'count' => count($keepIds), 'startedAt' => $serverStartedAt]);
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            error_log('[TransportOptim API vehicules/sync] ' . $e->getMessage());
            sendError('Erreur lors de la synchronisation des véhicules.', 500);
        }
    }

    // -------------------------------------------------------------------------
    // MODULE : UTILISATEURS (/api/utilisateurs*)
    // -------------------------------------------------------------------------
    if ($route === '/utilisateurs' && $method === 'GET') {
        requireAuth(['admin']);
        $st = $pdo->query('SELECT * FROM `utilisateurs` ORDER BY `id` ASC');
        sendJson(['ok' => true, 'data' => array_map('sanitizeUserRow', $st->fetchAll())]);
    }

    if ($route === '/utilisateurs' && $method === 'POST') {
        requireAuth(['admin']);
        $b = getRequestBody();
        $email = strtolower(trim((string)($b['email'] ?? '')));
        if ($email === '') {
            sendError('E-mail requis.', 400);
        }
        $pwdHash = hashIfProvided($b['password'] ?? $b['mot_de_passe_hash'] ?? null);

        $existing = $pdo->prepare('SELECT `id` FROM `utilisateurs` WHERE LOWER(`email`) = ? LIMIT 1');
        $existing->execute([$email]);
        $existingId = $existing->fetchColumn();

        if ($existingId) {
            $sets = ['`nom` = ?', '`telephone` = ?', '`role` = ?', '`service` = ?', '`statut` = ?'];
            $params = [
                (string)($b['nom'] ?? $email),
                $b['telephone'] ?? null,
                (string)($b['role'] ?? 'lecteur'),
                (string)($b['service'] ?? 'Exploitation'),
                (string)($b['statut'] ?? 'actif'),
            ];
            if ($pwdHash !== null && $pwdHash !== '') {
                $sets[] = '`mot_de_passe_hash` = ?';
                $params[] = $pwdHash;
            }
            $params[] = (int)$existingId;
            $pdo->prepare('UPDATE `utilisateurs` SET ' . implode(', ', $sets) . ' WHERE `id` = ?')->execute($params);
            $newId = (int)$existingId;
        } else {
            $st = $pdo->prepare(
                'INSERT INTO `utilisateurs` (`nom`, `email`, `telephone`, `role`, `service`, `statut`, `mot_de_passe_hash`, `created_at`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())'
            );
            $st->execute([
                (string)($b['nom'] ?? $email),
                $email,
                $b['telephone'] ?? null,
                (string)($b['role'] ?? 'lecteur'),
                (string)($b['service'] ?? 'Exploitation'),
                (string)($b['statut'] ?? 'actif'),
                $pwdHash,
            ]);
            $newId = (int)$pdo->lastInsertId();
        }

        $fetch = $pdo->prepare('SELECT * FROM `utilisateurs` WHERE `id` = ?');
        $fetch->execute([$newId]);
        sendJson(['ok' => true, 'data' => sanitizeUserRow($fetch->fetch() ?: ['id' => $newId, 'email' => $email, 'nom' => $b['nom'] ?? $email, 'role' => $b['role'] ?? 'lecteur'])], 201);
    }

    if ($route === '/utilisateurs/last-access' && $method === 'POST') {
        $claims = requireAuth();
        $email = strtolower(trim((string)($claims['email'] ?? '')));
        if ($email !== '') {
            $pdo->prepare('UPDATE `utilisateurs` SET `dernier_acces` = UTC_TIMESTAMP() WHERE LOWER(`email`) = ?')->execute([$email]);
        }
        sendJson(['ok' => true]);
    }

    if (($segments[0] ?? '') === 'utilisateurs' && count($segments) === 2 && $segments[1] !== 'last-access') {
        $email = strtolower(urldecode($segments[1]));
        if ($method === 'PUT' || $method === 'PATCH') {
            requireAuth(['admin']);
            $b = getRequestBody();
            $sets = ['`nom` = ?', '`telephone` = ?', '`role` = ?', '`service` = ?', '`statut` = ?'];
            $params = [
                (string)($b['nom'] ?? $email),
                $b['telephone'] ?? null,
                (string)($b['role'] ?? 'lecteur'),
                (string)($b['service'] ?? 'Exploitation'),
                (string)($b['statut'] ?? 'actif'),
            ];
            if (!empty($b['password']) || !empty($b['mot_de_passe_hash'])) {
                $sets[] = '`mot_de_passe_hash` = ?';
                $params[] = hashIfProvided((string)($b['password'] ?? $b['mot_de_passe_hash']));
            }
            $params[] = $email;
            $pdo->prepare('UPDATE `utilisateurs` SET ' . implode(', ', $sets) . ' WHERE LOWER(`email`) = ?')->execute($params);
            sendJson(['ok' => true, 'passwordSavedRemote' => !empty($b['password']) || !empty($b['mot_de_passe_hash'])]);
        }
        if ($method === 'DELETE') {
            requireAuth(['admin']);
            $pdo->prepare('DELETE FROM `utilisateurs` WHERE LOWER(`email`) = ?')->execute([$email]);
            sendJson(['ok' => true]);
        }
    }

    // -------------------------------------------------------------------------
    // MODULE : SCÉNARIOS D'OPTIMISATION, LIGNES OPTIMISÉES & NON RAMASSÉS
    // -------------------------------------------------------------------------
    if ($route === '/scenarios' && $method === 'GET') {
        requireAuth();
        $scenariosRaw = $pdo->query('SELECT * FROM `scenarios_optimisation` ORDER BY `modifie_le` DESC')->fetchAll();
        $lignesRaw = $pdo->query('SELECT * FROM `lignes_optimisees` ORDER BY `numero` ASC')->fetchAll();
        $nrRaw = $pdo->query('SELECT * FROM `non_ramasses` ORDER BY `id` ASC')->fetchAll();
        sendJson([
            'ok'                => true,
            'scenarios'         => array_map('decodeScenarioRow', $scenariosRaw),
            'lignes_optimisees' => array_map('decodeLigneOptRow', $lignesRaw),
            'non_ramasses'      => array_map('decodeNonRamasseRow', $nrRaw),
        ]);
    }

    if (($segments[0] ?? '') === 'scenarios' && count($segments) === 2) {
        $scenarioId = urldecode($segments[1]);
        if ($method === 'GET') {
            requireAuth();
            $st = $pdo->prepare('SELECT * FROM `scenarios_optimisation` WHERE `id` = ? LIMIT 1');
            $st->execute([$scenarioId]);
            $row = $st->fetch();
            sendJson(['ok' => true, 'data' => $row ? decodeScenarioRow($row) : null]);
        }
        if ($method === 'DELETE') {
            requireAuth(['admin', 'planificateur']);
            $pdo->prepare('DELETE FROM `scenarios_optimisation` WHERE `id` = ?')->execute([$scenarioId]);
            sendJson(['ok' => true]);
        }
    }

    if (($segments[0] ?? '') === 'scenarios' && count($segments) === 3 && $method === 'POST') {
        $scenarioId = urldecode($segments[1]);
        $sub = $segments[2];
        if ($sub === 'lignes') {
            requireAuth(['admin', 'planificateur']);
            $b = getRequestBody();
            $items = is_array($b['items'] ?? null) ? $b['items'] : [];
            $append = !empty($b['append']);
            if ($scenarioId === '') {
                sendError('Identifiant de scénario requis.', 400);
            }
            $pdo->beginTransaction();
            try {
                if (!$append) {
                    $pdo->prepare('DELETE FROM `lignes_optimisees` WHERE `scenario_id` = ?')->execute([$scenarioId]);
                }
                if (!empty($items)) {
                    $insL = $pdo->prepare(
                        'INSERT INTO `lignes_optimisees`
                         (`id`, `scenario_id`, `shift`, `numero`, `nom`, `vehicule_id`, `nom_vehicule`, `type_vehicule`,
                          `capacite_max`, `sens`, `heure_depart`, `heure_arrivee_site`, `passagers_total`, `couleur_trace`,
                          `arrets`, `polyline_coords`, `distance_km`, `duree_min`, `taux_remplissage`, `cout_dzd`, `metadata`)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
                    );
                    foreach ($items as $l) {
                        $insL->execute([
                            (string)$l['id'],
                            $scenarioId,
                            (string)($l['shift'] ?? 'JOUR'),
                            (int)($l['numero'] ?? 1),
                            $l['nom'] ?? null,
                            $l['vehicule_id'] ?? null,
                            $l['nom_vehicule'] ?? null,
                            $l['type_vehicule'] ?? null,
                            (int)($l['capacite_max'] ?? 29),
                            (string)($l['sens'] ?? 'aller'),
                            $l['heure_depart'] ?? null,
                            $l['heure_arrivee_site'] ?? null,
                            (int)($l['passagers_total'] ?? 0),
                            $l['couleur_trace'] ?? null,
                            toJsonString($l['arrets'] ?? [], '[]'),
                            toJsonString($l['polyline_coords'] ?? [], '[]'),
                            (float)($l['distance_km'] ?? 0),
                            (int)($l['duree_min'] ?? 0),
                            (float)($l['taux_remplissage'] ?? 0),
                            (float)($l['cout_dzd'] ?? 0),
                            toJsonString($l['metadata'] ?? [], '{}'),
                        ]);
                    }
                }
                $pdo->commit();
                sendJson(['ok' => true, 'count' => count($items)]);
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                error_log('[TransportOptim API scenarios/lignes] ' . $e->getMessage());
                sendError('Erreur lors de l’enregistrement des lignes du scénario.', 500);
            }
        }
        if ($sub === 'non-ramasses') {
            requireAuth(['admin', 'planificateur']);
            $b = getRequestBody();
            $items = is_array($b['items'] ?? null) ? $b['items'] : [];
            $append = !empty($b['append']);
            if ($scenarioId === '') {
                sendError('Identifiant de scénario requis.', 400);
            }
            $pdo->beginTransaction();
            try {
                if (!$append) {
                    $pdo->prepare('DELETE FROM `non_ramasses` WHERE `scenario_id` = ?')->execute([$scenarioId]);
                }
                if (!empty($items)) {
                    $insNR = $pdo->prepare(
                        'INSERT IGNORE INTO `non_ramasses`
                         (`id`, `scenario_id`, `employee_id`, `matricule`, `nom`, `groupe`, `shift`, `adresse`,
                          `commune`, `daira`, `wilaya`, `repere_id`, `motif`, `action_suggeree`, `gps`)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
                    );
                    foreach ($items as $nr) {
                        $insNR->execute([
                            (string)$nr['id'],
                            $scenarioId,
                            $nr['employee_id'] ?? null,
                            (string)($nr['matricule'] ?? ''),
                            $nr['nom'] ?? null,
                            $nr['groupe'] ?? null,
                            (string)($nr['shift'] ?? 'JOUR'),
                            $nr['adresse'] ?? null,
                            $nr['commune'] ?? null,
                            $nr['daira'] ?? null,
                            $nr['wilaya'] ?? null,
                            (string)($nr['repere_id'] ?? ''),
                            (string)($nr['motif'] ?? 'capacite'),
                            $nr['action_suggeree'] ?? null,
                            isset($nr['gps']) && $nr['gps'] !== null ? toJsonString($nr['gps'], 'null') : null,
                        ]);
                    }
                }
                $pdo->commit();
                sendJson(['ok' => true, 'count' => count($items)]);
            } catch (Throwable $e) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                error_log('[TransportOptim API scenarios/non-ramasses] ' . $e->getMessage());
                sendError('Erreur lors de l’enregistrement des non-ramassés du scénario.', 500);
            }
        }
    }

    if ($route === '/scenarios' && $method === 'POST') {
        requireAuth(['admin', 'planificateur']);
        $b = getRequestBody();
        $sc = $b['scenario'] ?? null;
        $lignes = is_array($b['lignes'] ?? null) ? $b['lignes'] : [];
        $nonRamasses = is_array($b['nonRamasses'] ?? null) ? $b['nonRamasses'] : [];
        $clearChildren = array_key_exists('clearChildren', $b) ? (bool)$b['clearChildren'] : true;
        if (!is_array($sc) || empty($sc['id'])) {
            sendError('Objet scenario avec id requis.', 400);
        }
        $pdo->beginTransaction();
        try {
            $pdo->prepare(
                'INSERT INTO `scenarios_optimisation`
                 (`id`, `nom`, `strategie`, `tranche`, `sens`, `date_application`, `statut`, `type_scenario`,
                  `import_planning_id`, `parametres`, `indicateurs`, `instantan_planning`, `version`, `cree_par`, `cree_le`, `modifie_le`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())
                 ON DUPLICATE KEY UPDATE
                   `nom` = VALUES(`nom`), `strategie` = VALUES(`strategie`), `tranche` = VALUES(`tranche`),
                   `sens` = VALUES(`sens`), `date_application` = VALUES(`date_application`), `statut` = VALUES(`statut`),
                   `type_scenario` = VALUES(`type_scenario`), `import_planning_id` = VALUES(`import_planning_id`),
                   `parametres` = VALUES(`parametres`), `indicateurs` = VALUES(`indicateurs`),
                   `instantan_planning` = VALUES(`instantan_planning`), `version` = VALUES(`version`),
                   `modifie_le` = UTC_TIMESTAMP()'
            )->execute([
                (string)$sc['id'],
                (string)($sc['nom'] ?? $sc['id']),
                (string)($sc['strategie'] ?? 'minimiser_bus'),
                (string)($sc['tranche'] ?? 'JOUR'),
                (string)($sc['sens'] ?? 'aller'),
                $sc['date_application'] ?? null,
                (string)($sc['statut'] ?? 'brouillon'),
                (string)($sc['type_scenario'] ?? 'standard'),
                $sc['import_planning_id'] ?? null,
                toJsonString($sc['parametres'] ?? [], '{}'),
                toJsonString($sc['indicateurs'] ?? [], '{}'),
                toJsonString($sc['instantan_planning'] ?? [], '{}'),
                (int)($sc['version'] ?? 1),
                $sc['cree_par'] ?? null,
                toMysqlDatetime($sc['cree_le'] ?? null) ?? gmdate('Y-m-d H:i:s'),
            ]);

            if ($clearChildren || !empty($lignes)) {
                $pdo->prepare('DELETE FROM `lignes_optimisees` WHERE `scenario_id` = ?')->execute([(string)$sc['id']]);
            }
            if (!empty($lignes)) {
                $insL = $pdo->prepare(
                    'INSERT INTO `lignes_optimisees`
                     (`id`, `scenario_id`, `shift`, `numero`, `nom`, `vehicule_id`, `nom_vehicule`, `type_vehicule`,
                      `capacite_max`, `sens`, `heure_depart`, `heure_arrivee_site`, `passagers_total`, `couleur_trace`,
                      `arrets`, `polyline_coords`, `distance_km`, `duree_min`, `taux_remplissage`, `cout_dzd`, `metadata`)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
                );
                foreach ($lignes as $l) {
                    $insL->execute([
                        (string)$l['id'],
                        (string)$sc['id'],
                        (string)($l['shift'] ?? 'JOUR'),
                        (int)($l['numero'] ?? 1),
                        $l['nom'] ?? null,
                        $l['vehicule_id'] ?? null,
                        $l['nom_vehicule'] ?? null,
                        $l['type_vehicule'] ?? null,
                        (int)($l['capacite_max'] ?? 29),
                        (string)($l['sens'] ?? 'aller'),
                        $l['heure_depart'] ?? null,
                        $l['heure_arrivee_site'] ?? null,
                        (int)($l['passagers_total'] ?? 0),
                        $l['couleur_trace'] ?? null,
                        toJsonString($l['arrets'] ?? [], '[]'),
                        toJsonString($l['polyline_coords'] ?? [], '[]'),
                        (float)($l['distance_km'] ?? 0),
                        (int)($l['duree_min'] ?? 0),
                        (float)($l['taux_remplissage'] ?? 0),
                        (float)($l['cout_dzd'] ?? 0),
                        toJsonString($l['metadata'] ?? [], '{}'),
                    ]);
                }
            }

            if ($clearChildren || !empty($nonRamasses)) {
                $pdo->prepare('DELETE FROM `non_ramasses` WHERE `scenario_id` = ?')->execute([(string)$sc['id']]);
            }
            if (!empty($nonRamasses)) {
                $insNR = $pdo->prepare(
                    'INSERT IGNORE INTO `non_ramasses`
                     (`id`, `scenario_id`, `employee_id`, `matricule`, `nom`, `groupe`, `shift`, `adresse`,
                      `commune`, `daira`, `wilaya`, `repere_id`, `motif`, `action_suggeree`, `gps`)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
                );
                foreach ($nonRamasses as $nr) {
                    $insNR->execute([
                        (string)$nr['id'],
                        (string)$sc['id'],
                        $nr['employee_id'] ?? null,
                        (string)($nr['matricule'] ?? ''),
                        $nr['nom'] ?? null,
                        $nr['groupe'] ?? null,
                        (string)($nr['shift'] ?? 'JOUR'),
                        $nr['adresse'] ?? null,
                        $nr['commune'] ?? null,
                        $nr['daira'] ?? null,
                        $nr['wilaya'] ?? null,
                        (string)($nr['repere_id'] ?? ''),
                        (string)($nr['motif'] ?? 'capacite'),
                        $nr['action_suggeree'] ?? null,
                        isset($nr['gps']) && $nr['gps'] !== null ? toJsonString($nr['gps'], 'null') : null,
                    ]);
                }
            }

            $pdo->commit();
            sendJson([
                'ok'                 => true,
                'version'            => (int)($sc['version'] ?? 1),
                'nonRamassesSaved'   => count($nonRamasses),
                'lignesSaved'        => count($lignes),
            ]);
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            error_log('[TransportOptim API scenarios/save] ' . $e->getMessage());
            sendError('Erreur lors de la sauvegarde du scénario.', 500);
        }
    }

    // -------------------------------------------------------------------------
    // MODULE : LIGNES MIROIR (/api/lignes*)
    // -------------------------------------------------------------------------
    if ($route === '/lignes' && $method === 'GET') {
        requireAuth();
        $st = $pdo->query('SELECT * FROM `lignes` ORDER BY `id` ASC');
        sendJson(['ok' => true, 'data' => $st->fetchAll()]);
    }

    if ($route === '/lignes/sync' && $method === 'POST') {
        requireAuth(['admin', 'planificateur']);
        $b = getRequestBody();
        $items = is_array($b['items'] ?? null) ? $b['items'] : [];
        $append = !empty($b['append']);
        $pdo->beginTransaction();
        try {
            if (!$append) {
                $pdo->exec('DELETE FROM `lignes`');
            }
            $ins = $pdo->prepare(
                'INSERT INTO `lignes` (`nom_ligne`, `distance_km`, `scenario_id`, `tranche`, `sens`, `duree_min`, `passagers_total`, `heure_depart`, `heure_arrivee`, `taux_remplissage_pct`)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            );
            foreach ($items as $it) {
                $ins->execute([
                    (string)($it['nom_ligne'] ?? 'Ligne'),
                    isset($it['distance_km']) && $it['distance_km'] !== '' && is_numeric($it['distance_km']) ? (float)$it['distance_km'] : null,
                    $it['scenario_id'] ?? null,
                    (string)($it['tranche'] ?? 'JOUR'),
                    (string)($it['sens'] ?? 'aller'),
                    isset($it['duree_min']) && $it['duree_min'] !== '' && is_numeric($it['duree_min']) ? (int)$it['duree_min'] : null,
                    isset($it['passagers_total']) && $it['passagers_total'] !== '' && is_numeric($it['passagers_total']) ? (int)$it['passagers_total'] : null,
                    isset($it['heure_depart']) && $it['heure_depart'] !== '' ? $it['heure_depart'] : null,
                    (string)($it['heure_arrivee'] ?? '07:45'),
                    isset($it['taux_remplissage_pct']) && $it['taux_remplissage_pct'] !== '' && is_numeric($it['taux_remplissage_pct']) ? (float)$it['taux_remplissage_pct'] : null,
                ]);
            }
            $pdo->commit();
            sendJson(['ok' => true, 'count' => count($items)]);
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            error_log('[TransportOptim API lignes/sync] ' . $e->getMessage());
            sendError('Erreur lors de la synchronisation des lignes.', 500);
        }
    }

    // -------------------------------------------------------------------------
    // MODULE : PROJECTIONS MENSUELLES (/api/projections*)
    // -------------------------------------------------------------------------
    if ($route === '/projections' && $method === 'GET') {
        requireAuth();
        $rows = $pdo->query('SELECT * FROM `projections_mensuelles` ORDER BY `mois` DESC, `cree_le` DESC')->fetchAll();
        foreach ($rows as &$r) {
            $r['parametres'] = decodeJsonColumn($r['parametres'] ?? null, []);
            $r['synthese'] = decodeJsonColumn($r['synthese'] ?? null, []);
            $r['detail_jours'] = decodeJsonColumn($r['detail_jours'] ?? null, []);
            $r['version'] = (int)($r['version'] ?? 1);
        }
        sendJson(['ok' => true, 'data' => $rows]);
    }

    if (($segments[0] ?? '') === 'projections' && count($segments) === 2 && $method === 'GET') {
        requireAuth();
        $st = $pdo->prepare('SELECT * FROM `projections_mensuelles` WHERE `id` = ? LIMIT 1');
        $st->execute([urldecode($segments[1])]);
        $r = $st->fetch();
        if ($r) {
            $r['parametres'] = decodeJsonColumn($r['parametres'] ?? null, []);
            $r['synthese'] = decodeJsonColumn($r['synthese'] ?? null, []);
            $r['detail_jours'] = decodeJsonColumn($r['detail_jours'] ?? null, []);
        }
        sendJson(['ok' => true, 'data' => $r ?: null]);
    }

    if ($route === '/projections' && $method === 'POST') {
        requireAuth(['admin', 'planificateur']);
        $b = getRequestBody();
        $id = (string)($b['id'] ?? ('proj-' . generateUuidV4()));
        $version = (int)($b['version'] ?? 1);
        $pdo->prepare(
            'INSERT INTO `projections_mensuelles`
             (`id`, `mois`, `scenario_source_id`, `parametres`, `synthese`, `detail_jours`, `version`, `cree_par`, `cree_le`, `modifie_le`)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())
             ON DUPLICATE KEY UPDATE
               `mois` = VALUES(`mois`), `scenario_source_id` = VALUES(`scenario_source_id`),
               `parametres` = VALUES(`parametres`), `synthese` = VALUES(`synthese`),
               `detail_jours` = VALUES(`detail_jours`), `version` = VALUES(`version`),
               `modifie_le` = UTC_TIMESTAMP()'
        )->execute([
            $id,
            (string)($b['mois'] ?? gmdate('Y-m')),
            $b['scenario_source_id'] ?? null,
            toJsonString($b['parametres'] ?? [], '{}'),
            toJsonString($b['synthese'] ?? [], '{}'),
            toJsonString($b['detail_jours'] ?? [], '[]'),
            $version,
            $b['cree_par'] ?? null,
        ]);
        sendJson(['ok' => true, 'id' => $id, 'version' => $version]);
    }

    // -------------------------------------------------------------------------
    // MODULE : ABSENCES (/api/absences*)
    // -------------------------------------------------------------------------
    if ($route === '/absences' && $method === 'GET') {
        requireAuth();
        $rows = $pdo->query('SELECT * FROM `planning_absences` ORDER BY `date_debut` DESC')->fetchAll();
        sendJson(['ok' => true, 'data' => $rows]);
    }

    if ($route === '/absences' && $method === 'POST') {
        requireAuth(['admin', 'planificateur']);
        $b = getRequestBody();
        $id = (string)($b['id'] ?? ('abs-' . generateUuidV4()));
        $pdo->prepare(
            'INSERT INTO `planning_absences` (`id`, `employee_id`, `matricule`, `date_debut`, `date_fin`, `motif`, `version`, `cree_par`, `cree_le`, `modifie_le`)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())
             ON DUPLICATE KEY UPDATE
               `date_debut` = VALUES(`date_debut`), `date_fin` = VALUES(`date_fin`),
               `motif` = VALUES(`motif`), `version` = `version` + 1, `modifie_le` = UTC_TIMESTAMP()'
        )->execute([
            $id,
            (string)($b['employee_id'] ?? ''),
            $b['matricule'] ?? null,
            (string)($b['date_debut'] ?? ''),
            (string)($b['date_fin'] ?? ''),
            (string)($b['motif'] ?? 'conges'),
            (int)($b['version'] ?? 1),
            $b['cree_par'] ?? null,
        ]);
        sendJson(['ok' => true, 'id' => $id]);
    }

    if (($segments[0] ?? '') === 'absences' && count($segments) === 2 && $method === 'DELETE') {
        requireAuth(['admin', 'planificateur']);
        $pdo->prepare('DELETE FROM `planning_absences` WHERE `id` = ?')->execute([urldecode($segments[1])]);
        sendJson(['ok' => true]);
    }

    // -------------------------------------------------------------------------
    // MODULE : PROPOSITIONS POSITION (/api/propositions*)
    // -------------------------------------------------------------------------
    if ($route === '/propositions' && $method === 'GET') {
        requireAuth();
        $rows = $pdo->query('SELECT * FROM `propositions_position` ORDER BY `date_proposition` DESC')->fetchAll();
        foreach ($rows as &$r) {
            $r['changement_important'] = (bool)$r['changement_important'];
            $r['ancienne_lat'] = $r['ancienne_lat'] !== null ? (float)$r['ancienne_lat'] : null;
            $r['ancienne_lng'] = $r['ancienne_lng'] !== null ? (float)$r['ancienne_lng'] : null;
            $r['nouvelle_lat'] = (float)$r['nouvelle_lat'];
            $r['nouvelle_lng'] = (float)$r['nouvelle_lng'];
            $r['precision_m'] = (float)($r['precision_m'] ?? 15);
            $r['distance_km'] = (float)($r['distance_km'] ?? 0);
        }
        sendJson(['ok' => true, 'data' => $rows]);
    }

    if ($route === '/propositions' && $method === 'POST') {
        requireAuth(['admin', 'planificateur']);
        $b = getRequestBody();
        $id = (string)($b['id'] ?? ('prop-' . generateUuidV4()));
        $pdo->prepare(
            'INSERT INTO `propositions_position`
             (`id`, `employee_id`, `badge`, `nom`, `ancienne_lat`, `ancienne_lng`, `nouvelle_lat`, `nouvelle_lng`,
              `precision_m`, `distance_km`, `changement_important`, `statut`, `date_proposition`, `date_decision`, `decideur`, `motif_rejet`)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               `statut` = VALUES(`statut`), `date_decision` = VALUES(`date_decision`),
               `decideur` = VALUES(`decideur`), `motif_rejet` = VALUES(`motif_rejet`)'
        )->execute([
            $id,
            (string)($b['employee_id'] ?? ''),
            (string)($b['badge'] ?? ''),
            (string)($b['nom'] ?? ''),
            isset($b['ancienne_lat']) && $b['ancienne_lat'] !== null && $b['ancienne_lat'] !== '' && is_numeric($b['ancienne_lat']) ? (float)$b['ancienne_lat'] : null,
            isset($b['ancienne_lng']) && $b['ancienne_lng'] !== null && $b['ancienne_lng'] !== '' && is_numeric($b['ancienne_lng']) ? (float)$b['ancienne_lng'] : null,
            isset($b['nouvelle_lat']) && is_numeric($b['nouvelle_lat']) ? (float)$b['nouvelle_lat'] : 0.0,
            isset($b['nouvelle_lng']) && is_numeric($b['nouvelle_lng']) ? (float)$b['nouvelle_lng'] : 0.0,
            isset($b['precision_m']) && $b['precision_m'] !== '' && is_numeric($b['precision_m']) ? (float)$b['precision_m'] : 15.0,
            isset($b['distance_km']) && $b['distance_km'] !== '' && is_numeric($b['distance_km']) ? (float)$b['distance_km'] : 0.0,
            !empty($b['changement_important']) ? 1 : 0,
            (string)($b['statut'] ?? 'a_valider'),
            toMysqlDatetime($b['date_proposition'] ?? null) ?? gmdate('Y-m-d H:i:s'),
            toMysqlDatetime($b['date_decision'] ?? null),
            $b['decideur'] ?? null,
            $b['motif_rejet'] ?? null,
        ]);
        sendJson(['ok' => true, 'id' => $id]);
    }

    // -------------------------------------------------------------------------
    // MODULE : JOURNAL D'AUDIT, PARAMÈTRES, RÉFÉRENTIELS
    // -------------------------------------------------------------------------
    if ($route === '/audit-logs' && $method === 'GET') {
        requireAuth(['admin', 'planificateur', 'lecteur']);
        $limit = max(1, min(1000, (int)($_GET['limit'] ?? 200)));
        $st = $pdo->prepare('SELECT * FROM `audit_log` ORDER BY `timestamp` DESC LIMIT ?');
        $st->bindValue(1, $limit, PDO::PARAM_INT);
        $st->execute();
        sendJson(['ok' => true, 'data' => $st->fetchAll()]);
    }

    if ($route === '/audit-logs' && $method === 'POST') {
        $claims = requireAuth();
        $b = getRequestBody();
        $id = (string)($b['id'] ?? ('log-' . generateUuidV4()));
        $pdo->prepare(
            'INSERT INTO `audit_log` (`id`, `timestamp`, `utilisateur`, `role`, `action`, `objet`, `details`)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE `details` = VALUES(`details`)'
        )->execute([
            $id,
            toMysqlDatetime($b['timestamp'] ?? null) ?? gmdate('Y-m-d H:i:s'),
            (string)($b['utilisateur'] ?? $claims['nom']),
            (string)($b['role'] ?? $claims['role']),
            (string)($b['action'] ?? 'ACTION'),
            (string)($b['objet'] ?? ''),
            $b['details'] ?? null,
        ]);
        sendJson(['ok' => true, 'id' => $id]);
    }

    if ($route === '/settings' && $method === 'GET') {
        requireAuth();
        $rows = $pdo->query("SELECT `cle`, `valeur`, `modifie_par`, `modifie_le` FROM `parametres_application` WHERE `cle` <> 'auth_token_secret'")->fetchAll();
        $map = [];
        foreach ($rows as $r) {
            $map[$r['cle']] = decodeJsonColumn($r['valeur'] ?? null, null);
        }
        sendJson(['ok' => true, 'data' => $map]);
    }

    if ($route === '/settings' && $method === 'POST') {
        $claims = requireAuth(['admin']);
        $b = getRequestBody();
        $cle = trim((string)($b['cle'] ?? ''));
        if ($cle === '') {
            sendError('Clé de paramètre requise.', 400);
        }
        if ($cle === 'auth_token_secret') {
            sendError('Clé système protégée.', 403);
        }
        $pdo->prepare(
            'INSERT INTO `parametres_application` (`cle`, `valeur`, `modifie_par`, `modifie_le`)
             VALUES (?, ?, ?, UTC_TIMESTAMP())
             ON DUPLICATE KEY UPDATE `valeur` = VALUES(`valeur`), `modifie_par` = VALUES(`modifie_par`), `modifie_le` = UTC_TIMESTAMP()'
        )->execute([
            $cle,
            toJsonString($b['valeur'] ?? null, 'null'),
            (string)($b['modifie_par'] ?? $claims['nom']),
        ]);
        sendJson(['ok' => true]);
    }

    if ($route === '/centres-administratifs' && $method === 'GET') {
        requireAuth();
        $rows = $pdo->query('SELECT * FROM `centres_administratifs` ORDER BY `id` ASC')->fetchAll();
        sendJson(['ok' => true, 'data' => $rows]);
    }

    if ($route === '/referentiel-shifts' && $method === 'GET') {
        requireAuth();
        $rows = $pdo->query('SELECT * FROM `referentiel_shifts` ORDER BY `code` ASC')->fetchAll();
        foreach ($rows as &$r) {
            $r['alias_equivalents'] = decodeJsonColumn($r['alias_equivalents'] ?? null, []);
        }
        sendJson(['ok' => true, 'data' => $rows]);
    }

    // -------------------------------------------------------------------------
    // MODULE : PLANNING RÉEL (/api/planning-reel/*)
    // -------------------------------------------------------------------------
    if ($route === '/planning-reel/imports' && $method === 'GET') {
        requireAuth();
        $rows = $pdo->query('SELECT * FROM `plannings_reels_imports` ORDER BY `importe_le` DESC LIMIT 200')->fetchAll();
        sendJson(['ok' => true, 'data' => $rows]);
    }

    if ($route === '/planning-reel/imports' && $method === 'POST') {
        $claims = requireAuth(['admin', 'planificateur']);
        $b = getRequestBody();
        $id = !empty($b['id']) ? (string)$b['id'] : generateUuidV4();
        $pdo->prepare(
            'INSERT INTO `plannings_reels_imports`
             (`id`, `nom`, `periode_debut`, `periode_fin`, `nom_fichier`, `format_detecte`, `hash_fichier`,
              `nb_lignes`, `nb_employes`, `nb_rejets`, `statut`, `importe_par`, `importe_le`, `version`, `updated_at`)
             VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, UTC_TIMESTAMP(), 1, UTC_TIMESTAMP())'
        )->execute([
            $id,
            (string)($b['nom'] ?? $b['nom_fichier'] ?? 'Import planning'),
            toMysqlDate($b['periode_debut'] ?? null) ?? gmdate('Y-m-d'),
            toMysqlDate($b['periode_fin'] ?? null) ?? gmdate('Y-m-d'),
            (string)($b['nom_fichier'] ?? 'planning.xlsx'),
            ($b['format_detecte'] ?? 'long') === 'large' ? 'large' : 'long',
            (string)($b['hash_fichier'] ?? ''),
            'en_cours',
            (string)($b['importe_par'] ?? $claims['nom']),
        ]);
        $row = $pdo->prepare('SELECT * FROM `plannings_reels_imports` WHERE `id` = ?');
        $row->execute([$id]);
        sendJson(['ok' => true, 'data' => $row->fetch()], 201);
    }

    if ($route === '/planning-reel/overlapping' && $method === 'DELETE') {
        requireAuth(['admin', 'planificateur']);
        $b = getRequestBody();
        $ids = array_values(array_filter(array_map('strval', $b['importIds'] ?? [])));
        $debut = toMysqlDate($b['periodeDebut'] ?? null);
        $fin = toMysqlDate($b['periodeFin'] ?? null);
        if (!empty($ids) && $debut !== null && $fin !== null) {
            $ph = implode(',', array_fill(0, count($ids), '?'));
            $params = array_merge($ids, [$debut, $fin]);
            $pdo->prepare("DELETE FROM `plannings_reels_lignes` WHERE `import_id` IN ($ph) AND `date_jour` >= ? AND `date_jour` <= ?")->execute($params);
            foreach ($ids as $id) {
                recomputePlanningImportCounts($pdo, $id);
            }
        }
        sendJson(['ok' => true]);
    }

    if ($route === '/planning-reel/mappings' && $method === 'GET') {
        requireAuth();
        $rows = $pdo->query('SELECT * FROM `plannings_reels_mappings` ORDER BY `cree_le` DESC LIMIT 50')->fetchAll();
        foreach ($rows as &$r) {
            $r['correspondances'] = decodeJsonColumn($r['correspondances'] ?? null, []);
            $r['colonnes'] = decodeJsonColumn($r['colonnes'] ?? null, []);
        }
        sendJson(['ok' => true, 'data' => $rows]);
    }

    if ($route === '/planning-reel/mappings' && $method === 'POST') {
        requireAuth(['admin', 'planificateur']);
        $b = getRequestBody();
        $id = generateUuidV4();
        $pdo->prepare(
            'INSERT INTO `plannings_reels_mappings` (`id`, `nom`, `correspondances`, `colonnes`, `cree_le`, `version`, `updated_at`)
             VALUES (?, ?, ?, ?, UTC_TIMESTAMP(), 1, UTC_TIMESTAMP())'
        )->execute([
            $id,
            (string)($b['nom'] ?? 'Correspondance'),
            toJsonString($b['correspondances'] ?? [], '{}'),
            toJsonString($b['colonnes'] ?? [], '{}'),
        ]);
        $row = $pdo->prepare('SELECT * FROM `plannings_reels_mappings` WHERE `id` = ?');
        $row->execute([$id]);
        $out = $row->fetch();
        if ($out) {
            $out['correspondances'] = decodeJsonColumn($out['correspondances'] ?? null, []);
            $out['colonnes'] = decodeJsonColumn($out['colonnes'] ?? null, []);
        }
        sendJson(['ok' => true, 'data' => $out], 201);
    }

    if (($segments[0] ?? '') === 'planning-reel' && ($segments[1] ?? '') === 'imports' && isset($segments[2])) {
        $importId = urldecode($segments[2]);
        $sub = $segments[3] ?? null;

        if ($sub === null) {
            if ($method === 'PATCH' || $method === 'PUT') {
                requireAuth(['admin', 'planificateur']);
                $b = getRequestBody();
                $allowed = ['statut', 'fichier_chemin', 'nb_lignes', 'nb_employes', 'nb_rejets', 'periode_debut', 'periode_fin'];
                $sets = [];
                $params = [];
                foreach ($allowed as $col) {
                    if (array_key_exists($col, $b)) {
                        $val = $b[$col];
                        if ($col === 'periode_debut' || $col === 'periode_fin') {
                            $parsedDate = toMysqlDate($val);
                            if ($parsedDate !== null) {
                                $sets[] = "`$col` = ?";
                                $params[] = $parsedDate;
                            }
                        } elseif ($col === 'nb_lignes' || $col === 'nb_employes' || $col === 'nb_rejets') {
                            $sets[] = "`$col` = ?";
                            $params[] = (int)$val;
                        } else {
                            $sets[] = "`$col` = ?";
                            $params[] = $val === '' ? null : $val;
                        }
                    }
                }
                if (!empty($sets)) {
                    $sets[] = '`version` = `version` + 1';
                    $sets[] = '`updated_at` = UTC_TIMESTAMP()';
                    $params[] = $importId;
                    $pdo->prepare('UPDATE `plannings_reels_imports` SET ' . implode(', ', $sets) . ' WHERE `id` = ?')->execute($params);
                }
                $row = $pdo->prepare('SELECT * FROM `plannings_reels_imports` WHERE `id` = ?');
                $row->execute([$importId]);
                sendJson(['ok' => true, 'data' => $row->fetch()]);
            }

            if ($method === 'DELETE') {
                requireAuth(['admin', 'planificateur']);
                $rowStmt = $pdo->prepare('SELECT `fichier_chemin` FROM `plannings_reels_imports` WHERE `id` = ?');
                $rowStmt->execute([$importId]);
                $chemin = $rowStmt->fetchColumn();
                if (is_string($chemin) && $chemin !== '') {
                    $fp = resolveConfinedStoragePath($chemin);
                    if ($fp !== null && is_file($fp)) {
                        @unlink($fp);
                    }
                }
                $pdo->prepare('UPDATE `scenarios_optimisation` SET `import_planning_id` = NULL WHERE `import_planning_id` = ?')->execute([$importId]);
                $pdo->prepare('DELETE FROM `plannings_reels_imports` WHERE `id` = ?')->execute([$importId]);
                sendJson(['ok' => true]);
            }
        }

        if ($sub === 'abandon' && $method === 'POST') {
            requireAuth(['admin', 'planificateur']);
            $pdo->prepare('DELETE FROM `plannings_reels_lignes` WHERE `import_id` = ?')->execute([$importId]);
            $pdo->prepare('DELETE FROM `plannings_reels_rejets` WHERE `import_id` = ?')->execute([$importId]);
            $rowStmt = $pdo->prepare('SELECT `fichier_chemin` FROM `plannings_reels_imports` WHERE `id` = ?');
            $rowStmt->execute([$importId]);
            $chemin = $rowStmt->fetchColumn();
            if (is_string($chemin) && $chemin !== '') {
                $fp = resolveConfinedStoragePath($chemin);
                if ($fp !== null && is_file($fp)) {
                    @unlink($fp);
                }
            }
            $pdo->prepare(
                "UPDATE `plannings_reels_imports` SET `statut` = 'annule', `nb_lignes` = 0, `nb_employes` = 0, `nb_rejets` = 0, `fichier_chemin` = NULL, `updated_at` = UTC_TIMESTAMP() WHERE `id` = ?"
            )->execute([$importId]);
            sendJson(['ok' => true]);
        }

        if ($sub === 'finalize' && $method === 'POST') {
            requireAuth(['admin', 'planificateur']);
            $summary = recomputePlanningImportCounts($pdo, $importId);
            sendJson(['ok' => true, 'summary' => $summary]);
        }

        if ($sub === 'file') {
            if ($method === 'POST') {
                requireAuth(['admin', 'planificateur']);
                $fileName = sanitizeStorageFileName((string)($_GET['name'] ?? $_FILES['file']['name'] ?? 'planning.xlsx'));
                $relPath = sanitizeStorageFileName($importId) . '/' . $fileName;
                $target = resolveConfinedStoragePath($relPath);
                if ($target === null) {
                    sendError('Chemin de stockage invalide.', 400);
                }
                @mkdir(dirname($target), 0750, true);
                if (isset($_FILES['file']['tmp_name']) && is_uploaded_file($_FILES['file']['tmp_name'])) {
                    move_uploaded_file($_FILES['file']['tmp_name'], $target);
                } else {
                    $raw = file_get_contents('php://input');
                    if ($raw === false) {
                        sendError('Contenu fichier manquant.', 400);
                    }
                    file_put_contents($target, $raw, LOCK_EX);
                }
                $pdo->prepare('UPDATE `plannings_reels_imports` SET `fichier_chemin` = ?, `updated_at` = UTC_TIMESTAMP() WHERE `id` = ?')
                    ->execute([$relPath, $importId]);
                sendJson(['ok' => true, 'path' => $relPath]);
            }
            if ($method === 'GET') {
                requireAuth();
                $st = $pdo->prepare('SELECT `fichier_chemin`, `nom_fichier` FROM `plannings_reels_imports` WHERE `id` = ?');
                $st->execute([$importId]);
                $meta = $st->fetch();
                if (!$meta || empty($meta['fichier_chemin'])) {
                    sendError('Fichier d’origine introuvable.', 404);
                }
                $target = resolveConfinedStoragePath((string)$meta['fichier_chemin']);
                if ($target === null || !is_file($target)) {
                    sendError('Fichier d’origine absent du serveur.', 404);
                }
                header('Content-Type: application/octet-stream');
                header('Content-Disposition: attachment; filename="' . sanitizeStorageFileName((string)$meta['nom_fichier']) . '"');
                readfile($target);
                exit;
            }
            if ($method === 'DELETE') {
                requireAuth(['admin', 'planificateur']);
                $st = $pdo->prepare('SELECT `fichier_chemin` FROM `plannings_reels_imports` WHERE `id` = ?');
                $st->execute([$importId]);
                $chemin = $st->fetchColumn();
                if (is_string($chemin) && $chemin !== '') {
                    $target = resolveConfinedStoragePath($chemin);
                    if ($target !== null && is_file($target)) {
                        @unlink($target);
                    }
                }
                $pdo->prepare('UPDATE `plannings_reels_imports` SET `fichier_chemin` = NULL, `updated_at` = UTC_TIMESTAMP() WHERE `id` = ?')
                    ->execute([$importId]);
                sendJson(['ok' => true]);
            }
        }

        if ($sub === 'lignes') {
            if ($method === 'GET') {
                requireAuth();
                $debut = toMysqlDate($_GET['debut'] ?? null);
                $fin = toMysqlDate($_GET['fin'] ?? null);
                $sql = 'SELECT `id`, `import_id`, `matricule`, `date_jour`, `poste_reel`, `motif_absence`, `code_origine`, `groupe_reel`
                        FROM `plannings_reels_lignes` WHERE `import_id` = ?';
                $params = [$importId];
                if ($debut !== null) {
                    $sql .= ' AND `date_jour` >= ?';
                    $params[] = $debut;
                }
                if ($fin !== null) {
                    $sql .= ' AND `date_jour` <= ?';
                    $params[] = $fin;
                }
                $sql .= ' ORDER BY `date_jour` ASC, `id` ASC';
                $st = $pdo->prepare($sql);
                $st->execute($params);
                sendJson(['ok' => true, 'data' => $st->fetchAll()]);
            }
            if ($method === 'POST') {
                requireAuth(['admin', 'planificateur']);
                $rows = getRequestBody()['rows'] ?? [];
                $pdo->beginTransaction();
                try {
                    $ins = $pdo->prepare(
                        'INSERT INTO `plannings_reels_lignes`
                         (`import_id`, `matricule`, `date_jour`, `poste_reel`, `motif_absence`, `code_origine`, `groupe_reel`)
                         VALUES (?, ?, ?, ?, ?, ?, ?)
                         ON DUPLICATE KEY UPDATE
                           `poste_reel` = VALUES(`poste_reel`),
                           `motif_absence` = VALUES(`motif_absence`),
                           `code_origine` = VALUES(`code_origine`),
                           `groupe_reel` = VALUES(`groupe_reel`)'
                    );
                    $allowedPostes = ['JOUR', 'SOIR', 'NUIT', 'REPOS', 'ABSENT'];
                    $allowedMotifs = ['conge', 'maladie', 'formation', 'mission', 'autre'];
                    foreach ($rows as $r) {
                        $dateJour = toMysqlDate($r['date_jour'] ?? null);
                        if ($dateJour === null) continue;
                        $poste = strtoupper(trim((string)($r['poste_reel'] ?? 'JOUR')));
                        if (!in_array($poste, $allowedPostes, true)) {
                            $poste = 'JOUR';
                        }
                        $motifRaw = isset($r['motif_absence']) ? strtolower(trim((string)$r['motif_absence'])) : '';
                        $motif = null;
                        if ($motifRaw !== '') {
                            $motif = in_array($motifRaw, $allowedMotifs, true) ? $motifRaw : 'autre';
                        }
                        $codeOrig = isset($r['code_origine']) && trim((string)$r['code_origine']) !== '' ? (string)$r['code_origine'] : null;
                        $groupeReel = isset($r['groupe_reel']) && trim((string)$r['groupe_reel']) !== '' ? (string)$r['groupe_reel'] : null;
                        $ins->execute([
                            $importId,
                            (string)($r['matricule'] ?? ''),
                            $dateJour,
                            $poste,
                            $motif,
                            $codeOrig,
                            $groupeReel,
                        ]);
                    }
                    $pdo->commit();
                    sendJson(['ok' => true, 'count' => count($rows)]);
                } catch (Throwable $e) {
                    if ($pdo->inTransaction()) {
                        $pdo->rollBack();
                    }
                    error_log('[TransportOptim API plannings-reels/lignes] ' . $e->getMessage());
                    sendError('Erreur lors de l’enregistrement des lignes de planning réel.', 500);
                }
            }
        }

        if ($sub === 'rejets') {
            if ($method === 'GET') {
                requireAuth();
                $st = $pdo->prepare('SELECT * FROM `plannings_reels_rejets` WHERE `import_id` = ? ORDER BY `numero_ligne` ASC');
                $st->execute([$importId]);
                sendJson(['ok' => true, 'data' => $st->fetchAll()]);
            }
            if ($method === 'PUT' || $method === 'POST') {
                requireAuth(['admin', 'planificateur']);
                $b = getRequestBody();
                $rejects = is_array($b['rejects'] ?? null) ? $b['rejects'] : [];
                $append = !empty($b['append']);
                $pdo->beginTransaction();
                try {
                    if (!$append) {
                        $pdo->prepare('DELETE FROM `plannings_reels_rejets` WHERE `import_id` = ?')->execute([$importId]);
                    }
                    $ins = $pdo->prepare(
                        'INSERT INTO `plannings_reels_rejets` (`import_id`, `numero_ligne`, `matricule_brut`, `motif`, `valeur_brute`)
                         VALUES (?, ?, ?, ?, ?)'
                    );
                    $allowedRejetMotifs = ['matricule_inconnu', 'date_invalide', 'code_inconnu', 'doublon', 'hors_periode'];
                    foreach ($rejects as $r) {
                        $rejetMotif = trim((string)($r['motif'] ?? 'code_inconnu'));
                        if (!in_array($rejetMotif, $allowedRejetMotifs, true)) {
                            $rejetMotif = 'code_inconnu';
                        }
                        $matBrut = isset($r['matricule_brut']) && trim((string)$r['matricule_brut']) !== '' ? (string)$r['matricule_brut'] : null;
                        $valBrute = isset($r['valeur_brute']) && trim((string)$r['valeur_brute']) !== '' ? (string)$r['valeur_brute'] : null;
                        $ins->execute([
                            $importId,
                            (int)($r['numero_ligne'] ?? 0),
                            $matBrut,
                            $rejetMotif,
                            $valBrute,
                        ]);
                    }
                    $pdo->commit();
                    sendJson(['ok' => true, 'count' => count($rejects)]);
                } catch (Throwable $e) {
                    if ($pdo->inTransaction()) {
                        $pdo->rollBack();
                    }
                    error_log('[TransportOptim API plannings-reels/rejets] ' . $e->getMessage());
                    sendError('Erreur lors de l’enregistrement des rejets d’import.', 500);
                }
            }
        }

        if ($sub === 'stats' && $method === 'GET') {
            requireAuth();
            $debut = toMysqlDate($_GET['debut'] ?? null);
            $fin = toMysqlDate($_GET['fin'] ?? null);
            $sql = 'SELECT `date_jour`, `poste_reel`, COUNT(*) AS `effectif`
                    FROM `plannings_reels_lignes` WHERE `import_id` = ?';
            $params = [$importId];
            if ($debut !== null) {
                $sql .= ' AND `date_jour` >= ?';
                $params[] = $debut;
            }
            if ($fin !== null) {
                $sql .= ' AND `date_jour` <= ?';
                $params[] = $fin;
            }
            $sql .= ' GROUP BY `date_jour`, `poste_reel` ORDER BY `date_jour` ASC, `poste_reel` ASC';
            $st = $pdo->prepare($sql);
            $st->execute($params);
            sendJson(['ok' => true, 'data' => $st->fetchAll()]);
        }

        if ($sub === 'analyses') {
            if ($method === 'GET') {
                requireAuth();
                $st = $pdo->prepare('SELECT * FROM `analyses_planning_reel` WHERE `import_id` = ? ORDER BY `cree_le` DESC LIMIT 50');
                $st->execute([$importId]);
                $rows = $st->fetchAll();
                foreach ($rows as &$r) {
                    $r['parametres'] = decodeJsonColumn($r['parametres'] ?? null, []);
                    $r['synthese'] = decodeJsonColumn($r['synthese'] ?? null, []);
                }
                sendJson(['ok' => true, 'data' => $rows]);
            }
            if ($method === 'POST') {
                requireAuth(['admin', 'planificateur']);
                $b = getRequestBody();
                $parametres = decodeJsonColumn($b['parametres'] ?? null, []);
                if (!is_array($parametres)) {
                    $parametres = [];
                }
                $synthese = $b['synthese'] ?? [];
                $pDebut = $parametres['periodeDebut'] ?? null;
                $pFin = $parametres['periodeFin'] ?? null;
                $existingId = null;
                if ($pDebut && $pFin) {
                    $find = $pdo->prepare('SELECT `id`, `parametres` FROM `analyses_planning_reel` WHERE `import_id` = ? ORDER BY `cree_le` DESC LIMIT 50');
                    $find->execute([$importId]);
                    foreach ($find->fetchAll() as $row) {
                        $p = decodeJsonColumn($row['parametres'] ?? null, []);
                        if (($p['periodeDebut'] ?? null) === $pDebut && ($p['periodeFin'] ?? null) === $pFin) {
                            $existingId = (string)$row['id'];
                            break;
                        }
                    }
                }
                if ($existingId !== null) {
                    $pdo->prepare(
                        'UPDATE `analyses_planning_reel` SET `parametres` = ?, `synthese` = ?, `version` = `version` + 1, `cree_le` = UTC_TIMESTAMP(), `updated_at` = UTC_TIMESTAMP() WHERE `id` = ?'
                    )->execute([toJsonString($parametres, '{}'), toJsonString($synthese, '{}'), $existingId]);
                    sendJson(['ok' => true, 'id' => $existingId]);
                }
                $newId = generateUuidV4();
                $pdo->prepare(
                    'INSERT INTO `analyses_planning_reel` (`id`, `import_id`, `parametres`, `synthese`, `cree_le`, `version`, `updated_at`)
                     VALUES (?, ?, ?, ?, UTC_TIMESTAMP(), 1, UTC_TIMESTAMP())'
                )->execute([$newId, $importId, toJsonString($parametres, '{}'), toJsonString($synthese, '{}')]);
                sendJson(['ok' => true, 'id' => $newId], 201);
            }
        }
    }

    sendError("Route API introuvable : $method $route", 404);
} catch (PDOException $e) {
    error_log('[TransportOptim API PDO] ' . $e->getMessage());
    $driverCode = (int)($e->errorInfo[1] ?? 0);
    $code = (int)$e->getCode();
    $msg = $e->getMessage();
    if ($driverCode === 1062 || $code === 1062 || strpos($msg, 'Duplicate entry') !== false) {
        sendError('Un utilisateur ou enregistrement avec cet identifiant ou cet e-mail existe déjà.', 409);
    } elseif ($driverCode === 1045 || $code === 1045 || strpos($msg, 'Access denied') !== false) {
        sendError('Erreur de connexion MySQL : vérifiez la configuration serveur.', 500);
    } else {
        sendError('Erreur base de données MySQL. Consultez les journaux du serveur.', 500);
    }
} catch (Throwable $e) {
    error_log('[TransportOptim API] ' . $e->getMessage());
    sendError('Erreur interne du serveur API PHP.', 500);
}
