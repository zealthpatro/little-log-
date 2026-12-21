// The medium and large widgets' faces: they draw a BoardModel (native-ios/Shared/BoardWidget.swift) and nothing else, in
// the small widget's palette, faces and button (SmallView.swift), so the three sizes cannot drift apart. No system colour
// and no system font (tools/widget_parity_check.js scans this file as it scans the small widget's).
// Medium is the founder's Phase A board: three statuses in columns. Large is "three big facts" (founder, 14 Dec 2026):
// the same three, larger. Both end in the same buttons, and each button only opens Cubby.
import AppIntents
import SwiftUI
import WidgetKit

struct BoardWidgetView: View {
    let model: BoardModel
    var large = false
    /// nil reads the system's own answer. The render tests set it, to draw StandBy and the Lock Screen.
    var background: Bool? = nil
    @Environment(\.colorScheme) private var scheme
    @Environment(\.widgetRenderingMode) private var renderingMode
    @Environment(\.showsWidgetContainerBackground) private var showsBackground

    private var palette: SmallPalette { SmallPalette(scheme, renderingMode) }

    /// On the Home Screen only, like the buttons (spec F10).
    private var moment: WidgetMoment? {
        SmallWidgetView.showsButtons(background: background ?? showsBackground, mode: renderingMode) ? model.moment : nil
    }

