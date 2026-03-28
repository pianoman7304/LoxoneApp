//
//  SwitchCard.swift
//  Loxone App
//
//  Device card for switches and pushbuttons
//

import SwiftUI

struct SwitchCard: View {
    let control: LoxoneControl
    @ObservedObject var stateStore: DeviceStateStore
    @ObservedObject var viewModel: LoxoneViewModel
    
    @State private var isToggling = false
    
    private var state: DeviceState? {
        // First try to get state from the control's "active" state UUID
        if let activeStateUUID = control.states?["active"]?.uuidString {
            let activeState = stateStore.state(for: activeStateUUID)
            print("🔘 [SwitchCard] \(control.name) - active state UUID: \(activeStateUUID), value: \(activeState?.value ?? -1)")
            if activeState != nil {
                return activeState
            }
        }
        
        // Fallback to the control's main UUID
        let mainState = stateStore.state(for: control.uuid)
        print("🔘 [SwitchCard] \(control.name) - main UUID: \(control.uuid), value: \(mainState?.value ?? -1)")
        print("🔘 [SwitchCard] \(control.name) - available states: \(control.states?.keys.joined(separator: ", ") ?? "none")")
        return mainState
    }
    
    private var isOn: Bool {
        state?.isOn ?? false
    }
    
    var body: some View {
        Button {
            toggle()
        } label: {
            cardContent
        }
        .buttonStyle(.plain)
        .disabled(isToggling)
        .opacity(isToggling ? 0.6 : 1.0)
    }
    
    // MARK: - Card Content

    private var cardContent: some View {
        DeviceCard(accentColor: .green, isActive: isOn) {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    DeviceCardHeader(icon: isOn ? "power.circle.fill" : "power.circle", accentColor: .green, isActive: isOn, showGlow: true)
                    Spacer()
                    DeviceStatusBadge(isOn ? "ON" : "OFF", color: .green, isActive: isOn)
                }

                Spacer()

                HStack(spacing: 8) {
                    Circle()
                        .fill(isOn ? Color.green : Color.secondary.opacity(0.3))
                        .frame(width: 12, height: 12)
                        .shadow(color: isOn ? .green.opacity(0.5) : .clear, radius: 4)
                    Text(isOn ? "ON" : "OFF")
                        .font(.title2)
                        .fontWeight(.bold)
                        .foregroundStyle(isOn ? .primary : .secondary)
                }

                DeviceCardFooter(name: control.name, typeName: "Switch")
            }
        }
        .animation(.easeInOut(duration: 0.2), value: isToggling)
    }
    
    // MARK: - Actions
    
    private func toggle() {
        isToggling = true
        
        Task {
            await viewModel.toggleSwitch(control.uuid)
            
            // Add small delay for UI feedback
            try? await Task.sleep(nanoseconds: 200_000_000)
            isToggling = false
        }
    }
}

#Preview {
    HStack {
        SwitchCard(
            control: LoxoneControl.preview(name: "Living Room Light", type: "Switch"),
            stateStore: DeviceStateStore(),
            viewModel: LoxoneViewModel()
        )
        
        SwitchCard(
            control: LoxoneControl.preview(name: "Kitchen Light On", type: "Switch"),
            stateStore: {
                let store = DeviceStateStore()
                store.update(uuid: "preview-on", value: 1)
                return store
            }(),
            viewModel: LoxoneViewModel()
        )
    }
    .padding()
}

// MARK: - Preview Helpers

extension LoxoneControl {
    static func preview(name: String, type: String, uuid: String = "preview") -> LoxoneControl {
        // Create a mock control for previews
        let jsonString = """
        {
            "uuid": "\(uuid)",
            "name": "\(name)",
            "type": "\(type)"
        }
        """
        let data = jsonString.data(using: .utf8)!
        return try! JSONDecoder().decode(LoxoneControl.self, from: data)
    }
}

