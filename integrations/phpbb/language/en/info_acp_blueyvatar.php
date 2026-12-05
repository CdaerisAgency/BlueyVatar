<?php
/**
 * Module titles for the ACP menu (U.S. English).
 *
 * @package cdaeris/blueyvatar
 * @license Apache-2.0
 */

if (!defined('IN_PHPBB'))
{
	exit;
}

if (empty($lang) || !is_array($lang))
{
	$lang = [];
}

$lang = array_merge($lang, [
	'ACP_BLUEYVATAR_TITLE' => 'BlueyVatar Avatars',
	'ACP_BLUEYVATAR_SETTINGS' => 'Settings',
]);
