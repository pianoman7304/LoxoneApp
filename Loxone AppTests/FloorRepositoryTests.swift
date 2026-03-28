//
//  FloorRepositoryTests.swift
//  Loxone AppTests
//
//  Tests for FloorRepository persistence operations
//

import XCTest
import SwiftData
@testable import Loxone_App

@MainActor
final class FloorRepositoryTests: XCTestCase {

    private var container: ModelContainer!
    private var context: ModelContext!
    private var repository: FloorRepository!

    override func setUp() async throws {
        let schema = Schema([Floor.self])
        let config = ModelConfiguration(isStoredInMemoryOnly: true)
        container = try ModelContainer(for: schema, configurations: [config])
        context = ModelContext(container)
        repository = FloorRepository(context: context)
    }

    override func tearDown() async throws {
        container = nil
        context = nil
        repository = nil
    }

    // MARK: - all()

    func testAllReturnsEmptyInitially() throws {
        let floors = try repository.all()
        XCTAssertTrue(floors.isEmpty)
    }

    func testAllReturnsSortedByOrder() throws {
        _ = try repository.create(name: "Second", order: 1, icon: "house")
        _ = try repository.create(name: "First", order: 0, icon: "stairs")
        _ = try repository.create(name: "Third", order: 2, icon: "car")

        let floors = try repository.all()
        XCTAssertEqual(floors.count, 3)
        XCTAssertEqual(floors[0].name, "First")
        XCTAssertEqual(floors[1].name, "Second")
        XCTAssertEqual(floors[2].name, "Third")
    }

    // MARK: - create()

    func testCreateFloor() throws {
        let floor = try repository.create(name: "Ground Floor", order: 0, icon: "house")
        XCTAssertEqual(floor.name, "Ground Floor")
        XCTAssertEqual(floor.order, 0)
        XCTAssertEqual(floor.icon, "house")

        let all = try repository.all()
        XCTAssertEqual(all.count, 1)
    }

    // MARK: - update()

    func testUpdateFloor() throws {
        let floor = try repository.create(name: "Old Name", order: 0, icon: "house")
        try repository.update(floor, name: "New Name", icon: "stairs")

        XCTAssertEqual(floor.name, "New Name")
        XCTAssertEqual(floor.icon, "stairs")
    }

    // MARK: - delete()

    func testDeleteFloor() throws {
        let floor = try repository.create(name: "To Delete", order: 0, icon: "house")
        try repository.delete(floor)

        let all = try repository.all()
        XCTAssertEqual(all.count, 0)
    }

    func testDeleteUnassignedFloorIsNoOp() throws {
        let floor = Floor(name: "Unassigned", order: 999, icon: "questionmark.folder")
        context.insert(floor)
        try context.save()

        try repository.delete(floor) // should not delete

        let all = try repository.all()
        XCTAssertEqual(all.count, 1)
    }

    // MARK: - Room Assignment

    func testAddRoom() throws {
        let floor = try repository.create(name: "Floor", order: 0, icon: "house")
        try repository.addRoom("room-1", to: floor)

        XCTAssertTrue(floor.containsRoom("room-1"))
    }

    func testRemoveRoom() throws {
        let floor = try repository.create(name: "Floor", order: 0, icon: "house")
        try repository.addRoom("room-1", to: floor)
        try repository.removeRoom("room-1", from: floor)

        XCTAssertFalse(floor.containsRoom("room-1"))
    }

    func testAssignRoomExclusive() throws {
        let floor1 = try repository.create(name: "Floor 1", order: 0, icon: "house")
        let floor2 = try repository.create(name: "Floor 2", order: 1, icon: "stairs")

        try repository.addRoom("room-1", to: floor1)
        let allFloors = try repository.all()
        try repository.assignRoom("room-1", to: floor2, allFloors: allFloors)

        XCTAssertFalse(floor1.containsRoom("room-1"))
        XCTAssertTrue(floor2.containsRoom("room-1"))
    }

    // MARK: - createDefaultFloors()

    func testCreateDefaultFloors() throws {
        let defaults = try repository.createDefaultFloors()
        XCTAssertGreaterThan(defaults.count, 0)

        let all = try repository.all()
        XCTAssertEqual(all.count, defaults.count)
    }
}
