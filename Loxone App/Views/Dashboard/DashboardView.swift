//
//  DashboardView.swift
//  Loxone App
//
//  Dashboard / landing view showing favourites, recent rooms, and climate overview
//

import SwiftUI

struct DashboardView: View {
    @ObservedObject var viewModel: LoxoneViewModel
    let onSelectRoom: (LoxoneRoom) -> Void

    private let columns = [
        GridItem(.adaptive(minimum: 160, maximum: 200), spacing: 16)
    ]

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 24) {
                // Climate Overview
                if !climateSensors.isEmpty {
                    climateSection
                }

                // Favourite Devices
                if !favouriteDevices.isEmpty {
                    favouritesSection
                }

                // Active Devices Summary
                activeDevicesSummary

                // All Rooms quick access
                roomsSection
            }
            .padding()
        }
        .navigationTitle("Dashboard")
    }

    // MARK: - Climate Section

    private var climateSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("Climate", systemImage: "thermometer")
                .font(.headline)

            LazyVGrid(columns: [GridItem(.adaptive(minimum: 140))], spacing: 12) {
                ForEach(climateSensors.prefix(6), id: \.uuid) { control in
                    ClimateCard(
                        control: control,
                        stateStore: viewModel.loxoneService.stateStore
                    )
                }
            }
        }
    }

    // MARK: - Favourites Section

    private var favouritesSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("Favourites", systemImage: "star.fill")
                .font(.headline)

            LazyVGrid(columns: columns, spacing: 16) {
                ForEach(favouriteDevices.prefix(8), id: \.uuid) { control in
                    DeviceCardFactory.makeCard(
                        for: control,
                        stateStore: viewModel.loxoneService.stateStore,
                        viewModel: viewModel
                    )
                }
            }
        }
    }

    // MARK: - Active Devices Summary

    private var activeDevicesSummary: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("Overview", systemImage: "chart.bar")
                .font(.headline)

            LazyVGrid(columns: [GridItem(.adaptive(minimum: 140))], spacing: 12) {
                SummaryCard(
                    title: "Active Devices",
                    value: "\(activeDeviceCount)",
                    icon: "power",
                    color: .green
                )

                SummaryCard(
                    title: "Rooms",
                    value: "\(viewModel.loxoneService.getRooms().count)",
                    icon: "square.grid.2x2",
                    color: .blue
                )

                SummaryCard(
                    title: "Lights On",
                    value: "\(activeLightsCount)",
                    icon: "lightbulb.fill",
                    color: .yellow
                )

                SummaryCard(
                    title: "Blinds",
                    value: "\(activeBlindsCount)",
                    icon: "blinds.horizontal.closed",
                    color: .cyan
                )
            }
        }
    }

    // MARK: - Rooms Section

    private var roomsSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("Rooms", systemImage: "square.grid.2x2")
                .font(.headline)

            LazyVGrid(columns: [GridItem(.adaptive(minimum: 140))], spacing: 12) {
                ForEach(viewModel.loxoneService.getRooms(), id: \.uuid) { room in
                    RoomQuickCard(
                        room: room,
                        deviceCount: viewModel.loxoneService.getControls(for: room.uuid).count,
                        activeCount: activeCount(for: room)
                    )
                    .onTapGesture {
                        onSelectRoom(room)
                    }
                }
            }
        }
    }

    // MARK: - Computed Properties

    private var climateSensors: [LoxoneControl] {
        viewModel.loxoneService.getAllControls().filter { control in
            let name = control.name.lowercased()
            let type = control.type.lowercased()
            return type.contains("infoonlyanalog") && (
                name.contains("temp") || name.contains("humid") || name.contains("feucht")
            )
        }.sorted { $0.name < $1.name }
    }

    private var favouriteDevices: [LoxoneControl] {
        viewModel.loxoneService.getAllControls().filter { $0.isFavorite == true }
            .sorted { $0.name < $1.name }
    }

    private var activeDeviceCount: Int {
        let store = viewModel.loxoneService.stateStore
        return viewModel.loxoneService.getAllControls().filter { control in
            let controlType = LoxoneControlType(rawValue: control.type)
            guard controlType?.isControllable == true else { return false }
            if let activeUUID = control.states?["active"]?.uuidString {
                return store.isOn(activeUUID)
            }
            return store.isOn(control.uuid)
        }.count
    }

    private var activeLightsCount: Int {
        let store = viewModel.loxoneService.stateStore
        return viewModel.loxoneService.getAllControls().filter { control in
            let type = control.type.lowercased()
            guard type.contains("light") || type.contains("dimmer") else { return false }
            if let activeUUID = control.states?["active"]?.uuidString {
                return store.isOn(activeUUID)
            }
            if let activeMoodsUUID = control.states?["activeMoods"]?.uuidString {
                return store.isOn(activeMoodsUUID)
            }
            return store.isOn(control.uuid)
        }.count
    }

    private var activeBlindsCount: Int {
        let store = viewModel.loxoneService.stateStore
        return viewModel.loxoneService.getAllControls().filter { control in
            let type = control.type.lowercased()
            guard type.contains("jalousie") || type.contains("blind") else { return false }
            if let posUUID = control.states?["position"]?.uuidString,
               let state = store.state(for: posUUID) {
                return state.value > 0
            }
            return false
        }.count
    }

    private func activeCount(for room: LoxoneRoom) -> Int {
        let store = viewModel.loxoneService.stateStore
        return viewModel.loxoneService.getControls(for: room.uuid).filter { control in
            let controlType = LoxoneControlType(rawValue: control.type)
            guard controlType?.isControllable == true else { return false }
            if let activeUUID = control.states?["active"]?.uuidString {
                return store.isOn(activeUUID)
            }
            return store.isOn(control.uuid)
        }.count
    }
}

