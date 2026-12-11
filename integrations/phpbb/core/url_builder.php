<?php
/**
 * Pure helpers for building BlueyVatar avatar URLs. No phpBB classes or functions are used, so the
 * PHPUnit test (tests/url_builder_test.php) can load this file on its own. It mirrors
 * integrations/wordpress/includes/url.php and docs/api/hashing-v1.md.
 *
 * @package cdaeris/blueyvatar
 * @license Apache-2.0
 */

namespace cdaeris\blueyvatar\core;

class url_builder
{
	const DEFAULT_BASE_URL = 'https://img.blueyvatar.com';
	const DEFAULT_STYLE = 'identicon';
	const DEFAULT_RATING = 'g';
	const MAX_SIZE = 2048;
	// The base URL rule shared by every BlueyVatar plugin: https, a host name, an optional port (1 to 65535), and an
	// optional path. Case-insensitive.
	const BASE_URL_PATTERN = '#^https://((?:[a-z0-9-]+\.)*[a-z0-9-]+)(?::(6553[0-5]|655[0-2][0-9]|65[0-4][0-9]{2}|6[0-4][0-9]{3}|[1-5][0-9]{4}|[1-9][0-9]{0,3}))?((?:/[a-z0-9._~!$&()*+,;=:@%\x27/-]*)?)$#iD';
	const STYLES = ['404', 'mp', 'identicon', 'monsterid', 'wavatar', 'retro', 'robohash', 'pagan', 'initials', 'blank'];
	const RATINGS = ['g', 'pg', 'r', 'x'];

	/**
	 * Trim and lowercase an email the same way the API and @blueyvatar/avatar do.
	 */
	public static function normalize_email(string $email): string
	{
		$trimmed = preg_replace('/^[\x{0009}-\x{000D}\x{FEFF}\p{Z}]+|[\x{0009}-\x{000D}\x{FEFF}\p{Z}]+$/u', '', $email);
		if ($trimmed === null)
		{
			$trimmed = trim($email);
		}
		return function_exists('mb_strtolower') ? mb_strtolower($trimmed, 'UTF-8') : strtolower($trimmed);
	}

	/**
	 * SHA-256 of the normalized email as 64 lowercase hex characters. The raw email never leaves this method.
	 */
	public static function email_hash(string $email): string
	{
		return hash('sha256', self::normalize_email($email));
	}

	/**
	 * Normalize a delivery base URL: an https origin with an optional port and path. Returns null when it is not one,
	 * or when it has a query, fragment, or credentials. The result has a lowercase host and no trailing slash.
	 */
	public static function normalize_base_url(string $base_url): ?string
	{
		if (preg_match(self::BASE_URL_PATTERN, trim($base_url), $m) !== 1)
		{
			return null;
		}
		$port = ($m[2] ?? '') !== '' ? ':' . $m[2] : '';
		return 'https://' . strtolower($m[1]) . $port . rtrim($m[3], '/');
	}

	/**
	 * Build the avatar URL for a hash. Values outside the allowed lists are dropped, never sent.
	 *
	 * @param string $base_url Delivery origin, for example https://img.blueyvatar.com.
	 * @param string $hash     32 (MD5) or 64 (SHA-256) lowercase hex characters. Use email_hash() for SHA-256.
	 * @param array  $opts     size (int), style (string), rating (string), force_default (bool).
	 * @throws \InvalidArgumentException when the hash or base URL is invalid.
	 */
	public static function avatar_url(string $base_url, string $hash, array $opts = []): string
	{
		if (preg_match('/^(?:[0-9a-f]{32}|[0-9a-f]{64})\z/', $hash) !== 1)
		{
			throw new \InvalidArgumentException('hash must be 64 (SHA-256) or 32 (MD5) hex characters; use email_hash(email)');
		}
		$base = self::normalize_base_url($base_url);
		if ($base === null)
		{
			throw new \InvalidArgumentException('base URL must be an absolute https URL');
		}
		$query = [];
		$size = isset($opts['size']) ? (int) $opts['size'] : 0;
		if ($size >= 1)
		{
			$query['s'] = min($size, self::MAX_SIZE);
		}
		if (isset($opts['style']) && in_array($opts['style'], self::STYLES, true))
		{
			$query['d'] = $opts['style'];
		}
		if (!empty($opts['force_default']))
		{
			$query['f'] = 'y';
		}
		if (isset($opts['rating']) && in_array($opts['rating'], self::RATINGS, true))
		{
			$query['r'] = $opts['rating'];
		}
		$url = $base . '/avatar/' . $hash;
		return $query ? $url . '?' . http_build_query($query, '', '&', PHP_QUERY_RFC3986) : $url;
	}
}
