import Extend from 'flarum/common/extenders';
import app from 'flarum/admin/app';

const t = (key: string) => app.translator.trans(`cdaeris-blueyvatar.admin.${key}`, {}, true);

export default [
  new Extend.Admin()
    .setting(() => ({
      setting: 'cdaeris-blueyvatar.base_url',
      label: t('base_url_label'),
      help: t('base_url_help'),
      type: 'text',
    }))
    .setting(() => ({
      setting: 'cdaeris-blueyvatar.default_style',
      label: t('default_style_label'),
      help: t('default_style_help'),
      type: 'select',
      options: {
        identicon: 'identicon',
        mp: 'mp (silhouette)',
        monsterid: 'monsterid',
        wavatar: 'wavatar',
        retro: 'retro',
        robohash: 'robohash',
        pagan: 'pagan',
        initials: 'initials',
        blank: 'blank',
        '404': '404 (no image)',
      },
      default: 'identicon',
    }))
    .setting(() => ({
      setting: 'cdaeris-blueyvatar.keep_uploaded',
      label: t('keep_uploaded_label'),
      help: t('keep_uploaded_help'),
      type: 'boolean',
    })),
];
