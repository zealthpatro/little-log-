// The CubbyWidget extension: cubby.small (systemSmall), cubby.medium (systemMedium and systemLarge) and cubby.lock (the
// three Lock Screen accessories), all fed only by the snapshot the app writes to the App Group (WidgetStore, key
// appSnapshot). Edit Widget picks the baby (or Both) and the two small buttons (SmallConfigIntent), or the fourth button of the
// board (BoardConfigIntent, both in GeneratedConfig.swift); a widget placed before keeps its kind and takes the defaults.
// Extension target only (it holds @main).
import WidgetKit
import SwiftUI

/// The snapshot as stored, read once per timeline; nil when the App Group is unreadable (before first unlock) or empty.
private func stored() -> SmallSnapshot? {
    SmallSnapshot.decode(WidgetStore.shared()?.appJSON())
}

struct SmallEntry: TimelineEntry {
    let date: Date
    let model: SmallWidgetModel
}

struct SmallProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> SmallEntry {
        SmallEntry(date: Date(), model: SmallWidget.placeholderModel())
    }

    /// The gallery asks with isPreview and gets the made-up sample, never the stored snapshot and never a blank.
    func snapshot(for configuration: SmallConfigIntent, in context: Context) async -> SmallEntry {
        let now = Date()
        return SmallEntry(date: now, model: SmallWidget.snapshotModel(isPreview: context.isPreview, stored: stored(), picked: configuration.picked, now: now, choice: configuration.choice))
    }

    /// Entries every 5 minutes for 6 hours, each drawn for its own moment (the ago line and staleness move on with no
    /// app open); the app reloads every timeline after each write and clear.
    func timeline(for configuration: SmallConfigIntent, in context: Context) async -> Timeline<SmallEntry> {
        let snap = stored(), cal = WidgetClock.calendar()
        let entries = SmallWidget.entryDates(from: Date()).map {
            SmallEntry(date: $0, model: SmallWidget.model(snap, picked: configuration.picked, now: $0, calendar: cal, choice: configuration.choice))
        }
        return Timeline(entries: entries, policy: .atEnd)
    }
}

struct CubbySmallWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: CubbyWidgetKinds.small, intent: SmallConfigIntent.self, provider: SmallProvider()) { entry in
            SmallWidgetView(model: entry.model)
                .containerBackground(for: .widget) { SmallWidgetGround() }
                .modifier(WidgetBodyLink(url: entry.model.url, moment: entry.model.moment?.url))
        }
        .configurationDisplayName(WCopy.gallerySmallTitle)
        .description(WCopy.gallerySmallDesc)
        .supportedFamilies([.systemSmall])
        .contentMarginsDisabled()
    }
}

struct BoardEntry: TimelineEntry {
    let date: Date
    let model: BoardModel
}

struct BoardProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> BoardEntry {
        BoardEntry(date: Date(), model: BoardWidget.sample())
    }

    func snapshot(for configuration: BoardConfigIntent, in context: Context) async -> BoardEntry {
        let now = Date()
        return BoardEntry(date: now, model: BoardWidget.snapshotModel(isPreview: context.isPreview, stored: stored(), picked: configuration.picked, now: now, choice: configuration.choice))
    }

    func timeline(for configuration: BoardConfigIntent, in context: Context) async -> Timeline<BoardEntry> {
        let snap = stored(), cal = WidgetClock.calendar()
        let entries = SmallWidget.entryDates(from: Date()).map {
            BoardEntry(date: $0, model: BoardWidget.model(snap, picked: configuration.picked, now: $0, calendar: cal, choice: configuration.choice))
        }
        return Timeline(entries: entries, policy: .atEnd)
    }
}

struct BoardEntryView: View {
    let model: BoardModel
    @Environment(\.widgetFamily) private var family

    var body: some View {
        BoardWidgetView(model: model, large: family == .systemLarge)
    }
}

struct CubbyBoardWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: CubbyWidgetKinds.medium, intent: BoardConfigIntent.self, provider: BoardProvider()) { entry in
            BoardEntryView(model: entry.model)
                .containerBackground(for: .widget) { SmallWidgetGround() }
                .modifier(WidgetBodyLink(url: entry.model.url, moment: entry.model.moment?.url))
        }
        .configurationDisplayName(WCopy.galleryMediumTitle)
        .description(WCopy.galleryMediumDescA)
        .supportedFamilies([.systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}

struct LockEntry: TimelineEntry {
    let date: Date
    let model: LockModel
}

struct LockProvider: TimelineProvider {
    func placeholder(in context: Context) -> LockEntry {
        LockEntry(date: Date(), model: LockWidget.sample())
    }

    func getSnapshot(in context: Context, completion: @escaping (LockEntry) -> Void) {
        let now = Date()
        completion(LockEntry(date: now, model: LockWidget.snapshotModel(isPreview: context.isPreview, stored: stored(), now: now)))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<LockEntry>) -> Void) {
        let snap = stored(), cal = WidgetClock.calendar()
        let entries = SmallWidget.entryDates(from: Date()).map {
            LockEntry(date: $0, model: LockWidget.model(snap, now: $0, calendar: cal))
        }
        completion(Timeline(entries: entries, policy: .atEnd))
    }
}

struct LockEntryView: View {
    let model: LockModel
    @Environment(\.widgetFamily) private var family

    var body: some View {
        switch family {
        case .accessoryCircular: LockCircleView(model: model)
        case .accessoryInline: LockInlineView(model: model)
        default: LockRectView(model: model)
        }
    }
}

struct CubbyLockWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: CubbyWidgetKinds.lock, provider: LockProvider()) { entry in
            LockEntryView(model: entry.model)
                .containerBackground(for: .widget) { EmptyView() }
                .widgetURL(entry.model.url)
        }
        .configurationDisplayName(WCopy.galleryLockTitle)
        .description(WCopy.galleryLockDesc)
        .supportedFamilies([.accessoryRectangular, .accessoryInline, .accessoryCircular])
    }
}

@main
struct CubbyWidgetBundle: WidgetBundle {
    var body: some Widget {
        CubbySmallWidget()
        CubbyBoardWidget()
        CubbyLockWidget()
    }
}
