<?php
/**
 * Adds the maximum rating and always-default settings. Runs after install_settings.
 *
 * @package cdaeris/blueyvatar
 * @license Apache-2.0
 */

namespace cdaeris\blueyvatar\migrations;

class install_display_settings extends \phpbb\db\migration\migration
{
	public function effectively_installed()
	{
		return isset($this->config['cdaeris_blueyvatar_rating']);
	}

	public static function depends_on()
	{
		return ['\cdaeris\blueyvatar\migrations\install_settings'];
	}

	public function update_data()
	{
		return [
			['config.add', ['cdaeris_blueyvatar_rating', 'g']],
			['config.add', ['cdaeris_blueyvatar_force_default', 0]],
		];
	}
}
