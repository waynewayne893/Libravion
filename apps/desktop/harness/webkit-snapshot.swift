// Dev-only: render a page in a real WKWebView and write a PNG plus the
// layout numbers the page reports.
//
// The Chrome harness measures Chromium. The shipping macOS app renders in
// WebKit, where the classic scrollbar takes layout width, the font fallback
// differs and the boot order of the harness differs. This tool measures the
// same page in the engine the app actually uses, and it needs no screen
// recording permission: the snapshot is taken by WebKit itself.
//
//   swiftc -O harness/webkit-snapshot.swift -o /tmp/webkit-snapshot
//   /tmp/webkit-snapshot --url http://127.0.0.1:5173/harness/index.html \
//     --out /tmp/shot.png --json /tmp/shot.json --width 1440 --height 900
//
// The page is expected to announce its own readiness through
// documentElement.dataset.harnessReady (or harnessError), the way the
// harness pages do.

import Cocoa
import WebKit

let measureScript = """
(() => {
  const de = document.documentElement
  const vw = de.clientWidth
  const inScroller = el => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p)
      if (s.overflowX === 'auto' || s.overflowX === 'scroll') return true
    }
    return false
  }
  const overflow = []
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el)
    if (cs.display === 'none' || cs.visibility === 'hidden') continue
    if (cs.overflowX === 'auto' || cs.overflowX === 'scroll') continue
    if (inScroller(el)) continue
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) continue
    if (r.right > vw + 1 || r.left < -1) {
      overflow.push({
        tag: el.tagName.toLowerCase(),
        cls: (el.getAttribute('class') || '').slice(0, 60),
        left: Math.round(r.left),
        right: Math.round(r.right),
        position: cs.position,
      })
    }
  }
  const body = getComputedStyle(document.body)
  // The window drag region belongs to the native shell, so the web content
  // has to hand it over explicitly.
  const drag = [...document.querySelectorAll('[data-tauri-drag-region]')].map(el => {
    const r = el.getBoundingClientRect()
    return {
      cls: (el.getAttribute('class') || '').slice(0, 50),
      x: Math.round(r.left), y: Math.round(r.top),
      w: Math.round(r.width), h: Math.round(r.height),
    }
  })
  // The scroll panes have to be reachable by the keyboard on their own: a
  // long conversation cannot be read with the keyboard otherwise. Whether a
  // scroll container is focusable is an engine decision, so the fact is
  // measured here instead of assumed. The focus is restored right away, so
  // the snapshot is not taken from a focused pane.
  const keyboardPanes = {}
  for (const [name, selector] of [['conversation', '.alpha2-stream'], ['rail', '.alpha2-side-scroll'], ['activity', '.alpha2-drawer-body']]) {
    const el = document.querySelector(selector)
    if (!el) { keyboardPanes[name] = null; continue }
    const restore = document.activeElement
    let takesFocus = false
    try {
      el.focus({ preventScroll: true })
      takesFocus = document.activeElement === el
    } catch (error) {
      takesFocus = false
    }
    if (document.activeElement === el) {
      if (restore && restore !== el && restore !== document.body && typeof restore.focus === 'function') {
        restore.focus({ preventScroll: true })
      } else {
        el.blur()
      }
    }
    keyboardPanes[name] = {
      tabIndex: el.tabIndex,
      tabIndexAttr: el.getAttribute('tabindex'),
      role: el.getAttribute('role'),
      label: el.getAttribute('aria-label'),
      scrollable: el.scrollHeight > el.clientHeight + 1,
      takesFocus: takesFocus,
    }
  }
  return JSON.stringify({
    keyboardPanes: keyboardPanes,
    dragRegions: drag.length,
    drag: drag.slice(0, 6),
    title: document.title,
    theme: de.getAttribute('data-theme'),
    // The stored preference, so a picture that shows the wrong theme says
    // whether the page never received it or the shell ignored it.
    themePreference: (function () { try { return localStorage.getItem('libravion.theme'); } catch (error) { return null; } })(),
    harnessReady: de.getAttribute('data-harness-ready'),
    harnessError: de.getAttribute('data-harness-error'),
    devicePixelRatio: window.devicePixelRatio,
    // The intervals the page asked the engine for, and how often they
    // fired. The shell keeps a one-second clock of its own, and this is
    // the proof that it ran during the measurement.
    intervals: window.__lvIntervals || null,
    errors: (window.__lvErrors || []).slice(0, 5),
    intervalFires: window.__lvIntervalFires || null,
    // Whether the engine sees the page as visible. A page that is not
    // visible gets its timers throttled, and a timer reading taken there
    // is a reading of the throttling.
    visibilityState: document.visibilityState,
    hasFocus: document.hasFocus(),
    // The shell of the product, when the page is the real shell.
    shellPresent: !!document.querySelector('.alpha2'),
    innerWidth: window.innerWidth,
    clientWidth: de.clientWidth,
    scrollWidth: de.scrollWidth,
    clientHeight: de.clientHeight,
    scrollHeight: de.scrollHeight,
    scrollbarWidth: window.innerWidth - de.clientWidth,
    bodyFontFamily: body.fontFamily,
    overflowCount: overflow.length,
    overflow: overflow.slice(0, 20),
    // The size of the rendered tree. A surface that renders a lot carries
    // that cost on every tick of the shell's own clock.
    domNodes: document.querySelectorAll('*').length,
  })
})()
"""

