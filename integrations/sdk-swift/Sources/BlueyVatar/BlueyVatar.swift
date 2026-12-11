// BlueyVatar avatar URL builder for Swift.
//
// Mirrors packages/avatar/src/index.ts: same option names, defaults, validation messages and
// hashing (docs/api/hashing-v1.md). Parameter names follow the delivery API: s, d, r, f, fmt, q, token.
// The shared vectors in integrations/sdk-test-vectors.json keep this file in sync with the TypeScript package.

import CryptoKit
import Foundation

public let defaultBaseUrl = "https://img.blueyvatar.com"

public enum Rating: String {
    case g, pg, r, x
}

public enum Format: String {
    case png, jpeg, webp
}

/// Default styles the API accepts for `d`. `default` on the options is a String so it can also
/// hold an HTTPS URL (Plus and higher); pass `DefaultStyle.identicon.rawValue` for a style.
public enum DefaultStyle: String, CaseIterable {
    case notFound = "404"
    case mp, identicon, monsterid, wavatar, retro, robohash, pagan, initials, blank
}

/// Thrown for input the API would reject with a 400. `message` matches the TypeScript package.
public struct BlueyVatarError: Error, LocalizedError, Equatable {
    public let message: String
    public init(_ message: String) { self.message = message }
    public var errorDescription: String? { message }
}

public struct AvatarUrlOptions: Equatable {
    /// SHA-256 hex (64) or MD5 hex (32) of the email. Use `emailHash(_:)` to compute it.
    public var hash: String?
    /// Handle such as `alice.example.com`.
    public var handle: String?
    /// DID such as `did:plc:abc123`.
    public var did: String?
    /// Square size in pixels, 1 to 2048. Tier caps apply on the server.
    public var size: Int?
    /// Default style (see `DefaultStyle`), or an HTTPS URL on the service allowlist (Plus and higher).
    public var `default`: String?
    /// Always return the default image.
    public var forceDefault: Bool
    public var rating: Rating?
    public var format: Format?
    /// 1 to 100. Ignored for PNG and on the Free tier.
    public var quality: Int?
    /// Publishable key (`pk_...`). Never put a secret key in a URL.
    public var key: String?
    /// Initials source for `d=initials` on hash lookups.
    public var name: String?
    /// Delivery origin. Defaults to https://img.blueyvatar.com.
    public var baseUrl: String?

    public init(
        hash: String? = nil,
        handle: String? = nil,
        did: String? = nil,
        size: Int? = nil,
        default defaultImage: String? = nil,
        forceDefault: Bool = false,
        rating: Rating? = nil,
        format: Format? = nil,
        quality: Int? = nil,
        key: String? = nil,
        name: String? = nil,
        baseUrl: String? = nil
    ) {
        self.hash = hash
        self.handle = handle
        self.did = did
        self.size = size
        self.default = defaultImage
        self.forceDefault = forceDefault
        self.rating = rating
        self.format = format
        self.quality = quality
        self.key = key
        self.name = name
        self.baseUrl = baseUrl
    }
}

public struct ProfileUrlOptions: Equatable {
    /// Handle, DID, or SHA-256 hash. A raw email address is rejected by the API, so it is rejected here too.
    public var id: String
    public var key: String?
    public var baseUrl: String?

    public init(id: String, key: String? = nil, baseUrl: String? = nil) {
        self.id = id
        self.key = key
        self.baseUrl = baseUrl
    }
}

// MARK: - Public API

/// Same normalization as the server: trim, lowercase, SHA-256 hex of the UTF-8 bytes
/// (docs/api/hashing-v1.md). The email is never sent anywhere; only the hash belongs in a URL.
public func emailHash(_ email: String) -> String {
    let normalized = jsTrim(email).lowercased()
    let digest = SHA256.hash(data: Data(normalized.utf8))
    return hexString(Array(digest), uppercase: false)
}

