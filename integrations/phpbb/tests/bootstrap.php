<?php
// The URL builder needs no phpBB, so the tests load it directly.
require_once __DIR__ . '/../core/url_builder.php';

if (is_file(__DIR__ . '/../vendor/autoload.php'))
{
	require_once __DIR__ . '/../vendor/autoload.php';
}
