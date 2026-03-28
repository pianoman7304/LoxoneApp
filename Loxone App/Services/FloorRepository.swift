//
//  FloorRepository.swift
//  Loxone App
//
//  Repository pattern for Floor persistence operations
//

import Foundation
import SwiftData

@MainActor
protocol FloorRepositoryProtocol {
    func all() throws -> [Floor]
    func create(name: String, order: Int, icon: String) throws -> Floor
    func update(_ floor: Floor, name: String, icon: String) throws
    func delete(_ floor: Floor) throws
    func save() throws
    func assignRoom(_ roomUUID: String, to floor: Floor, allFloors: [Floor]) throws
    func addRoom(_ roomUUID: String, to floor: Floor) throws
    func removeRoom(_ roomUUID: String, from floor: Floor) throws
    func createDefaultFloors() throws -> [Floor]
}

@MainActor
final class FloorRepository: FloorRepositoryProtocol {
    private let context: ModelContext

    init(context: ModelContext) {
        self.context = context
    }

    func all() throws -> [Floor] {
        let descriptor = FetchDescriptor<Floor>(
            sortBy: [SortDescriptor(\.order)]
        )
        return try context.fetch(descriptor)
    }

    func create(name: String, order: Int, icon: String) throws -> Floor {
        let floor = Floor(name: name, order: order, icon: icon)
        context.insert(floor)
        try context.save()
        return floor
    }

    func update(_ floor: Floor, name: String, icon: String) throws {
        floor.name = name
        floor.icon = icon
        try context.save()
    }

    func delete(_ floor: Floor) throws {
        guard !floor.isUnassigned else { return }
        context.delete(floor)
        try context.save()
    }

    func save() throws {
        try context.save()
    }

    func assignRoom(_ roomUUID: String, to floor: Floor, allFloors: [Floor]) throws {
        // Remove from all floors first (exclusive assignment)
        for f in allFloors {
            f.removeRoom(roomUUID)
        }
        floor.addRoom(roomUUID)
        try context.save()
    }

    func addRoom(_ roomUUID: String, to floor: Floor) throws {
        floor.addRoom(roomUUID)
        try context.save()
    }

    func removeRoom(_ roomUUID: String, from floor: Floor) throws {
        floor.removeRoom(roomUUID)
        try context.save()
    }

    func createDefaultFloors() throws -> [Floor] {
        let defaultFloors = Floor.createDefaultFloors()
        for floor in defaultFloors {
            context.insert(floor)
        }
        try context.save()
        return defaultFloors
    }
}
