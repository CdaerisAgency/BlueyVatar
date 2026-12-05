import XCTest
@testable import BlueyVatar

/// Reads integrations/sdk-test-vectors.json, which is generated from packages/avatar
/// (integrations/generate-sdk-test-vectors.mjs). The Kotlin SDK reads the same file.
final class BlueyVatarTests: XCTestCase {
    private typealias Json = [String: Any]

    private func loadVectors() throws -> Json {
        // .../integrations/sdk-swift/Tests/BlueyVatarTests/BlueyVatarTests.swift -> .../integrations
        var dir = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { dir.deleteLastPathComponent() }
        let data = try Data(contentsOf: dir.appendingPathComponent("sdk-test-vectors.json"))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? Json)
    }

    private func cases(_ vectors: Json, _ key: String) throws -> [Json] {
        try XCTUnwrap(vectors[key] as? [Json])
    }

    private func avatarOptions(_ j: Json) throws -> AvatarUrlOptions {
        var o = AvatarUrlOptions()
        o.hash = j["hash"] as? String
        o.handle = j["handle"] as? String
        o.did = j["did"] as? String
        o.size = j["size"] as? Int
        o.default = j["default"] as? String
        o.forceDefault = (j["forceDefault"] as? Bool) ?? false
        if let r = j["rating"] as? String { o.rating = try XCTUnwrap(Rating(rawValue: r)) }
        if let f = j["format"] as? String { o.format = try XCTUnwrap(Format(rawValue: f)) }
        o.quality = j["quality"] as? Int
        o.key = j["key"] as? String
        o.name = j["name"] as? String
        o.baseUrl = j["baseUrl"] as? String
        return o
    }

    func testVectorsFileIsPresent() throws {
        let v = try loadVectors()
        XCTAssertEqual(v["version"] as? Int, 1)
        XCTAssertFalse(try cases(v, "emailHash").isEmpty)
        XCTAssertFalse(try cases(v, "avatarUrl").isEmpty)
        XCTAssertFalse(try cases(v, "profileUrl").isEmpty)
    }

    func testEmailHashVectors() throws {
        for c in try cases(try loadVectors(), "emailHash") {
            let input = try XCTUnwrap(c["input"] as? String)
            XCTAssertEqual(emailHash(input), c["expected"] as? String, "input: \(input.debugDescription)")
        }
    }

    func testEmailHashDocumentedExample() {
        XCTAssertEqual(emailHash("ada@example.com"), "b5fc85e55755f9e0d030a10ab4429b6b2944855f9a0d60077fe832becbc41d72")
        XCTAssertEqual(emailHash("  Ada@Example.COM \n"), emailHash("ada@example.com"))
    }

    func testAvatarUrlVectors() throws {
        for c in try cases(try loadVectors(), "avatarUrl") {
            let name = try XCTUnwrap(c["name"] as? String)
            let o = try avatarOptions(try XCTUnwrap(c["options"] as? Json))
            if let expected = c["expected"] as? String {
                XCTAssertEqual(try avatarUrl(o), expected, name)
            } else {
                let message = c["error"] as? String
                XCTAssertNotNil(message, "vector needs expected or error: \(name)")
                XCTAssertThrowsError(try avatarUrl(o), name) { error in
                    XCTAssertEqual((error as? BlueyVatarError)?.message, message, name)
                }
            }
        }
    }

    func testProfileUrlVectors() throws {
        for c in try cases(try loadVectors(), "profileUrl") {
            let name = try XCTUnwrap(c["name"] as? String)
            let j = try XCTUnwrap(c["options"] as? Json)
            let o = ProfileUrlOptions(
                id: try XCTUnwrap(j["id"] as? String),
                key: j["key"] as? String,
                baseUrl: j["baseUrl"] as? String
            )
            if let expected = c["expected"] as? String {
                XCTAssertEqual(try profileUrl(o), expected, name)
            } else {
                let message = c["error"] as? String
                XCTAssertNotNil(message, "vector needs expected or error: \(name)")
                XCTAssertThrowsError(try profileUrl(o), name) { error in
                    XCTAssertEqual((error as? BlueyVatarError)?.message, message, name)
                }
            }
        }
    }

    func testUrlReturningVariants() throws {
        let url = try avatarURL(AvatarUrlOptions(handle: "alice.example.com", size: 64))
        XCTAssertEqual(url.absoluteString, "https://img.blueyvatar.com/u/alice.example.com?s=64")
        let profile = try profileURL(ProfileUrlOptions(id: "alice.example.com"))
        XCTAssertEqual(profile.absoluteString, "https://img.blueyvatar.com/profile/alice.example.com")
    }

    func testDefaultStyleRawValues() {
        XCTAssertEqual(DefaultStyle.notFound.rawValue, "404")
        XCTAssertEqual(DefaultStyle.allCases.count, 10)
    }
}
