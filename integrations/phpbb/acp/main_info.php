<?php
/**
 * @package cdaeris/blueyvatar
 * @license Apache-2.0
 */

namespace cdaeris\blueyvatar\acp;

class main_info
{
	public function module()
	{
		return [
			'filename' => '\cdaeris\blueyvatar\acp\main_module',
			'title' => 'ACP_BLUEYVATAR_TITLE',
			'modes' => [
				'settings' => [
					'title' => 'ACP_BLUEYVATAR_SETTINGS',
					'auth' => 'ext_cdaeris/blueyvatar && acl_a_board',
					'cat' => ['ACP_BLUEYVATAR_TITLE'],
				],
			],
		];
	}
}
