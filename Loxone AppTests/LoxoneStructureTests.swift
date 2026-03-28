//
//  LoxoneStructureTests.swift
//  Loxone AppTests
//
//  Tests for LoxoneStructure JSON decoding, LoxoneControlType, LoxoneRoom icon, etc.
//

import XCTest
@testable import Loxone_App

final class LoxoneStructureTests: XCTestCase {

    // MARK: - LoxoneStructure JSON Decoding

    func testDecodeMinimalStructure() throws {
        let json = """
        {
            "lastModified": "2024-01-01 10:00:00",
            "msInfo": {
                "msName": "Test Miniserver",
                "serialNr": "504F123456"
            },
            "rooms": {},
            "controls": {}
        }
        """.data(using: .utf8)!

        let structure = try JSONDecoder().decode(LoxoneStructure.self, from: json)
        XCTAssertEqual(structure.lastModified, "2024-01-01 10:00:00")
        XCTAssertEqual(structure.msInfo?.msName, "Test Miniserver")
        XCTAssertEqual(structure.msInfo?.serialNr, "504F123456")
    }

    func testDecodeStructureWithRooms() throws {
        let json = """
        {
            "rooms": {
                "0EF6C123-01FB-ABCD-FFFF112233445566": {
                    "name": "Living Room",
                    "uuid": "0EF6C123-01FB-ABCD-FFFF112233445566",
                    "isFavorite": true
                }
            }
        }
        """.data(using: .utf8)!

        let structure = try JSONDecoder().decode(LoxoneStructure.self, from: json)
        XCTAssertNotNil(structure.rooms)
        XCTAssertEqual(structure.rooms?.count, 1)
        let room = structure.rooms?.values.first
        XCTAssertEqual(room?.name, "Living Room")
    }

    func testDecodeStructureWithControls() throws {
        let json = """
        {
            "controls": {
                "0EF6C123-01FB-ABCD-FFFF000000000001": {
                    "name": "Main Light",
                    "type": "Switch",
                    "uuid": "0EF6C123-01FB-ABCD-FFFF000000000001",
                    "room": "room-uuid-123"
                }
            }
        }
        """.data(using: .utf8)!

        let structure = try JSONDecoder().decode(LoxoneStructure.self, from: json)
        let control = structure.controls?.values.first
        XCTAssertEqual(control?.name, "Main Light")
        XCTAssertEqual(control?.type, "Switch")
        XCTAssertEqual(control?.room, "room-uuid-123")
    }

    func testDecodeEmptyStructure() throws {
        let json = "{}".data(using: .utf8)!
        let structure = try JSONDecoder().decode(LoxoneStructure.self, from: json)
        XCTAssertNil(structure.lastModified)
        XCTAssertNil(structure.rooms)
        XCTAssertNil(structure.controls)
    }

    // MARK: - LoxoneRoom

    func testRoomIdMatchesUUID() {
        let room = LoxoneRoom(uuid: "test-uuid", name: "Kitchen")
        XCTAssertEqual(room.id, "test-uuid")
    }

    func testRoomEquatable() {
        let r1 = LoxoneRoom(uuid: "abc", name: "Room A")
        let r2 = LoxoneRoom(uuid: "abc", name: "Room A")
        XCTAssertEqual(r1, r2)
    }

    func testRoomNotEqualDifferentUUID() {
        let r1 = LoxoneRoom(uuid: "abc", name: "Room")
        let r2 = LoxoneRoom(uuid: "xyz", name: "Room")
        XCTAssertNotEqual(r1, r2)
    }

    // MARK: - LoxoneRoom.icon (keyword mapping)

