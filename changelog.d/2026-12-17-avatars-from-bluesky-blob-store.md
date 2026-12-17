### Fixed

- Avatars of accounts on a Bluesky-hosted server load again. That server now sends image requests on to its storage service, and the image host had refused to follow, so it answered with an error instead of the picture. The image host now follows these hand-offs to other public https addresses and still checks the image against its content ID. Image review in the admin area had the same problem and is fixed too.
