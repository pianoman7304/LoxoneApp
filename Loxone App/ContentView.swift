//
//  ContentView.swift
//  Loxone App
//
//  Root view with adaptive navigation for iOS, iPadOS, and macOS
//

import SwiftUI
import SwiftData

struct ContentView: View {
    @Environment(\.modelContext) private var modelContext
    #if os(iOS)
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    #endif
    @StateObject private var viewModel = LoxoneViewModel()
    @StateObject private var userViewModel = UserViewModel()

    @State private var selectedFloor: Floor?
    @State private var selectedRoom: LoxoneRoom?
    @State private var showAllRooms: Bool = true
    @State private var columnVisibility: NavigationSplitViewVisibility = .all
    @State private var showSettings = false

    var body: some View {
        Group {
            if userViewModel.isAuthenticated {
                adaptiveNavigationView
            } else {
                UserSelectorView()
                    .environmentObject(userViewModel)
            }
        }
        .onAppear {
            viewModel.setModelContext(modelContext)
            userViewModel.setModelContext(modelContext)
        }
        .onChange(of: userViewModel.isAuthenticated) { _, isAuth in
            if isAuth {
                showAllRooms = true
                selectedFloor = nil
                selectedRoom = nil
            }
        }
    }

    // MARK: - Adaptive Navigation (Proposal 7: Room-first on iPhone)

    @ViewBuilder
    private var adaptiveNavigationView: some View {
        #if os(iOS)
        if horizontalSizeClass == .compact {
            compactNavigationView
        } else {
            regularNavigationView
        }
        #else
        regularNavigationView
        #endif
    }

    // MARK: - Compact (iPhone): TabView with Dashboard, Rooms, Settings

    #if os(iOS)
    private var compactNavigationView: some View {
        TabView {
            // Dashboard tab
            NavigationStack {
                DashboardView(viewModel: viewModel) { room in
                    selectedRoom = room
                }
                .navigationDestination(item: $selectedRoom) { room in
                    DeviceGridView(room: room, viewModel: viewModel)
                        .navigationTitle(room.name)
                }
            }
            .tabItem {
                Label("Dashboard", systemImage: "house")
            }

            // Rooms tab
            NavigationStack {
                CompactRoomListView(viewModel: viewModel, selectedRoom: $selectedRoom)
                    .navigationTitle("Rooms")
                    .navigationDestination(item: $selectedRoom) { room in
                        DeviceGridView(room: room, viewModel: viewModel)
                            .navigationTitle(room.name)
                    }
            }
            .tabItem {
                Label("Rooms", systemImage: "square.grid.2x2")
            }

            // Settings tab
            NavigationStack {
                SettingsView(userViewModel: userViewModel, viewModel: viewModel)
            }
            .tabItem {
                Label("Settings", systemImage: "gearshape")
            }
        }
        .overlay(alignment: .bottom) {
            connectionStatusBar
        }
        .alert("Error", isPresented: $viewModel.showError) {
            Button("OK", role: .cancel) { viewModel.clearError() }
        } message: {
            if let error = viewModel.errorMessage { Text(error) }
        }
    }
    #endif

    // MARK: - Regular (iPad/Mac): 3-column NavigationSplitView

    private var regularNavigationView: some View {
        NavigationSplitView(columnVisibility: $columnVisibility) {
            FloorListView(
                selectedFloor: $selectedFloor,
                showAllRooms: $showAllRooms,
                viewModel: viewModel
            )
            .navigationTitle("Floors")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Menu {
                        Button {
                            showSettings = true
                        } label: {
                            Label("Settings", systemImage: "gearshape")
                        }
                        Divider()
                        Button {
                            Task { await viewModel.refresh() }
                        } label: {
                            Label("Refresh", systemImage: "arrow.clockwise")
                        }
                        Divider()
                        Button(role: .destructive) {
                            userViewModel.logout()
                        } label: {
                            Label("Logout", systemImage: "rectangle.portrait.and.arrow.right")
                        }
                    } label: {
                        Label("More", systemImage: "ellipsis.circle")
                    }
                }
            }
        } content: {
            RoomListView(
                floor: selectedFloor,
                showAllRooms: showAllRooms,
                selectedRoom: $selectedRoom,
                viewModel: viewModel
            )
            .navigationTitle(showAllRooms ? "All Rooms" : (selectedFloor?.name ?? "Rooms"))
        } detail: {
            if let room = selectedRoom {
                DeviceGridView(room: room, viewModel: viewModel)
                    .navigationTitle(room.name)
            } else {
                ContentUnavailableView(
                    "Select a Room",
                    systemImage: "square.grid.2x2",
                    description: Text("Choose a room to view its devices")
                )
            }
        }
        .navigationSplitViewStyle(.balanced)
        .sheet(isPresented: $showSettings) {
            SettingsView(userViewModel: userViewModel, viewModel: viewModel)
        }
        .alert("Error", isPresented: $viewModel.showError) {
            Button("OK", role: .cancel) { viewModel.clearError() }
        } message: {
            if let error = viewModel.errorMessage { Text(error) }
        }
        .overlay(alignment: .bottomTrailing) {
            ConnectionStatusDot(
                state: viewModel.loxoneService.connectionState,
                networkStatus: viewModel.networkMonitor.status
            )
            .padding()
        }
    }

    // MARK: - Connection Status (Proposal 10: Simplified UX)

    private var connectionStatusBar: some View {
        ConnectionStatusBar(
            state: viewModel.loxoneService.connectionState,
            networkStatus: viewModel.networkMonitor.status
        )
    }
}

