//
//  LoxoneViewModel.swift
//  Loxone App
//
//  Main view model for app state management
//

import Foundation
import SwiftUI
import SwiftData
import Combine

@MainActor
final class LoxoneViewModel: ObservableObject {
    // Services (protocol-based for testability)
    let loxoneService: LoxoneService
    let userManager: UserManager
    let networkMonitor: NetworkMonitor
    let notificationService: NotificationService

    // State
    @Published var selectedFloor: Floor?
    @Published var selectedRoom: LoxoneRoom?
    @Published var isLoading: Bool = false
    @Published var errorMessage: String?
    @Published var showError: Bool = false

    // Floor management
    @Published var floors: [Floor] = []

    private var cancellables = Set<AnyCancellable>()
    private var floorRepository: FloorRepository?

    init(
        loxoneService: LoxoneService = .shared,
        userManager: UserManager = .shared,
        networkMonitor: NetworkMonitor = .shared,
        notificationService: NotificationService = .shared
    ) {
        self.loxoneService = loxoneService
        self.userManager = userManager
        self.networkMonitor = networkMonitor
        self.notificationService = notificationService
        setupBindings()
    }

    // MARK: - Setup

    func setModelContext(_ context: ModelContext) {
        self.floorRepository = FloorRepository(context: context)
        userManager.setModelContext(context)
        loadFloors()
    }
    
    private func setupBindings() {
        // Monitor connection state changes
        // Note: We don't show errors here because WebSocket failures
        // are non-critical if HTTP fetches succeed
        loxoneService.$connectionState
            .receive(on: DispatchQueue.main)
            .sink { [weak self] state in
                if case .error(let message) = state {
                    // Only log, don't show error dialog
                    // The structure might still have loaded via HTTP
                    print("⚠️ [LoxoneViewModel] Connection state error (non-critical): \(message)")
                }
            }
            .store(in: &cancellables)
    }
    
    // MARK: - Connection
    
    func connect() async {
        isLoading = true
        errorMessage = nil
        
        do {
            try await loxoneService.connect()
        } catch {
            showError(error.localizedDescription)
        }
        
        isLoading = false
    }
    
    func disconnect() {
        loxoneService.disconnect()
    }
    
    func refresh() async {
        isLoading = true
        
        do {
            try await loxoneService.fetchStructure()
        } catch {
            showError(error.localizedDescription)
        }
        
        isLoading = false
    }
    
    // MARK: - Room Selection
    
    func selectRoom(_ room: LoxoneRoom?) {
        selectedRoom = room
        if let roomUUID = room?.uuid {
            loxoneService.setCurrentRoom(roomUUID)
        }
    }
    
    // MARK: - Floor Management

    func loadFloors() {
        guard let repo = floorRepository else { return }
        do {
            floors = try repo.all()
            if floors.isEmpty {
                floors = try repo.createDefaultFloors()
            }
        } catch {
            showError("Failed to load floors: \(error.localizedDescription)")
        }
    }

    func createFloor(name: String, icon: String) {
        guard let repo = floorRepository else { return }
        do {
            let maxOrder = floors.filter { !$0.isUnassigned }.map(\.order).max() ?? -1
            _ = try repo.create(name: name, order: maxOrder + 1, icon: icon)
            loadFloors()
        } catch {
            showError("Failed to create floor: \(error.localizedDescription)")
        }
    }

    func updateFloor(_ floor: Floor, name: String, icon: String) {
        guard let repo = floorRepository else { return }
        do {
            try repo.update(floor, name: name, icon: icon)
            loadFloors()
        } catch {
            showError("Failed to update floor: \(error.localizedDescription)")
        }
    }

    func deleteFloor(_ floor: Floor) {
        guard let repo = floorRepository else { return }
        guard !floor.isUnassigned else { return }

        // Move rooms to unassigned
        if let unassigned = floors.first(where: { $0.isUnassigned }) {
            for roomUUID in floor.roomUUIDs {
                unassigned.addRoom(roomUUID)
            }
        }

        do {
            try repo.delete(floor)
            loadFloors()
        } catch {
            showError("Failed to delete floor: \(error.localizedDescription)")
        }
    }

    func assignRoom(_ roomUUID: String, to floor: Floor) {
        guard let repo = floorRepository else { return }
        do {
            try repo.assignRoom(roomUUID, to: floor, allFloors: floors)
        } catch {
            showError("Failed to assign room: \(error.localizedDescription)")
        }
    }

    func addRoomToFloor(_ roomUUID: String, floor: Floor) {
        guard let repo = floorRepository else { return }
        do {
            try repo.addRoom(roomUUID, to: floor)
            loadFloors()
        } catch {
            showError("Failed to add room: \(error.localizedDescription)")
        }
    }

    func removeRoomFromFloor(_ roomUUID: String, floor: Floor) {
        guard let repo = floorRepository else { return }
        do {
            try repo.removeRoom(roomUUID, from: floor)
            loadFloors()
        } catch {
            showError("Failed to remove room: \(error.localizedDescription)")
        }
    }

    func getFloors(for roomUUID: String) -> [Floor] {
        floors.filter { $0.containsRoom(roomUUID) && !$0.isUnassigned }
    }

    func moveFloor(_ floor: Floor, to newOrder: Int) {
        guard !floor.isUnassigned else { return }

        var editableFloors = floors.filter { !$0.isUnassigned }
        editableFloors.removeAll { $0.id == floor.id }
        editableFloors.insert(floor, at: min(newOrder, editableFloors.count))

        for (index, f) in editableFloors.enumerated() {
            f.order = index
        }

        do {
            try floorRepository?.save()
            loadFloors()
        } catch {
            showError("Failed to reorder floors: \(error.localizedDescription)")
        }
    }

    func saveFloorOrder() {
        do {
            try floorRepository?.save()
            loadFloors()
        } catch {
            showError("Failed to save floor order: \(error.localizedDescription)")
        }
    }
    
    // MARK: - Room Helpers
    
    func getRooms(for floor: Floor) -> [LoxoneRoom] {
        let allRooms = loxoneService.getRooms()
        
        if floor.isUnassigned {
            // Return rooms not in any other floor
            let assignedRooms = Set(floors.filter { !$0.isUnassigned }.flatMap { $0.roomUUIDs })
            return allRooms.filter { !assignedRooms.contains($0.uuid) }
        }
        
        return allRooms.filter { floor.containsRoom($0.uuid) }
    }
    
    func getFloor(for room: LoxoneRoom) -> Floor? {
        floors.first { $0.containsRoom(room.uuid) }
    }
    
    // MARK: - Device Control
    
    func toggleSwitch(_ uuid: String) async {
        do {
            try await loxoneService.toggleSwitch(uuid)
        } catch {
            showError(error.localizedDescription)
        }
    }
    
    func setDimmerValue(_ uuid: String, value: Int) async {
        do {
            try await loxoneService.setDimmerValue(uuid, value: value)
        } catch {
            showError(error.localizedDescription)
        }
    }
    
    func sendJalousieCommand(_ uuid: String, command: JalousieCommand) async {
        do {
            try await loxoneService.sendJalousieCommand(uuid, command: command)
        } catch {
            showError(error.localizedDescription)
        }
    }
    
    func sendCommand(_ uuid: String, command: String) async {
        do {
            try await loxoneService.sendCommand(uuid, command: command)
        } catch {
            showError(error.localizedDescription)
        }
    }
    
    // MARK: - Error Handling
    
    func showError(_ message: String) {
        errorMessage = message
        showError = true
    }
    
    func clearError() {
        errorMessage = nil
        showError = false
    }
}

