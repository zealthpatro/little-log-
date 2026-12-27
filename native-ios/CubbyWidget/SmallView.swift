// The small widget's face: draws a SmallWidgetModel (native-ios/Shared/SmallWidget.swift) and nothing else, in Cubby's own
// colours (WPalette in Generated.swift: the day and night tokens of app/index.html) and Cubby's own faces (BrandFont.swift:
// Fraunces for the clock and the words that talk to you, Nunito Sans for the labels). Compiled into the extension and the
// hostless tests, which render it to PNGs; the widget's container, link and gallery words live in CubbyWidgetBundle.swift.
// No system colour and no system font is read here (tools/widget_parity_check.js scans this file for them): the palette
// is the only source of colour, so day and night are Cubby's, whatever the phone's own tints are.
// Tinted and vibrant (WidgetRenderingMode .accented / .vibrant: a tinted Home Screen, StandBy at night, a Lock Screen
// that takes this size) the system throws our colours away: tinted keeps only each pixel's opacity, vibrant reads its
// lightness. So both draw the night words (light reads in either), the clock and the dot join the accent group, and the
// cub asks to stay desaturated (iOS 18), so its opacity alone does not turn it into one solid shape. Hostless renders
// cannot show the system's tint: proof of these two modes is a look on a simulator or a phone.
import AppIntents
import SwiftUI
import WidgetKit

extension Color {
    /// 0xRRGGBB, sRGB.
    init(hex: UInt32) {
        self.init(.sRGB, red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255, opacity: 1)
    }
}

/// WPalette's colours as SwiftUI Colors, for the scheme the phone is in (night's when the system is going to recolour
/// the widget: see the note at the top). The only reader of WPalette.
struct SmallPalette {
    let tone: WTone
    let dark: Bool
    /// Tinted or vibrant: the system throws our colours away.
    let recoloured: Bool
    init(_ scheme: ColorScheme, _ mode: WidgetRenderingMode = .fullColor) {
        tone = scheme == .dark || mode != .fullColor ? WPalette.night : WPalette.day
        dark = scheme == .dark
        recoloured = mode != .fullColor
    }
    var ground: Color { Color(hex: tone.ground) }
    var ink: Color { Color(hex: tone.ink) }
    var inkSoft: Color { Color(hex: tone.inkSoft) }
    var feed: Color { Color(hex: tone.feed) }
    func text(soft: Bool) -> Color { soft ? inkSoft : ink }
    /// A category's own colour, for a status's dot (the large widget).
    func hue(_ key: String) -> Color { recoloured ? ink : Color(hex: Self.category(key, tone).hue) }

    /// A button's category: its hue, its label's ink and its soft fill. Health wears the quiet (note) kind, never a
    /// colour that reads as an alarm (spec 6.1).
    static func category(_ key: String, _ t: WTone) -> (hue: UInt32, ink: UInt32, soft: UInt32) {
        switch key {
        case "feed": return (t.feed, t.feedInk, t.feedSoft)
        case "sleep": return (t.sleep, t.sleepInk, t.sleepSoft)
        case "diaper": return (t.diaper, t.diaperInk, t.diaperSoft)
        case "pump": return (t.pump, t.pumpInk, t.pumpSoft)
        default: return (t.note, t.noteInk, t.noteSoft)
        }
    }
    func buttonInk(_ key: String) -> Color { recoloured ? ink : Color(hex: Self.category(key, tone).ink) }
    /// Recoloured, only opacity survives: a faint wash under a solid label, or the button would be one block.
    func buttonFill(_ key: String) -> Color { recoloured ? ink.opacity(0.16) : Color(hex: Self.category(key, tone).soft) }
    /// Day needs no edge. At night the soft fills are about 1:1 against the ground, so each button is outlined in its hue.
    func buttonStroke(_ key: String) -> Color {
        recoloured ? ink.opacity(0.5) : Color(hex: Self.category(key, tone).hue).opacity(dark ? 1 : 0)
    }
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
        art
            .scaledToFit()
            .frame(width: width)
            .accessibilityHidden(true)
    }

    /// Desaturated on a tinted Home Screen, so the face stays a face.
    @ViewBuilder private var art: some View {
        let image = Image("CubbyCub", bundle: BrandFont.bundle).resizable()
        if #available(iOS 18.0, *) {
            image.widgetAccentedRenderingMode(.desaturated)
        } else {
            image
        }
    }
}

