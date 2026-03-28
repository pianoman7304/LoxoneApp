//
//  LoxoneValueParserTests.swift
//  Loxone AppTests
//
//  Tests for LoxoneValueParser (extracted from LoxoneService)
//

import XCTest
@testable import Loxone_App

final class LoxoneValueParserTests: XCTestCase {

    // MARK: - extractDouble

    func testExtractDoubleFromPercentage() {
        XCTAssertEqual(LoxoneValueParser.extractDouble(from: "38%"), 38.0)
    }

    func testExtractDoubleFromDegrees() {
        XCTAssertEqual(LoxoneValueParser.extractDouble(from: "23.1°"), 23.1)
    }

    func testExtractDoubleFromEuropeanDecimalFormat() {
        XCTAssertEqual(LoxoneValueParser.extractDouble(from: "22,5°C"), 22.5)
    }

    func testExtractDoubleFromWattsPerSquareMeter() {
        XCTAssertEqual(LoxoneValueParser.extractDouble(from: "0W/m²"), 0.0)
    }

    func testExtractDoubleFromWindSpeed() {
        XCTAssertEqual(LoxoneValueParser.extractDouble(from: "4km/h"), 4.0)
    }

    func testExtractDoubleFromPressure() {
        XCTAssertEqual(LoxoneValueParser.extractDouble(from: "1019hPa"), 1019.0)
    }

    func testExtractDoubleFromNegativeValue() {
        XCTAssertEqual(LoxoneValueParser.extractDouble(from: "-5.3°C"), -5.3)
    }

    func testExtractDoubleFromPureNumber() {
        XCTAssertEqual(LoxoneValueParser.extractDouble(from: "42"), 42.0)
    }

    func testExtractDoubleFromEmptyString() {
        XCTAssertNil(LoxoneValueParser.extractDouble(from: ""))
    }

    func testExtractDoubleFromTextOnly() {
        XCTAssertNil(LoxoneValueParser.extractDouble(from: "unknown"))
    }

    func testExtractDoubleFromDecimalPoint() {
        XCTAssertEqual(LoxoneValueParser.extractDouble(from: "3.14"), 3.14)
    }

    // MARK: - parseStateValue

    func testParseStateValueFromDouble() {
        XCTAssertEqual(LoxoneValueParser.parseStateValue(42.5), 42.5)
    }

    func testParseStateValueFromInt() {
        XCTAssertEqual(LoxoneValueParser.parseStateValue(100), 100.0)
    }

    func testParseStateValueFromString() {
        XCTAssertEqual(LoxoneValueParser.parseStateValue("23.1°"), 23.1)
    }

    func testParseStateValueFromEmptyString() {
        XCTAssertNil(LoxoneValueParser.parseStateValue(""))
    }

    func testParseStateValueFromNonNumericString() {
        XCTAssertNil(LoxoneValueParser.parseStateValue("hello"))
    }

    func testParseStateValueFromBool() {
        // Bools are not supported types
        XCTAssertNil(LoxoneValueParser.parseStateValue(true as Any))
    }
}
