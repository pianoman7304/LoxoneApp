//
//  SettingsView.swift
//  Loxone App
//
//  Main settings view
//

import SwiftUI

struct SettingsView: View {
    @ObservedObject var userViewModel: UserViewModel
    @ObservedObject var viewModel: LoxoneViewModel
    
    @Environment(\.dismiss) private var dismiss
    
    var body: some View {
        NavigationStack {
            List {
                // Current user section
                if let currentUser = userViewModel.currentUser {
                    Section("Current Profile") {
                        currentUserRow(currentUser)
                    }
                }

                // User management
                Section("Profiles") {
                    NavigationLink {
                        UserManagementView(userViewModel: userViewModel)
                    } label: {
                        Label("Manage Profiles", systemImage: "person.2")
                    }

                    Button(role: .destructive) {
                        userViewModel.logout()
                        dismiss()
                    } label: {
                        Label("Switch Profile", systemImage: "rectangle.portrait.and.arrow.right")
                    }
                }

                // Connection settings - consolidated inline
                Section("Connection") {
                    NavigationLink {
                        ConnectionSettingsView(userViewModel: userViewModel)
                    } label: {
                        Label("Server Connection", systemImage: "server.rack")
                    }

                    HStack {
                        Label("Status", systemImage: viewModel.loxoneService.connectionState.icon)
                        Spacer()
                        HStack(spacing: 6) {
                            Circle()
                                .fill(connectionColor)
                                .frame(width: 8, height: 8)
                            Text(viewModel.loxoneService.connectionState.description)
                        }
                        .foregroundStyle(.secondary)
                    }

                    HStack {
                        Label("Network", systemImage: viewModel.networkMonitor.status.icon)
                        Spacer()
                        Text(viewModel.networkMonitor.status.description)
                            .foregroundStyle(.secondary)
                    }
                }

                // Organization
                Section("Organization") {
                    NavigationLink {
                        FloorManagementView(viewModel: viewModel)
                    } label: {
                        Label("Manage Floors", systemImage: "building.2")
                    }
                }

                // Notifications
                Section("Alerts") {
                    NavigationLink {
                        NotificationSettingsView()
                    } label: {
                        Label("Notifications", systemImage: "bell")
                    }
                }

                // Expert mode
                if userViewModel.currentUser?.isExpertMode == true {
                    Section {
                        NavigationLink {
                            ExpertMenuView()
                        } label: {
                            Label("Expert Configuration", systemImage: "wrench.and.screwdriver")
                        }
                    } header: {
                        Text("Expert Mode")
                    } footer: {
                        Text("Advanced Loxone configuration options")
                    }
                }

                // About
                Section("About") {
                    HStack {
                        Text("Version")
                        Spacer()
                        Text("\(AppConstants.appVersion) (\(AppConstants.buildNumber))")
                            .foregroundStyle(.secondary)
                    }

                    if let serverName = viewModel.loxoneService.miniserverName {
                        HStack {
                            Text("Miniserver")
                            Spacer()
                            Text(serverName)
                                .foregroundStyle(.secondary)
                        }
                    }

                    Button {
                        Task { await viewModel.refresh() }
                    } label: {
                        Label("Refresh Structure", systemImage: "arrow.clockwise")
                    }
                }
            }
            .navigationTitle("Settings")
            .inlineNavigationBarTitle()
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        dismiss()
                    }
                }
            }
        }
    }

    private var connectionColor: Color {
        switch viewModel.loxoneService.connectionState {
        case .connected: return .green
        case .connecting: return .orange
        case .disconnected: return .gray
        case .error: return .red
        }
    }
    
    // MARK: - Current User Row
    
    private func currentUserRow(_ user: UserProfile) -> some View {
        HStack(spacing: 12) {
            // Avatar
            ZStack {
                Circle()
                    .fill(user.isExpertMode ? Color.orange.opacity(0.2) : Color.blue.opacity(0.2))
                    .frame(width: 50, height: 50)
                
                Image(systemName: user.modeIcon)
                    .font(.title2)
                    .foregroundStyle(user.isExpertMode ? .orange : .blue)
            }
            
            // Info
            VStack(alignment: .leading, spacing: 4) {
                Text(user.name)
                    .font(.headline)
                
                HStack(spacing: 8) {
                    Text(user.loxoneUsername)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                    
                    if user.isExpertMode {
                        Text("Expert")
                            .font(.caption2)
                            .fontWeight(.medium)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Color.orange.opacity(0.2))
                            .foregroundStyle(.orange)
                            .clipShape(Capsule())
                    }
                }
            }
            
            Spacer()
            
            if user.useBiometrics {
                Image(systemName: "faceid")
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
    }
}

#Preview {
    SettingsView(
        userViewModel: UserViewModel(),
        viewModel: LoxoneViewModel()
    )
}

