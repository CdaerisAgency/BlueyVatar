// BlueyVatar avatar URL builder for Kotlin and the JVM.
//
// Mirrors packages/avatar/src/index.ts: same option names, defaults, validation messages and
// hashing (docs/api/hashing-v1.md). Parameter names follow the delivery API: s, d, r, f, fmt, q, token.
// The shared vectors in integrations/sdk-test-vectors.json keep this file in sync with the TypeScript package.

package com.blueyvatar.avatar

import java.net.URLEncoder
import java.security.MessageDigest

public const val DEFAULT_BASE_URL: String = "https://img.blueyvatar.com"

public enum class Rating(public val value: String) { G("g"), PG("pg"), R("r"), X("x") }

public enum class Format(public val value: String) { PNG("png"), JPEG("jpeg"), WEBP("webp") }

/**
 * Default styles the API accepts for `d`. [AvatarUrlOptions.default] is a String so it can also
 * hold an HTTPS URL (Plus and higher); pass `DefaultStyle.IDENTICON.value` for a style.
 */
public enum class DefaultStyle(public val value: String) {
    NOT_FOUND("404"),
    MP("mp"),
    IDENTICON("identicon"),
    MONSTERID("monsterid"),
    WAVATAR("wavatar"),
    RETRO("retro"),
    ROBOHASH("robohash"),
    PAGAN("pagan"),
    INITIALS("initials"),
    BLANK("blank"),
}

public data class AvatarUrlOptions(
    /** SHA-256 hex (64) or MD5 hex (32) of the email. Use [emailHash] to compute it. */
    val hash: String? = null,
    /** Handle such as `alice.example.com`. */
    val handle: String? = null,
    /** DID such as `did:plc:abc123`. */
    val did: String? = null,
    /** Square size in pixels, 1 to 2048. Tier caps apply on the server. */
    val size: Int? = null,
    /** Default style (see [DefaultStyle]), or an HTTPS URL on the service allowlist (Plus and higher). */
    val default: String? = null,
    /** Always return the default image. */
    val forceDefault: Boolean = false,
    val rating: Rating? = null,
    val format: Format? = null,
    /** 1 to 100. Ignored for PNG and on the Free tier. */
    val quality: Int? = null,
    /** Publishable key (`pk_...`). Never put a secret key in a URL. */
    val key: String? = null,
    /** Initials source for `d=initials` on hash lookups. */
    val name: String? = null,
    /** Delivery origin. Defaults to https://img.blueyvatar.com. */
    val baseUrl: String? = null,
)

public data class ProfileUrlOptions(
    /** Handle, DID, or SHA-256 hash. A raw email address is rejected by the API, so it is rejected here too. */
    val id: String,
    val key: String? = null,
    val baseUrl: String? = null,
)

/**
 * Same normalization as the server: trim, lowercase, SHA-256 hex of the UTF-8 bytes
 * (docs/api/hashing-v1.md). The email is never sent anywhere; only the hash belongs in a URL.
 */
public fun emailHash(email: String): String {
    val normalized = jsTrim(email).lowercase()
    val digest = MessageDigest.getInstance("SHA-256").digest(normalized.toByteArray(Charsets.UTF_8))
    return digest.joinToString("") { b -> "%02x".format(b.toInt() and 0xFF) }
}

/** Builds an avatar URL. Throws [IllegalArgumentException] on input the API would reject with a 400. */
public fun avatarUrl(o: AvatarUrlOptions): String {
    val present = listOf(o.hash, o.handle, o.did).count { !it.isNullOrEmpty() }
    require(present == 1) { "avatarUrl needs exactly one of hash, handle, or did" }

    val q = mutableListOf<Pair<String, String>>()
    o.size?.let {
        require(it in 1..2048) { "size must be an integer from 1 to 2048" }
        q.add("s" to it.toString())
    }
    o.default?.takeIf { it.isNotEmpty() }?.let { d ->
        val isStyle = DefaultStyle.values().any { it.value == d }
        require(isStyle || d.lowercase().startsWith("https://")) { "default must be a known style or an HTTPS URL" }
        q.add("d" to d)
    }
    if (o.forceDefault) q.add("f" to "y")
    o.rating?.let { q.add("r" to it.value) }
    o.format?.let { q.add("fmt" to it.value) }
    o.quality?.let {
        require(it in 1..100) { "quality must be an integer from 1 to 100" }
        q.add("q" to it.toString())
    }
    if (!o.name.isNullOrEmpty()) q.add("name" to o.name)
    if (!o.key.isNullOrEmpty()) q.add("token" to o.key)

    val path: String
    if (!o.hash.isNullOrEmpty()) {
        val h = o.hash.lowercase()
        require(isHexHash(h)) { "hash must be 64 (SHA-256) or 32 (MD5) hex characters; use emailHash(email)" }
        path = "/avatar/$h"
    } else {
        val did = o.did?.takeIf { it.isNotEmpty() }
        val handle = o.handle?.takeIf { it.isNotEmpty() }
        val id = stripAt(jsTrim(did ?: handle ?: ""))
        require(did == null || isDid(id)) { "did must look like did:plc:... or did:web:..." }
        require(handle == null || isHandle(id)) { "handle contains invalid characters" }
        path = "/u/" + encodeUriComponent(if (did != null) id else id.lowercase())
    }
    val qs = q.joinToString("&") { (k, v) -> formEncode(k) + "=" + formEncode(v) }
    return origin(o.baseUrl) + path + (if (qs.isEmpty()) "" else "?$qs")
}