// MARK: - Compact Room List (iPhone — flat list with optional floor filter)

struct CompactRoomListView: View {
    @ObservedObject var viewModel: LoxoneViewModel
    @Binding var selectedRoom: LoxoneRoom?

    @State private var searchText = ""
    @State private var selectedFloorFilter: Floor?

    var body: some View {
        List {
            // Optional floor filter pills
            if !viewModel.floors.filter({ !$0.isUnassigned }).isEmpty {
                Section {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            FilterPill(title: "All", icon: "square.grid.2x2", isSelected: selectedFloorFilter == nil) {
                                selectedFloorFilter = nil
                            }
                            ForEach(viewModel.floors.filter { !$0.isUnassigned }) { floor in
                                FilterPill(title: floor.name, icon: floor.icon, isSelected: selectedFloorFilter?.id == floor.id) {
                                    selectedFloorFilter = floor
                                }
                            }
                        }
                    }
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                }
            }

            // Room list
            ForEach(filteredRooms, id: \.uuid) { room in
                Button {
                    selectedRoom = room
                } label: {
                    HStack(spacing: 12) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 8)
                                .fill(Color.secondarySystemBackground)
                                .frame(width: 44, height: 44)
                            Image(systemName: room.icon)
                                .font(.title3)
                        }
                        VStack(alignment: .leading, spacing: 2) {
                            Text(room.name)
                                .font(.body)
                                .fontWeight(.medium)
                            Text("\(viewModel.loxoneService.getControls(for: room.uuid).count) devices")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Image(systemName: "chevron.right")
                            .font(.caption)
                            .foregroundStyle(.tertiary)
                    }
                    .padding(.vertical, 4)
                }
                .buttonStyle(.plain)
            }
        }
        .searchable(text: $searchText, prompt: "Search rooms")
    }

    private var filteredRooms: [LoxoneRoom] {
        var rooms: [LoxoneRoom]
        if let floor = selectedFloorFilter {
            rooms = viewModel.getRooms(for: floor)
        } else {
            rooms = viewModel.loxoneService.getRooms()
        }
        if !searchText.isEmpty {
            rooms = rooms.filter { $0.name.localizedCaseInsensitiveContains(searchText) }
        }
        return rooms
    }
}

// MARK: - Connection Status Dot (Proposal 10: toolbar dot for iPad/Mac)

struct ConnectionStatusDot: View {
    let state: LoxoneConnectionState
    let networkStatus: NetworkStatus

    @State private var isExpanded = false

    var body: some View {
        Button {
            withAnimation(.spring(response: 0.3)) { isExpanded.toggle() }
        } label: {
            HStack(spacing: 8) {
                Circle()
                    .fill(statusColor)
                    .frame(width: 8, height: 8)

                if isExpanded {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(state.description)
                            .font(.caption)
                            .fontWeight(.medium)
                        Text(networkStatus.description)
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .padding(.horizontal, isExpanded ? 12 : 8)
            .padding(.vertical, 8)
            .background(.ultraThinMaterial, in: Capsule())
        }
        .buttonStyle(.plain)
    }

    private var statusColor: Color {
        switch state {
        case .connected: return .green
        case .connecting: return .orange
        case .disconnected: return .gray
        case .error: return .red
        }
    }
}

// MARK: - Connection Status Bar (Proposal 10: non-blocking banner for iPhone)

struct ConnectionStatusBar: View {
    let state: LoxoneConnectionState
    let networkStatus: NetworkStatus

    @State private var isVisible = false
    @State private var autoDismissTask: Task<Void, Never>?

    var body: some View {
        Group {
            if isVisible, case .error(let message) = state {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundStyle(.white)
                    Text(message)
                        .font(.caption)
                        .foregroundStyle(.white)
                        .lineLimit(1)
                    Spacer()
                    Button {
                        withAnimation { isVisible = false }
                    } label: {
                        Image(systemName: "xmark")
                            .font(.caption2)
                            .foregroundStyle(.white.opacity(0.8))
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .background(Color.red, in: RoundedRectangle(cornerRadius: 12))
                .padding(.horizontal)
                .padding(.bottom, 60) // Above tab bar
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .onChange(of: state) { _, newState in
            if case .error = newState {
                withAnimation { isVisible = true }
                // Auto-dismiss after 5 seconds if connection recovers
                autoDismissTask?.cancel()
                autoDismissTask = Task {
                    try? await Task.sleep(nanoseconds: 5_000_000_000)
                    guard !Task.isCancelled else { return }
                    withAnimation { isVisible = false }
                }
            } else if newState == .connected {
                autoDismissTask?.cancel()
                withAnimation { isVisible = false }
            }
        }
    }
}

// MARK: - Legacy Connection Status Badge (kept for compatibility)

struct ConnectionStatusBadge: View {
    let state: LoxoneConnectionState
    let networkStatus: NetworkStatus

    var body: some View {
        ConnectionStatusDot(state: state, networkStatus: networkStatus)
    }
}

// MARK: - Preview

#Preview {
    ContentView()
        .modelContainer(for: [UserProfile.self, Floor.self])
}