/// Builds an avatar URL. Throws `BlueyVatarError` on input the API would reject with a 400.
public func avatarUrl(_ o: AvatarUrlOptions) throws -> String {
    let present = [o.hash, o.handle, o.did].filter { $0 != nil && $0 != "" }.count
    if present != 1 { throw BlueyVatarError("avatarUrl needs exactly one of hash, handle, or did") }

    var q: [(String, String)] = []
    if let size = o.size {
        if size < 1 || size > 2048 { throw BlueyVatarError("size must be an integer from 1 to 2048") }
        q.append(("s", String(size)))
    }
    if let d = o.default, d != "" {
        let isStyle = DefaultStyle(rawValue: d) != nil
        if !isStyle && !d.lowercased().hasPrefix("https://") {
            throw BlueyVatarError("default must be a known style or an HTTPS URL")
        }
        q.append(("d", d))
    }
    if o.forceDefault { q.append(("f", "y")) }
    if let rating = o.rating { q.append(("r", rating.rawValue)) }
    if let format = o.format { q.append(("fmt", format.rawValue)) }
    if let quality = o.quality {
        if quality < 1 || quality > 100 { throw BlueyVatarError("quality must be an integer from 1 to 100") }
        q.append(("q", String(quality)))
    }
    if let name = o.name, name != "" { q.append(("name", name)) }
    if let key = o.key, key != "" { q.append(("token", key)) }

    let path: String
    if let hash = o.hash, hash != "" {
        let h = hash.lowercased()
        if !isHexHash(h) {
            throw BlueyVatarError("hash must be 64 (SHA-256) or 32 (MD5) hex characters; use emailHash(email)")
        }
        path = "/avatar/\(h)"
    } else {
        let did = (o.did?.isEmpty ?? true) ? nil : o.did
        let handle = (o.handle?.isEmpty ?? true) ? nil : o.handle
        let id = stripAt(jsTrim(did ?? handle ?? ""))
        if did != nil && !isDid(id) {
            throw BlueyVatarError("did must look like did:plc:... or did:web:...")
        }
        if handle != nil && !isHandle(id) {
            throw BlueyVatarError("handle contains invalid characters")
        }
        path = "/u/" + encodeUriComponent(did != nil ? id : id.lowercased())
    }
    let qs = q.map { formEncode($0.0) + "=" + formEncode($0.1) }.joined(separator: "&")
    return origin(o.baseUrl) + path + (qs.isEmpty ? "" : "?" + qs)
}

/// Same as `avatarUrl(_:)` but returns a `URL`.
public func avatarURL(_ o: AvatarUrlOptions) throws -> URL {
    let s = try avatarUrl(o)
    guard let url = URL(string: s) else { throw BlueyVatarError("baseUrl does not produce a valid URL") }
    return url
}

/// URL of the profile JSON endpoint (`/profile/{id}`).
public func profileUrl(_ o: ProfileUrlOptions) throws -> String {
    let id = stripAt(jsTrim(o.id))
    if !isProfileId(id) {
        throw BlueyVatarError("id must be a handle, DID, or SHA-256 hash, not an email address")
    }
    var qs = ""
    if let key = o.key, key != "" { qs = "?token=" + encodeUriComponent(key) }
    return origin(o.baseUrl) + "/profile/" + encodeUriComponent(id) + qs
}

/// Same as `profileUrl(_:)` but returns a `URL`.
public func profileURL(_ o: ProfileUrlOptions) throws -> URL {
    let s = try profileUrl(o)
    guard let url = URL(string: s) else { throw BlueyVatarError("baseUrl does not produce a valid URL") }
    return url
}

// MARK: - Helpers (kept in step with packages/avatar/src/index.ts)

private func origin(_ baseUrl: String?) -> String {
    var s = baseUrl ?? defaultBaseUrl
    while s.hasSuffix("/") { s.removeLast() }
    return s
}

private func stripAt(_ s: String) -> String {
    s.hasPrefix("@") ? String(s.dropFirst()) : s
}

/// JavaScript `String.prototype.trim` whitespace set, so trimming matches the TypeScript package.
private func isJsWhitespace(_ v: UInt32) -> Bool {
    switch v {
    case 0x09...0x0D, 0x20, 0xA0, 0x1680, 0x2000...0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF:
        return true
    default:
        return false
    }
}

