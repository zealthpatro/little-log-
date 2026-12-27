// The three Lock Screen widgets' faces (spec 6.1): they draw a LockModel (native-ios/Shared/BoardWidget.swift) and
// nothing else. No button, no gauge. The system draws the Lock Screen in its own single colour, so nothing here sets one:
// the words take the system's, and the quieter lines are only fainter. Cubby's faces, except the inline line, which iOS
// always draws in its own.
import SwiftUI
import WidgetKit

struct LockRectView: View {
    let model: LockModel
    static let quiet = 0.7

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(model.lines.enumerated()), id: \.offset) { i, line in
                HStack(spacing: 0) {
                    if let name = line.name {
                        Text(name).lineLimit(1).truncationMode(.tail)
                    }
                    Text(line.text).lineLimit(model.lines.count == 1 ? 2 : 1).layoutPriority(1)
                }
                .brandFont(.body, i == 0 ? 15 : 13, weight: i == 0 ? 800 : 600, scales: .footnote)
                .minimumScaleFactor(SmallWidgetView.minScale)
                .opacity(i == 0 ? 1 : Self.quiet)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        // Three lines in the system's 72pt: one step of text growth fits, two do not.
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
    }
}

struct LockCircleView: View {
    let model: LockModel

    var body: some View {
        ZStack {
            AccessoryWidgetBackground()
            if let time = model.circle {
                VStack(spacing: -2) {
                    Text(time.top).brandFont(.body, 11, weight: 800).opacity(LockRectView.quiet)
                    Text(time.clock).brandFont(.display, 22, weight: 600).monospacedDigit()
                    Text(time.meridiem).brandFont(.body, 11, weight: 700).opacity(LockRectView.quiet)
                }
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .padding(.horizontal, 6)
            } else {
                Text(WCopy.wordCubby)
                    .brandFont(.display, 18, weight: 600)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .padding(.horizontal, 6)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(model.a11y)
    }
}

struct LockInlineView: View {
    let model: LockModel
    var body: some View { Text(model.inline) }
}
