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

	public function test_unicode_whitespace_is_trimmed_like_javascript()
	{
		// U+FEFF and U+00A0 are trimmed by String.prototype.trim; U+0085 is not.
		$this->assertSame('ada@example.com', url_builder::normalize_email("\u{FEFF}\u{00A0}Ada@Example.com"));
		$this->assertSame("\u{0085}ada@example.com", url_builder::normalize_email("\u{0085}Ada@Example.com"));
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

	public function test_md5_hash_is_accepted()
	{
		$md5 = md5('ada@example.com');
		$this->assertSame('https://x.test/avatar/' . $md5, url_builder::avatar_url('https://x.test', $md5));
	}

	public function test_sha1_length_hash_is_rejected()
	{
		$this->expectException(\InvalidArgumentException::class);
		url_builder::avatar_url('https://x.test', sha1('ada@example.com'));
	}

	public function test_unknown_rating_is_dropped()
	{
		$this->assertSame('https://x.test/avatar/' . $this->ada(), url_builder::avatar_url('https://x.test', $this->ada(), ['rating' => 'zz']));
	}

	public function test_rating_and_force_default_follow_size_and_style()
	{
		$this->assertSame(
			'https://x.test/avatar/' . $this->ada() . '?s=96&d=identicon&f=y&r=pg',
			url_builder::avatar_url('https://x.test', $this->ada(), ['size' => 96, 'style' => 'identicon', 'rating' => 'pg', 'force_default' => true])
		);
	}

	public function test_force_default_false_is_omitted()
	{
		$this->assertSame('https://x.test/avatar/' . $this->ada(), url_builder::avatar_url('https://x.test', $this->ada(), ['force_default' => false]));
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

	public function test_shared_email_hash_vectors()
	{
		$shared = json_decode(file_get_contents(__DIR__ . '/../../sdk-test-vectors.json'), true);
		foreach ($shared['emailHash'] as $case)
		{
			$this->assertSame($case['expected'], url_builder::email_hash($case['input']), 'email hash: ' . json_encode($case['input']));
		}
	}

	public function test_shared_avatar_url_vectors()
	{
		$shared = json_decode(file_get_contents(__DIR__ . '/../../sdk-test-vectors.json'), true);
		// Only options phpBB maps: no handle, did, format, quality, name, key, custom baseUrl, uppercase hash, or URL default.
		$option_map = ['size' => 'size', 'default' => 'style', 'rating' => 'rating', 'forceDefault' => 'force_default'];
		$selected = 0;
		foreach ($shared['avatarUrl'] as $case)
		{
			$o = $case['options'];
			if (isset($case['error']) || !isset($o['hash']) || !in_array(strlen($o['hash']), [32, 64], true) || $o['hash'] !== strtolower($o['hash'])
				|| array_diff(array_keys($o), array_merge(['hash'], array_keys($option_map))) !== []
				|| preg_match('/^https?:/i', $o['default'] ?? ''))
			{
				continue;
			}
			$opts = [];
			foreach ($option_map as $from => $to)
			{
				if (array_key_exists($from, $o))
				{
					$opts[$to] = $o[$from];
				}
			}
			$this->assertSame($case['expected'], url_builder::avatar_url('https://img.blueyvatar.com', $o['hash'], $opts), 'avatar url: ' . $case['name']);
			++$selected;
		}
		$this->assertGreaterThanOrEqual(7, $selected);
	}

	public function test_base_url_with_path_keeps_it()
	{
		$this->assertSame('https://x.test/p/avatar/' . $this->ada(), url_builder::avatar_url('https://x.test/p/', $this->ada()));
	}
}
