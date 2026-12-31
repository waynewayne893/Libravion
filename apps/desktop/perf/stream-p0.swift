// Only the bundled local replay. Nonpersistent store, no bridge, no key window.
import Cocoa
import WebKit

let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true).standardizedFileURL
let file = root.appendingPathComponent("perf/stream-p0.html")
guard FileManager.default.fileExists(atPath: file.path) else { exit(2) }
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let cfg = WKWebViewConfiguration()
cfg.websiteDataStore = .nonPersistent()
let rect = NSRect(x: 0, y: 0, width: 1280, height: 800)
let panel = NSPanel(contentRect: rect, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
let web = WKWebView(frame: rect, configuration: cfg)
panel.contentView = web
panel.alphaValue = 0
panel.orderBack(nil)
web.loadFileURL(file, allowingReadAccessTo: root)
let deadline = Date().addingTimeInterval(150)
func read() {
    web.evaluateJavaScript("document.documentElement.dataset.report || ''") { value, _ in
        if let report = value as? String, !report.isEmpty {
            print(report)
            exit(report.contains("\"error\"") ? 1 : 0)
        }
        if Date() > deadline { print("timeout"); exit(1) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: read)
    }
}
read()
app.run()
