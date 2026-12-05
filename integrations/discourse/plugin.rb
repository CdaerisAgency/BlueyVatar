# frozen_string_literal: true

# name: discourse-blueyvatar
# about: Fetches member avatars from a BlueyVatar delivery host instead of Gravatar.
# version: 0.1.0
# authors: Cdaeris Agency
# url: https://github.com/CdaerisAgency/BlueyVatar/tree/main/integrations/discourse
# required_version: 3.0.0

enabled_site_setting :blueyvatar_avatars_enabled

module ::DiscourseBlueyvatar
  PLUGIN_NAME = "discourse-blueyvatar"
end

require_relative "lib/discourse_blueyvatar/url_rewriter"
require_relative "lib/discourse_blueyvatar/file_helper_patch"

after_initialize do
  # Discourse builds the Gravatar request inside UserAvatar#download_gravatar!
  # and sends it through FileHelper.download. The patch rewrites only that one
  # request while the plugin is enabled. See README.md for the source links.
  reloadable_patch { FileHelper.singleton_class.prepend(DiscourseBlueyvatar::FileHelperPatch) }
end
