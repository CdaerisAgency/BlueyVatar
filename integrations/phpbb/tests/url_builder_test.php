<?php
/**
 * Run from integrations/phpbb: composer install && vendor/bin/phpunit
 * Needs no phpBB. Mirrors integrations/wordpress/tests/test-url.php.
 */

use cdaeris\blueyvatar\core\url_builder;
use PHPUnit\Framework\TestCase;

class url_builder_test extends TestCase
{
	private function ada(): string
	{
		// Known SHA-256 of "ada@example.com" (same value the JavaScript package test uses).
		return hash('sha256', 'ada@example.com');
	}

	public function test_hash_normalizes_case_and_whitespace()
	{
		$this->assertSame($this->ada(), url_builder::email_hash("  Ada@Example.COM \n"));
		$this->assertSame(1, preg_match('/^[0-9a-f]{64}$/', $this->ada()));
	}

	public function test_ascii_lowercase_and_trim()
	{
		$this->assertSame('ada@example.com', url_builder::normalize_email(" \tAda@Example.COM\n"));
	}

	public function test_unicode_lowercase()
	{
		if (!function_exists('mb_strtolower'))
		{
			$this->markTestSkipped('mbstring is not loaded');
		}
		$this->assertSame('élise@example.com', url_builder::normalize_email(' ÉLISE@Example.com '));
	}

	public function test_bare_url()
	{
		$this->assertSame('https://img.blueyvatar.com/avatar/' . $this->ada(), url_builder::avatar_url('https://img.blueyvatar.com', $this->ada()));
	}

	public function test_full_url_param_order_matches_javascript_package()
	{
		$this->assertSame(
			'https://img.blueyvatar.com/avatar/' . $this->ada() . '?s=96&d=identicon',
			url_builder::avatar_url('https://img.blueyvatar.com/', $this->ada(), ['size' => 96, 'style' => 'identicon'])
		);
	}

	public function test_size_is_capped()
	{
		$this->assertSame('https://x.test/avatar/' . $this->ada() . '?s=2048', url_builder::avatar_url('https://x.test', $this->ada(), ['size' => 99999]));
	}

	public function test_zero_size_is_omitted()
	{
		$this->assertSame('https://x.test/avatar/' . $this->ada(), url_builder::avatar_url('https://x.test', $this->ada(), ['size' => 0]));
	}

	public function test_unknown_style_is_dropped()
	{
		$this->assertSame('https://x.test/avatar/' . $this->ada(), url_builder::avatar_url('https://x.test', $this->ada(), ['style' => 'https://evil.test/a.png']));
	}

	public function test_raw_email_is_rejected_as_a_hash()
	{
		$this->expectException(\InvalidArgumentException::class);
		url_builder::avatar_url('https://x.test', 'ada@example.com');
	}

	public function test_uppercase_hash_is_rejected()
	{
		$this->expectException(\InvalidArgumentException::class);
		url_builder::avatar_url('https://x.test', strtoupper($this->ada()));
	}

	/**
	 * @dataProvider bad_base_urls
	 */
	public function test_bad_base_url_is_rejected($base)
	{
		$this->assertNull(url_builder::normalize_base_url($base));
		$this->expectException(\InvalidArgumentException::class);
		url_builder::avatar_url($base, $this->ada());
	}

	public function bad_base_urls()
	{
		return [
			'http' => ['http://img.blueyvatar.com'],
			'protocol relative' => ['//img.blueyvatar.com'],
			'no scheme' => ['img.blueyvatar.com'],
			'query' => ['https://x.test/?a=1'],
			'credentials' => ['https://user:pw@x.test'],
			'javascript' => ['javascript:alert(1)'],
			'empty' => [''],
		];
	}

	public function test_shared_base_url_vectors()
	{
		$shared = json_decode(file_get_contents(__DIR__ . '/../../sdk-test-vectors.json'), true);
		$cases = $shared['baseUrl'] ?? [];
		$this->assertNotEmpty($cases);
		foreach ($cases as $case)
		{
			$this->assertSame($case['expected'], url_builder::normalize_base_url($case['input']), $case['name']);
		}
	}

	public function test_base_url_with_path_keeps_it()
	{
		$this->assertSame('https://x.test/p/avatar/' . $this->ada(), url_builder::avatar_url('https://x.test/p/', $this->ada()));
	}
}
