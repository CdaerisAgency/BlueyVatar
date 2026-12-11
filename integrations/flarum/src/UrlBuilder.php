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
    // The base URL rule shared by every BlueyVatar plugin: https, a host name, an optional port (1 to 65535), and an
    // optional path. Case-insensitive.
    public const BASE_URL_PATTERN = '#^https://((?:[a-z0-9-]+\.)*[a-z0-9-]+)(?::(6553[0-5]|655[0-2][0-9]|65[0-4][0-9]{2}|6[0-4][0-9]{3}|[1-5][0-9]{4}|[1-9][0-9]{0,3}))?((?:/[a-z0-9._~!$&()*+,;=:@%\x27/-]*)?)$#iD';

    /**
     * Trim and lowercase an email the same way the API and @blueyvatar/avatar do.
     */
    public static function normalizeEmail(string $email): string
    {
        $trimmed = preg_replace('/^[\x{0009}-\x{000D}\x{FEFF}\p{Z}]+|[\x{0009}-\x{000D}\x{FEFF}\p{Z}]+$/u', '', $email);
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
     * Normalize a delivery base URL: an https origin with an optional port and path. Returns null when it is not one,
     * or when it has a query, fragment, or credentials. The result has a lowercase host and no trailing slash.
     */
    public static function normalizeBaseUrl(string $value): ?string
    {
        if (1 !== preg_match(self::BASE_URL_PATTERN, trim($value), $m)) {
            return null;
        }
        $port = ($m[2] ?? '') !== '' ? ':' . $m[2] : '';

        return 'https://' . strtolower($m[1]) . $port . rtrim($m[3], '/');
    }

    /**
     * Use the normalized base URL, or the default when the setting is empty or not usable.
     */
    public static function sanitizeBaseUrl(?string $value): string
    {
        return self::normalizeBaseUrl((string) $value) ?? self::DEFAULT_BASE_URL;
    }

    public static function sanitizeStyle(?string $value): string
    {
        return in_array($value, self::STYLES, true) ? $value : self::DEFAULT_STYLE;
    }

    /**
     * Build the avatar URL for a hash. Values outside the allowed lists are dropped, never sent.
     *
     * @param string $hash 32 (MD5) or 64 (SHA-256) lowercase hex characters. Use emailHash() for SHA-256.
     * @param array{size?: int, style?: string, rating?: string, force_default?: bool} $opts
     */
    public static function avatarUrl(string $baseUrl, string $hash, array $opts = []): string
    {
        if (1 !== preg_match('/^(?:[0-9a-f]{32}|[0-9a-f]{64})\z/', $hash)) {
            throw new InvalidArgumentException('hash must be 64 (SHA-256) or 32 (MD5) hex characters; use emailHash(email)');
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
