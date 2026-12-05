# frozen_string_literal: true

module DiscourseBlueyvatar
  # Turns the request Discourse builds for Gravatar into the same request on a
  # BlueyVatar delivery host. Pure string work, no network and no database, so
  # it is easy to test.
  #
  # Discourse (app/models/user_avatar.rb, download_gravatar!) asks for:
  #   https://{gravatar_base_url}/avatar/{md5}.png?s={size}&d=404&reset_cache={token}
  module UrlRewriter
    # Values BlueyVatar accepts for `d` that need no extra parameter.
    DEFAULT_IMAGES = %w[404 mp identicon monsterid wavatar retro robohash pagan blank].freeze

    # An origin only: https, a host name, an optional port, no path.
    BASE_URL_PATTERN = %r{\Ahttps://[A-Za-z0-9.-]+(:[0-9]+)?\z}

    # Returns the rewritten URL, or the original URL when it is not the
    # Gravatar avatar request or when the settings are not usable.
    def self.rewrite(url, gravatar_base_url:, base_url:, default_image: "404")
      return url unless url.is_a?(String) && gravatar_base_url.present?

      prefix = "https://#{gravatar_base_url}"
      return url unless url.start_with?("#{prefix}/avatar/")

      origin = base_url.to_s.strip.chomp("/")
      return url unless origin.match?(BASE_URL_PATTERN)

      rewritten = "#{origin}#{url.delete_prefix(prefix)}"
      return rewritten if default_image == "404" || !DEFAULT_IMAGES.include?(default_image)

      rewritten.sub("&d=404&", "&d=#{default_image}&")
    end
  end
end
