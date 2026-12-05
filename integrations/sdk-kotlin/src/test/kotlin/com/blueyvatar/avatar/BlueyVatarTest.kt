package com.blueyvatar.avatar

import java.io.File
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

/**
 * Reads integrations/sdk-test-vectors.json, which is generated from packages/avatar
 * (integrations/generate-sdk-test-vectors.mjs). The Swift SDK reads the same file.
 */
class BlueyVatarTest {
    private val vectors: Map<String, Any?> by lazy {
        val file = File("../sdk-test-vectors.json")
        @Suppress("UNCHECKED_CAST")
        MiniJson(file.readText(Charsets.UTF_8)).parse() as Map<String, Any?>
    }

    @Suppress("UNCHECKED_CAST")
    private fun cases(key: String): List<Map<String, Any?>> = vectors[key] as List<Map<String, Any?>>

    @Suppress("UNCHECKED_CAST")
    private fun avatarOptions(j: Map<String, Any?>): AvatarUrlOptions = AvatarUrlOptions(
        hash = j["hash"] as String?,
        handle = j["handle"] as String?,
        did = j["did"] as String?,
        size = (j["size"] as Double?)?.toInt(),
        default = j["default"] as String?,
        forceDefault = (j["forceDefault"] as Boolean?) ?: false,
        rating = (j["rating"] as String?)?.let { r -> Rating.values().first { it.value == r } },
        format = (j["format"] as String?)?.let { f -> Format.values().first { it.value == f } },
        quality = (j["quality"] as Double?)?.toInt(),
        key = j["key"] as String?,
        name = j["name"] as String?,
        baseUrl = j["baseUrl"] as String?,
    )

    @Test
    fun vectorsFileIsPresent() {
        assertEquals(1.0, vectors["version"])
        assertTrue(cases("emailHash").isNotEmpty())
        assertTrue(cases("avatarUrl").isNotEmpty())
        assertTrue(cases("profileUrl").isNotEmpty())
    }

    @Test
    fun emailHashVectors() {
        for (c in cases("emailHash")) {
            val input = c["input"] as String
            assertEquals(c["expected"], emailHash(input), "input: $input")
        }
    }

    @Test
    fun emailHashDocumentedExample() {
        assertEquals("b5fc85e55755f9e0d030a10ab4429b6b2944855f9a0d60077fe832becbc41d72", emailHash("ada@example.com"))
        assertEquals(emailHash("ada@example.com"), emailHash("  Ada@Example.COM \n"))
    }

    @Test
    fun avatarUrlVectors() {
        for (c in cases("avatarUrl")) {
            val name = c["name"] as String

            @Suppress("UNCHECKED_CAST")
            val o = avatarOptions(c["options"] as Map<String, Any?>)
            val expected = c["expected"] as String?
            if (expected != null) {
                assertEquals(expected, avatarUrl(o), name)
            } else {
                val message = c["error"] as String?
                assertNotNull(message, "vector needs expected or error: $name")
                val e = assertThrows(IllegalArgumentException::class.java, { avatarUrl(o) }, name)
                assertEquals(message, e.message, name)
            }
        }
    }

    @Test
    fun profileUrlVectors() {
        for (c in cases("profileUrl")) {
            val name = c["name"] as String

            @Suppress("UNCHECKED_CAST")
            val j = c["options"] as Map<String, Any?>
            val o = ProfileUrlOptions(id = j["id"] as String, key = j["key"] as String?, baseUrl = j["baseUrl"] as String?)
            val expected = c["expected"] as String?
            if (expected != null) {
                assertEquals(expected, profileUrl(o), name)
            } else {
                val message = c["error"] as String?
                assertNotNull(message, "vector needs expected or error: $name")
                val e = assertThrows(IllegalArgumentException::class.java, { profileUrl(o) }, name)
                assertEquals(message, e.message, name)
            }
        }
    }

    @Test
    fun defaultStyleValues() {
        assertEquals("404", DefaultStyle.NOT_FOUND.value)
        assertEquals(10, DefaultStyle.values().size)
    }
}

/** Minimal JSON reader so the tests need no dependency beyond JUnit. Numbers parse to Double. */
private class MiniJson(private val s: String) {
    private var i = 0

    fun parse(): Any? {
        val v = value()
        skipWs()
        require(i == s.length) { "trailing data at $i" }
        return v
    }

    private fun skipWs() {
        while (i < s.length && s[i].isWhitespace()) i++
    }

    private fun value(): Any? {
        skipWs()
        return when (val c = s[i]) {
            '{' -> obj()
            '[' -> arr()
            '"' -> str()
            't' -> literal("true", true)
            'f' -> literal("false", false)
            'n' -> literal("null", null)
            else -> if (c == '-' || c.isDigit()) num() else error("unexpected '$c' at $i")
        }
    }

    private fun literal(word: String, v: Any?): Any? {
        require(s.startsWith(word, i)) { "bad literal at $i" }
        i += word.length
        return v
    }

    private fun num(): Double {
        val start = i
        while (i < s.length && (s[i].isDigit() || s[i] in "+-.eE")) i++
        return s.substring(start, i).toDouble()
    }

    private fun str(): String {
        val sb = StringBuilder()
        i++ // opening quote
        while (s[i] != '"') {
            val c = s[i++]
            if (c != '\\') {
                sb.append(c)
                continue
            }
            when (val e = s[i++]) {
                '"', '\\', '/' -> sb.append(e)
                'b' -> sb.append('\b')
                'f' -> sb.append('\u000C')
                'n' -> sb.append('\n')
                'r' -> sb.append('\r')
                't' -> sb.append('\t')
                'u' -> {
                    sb.append(s.substring(i, i + 4).toInt(16).toChar())
                    i += 4
                }
                else -> error("bad escape \\$e at $i")
            }
        }
        i++ // closing quote
        return sb.toString()
    }

    private fun arr(): List<Any?> {
        val out = mutableListOf<Any?>()
        i++
        skipWs()
        if (s[i] == ']') { i++; return out }
        while (true) {
            out.add(value())
            skipWs()
            if (s[i++] == ']') return out
        }
    }

    private fun obj(): Map<String, Any?> {
        val out = linkedMapOf<String, Any?>()
        i++
        skipWs()
        if (s[i] == '}') { i++; return out }
        while (true) {
            skipWs()
            val k = str()
            skipWs()
            require(s[i++] == ':') { "expected ':' at $i" }
            out[k] = value()
            skipWs()
            if (s[i++] == '}') return out
        }
    }
}
