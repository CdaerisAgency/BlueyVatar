'use strict';

/**
 * Pure helpers for building BlueyVatar avatar URLs. No NodeBB modules are loaded here, so the unit
 * test can require this file on its own. Mirrors integrations/wordpress/includes/url.php and
 * docs/api/hashing-v1.md.
 */

const crypto = require('crypto');

const DEFAULT_BASE_URL = 'https://img.blueyvatar.com';
const STYLES = ['404', 'mp', 'identicon', 'monsterid', 'wavatar', 'retro', 'robohash', 'pagan', 'initials', 'blank'];
const RATINGS = ['g', 'pg', 'r', 'x'];
const DEFAULT_STYLE = 'identicon';

/** Trim and lowercase an email the same way the API and @blueyvatar/avatar do. */
function normalizeEmail(email) {
	return String(email).trim().toLowerCase();
}

/** SHA-256 of the normalized email as 64 lowercase hex characters. */
function emailHash(email) {
	return crypto.createHash('sha256').update(normalizeEmail(email), 'utf8').digest('hex');
}

/**
 * The base URL rule shared by every BlueyVatar plugin: https, a host name, an optional port (1 to 65535), and an
 * optional path. Case-insensitive.
 */
const BASE_URL_PATTERN = /^https:\/\/((?:[a-z0-9-]+\.)*[a-z0-9-]+)(?::(6553[0-5]|655[0-2][0-9]|65[0-4][0-9]{2}|6[0-4][0-9]{3}|[1-5][0-9]{4}|[1-9][0-9]{0,3}))?((?:\/[a-z0-9._~!$&()*+,;=:@%\x27\/-]*)?)$/i;

/** Return the normalized base URL (lowercase host, no trailing slash), or null when the value is not one. */
function normalizeBaseUrl(value) {
	const match = BASE_URL_PATTERN.exec(String(value ?? '').trim());
	if (!match) {
		return null;
	}
	const [, host, port, path] = match;
	return `https://${host.toLowerCase()}${port ? `:${port}` : ''}${path.replace(/\/+$/, '')}`;
}

/** Use the normalized base URL, or the default when the setting is empty or not usable. */
function sanitizeBaseUrl(value) {
	return normalizeBaseUrl(value) ?? DEFAULT_BASE_URL;
}

/** Return the style when it is on the allowed list, otherwise the default style. */
function sanitizeStyle(value) {
	return STYLES.includes(value) ? value : DEFAULT_STYLE;
}

/**
 * Build the avatar URL for a hash. Values outside the allowed lists are dropped, never sent.
 * Query order is s, d, f, r, the same as @blueyvatar/avatar.
 *
 * @param {string} baseUrl Delivery origin, for example https://img.blueyvatar.com.
 * @param {string} hash 64 lowercase hex characters from emailHash().
 * @param {{size?: number, style?: string, rating?: string, forceDefault?: boolean}} [opts]
 */
function avatarUrl(baseUrl, hash, opts = {}) {
	if (!/^[0-9a-f]{64}$/.test(hash)) {
		throw new TypeError('hash must be 64 lowercase hex characters');
	}
	const query = [];
	const size = Math.trunc(Number(opts.size));
	if (Number.isFinite(size) && size >= 1) {
		query.push(`s=${Math.min(size, 2048)}`);
	}
	if (STYLES.includes(opts.style)) {
		query.push(`d=${opts.style}`);
	}
	if (opts.forceDefault) {
		query.push('f=y');
	}
	if (RATINGS.includes(opts.rating)) {
		query.push(`r=${opts.rating}`);
	}
	const url = `${String(baseUrl).replace(/\/+$/, '')}/avatar/${hash}`;
	return query.length ? `${url}?${query.join('&')}` : url;
}

module.exports = {
	DEFAULT_BASE_URL,
	DEFAULT_STYLE,
	STYLES,
	RATINGS,
	normalizeEmail,
	emailHash,
	sanitizeBaseUrl,
	sanitizeStyle,
	avatarUrl,
};
