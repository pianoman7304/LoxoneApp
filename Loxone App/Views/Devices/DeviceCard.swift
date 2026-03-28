//
//  DeviceCard.swift
//  Loxone App
//
//  Unified device card container providing common chrome for all card types
//

import SwiftUI

struct DeviceCard<Content: View>: View {
    let accentColor: Color
    let isActive: Bool
    let height: CGFloat
    @ViewBuilder let content: () -> Content

    init(
        accentColor: Color = .green,
        isActive: Bool = false,
        height: CGFloat = 180,
        @ViewBuilder content: @escaping () -> Content
    ) {
        self.accentColor = accentColor
        self.isActive = isActive
        self.height = height
        self.content = content
    }

    var body: some View {
        content()
            .padding()
            .frame(height: height)
            .background(
                RoundedRectangle(cornerRadius: 16)
                    .fill(Color.secondarySystemBackground)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 16)
                    .stroke(isActive ? accentColor.opacity(0.3) : Color.clear, lineWidth: 2)
            )
            .animation(.spring(response: 0.3), value: isActive)
    }
}

// MARK: - Device Card Header

struct DeviceCardHeader: View {
    let icon: String
    let accentColor: Color
    let isActive: Bool
    let showGlow: Bool

    init(icon: String, accentColor: Color = .green, isActive: Bool = false, showGlow: Bool = false) {
        self.icon = icon
        self.accentColor = accentColor
        self.isActive = isActive
        self.showGlow = showGlow
    }

    var body: some View {
        ZStack {
            if isActive && showGlow {
                Circle()
                    .fill(accentColor.opacity(0.3))
                    .frame(width: 50, height: 50)
                    .blur(radius: 8)
            }

            Circle()
                .fill(isActive ? accentColor.opacity(0.2) : Color.secondary.opacity(0.1))
                .frame(width: 44, height: 44)

            Image(systemName: icon)
                .font(.title3)
                .foregroundStyle(isActive ? accentColor : .secondary)
        }
    }
}

// MARK: - Status Badge

struct DeviceStatusBadge: View {
    let text: String
    let color: Color
    let isActive: Bool

    init(_ text: String, color: Color = .green, isActive: Bool = false) {
        self.text = text
        self.color = color
        self.isActive = isActive
    }

    var body: some View {
        HStack(spacing: 4) {
            Circle()
                .fill(isActive ? color : Color.secondary.opacity(0.5))
                .frame(width: 8, height: 8)

            Text(text)
                .font(.caption2)
                .fontWeight(.bold)
                .foregroundStyle(isActive ? color : .secondary)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(
            Capsule()
                .fill(isActive ? color.opacity(0.1) : Color.secondary.opacity(0.1))
        )
    }
}

// MARK: - Device Card Footer

struct DeviceCardFooter: View {
    let name: String
    let typeName: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(name)
                .font(.subheadline)
                .fontWeight(.medium)
                .lineLimit(1)

            Text(typeName)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
    }
}

#Preview {
    LazyVGrid(columns: [GridItem(.adaptive(minimum: 160))], spacing: 16) {
        DeviceCard(accentColor: .green, isActive: true) {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    DeviceCardHeader(icon: "power.circle.fill", accentColor: .green, isActive: true, showGlow: true)
                    Spacer()
                    DeviceStatusBadge("ON", color: .green, isActive: true)
                }
                Spacer()
                DeviceCardFooter(name: "Living Room Light", typeName: "Switch")
            }
        }

        DeviceCard(accentColor: .yellow, isActive: false) {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    DeviceCardHeader(icon: "sun.max", accentColor: .yellow, isActive: false)
                    Spacer()
                    DeviceStatusBadge("OFF", color: .yellow, isActive: false)
                }
                Spacer()
                DeviceCardFooter(name: "Kitchen Dimmer", typeName: "Dimmer")
            }
        }
    }
    .padding()
}
