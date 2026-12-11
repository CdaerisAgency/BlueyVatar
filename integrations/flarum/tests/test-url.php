<?php
/**
 * Unit test for src/UrlBuilder.php. Run: php integrations/flarum/tests/test-url.php
 * Needs no Flarum. Exits 1 when a check fails.
 */

require __DIR__ . '/../src/UrlBuilder.php';

use Cdaeris\Blueyvatar\UrlBuilder;

$failures = 0;
function check(string $name, $actual, $expected): void
{
    global $failures;
    if ($actual !== $expected) {
        ++$failures;
        fwrite(STDERR, "FAIL $name\n  expected: " . var_export($expected, true) . "\n  actual:   " . var_export($actual, true) . "\n");
    }
}

$ada = hash('sha256', 'ada@example.com');
check('hash normalizes case and whitespace', UrlBuilder::emailHash("  Ada@Example.COM \n"), $ada);
check('hash is 64 lowercase hex', 1 === preg_match('/^[0-9a-f]{64}$/', $ada), true);
if (function_exists('mb_strtolower')) {
    check('unicode lowercase', UrlBuilder::normalizeEmail(' ÉLISE@Example.com '), 'élise@example.com');
}
check('ascii lowercase and trim', UrlBuilder::normalizeEmail(" \tAda@Example.COM\n"), 'ada@example.com');

check('bare url', UrlBuilder::avatarUrl('https://img.blueyvatar.com', $ada), "https://img.blueyvatar.com/avatar/$ada");
check(
    'full url, param order matches @blueyvatar/avatar',
    UrlBuilder::avatarUrl('https://img.blueyvatar.com/', $ada, ['size' => 96, 'style' => 'identicon', 'rating' => 'pg', 'force_default' => true]),
    "https://img.blueyvatar.com/avatar/$ada?s=96&d=identicon&f=y&r=pg"
);
check('size is capped', UrlBuilder::avatarUrl('https://x.test', $ada, ['size' => 99999]), "https://x.test/avatar/$ada?s=2048");
check('unknown style dropped', UrlBuilder::avatarUrl('https://x.test', $ada, ['style' => 'https://evil.test/a.png']), "https://x.test/avatar/$ada");
check('unknown rating dropped', UrlBuilder::avatarUrl('https://x.test', $ada, ['rating' => 'zz']), "https://x.test/avatar/$ada");

$threw = false;
try {
    UrlBuilder::avatarUrl('https://x.test', 'ada@example.com');
} catch (InvalidArgumentException $e) {
    $threw = true;
}
check('raw email is rejected as a hash', $threw, true);

check('base url keeps https origin', UrlBuilder::sanitizeBaseUrl('https://avatars.example.org/'), 'https://avatars.example.org');
check('base url with a query uses the default', UrlBuilder::sanitizeBaseUrl('https://avatars.example.org/p?q=1#x'), UrlBuilder::DEFAULT_BASE_URL);
check('base url keeps port', UrlBuilder::sanitizeBaseUrl('https://avatars.example.org:8443/'), 'https://avatars.example.org:8443');
check('http rejected', UrlBuilder::sanitizeBaseUrl('http://avatars.example.org'), UrlBuilder::DEFAULT_BASE_URL);

$shared = json_decode(file_get_contents(__DIR__ . '/../../sdk-test-vectors.json'), true);
foreach ($shared['baseUrl'] as $case) {
    check('base url: ' . $case['name'], UrlBuilder::sanitizeBaseUrl($case['input']), $case['expected'] ?? UrlBuilder::DEFAULT_BASE_URL);
}
check('credentials rejected', UrlBuilder::sanitizeBaseUrl('https://u:p@avatars.example.org'), UrlBuilder::DEFAULT_BASE_URL);
check('junk rejected', UrlBuilder::sanitizeBaseUrl('javascript:alert(1)'), UrlBuilder::DEFAULT_BASE_URL);
check('empty rejected', UrlBuilder::sanitizeBaseUrl(''), UrlBuilder::DEFAULT_BASE_URL);
check('null rejected', UrlBuilder::sanitizeBaseUrl(null), UrlBuilder::DEFAULT_BASE_URL);
check('style allowed', UrlBuilder::sanitizeStyle('robohash'), 'robohash');
check('style unknown falls back', UrlBuilder::sanitizeStyle('nope'), 'identicon');

if ($failures) {
    fwrite(STDERR, "$failures failure(s)\n");
    exit(1);
}
echo "ok\n";
