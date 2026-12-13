// The small widget's face: draws a SmallWidgetModel (native-ios/Shared/SmallWidget.swift) and nothing else, in Cubby's own
// colours (WPalette in Generated.swift: the day and night tokens of app/index.html) and Cubby's own faces (BrandFont.swift:
// Fraunces for the clock and the words that talk to you, Nunito Sans for the labels). Compiled into the extension and the
// hostless tests, which render it to PNGs; the widget's container, link and gallery words live in CubbyWidgetBundle.swift.
// No system colour and no system font is read here (tools/widget_parity_check.js scans this file for them): the palette
// is the only source of colour, so day and night are Cubby's, whatever the phone's own tints are.
import SwiftUI

extension Color {
    /// 0xRRGGBB, sRGB.
    init(hex: UInt32) {
        self.init(.sRGB, red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255, opacity: 1)
    }
}

/// WPalette's colours as SwiftUI Colors, for the scheme the phone is in. The only reader of WPalette.
struct SmallPalette {
    let tone: WTone
    init(_ scheme: ColorScheme) { tone = scheme == .dark ? WPalette.night : WPalette.day }
    var ground: Color { Color(hex: tone.ground) }
    var ink: Color { Color(hex: tone.ink) }
    var inkSoft: Color { Color(hex: tone.inkSoft) }
    var feed: Color { Color(hex: tone.feed) }
}

/// The widget's ground (--surface-2): the container background, and the render tests' background.
struct SmallWidgetGround: View {
    @Environment(\.colorScheme) private var scheme
    var body: some View { SmallPalette(scheme).ground }
}

/// The one cub (the app icon's, cut from its wash), from the extension's asset catalog.
struct SmallCub: View {
    let width: CGFloat
    var body: some View {
        Image("CubbyCub", bundle: BrandFont.bundle)
            .resizable()
            .scaledToFit()
            .frame(width: width)
            .accessibilityHidden(true)
    }
}

struct SmallWidgetView: View {
    let model: SmallWidgetModel
    @Environment(\.colorScheme) private var scheme

    /// Content margin inside the widget (the configuration disables the system's, so this is the one margin; spec 6.1: 12 to 14).
    static let margin: CGFloat = 14
    static let clockSize: CGFloat = 34
    static let meridiemSize: CGFloat = 14
    static let minScale: CGFloat = 0.85
    static let markWidth: CGFloat = 92
    static let messageCubWidth: CGFloat = 50

    private var palette: SmallPalette { SmallPalette(scheme) }

    var body: some View {
        Group {
            switch model.mode {
            case .feed: feed
            case .message: message
            case .mark: mark
            }
        }
        .padding(Self.margin)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    }

    /// Quiet, loss, nothing stored, an unknown version: the cub and nothing else.
    private var mark: some View {
        SmallCub(width: Self.markWidth)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(model.a11y)
    }

    /// Signed out, stale, no baby: the cub, then one sentence that says what to do.
    private var message: some View {
        VStack(alignment: .leading, spacing: 0) {
            SmallCub(width: Self.messageCubWidth)
            Spacer(minLength: 6)
            Text(model.message ?? "")
                .brandFont(.display, 17, weight: 600, scales: .body)
                .foregroundStyle(palette.ink)
                .lineLimit(3)
                .minimumScaleFactor(Self.minScale)
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .ignore)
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
                    .brandFont(.display, 20, weight: 600, scales: .title3)
                    .foregroundStyle(palette.inkSoft)
                    .lineLimit(1)
                    .minimumScaleFactor(Self.minScale)
            }
            if let ago = model.ago { agoLine(ago) }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(model.a11y)
    }

    /// "<name> · last feed": the name tail-truncates, the tail is always drawn whole (12pt: "Your baby · last feed" must fit).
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
        .brandFont(.body, 12, weight: 800, scales: .footnote)
        .foregroundStyle(palette.inkSoft)
    }

    /// The ago line, led by the feed-coloured dot: decoration beside a text label (spec 6.1).
    private func agoLine(_ ago: String) -> some View {
        HStack(spacing: 6) {
            Circle().fill(palette.feed).frame(width: 7, height: 7)
            Text(ago)
                .brandFont(.body, 12, weight: 700, scales: .footnote)
                .foregroundStyle(palette.inkSoft)
                .lineLimit(1)
                .minimumScaleFactor(Self.minScale)
        }
    }
}

/// The clock line, "2:10 AM": digits at a fixed display size (the clock never grows with Dynamic Type, so it always
/// fits), the AM or PM smaller beside it on the same baseline.
struct SmallClock: View {
    let model: SmallWidgetModel
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 3) {
            Text(model.clock ?? "")
                .brandFont(.display, SmallWidgetView.clockSize, weight: 600)
                .monospacedDigit()
                .foregroundStyle(SmallPalette(scheme).ink)
            Text(model.meridiem ?? "")
                .brandFont(.body, SmallWidgetView.meridiemSize, weight: 800)
                .foregroundStyle(SmallPalette(scheme).inkSoft)
        }
        .lineLimit(1)
        .minimumScaleFactor(SmallWidgetView.minScale)
    }
}