/** URL of the profile JSON endpoint (`/profile/{id}`). */
public fun profileUrl(o: ProfileUrlOptions): String {
    val id = stripAt(jsTrim(o.id))
    require(isProfileId(id)) { "id must be a handle, DID, or SHA-256 hash, not an email address" }
    val qs = if (o.key.isNullOrEmpty()) "" else "?token=" + encodeUriComponent(o.key)
    return origin(o.baseUrl) + "/profile/" + encodeUriComponent(id) + qs
}

// Helpers, kept in step with packages/avatar/src/index.ts.

private fun origin(baseUrl: String?): String = (baseUrl ?: DEFAULT_BASE_URL).trimEnd('/')

private fun stripAt(s: String): String = if (s.startsWith("@")) s.substring(1) else s

/** JavaScript `String.prototype.trim` whitespace set, so trimming matches the TypeScript package. */
private fun isJsWhitespace(c: Char): Boolean = when (c.code) {
    in 0x09..0x0D, 0x20, 0xA0, 0x1680, in 0x2000..0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF -> true
    else -> false
}

private fun jsTrim(s: String): String = s.trim { isJsWhitespace(it) }

private fun isAsciiAlnum(c: Char): Boolean = c in '0'..'9' || c in 'A'..'Z' || c in 'a'..'z'

private fun isHexHash(h: String): Boolean =
    (h.length == 64 || h.length == 32) && h.all { it in '0'..'9' || it in 'a'..'f' }

/** `[A-Za-z0-9._:%-]`, used by DIDs and profile ids. */
private fun isIdChar(c: Char): Boolean = isAsciiAlnum(c) || c == '.' || c == '_' || c == ':' || c == '%' || c == '-'

private fun isDid(id: String): Boolean {
    val rest = when {
        id.startsWith("did:plc:") -> id.substring("did:plc:".length)
        id.startsWith("did:web:") -> id.substring("did:web:".length)
        else -> return false
    }
    return rest.isNotEmpty() && rest.all { isIdChar(it) }
}

/** `[a-zA-Z0-9.-]{1,253}` */
private fun isHandle(id: String): Boolean =
    id.length in 1..253 && id.all { isAsciiAlnum(it) || it == '.' || it == '-' }

/** `[A-Za-z0-9._:%-]{1,253}` */
private fun isProfileId(id: String): Boolean = id.length in 1..253 && id.all { isIdChar(it) }

/** `application/x-www-form-urlencoded` as URLSearchParams writes it: keeps A-Z a-z 0-9 * - . _ and turns space into +. */
private fun formEncode(s: String): String = URLEncoder.encode(s, "UTF-8")

private const val UPPER_HEX = "0123456789ABCDEF"

/** JavaScript `encodeURIComponent`: keeps A-Z a-z 0-9 - _ . ! ~ * ' ( ). */
private fun encodeUriComponent(s: String): String {
    val out = StringBuilder()
    for (b in s.toByteArray(Charsets.UTF_8)) {
        val v = b.toInt() and 0xFF
        val c = v.toChar()
        if (v < 0x80 && (isAsciiAlnum(c) || c in "-_.!~*'()")) {
            out.append(c)
        } else {
            out.append('%').append(UPPER_HEX[v shr 4]).append(UPPER_HEX[v and 0x0F])
        }
    }
    return out.toString()
}
