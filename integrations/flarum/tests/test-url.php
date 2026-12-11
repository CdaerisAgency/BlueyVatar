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
check('trims U+FEFF and U+00A0 like the JavaScript package', UrlBuilder::normalizeEmail("\u{FEFF}\u{00A0}Ada@Example.com"), 'ada@example.com');
check('keeps U+0085 like the JavaScript package', UrlBuilder::normalizeEmail("\u{0085}Ada@Example.com"), "\u{0085}ada@example.com");

check('bare url', UrlBuilder::avatarUrl('https://img.blueyvatar.com', $ada), "https://img.blueyvatar.com/avatar/$ada");
check(
    'full url, param order matches @blueyvatar/avatar',
    UrlBuilder::avatarUrl('https://img.blueyvatar.com/', $ada, ['size' => 96, 'style' => 'identicon', 'rating' => 'pg', 'force_default' => true]),
    "https://img.blueyvatar.com/avatar/$ada?s=96&d=identicon&f=y&r=pg"
);
check('size is capped', UrlBuilder::avatarUrl('https://x.test', $ada, ['size' => 99999]), "https://x.test/avatar/$ada?s=2048");
check('unknown style dropped', UrlBuilder::avatarUrl('https://x.test', $ada, ['style' => 'https://evil.test/a.png']), "https://x.test/avatar/$ada");
check('unknown rating dropped', UrlBuilder::avatarUrl('https://x.test', $ada, ['rating' => 'zz']), "https://x.test/avatar/$ada");
$md5 = md5('ada@example.com');
check('32-hex MD5 hash is accepted', UrlBuilder::avatarUrl('https://x.test', $md5), "https://x.test/avatar/$md5");

$threw = false;
try {
    UrlBuilder::avatarUrl('https://x.test', 'ada@example.com');
} catch (InvalidArgumentException $e) {
    $threw = true;
}
check('raw email is rejected as a hash', $threw, true);
$threw = false;
try {
    UrlBuilder::avatarUrl('https://x.test', sha1('ada@example.com'));
} catch (InvalidArgumentException $e) {
    $threw = true;
}
check('40-hex hash is rejected', $threw, true);

check('base url keeps https origin', UrlBuilder::sanitizeBaseUrl('https://avatars.example.org/'), 'https://avatars.example.org');
check('base url with a query uses the default', UrlBuilder::sanitizeBaseUrl('https://avatars.example.org/p?q=1#x'), UrlBuilder::DEFAULT_BASE_URL);
check('base url keeps port', UrlBuilder::sanitizeBaseUrl('https://avatars.example.org:8443/'), 'https://avatars.example.org:8443');
check('http rejected', UrlBuilder::sanitizeBaseUrl('http://avatars.example.org'), UrlBuilder::DEFAULT_BASE_URL);

$shared = json_decode(file_get_contents(__DIR__ . '/../../sdk-test-vectors.json'), true);
foreach ($shared['baseUrl'] as $case) {
    check('base url: ' . $case['name'], UrlBuilder::sanitizeBaseUrl($case['input']), $case['expected'] ?? UrlBuilder::DEFAULT_BASE_URL);
}

foreach ($shared['emailHash'] as $case) {
    check('email hash: ' . json_encode($case['input']), UrlBuilder::emailHash($case['input']), $case['expected']);
}

// Avatar vectors limited to options every plugin maps: no handle, did, format, quality, name, key, custom baseUrl, uppercase hash, or URL default.
$optionMap = ['size' => 'size', 'default' => 'style', 'rating' => 'rating', 'forceDefault' => 'force_default'];
$selected = 0;
foreach ($shared['avatarUrl'] as $case) {
    $o = $case['options'];
    if (isset($case['error']) || !isset($o['hash']) || !in_array(strlen($o['hash']), [32, 64], true) || $o['hash'] !== strtolower($o['hash'])
        || array_diff(array_keys($o), array_merge(['hash'], array_keys($optionMap))) !== []
        || preg_match('/^https?:/i', $o['default'] ?? '')) {
        continue;
    }
    $opts = [];
    foreach ($optionMap as $from => $to) {
        if (array_key_exists($from, $o)) {
            $opts[$to] = $o[$from];
        }
    }
    check('avatar url: ' . $case['name'], UrlBuilder::avatarUrl(UrlBuilder::DEFAULT_BASE_URL, $o['hash'], $opts), $case['expected']);
    ++$selected;
}
check('shared avatar url vectors selected', $selected >= 8, true);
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