    /// Honey ink with a small star.
    private func momentLine(_ text: String, size: CGFloat) -> some View {
        HStack(spacing: 3) {
            GlyphShape(glyph: .star).fill(palette.buttonInk(Self.honey)).frame(width: size, height: size).accessibilityHidden(true)
            Text(text)
                .brandFont(.body, size, weight: 800, scales: .footnote)
                .foregroundStyle(palette.buttonInk(Self.honey))
                .lineLimit(1)
                .minimumScaleFactor(SmallWidgetView.minScale)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(moment?.a11y ?? text)
    }

    /// The small widget's own rule: no buttons where the system takes our background away (StandBy).
    private var buttons: [SmallButton] {
        SmallWidgetView.showsButtons(background: background ?? showsBackground, mode: renderingMode) ? model.buttons : []
    }

    var body: some View {
        if let plain = model.plain {
            SmallWidgetView(model: plain, background: background)
        } else {
            fitted
                .padding(SmallWidgetView.margin)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        }
    }

    /// The medium widget is only 148pt tall on the smallest phones: the ago lines go first, then the text steps down,
    /// so the buttons never leave the widget. The large one has the room at every size.
    @ViewBuilder private var fitted: some View {
        if large {
            face(ago: true)
        } else {
            ViewThatFits(in: .vertical) {
                face(ago: true)
                face(ago: false)
                face(ago: true).dynamicTypeSize(...DynamicTypeSize.xLarge)
                face(ago: false).dynamicTypeSize(...DynamicTypeSize.xLarge)
                face(ago: true).dynamicTypeSize(...DynamicTypeSize.large)
                face(ago: false).dynamicTypeSize(...DynamicTypeSize.large)
            }
        }
    }

    private func face(ago: Bool) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            Spacer(minLength: large ? 6 : 2)
            if !model.rows.isEmpty { twinRows(ago: ago) } else if large { bigFacts } else { columnRow(ago: ago) }
            Spacer(minLength: large ? 8 : 4)
            if !buttons.isEmpty { buttonRow }
        }
    }

    private func words(_ s: String, _ size: CGFloat, _ weight: CGFloat = 600, display: Bool = false, soft: Bool = false) -> some View {
        Text(s)
            .brandFont(display ? .display : .body, size, weight: weight, scales: .footnote)
            .foregroundStyle(palette.text(soft: soft))
            .lineLimit(1)
            .minimumScaleFactor(SmallWidgetView.minScale)
    }

    /// The cub, the name large and the age small, then "Updated 3:14 AM". The freshness line never truncates: the age
    /// goes first, then the name.
    private var header: some View {
        HStack(spacing: 6) {
            SmallCub(width: Self.headerCubWidth)
            if let ask = model.ask {
                // The question never gives way; a long name truncates beside it.
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    if !model.name.isEmpty { words(model.name, 15, display: true) }
                    words(ask, 11, 800).fixedSize()
                }
                .layoutPriority(1)
            } else if let m = moment {
                if model.name.isEmpty {
                    // Twins: the rows below name each baby; on a month day this line names them and says it.
                    ViewThatFits(in: .horizontal) {
                        momentLine(m.line, size: 11).fixedSize()
                        momentLine(m.line, size: 9.5).fixedSize()
                        if m.shared {
                            momentLine(m.text, size: 11)
                        } else {
                            HStack(spacing: 6) {
                                words(m.name, 12, 800)
                                momentLine(m.text, size: 11).fixedSize()
                            }
                        }
                    }
                    .layoutPriority(1)
                } else {
                    // The month day is never the part that goes: a long name truncates beside it.
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        words(model.name, 15, display: true)
                        momentLine(m.text, size: 11).fixedSize()
                    }
                }
            } else {
                ViewThatFits(in: .horizontal) {
                    if let age = model.age {
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            words(model.name, 15, display: true).fixedSize()
                            words(age, 11, soft: true).fixedSize()
                        }
                    }
                    words(model.name, 15, display: true)
                }
            }
            Spacer(minLength: 4)
            words(model.updated, 11, soft: true).fixedSize()
        }
    }

    // ---- medium ----------------------------------------------------------------------------------------------------

    private func columnRow(ago: Bool) -> some View {
        HStack(alignment: .top, spacing: 8) {
            ForEach(model.facts, id: \.key) { fact in column(fact, ago: ago) }
        }
    }

    private func column(_ fact: BoardFact, ago: Bool) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 4) {
                Circle().fill(palette.hue(fact.key)).frame(width: 6, height: 6).widgetAccentable()
                words(fact.by.map { fact.label + WCopy.sepDot + $0 } ?? fact.label, 11, 700, soft: true)
            }
            // A long label scales down; the row keeps its height so the three times stay on one line.
            .frame(minHeight: Self.labelRow)
            if let value = fact.value {
                if let short = fact.short {
                    ViewThatFits(in: .horizontal) {
                        words(value, 15, 800).fixedSize()
                        words(short, 15, 800)
                    }
                } else {
                    words(value, 15, 800)
                }
            } else {
                words(fact.empty ?? "", 15, 800, soft: true)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let sub = fact.sub, ago || !fact.subIsAgo { words(sub, 11, soft: true) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(fact.a11y)
    }

    // ---- twins -----------------------------------------------------------------------------------------------------

    /// A row a twin (spec 6.4): the name, then "Last feed 2:10 AM" or "Asleep since 2:40 AM", then its ago line or day. The
    /// ago line is the first thing to go where the medium's rows do not fit; a day label never is.
    private func twinRows(ago: Bool) -> some View {
        VStack(alignment: .leading, spacing: large ? 12 : 4) {
            ForEach(Array(model.rows.enumerated()), id: \.offset) { _, row in twinRow(row, ago: ago) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func twinRow(_ row: TwinRow, ago: Bool) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if large { words(row.name, 13, 800, soft: true) }
            HStack(alignment: .firstTextBaseline, spacing: large ? 10 : 8) {
                if !large { words(row.name, 13, 700, soft: true).frame(maxWidth: 70, alignment: .leading).fixedSize() }
                words(row.text, large ? 22 : 15, large ? 600 : 800, display: large)
                if let sub = row.sub, ago || !row.subIsAgo { words(sub, large ? 13 : 11, soft: true) }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(row.a11y)
    }

    // ---- large -----------------------------------------------------------------------------------------------------

    static let honey = "feed"
    static let bigSize: CGFloat = 30
    static let headerCubWidth: CGFloat = 22
    static let labelRow: CGFloat = 15

    private var bigFacts: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(model.facts.enumerated()), id: \.element.key) { i, fact in
                if i > 0 { Spacer(minLength: 4) }
                big(fact)
            }
        }
    }

    private func big(_ fact: BoardFact) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                Circle().fill(palette.hue(fact.key)).frame(width: 7, height: 7).widgetAccentable()
                words(fact.label, 13, 800, soft: true)
            }
            if let value = fact.value {
                // The logger is the first thing to go where the line does not fit.
                ViewThatFits(in: .horizontal) {
                    bigLine(value, fact.sub.map { sub in fact.by.map { sub + WCopy.sepDot + $0 } ?? sub }).fixedSize()
                    bigLine(value, fact.sub)
                }
            } else {
                words(fact.empty ?? "", 22, display: true, soft: true)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(fact.a11y)
    }

    /// The time at a fixed display size (it never grows with Dynamic Type, so it always fits), what is under it beside it.
    private func bigLine(_ value: String, _ sub: String?) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(value)
                .brandFont(.display, Self.bigSize, weight: 600)
                .monospacedDigit()
                .foregroundStyle(palette.ink)
                .lineLimit(1)
                .widgetAccentable()
                .fixedSize()
            if let sub = sub { words(sub, 13, soft: true) }
        }
    }

    // ---- the buttons -------------------------------------------------------------------------------------------------

    /// Sleep 1.3, the others 0.9 (spec 6.1), each the small widget's button. Each only opens Cubby for this baby.
    private var buttonRow: some View {
        GeometryReader { space in
            let weights: [CGFloat] = buttons.map { $0.key == "sleep" ? 1.3 : 0.9 }
            let gaps = SmallWidgetView.buttonGap * CGFloat(buttons.count - 1)
            let unit = (space.size.width - gaps) / max(1, weights.reduce(0, +))
            HStack(spacing: SmallWidgetView.buttonGap) {
                ForEach(Array(buttons.enumerated()), id: \.element.key) { i, button in
                    Button(intent: CubbyOpenIntent(action: button.action ?? button.key, baby: button.baby ?? model.baby)) {
                        SmallButtonFace(button: button)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(button.a11y)
                    .frame(width: unit * weights[i])
                }
            }
        }
        .frame(height: SmallWidgetView.buttonHeight)
    }
}
