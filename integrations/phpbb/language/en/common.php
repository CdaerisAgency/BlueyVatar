<?php
/**
 * Strings for the settings page (U.S. English).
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
	'ACP_BLUEYVATAR_EXPLAIN' => 'Members who choose the Gravatar avatar type get their image from BlueyVatar instead of Gravatar. Each email address is lowercased, trimmed, and hashed with SHA-256 on this server, so the address never appears in a page or a URL. The Gravatar avatar type must be enabled under Avatar settings.',
	'ACP_BLUEYVATAR_BASE_URL' => 'Delivery base URL',
	'ACP_BLUEYVATAR_BASE_URL_EXPLAIN' => 'HTTPS only. Leave empty to use https://img.blueyvatar.com. Self-hosters enter their own host.',
	'ACP_BLUEYVATAR_DEFAULT' => 'Default image',
	'ACP_BLUEYVATAR_DEFAULT_EXPLAIN' => 'Shown to members who have no BlueyVatar profile with a verified email.',
	'ACP_BLUEYVATAR_SAVED' => 'BlueyVatar settings saved.',
	'ACP_BLUEYVATAR_BAD_URL' => 'The delivery base URL must be an absolute https URL with no query string or fragment.',
	'ACP_BLUEYVATAR_BAD_STYLE' => 'Choose a default image from the list.',
	'ACP_BLUEYVATAR_RATING' => 'Maximum rating',
	'ACP_BLUEYVATAR_RATING_EXPLAIN' => 'The highest rating of avatar to show. G is the default.',
	'ACP_BLUEYVATAR_FORCE_DEFAULT' => 'Always show the default image',
	'ACP_BLUEYVATAR_FORCE_DEFAULT_EXPLAIN' => 'Shows the default image to everyone, including members with a BlueyVatar profile. Off by default.',
	'ACP_BLUEYVATAR_BAD_RATING' => 'Choose a maximum rating from the list.',
]);
