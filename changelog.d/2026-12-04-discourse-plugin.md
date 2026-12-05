### Added
- `integrations/discourse`: a Discourse plugin with an admin setting to fetch member avatars from BlueyVatar instead of Gravatar, plus base URL and default image settings. It changes the address of Discourse's own Gravatar download, so no Rails console or `app.yml` edit is needed. It has RSpec specs but has not been run against a live forum yet.