let readyScript = """
document.documentElement.dataset.harnessReady === '1' ||
document.documentElement.dataset.harnessError !== undefined
"""

// The event loop lag probe. A timer reports how late it is; the longest
// gap between two of its own ticks is the longest block of the main
// thread, which is what a re-render of the shell costs the user.
let lagProbeScript = """
(() => {
  if (window.__lvLag) return true
  const samples = []
  let last = performance.now()
  window.__lvLag = { samples: samples }
  window.__lvLagTimer = setInterval(() => {
    const now = performance.now()
    samples.push(Math.round((now - last) * 1000) / 1000)
    last = now
  }, 50)
  return true
})()
"""

// The reading of the lag probe. The timer asks for every 50 milliseconds,
// so a gap of 150 milliseconds means the main thread was blocked for about
// 100 milliseconds.
let lagReadScript = """
(() => {
  const probe = window.__lvLag
  if (!probe) return ''
  clearInterval(window.__lvLagTimer)
  const samples = probe.samples || []
  const sorted = [...samples].sort((a, b) => a - b)
  const pick = q => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] : null
  const max = sorted.length ? sorted[sorted.length - 1] : null
  return JSON.stringify({
    ticks: samples.length,
    intervalMs: 50,
    maxGapMs: max,
    maxBlockMs: max === null ? null : Math.round((max - 50) * 1000) / 1000,
    p95GapMs: pick(0.95),
    medianGapMs: pick(0.5),
    gapsOver100ms: samples.filter(value => value > 100).length,
  })
})()
"""

func argument(_ name: String, _ fallback: String) -> String {
    guard let index = CommandLine.arguments.firstIndex(of: "--" + name) else { return fallback }
    let next = index + 1
    if next >= CommandLine.arguments.count { return fallback }
    return CommandLine.arguments[next]
}

// A selector has to reach the page as a quoted string, or the script that
// uses it throws and the run reports a surface that never mounted.
func jsonLiteral(_ value: String) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]),
          let text = String(data: data, encoding: .utf8) else { return "\"\"" }
    return text
}

