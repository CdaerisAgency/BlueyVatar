<?php
/**
 * BlueyVatar Avatars extension for phpBB.
 *
 * @package cdaeris/blueyvatar
 * @license Apache-2.0
 */

namespace cdaeris\blueyvatar;

class ext extends \phpbb\extension\base
{
	/**
	 * Needs phpBB 3.3 or later and PHP 7.4 or later. The event itself exists since phpBB 3.1.7-RC1,
	 * but the install migration builds on the 3.3.0 migration set.
	 */
	public function is_enableable()
	{
		return phpbb_version_compare(PHPBB_VERSION, '3.3.0', '>=') && version_compare(PHP_VERSION, '7.4.0', '>=');
	}
}
