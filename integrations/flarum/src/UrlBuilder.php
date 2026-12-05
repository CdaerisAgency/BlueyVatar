<?php

/*
 * Pure helpers for building BlueyVatar avatar URLs. No Flarum classes are used here, so
 * tests/test-url.php can load this file on its own. Mirrors integrations/wordpress/includes/url.php
 * and docs/api/hashing-v1.md.
 */

namespace Cdaeris\Blueyvatar;

use InvalidArgumentException;

final class UrlBuilder
{
    public const DEFAULT_BASE_URL = 'https://img.blueyvatar.com';
    public const DEFAULT_STYLE = 'identicon';
    public const STYLES = ['404', 'mp', 'identicon', 'monsterid', 'wavatar', 'retro', 'robohash', 'pagan', 'initials', 'blank'];
    public const RATINGS = ['g', 'pg', 'r', 'x'];

    /**
     * Trim and lowercase an email the same way the API and @blueyvatar/avatar do.
     */
    public static function normalizeEmail(string $email): string
    {
        $trimmed = preg_replace('/^\s+|\s+$/u', '', $email);
        if ($trimmed === null) {
            $trimmed = trim($email);
        }

        return function_exists('mb_strtolower') ? mb_strtolower($trimmed, 'UTF-8') : strtolower($trimmed);
    }

    /**
     * SHA-256 of the normalized email as 64 lowercase hex characters. The raw email never leaves this function.
     */
    public static function emailHash(string $email): string
    {
        return hash('sha256', self::normalizeEmail($email));
    }

    /**
     * Accept only an https origin. Anything else returns the default. A path, query, or fragment is dropped.
     */
    public static function sanitizeBaseUrl(?string $value): string
    {
        $parts = parse_url(trim((string) $value));
        if (
            ! is_array($parts)
            || ($parts['scheme'] ?? '') !== 'https'
            || empty($parts['host'])
            || isset($parts['user'])
            || isset($parts['pass'])
        ) {
            return self::DEFAULT_BASE_URL;
        }
        $host = strtolower($parts['host']);
        if (1 !== preg_match('/^[a-z0-9.-]+$/', $host)) {
            return self::DEFAULT_BASE_URL;
        }

        return 'https://' . $host . (isset($parts['port']) ? ':' . (int) $parts['port'] : '');
    }

    public static function sanitizeStyle(?string $value): string
    {
        return in_array($value, self::STYLES, true) ? $value : self::DEFAULT_STYLE;
    }

    /**
     * Build the avatar URL for a hash. Values outside the allowed lists are dropped, never sent.
     *
     * @param array{size?: int, style?: string, rating?: string, force_default?: bool} $opts
     */
    public static function avatarUrl(string $baseUrl, string $hash, array $opts = []): string
    {
        if (1 !== preg_match('/^[0-9a-f]{64}$/', $hash)) {
            throw new InvalidArgumentException('hash must be 64 lowercase hex characters');
        }
        $query = [];
        $size = isset($opts['size']) ? (int) $opts['size'] : 0;
        if ($size >= 1) {
            $query['s'] = min($size, 2048);
        }
        if (isset($opts['style']) && in_array($opts['style'], self::STYLES, true)) {
            $query['d'] = $opts['style'];
        }
        if (! empty($opts['force_default'])) {
            $query['f'] = 'y';
        }
        if (isset($opts['rating']) && in_array($opts['rating'], self::RATINGS, true)) {
            $query['r'] = $opts['rating'];
        }
        $url = rtrim($baseUrl, '/') . '/avatar/' . $hash;

        return $query ? $url . '?' . http_build_query($query, '', '&', PHP_QUERY_RFC3986) : $url;
    }
}
