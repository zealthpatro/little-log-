// The small widget's face: draws a SmallWidgetModel (native-ios/Shared/SmallWidget.swift) and nothing else. Text only:
// a name, "last feed", the clock time, how long ago, and "Updated" once the snapshot is stale. Compiled into the
// extension and the hostless tests (which render it to PNGs); the widget's container, link and gallery words live in
// CubbyWidgetBundle.swift. System colours (Generated.swift carries no palette yet), so dark mode follows the phone.
import SwiftUI

struct SmallWidgetView: View {
    let model: SmallWidgetModel

    /// Content margin inside the widget (the configuration disables the system's, so this is the one margin).
    static let margin: CGFloat = 14
    static let clockSize: CGFloat = 34
    static let meridiemSize: CGFloat = 14
    static let minScale: CGFloat = 0.85

    var body: some View {
        Group {
            switch model.mode {
            case .wordmark: wordmark
            case .feed: feed
            }
        }
        .padding(Self.margin)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    }

    private var wordmark: some View {
        Text(model.wordmark)
            .font(.system(.title, design: .rounded).weight(.bold))
            .foregroundStyle(.primary)
            .lineLimit(1)
            .minimumScaleFactor(Self.minScale)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .accessibilityLabel(model.a11y)
    }

    private var feed: some View {
        VStack(alignment: .leading, spacing: 2) {
            label
            Spacer(minLength: 6)
            if model.clock != nil {
                SmallClock(model: model)
            } else if let notYet = model.notYet {
                Text(notYet)
                    .font(.system(.title3, design: .rounded).weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                    .minimumScaleFactor(Self.minScale)
            }
            if let ago = model.ago {
                Text(ago)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(Self.minScale)
            }
            Spacer(minLength: 0)
            if let updated = model.updated {
                Text(updated)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(Self.minScale)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(model.a11y)
    }

    /// "<name> · last feed": the name tail-truncates, the tail is always drawn whole.
    private var label: some View {
        HStack(spacing: 0) {
            Text(model.name)
                .lineLimit(1)
                .truncationMode(.tail)
                .minimumScaleFactor(Self.minScale)
            Text(model.labelTail)
                .lineLimit(1)
                .minimumScaleFactor(Self.minScale)
                .fixedSize()
                .layoutPriority(1)
        }
        .font(.footnote.weight(.semibold))
        .foregroundStyle(.secondary)
    }
}

/// The clock line, "2:10 AM": digits at a fixed display size (the clock never grows with Dynamic Type, so it always
/// fits), the AM or PM smaller beside it on the same baseline.
struct SmallClock: View {
    let model: SmallWidgetModel

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 3) {
            Text(model.clock ?? "")
                .font(.system(size: SmallWidgetView.clockSize, weight: .bold, design: .rounded))
                .monospacedDigit()
            Text(model.meridiem ?? "")
                .font(.system(size: SmallWidgetView.meridiemSize, weight: .semibold, design: .rounded))
        }
        .foregroundStyle(.primary)
        .lineLimit(1)
        .minimumScaleFactor(SmallWidgetView.minScale)
    }
}

enum SmallWidgetStyle {
    /// The widget's ground: the system background, light or dark with the phone.
    static var background: Color { Color(uiColor: .systemBackground) }
}
