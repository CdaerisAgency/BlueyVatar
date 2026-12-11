# frozen_string_literal: true

require "json"

RSpec.describe DiscourseBlueyvatar::UrlRewriter do
  let(:hash) { "0bc83cb571cd1c50ba6f3e8a78ef1346" }
  let(:gravatar_url) do
    "https://www.gravatar.com/avatar/#{hash}.png?s=360&d=404&reset_cache=abc12"
  end

  def rewrite(url, **opts)
    described_class.rewrite(
      url,
      **{
        gravatar_base_url: "www.gravatar.com",
        base_url: "https://img.blueyvatar.com",
        default_image: "404",
      }.merge(opts),
    )
  end

  it "moves the Gravatar request to the BlueyVatar host and keeps path and query" do
    expect(rewrite(gravatar_url)).to eq(
      "https://img.blueyvatar.com/avatar/#{hash}.png?s=360&d=404&reset_cache=abc12",
    )
  end

  it "ignores a trailing slash on the base URL" do
    expect(rewrite(gravatar_url, base_url: "https://img.blueyvatar.com/")).to start_with(
      "https://img.blueyvatar.com/avatar/",
    )
  end

  it "accepts a self-hosted origin with a port" do
    expect(rewrite(gravatar_url, base_url: "https://avatars.example.org:8443")).to start_with(
      "https://avatars.example.org:8443/avatar/",
    )
  end

  it "swaps d=404 for a chosen default style" do
    expect(rewrite(gravatar_url, default_image: "identicon")).to eq(
      "https://img.blueyvatar.com/avatar/#{hash}.png?s=360&d=identicon&reset_cache=abc12",
    )
  end

  it "keeps d=404 when the default style is not a known value" do
    expect(rewrite(gravatar_url, default_image: "https://evil.test/a.png")).to include("&d=404&")
  end

  it "follows a customized gravatar_base_url" do
    url = "https://avatars.forum.test/avatar/#{hash}.png?s=360&d=404&reset_cache=abc12"
    expect(rewrite(url, gravatar_base_url: "avatars.forum.test")).to start_with(
      "https://img.blueyvatar.com/avatar/",
    )
  end

  it "leaves other URLs alone" do
    other = "https://example.com/avatar/#{hash}.png?s=360&d=404"
    expect(rewrite(other)).to eq(other)
    path = "https://www.gravatar.com/other/#{hash}.png"
    expect(rewrite(path)).to eq(path)
  end

  it "leaves the URL alone when the base URL is unusable" do
    ["", "http://img.blueyvatar.com", "https://img.blueyvatar.com/?x=1", "javascript:x"].each do |bad|
      expect(rewrite(gravatar_url, base_url: bad)).to eq(gravatar_url)
    end
  end

  JSON.parse(File.read(File.expand_path("../../../sdk-test-vectors.json", __dir__)))["baseUrl"].each do |vector|
    it "applies the shared base URL rule: #{vector["name"]}" do
      result = rewrite(gravatar_url, base_url: vector["input"])
      if vector["expected"]
        expect(result).to start_with("#{vector["expected"]}/avatar/")
      else
        expect(result).to eq(gravatar_url)
      end
    end
  end
end