guard let url = URL(string: argument("url", "")) else {
    FileHandle.standardError.write("a valid --url is required\n".data(using: .utf8)!)
    exit(2)
}
let outPath = argument("out", "snapshot.png")
let jsonPath = argument("json", "")
let width = Double(argument("width", "1440")) ?? 1440
let height = Double(argument("height", "900")) ?? 900
let settleMs = Int(argument("settle-ms", "400")) ?? 400
let waitMs = Int(argument("wait-ms", "25000")) ?? 25000
// A state can need a click before its surface is on the page: the script
// runs after the page reports ready and before the measurement.
let scriptExpression = argument("script", "")
// The surface the state means. When it is given and never appears, the run
// fails: a picture of a shell that stayed closed is not evidence.
let expectSelector = argument("expect", "")
let expectTimeoutMs = Int(argument("expect-timeout-ms", "12000")) ?? 12000
// A reading that can only be taken when the surface is on the page.
let afterScript = argument("after-script", "")
// The event loop lag probe and the window it samples.
let lagProbe = argument("lag", "false") == "true"
let sampleMs = Int(argument("sample-ms", "0")) ?? 0
// A script that watches the page while the sampling window runs. It
// leaves its reading in window.__lvWatch, and the run reads it after the
// window.
let watchScript = argument("watch", "")
// The clock of the page. A picture of a running task carries the number
// of seconds it has been running, so without a pinned clock two pictures of
// the same state are never the same picture.
let pinnedNow = Int(argument("now", "0")) ?? 0
// The theme the shell renders in. Without it the shell follows the
// system appearance, and a picture taken at dusk is not the picture taken
// at noon.
let theme = argument("theme", "")
// A running indicator pulses forever, so two pictures of the same state
// taken at different moments are not the same picture. Freezing the
// animation before the picture makes the comparison possible.
let freezeAnimations = argument("freeze-animations", "false") == "true"

final class Shot: NSObject, WKNavigationDelegate {
    let webView: WKWebView
    let url: URL
    let outPath: String
    let jsonPath: String
    let settleMs: Int
    let waitMs: Int
    var captured = false
    // A state can need a click before its surface is on the page.
    let scriptExpression: String
    // The surface the state means. When it never appears, the run fails.
    let expectSelector: String
    let expectTimeoutMs: Int
    // A reading that can only be taken when the surface is on the page.
    let afterScript: String
    // The event loop lag probe and the window it samples.
    let lagProbe: Bool
    let sampleMs: Int
    let freezeAnimations: Bool
    let watchScript: String
    var watchResult = ""
    var visibilityAtSample = ""
    var scriptResult = ""
    var afterResult = ""
    var lagResult = ""
    var expectMatched = false

