//
//  DeviceStateTests.swift
//  Loxone AppTests
//
//  Tests for DeviceState struct and DeviceStateStore
//

import XCTest
@testable import Loxone_App

@MainActor
final class DeviceStateTests: XCTestCase {

    // MARK: - DeviceState Properties

    func testIsOnWhenValuePositive() {
        let state = DeviceState(uuid: "a", value: 1.0)
        XCTAssertTrue(state.isOn)
    }

    func testIsOnWhenValueSmallPositive() {
        let state = DeviceState(uuid: "a", value: 0.001)
        XCTAssertTrue(state.isOn)
    }

    func testIsOffWhenValueZero() {
        let state = DeviceState(uuid: "a", value: 0.0)
        XCTAssertFalse(state.isOn)
    }

    func testIsOffWhenValueNegative() {
        let state = DeviceState(uuid: "a", value: -5.0)
        XCTAssertFalse(state.isOn)
    }

    func testBoolValueMatchesIsOn() {
        XCTAssertTrue(DeviceState(uuid: "a", value: 1.0).boolValue)
        XCTAssertFalse(DeviceState(uuid: "a", value: 0.0).boolValue)
    }

    func testPercentageNormal() {
        let state = DeviceState(uuid: "a", value: 60.0)
        XCTAssertEqual(state.percentage, 60)
    }

    func testPercentageClampsToZero() {
        let state = DeviceState(uuid: "a", value: -20.0)
        XCTAssertEqual(state.percentage, 0)
    }

    func testPercentageClampsToHundred() {
        let state = DeviceState(uuid: "a", value: 200.0)
        XCTAssertEqual(state.percentage, 100)
    }

    func testPercentageAtBoundaryZero() {
        let state = DeviceState(uuid: "a", value: 0.0)
        XCTAssertEqual(state.percentage, 0)
    }

    func testPercentageAtBoundaryHundred() {
        let state = DeviceState(uuid: "a", value: 100.0)
        XCTAssertEqual(state.percentage, 100)
    }

    func testIdMatchesUUID() {
        let state = DeviceState(uuid: "device-xyz-123", value: 1.0)
        XCTAssertEqual(state.id, "device-xyz-123")
    }

    // MARK: - DeviceState formattedValue

    func testFormattedValueWithUnit() {
        let state = DeviceState(uuid: "a", value: 23.5)
        XCTAssertEqual(state.formattedValue(unit: "°C", decimals: 1), "23.5 °C")
    }

    func testFormattedValueWithoutUnit() {
        let state = DeviceState(uuid: "a", value: 100.0)
        XCTAssertEqual(state.formattedValue(), "100")
    }

    func testFormattedValueZeroDecimals() {
        let state = DeviceState(uuid: "a", value: 75.7)
        let result = state.formattedValue(unit: "%", decimals: 0)
        XCTAssertEqual(result, "76 %")
    }

    func testFormattedValueTwoDecimals() {
        let state = DeviceState(uuid: "a", value: 1.005)
        let result = state.formattedValue(decimals: 2)
        XCTAssertTrue(result.contains("1.0"))
    }

    // MARK: - DeviceState Equatable

    func testEquatableIdenticalValues() {
        let ts = Date()
        let a = DeviceState(uuid: "x", value: 1.0, timestamp: ts)
        let b = DeviceState(uuid: "x", value: 1.0, timestamp: ts)
        XCTAssertEqual(a, b)
    }

    func testEquatableDifferentUUID() {
        let ts = Date()
        let a = DeviceState(uuid: "x", value: 1.0, timestamp: ts)
        let b = DeviceState(uuid: "y", value: 1.0, timestamp: ts)
        XCTAssertNotEqual(a, b)
    }

    func testEquatableDifferentValue() {
        let ts = Date()
        let a = DeviceState(uuid: "x", value: 1.0, timestamp: ts)
        let b = DeviceState(uuid: "x", value: 2.0, timestamp: ts)
        XCTAssertNotEqual(a, b)
    }

    // MARK: - DeviceStateStore

    func testStoreUpdateAndRetrieveValue() {
        let store = DeviceStateStore()
        store.update(uuid: "dev1", value: 42.0)
        XCTAssertEqual(store.value(for: "dev1"), 42.0)
    }

    func testStoreStateContainsUUID() {
        let store = DeviceStateStore()
        store.update(uuid: "dev2", value: 1.0)
        XCTAssertEqual(store.state(for: "dev2")?.uuid, "dev2")
    }

    func testStoreMissingStateReturnsNil() {
        let store = DeviceStateStore()
        XCTAssertNil(store.state(for: "ghost"))
        XCTAssertNil(store.value(for: "ghost"))
    }

    func testStoreIsOnWhenValuePositive() {
        let store = DeviceStateStore()
        store.update(uuid: "light", value: 1.0)
        XCTAssertTrue(store.isOn("light"))
    }

    func testStoreIsOffWhenValueZero() {
        let store = DeviceStateStore()
        store.update(uuid: "light", value: 0.0)
        XCTAssertFalse(store.isOn("light"))
    }

    func testStoreIsOffForMissingDevice() {
        let store = DeviceStateStore()
        XCTAssertFalse(store.isOn("missing"))
    }

    func testStoreOverwritesValue() {
        let store = DeviceStateStore()
        store.update(uuid: "dev", value: 10.0)
        store.update(uuid: "dev", value: 99.0)
        XCTAssertEqual(store.value(for: "dev"), 99.0)
    }

    func testStoreClearRemovesAll() {
        let store = DeviceStateStore()
        store.update(uuid: "d1", value: 1.0)
        store.update(uuid: "d2", value: 2.0)
        store.clear()
        XCTAssertTrue(store.states.isEmpty)
        XCTAssertNil(store.value(for: "d1"))
        XCTAssertNil(store.value(for: "d2"))
    }

    func testStoreRemoveSpecificDevice() {
        let store = DeviceStateStore()
        store.update(uuid: "d1", value: 1.0)
        store.update(uuid: "d2", value: 2.0)
        store.remove("d1")
        XCTAssertNil(store.value(for: "d1"))
        XCTAssertEqual(store.value(for: "d2"), 2.0)
    }

    func testStorePublishesStateChanges() {
        let store = DeviceStateStore()
        var count = 0
        let cancellable = store.$states.sink { _ in count += 1 }
        store.update(uuid: "x", value: 5.0)
        XCTAssertGreaterThan(count, 1) // initial + update
        cancellable.cancel()
    }

    func testStoreCountGrowsWithUpdates() {
        let store = DeviceStateStore()
        store.update(uuid: "a", value: 1.0)
        store.update(uuid: "b", value: 2.0)
        store.update(uuid: "c", value: 3.0)
        XCTAssertEqual(store.states.count, 3)
    }
}
