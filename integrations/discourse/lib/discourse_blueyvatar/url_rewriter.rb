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

    # The base URL rule shared by every BlueyVatar plugin: https, a host name, an optional port (1 to 65535), and an
    # optional path. Case-insensitive.
    BASE_URL_PATTERN = %r{\Ahttps://((?:[a-z0-9-]+\.)*[a-z0-9-]+)(?::(6553[0-5]|655[0-2][0-9]|65[0-4][0-9]{2}|6[0-4][0-9]{3}|[1-5][0-9]{4}|[1-9][0-9]{0,3}))?((?:/[a-z0-9._~!$&()*+,;=:@%\x27/-]*)?)\z}i

    # Returns the base URL as an https origin plus any path, with a lowercase host and no trailing slash,
    # or nil when it is not usable.
    def self.normalize_base_url(value)
      match = BASE_URL_PATTERN.match(value.to_s.strip)
      return nil unless match

      port = match[2] ? ":#{match[2]}" : ""
      "https://#{match[1].downcase}#{port}#{match[3].sub(%r{/+\z}, "")}"
    end

    # Returns the rewritten URL, or the original URL when it is not the
    # Gravatar avatar request or when the settings are not usable.
    def self.rewrite(url, gravatar_base_url:, base_url:, default_image: "404")
      return url unless url.is_a?(String) && gravatar_base_url.present?

      prefix = "https://#{gravatar_base_url}"
      return url unless url.start_with?("#{prefix}/avatar/")

      origin = normalize_base_url(base_url)
      return url unless origin

      rewritten = "#{origin}#{url.delete_prefix(prefix)}"
      return rewritten if default_image == "404" || !DEFAULT_IMAGES.include?(default_image)

      rewritten.sub("&d=404&", "&d=#{default_image}&")
    end
  end
end
