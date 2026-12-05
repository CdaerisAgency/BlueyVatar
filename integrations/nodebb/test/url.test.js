'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const url = require('../lib/url');

const ada = crypto.createHash('sha256').update('ada@example.com').digest('hex');

test('hash normalizes case and whitespace', () => {
	assert.equal(url.emailHash('  Ada@Example.COM \n'), ada);
	assert.match(ada, /^[0-9a-f]{64}$/);
});

test('normalize handles non-ASCII', () => {
	assert.equal(url.normalizeEmail(' ÉLISE@Example.com '), 'élise@example.com');
});

test('bare url', () => {
	assert.equal(url.avatarUrl('https://img.blueyvatar.com', ada), `https://img.blueyvatar.com/avatar/${ada}`);
});

test('full url, param order matches @blueyvatar/avatar', () => {
	assert.equal(
		url.avatarUrl('https://img.blueyvatar.com/', ada, { size: 96, style: 'identicon', rating: 'pg', forceDefault: true }),
		`https://img.blueyvatar.com/avatar/${ada}?s=96&d=identicon&f=y&r=pg`
	);
});

test('size is capped and invalid sizes dropped', () => {
	assert.equal(url.avatarUrl('https://x.test', ada, { size: 99999 }), `https://x.test/avatar/${ada}?s=2048`);
	assert.equal(url.avatarUrl('https://x.test', ada, { size: 0 }), `https://x.test/avatar/${ada}`);
	assert.equal(url.avatarUrl('https://x.test', ada, { size: 'big' }), `https://x.test/avatar/${ada}`);
});

test('unknown style and rating are dropped', () => {
	assert.equal(url.avatarUrl('https://x.test', ada, { style: 'https://evil.test/a.png' }), `https://x.test/avatar/${ada}`);
	assert.equal(url.avatarUrl('https://x.test', ada, { rating: 'zz' }), `https://x.test/avatar/${ada}`);
});

test('a raw email is rejected as a hash', () => {
	assert.throws(() => url.avatarUrl('https://x.test', 'ada@example.com'), TypeError);
});

test('sanitizeBaseUrl accepts https origins only', () => {
	assert.equal(url.sanitizeBaseUrl('https://avatars.example.org/'), 'https://avatars.example.org');
	assert.equal(url.sanitizeBaseUrl('https://avatars.example.org/path?q=1#x'), 'https://avatars.example.org');
	assert.equal(url.sanitizeBaseUrl('http://avatars.example.org'), url.DEFAULT_BASE_URL);
	assert.equal(url.sanitizeBaseUrl('https://user:pw@avatars.example.org'), url.DEFAULT_BASE_URL);
	assert.equal(url.sanitizeBaseUrl('javascript:alert(1)'), url.DEFAULT_BASE_URL);
	assert.equal(url.sanitizeBaseUrl(''), url.DEFAULT_BASE_URL);
	assert.equal(url.sanitizeBaseUrl(undefined), url.DEFAULT_BASE_URL);
});

test('sanitizeStyle falls back to identicon', () => {
	assert.equal(url.sanitizeStyle('robohash'), 'robohash');
	assert.equal(url.sanitizeStyle('nope'), 'identicon');
});
