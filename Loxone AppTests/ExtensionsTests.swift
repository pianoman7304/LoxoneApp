//
//  ExtensionsTests.swift
//  Loxone AppTests
//
//  Tests for all extension helpers in Extensions.swift
//

import XCTest
@testable import Loxone_App

final class ExtensionsTests: XCTestCase {

    // MARK: - String.isValidIPAddress

    func testValidIPv4Addresses() {
        XCTAssertTrue("192.168.1.1".isValidIPAddress)
        XCTAssertTrue("10.0.0.1".isValidIPAddress)
        XCTAssertTrue("255.255.255.0".isValidIPAddress)
        XCTAssertTrue("0.0.0.0".isValidIPAddress)
        XCTAssertTrue("172.16.0.1".isValidIPAddress)
    }

    func testInvalidIPAddresses() {
        XCTAssertFalse("256.0.0.1".isValidIPAddress)
        XCTAssertFalse("192.168.1".isValidIPAddress)
        XCTAssertFalse("abc.def.ghi.jkl".isValidIPAddress)
        XCTAssertFalse("".isValidIPAddress)
        XCTAssertFalse("192.168.1.1.1".isValidIPAddress)
        XCTAssertFalse("192.168.1.300".isValidIPAddress)
    }

    func testHostnameIsNotIPAddress() {
        XCTAssertFalse("miniserver.local".isValidIPAddress)
        XCTAssertFalse("example.com".isValidIPAddress)
    }

    // MARK: - String.isLocalIP

    func testLocalIP192() {
        XCTAssertTrue("192.168.0.1".isLocalIP)
        XCTAssertTrue("192.168.100.50".isLocalIP)
    }

    func testLocalIP10() {
        XCTAssertTrue("10.0.0.1".isLocalIP)
        XCTAssertTrue("10.255.255.255".isLocalIP)
    }

    func testLocalIP172() {
        XCTAssertTrue("172.16.0.1".isLocalIP)
        XCTAssertTrue("172.31.255.255".isLocalIP)
    }

    func testLocalIPLoopback() {
        XCTAssertTrue("127.0.0.1".isLocalIP)
        XCTAssertTrue("localhost".isLocalIP)
    }

    func testNonLocalIPs() {
        XCTAssertFalse("8.8.8.8".isLocalIP)
        XCTAssertFalse("1.2.3.4".isLocalIP)
        XCTAssertFalse("172.15.0.1".isLocalIP)   // just outside 172.16-31 range
        XCTAssertFalse("172.32.0.1".isLocalIP)   // just outside 172.16-31 range
        XCTAssertFalse("example.com".isLocalIP)
    }

    // MARK: - String.withoutProtocol

    func testRemovesHTTPS() {
        XCTAssertEqual("https://192.168.1.1".withoutProtocol, "192.168.1.1")
    }

    func testRemovesHTTP() {
        XCTAssertEqual("http://192.168.1.1".withoutProtocol, "192.168.1.1")
    }

    func testNoprotoAlreadyClean() {
        XCTAssertEqual("192.168.1.1".withoutProtocol, "192.168.1.1")
    }

    func testWithoutProtocolPreservesPath() {
        XCTAssertEqual("https://example.com/path".withoutProtocol, "example.com/path")
    }

    // MARK: - String.withProtocol

    func testAddHTTPSByDefault() {
        XCTAssertEqual("example.com".withProtocol(), "https://example.com")
    }

    func testAddHTTPWhenSpecified() {
        XCTAssertEqual("192.168.1.1".withProtocol(secure: false), "http://192.168.1.1")
    }

    func testDoesNotDuplicateHTTPS() {
        XCTAssertEqual("https://example.com".withProtocol(), "https://example.com")
    }

    func testDoesNotDuplicateHTTP() {
        XCTAssertEqual("http://example.com".withProtocol(secure: false), "http://example.com")
    }

    // MARK: - String.trimmedTrailingSlash

    func testTrimsOneSlash() {
        XCTAssertEqual("example.com/".trimmedTrailingSlash, "example.com")
    }

    func testTrimsMultipleSlashes() {
        XCTAssertEqual("example.com///".trimmedTrailingSlash, "example.com")
    }

    func testNoSlashUnchanged() {
        XCTAssertEqual("example.com".trimmedTrailingSlash, "example.com")
    }

    func testPreservesInternalSlashes() {
        XCTAssertEqual("example.com/path/".trimmedTrailingSlash, "example.com/path")
    }

    // MARK: - String.base64Encoded / Decoded

    func testBase64RoundTrip() {
        let original = "user:password123"
        guard let encoded = original.base64Encoded else {
            XCTFail("Encoding failed")
            return
        }
        XCTAssertEqual(encoded.base64Decoded, original)
    }

    func testBase64EncodedIsNotOriginal() {
        let original = "hello"
        let encoded = original.base64Encoded
        XCTAssertNotEqual(encoded, original)
    }

    func testBase64DecodeInvalidReturnsNil() {
        // Not valid base64
        XCTAssertNil("!!!invalid base64!!!".base64Decoded)
    }

    // MARK: - Optional<String>.orEmpty

    func testOrEmptyWithValue() {
        let opt: String? = "hello"
        XCTAssertEqual(opt.orEmpty, "hello")
    }

