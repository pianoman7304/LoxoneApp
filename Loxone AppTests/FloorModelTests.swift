//
//  FloorModelTests.swift
//  Loxone AppTests
//
//  Tests for the Floor SwiftData model and its helper methods
//

import XCTest
import SwiftData
@testable import Loxone_App

@MainActor
final class FloorModelTests: XCTestCase {

    private var container: ModelContainer!

    override func setUpWithError() throws {
        let config = ModelConfiguration(isStoredInMemoryOnly: true)
        container = try ModelContainer(for: Floor.self, configurations: config)
    }

    override func tearDownWithError() throws {
        container = nil
    }

    private func makeFloor(name: String = "Test", order: Int = 0, icon: String = "house", rooms: [String] = []) -> Floor {
        let floor = Floor(name: name, order: order, icon: icon, roomUUIDs: rooms)
        container.mainContext.insert(floor)
        return floor
    }

    // MARK: - Basic Properties

    func testFloorInitialValues() {
        let floor = makeFloor(name: "Ground Floor", order: 0, icon: "house")
        XCTAssertEqual(floor.name, "Ground Floor")
        XCTAssertEqual(floor.order, 0)
        XCTAssertEqual(floor.icon, "house")
        XCTAssertTrue(floor.roomUUIDs.isEmpty)
    }

    func testFloorIdIsUUID() {
        let floor = makeFloor()
        XCTAssertNotNil(floor.id)
    }

    func testTwoFloorsHaveDifferentIds() {
        let f1 = makeFloor(name: "A")
        let f2 = makeFloor(name: "B")
        XCTAssertNotEqual(f1.id, f2.id)
    }

    // MARK: - containsRoom

    func testContainsRoomReturnsTrueWhenPresent() {
        let floor = makeFloor(rooms: ["uuid-1", "uuid-2"])
        XCTAssertTrue(floor.containsRoom("uuid-1"))
        XCTAssertTrue(floor.containsRoom("uuid-2"))
    }

    func testContainsRoomReturnsFalseWhenAbsent() {
        let floor = makeFloor(rooms: ["uuid-1"])
        XCTAssertFalse(floor.containsRoom("uuid-99"))
    }

    func testContainsRoomReturnsFalseOnEmpty() {
        let floor = makeFloor()
        XCTAssertFalse(floor.containsRoom("anything"))
    }

    // MARK: - addRoom

    func testAddRoomAppendsUUID() {
        let floor = makeFloor()
        floor.addRoom("new-room")
        XCTAssertTrue(floor.containsRoom("new-room"))
        XCTAssertEqual(floor.roomUUIDs.count, 1)
    }

    func testAddRoomDoesNotDuplicate() {
        let floor = makeFloor()
        floor.addRoom("room-1")
        floor.addRoom("room-1")
        XCTAssertEqual(floor.roomUUIDs.count, 1)
    }

    func testAddMultipleRooms() {
        let floor = makeFloor()
        floor.addRoom("r1")
        floor.addRoom("r2")
        floor.addRoom("r3")
        XCTAssertEqual(floor.roomUUIDs.count, 3)
        XCTAssertTrue(floor.containsRoom("r1"))
        XCTAssertTrue(floor.containsRoom("r2"))
        XCTAssertTrue(floor.containsRoom("r3"))
    }

    // MARK: - removeRoom

    func testRemoveRoomDeletesUUID() {
        let floor = makeFloor(rooms: ["r1", "r2"])
        floor.removeRoom("r1")
        XCTAssertFalse(floor.containsRoom("r1"))
        XCTAssertTrue(floor.containsRoom("r2"))
    }

    func testRemoveNonexistentRoomIsNoop() {
        let floor = makeFloor(rooms: ["r1"])
        floor.removeRoom("ghost")
        XCTAssertEqual(floor.roomUUIDs.count, 1)
    }

    func testRemoveAllRooms() {
        let floor = makeFloor(rooms: ["r1", "r2", "r3"])
        floor.removeRoom("r1")
        floor.removeRoom("r2")
        floor.removeRoom("r3")
        XCTAssertTrue(floor.roomUUIDs.isEmpty)
    }

    func testRemoveRoomReducesCount() {
        let floor = makeFloor(rooms: ["r1", "r2", "r3"])
        floor.removeRoom("r2")
        XCTAssertEqual(floor.roomUUIDs.count, 2)
    }

    // MARK: - isUnassigned

    func testIsUnassignedTrueWhenOrder999() {
        let floor = makeFloor(name: "Unassigned", order: 999)
        XCTAssertTrue(floor.isUnassigned)
    }

    func testIsUnassignedFalseForNormalOrder() {
        let floor = makeFloor(order: 0)
        XCTAssertFalse(floor.isUnassigned)
        let floor2 = makeFloor(order: 998)
        XCTAssertFalse(floor2.isUnassigned)
    }

    // MARK: - createDefaultFloors

    func testCreateDefaultFloorsCount() {
        let floors = Floor.createDefaultFloors()
        XCTAssertEqual(floors.count, 5)
    }

    func testCreateDefaultFloorsContainsUnassigned() {
        let floors = Floor.createDefaultFloors()
        let unassigned = floors.first { $0.isUnassigned }
        XCTAssertNotNil(unassigned)
        XCTAssertEqual(unassigned?.name, "Unassigned")
    }

    func testCreateDefaultFloorsHaveUniqueOrders() {
        let floors = Floor.createDefaultFloors()
        let orders = floors.map(\.order)
        let uniqueOrders = Set(orders)
        XCTAssertEqual(orders.count, uniqueOrders.count)
    }

    func testCreateDefaultFloorsHaveIcons() {
        let floors = Floor.createDefaultFloors()
        for floor in floors {
            XCTAssertFalse(floor.icon.isEmpty, "\(floor.name) has no icon")
        }
    }

    func testCreateDefaultFloorsHaveNames() {
        let floors = Floor.createDefaultFloors()
        for floor in floors {
            XCTAssertFalse(floor.name.isEmpty)
        }
    }

    func testDefaultFloorsHaveEmptyRooms() {
        let floors = Floor.createDefaultFloors()
        for floor in floors {
            XCTAssertTrue(floor.roomUUIDs.isEmpty)
        }
    }

    func testDefaultFloorNamesAreKnown() {
        let floors = Floor.createDefaultFloors()
        let names = Set(floors.map(\.name))
        XCTAssertTrue(names.contains("Ground Floor"))
        XCTAssertTrue(names.contains("Unassigned"))
    }

    // MARK: - Persistence

    func testSavingFloorToContext() throws {
        let floor = makeFloor(name: "Saved Floor", order: 1)
        try container.mainContext.save()

        let descriptor = FetchDescriptor<Floor>()
        let fetched = try container.mainContext.fetch(descriptor)
        XCTAssertTrue(fetched.contains { $0.name == "Saved Floor" })
    }

    func testDeletingFloorFromContext() throws {
        let floor = makeFloor(name: "ToDelete")
        try container.mainContext.save()
        container.mainContext.delete(floor)
        try container.mainContext.save()

        let descriptor = FetchDescriptor<Floor>()
        let fetched = try container.mainContext.fetch(descriptor)
        XCTAssertFalse(fetched.contains { $0.name == "ToDelete" })
    }
}