struct SmallWidgetView: View {
    let model: SmallWidgetModel
    /// nil reads the system's own answer. The render tests set it, to draw StandBy and the Lock Screen.
    var background: Bool? = nil
    @Environment(\.colorScheme) private var scheme
    @Environment(\.widgetRenderingMode) private var renderingMode
    @Environment(\.showsWidgetContainerBackground) private var showsBackground

    /// Content margin inside the widget (the configuration disables the system's, so this is the one margin; spec 6.1: 12).
    static let margin: CGFloat = 12
    /// A button's height, which is its hit frame: 44pt at every size (spec 6.1).
    static let buttonHeight: CGFloat = 44
    static let buttonGap: CGFloat = 6
    static let buttonCorner: CGFloat = 12
    static let clockSize: CGFloat = 34
    /// The clock where five rows and the buttons would not fit (the 148pt widget, or large text).
    static let clockFloorSize: CGFloat = 28
    static let meridiemSize: CGFloat = 14
    static let minScale: CGFloat = 0.85
    static let markWidth: CGFloat = 56
    static let messageCubWidth: CGFloat = 50

    /// No buttons where the system takes our background away (StandBy, the iPad Lock Screen; spec F11), except a tinted
    /// Home Screen, which takes it away too and is still a Home Screen.
    static func showsButtons(background: Bool, mode: WidgetRenderingMode) -> Bool {
        background || mode == .accented
    }

    private var buttons: [SmallButton] {
        Self.showsButtons(background: background ?? showsBackground, mode: renderingMode) ? model.buttons : []
    }

    private var palette: SmallPalette { SmallPalette(scheme, renderingMode) }

    /// A month day is celebrated on the Home Screen only (spec F10): never in StandBy or on a Lock Screen.
    private var moment: WidgetMoment? {
        Self.showsButtons(background: background ?? showsBackground, mode: renderingMode) ? model.moment : nil
    }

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

    /// Quiet, loss, nothing stored, an unknown version: a small calm cub and the name, nothing to press (founder, 14 Dec 2026).
    private var mark: some View {
        VStack(spacing: 8) {
            SmallCub(width: Self.markWidth)
            Text(WCopy.wordCubby)
                .brandFont(.display, 20, weight: 600, scales: .title3)
                .foregroundStyle(palette.ink)
                .lineLimit(1)
        }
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

    /// The words, then the buttons. The full clock where it fits; the floor size where the rows and the 44pt buttons
    /// would not.
    private var feed: some View {
        ViewThatFits(in: .vertical) {
            feedColumn(clockSize: Self.clockSize)
            feedColumn(clockSize: Self.clockFloorSize)
        }
    }

    private func feedColumn(clockSize: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: buttons.isEmpty ? 2 : 0) {
                label
                Spacer(minLength: buttons.isEmpty ? 6 : 0)
                if model.clock != nil {
                    SmallClock(model: model, size: clockSize)
                } else if let notYet = model.notYet {
                    Text(notYet)
                        .brandFont(.display, 20, weight: 600, scales: .title3)
                        .foregroundStyle(palette.inkSoft)
                        .lineLimit(1)
                        .minimumScaleFactor(Self.minScale)
                }
                if let ago = model.ago { agoLine(ago) }
                if let asleep = model.asleep {
                    if let short = model.asleepShort {
                        ViewThatFits(in: .horizontal) { quietLine(asleep).fixedSize(); quietLine(short) }
                    } else {
                        quietLine(asleep)
                    }
                }
                Spacer(minLength: 0)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(moment.map { $0.a11y + ". " + model.a11y } ?? model.a11y)
            if !buttons.isEmpty { buttonRow }
        }
    }

