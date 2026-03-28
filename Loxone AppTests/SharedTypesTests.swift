//
//  SharedTypesTests.swift
//  Loxone AppTests
//
//  Tests for Shared module types (WidgetDevice, WidgetRoom, WidgetDataStore)
//

import XCTest
@testable import Loxone_App

final class SharedTypesTests: XCTestCase {

    // MARK: - LoxoneConstants

    func testStructureEndpoint() {
        XCTAssertEqual(LoxoneConstants.structureEndpoint, "/data/LoxAPP3.json")
    }

    func testCommandEndpoint() {
        XCTAssertTrue(LoxoneConstants.commandEndpoint.hasPrefix("/"))
    }

    func testWebSocketEndpoint() {
        XCTAssertTrue(LoxoneConstants.websocketEndpoint.hasPrefix("/"))
    }

    func testPollingIntervalIsPositive() {
        XCTAssertGreaterThan(LoxoneConstants.pollingInterval, 0)
    }

    func testConnectionTimeoutIsPositive() {
        XCTAssertGreaterThan(LoxoneConstants.connectionTimeout, 0)
    }

    func testMaxReconnectAttemptsIsPositive() {
        XCTAssertGreaterThan(LoxoneConstants.maxReconnectAttempts, 0)
    }

    // MARK: - AppConstants

    func testAppNameIsNotEmpty() {
        XCTAssertFalse(AppConstants.appName.isEmpty)
    }

    func testAppGroupIdentifierFormat() {
        XCTAssertTrue(AppConstants.appGroupIdentifier.hasPrefix("group."))
    }

    func testKeychainServiceFormat() {
        XCTAssertFalse(AppConstants.keychainService.isEmpty)
    }

    // MARK: - KeychainKeys

    func testKeychainKeyForUser() {
        let uuid = UUID()
        let key = KeychainKeys.userPassword(uuid)
        XCTAssertTrue(key.contains(uuid.uuidString))
        XCTAssertTrue(key.hasPrefix("user."))
    }

    func testKeychainKeysDifferentForDifferentUsers() {
        let uuid1 = UUID()
        let uuid2 = UUID()
        XCTAssertNotEqual(KeychainKeys.userPassword(uuid1), KeychainKeys.userPassword(uuid2))
    }

    // MARK: - UserDefaultsKeys

    func testUserDefaultsKeysAreUnique() {
        let keys = [
            UserDefaultsKeys.lastSelectedUserProfileId,
            UserDefaultsKeys.localServerAddress,
            UserDefaultsKeys.remoteServerAddress,
            UserDefaultsKeys.notificationsEnabled,
            UserDefaultsKeys.securityNotificationsEnabled,
            UserDefaultsKeys.climateNotificationsEnabled,
            UserDefaultsKeys.temperatureHighThreshold,
            UserDefaultsKeys.temperatureLowThreshold,
            UserDefaultsKeys.humidityHighThreshold,
            UserDefaultsKeys.humidityLowThreshold,
            UserDefaultsKeys.widgetFavoriteDevices,
            UserDefaultsKeys.widgetLastUpdate
        ]
        let unique = Set(keys)
        XCTAssertEqual(keys.count, unique.count, "Duplicate UserDefaults keys found")
    }

    // MARK: - DefaultValues

    func testTemperatureThresholdsArePlausible() {
        XCTAssertGreaterThan(DefaultValues.temperatureHighThreshold, DefaultValues.temperatureLowThreshold)
        XCTAssertGreaterThan(DefaultValues.temperatureLowThreshold, -50)
        XCTAssertLessThan(DefaultValues.temperatureHighThreshold, 100)
    }

    func testHumidityThresholdsArePlausible() {
        XCTAssertGreaterThan(DefaultValues.humidityHighThreshold, DefaultValues.humidityLowThreshold)
        XCTAssertGreaterThanOrEqual(DefaultValues.humidityLowThreshold, 0)
        XCTAssertLessThanOrEqual(DefaultValues.humidityHighThreshold, 100)
    }

    // MARK: - NotificationIdentifiers

    func testNotificationIdentifiersAreNonEmpty() {
        XCTAssertFalse(NotificationIdentifiers.securityCategory.isEmpty)
        XCTAssertFalse(NotificationIdentifiers.climateCategory.isEmpty)
        XCTAssertFalse(NotificationIdentifiers.acknowledgeAction.isEmpty)
        XCTAssertFalse(NotificationIdentifiers.viewAction.isEmpty)
    }

    func testNotificationCategoriesAreDifferent() {
        XCTAssertNotEqual(
            NotificationIdentifiers.securityCategory,
            NotificationIdentifiers.climateCategory
        )
    }

    func testNotificationActionsAreDifferent() {
        XCTAssertNotEqual(
            NotificationIdentifiers.acknowledgeAction,
            NotificationIdentifiers.viewAction
        )
    }
}