// MARK: - Climate Card

struct ClimateCard: View {
    let control: LoxoneControl
    @ObservedObject var stateStore: DeviceStateStore

    private var sensorType: SensorValueType {
        SensorValueType.detect(from: control.name)
    }

    private var value: Double? {
        if let valueUUID = control.states?["value"]?.uuidString {
            return stateStore.value(for: valueUUID)
        }
        return stateStore.value(for: control.uuid)
    }

    private var formattedValue: String {
        guard let value else { return "--" }
        return value.formatted(decimals: sensorType.decimals)
    }

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: sensorType.icon)
                .font(.title2)
                .foregroundStyle(sensorType == .temperature ? .orange : .blue)
                .frame(width: 32)

            VStack(alignment: .leading, spacing: 2) {
                Text(control.name)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)

                HStack(alignment: .firstTextBaseline, spacing: 2) {
                    Text(formattedValue)
                        .font(.title2)
                        .fontWeight(.bold)
                    Text(sensorType.unit)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }

            Spacer()
        }
        .padding(12)
        .background(Color.secondarySystemBackground, in: RoundedRectangle(cornerRadius: 12))
    }
}

// MARK: - Summary Card

struct SummaryCard: View {
    let title: String
    let value: String
    let icon: String
    let color: Color

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Image(systemName: icon)
                    .foregroundStyle(color)
                Spacer()
            }

            Text(value)
                .font(.title)
                .fontWeight(.bold)

            Text(title)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .padding(12)
        .background(Color.secondarySystemBackground, in: RoundedRectangle(cornerRadius: 12))
    }
}

// MARK: - Room Quick Card

struct RoomQuickCard: View {
    let room: LoxoneRoom
    let deviceCount: Int
    let activeCount: Int

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Image(systemName: room.icon)
                    .font(.title3)
                    .foregroundStyle(.blue)
                Spacer()
                if activeCount > 0 {
                    Text("\(activeCount)")
                        .font(.caption2)
                        .fontWeight(.bold)
                        .foregroundStyle(.white)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(Color.green, in: Capsule())
                }
            }

            Text(room.name)
                .font(.subheadline)
                .fontWeight(.medium)
                .lineLimit(1)

            Text("\(deviceCount) devices")
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .padding(12)
        .background(Color.secondarySystemBackground, in: RoundedRectangle(cornerRadius: 12))
        .contentShape(Rectangle())
    }
}

#Preview {
    NavigationStack {
        DashboardView(viewModel: LoxoneViewModel()) { _ in }
    }
}