    /// Each button opens Cubby on its sheet for this baby (Both, for twins) and writes nothing (Phase A).
    private var buttonRow: some View {
        HStack(spacing: Self.buttonGap) {
            ForEach(buttons, id: \.key) { button in
                Button(intent: CubbyOpenIntent(action: button.action ?? button.key, baby: button.baby ?? model.baby)) {
                    SmallButtonFace(button: button)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(button.a11y)
            }
        }
        .padding(.top, 2)
    }

    /// "<name> · last feed": the name tail-truncates, the tail is always drawn whole (12pt: "Your baby · last feed" must fit).
    /// On a month day the line says "Robin · 3 months today", a size down where it must be; with names too long for
    /// that, the day alone.
    @ViewBuilder private var label: some View {
        if let m = moment {
            ViewThatFits(in: .horizontal) {
                labelLine(m.name, m.tail, size: 12).fixedSize()
                labelLine(m.name, m.tail, size: 10).fixedSize()
                if m.shared { labelLine("", m.text, size: 12) } else { labelLine(m.name, m.tail, size: 10) }
            }
        } else {
            labelLine(model.name, model.labelTail, size: 12)
        }
    }

    private func labelLine(_ name: String, _ tail: String, size: CGFloat) -> some View {
        HStack(spacing: 0) {
            Text(name)
                .lineLimit(1)
                .truncationMode(.tail)
                .minimumScaleFactor(Self.minScale)
            Text(tail)
                .lineLimit(1)
                .minimumScaleFactor(Self.minScale)
                .fixedSize()
                .layoutPriority(1)
        }
        .brandFont(.body, size, weight: 800, scales: .footnote)
        .foregroundStyle(palette.inkSoft)
    }

    /// "1 hr, 5 min ago · Dad", as the 16 November board draws it. The logger is the first thing to go where the line
    /// does not fit; a twin's name (`whose`) is not, it is the answer to "which one".
    private func agoLine(_ ago: String) -> some View {
        Group {
            if model.whose, let by = model.by {
                quietLine(ago + WCopy.sepDot + by)
            } else {
                ViewThatFits(in: .horizontal) {
                    if let by = model.by { quietLine(ago + WCopy.sepDot + by).fixedSize() }
                    quietLine(ago)
                }
            }
        }
    }

    private func quietLine(_ s: String) -> some View {
        Text(s)
            .brandFont(.body, 12, weight: 700, scales: .footnote)
            .foregroundStyle(palette.inkSoft)
            .lineLimit(1)
            .minimumScaleFactor(Self.minScale)
    }
}

/// The widget's body link: the month card on a month day, on the Home Screen only; else the model's own link.
struct WidgetBodyLink: ViewModifier {
    let url: URL
    let moment: URL?
    @Environment(\.showsWidgetContainerBackground) private var showsBackground
    @Environment(\.widgetRenderingMode) private var renderingMode

    func body(content: Content) -> some View {
        content.widgetURL(SmallWidgetView.showsButtons(background: showsBackground, mode: renderingMode) ? (moment ?? url) : url)
    }
}

/// One widget button: its line icon over its word on its category's soft fill, with the "opens Cubby" arrow at the top right.
struct SmallButtonFace: View {
    let button: SmallButton
    @Environment(\.colorScheme) private var scheme
    @Environment(\.widgetRenderingMode) private var renderingMode

    var body: some View {
        let palette = SmallPalette(scheme, renderingMode)
        let shape = RoundedRectangle(cornerRadius: SmallWidgetView.buttonCorner, style: .continuous)
        VStack(spacing: 2) {
            GlyphView(button: button, palette: palette)
            Text(button.label)
                .brandFont(.body, 12, weight: 800, scales: .footnote)
                .foregroundStyle(palette.buttonInk(button.key))
                .lineLimit(1)
                .minimumScaleFactor(SmallWidgetView.minScale)
        }
            .padding(.horizontal, 3)
            .padding(.top, 4)
            .frame(maxWidth: .infinity)
            .frame(height: SmallWidgetView.buttonHeight)
            .background(shape.fill(palette.buttonFill(button.key)))
            .overlay(shape.strokeBorder(palette.buttonStroke(button.key), lineWidth: 1))
            .overlay(alignment: .topTrailing) {
                OpensArrow()
                    .stroke(palette.buttonInk(button.key), style: StrokeStyle(lineWidth: 1, lineCap: .round, lineJoin: .round))
                    .frame(width: 11, height: 11)
                    .padding(3)
                    .accessibilityHidden(true)
            }
            .contentShape(Rectangle())
    }
}

/// A button's line icon, 13pt. The stop square is filled, the others are stroked, as on the approved board.
struct GlyphView: View {
    let button: SmallButton
    let palette: SmallPalette
    static let side: CGFloat = 13

    var body: some View {
        Group {
            if button.glyph == .stop {
                GlyphShape(glyph: button.glyph).fill(palette.buttonInk(button.key))
            } else {
                GlyphShape(glyph: button.glyph).stroke(palette.buttonInk(button.key),
                                                      style: StrokeStyle(lineWidth: Self.side * 2 / 24, lineCap: .round, lineJoin: .round))
            }
        }
        .frame(width: Self.side, height: Self.side)
        .accessibilityHidden(true)
    }
}

/// The board's own line icons on a 24 by 24 grid (Design canvas, Suite-16), drawn so no system symbol or colour is used.
struct GlyphShape: Shape {
    let glyph: ButtonGlyph

