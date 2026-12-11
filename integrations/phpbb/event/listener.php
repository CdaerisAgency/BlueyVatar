<?php
/**
 * Rewrites phpBB Gravatar URLs so they point at a BlueyVatar delivery host.
 *
 * @package cdaeris/blueyvatar
 * @license Apache-2.0
 */

namespace cdaeris\blueyvatar\event;

use cdaeris\blueyvatar\core\url_builder;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;

class listener implements EventSubscriberInterface
{
	/** @var \phpbb\config\config */
	protected $config;

	public function __construct(\phpbb\config\config $config)
	{
		$this->config = $config;
	}

	public static function getSubscribedEvents()
	{
		return [
			'core.get_gravatar_url_after' => 'rewrite_gravatar_url',
		];
	}

	/**
	 * Event arguments are `row` (user or group data, with the Gravatar email in `avatar` and the
	 * size in `avatar_width` and `avatar_height`) and `url` (the URL phpBB built).
	 * When there is no usable email or the saved base URL is invalid, the URL stays as phpBB built it.
	 *
	 * @param \phpbb\event\data $event
	 */
	public function rewrite_gravatar_url($event)
	{
		$row = $event['row'];
		$email = isset($row['avatar']) ? (string) $row['avatar'] : '';
		if (trim($email) === '')
		{
			return;
		}

		$base_url = isset($this->config['cdaeris_blueyvatar_base_url']) && $this->config['cdaeris_blueyvatar_base_url'] !== ''
			? (string) $this->config['cdaeris_blueyvatar_base_url']
			: url_builder::DEFAULT_BASE_URL;
		$style = isset($this->config['cdaeris_blueyvatar_default']) ? (string) $this->config['cdaeris_blueyvatar_default'] : url_builder::DEFAULT_STYLE;
		$rating = isset($this->config['cdaeris_blueyvatar_rating']) ? (string) $this->config['cdaeris_blueyvatar_rating'] : url_builder::DEFAULT_RATING;
		$force_default = !empty($this->config['cdaeris_blueyvatar_force_default']);

		$width = isset($row['avatar_width']) ? (int) $row['avatar_width'] : 0;
		$height = isset($row['avatar_height']) ? (int) $row['avatar_height'] : 0;

		try
		{
			$event['url'] = url_builder::avatar_url($base_url, url_builder::email_hash($email), [
				'size' => max($width, $height),
				'style' => $style,
				'rating' => $rating,
				'force_default' => $force_default,
			]);
		}
		catch (\InvalidArgumentException $e)
		{
			// Leave phpBB's own URL in place.
		}
	}
}
