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
 * Accept only an https origin. Anything else (empty, http, junk, credentials) returns the default.
 * A path, query, or fragment is dropped, so the result is always an origin without a trailing slash.
 */
function sanitizeBaseUrl(value) {
	try {
		const url = new URL(String(value || '').trim());
		if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) {
			return DEFAULT_BASE_URL;
		}
		return url.origin;
	} catch (err) {
		return DEFAULT_BASE_URL;
	}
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