    func testRoomIconLivingRoom() {
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "Living Room").icon, "sofa")
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "Wohnzimmer").icon, "sofa")
    }

    func testRoomIconBedroom() {
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "Bedroom").icon, "bed.double")
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "Schlafzimmer").icon, "bed.double")
    }

    func testRoomIconKitchen() {
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "Kitchen").icon, "fork.knife")
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "Küche").icon, "fork.knife")
    }

    func testRoomIconBathroom() {
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "Bathroom").icon, "shower")
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "Bad").icon, "shower")
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "WC").icon, "shower")
    }

    func testRoomIconOffice() {
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "Office").icon, "desktopcomputer")
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "Büro").icon, "desktopcomputer")
    }

    func testRoomIconGarage() {
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "Garage").icon, "car")
    }

    func testRoomIconGarden() {
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "Garden").icon, "leaf")
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "Garten").icon, "leaf")
    }

    func testRoomIconTerrace() {
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "Terrasse").icon, "sun.max")
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "Balkon").icon, "sun.max")
    }

    func testRoomIconBasement() {
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "Basement").icon, "archivebox")
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "Keller").icon, "archivebox")
    }

    func testRoomIconDefault() {
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "Room 42").icon, "house")
    }

    func testRoomIconCaseInsensitive() {
        XCTAssertEqual(LoxoneRoom(uuid: "", name: "LIVING ROOM").icon, "sofa")
    }

    // MARK: - LoxoneStateValue Decoding

    func testStateValueDecodesUUIDString() throws {
        let json = "\"abc-123\"".data(using: .utf8)!
        let value = try JSONDecoder().decode(LoxoneStateValue.self, from: json)
        if case .uuid(let str) = value {
            XCTAssertEqual(str, "abc-123")
        } else {
            XCTFail("Expected .uuid")
        }
    }

    func testStateValueDecodesComplexDict() throws {
        let json = "{\"key\":\"value\"}".data(using: .utf8)!
        let value = try JSONDecoder().decode(LoxoneStateValue.self, from: json)
        if case .complex(let dict) = value {
            XCTAssertEqual(dict["key"], "value")
        } else {
            XCTFail("Expected .complex")
        }
    }

    func testStateValueUUIDStringReturnsUUID() throws {
        let json = "\"test-uuid\"".data(using: .utf8)!
        let value = try JSONDecoder().decode(LoxoneStateValue.self, from: json)
        XCTAssertEqual(value.uuidString, "test-uuid")
    }

    func testStateValueComplexUUIDStringReturnsNil() throws {
        let json = "{\"a\":\"b\"}".data(using: .utf8)!
        let value = try JSONDecoder().decode(LoxoneStateValue.self, from: json)
        XCTAssertNil(value.uuidString)
    }

    // MARK: - LoxoneResponseValue

    func testResponseValueStringDoubleValue() throws {
        let json = "\"42.5\"".data(using: .utf8)!
        let value = try JSONDecoder().decode(LoxoneResponseValue.self, from: json)
        XCTAssertEqual(value.doubleValue, 42.5)
        XCTAssertEqual(value.stringValue, "42.5")
    }

    func testResponseValueNumberDoubleValue() throws {
        let json = "99.0".data(using: .utf8)!
        let value = try JSONDecoder().decode(LoxoneResponseValue.self, from: json)
        XCTAssertEqual(value.doubleValue, 99.0)
        XCTAssertEqual(value.stringValue, "99.0")
    }

    func testResponseValueBoolTrue() throws {
        let json = "true".data(using: .utf8)!
        let value = try JSONDecoder().decode(LoxoneResponseValue.self, from: json)
        XCTAssertEqual(value.doubleValue, 1.0)
        XCTAssertEqual(value.stringValue, "1")
    }

    func testResponseValueBoolFalse() throws {
        let json = "false".data(using: .utf8)!
        let value = try JSONDecoder().decode(LoxoneResponseValue.self, from: json)
        XCTAssertEqual(value.doubleValue, 0.0)
        XCTAssertEqual(value.stringValue, "0")
    }

    func testResponseValueNonNumericStringDoubleIsNil() throws {
        let json = "\"not a number\"".data(using: .utf8)!
        let value = try JSONDecoder().decode(LoxoneResponseValue.self, from: json)
        XCTAssertNil(value.doubleValue)
    }

    // MARK: - LoxoneControlType.isControllable

    func testSwitchIsControllable() {
        XCTAssertTrue(LoxoneControlType.switch_.isControllable)
    }

    func testLightControllerIsControllable() {
        XCTAssertTrue(LoxoneControlType.lightController.isControllable)
    }

    func testDimmerIsControllable() {
        XCTAssertTrue(LoxoneControlType.dimmer.isControllable)
    }

    func testJalousieIsControllable() {
        XCTAssertTrue(LoxoneControlType.jalousie.isControllable)
    }

    func testInfoOnlyAnalogIsNotControllable() {
        XCTAssertFalse(LoxoneControlType.infoOnlyAnalog.isControllable)
    }

    func testInfoOnlyDigitalIsNotControllable() {
        XCTAssertFalse(LoxoneControlType.infoOnlyDigital.isControllable)
    }

    func testMeterIsNotControllable() {
        XCTAssertFalse(LoxoneControlType.meter.isControllable)
    }

    func testTextStateIsNotControllable() {
        XCTAssertFalse(LoxoneControlType.textState.isControllable)
    }

    // MARK: - LoxoneControlType.isSensor

    func testInfoOnlyAnalogIsSensor() {
        XCTAssertTrue(LoxoneControlType.infoOnlyAnalog.isSensor)
    }

    func testInfoOnlyDigitalIsSensor() {
        XCTAssertTrue(LoxoneControlType.infoOnlyDigital.isSensor)
    }

    func testTextStateIsSensor() {
        XCTAssertTrue(LoxoneControlType.textState.isSensor)
    }

    func testMeterIsSensor() {
        XCTAssertTrue(LoxoneControlType.meter.isSensor)
    }

    func testSwitchIsNotSensor() {
        XCTAssertFalse(LoxoneControlType.switch_.isSensor)
    }

    func testDimmerIsNotSensor() {
        XCTAssertFalse(LoxoneControlType.dimmer.isSensor)
    }

    // MARK: - LoxoneControlType.icon

    func testAllControlTypesHaveIcons() {
        for type_ in LoxoneControlType.allCases {
            XCTAssertFalse(type_.icon.isEmpty, "\(type_.rawValue) has no icon")
        }
    }

    func testSwitchIcon() {
        XCTAssertEqual(LoxoneControlType.switch_.icon, "power")
    }

    func testLightControllerIcon() {
        XCTAssertEqual(LoxoneControlType.lightController.icon, "lightbulb")
    }

    func testJalousieIcon() {
        XCTAssertEqual(LoxoneControlType.jalousie.icon, "blinds.horizontal.closed")
    }

    // MARK: - LoxoneControlType raw values

    func testControlTypeFromRawValue() {
        XCTAssertEqual(LoxoneControlType(rawValue: "Switch"), .switch_)
        XCTAssertEqual(LoxoneControlType(rawValue: "Dimmer"), .dimmer)
        XCTAssertEqual(LoxoneControlType(rawValue: "Jalousie"), .jalousie)
        XCTAssertNil(LoxoneControlType(rawValue: "NonExistentType"))
    }

    // MARK: - MiniserverInfo Decoding

    func testMiniserverInfoDecoding() throws {
        let json = """
        {
            "msName": "My Home",
            "serialNr": "504FABCDEF",
            "projectName": "Family House",
            "tempUnit": 0
        }
        """.data(using: .utf8)!

        let info = try JSONDecoder().decode(MiniserverInfo.self, from: json)
        XCTAssertEqual(info.msName, "My Home")
        XCTAssertEqual(info.serialNr, "504FABCDEF")
        XCTAssertEqual(info.projectName, "Family House")
        XCTAssertEqual(info.tempUnit, 0)
    }

    // MARK: - LoxoneControl Init

    func testControlDirectInit() {
        let control = LoxoneControl(
            uuid: "ctrl-uuid",
            name: "Test Switch",
            type: "Switch",
            room: "room-uuid"
        )
        XCTAssertEqual(control.uuid, "ctrl-uuid")
        XCTAssertEqual(control.name, "Test Switch")
        XCTAssertEqual(control.type, "Switch")
        XCTAssertEqual(control.room, "room-uuid")
        XCTAssertNil(control.details)
    }
}