    func testOrEmptyWithNil() {
        let opt: String? = nil
        XCTAssertEqual(opt.orEmpty, "")
    }

    // MARK: - Optional<String>.isNilOrEmpty

    func testIsNilOrEmptyWithNil() {
        let opt: String? = nil
        XCTAssertTrue(opt.isNilOrEmpty)
    }

    func testIsNilOrEmptyWithEmpty() {
        let opt: String? = ""
        XCTAssertTrue(opt.isNilOrEmpty)
    }

    func testIsNilOrEmptyWithValue() {
        let opt: String? = "hello"
        XCTAssertFalse(opt.isNilOrEmpty)
    }

    // MARK: - Double extensions

    func testTemperatureString() {
        XCTAssertEqual(23.5.temperatureString, "23.5°C")
        XCTAssertEqual(0.0.temperatureString, "0.0°C")
        XCTAssertEqual(-5.2.temperatureString, "-5.2°C")
    }

    func testPercentageString() {
        XCTAssertEqual(75.0.percentageString, "75%")
        XCTAssertEqual(0.0.percentageString, "0%")
        XCTAssertEqual(100.0.percentageString, "100%")
    }

    func testFormattedZeroDecimals() {
        XCTAssertEqual(42.7.formatted(decimals: 0), "43")
    }

    func testFormattedOneDecimal() {
        XCTAssertEqual(3.14159.formatted(decimals: 1), "3.1")
    }

    func testFormattedTwoDecimals() {
        XCTAssertEqual(1.005.formatted(decimals: 2), "1.00")
    }

    // MARK: - Data.basicAuthHeader

    func testBasicAuthHeaderFormat() {
        let header = Data.basicAuthHeader(username: "admin", password: "secret")
        XCTAssertTrue(header.hasPrefix("Basic "))
    }

    func testBasicAuthHeaderIsBase64() {
        let header = Data.basicAuthHeader(username: "user", password: "pass")
        let base64Part = header.replacingOccurrences(of: "Basic ", with: "")
        let decoded = Data(base64Encoded: base64Part).flatMap { String(data: $0, encoding: .utf8) }
        XCTAssertEqual(decoded, "user:pass")
    }

    func testBasicAuthHeaderRoundTrip() {
        let header = Data.basicAuthHeader(username: "admin", password: "p@$$w0rd!")
        let base64Part = header.replacingOccurrences(of: "Basic ", with: "")
        let decoded = Data(base64Encoded: base64Part).flatMap { String(data: $0, encoding: .utf8) }
        XCTAssertEqual(decoded, "admin:p@$$w0rd!")
    }

    // MARK: - URL.withBasicAuth

    func testURLWithBasicAuthEmbedsCredentials() throws {
        let url = try XCTUnwrap(URL(string: "http://192.168.1.1"))
        let authed = url.withBasicAuth(username: "admin", password: "secret")
        XCTAssertNotNil(authed)
        let components = URLComponents(url: authed!, resolvingAgainstBaseURL: false)
        XCTAssertEqual(components?.user, "admin")
        XCTAssertEqual(components?.password, "secret")
    }

    func testURLWithBasicAuthPreservesHost() throws {
        let url = try XCTUnwrap(URL(string: "http://192.168.1.1/path"))
        let authed = url.withBasicAuth(username: "u", password: "p")
        let components = URLComponents(url: authed!, resolvingAgainstBaseURL: false)
        XCTAssertEqual(components?.host, "192.168.1.1")
        XCTAssertEqual(components?.path, "/path")
    }

    // MARK: - Array extension (Identifiable)

    func testArrayFirstWithId() {
        let rooms = [
            LoxoneRoom(uuid: "a", name: "Room A"),
            LoxoneRoom(uuid: "b", name: "Room B"),
            LoxoneRoom(uuid: "c", name: "Room C")
        ]
        let found = rooms.first(withId: "b")
        XCTAssertEqual(found?.name, "Room B")
    }

    func testArrayFirstWithIdMissing() {
        let rooms = [LoxoneRoom(uuid: "a", name: "A")]
        XCTAssertNil(rooms.first(withId: "z"))
    }

    func testArrayIndexWithId() {
        let rooms = [
            LoxoneRoom(uuid: "a", name: "A"),
            LoxoneRoom(uuid: "b", name: "B")
        ]
        XCTAssertEqual(rooms.index(withId: "b"), 1)
    }

    func testArrayIndexWithIdMissing() {
        let rooms = [LoxoneRoom(uuid: "a", name: "A")]
        XCTAssertNil(rooms.index(withId: "z"))
    }

    // MARK: - Dictionary extension

    func testDictionaryCaseInsensitiveLookup() {
        let dict: [String: String] = ["ABC": "value1", "def": "value2"]
        XCTAssertEqual(dict.value(forKeyIgnoringCase: "abc"), "value1")
        XCTAssertEqual(dict.value(forKeyIgnoringCase: "DEF"), "value2")
    }

    func testDictionaryCaseInsensitiveMiss() {
        let dict: [String: String] = ["abc": "val"]
        XCTAssertNil(dict.value(forKeyIgnoringCase: "xyz"))
    }
}
