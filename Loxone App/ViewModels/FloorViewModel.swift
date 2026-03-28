//
//  FloorViewModel.swift
//  Loxone App
//
//  View model for floor management
//

import Foundation
import SwiftUI
import SwiftData
import Combine

@MainActor
final class FloorViewModel: ObservableObject {
    @Published var floors: [Floor] = []
    @Published var isEditing: Bool = false
    @Published var selectedFloor: Floor?
    @Published var errorMessage: String?

    private var floorRepository: FloorRepository?
    private let loxoneService: LoxoneService

    let availableIcons = [
        "house", "house.fill",
        "stairs", "arrow.up.to.line",
        "square.stack.3d.down.right", "archivebox",
        "leaf", "tree",
        "sun.max", "cloud.sun",
        "car", "car.fill",
        "figure.walk", "person.2",
        "bed.double", "sofa",
        "fork.knife", "cup.and.saucer",
        "shower", "drop",
        "wrench", "gearshape",
        "questionmark.folder"
    ]

    init(loxoneService: LoxoneService = .shared) {
        self.loxoneService = loxoneService
    }

    func setModelContext(_ context: ModelContext) {
        self.floorRepository = FloorRepository(context: context)
        loadFloors()
    }

    // MARK: - Load

    func loadFloors() {
        guard let repo = floorRepository else { return }
        do {
            floors = try repo.all()
            if floors.isEmpty {
                floors = try repo.createDefaultFloors()
            }
        } catch {
            errorMessage = "Failed to load floors: \(error.localizedDescription)"
        }
    }

    // MARK: - Create

    func createFloor(name: String, icon: String) {
        guard let repo = floorRepository else { return }
        do {
            let maxOrder = floors.filter { $0.order < 999 }.map(\.order).max() ?? -1
            _ = try repo.create(name: name, order: maxOrder + 1, icon: icon)
            loadFloors()
        } catch {
            errorMessage = "Failed to create floor: \(error.localizedDescription)"
        }
    }

    // MARK: - Update

    func updateFloor(_ floor: Floor, name: String, icon: String) {
        guard let repo = floorRepository else { return }
        do {
            try repo.update(floor, name: name, icon: icon)
            loadFloors()
        } catch {
            errorMessage = "Failed to update floor: \(error.localizedDescription)"
        }
    }

    // MARK: - Delete

    func deleteFloor(_ floor: Floor) {
        guard let repo = floorRepository else { return }
        guard !floor.isUnassigned else { return }

        if let unassigned = floors.first(where: { $0.isUnassigned }) {
            for roomUUID in floor.roomUUIDs {
                unassigned.addRoom(roomUUID)
            }
        }

        do {
            try repo.delete(floor)
            loadFloors()
        } catch {
            errorMessage = "Failed to delete floor: \(error.localizedDescription)"
        }
    }

    // MARK: - Room Assignment

    func assignRoom(_ roomUUID: String, to floor: Floor) {
        guard let repo = floorRepository else { return }
        do {
            try repo.assignRoom(roomUUID, to: floor, allFloors: floors)
            loadFloors()
        } catch {
            errorMessage = "Failed to assign room: \(error.localizedDescription)"
        }
    }

    func unassignRoom(_ roomUUID: String, from floor: Floor) {
        guard let repo = floorRepository else { return }
        do {
            try repo.removeRoom(roomUUID, from: floor)
            if let unassigned = floors.first(where: { $0.isUnassigned }) {
                try repo.addRoom(roomUUID, to: unassigned)
            }
            loadFloors()
        } catch {
            errorMessage = "Failed to unassign room: \(error.localizedDescription)"
        }
    }

    // MARK: - Reordering

    func moveFloor(from source: IndexSet, to destination: Int) {
        var editableFloors = floors.filter { !$0.isUnassigned }
        editableFloors.move(fromOffsets: source, toOffset: destination)

        for (index, floor) in editableFloors.enumerated() {
            floor.order = index
        }

        do {
            try floorRepository?.save()
            loadFloors()
        } catch {
            errorMessage = "Failed to reorder floors: \(error.localizedDescription)"
        }
    }

    // MARK: - Room Helpers

    func getRooms(for floor: Floor) -> [LoxoneRoom] {
        let allRooms = loxoneService.getRooms()
        if floor.isUnassigned {
            let assignedRooms = Set(floors.filter { !$0.isUnassigned }.flatMap { $0.roomUUIDs })
            return allRooms.filter { !assignedRooms.contains($0.uuid) }
        }
        return allRooms.filter { floor.containsRoom($0.uuid) }
    }

    func getUnassignedRooms() -> [LoxoneRoom] {
        let allRooms = loxoneService.getRooms()
        let assignedRooms = Set(floors.filter { !$0.isUnassigned }.flatMap { $0.roomUUIDs })
        return allRooms.filter { !assignedRooms.contains($0.uuid) }
    }

    func getRoomCount(for floor: Floor) -> Int {
        if floor.isUnassigned {
            return getUnassignedRooms().count
        }
        return floor.roomUUIDs.count
    }
}

