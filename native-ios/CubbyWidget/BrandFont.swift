// Cubby's two faces and the cub, for the widget extension and the hostless render tests (the same lookup in both: both
// bundle Fonts/*.ttf and Assets.xcassets from native-ios/CubbyWidget). The faces are the ones the app serves from
// app/fonts, converted to TrueType by tools/woff2_to_ttf.js because an extension cannot load a web font. Both are
// variable fonts: the weight (and Fraunces' optical size) are set on the file's own axes, the way the app's CSS sets them.
// Info.plist lists the files under UIAppFonts as well; this loads each by URL, so a font that fails to register can never
// fall back to the system face unnoticed (BrandFontTests asserts the real face is the one in use).
import SwiftUI
import UIKit
import CoreText

enum BrandFont {
    enum Face { case display, body }

    private final class Anchor {}
    /// The bundle that holds the fonts and the cub: the extension's, or the test bundle's.
    static var bundle: Bundle { Bundle(for: Anchor.self) }

    static let displayFile = "Fraunces", bodyFile = "NunitoSans"
    private static let wghtAxis = NSNumber(value: 0x77676874)   // 'wght'
    private static let opszAxis = NSNumber(value: 0x6F70737A)   // 'opsz'

    private static let descriptors: [Face: CTFontDescriptor] = {
        var out: [Face: CTFontDescriptor] = [:]
        for (face, file) in [(Face.display, displayFile), (Face.body, bodyFile)] {
            guard let url = bundle.url(forResource: file, withExtension: "ttf") else { continue }
            _ = CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)   // false when UIAppFonts already did it
            if let d = (CTFontManagerCreateFontDescriptorsFromURL(url as CFURL) as? [CTFontDescriptor])?.first { out[face] = d }
        }
        return out
    }()

    /// nil only when the font file is missing from the bundle.
    static func ctFont(_ face: Face, size: CGFloat, weight: CGFloat) -> CTFont? {
        guard var d = descriptors[face] else { return nil }
        d = CTFontDescriptorCreateCopyWithVariation(d, wghtAxis, weight)
        if face == .display { d = CTFontDescriptorCreateCopyWithVariation(d, opszAxis, min(144, max(9, size))) }
        return CTFontCreateWithFontDescriptor(d, size, nil)
    }

    /// The PostScript name of the face in use, for the test that proves it is Cubby's and not the system's.
    static func faceName(_ face: Face) -> String? { ctFont(face, size: 12, weight: 400).map { CTFontCopyPostScriptName($0) as String } }

    static func font(_ face: Face, size: CGFloat, weight: CGFloat) -> Font {
        if let f = ctFont(face, size: size, weight: weight) { return Font(f) }
        return .system(size: size, weight: weight >= 700 ? .bold : weight >= 600 ? .semibold : .regular)
    }

    /// Dynamic Type for a fixed-size custom face: the size UIFontMetrics gives at the size SwiftUI is asked for.
    static func scaled(_ size: CGFloat, _ style: UIFont.TextStyle, _ dts: DynamicTypeSize) -> CGFloat {
        UIFontMetrics(forTextStyle: style).scaledValue(for: size, compatibleWith: UITraitCollection(preferredContentSizeCategory: category(dts)))
    }

    static func category(_ d: DynamicTypeSize) -> UIContentSizeCategory {
        switch d {
        case .xSmall: return .extraSmall
        case .small: return .small
        case .medium: return .medium
        case .large: return .large
        case .xLarge: return .extraLarge
        case .xxLarge: return .extraExtraLarge
        case .xxxLarge: return .extraExtraExtraLarge
        case .accessibility1: return .accessibilityMedium
        case .accessibility2: return .accessibilityLarge
        case .accessibility3: return .accessibilityExtraLarge
        case .accessibility4: return .accessibilityExtraExtraLarge
        case .accessibility5: return .accessibilityExtraExtraExtraLarge
        @unknown default: return .large
        }
    }
}

/// `.brandFont(.body, 12, weight: 700, scales: .footnote)`: the face at that size and weight, growing with Dynamic Type
/// like the text style it stands for. `scales: nil` is a fixed size (the clock digits never grow, so they always fit).
struct BrandFontModifier: ViewModifier {
    let face: BrandFont.Face
    let size: CGFloat
    let weight: CGFloat
    let style: UIFont.TextStyle?
    @Environment(\.dynamicTypeSize) private var dts

    func body(content: Content) -> some View {
        content.font(BrandFont.font(face, size: style.map { BrandFont.scaled(size, $0, dts) } ?? size, weight: weight))
    }
}

extension View {
    func brandFont(_ face: BrandFont.Face, _ size: CGFloat, weight: CGFloat, scales style: UIFont.TextStyle? = nil) -> some View {
        modifier(BrandFontModifier(face: face, size: size, weight: weight, style: style))
    }
}
