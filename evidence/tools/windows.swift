// Window and permission probe for the native smoke test. Read-only.
//
//   windows preflight   report screen-capture and accessibility permission state
//   windows list <pid>  tab-separated on-screen windows owned by <pid>:
//                       id, layer, onscreen, x, y, width, height, name
import ApplicationServices
import CoreGraphics
import Foundation

let args = CommandLine.arguments
if args.count >= 2 && args[1] == "preflight" {
    print("CGPreflightScreenCaptureAccess=\(CGPreflightScreenCaptureAccess())")
    print("AXIsProcessTrusted=\(AXIsProcessTrusted())")
    exit(0)
}
guard args.count >= 3, let pid = Int32(args[2]) else {
    FileHandle.standardError.write("usage: windows preflight | windows list <pid>\n".data(using: .utf8)!)
    exit(2)
}
let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
guard let list = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else {
    FileHandle.standardError.write("CGWindowListCopyWindowInfo failed\n".data(using: .utf8)!)
    exit(1)
}
var count = 0
for window in list {
    guard let owner = window[kCGWindowOwnerPID as String] as? Int32, owner == pid else { continue }
    let id = window[kCGWindowNumber as String] as? Int ?? 0
    let layer = window[kCGWindowLayer as String] as? Int ?? -1
    let onscreen = window[kCGWindowIsOnscreen as String] as? Bool ?? false
    let name = window[kCGWindowName as String] as? String ?? ""
    let bounds = window[kCGWindowBounds as String] as? [String: Any] ?? [:]
    func number(_ key: String) -> Int { Int(((bounds[key] as? NSNumber)?.doubleValue ?? 0).rounded()) }
    print("\(id)\t\(layer)\t\(onscreen ? 1 : 0)\t\(number("X"))\t\(number("Y"))\t\(number("Width"))\t\(number("Height"))\t\(name)")
    count += 1
}
FileHandle.standardError.write("windows_for_pid=\(count)\n".data(using: .utf8)!)
exit(0)