private func jsTrim(_ s: String) -> String {
    let scalars = Array(s.unicodeScalars)
    var start = 0
    var end = scalars.count
    while start < end && isJsWhitespace(scalars[start].value) { start += 1 }
    while end > start && isJsWhitespace(scalars[end - 1].value) { end -= 1 }
    var view = String.UnicodeScalarView()
    view.append(contentsOf: scalars[start..<end])
    return String(view)
}

private func isAsciiAlnum(_ b: UInt8) -> Bool {
    (b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x5A) || (b >= 0x61 && b <= 0x7A)
}

private func isHexHash(_ h: String) -> Bool {
    let bytes = Array(h.utf8)
    guard bytes.count == 64 || bytes.count == 32 else { return false }
    return bytes.allSatisfy { ($0 >= 0x30 && $0 <= 0x39) || ($0 >= 0x61 && $0 <= 0x66) }
}

/// `[A-Za-z0-9._:%-]`, used by DIDs and profile ids.
private func isIdChar(_ b: UInt8) -> Bool {
    isAsciiAlnum(b) || b == 0x2E || b == 0x5F || b == 0x3A || b == 0x25 || b == 0x2D
}

private func isDid(_ id: String) -> Bool {
    let rest: Substring
    if id.hasPrefix("did:plc:") {
        rest = id.dropFirst("did:plc:".count)
    } else if id.hasPrefix("did:web:") {
        rest = id.dropFirst("did:web:".count)
    } else {
        return false
    }
    return !rest.isEmpty && rest.utf8.allSatisfy(isIdChar)
}

/// `[a-zA-Z0-9.-]{1,253}`
private func isHandle(_ id: String) -> Bool {
    let bytes = Array(id.utf8)
    return bytes.count >= 1 && bytes.count <= 253 && bytes.allSatisfy { isAsciiAlnum($0) || $0 == 0x2E || $0 == 0x2D }
}

/// `[A-Za-z0-9._:%-]{1,253}`
private func isProfileId(_ id: String) -> Bool {
    let bytes = Array(id.utf8)
    return bytes.count >= 1 && bytes.count <= 253 && bytes.allSatisfy(isIdChar)
}

private func hexString(_ bytes: [UInt8], uppercase: Bool) -> String {
    let digits = Array((uppercase ? "0123456789ABCDEF" : "0123456789abcdef").unicodeScalars)
    var out = String.UnicodeScalarView()
    for b in bytes {
        out.append(digits[Int(b >> 4)])
        out.append(digits[Int(b & 0x0F)])
    }
    return String(out)
}

private func percentEncode(_ s: String, keep: (UInt8) -> Bool, spaceAsPlus: Bool) -> String {
    var out = String.UnicodeScalarView()
    let upper = Array("0123456789ABCDEF".unicodeScalars)
    for b in s.utf8 {
        if keep(b) {
            out.append(Unicode.Scalar(b))
        } else if spaceAsPlus && b == 0x20 {
            out.append("+")
        } else {
            out.append("%")
            out.append(upper[Int(b >> 4)])
            out.append(upper[Int(b & 0x0F)])
        }
    }
    return String(out)
}

/// `application/x-www-form-urlencoded` as URLSearchParams writes it: keeps A-Z a-z 0-9 * - . _ and turns space into +.
private func formEncode(_ s: String) -> String {
    percentEncode(s, keep: { isAsciiAlnum($0) || $0 == 0x2A || $0 == 0x2D || $0 == 0x2E || $0 == 0x5F }, spaceAsPlus: true)
}

/// JavaScript `encodeURIComponent`: keeps A-Z a-z 0-9 - _ . ! ~ * ' ( ).
private func encodeUriComponent(_ s: String) -> String {
    percentEncode(
        s,
        keep: {
            isAsciiAlnum($0) || $0 == 0x2D || $0 == 0x5F || $0 == 0x2E || $0 == 0x21 || $0 == 0x7E
                || $0 == 0x2A || $0 == 0x27 || $0 == 0x28 || $0 == 0x29
        },
        spaceAsPlus: false
    )
}
