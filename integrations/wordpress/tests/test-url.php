<?php
/**
 * Unit test for includes/url.php. Run: php integrations/wordpress/tests/test-url.php
 * Needs no WordPress. Exits 1 on the first failure.
 */

// includes/url.php exits unless ABSPATH is defined (the guard Plugin Check looks for), so define it here.
define( 'ABSPATH', dirname( __DIR__ ) . '/' );
require __DIR__ . '/../includes/url.php';

$failures = 0;
function check( string $name, $actual, $expected ): void {
	global $failures;
	if ( $actual !== $expected ) {
		++$failures;
		fwrite( STDERR, "FAIL $name\n  expected: " . var_export( $expected, true ) . "\n  actual:   " . var_export( $actual, true ) . "\n" );
	}
}

// Known SHA-256 of "ada@example.com" (same value the JavaScript package test uses).
$ada = hash( 'sha256', 'ada@example.com' );
check( 'hash normalizes case and whitespace', blueyvatar_email_hash( "  Ada@Example.COM \n" ), $ada );
check( 'hash is 64 lowercase hex', 1 === preg_match( '/^[0-9a-f]{64}$/', $ada ), true );
// Non-ASCII lowercasing needs mbstring. Without it the plugin lowercases ASCII only, as documented.
if ( function_exists( 'mb_strtolower' ) ) {
	check( 'unicode lowercase', blueyvatar_normalize_email( ' ÉLISE@Example.com ' ), 'élise@example.com' );
}
check( 'ascii lowercase and trim', blueyvatar_normalize_email( " \tAda@Example.COM\n" ), 'ada@example.com' );
check( 'trims U+FEFF and U+00A0 like the JavaScript package', blueyvatar_normalize_email( "\u{FEFF}\u{00A0}Ada@Example.com" ), 'ada@example.com' );
check( 'keeps U+0085 like the JavaScript package', blueyvatar_normalize_email( "\u{0085}Ada@Example.com" ), "\u{0085}ada@example.com" );
// Shared base URL vectors (integrations/sdk-test-vectors.json). A null expected value means the plugin uses its default.
$shared = json_decode( file_get_contents( __DIR__ . '/../../sdk-test-vectors.json' ), true );
$cases  = $shared['baseUrl'] ?? array();
check( 'shared base url vectors loaded', count( $cases ) > 0, true );
foreach ( $cases as $case ) {
	$origin = $case['expected'] ?? BLUEYVATAR_DEFAULT_BASE_URL;
	check( 'base url: ' . $case['name'], blueyvatar_avatar_url( $case['input'], $ada ), "$origin/avatar/$ada" );
}
foreach ( $shared['emailHash'] as $case ) {
	check( 'email hash: ' . json_encode( $case['input'] ), blueyvatar_email_hash( $case['input'] ), $case['expected'] );
}

// Avatar vectors limited to options every plugin maps: no handle, did, format, quality, name, key, custom baseUrl, uppercase hash, or URL default.
$option_map = array( 'size' => 'size', 'default' => 'style', 'rating' => 'rating', 'forceDefault' => 'force_default' );
$selected   = 0;
foreach ( $shared['avatarUrl'] as $case ) {
	$o = $case['options'];
	if ( isset( $case['error'] ) || ! isset( $o['hash'] ) || ! in_array( strlen( $o['hash'] ), array( 32, 64 ), true ) || $o['hash'] !== strtolower( $o['hash'] ) || array_diff( array_keys( $o ), array_merge( array( 'hash' ), array_keys( $option_map ) ) ) !== array() || preg_match( '/^https?:/i', $o['default'] ?? '' ) ) {
		continue;
	}
	$opts = array();
	foreach ( $option_map as $from => $to ) {
		if ( array_key_exists( $from, $o ) ) {
			$opts[ $to ] = $o[ $from ];
		}
	}
	check( 'avatar url: ' . $case['name'], blueyvatar_avatar_url( BLUEYVATAR_DEFAULT_BASE_URL, $o['hash'], $opts ), $case['expected'] );
	++$selected;
}
check( 'shared avatar url vectors selected', $selected >= 8, true );

check( 'bare url', blueyvatar_avatar_url( 'https://img.blueyvatar.com', $ada ), "https://img.blueyvatar.com/avatar/$ada" );
check(
	'full url, param order matches @blueyvatar/avatar',
	blueyvatar_avatar_url( 'https://img.blueyvatar.com/', $ada, array( 'size' => 96, 'style' => 'identicon', 'rating' => 'pg', 'force_default' => true ) ),
	"https://img.blueyvatar.com/avatar/$ada?s=96&d=identicon&f=y&r=pg"
);
check( 'size is capped', blueyvatar_avatar_url( 'https://x.test', $ada, array( 'size' => 99999 ) ), "https://x.test/avatar/$ada?s=2048" );
check( 'unknown style dropped', blueyvatar_avatar_url( 'https://x.test', $ada, array( 'style' => 'https://evil.test/a.png' ) ), "https://x.test/avatar/$ada" );
check( 'unknown rating dropped', blueyvatar_avatar_url( 'https://x.test', $ada, array( 'rating' => 'zz' ) ), "https://x.test/avatar/$ada" );
$md5 = md5( 'ada@example.com' );
check( '32-hex MD5 hash is accepted', blueyvatar_avatar_url( 'https://x.test', $md5 ), "https://x.test/avatar/$md5" );

$threw = false;
try {
	blueyvatar_avatar_url( 'https://x.test', 'ada@example.com' );
} catch ( InvalidArgumentException $e ) {
	$threw = true;
}
check( 'raw email is rejected as a hash', $threw, true );
$threw = false;
try {
	blueyvatar_avatar_url( 'https://x.test', sha1( 'ada@example.com' ) );
} catch ( InvalidArgumentException $e ) {
	$threw = true;
}
check( '40-hex hash is rejected', $threw, true );

// Machine-readable output for the JavaScript parity test in apps/web/lib/wordpress-plugin.test.ts.
if ( in_array( '--json', $argv, true ) ) {
	echo json_encode(
		array(
			'hash' => blueyvatar_email_hash( ' Ada@Example.com ' ),
			'url'  => blueyvatar_avatar_url( 'https://img.blueyvatar.com', blueyvatar_email_hash( 'ada@example.com' ), array( 'size' => 96, 'style' => 'identicon', 'rating' => 'pg' ) ),
		)
	);
	exit( $failures ? 1 : 0 );
}

if ( $failures ) {
	fwrite( STDERR, "$failures failure(s)\n" );
	exit( 1 );
}
echo "ok\n";
