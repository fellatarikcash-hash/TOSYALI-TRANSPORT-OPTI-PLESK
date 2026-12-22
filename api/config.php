<?php
declare(strict_types=1);

/**
 * Configuration MySQL Plesk — TransportOptim (Tosyali Algérie)
 * PHP 8.2+ / PDO / utf8mb4
 *
 * Remplissez uniquement les 4 paramètres ci-dessous sur votre serveur Plesk
 * (ou définissez les variables d'environnement correspondantes).
 */

define('DB_HOST', getenv('DB_HOST') ?: 'localhost');
define('DB_NAME', getenv('DB_NAME') ?: 'REMPLACER_PAR_NOM_BASE');
define('DB_USER', getenv('DB_USER') ?: 'REMPLACER_PAR_UTILISATEUR');
define('DB_PASS', getenv('DB_PASS') ?: 'REMPLACER_PAR_MOT_DE_PASSE');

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
