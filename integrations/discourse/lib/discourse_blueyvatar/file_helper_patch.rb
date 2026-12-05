# frozen_string_literal: true

module DiscourseBlueyvatar
  # Prepended to FileHelper's singleton class. UserAvatar#download_gravatar!
  # always passes tmp_file_name: "gravatar", which narrows this to the avatar
  # download and leaves every other FileHelper.download call alone.
  module FileHelperPatch
    GRAVATAR_TMP_FILE_NAME = "gravatar"

    def download(url, **kwargs, &block)
      if SiteSetting.blueyvatar_avatars_enabled && kwargs[:tmp_file_name] == GRAVATAR_TMP_FILE_NAME
        url =
          DiscourseBlueyvatar::UrlRewriter.rewrite(
            url,
            gravatar_base_url: SiteSetting.gravatar_base_url,
            base_url: SiteSetting.blueyvatar_base_url,
            default_image: SiteSetting.blueyvatar_default_image,
          )
      end

      super(url, **kwargs, &block)
    end
  end
end
