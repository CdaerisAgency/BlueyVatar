# frozen_string_literal: true

RSpec.describe "BlueyVatar avatar download" do
  fab!(:user)
  let(:avatar) { user.user_avatar }
  let(:size) { Discourse.avatar_sizes.max }

  before do
    stub_request(:get, %r{https://www\.gravatar\.com/avatar/}).to_return(status: 404, body: "")
    stub_request(:get, %r{https://img\.blueyvatar\.com/avatar/}).to_return(status: 404, body: "")
  end

  context "when the plugin is disabled" do
    before { SiteSetting.blueyvatar_avatars_enabled = false }

    it "still asks Gravatar" do
      avatar.update_gravatar!

      expect(
        a_request(:get, %r{https://www\.gravatar\.com/avatar/#{user.email_hash}\.png}),
      ).to have_been_made
      expect(a_request(:get, %r{img\.blueyvatar\.com})).not_to have_been_made
    end
  end

  context "when the plugin is enabled" do
    before { SiteSetting.blueyvatar_avatars_enabled = true }

    it "asks the BlueyVatar host with the MD5 email hash and d=404" do
      avatar.update_gravatar!

      expect(
        a_request(
          :get,
          %r{\Ahttps://img\.blueyvatar\.com/avatar/#{user.email_hash}\.png\?s=#{size}&d=404&},
        ),
      ).to have_been_made
      expect(a_request(:get, %r{www\.gravatar\.com})).not_to have_been_made
    end

    it "uses the configured base URL" do
      SiteSetting.blueyvatar_base_url = "https://avatars.example.org"
      stub_request(:get, %r{https://avatars\.example\.org/avatar/}).to_return(status: 404, body: "")

      avatar.update_gravatar!

      expect(a_request(:get, %r{\Ahttps://avatars\.example\.org/avatar/})).to have_been_made
    end

    it "uses the configured default image" do
      SiteSetting.blueyvatar_default_image = "identicon"

      avatar.update_gravatar!

      expect(a_request(:get, %r{img\.blueyvatar\.com/avatar/.*&d=identicon&})).to have_been_made
    end

    it "treats a 404 as no avatar and creates no upload" do
      expect { avatar.update_gravatar! }.not_to change { Upload.count }
    end

    it "stores the image when BlueyVatar returns one" do
      stub_request(:get, %r{https://img\.blueyvatar\.com/avatar/}).to_return(
        body: File.binread(file_from_fixtures("logo.png")),
      )

      expect { avatar.update_gravatar! }.to change { Upload.count }.by(1)
      expect(avatar.reload.gravatar_upload).to eq(Upload.last)
    end
  end

  describe "site settings" do
    it "is off by default and points at the hosted service" do
      expect(SiteSetting.blueyvatar_avatars_enabled).to eq(false)
      expect(SiteSetting.blueyvatar_base_url).to eq("https://img.blueyvatar.com")
      expect(SiteSetting.blueyvatar_default_image).to eq("404")
    end

    it "rejects a base URL that is not https or has a query" do
      expect { SiteSetting.blueyvatar_base_url = "http://img.blueyvatar.com" }.to raise_error(
        Discourse::InvalidParameters,
      )
      expect { SiteSetting.blueyvatar_base_url = "https://img.blueyvatar.com/?x=1" }.to raise_error(
        Discourse::InvalidParameters,
      )
    end
  end
end
