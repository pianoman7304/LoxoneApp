//
//  LoxoneConnectionTests.swift
//  Loxone AppTests
//
//  Tests for LoxoneConnectionState and LoxoneServiceError
//

import XCTest
@testable import Loxone_App

final class LoxoneConnectionTests: XCTestCase {

    // MARK: - LoxoneConnectionState.isConnected

    func testConnectedStateIsConnected() {
        XCTAssertTrue(LoxoneConnectionState.connected.isConnected)
    }

    func testDisconnectedStateIsNotConnected() {
        XCTAssertFalse(LoxoneConnectionState.disconnected.isConnected)
    }

    func testConnectingStateIsNotConnected() {
        XCTAssertFalse(LoxoneConnectionState.connecting.isConnected)
    }

    func testErrorStateIsNotConnected() {
        XCTAssertFalse(LoxoneConnectionState.error("timeout").isConnected)
    }

    // MARK: - LoxoneConnectionState.description

    func testConnectedDescription() {
        XCTAssertEqual(LoxoneConnectionState.connected.description, "Connected")
    }

    func testDisconnectedDescription() {
        XCTAssertEqual(LoxoneConnectionState.disconnected.description, "Disconnected")
    }

    func testConnectingDescription() {
        XCTAssertFalse(LoxoneConnectionState.connecting.description.isEmpty)
    }

    func testErrorDescriptionContainsMessage() {
        let state = LoxoneConnectionState.error("timeout error")
        XCTAssertTrue(state.description.contains("timeout error"))
    }

    // MARK: - LoxoneConnectionState.icon

    func testAllStatesHaveIcons() {
        let states: [LoxoneConnectionState] = [.connected, .disconnected, .connecting, .error("x")]
        for state in states {
            XCTAssertFalse(state.icon.isEmpty, "\(state) has no icon")
        }
    }

    // MARK: - LoxoneConnectionState.color

    func testConnectedColorIsGreen() {
        XCTAssertEqual(LoxoneConnectionState.connected.color, "green")
    }

    func testDisconnectedColorIsGray() {
        XCTAssertEqual(LoxoneConnectionState.disconnected.color, "gray")
    }

    func testConnectingColorIsOrange() {
        XCTAssertEqual(LoxoneConnectionState.connecting.color, "orange")
    }

    func testErrorColorIsRed() {
        XCTAssertEqual(LoxoneConnectionState.error("any").color, "red")
    }

    // MARK: - LoxoneConnectionState Equatable

    func testEqualConnectedStates() {
        XCTAssertEqual(LoxoneConnectionState.connected, LoxoneConnectionState.connected)
    }

    func testEqualDisconnectedStates() {
        XCTAssertEqual(LoxoneConnectionState.disconnected, LoxoneConnectionState.disconnected)
    }

    func testEqualErrorStates() {
        XCTAssertEqual(
            LoxoneConnectionState.error("same message"),
            LoxoneConnectionState.error("same message")
        )
    }

    func testUnequalErrorStates() {
        XCTAssertNotEqual(
            LoxoneConnectionState.error("msg1"),
            LoxoneConnectionState.error("msg2")
        )
    }

    func testConnectedNotEqualDisconnected() {
        XCTAssertNotEqual(LoxoneConnectionState.connected, LoxoneConnectionState.disconnected)
    }

    // MARK: - LoxoneServiceError.errorDescription

    func testNotConfiguredErrorDescription() {
        let error = LoxoneServiceError.notConfigured
        XCTAssertNotNil(error.errorDescription)
        XCTAssertFalse(error.errorDescription!.isEmpty)
    }

    func testConnectionFailedErrorDescription() {
        let error = LoxoneServiceError.connectionFailed("timeout")
        XCTAssertNotNil(error.errorDescription)
        XCTAssertTrue(error.errorDescription!.contains("timeout"))
    }

    func testAuthenticationFailedErrorDescription() {
        let error = LoxoneServiceError.authenticationFailed
        XCTAssertNotNil(error.errorDescription)
        XCTAssertFalse(error.errorDescription!.isEmpty)
    }

    func testInvalidResponseErrorDescription() {
        let error = LoxoneServiceError.invalidResponse
        XCTAssertNotNil(error.errorDescription)
        XCTAssertFalse(error.errorDescription!.isEmpty)
    }

    func testCommandFailedErrorDescription() {
        let error = LoxoneServiceError.commandFailed("no response")
        XCTAssertNotNil(error.errorDescription)
        XCTAssertTrue(error.errorDescription!.contains("no response"))
    }

    func testNetworkUnavailableErrorDescription() {
        let error = LoxoneServiceError.networkUnavailable
        XCTAssertNotNil(error.errorDescription)
        XCTAssertFalse(error.errorDescription!.isEmpty)
    }

    func testAllErrorsConformToLocalizedError() {
        let errors: [LoxoneServiceError] = [
            .notConfigured,
            .connectionFailed("test"),
            .authenticationFailed,
            .invalidResponse,
            .commandFailed("test"),
            .networkUnavailable
        ]
        for error in errors {
            XCTAssertNotNil(error.errorDescription, "\(error) has nil errorDescription")
        }
    }
}
