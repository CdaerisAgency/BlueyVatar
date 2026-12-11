<?php
/**
 * ACP page for the delivery base URL, the default image style, the maximum rating, and the always-default flag.
 *
 * @package cdaeris/blueyvatar
 * @license Apache-2.0
 */

namespace cdaeris\blueyvatar\acp;

use cdaeris\blueyvatar\core\url_builder;

class main_module
{
	public $u_action;
	public $tpl_name;
	public $page_title;

	public function main($id, $mode)
	{
		global $config, $request, $template, $user;

		$user->add_lang_ext('cdaeris/blueyvatar', 'common');
		$this->tpl_name = 'acp_blueyvatar_body';
		$this->page_title = $user->lang('ACP_BLUEYVATAR_TITLE');
		add_form_key('cdaeris_blueyvatar');

		if ($request->is_set_post('submit'))
		{
			if (!check_form_key('cdaeris_blueyvatar'))
			{
				trigger_error('FORM_INVALID', E_USER_WARNING);
			}

			$base_url = trim($request->variable('cdaeris_blueyvatar_base_url', ''));
			$style = $request->variable('cdaeris_blueyvatar_default', '');
			$rating = $request->variable('cdaeris_blueyvatar_rating', '');
			$force_default = $request->variable('cdaeris_blueyvatar_force_default', 0);

			if ($base_url === '')
			{
				$base_url = url_builder::DEFAULT_BASE_URL;
			}
			$normalized = url_builder::normalize_base_url($base_url);
			if ($normalized === null)
			{
				trigger_error($user->lang('ACP_BLUEYVATAR_BAD_URL') . adm_back_link($this->u_action), E_USER_WARNING);
			}
			if (!in_array($style, url_builder::STYLES, true))
			{
				trigger_error($user->lang('ACP_BLUEYVATAR_BAD_STYLE') . adm_back_link($this->u_action), E_USER_WARNING);
			}
			if (!in_array($rating, url_builder::RATINGS, true))
			{
				trigger_error($user->lang('ACP_BLUEYVATAR_BAD_RATING') . adm_back_link($this->u_action), E_USER_WARNING);
			}

			$config->set('cdaeris_blueyvatar_base_url', $normalized);
			$config->set('cdaeris_blueyvatar_default', $style);
			$config->set('cdaeris_blueyvatar_rating', $rating);
			$config->set('cdaeris_blueyvatar_force_default', $force_default ? 1 : 0);
			trigger_error($user->lang('ACP_BLUEYVATAR_SAVED') . adm_back_link($this->u_action));
		}

		$template->assign_vars([
			'U_ACTION' => $this->u_action,
			'BLUEYVATAR_BASE_URL' => $config['cdaeris_blueyvatar_base_url'],
			'BLUEYVATAR_DEFAULT_BASE_URL' => url_builder::DEFAULT_BASE_URL,
			'S_FORCE_DEFAULT' => (bool) $config['cdaeris_blueyvatar_force_default'],
		]);
		foreach (url_builder::STYLES as $option)
		{
			$template->assign_block_vars('styles', [
				'VALUE' => $option,
				'SELECTED' => $option === $config['cdaeris_blueyvatar_default'],
			]);
		}
		foreach (url_builder::RATINGS as $option)
		{
			$template->assign_block_vars('ratings', [
				'VALUE' => $option,
				'SELECTED' => $option === $config['cdaeris_blueyvatar_rating'],
			]);
		}
	}
}
