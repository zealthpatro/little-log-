// The CubbyWidget extension: one kind today, cubby.small (systemSmall), fed only by the snapshot the app writes to the
// App Group (WidgetStore, key appSnapshot). Its one configuration is the two buttons (SmallConfigIntent,
// GeneratedConfig.swift); a widget placed before that existed keeps its kind and takes the defaults. Extension target
// only (it holds @main).
import WidgetKit
import SwiftUI

struct SmallEntry: TimelineEntry {
    let date: Date
    let model: SmallWidgetModel
}

struct SmallProvider: AppIntentTimelineProvider {
    /// The snapshot as stored, read once per timeline; nil when the App Group is unreadable (before first unlock) or empty.
    private func stored() -> SmallSnapshot? {
        SmallSnapshot.decode(WidgetStore.shared()?.appJSON())
    }

    func placeholder(in context: Context) -> SmallEntry {
        SmallEntry(date: Date(), model: SmallWidget.placeholderModel())
    }

    /// The gallery asks with isPreview and gets the made-up sample, never the stored snapshot and never a blank.
    func snapshot(for configuration: SmallConfigIntent, in context: Context) async -> SmallEntry {
        let now = Date()
        return SmallEntry(date: now, model: SmallWidget.snapshotModel(isPreview: context.isPreview, stored: stored(), picked: configuration.picked, now: now))
    }

    /// Entries every 5 minutes for 6 hours, each drawn for its own moment (the ago line and staleness move on with no
    /// app open); the app reloads every timeline after each write and clear.
    func timeline(for configuration: SmallConfigIntent, in context: Context) async -> Timeline<SmallEntry> {
        let snap = stored(), cal = WidgetClock.calendar()
        let entries = SmallWidget.entryDates(from: Date()).map {
            SmallEntry(date: $0, model: SmallWidget.model(snap, picked: configuration.picked, now: $0, calendar: cal))
        }
        return Timeline(entries: entries, policy: .atEnd)
    }
}

struct CubbySmallWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: CubbyWidgetKinds.small, intent: SmallConfigIntent.self, provider: SmallProvider()) { entry in
            SmallWidgetView(model: entry.model)
                .containerBackground(for: .widget) { SmallWidgetGround() }
                .widgetURL(entry.model.url)
        }
        .configurationDisplayName(WCopy.gallerySmallTitle)
        .description(WCopy.gallerySmallDesc)
        .supportedFamilies([.systemSmall])
        .contentMarginsDisabled()
    }
}

@main
struct CubbyWidgetBundle: WidgetBundle {
    var body: some Widget {
        CubbySmallWidget()
    }
}
