<?php
/**
 * Adds the two settings and the ACP page.
 *
 * @package cdaeris/blueyvatar
 * @license Apache-2.0
 */

namespace cdaeris\blueyvatar\migrations;

class install_settings extends \phpbb\db\migration\migration
{
	public function effectively_installed()
	{
		return isset($this->config['cdaeris_blueyvatar_base_url']);
	}

	public static function depends_on()
	{
		return ['\phpbb\db\migration\data\v330\v330'];
	}

	public function update_data()
	{
		return [
			['config.add', ['cdaeris_blueyvatar_base_url', 'https://img.blueyvatar.com']],
			['config.add', ['cdaeris_blueyvatar_default', 'identicon']],
			['module.add', ['acp', 'ACP_CAT_DOT_MODS', 'ACP_BLUEYVATAR_TITLE']],
			['module.add', ['acp', 'ACP_BLUEYVATAR_TITLE', [
				'module_basename' => '\cdaeris\blueyvatar\acp\main_module',
				'modes' => ['settings'],
			]]],
		];
	}
}
