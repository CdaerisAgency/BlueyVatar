<?php

use Cdaeris\Blueyvatar\BlueyvatarDriver;
use Flarum\Api\Resource;
use Flarum\Extend;
use Flarum\User\User;

return [
    // Registers the "blueyvatar" choice for the core avatar_driver setting.
    (new Extend\User())
        ->avatarDriver('blueyvatar', BlueyvatarDriver::class),

    (new Extend\Settings())
        ->default('cdaeris-blueyvatar.base_url', 'https://img.blueyvatar.com')
        ->default('cdaeris-blueyvatar.default_style', 'identicon')
        ->default('cdaeris-blueyvatar.keep_uploaded', true),

    (new Extend\Frontend('admin'))
        ->js(__DIR__ . '/js/dist/admin.js'),

    new Extend\Locales(__DIR__ . '/locale'),

    // When an admin turns "keep uploads" off, the driver answers even for members who uploaded a picture.
    (new Extend\ApiResource(Resource\UserResource::class))
        ->field('avatarUrl', fn ($field) => $field->get(function (User $user) {
            $settings = resolve('flarum.settings');
            if ($settings->get('avatar_driver') === 'blueyvatar' && ! $settings->get('cdaeris-blueyvatar.keep_uploaded')) {
                return resolve(BlueyvatarDriver::class)->avatarUrl($user) ?? $user->avatar_url;
            }

            return $user->avatar_url;
        }))
        ->field('avatarSrcset', fn ($field) => $field->get(function (User $user) {
            $settings = resolve('flarum.settings');
            if ($settings->get('avatar_driver') === 'blueyvatar' && ! $settings->get('cdaeris-blueyvatar.keep_uploaded')) {
                return null;
            }

            return $user->avatar_srcset;
        })),
];
