<?php

namespace Cdaeris\Blueyvatar;

use Flarum\Settings\SettingsRepositoryInterface;
use Flarum\User\Avatar\DriverInterface;
use Flarum\User\User;

/**
 * Avatar driver registered as "blueyvatar". Flarum calls it only for a user with no uploaded avatar
 * (User::getAvatarUrlAttribute returns the upload first). The "keep uploads" admin setting is handled in
 * extend.php, which overrides the API fields when an admin turns it off.
 */
class BlueyvatarDriver implements DriverInterface
{
    public function __construct(private SettingsRepositoryInterface $settings)
    {
    }

    public function avatarUrl(User $user): ?string
    {
        $email = (string) $user->email;
        if (trim($email) === '') {
            return null;
        }

        return UrlBuilder::avatarUrl(
            UrlBuilder::sanitizeBaseUrl($this->settings->get('cdaeris-blueyvatar.base_url')),
            UrlBuilder::emailHash($email),
            ['style' => UrlBuilder::sanitizeStyle($this->settings->get('cdaeris-blueyvatar.default_style'))]
        );
    }

    public function avatarSrcset(User $user): ?string
    {
        // The delivery host resizes with ?s=, but this driver does not know the rendered size, so no srcset.
        return null;
    }
}