    init(url: URL, outPath: String, jsonPath: String, width: Double, height: Double, settleMs: Int, waitMs: Int,
         scriptExpression: String, expectSelector: String, expectTimeoutMs: Int, afterScript: String,
         lagProbe: Bool, sampleMs: Int, freezeAnimations: Bool, watchScript: String) {
        self.url = url
        self.outPath = outPath
        self.jsonPath = jsonPath
        self.settleMs = settleMs
        self.waitMs = waitMs
        self.scriptExpression = scriptExpression
        self.expectSelector = expectSelector
        self.expectTimeoutMs = expectTimeoutMs
        self.afterScript = afterScript
        self.lagProbe = lagProbe
        self.sampleMs = sampleMs
        self.freezeAnimations = freezeAnimations
        self.watchScript = watchScript
        let config = WKWebViewConfiguration()
        // A command line tool has no bundle identifier, so the default data
        // store resolves to a folder named 'undefined' in the working
        // directory and pollutes the tree. The probes measure a page, they
        // do not need a store that survives the run.
        config.websiteDataStore = WKWebsiteDataStore.nonPersistent()
        // The harness boots through two animation frames. A window that the
        // user cannot see does not get them, so the frame signal is a timer.
        // Only the timing of the frame changes; the layout that is measured
        // and photographed is the layout the engine produced.
        let frames = WKUserScript(source: """
        (function () {
          if (window.__libravionFrameSignal) return;
          window.__libravionFrameSignal = true;
          window.requestAnimationFrame = function (callback) {
            return setTimeout(function () { callback(performance.now()); }, 16);
          };
          window.cancelAnimationFrame = function (handle) { clearTimeout(handle); };
        })()
        """, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        config.userContentController.addUserScript(frames)
        // The intervals the page asks for are counted, so the run can say
        // that the clock of the shell really ticked.
        let timers = WKUserScript(source: """
        (function () {
          if (window.__lvTimerWatch) return;
          window.__lvTimerWatch = true;
          window.__lvIntervals = {};
          window.__lvIntervalFires = {};
          const real = window.setInterval;
          window.setInterval = function (handler, timeout, ...rest) {
            const key = String(timeout);
            window.__lvIntervals[key] = (window.__lvIntervals[key] || 0) + 1;
            const wrapped = function () {
              window.__lvIntervalFires[key] = (window.__lvIntervalFires[key] || 0) + 1;
              return handler.apply(this, arguments);
            };
            return real.call(window, wrapped, timeout, ...rest);
          };
        })()
        """, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        config.userContentController.addUserScript(timers)
        // The theme is written before the shell reads its preference, so
        // the picture does not depend on the system appearance of the day.
        // The errors of the page are collected, so a run that finds
        // nothing says why.
        let errors = WKUserScript(source: """
        (function () {
          window.__lvErrors = [];
          window.addEventListener('error', function (event) {
            window.__lvErrors.push(String(event.message || event.error || 'error'));
          });
          window.addEventListener('unhandledrejection', function (event) {
            window.__lvErrors.push('rejection: ' + String(event.reason));
          });
          return true;
        })()
        """, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        config.userContentController.addUserScript(errors)
        if pinnedNow > 0 {
            let clock = WKUserScript(source: """
            (function () {
              try { Date.now = function () { return \(pinnedNow) } } catch (error) {}
            })()
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true)
            config.userContentController.addUserScript(clock)
        }
        if !theme.isEmpty {
            let appearance = WKUserScript(source: """
            (function () {
              try { localStorage.setItem('libravion.theme', \(jsonLiteral(theme))) } catch (error) {}
            })()
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true)
            config.userContentController.addUserScript(appearance)
        }
        self.webView = WKWebView(frame: NSRect(x: 0, y: 0, width: width, height: height), configuration: config)
        super.init()
        webView.navigationDelegate = self
    }

    func start() {
        // A page that never finishes loading must not park the run.
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(waitMs + settleMs + expectTimeoutMs + sampleMs + 30000)) {
            if !self.captured {
                FileHandle.standardError.write("the page did not load in time\n".data(using: .utf8)!)
                exit(5)
            }
        }
        webView.load(URLRequest(url: url))
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        waitReady(remaining: waitMs)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        FileHandle.standardError.write("navigation failed: \(error.localizedDescription)\n".data(using: .utf8)!)
        exit(3)
    }

    // The harness announces its own readiness; a snapshot taken earlier would
    // show a half mounted shell.
    func waitReady(remaining: Int) {
        webView.evaluateJavaScript(readyScript) { [weak self] result, _ in
            guard let self else { return }
            let ready = (result as? Bool) ?? false
            if ready {
                self.runScript()
                return
            }
            if remaining <= 0 {
                self.runScript()
                return
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(100)) {
                self.waitReady(remaining: remaining - 100)
            }
        }
    }

    // The state can need a click before its surface is on the page.
    func runScript() {
        guard !scriptExpression.isEmpty else {
            self.waitForSurface(remaining: expectTimeoutMs)
            return
        }
        webView.evaluateJavaScript(scriptExpression) { [weak self] result, _ in
            guard let self else { return }
            self.scriptResult = (result as? String) ?? ""
            self.waitForSurface(remaining: self.expectTimeoutMs)
        }
    }

    // The surface the state means has to be on the page. A state whose
    // surface never arrives fails: the picture of a shell that stayed
    // closed says nothing about the surface.
    func waitForSurface(remaining: Int) {
        guard !expectSelector.isEmpty else {
            self.runAfterScript()
            return
        }
        let script = "!!document.querySelector(" + jsonLiteral(expectSelector) + ")"
        webView.evaluateJavaScript(script) { [weak self] result, _ in
            guard let self else { return }
            if (result as? Bool) == true {
                self.expectMatched = true
                self.runAfterScript()
                return
            }
            if remaining <= 0 {
                self.failSurface()
                return
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(100)) {
                self.waitForSurface(remaining: remaining - 100)
            }
        }
    }

    func runAfterScript() {
        let afterReading = { [weak self] in
            guard let self else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(self.settleMs)) {
                self.startSampling()
            }
        }
        guard !afterScript.isEmpty else {
            afterReading()
            return
        }
        webView.evaluateJavaScript(afterScript) { [weak self] result, _ in
            guard let self else { return }
            self.afterResult = (result as? String) ?? ""
            afterReading()
        }
    }

    // The event loop lag probe: a timer that reports how late it is. The
    // longest gap between two of its own ticks is the longest block of the
    // main thread, which is what a re-render of the shell costs.
    func startSampling() {
        let afterWatch = { [weak self] in
            guard let self else { return }
            self.waitForVisible(attempts: 12)
        }
        guard !watchScript.isEmpty else {
            afterWatch()
            return
        }
        webView.evaluateJavaScript(watchScript) { _, _ in
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(50)) { afterWatch() }
        }
    }

