<?php
declare(strict_types=1);
// Compatibilité PHP 7.4
if (!function_exists('str_contains')) { function str_contains($h, $n) { return $n === '' || strpos((string)$h, (string)$n) !== false; } }
if (!function_exists('str_starts_with')) { function str_starts_with($h, $n) { return $n === '' || strncmp((string)$h, (string)$n, strlen((string)$n)) === 0; } }
if (!function_exists('str_ends_with')) { function str_ends_with($h, $n) { return $n === '' || substr((string)$h, -strlen((string)$n)) === (string)$n; } }
if (!function_exists('array_is_list')) { function array_is_list(array $a) { if ($a === []) return true; return array_keys($a) === range(0, count($a) - 1); } }


/**
 * Configuration MySQL Plesk — TransportOptim (Tosyali Algérie)
 * PHP 7.4+ / 8.x / PDO / utf8mb4
 *
 * Priorité de chargement des identifiants (jamais versionnés dans Git) :
 * 1) Fichier local api/config.local.php (ignoré par Git, protégé par .htaccess)
 * 2) Variables d'environnement Plesk (DB_HOST, DB_NAME, DB_USER, DB_PASS)
 * 3) Valeurs de remplacement par défaut
 */

$localConfig = __DIR__ . '/config.local.php';
if (is_file($localConfig)) {
    require_once $localConfig;
}

if (!defined('DB_HOST')) {
    define('DB_HOST', getenv('DB_HOST') ?: 'localhost');
}
if (!defined('DB_NAME')) {
    define('DB_NAME', getenv('DB_NAME') ?: 'REMPLACER_PAR_NOM_BASE');
}
if (!defined('DB_USER')) {
    define('DB_USER', getenv('DB_USER') ?: 'REMPLACER_PAR_UTILISATEUR');
}
if (!defined('DB_PASS')) {
    define('DB_PASS', getenv('DB_PASS') ?: 'REMPLACER_PAR_MOT_DE_PASSE');
}

/**
 * Connexion PDO partagée (utf8mb4, requêtes préparées natives).
 */
function getPdo(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }

    $dsn = sprintf(
        'mysql:host=%s;dbname=%s;charset=utf8mb4',
        DB_HOST,
        DB_NAME
    );

    $pdo = new PDO($dsn, DB_USER, DB_PASS, [
        PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES   => false,
        PDO::MYSQL_ATTR_INIT_COMMAND => "SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci, time_zone = '+00:00'",
    ]);

    return $pdo;
}
