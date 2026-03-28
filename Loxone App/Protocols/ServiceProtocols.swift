//
//  ServiceProtocols.swift
//  Loxone App
//
//  Protocol definitions for dependency injection and testability
//

import Foundation
import SwiftData

// MARK: - LoxoneServiceProtocol

@MainActor
protocol LoxoneServiceProtocol: AnyObject {
    // Published properties (read-only from protocol perspective)
    var connectionState: LoxoneConnectionState { get }
    var structure: LoxoneStructure? { get }
    var miniserverName: String? { get }
    var lastError: String? { get }

    // Non-published properties
    var stateStore: DeviceStateStore { get }
    var currentServerAddress: String? { get }
    var isConfigured: Bool { get }
    var activeServerAddress: String? { get }

    // Configuration
    func configure(localAddress: String?, remoteAddress: String?, username: String, password: String)

    // Connection
    func connect() async throws
    func disconnect()

    // Structure
    func fetchStructure(from serverAddress: String?) async throws

    // Commands
    func sendCommand(_ uuid: String, command: String) async throws
    func toggleSwitch(_ uuid: String) async throws
    func setDimmerValue(_ uuid: String, value: Int) async throws
    func sendJalousieCommand(_ uuid: String, command: JalousieCommand) async throws

    // State Polling
    func setCurrentRoom(_ roomUUID: String?)
    func fetchRoomStatesImmediate(_ roomUUID: String) async

    // Data Access
    func getRooms() -> [LoxoneRoom]
    func getControls(for roomUUID: String) -> [LoxoneControl]
    func getAllControls() -> [LoxoneControl]
    func getControl(_ uuid: String) -> LoxoneControl?
    func getRoom(_ uuid: String) -> LoxoneRoom?
}

// MARK: - NetworkMonitorProtocol

@MainActor
protocol NetworkMonitorProtocol: AnyObject {
    // Published properties
    var status: NetworkStatus { get }
    var isOnLocalNetwork: Bool { get }
    var preferredConnectionMode: ConnectionMode { get }
    var localServerReachable: Bool { get set }

    // Configuration
    func setLocalServerAddress(_ address: String?)
    func setPreferredMode(_ mode: ConnectionMode)

    // Reachability
    func checkLocalServerReachability()

    // Connection Decision
    func bestServerAddress(local: String?, remote: String?) -> String?
    func shouldUseHTTPS(for address: String) -> Bool

    // URL Building
    func buildURL(for address: String, endpoint: String) -> URL?
    func buildWebSocketURL(for address: String) -> URL?

    // Lifecycle
    func stopMonitoring()
}

// MARK: - KeychainManagerProtocol

@MainActor
protocol KeychainManagerProtocol: AnyObject {
    // Basic Operations
    func save(_ data: Data, for key: String, requireBiometrics: Bool) throws
    func load(key: String) throws -> Data
    func delete(key: String) throws
    func exists(key: String) -> Bool

    // String Convenience
    func saveString(_ string: String, for key: String, requireBiometrics: Bool) throws
    func loadString(key: String) throws -> String
    func loadStringOrNil(key: String) -> String?

    // User Password
    func saveUserPassword(_ password: String, for userId: UUID, requireBiometrics: Bool) throws
    func loadUserPassword(for userId: UUID) throws -> String
    func deleteUserPassword(for userId: UUID) throws
    func hasUserPassword(for userId: UUID) -> Bool

    // Server Addresses
    func saveLocalServerAddress(_ address: String) throws
    func loadLocalServerAddress() -> String?
    func saveRemoteServerAddress(_ address: String) throws
    func loadRemoteServerAddress() -> String?

    // Biometrics
    func biometricsAvailable() -> Bool
    func biometricType() -> String
    func authenticateWithBiometrics(reason: String) async throws -> Bool

    // Clear
    func clearAll() throws
}

// MARK: - UserManagerProtocol

@MainActor
protocol UserManagerProtocol: AnyObject {
    // Published properties
    var currentUser: UserProfile? { get }
    var isAuthenticated: Bool { get }
    var showUserSelector: Bool { get set }

    // Setup
    func setModelContext(_ context: ModelContext)

    // User Operations
    func getAllUsers() -> [UserProfile]
    func createUser(name: String, loxoneUsername: String, password: String, isExpertMode: Bool, useBiometrics: Bool) throws -> UserProfile
    func updateUser(_ user: UserProfile, name: String?, loxoneUsername: String?, password: String?, isExpertMode: Bool?, useBiometrics: Bool?) throws
    func deleteUser(_ user: UserProfile) throws

    // Authentication
    func login(user: UserProfile) async throws
    func logout()
    func switchUser(to user: UserProfile) async throws

    // Last Selected User
    func getLastSelectedUser() -> UserProfile?
    func shouldAutoLogin() -> Bool

    // Server Configuration
    func saveServerAddresses(local: String?, remote: String?) throws
    func getServerAddresses() -> (local: String?, remote: String?)
}

// MARK: - NotificationServiceProtocol

@MainActor
protocol NotificationServiceProtocol: AnyObject {
    // Published properties
    var isAuthorized: Bool { get }
    var securityNotificationsEnabled: Bool { get set }
    var climateNotificationsEnabled: Bool { get set }
    var temperatureHighThreshold: Double { get set }
    var temperatureLowThreshold: Double { get set }
    var humidityHighThreshold: Double { get set }
    var humidityLowThreshold: Double { get set }

    // Authorization
    func requestAuthorization() async -> Bool
    func checkAuthorization() async

    // Device Registration
    func registerDevice(_ uuid: String, eventTypes: [NotificationEventType])
    func unregisterDevice(_ uuid: String)

    // State Processing
    func processStateChange(controlUUID: String, controlName: String, controlType: String, value: Double)

    // Notifications
    func sendNotification(title: String, body: String, eventType: NotificationEventType, controlUUID: String, critical: Bool)

    // Settings
    func saveSettings()

    // Badge Management
    func clearBadge()
    func removeAllNotifications()
}

// MARK: - Conformance

extension LoxoneService: LoxoneServiceProtocol {}
extension NetworkMonitor: NetworkMonitorProtocol {}
extension KeychainManager: KeychainManagerProtocol {}
extension UserManager: UserManagerProtocol {}
extension NotificationService: NotificationServiceProtocol {}
