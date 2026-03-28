//
//  NetworkMonitorTests.swift
//  Loxone AppTests
//
//  Tests for NetworkMonitor's pure URL-building and routing logic
//

import XCTest
@testable import Loxone_App

@MainActor
final class NetworkMonitorTests: XCTestCase {

    private var monitor: NetworkMonitor!

    override func setUp() async throws {
        monitor = NetworkMonitor.shared
    }

    // MARK: - shouldUseHTTPS

    func testShouldUseHTTPForLocalIP() {
        XCTAssertFalse(monitor.shouldUseHTTPS(for: "192.168.1.1"))
    }

    func testShouldUseHTTPForTenDotNet() {
        XCTAssertFalse(monitor.shouldUseHTTPS(for: "10.0.0.5"))
    }

    func testShouldUseHTTPForLoopback() {
        XCTAssertFalse(monitor.shouldUseHTTPS(for: "127.0.0.1"))
    }

    func testShouldUseHTTPSForPublicIP() {
        XCTAssertTrue(monitor.shouldUseHTTPS(for: "8.8.8.8"))
    }

    func testShouldUseHTTPSForDomain() {
        XCTAssertTrue(monitor.shouldUseHTTPS(for: "remote.loxone.com"))
    }

    func testShouldUseHTTPForLocalAddressWithProtocol() {
        // withoutProtocol strips https:// before the local IP check
        XCTAssertFalse(monitor.shouldUseHTTPS(for: "https://192.168.1.1"))
    }

    // MARK: - buildURL

    func testBuildURLForLocalAddress() {
        let url = monitor.buildURL(for: "192.168.1.100", endpoint: "/data/LoxAPP3.json")
        XCTAssertEqual(url?.scheme, "http")
        XCTAssertEqual(url?.host, "192.168.1.100")
        XCTAssertEqual(url?.path, "/data/LoxAPP3.json")
    }

    func testBuildURLForRemoteAddress() {
        let url = monitor.buildURL(for: "remote.example.com", endpoint: "/data/LoxAPP3.json")
        XCTAssertEqual(url?.scheme, "https")
        XCTAssertEqual(url?.host, "remote.example.com")
    }

    func testBuildURLTrimsTrailingSlash() {
        let url = monitor.buildURL(for: "192.168.1.1/", endpoint: "/status")
        XCTAssertEqual(url?.host, "192.168.1.1")
        XCTAssertEqual(url?.path, "/status")
    }

    func testBuildURLStripsProtocol() {
        let url = monitor.buildURL(for: "http://192.168.1.1", endpoint: "/jdev/sps/io")
        XCTAssertEqual(url?.scheme, "http")
        XCTAssertEqual(url?.host, "192.168.1.1")
    }

    // MARK: - buildWebSocketURL

    func testBuildWebSocketURLForLocalIP() {
        let url = monitor.buildWebSocketURL(for: "192.168.1.1")
        XCTAssertEqual(url?.scheme, "ws")
        XCTAssertEqual(url?.host, "192.168.1.1")
        XCTAssertEqual(url?.path, LoxoneConstants.websocketEndpoint)
    }

    func testBuildWebSocketURLForRemoteDomain() {
        let url = monitor.buildWebSocketURL(for: "remote.example.com")
        XCTAssertEqual(url?.scheme, "wss")
        XCTAssertEqual(url?.host, "remote.example.com")
    }

    func testBuildWebSocketURLStripsProtocol() {
        let url = monitor.buildWebSocketURL(for: "http://192.168.1.1")
        XCTAssertEqual(url?.scheme, "ws")
    }

    // MARK: - bestServerAddress

    func testBestServerAddressLocalModeReturnsLocal() {
        monitor.setPreferredMode(.local)
        let best = monitor.bestServerAddress(local: "192.168.1.1", remote: "remote.example.com")
        XCTAssertEqual(best, "192.168.1.1")
    }

    func testBestServerAddressRemoteModeReturnsRemote() {
        monitor.setPreferredMode(.remote)
        let best = monitor.bestServerAddress(local: "192.168.1.1", remote: "remote.example.com")
        XCTAssertEqual(best, "remote.example.com")
    }

    func testBestServerAddressLocalModeWithNilLocal() {
        monitor.setPreferredMode(.local)
        let best = monitor.bestServerAddress(local: nil, remote: "remote.example.com")
        XCTAssertNil(best)
    }

    func testBestServerAddressRemoteModeWithNilRemote() {
        monitor.setPreferredMode(.remote)
        let best = monitor.bestServerAddress(local: "192.168.1.1", remote: nil)
        XCTAssertNil(best)
    }

    func testBestServerAddressAutoFallsBackToRemoteWhenLocalUnreachable() {
        monitor.setPreferredMode(.auto)
        // localServerReachable is false by default in auto mode without a ping
        // So remote should be returned
        let best = monitor.bestServerAddress(local: "192.168.1.1", remote: "remote.example.com")
        // In auto mode: returns remote because localServerReachable is false
        XCTAssertEqual(best, "remote.example.com")
    }

    func testBestServerAddressAutoFallsBackToLocalWhenNoRemote() {
        monitor.setPreferredMode(.auto)
        let best = monitor.bestServerAddress(local: "192.168.1.1", remote: nil)
        // auto with no remote falls back to local
        XCTAssertEqual(best, "192.168.1.1")
    }

    func testBestServerAddressAutoReturnsNilWhenBothNil() {
        monitor.setPreferredMode(.auto)
        let best = monitor.bestServerAddress(local: nil, remote: nil)
        XCTAssertNil(best)
    }

    // MARK: - NetworkStatus

    func testNetworkStatusIsConnected() {
        XCTAssertTrue(NetworkStatus.wifi.isConnected)
        XCTAssertTrue(NetworkStatus.cellular.isConnected)
        XCTAssertTrue(NetworkStatus.wired.isConnected)
        XCTAssertTrue(NetworkStatus.unknown.isConnected)
        XCTAssertFalse(NetworkStatus.disconnected.isConnected)
    }

    func testNetworkStatusDescriptions() {
        XCTAssertFalse(NetworkStatus.wifi.description.isEmpty)
        XCTAssertFalse(NetworkStatus.cellular.description.isEmpty)
        XCTAssertFalse(NetworkStatus.wired.description.isEmpty)
        XCTAssertFalse(NetworkStatus.disconnected.description.isEmpty)
        XCTAssertFalse(NetworkStatus.unknown.description.isEmpty)
    }

    func testNetworkStatusIcons() {
        for status in [NetworkStatus.wifi, .cellular, .wired, .disconnected, .unknown] {
            XCTAssertFalse(status.icon.isEmpty, "\(status) has no icon")
        }
    }

    // MARK: - ConnectionMode

    func testConnectionModeDescriptions() {
        XCTAssertFalse(ConnectionMode.local.description.isEmpty)
        XCTAssertFalse(ConnectionMode.remote.description.isEmpty)
        XCTAssertFalse(ConnectionMode.auto.description.isEmpty)
    }
}
