import Cocoa
import CoreGraphics

let pidArg = CommandLine.arguments.count > 1 ? Int32(CommandLine.arguments[1]) : nil
let opts = CGWindowListOption(arrayLiteral: .optionOnScreenOnly, .excludeDesktopElements)
guard let info = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else {
    fputs("no window info\n", stderr)
    exit(1)
}
var rows: [[String: Any]] = []
for item in info {
    let owner = item[kCGWindowOwnerName as String] as? String ?? ""
    let pid = item[kCGWindowOwnerPID as String] as? Int32 ?? 0
    if let want = pidArg, pid != want { continue }
    if pidArg == nil && !owner.contains("Libravion") { continue }
    rows.append([
        "owner": owner,
        "pid": pid,
        "name": item[kCGWindowName as String] as? String ?? "",
        "number": item[kCGWindowNumber as String] as? Int ?? 0,
        "layer": item[kCGWindowLayer as String] as? Int ?? 0,
        "onscreen": item[kCGWindowIsOnscreen as String] as? Bool ?? false,
        "bounds": item[kCGWindowBounds as String] as? [String: Any] ?? [:],
    ])
}
let data = try JSONSerialization.data(withJSONObject: rows, options: [.prettyPrinted, .sortedKeys])
FileHandle.standardOutput.write(data)
print()
