//
//  SensorNotificationTests.swift
//  Loxone AppTests
//
//  Tests for SensorValueType and NotificationEventType
//

import XCTest
@testable import Loxone_App

final class SensorNotificationTests: XCTestCase {

    // MARK: - SensorValueType.detect

    func testDetectTemperatureFromEnglish() {
        XCTAssertEqual(SensorValueType.detect(from: "Temperature Sensor"), .temperature)
    }

    func testDetectTemperatureFromAbbreviation() {
        XCTAssertEqual(SensorValueType.detect(from: "temp outside"), .temperature)
    }

    func testDetectHumidityFromEnglish() {
        XCTAssertEqual(SensorValueType.detect(from: "Humidity Level"), .humidity)
    }

    func testDetectHumidityFromGerman() {
        XCTAssertEqual(SensorValueType.detect(from: "Luftfeuchtigkeit"), .humidity)
    }

    func testDetectPowerFromWatt() {
        XCTAssertEqual(SensorValueType.detect(from: "Current Wattage"), .power)
    }

    func testDetectPowerFromGerman() {
        XCTAssertEqual(SensorValueType.detect(from: "Leistung"), .power)
    }

    func testDetectEnergyFromKWh() {
        XCTAssertEqual(SensorValueType.detect(from: "Total kWh"), .energy)
    }

    func testDetectEnergyFromEnglish() {
        XCTAssertEqual(SensorValueType.detect(from: "Energy Meter"), .energy)
    }

    func testDetectLuxFromBrightness() {
        XCTAssertEqual(SensorValueType.detect(from: "lux value"), .lux)
    }

    func testDetectWindFromName() {
        XCTAssertEqual(SensorValueType.detect(from: "Wind Speed"), .wind)
    }

    func testDetectRainFromEnglish() {
        XCTAssertEqual(SensorValueType.detect(from: "Rain Gauge"), .rain)
    }

    func testDetectRainFromGerman() {
        XCTAssertEqual(SensorValueType.detect(from: "Regen Sensor"), .rain)
    }

    func testDetectPressureFromEnglish() {
        XCTAssertEqual(SensorValueType.detect(from: "Air Pressure"), .pressure)
    }

    func testDetectVoltageFromName() {
        XCTAssertEqual(SensorValueType.detect(from: "Voltage Input"), .voltage)
    }

    func testDetectCurrentFromAmpere() {
        XCTAssertEqual(SensorValueType.detect(from: "Ampere Reading"), .current)
    }

    func testDetectPercentageFromSymbol() {
        XCTAssertEqual(SensorValueType.detect(from: "Level %"), .percentage)
    }

    func testDetectGenericForUnknown() {
        XCTAssertEqual(SensorValueType.detect(from: "Unknown Sensor XYZ"), .generic)
    }

    func testDetectCaseInsensitive() {
        XCTAssertEqual(SensorValueType.detect(from: "TEMPERATURE"), .temperature)
        XCTAssertEqual(SensorValueType.detect(from: "HUMIDITY"), .humidity)
    }

    // MARK: - SensorValueType.unit

    func testTemperatureUnit() { XCTAssertEqual(SensorValueType.temperature.unit, "°C") }
    func testHumidityUnit()    { XCTAssertEqual(SensorValueType.humidity.unit, "%") }
    func testPowerUnit()       { XCTAssertEqual(SensorValueType.power.unit, "W") }
    func testEnergyUnit()      { XCTAssertEqual(SensorValueType.energy.unit, "kWh") }
    func testLuxUnit()         { XCTAssertEqual(SensorValueType.lux.unit, "lux") }
    func testWindUnit()        { XCTAssertEqual(SensorValueType.wind.unit, "m/s") }
    func testRainUnit()        { XCTAssertEqual(SensorValueType.rain.unit, "mm") }
    func testPressureUnit()    { XCTAssertEqual(SensorValueType.pressure.unit, "bar") }
    func testVoltageUnit()     { XCTAssertEqual(SensorValueType.voltage.unit, "V") }
    func testCurrentUnit()     { XCTAssertEqual(SensorValueType.current.unit, "A") }
    func testPercentageUnit()  { XCTAssertEqual(SensorValueType.percentage.unit, "%") }
    func testGenericUnit()     { XCTAssertEqual(SensorValueType.generic.unit, "") }

