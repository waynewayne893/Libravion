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
if #available(macOS 14, *) { cfg.preferences.inactiveSchedulingPolicy = .none }
cfg.userContentController.addUserScript(WKUserScript(source: """
    window.addEventListener('error', e => document.documentElement.dataset.report =
        JSON.stringify({error: e.message || 'asset failed to load'}), true)
    """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
let rect = NSRect(x: 0, y: 0, width: 1280, height: 800)
let panel = NSPanel(contentRect: rect, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
let web = WKWebView(frame: rect, configuration: cfg)
panel.contentView = web
panel.alphaValue = 0
panel.ignoresMouseEvents = true
panel.isOpaque = false
panel.backgroundColor = .clear
panel.hidesOnDeactivate = false
panel.canHide = false
panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
panel.level = .floating
if let screen = NSScreen.main { panel.setFrameOrigin(screen.visibleFrame.origin) }
panel.orderFrontRegardless()
web.loadFileURL(file, allowingReadAccessTo: root)
let deadline = Date().addingTimeInterval(260)
var checks = 0
func read() {
    checks += 1
    if checks % 40 == 0 {
        web.evaluateJavaScript("[document.readyState, document.visibilityState, document.documentElement.dataset.pass].join('/')") { value,_ in
            FileHandle.standardError.write(Data("replay \(value ?? "")\n".utf8))
        }
    }
    web.evaluateJavaScript("document.hidden ? 'hidden' : document.documentElement.dataset.report || ''") { value, _ in
        if let report = value as? String, !report.isEmpty {
            if report == "hidden" {
                if checks >= 12 { print("invalid hidden sample"); exit(1) }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: read)
                return
            }
            print(report)
            exit(report.contains("\"error\"") ? 1 : 0)
        }
        if Date() > deadline { print("timeout"); exit(1) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: read)
    }
}
read()
app.run()
