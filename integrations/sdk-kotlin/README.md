# BlueyVatar for Kotlin

Builds BlueyVatar avatar and profile URLs on Android and the JVM. It mirrors the TypeScript package `@blueyvatar/avatar` (`packages/avatar`): the same option names, defaults, validation messages, and email hashing (`docs/api/hashing-v1.md`). It uses `java.security.MessageDigest` for SHA-256 and has no dependencies beyond the Kotlin standard library.

Mobile apps can already use BlueyVatar image URLs directly. This library is a convenience, not a requirement.

## Install

Not published yet. The coordinates below are what the owner publishes (see the owner steps in the pull request):

```kotlin
dependencies {
    implementation("com.blueyvatar:avatar:0.1.0")
}
```

Until then, build it locally and publish to your local Maven repository:

```sh
cd integrations/sdk-kotlin
gradle publishToMavenLocal
```

Then add `mavenLocal()` to your repositories. It needs Gradle 8.5 or newer and a JDK 17 toolchain. No Gradle wrapper is checked in.

## Usage

```kotlin
import com.blueyvatar.avatar.*

val hash = emailHash("Ada@Example.com") // SHA-256 of the trimmed, lowercased email

avatarUrl(AvatarUrlOptions(hash = hash, size = 128, default = DefaultStyle.IDENTICON.value,
    rating = Rating.G, format = Format.WEBP, quality = 80, key = "pk_..."))
avatarUrl(AvatarUrlOptions(handle = "alice.example.com", size = 64))
avatarUrl(AvatarUrlOptions(did = "did:plc:abc123"))
profileUrl(ProfileUrlOptions(id = "alice.example.com", key = "pk_..."))
```

Both functions return a `String`. Pass it to your image loader (Coil, Glide, Picasso).

Options: `hash` (SHA-256 or MD5 hex), `handle`, `did` (exactly one), `size` (1 to 2048), `default` (a style from `DefaultStyle` or an HTTPS URL), `forceDefault`, `rating` (`Rating.G`, `PG`, `R`, `X`), `format` (`Format.PNG`, `JPEG`, `WEBP`), `quality` (1 to 100), `key`, `name`, `baseUrl` (default `https://img.blueyvatar.com`). Raw email addresses are never sent: hash them first.

Invalid input throws `IllegalArgumentException`, whose message matches the TypeScript package. Server tiers still apply to the URLs you build. See https://blueyvatar.com/pricing.

## Tests

```sh
cd integrations/sdk-kotlin
gradle test
```

The tests (JUnit 5) read `../sdk-test-vectors.json`, which is generated from the TypeScript package. After changing `packages/avatar`, rebuild it and regenerate the vectors:

```sh
pnpm --filter @blueyvatar/avatar build
node integrations/generate-sdk-test-vectors.mjs integrations/sdk-test-vectors.json
```

## Differences from the TypeScript package

- `fromGravatarUrl` and DNS SRV discovery are not included.
- `rating` and `format` are enums, so an invalid value cannot be built. The TypeScript checks for those two exist only for untyped callers.
- Functions `emailHash`, `avatarUrl`, and `profileUrl` match the TypeScript names. `emailHash` is synchronous.

## License

Apache-2.0, the same as the WordPress plugin. See `LICENSE`.