    // MARK: - SensorValueType.decimals

    func testTemperatureDecimals() { XCTAssertEqual(SensorValueType.temperature.decimals, 1) }
    func testHumidityDecimals()    { XCTAssertEqual(SensorValueType.humidity.decimals, 0) }
    func testPowerDecimals()       { XCTAssertEqual(SensorValueType.power.decimals, 0) }
    func testEnergyDecimals()      { XCTAssertEqual(SensorValueType.energy.decimals, 2) }
    func testWindDecimals()        { XCTAssertEqual(SensorValueType.wind.decimals, 1) }
    func testVoltageDecimals()     { XCTAssertEqual(SensorValueType.voltage.decimals, 1) }

    // MARK: - SensorValueType.icon

    func testAllSensorTypesHaveIcons() {
        let types: [SensorValueType] = [
            .temperature, .humidity, .power, .energy, .lux,
            .wind, .rain, .pressure, .voltage, .current, .percentage, .generic
        ]
        for type in types {
            XCTAssertFalse(type.icon.isEmpty, "\(type) has no icon")
        }
    }

    // MARK: - NotificationEventType.isSecurityEvent

    func testAlarmIsSecurityEvent() {
        XCTAssertTrue(NotificationEventType.alarmTriggered.isSecurityEvent)
    }

    func testDoorOpenedIsSecurityEvent() {
        XCTAssertTrue(NotificationEventType.doorOpened.isSecurityEvent)
    }

    func testWindowOpenedIsSecurityEvent() {
        XCTAssertTrue(NotificationEventType.windowOpened.isSecurityEvent)
    }

    func testSmokeDetectedIsSecurityEvent() {
        XCTAssertTrue(NotificationEventType.smokeDetected.isSecurityEvent)
    }

    func testMotionDetectedIsSecurityEvent() {
        XCTAssertTrue(NotificationEventType.motionDetected.isSecurityEvent)
    }

    func testClimateEventIsNotSecurity() {
        XCTAssertFalse(NotificationEventType.temperatureHigh.isSecurityEvent)
        XCTAssertFalse(NotificationEventType.temperatureLow.isSecurityEvent)
        XCTAssertFalse(NotificationEventType.humidityHigh.isSecurityEvent)
        XCTAssertFalse(NotificationEventType.humidityLow.isSecurityEvent)
    }

    // MARK: - NotificationEventType.isClimateEvent

    func testTemperatureHighIsClimateEvent() {
        XCTAssertTrue(NotificationEventType.temperatureHigh.isClimateEvent)
    }

    func testTemperatureLowIsClimateEvent() {
        XCTAssertTrue(NotificationEventType.temperatureLow.isClimateEvent)
    }

    func testHumidityHighIsClimateEvent() {
        XCTAssertTrue(NotificationEventType.humidityHigh.isClimateEvent)
    }

    func testHumidityLowIsClimateEvent() {
        XCTAssertTrue(NotificationEventType.humidityLow.isClimateEvent)
    }

    func testSecurityEventIsNotClimate() {
        XCTAssertFalse(NotificationEventType.alarmTriggered.isClimateEvent)
        XCTAssertFalse(NotificationEventType.smokeDetected.isClimateEvent)
    }

    // MARK: - NotificationEventType displayName & icon

    func testAllEventsHaveNonEmptyDisplayName() {
        for event in NotificationEventType.allCases {
            XCTAssertFalse(event.displayName.isEmpty, "\(event.rawValue) has empty displayName")
        }
    }

    func testAllEventsHaveNonEmptyIcon() {
        for event in NotificationEventType.allCases {
            XCTAssertFalse(event.icon.isEmpty, "\(event.rawValue) has empty icon")
        }
    }

    func testMutuallyExclusiveCategories() {
        for event in NotificationEventType.allCases {
            // An event should be either security or climate, not both
            XCTAssertFalse(
                event.isSecurityEvent && event.isClimateEvent,
                "\(event.rawValue) is both security and climate"
            )
        }
    }

    func testAllCasesCount() {
        XCTAssertEqual(NotificationEventType.allCases.count, 9)
    }
}
