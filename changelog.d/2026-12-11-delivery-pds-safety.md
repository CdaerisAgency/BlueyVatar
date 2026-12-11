### Fixed

- The image and profile API now reads only from home servers at public https addresses, and it no longer follows redirects from a home server.
- Images over 5 MiB and records over 2 MiB from a home server are refused instead of read in full.
- A profile or QR code requested by DID now shows a handle only when that handle points back to the same DID. Otherwise the handle is empty, and a QR code that needs a handle is not made.
