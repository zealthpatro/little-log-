// The shared container holds a family's snapshot: it never goes into an iCloud or computer backup.
import Foundation

enum BackupFence {
    static func exclude(_ dir: URL) throws {
        var url = dir
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try url.setResourceValues(values)
    }
}