    // The engine hides the page when the window is not in front, and a
    // hidden page has its timers throttled to one tick per second. The run
    // waits for a page the engine calls visible, so the timing reading is
    // a reading of the page and not of the throttling.
    func waitForVisible(attempts: Int) {
        webView.evaluateJavaScript("document.visibilityState") { [weak self] result, _ in
            guard let self else { return }
            if (result as? String) == "visible" || attempts <= 0 {
                self.visibilityAtSample = (result as? String) ?? "unknown"
                self.startLagProbe()
                return
            }
            NSApp.activate(ignoringOtherApps: true)
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(250)) {
                self.waitForVisible(attempts: attempts - 1)
            }
        }
    }

    func startLagProbe() {
        guard lagProbe else {
            self.readSampling()
            return
        }
        // The engine hides the page of an app that is not in front, and a
        // hidden page has its timers throttled to one tick per second. The
        // app is kept in front while the window runs, so the reading is a
        // reading of the page.
        self.keepFront(self.sampleMs / 400 + 2)
        webView.evaluateJavaScript(lagProbeScript) { [weak self] _, _ in
            guard let self else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(self.sampleMs)) {
                self.readSampling()
            }
        }
    }

    func keepFront(_ remaining: Int) {
        guard remaining > 0 else { return }
        // The app is only brought to the front when the engine says the page
        // is hidden, so the user's own window keeps its place the rest of
        // the time.
        webView.evaluateJavaScript("document.visibilityState") { [weak self] result, _ in
            guard let self else { return }
            if (result as? String) != "visible" {
                NSApp.activate(ignoringOtherApps: true)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(400)) { [weak self] in
                self?.keepFront(remaining - 1)
            }
        }
    }

    func readSampling() {
        let finish = { [weak self] in
            guard let self else { return }
            self.capture()
        }
        let readWatch: (@escaping () -> Void) -> Void = { next in
            guard !self.watchScript.isEmpty else { next(); return }
            let read = "(() => { const value = window.__lvWatch; return value === undefined ? '' : JSON.stringify(value) })()"
            self.webView.evaluateJavaScript(read) { result, _ in
                self.watchResult = (result as? String) ?? ""
                next()
            }
        }
        let readLag: (@escaping () -> Void) -> Void = { next in
            guard self.lagProbe else { next(); return }
            self.webView.evaluateJavaScript(lagReadScript) { result, _ in
                self.lagResult = (result as? String) ?? ""
                next()
            }
        }
        readLag { readWatch(finish) }
    }

    // The surface never arrived: the run writes what it measured and
    // fails. No picture is written, because a picture of a shell that
    // stayed closed would be read as evidence for the surface.
    func failSurface() {
        webView.evaluateJavaScript(measureScript) { [weak self] result, _ in
            guard let self else { return }
            self.captured = true
            var payload = Shot.decodeObject(result)
            payload["surface"] = ["expected": self.expectSelector, "mounted": false]
            payload["scriptResult"] = self.scriptResult
            let text = Shot.encode(payload)
            if !self.jsonPath.isEmpty {
                try? text.write(toFile: self.jsonPath, atomically: true, encoding: .utf8)
            }
            FileHandle.standardError.write("the surface did not mount: \(self.expectSelector)\n".data(using: .utf8)!)
            exit(7)
        }
    }

    // The picture is taken with the animation frozen, so a state can be
    // compared with another run of the same state.
    func capture() {
        guard freezeAnimations else {
            self.measureAndShoot()
            return
        }
        let style = "*, *::before, *::after { animation: none !important; transition: none !important; }"
        let script = "(() => { const el = document.createElement('style'); el.textContent = " + jsonLiteral(style) + "; document.head.appendChild(el); return true })()"
        webView.evaluateJavaScript(script) { [weak self] _, _ in
            guard let self else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(200)) {
                self.measureAndShoot()
            }
        }
    }

    func measureAndShoot() {
        webView.evaluateJavaScript(measureScript) { [weak self] result, _ in
            guard let self else { return }
            self.captured = true
            var payload = Shot.decodeObject(result)
            payload["surface"] = [
                "expected": self.expectSelector,
                "mounted": self.expectSelector.isEmpty ? true : self.expectMatched,
            ]
            payload["scriptResult"] = self.scriptResult
            payload["afterResult"] = self.afterResult
            payload["lag"] = Shot.decodeObject(self.lagResult)
            payload["frozenAnimations"] = self.freezeAnimations
            payload["watch"] = Shot.decodeObject(self.watchResult)
            payload["visibilityAtSample"] = self.visibilityAtSample
            let text = Shot.encode(payload)
            if !self.jsonPath.isEmpty {
                try? text.write(toFile: self.jsonPath, atomically: true, encoding: .utf8)
            }
            self.webView.takeSnapshot(with: nil) { image, snapError in
                if let image, let tiff = image.tiffRepresentation,
                   let rep = NSBitmapImageRep(data: tiff),
                   let png = rep.representation(using: .png, properties: [:]) {
                    try? png.write(to: URL(fileURLWithPath: self.outPath))
                    print(text)
                    exit(0)
                }
                FileHandle.standardError.write("snapshot failed: \(String(describing: snapError))\n".data(using: .utf8)!)
                exit(4)
            }
        }
    }

    static func decodeObject(_ value: Any?) -> [String: Any] {
        let text = (value as? String) ?? "{}"
        return (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] ?? [:]
    }

    static func encode(_ object: [String: Any]) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: object, options: [.prettyPrinted, .sortedKeys])) ?? Data()
        return String(data: data, encoding: .utf8) ?? "{}"
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
app.activate(ignoringOtherApps: true)

let shot = Shot(url: url, outPath: outPath, jsonPath: jsonPath, width: width, height: height,
                settleMs: settleMs, waitMs: waitMs,
                scriptExpression: scriptExpression, expectSelector: expectSelector,
                expectTimeoutMs: expectTimeoutMs, afterScript: afterScript,
                lagProbe: lagProbe, sampleMs: sampleMs, freezeAnimations: freezeAnimations,
                watchScript: watchScript)
let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: height),
                      styleMask: [.borderless], backing: .buffered, defer: false)
window.contentView = shot.webView
// The window has to be on screen: an off screen window stops the page from
// running requestAnimationFrame, and the harness boots through two frames.
// It stays fully transparent, so the user sees nothing while the page is
// measured and photographed.
let screenFrame = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: width, height: height)
window.setFrameOrigin(NSPoint(x: screenFrame.minX, y: screenFrame.minY))
window.alphaValue = 0
window.isOpaque = false
window.backgroundColor = .clear
window.orderFrontRegardless()
// The window has to be the key window: an engine that sees the page as
// hidden throttles its timers to one tick per second, and a timer reading
// taken there measures the throttling instead of the page.
window.makeKey()
shot.start()
app.run()
