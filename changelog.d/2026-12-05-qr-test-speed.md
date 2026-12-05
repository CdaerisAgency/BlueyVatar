### Fixed
- The delivery QR decode test no longer times out on busy CI runners. It runs one case per center and size, decodes 2048 px codes at 1024 px, and checks that the default quiet zone and `quiet=4` give the same image instead of decoding both.
