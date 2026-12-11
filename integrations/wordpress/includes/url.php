<?php
/**
 * Pure helpers for building blueyvatar avatar URLs. No WordPress functions are called here, so the
 * unit test (tests/test-url.php) can load this file on its own.
 *
 * @package blueyvatar-avatars
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const BLUEYVATAR_DEFAULT_BASE_URL = 'https://img.blueyvatar.com';
const BLUEYVATAR_STYLES           = array( '404', 'mp', 'identicon', 'monsterid', 'wavatar', 'retro', 'robohash', 'pagan', 'initials', 'blank' );
const BLUEYVATAR_RATINGS          = array( 'g', 'pg', 'r', 'x' );
// An https origin with an optional port and path, one pattern for every plugin: the same rule is in
// integrations/phpbb, flarum, nodebb, and discourse. Case-insensitive. The port is 1 to 65535.
const BLUEYVATAR_BASE_URL_PATTERN = '#^https://((?:[a-z0-9-]+\.)*[a-z0-9-]+)(?::(6553[0-5]|655[0-2][0-9]|65[0-4][0-9]{2}|6[0-4][0-9]{3}|[1-5][0-9]{4}|[1-9][0-9]{0,3}))?((?:/[a-z0-9._~!$&()*+,;=:@%\x27/-]*)?)$#iD';

/**
 * Trim and lowercase an email the same way the API and @blueyvatar/avatar do.
 */
function blueyvatar_normalize_email( string $email ): string {
	$trimmed = preg_replace( '/^[\x{0009}-\x{000D}\x{FEFF}\p{Z}]+|[\x{0009}-\x{000D}\x{FEFF}\p{Z}]+$/u', '', $email );
	if ( null === $trimmed ) {
		$trimmed = trim( $email );
	}
	return function_exists( 'mb_strtolower' ) ? mb_strtolower( $trimmed, 'UTF-8' ) : strtolower( $trimmed );
}

/**
 * SHA-256 of the normalized email as 64 lowercase hex characters. The raw email never leaves this function.
 */
function blueyvatar_email_hash( string $email ): string {
	return hash( 'sha256', blueyvatar_normalize_email( $email ) );
}

/**
 * Build the avatar URL for a hash. Values outside the allowed lists are dropped, never sent.
 *
 * @param string $base_url Delivery origin, for example https://img.blueyvatar.com.
 * @param string $hash     32 (MD5) or 64 (SHA-256) lowercase hex characters. Use blueyvatar_email_hash() for SHA-256.
 * @param array  $opts     size (int), style (string), rating (string), force_default (bool).
 */
function blueyvatar_avatar_url( string $base_url, string $hash, array $opts = array() ): string {
	if ( 1 !== preg_match( '/^(?:[0-9a-f]{32}|[0-9a-f]{64})\z/', $hash ) ) {
		throw new InvalidArgumentException( 'hash must be 64 (SHA-256) or 32 (MD5) hex characters; use blueyvatar_email_hash(email)' );
	}
	$query = array();
	$size  = isset( $opts['size'] ) ? (int) $opts['size'] : 0;
	if ( $size >= 1 ) {
		$query['s'] = min( $size, 2048 );
	}
	if ( isset( $opts['style'] ) && in_array( $opts['style'], BLUEYVATAR_STYLES, true ) ) {
		$query['d'] = $opts['style'];
	}
	if ( ! empty( $opts['force_default'] ) ) {
		$query['f'] = 'y';
	}
	if ( isset( $opts['rating'] ) && in_array( $opts['rating'], BLUEYVATAR_RATINGS, true ) ) {
		$query['r'] = $opts['rating'];
	}
	$base = blueyvatar_normalize_base_url( $base_url ) ?? BLUEYVATAR_DEFAULT_BASE_URL;
	$url  = $base . '/avatar/' . $hash;
	return $query ? $url . '?' . http_build_query( $query, '', '&', PHP_QUERY_RFC3986 ) : $url;
}

/**
 * Normalize a delivery base URL. Returns null when it is not an https origin with an optional port and path,
 * or when it has a query, fragment, or credentials. The result has a lowercase host and no trailing slash.
 */
function blueyvatar_normalize_base_url( string $base_url ): ?string {
	if ( 1 !== preg_match( BLUEYVATAR_BASE_URL_PATTERN, trim( $base_url ), $m ) ) {
		return null;
	}
	$port = ( $m[2] ?? '' ) !== '' ? ':' . $m[2] : '';
	return 'https://' . strtolower( $m[1] ) . $port . rtrim( $m[3], '/' );
}
