=== BlueyVatar Avatars ===
Contributors: OWNER_WPORG_USERNAME
Tags: avatar, privacy, comments, profile picture, identicon
Requires at least: 5.8
Tested up to: 7.1
Requires PHP: 7.4
Stable tag: 0.1.0
License: Apache-2.0
License URI: https://www.apache.org/licenses/LICENSE-2.0

Serve WordPress avatars from a BlueyVatar delivery host. Emails are hashed with SHA-256 on your server and never appear in a URL.

== Description ==

BlueyVatar Avatars changes the avatar URL that WordPress builds so it points at a BlueyVatar delivery host instead of Gravatar. Each email address is trimmed, lowercased, and hashed with SHA-256 on your server. The address itself never appears in a URL, a log line, or a page.

* Works with comments, author boxes, and anywhere WordPress calls `get_avatar_url`.
* Settings under Settings, Discussion: delivery base URL, default style, and maximum rating.
* Adds `referrerpolicy="no-referrer"` to avatar images, so browsers do not tell the delivery host which page showed the avatar.
* Leaves a URL alone when WordPress gives the plugin only a Gravatar hash, because a SHA-256 hash cannot be made from another hash.
* Self-hosting: point the delivery base URL at your own BlueyVatar host.

A person sees their own picture when they have a BlueyVatar profile with a verified email address. Everyone else gets the default style you choose.

This plugin is not affiliated with Gravatar or Automattic.

Source code and issue tracker: https://github.com/CdaerisAgency/BlueyVatar (folder `integrations/wordpress`).

== External services ==

This plugin relies on an external image service, the BlueyVatar delivery host, to show avatars. By default that host is https://img.blueyvatar.com, run by BlueyVatar (https://blueyvatar.com). You can change it to your own host under Settings, Discussion.

What is sent and when:

* The plugin itself makes no requests from your server. It only rewrites avatar image URLs in the pages WordPress renders.
* Each time a page that shows an avatar is viewed, the visitor's browser loads the avatar image from the delivery host.
* The image URL holds the SHA-256 hash of the email address of the user or commenter whose avatar is shown, the image size, the default style, the maximum rating, and, when WordPress asks for it, a flag to always show the default image. It never holds the email address.
* As with any image on the web, the visitor's browser also sends its IP address and user agent to the delivery host. The plugin asks the browser to send no referrer.

BlueyVatar privacy page: https://blueyvatar.com/privacy
BlueyVatar content policy: https://blueyvatar.com/policy

== Installation ==

1. In the WordPress admin, go to Plugins, Add New, search for "BlueyVatar Avatars", and click Install Now. Or upload the `blueyvatar-avatars` folder to `/wp-content/plugins/`.
2. Activate the plugin on the Plugins screen.
3. Open Settings, Discussion, and review the BlueyVatar avatars section.

== Frequently Asked Questions ==

= Does an email address leave my server? =

No. Only the SHA-256 hash of the address is sent, as part of the image URL.

= Why do some people see the default image? =

A person needs a BlueyVatar profile with a verified email address to have an avatar. Everyone else gets the default style.

= Can I use my own BlueyVatar host? =

Yes. Enter its address in the Delivery base URL field under Settings, Discussion. Only HTTPS addresses are accepted.

= Which license applies? =

Apache-2.0. See the LICENSE file.

== Screenshots ==

1. The BlueyVatar avatars settings under Settings, Discussion.
2. Comments showing avatars served by BlueyVatar.

== Changelog ==

= 0.1.0 =
* First release.

== Upgrade Notice ==

= 0.1.0 =
First release.
