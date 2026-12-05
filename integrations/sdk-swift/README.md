# BlueyVatar for Swift

Builds BlueyVatar avatar and profile URLs on iOS, macOS, tvOS, and watchOS. It mirrors the TypeScript package `@blueyvatar/avatar` (`packages/avatar`): the same option names, defaults, validation messages, and email hashing (`docs/api/hashing-v1.md`). It uses CryptoKit for SHA-256 and has no third-party dependencies.

Mobile apps can already use BlueyVatar image URLs directly. This package is a convenience, not a requirement.

## Install

Add the package in Xcode (File, Add Package Dependencies) or in `Package.swift`:

```swift
dependencies: [
    .package(url: "https://github.com/CdaerisAgency/BlueyVatar", from: "0.1.0"),
],
targets: [
    .target(name: "MyApp", dependencies: [.product(name: "BlueyVatar", package: "BlueyVatar")]),
]
```

The package lives in the `integrations/sdk-swift` subfolder of the monorepo. SwiftPM needs `Package.swift` at the repository root, so a published release uses a mirror repository that holds this folder at its root. The URL above is a placeholder until the owner publishes that mirror. See the owner steps in the pull request. Until then, add the folder as a local package (File, Add Package Dependencies, Add Local).

Requires Swift 5.7 or newer. CryptoKit limits it to Apple platforms: iOS 13, macOS 10.15, tvOS 13, watchOS 6.

## Usage

```swift
import BlueyVatar

let hash = emailHash("Ada@Example.com") // SHA-256 of the trimmed, lowercased email

let url = try avatarUrl(AvatarUrlOptions(hash: hash, size: 128, default: DefaultStyle.identicon.rawValue,
                                         rating: .g, format: .webp, quality: 80, key: "pk_..."))
try avatarUrl(AvatarUrlOptions(handle: "alice.example.com", size: 64))
try avatarUrl(AvatarUrlOptions(did: "did:plc:abc123"))
try profileUrl(ProfileUrlOptions(id: "alice.example.com", key: "pk_..."))
```

`avatarUrl` and `profileUrl` return a `String`. `avatarURL` and `profileURL` return a `URL`.

Options: `hash` (SHA-256 or MD5 hex), `handle`, `did` (exactly one), `size` (1 to 2048), `default` (a style from `DefaultStyle` or an HTTPS URL), `forceDefault`, `rating` (`.g`, `.pg`, `.r`, `.x`), `format` (`.png`, `.jpeg`, `.webp`), `quality` (1 to 100), `key`, `name`, `baseUrl` (default `https://img.blueyvatar.com`). Raw email addresses are never sent: hash them first.

Invalid input throws `BlueyVatarError`, whose `message` matches the TypeScript package. Server tiers still apply to the URLs you build. See https://blueyvatar.com/pricing.

### SwiftUI

```swift
import SwiftUI
import BlueyVatar

AvatarView(AvatarUrlOptions(handle: "alice.example.com"), points: 48)
```

`AvatarView` is an `AsyncImage` in a circle (iOS 15, macOS 12, tvOS 15, watchOS 8). When you do not set `size`, it requests the point size times the display scale. Invalid options show a gray placeholder.

## Tests

```sh
cd integrations/sdk-swift
swift test
```

The tests read `../sdk-test-vectors.json`, which is generated from the TypeScript package. After changing `packages/avatar`, rebuild it and regenerate the vectors:

```sh
pnpm --filter @blueyvatar/avatar build
node integrations/generate-sdk-test-vectors.mjs integrations/sdk-test-vectors.json
```

## Differences from the TypeScript package

- `fromGravatarUrl` and DNS SRV discovery are not included.
- `rating` and `format` are enums, so an invalid value cannot be built. The TypeScript checks for those two exist only for untyped callers.
- Free functions `emailHash`, `avatarUrl`, and `profileUrl` match the TypeScript names. `emailHash` is synchronous.

## License

Apache-2.0, the same as the WordPress plugin. See `LICENSE`.