    func path(in r: CGRect) -> Path {
        var path = Path()
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: r.minX + r.width * x / 24, y: r.minY + r.height * y / 24) }
        func move(_ x: CGFloat, _ y: CGFloat) { path.move(to: p(x, y)) }
        func line(_ x: CGFloat, _ y: CGFloat) { path.addLine(to: p(x, y)) }
        func bend(_ x: CGFloat, _ y: CGFloat, _ cx: CGFloat, _ cy: CGFloat) { path.addQuadCurve(to: p(x, y), control: p(cx, cy)) }
        switch glyph {
        case .bottle:
            move(9, 3); line(15, 3); line(15, 7); bend(14, 9, 15, 8.2); line(14, 21); line(10, 21); line(10, 9); bend(9, 7, 9, 8.2)
            path.closeSubpath()
        case .moon:
            move(20, 14.5)
            path.addArc(center: p(16.87, 7.14), radius: r.width * 8 / 24, startAngle: .degrees(67), endAngle: .degrees(203), clockwise: false)
            path.addArc(center: p(12.63, 11.36), radius: r.width * 8 / 24, startAngle: .degrees(-113), endAngle: .degrees(23), clockwise: true)
            path.closeSubpath()
        case .stop:
            move(7, 7); line(17, 7); line(17, 17); line(7, 17)
            path.closeSubpath()
        case .nappy:
            move(4, 7); line(20, 7); line(17.5, 16.5); bend(14.5, 19, 17, 19); line(9.5, 19); bend(6.5, 16.5, 7, 19)
            path.closeSubpath()
        case .star:
            move(12, 3); line(14.6, 8.6); line(20.6, 9.3); line(16.1, 13.4); line(17.3, 19.4); line(12, 16.9)
            line(6.7, 19.4); line(7.9, 13.4); line(3.4, 9.3); line(9.4, 8.6)
            path.closeSubpath()
        case .health:
            path.addRoundedRect(in: CGRect(origin: p(4, 4), size: CGSize(width: r.width * 16 / 24, height: r.height * 16 / 24)),
                                cornerSize: CGSize(width: r.width * 3 / 24, height: r.height * 3 / 24))
            move(12, 8); line(12, 16); move(8, 12); line(16, 12)
        case .pump:
            move(6, 8); line(14, 8); line(14, 13); bend(10, 17, 14, 17); bend(6, 13, 6, 17)
            path.closeSubpath()
            move(14, 10); line(17, 10); line(20, 13); line(20, 17); bend(18, 19, 20, 19); line(16, 19)
            move(10, 4); line(10, 8)
        }
        return path
    }
}

/// The drawn arrow that marks a button which opens Cubby (spec 6.1): the app's line-icon arrow, never a text glyph.
struct OpensArrow: Shape {
    func path(in r: CGRect) -> Path {
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: r.minX + r.width * x / 24, y: r.minY + r.height * y / 24) }
        var path = Path()
        path.move(to: p(7, 7))
        path.addLine(to: p(17, 7))
        path.addLine(to: p(17, 17))
        path.move(to: p(7, 17))
        path.addLine(to: p(17, 7))
        return path
    }
}

/// The clock line, "2:10 AM": digits at a fixed display size (the clock never grows with Dynamic Type, so it always
/// fits), the AM or PM smaller beside it on the same baseline.
struct SmallClock: View {
    let model: SmallWidgetModel
    var size: CGFloat = SmallWidgetView.clockSize
    @Environment(\.colorScheme) private var scheme
    @Environment(\.widgetRenderingMode) private var renderingMode

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 3) {
            Text(model.clock ?? "")
                .brandFont(.display, size, weight: 600)
                .monospacedDigit()
                .foregroundStyle(SmallPalette(scheme, renderingMode).ink)
                .widgetAccentable()
            Text(model.meridiem ?? "")
                .brandFont(.body, SmallWidgetView.meridiemSize, weight: 800)
                .foregroundStyle(SmallPalette(scheme, renderingMode).inkSoft)
        }
        .lineLimit(1)
        .minimumScaleFactor(SmallWidgetView.minScale)
    }
}
