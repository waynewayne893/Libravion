// Dev-only: measure the keyboard behaviour of the scroll panes in the engine
// the macOS app ships with.
//
// The Chromium probe measures where the Tab key stops and whether the arrow
// keys move the conversation. This tool answers the same two questions in
// WKWebView, by sending real key events to the web view and reading what the
// page reports afterwards. It needs no screen recording permission: the
// window is transparent and the page is measured, not photographed.
//
// A surface can be opened before the measurement (--open dispatches an event
// the shell already listens for) and the measurement refuses to run on a
// surface that did not mount (--expect).
//
// The surface under test can also be driven by a controller instead of by
// its own key handler: --focus names the element that takes the focus, and
// the pane is still the element whose scroll position is read. That is the
// combobox pattern of the session search: the input owns the focus, the
// result list is what scrolls.
//
//   swiftc -O harness/webkit-keyboard.swift -o /tmp/webkit-keyboard
//   /tmp/webkit-keyboard --url http://127.0.0.1:5173/harness/index.html?view=session --out /tmp/kb-native.json

import Cocoa
import WebKit

let focusPaneScript = """
(() => {
  const el = document.querySelector('__PANE__')
  if (!el) return JSON.stringify({ error: 'no pane' })
  const child = __FOCUS_CHILD__ ? el.querySelector('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') : null
  const controller = __FOCUS_EXPR__
  const target = controller || child || el
  target.focus({ preventScroll: true })
  el.scrollTop = __SCROLL_START__
  el.scrollLeft = 0
  const descendants = [...el.querySelectorAll('*')].filter(child => child.tabIndex >= 0)
  const cls = typeof target.className === 'string' ? target.className : ''
  return JSON.stringify({
    focused: document.activeElement === target,
    focusIsPane: document.activeElement === el,
    focusClass: target.tagName.toLowerCase() + '.' + cls.split(/\\s+/).slice(0, 2).join('.'),
    tabIndex: el.tabIndex,
    role: el.getAttribute('role'),
    label: el.getAttribute('aria-label'),
    scrollTop: el.scrollTop,
    scrollLeft: el.scrollLeft,
    scrollWidth: el.scrollWidth,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    scrollable: el.scrollHeight > el.clientHeight + 1,
    focusableDescendants: descendants.length,
  })
})()
"""

let scrollScript = """
(() => {
  const el = document.querySelector('__PANE__')
  const doc = document.scrollingElement || document.documentElement
  return el ? JSON.stringify({
    scrollTop: el.scrollTop,
    scrollLeft: el.scrollLeft,
    focused: document.activeElement === el,
    documentScrollTop: doc ? doc.scrollTop : null,
  }) : 'null'
})()
"""

let focusScript = """
(() => {
  const el = document.activeElement
  if (!el) return 'none'
  if (el === document.body) return 'body'
  const cls = typeof el.className === 'string' ? el.className : ''
  const known = ['.alpha2-stream', '.alpha2-side-scroll', '.alpha2-drawer-body', '.session-search-list', '.quota-body', 'main.alpha2-content']
  const pane = (el.matches('__PANE__') || known.some(selector => el.matches(selector))) ? 'PANE:' : ''
  return pane + el.tagName.toLowerCase() + '.' + cls.split(/\\s+/).slice(0, 2).join('.')
})()
"""

// The page records the keys it receives, so a key that arrives as something
// else is visible instead of guessed.
let installLogger = """
(() => {
  window.__libravionErrors = []
  window.addEventListener('error', event => {
    window.__libravionErrors.push(String(event.message || event.error || 'error'))
  })
  window.__libravionKeys = []
  document.addEventListener('keydown', event => {
    window.__libravionKeys.push({
      key: event.key, code: event.code, keyCode: event.keyCode,
      prevented: event.defaultPrevented,
      target: event.target && event.target.className ? String(event.target.className).split(' ')[0] : String(event.target && event.target.tagName),
    })
  }, true)
  return true
})()
"""

let keysScript = """
(() => JSON.stringify(window.__libravionKeys || []))()
"""

let panesScript = """
(() => {
  const out = {}
  const search = document.querySelector('dialog.session-search')
  const quota = document.querySelector('dialog.quota-dialog')
  out.dialogs = {
    searchPresent: !!search,
    searchOpenAttr: search ? search.hasAttribute('open') : null,
    searchOpenProp: search ? search.open : null,
    searchModal: search ? search.matches(':modal') : null,
    quotaPresent: !!quota,
    quotaOpenAttr: quota ? quota.hasAttribute('open') : null,
    errors: window.__libravionErrors || [],
  }
  for (const [name, selector] of [['conversation', '.alpha2-stream'], ['rail', '.alpha2-side-scroll'], ['activity', '.alpha2-drawer-body'], ['search', '.session-search-list'], ['quota', '.quota-body'], ['content', 'main.alpha2-content']]) {
    const el = document.querySelector(selector)
    if (!el) { out[name] = null; continue }
    out[name] = {
      tabIndex: el.tabIndex,
      role: el.getAttribute('role'),
      label: el.getAttribute('aria-label'),
      scrollable: el.scrollHeight > el.clientHeight + 1,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }
  }
  return JSON.stringify(out)
})()
"""

// The surface that the run means to measure: it is opened, and then it has
// to be on the page.
let openScript = """
(() => {
  window.dispatchEvent(new Event('__EVENT__'))
  return true
})()
"""

// Where the focus is while a disclosure is open.
let panelFocusScript = """
(() => {
  const panel = document.querySelector('__PANEL__')
  const trigger = document.querySelector('__TRIGGER__')
  const active = document.activeElement
  const cls = active && typeof active.className === 'string' ? active.className : ''
  return JSON.stringify({
    panelPresent: !!panel,
    focusInsidePanel: !!(panel && active && panel.contains(active)),
    focusIsTrigger: !!(trigger && active === trigger),
    focusTag: active ? active.tagName.toLowerCase() : null,
    focusCls: cls.split(/\\s+/).slice(0, 3).join('.'),
    focusLabel: active ? String(active.getAttribute('aria-label') || '') : null,
    focusSelected: active ? active.getAttribute('aria-selected') : null,
    focusOnBody: active === document.body,
  })
})()
"""

func argument(_ name: String, _ fallback: String) -> String {
    guard let index = CommandLine.arguments.firstIndex(of: "--" + name) else { return fallback }
    let next = index + 1
    if next >= CommandLine.arguments.count { return fallback }
    return CommandLine.arguments[next]
}

guard let url = URL(string: argument("url", "")) else {
    FileHandle.standardError.write("a valid --url is required\n".data(using: .utf8)!)
    exit(2)
}
let outPath = argument("out", "")
let width = Double(argument("width", "1440")) ?? 1440
let height = Double(argument("height", "900")) ?? 900
let tabPresses = Int(argument("tabs", "60")) ?? 60
// The pane under test: the conversation by default, a code block or a table
// when the reading surface is the subject.
let paneSelector = argument("pane", ".alpha2-stream")
// A surface can be made to overflow on purpose, so the focus contract of a
// surface that does not overflow today can still be measured.
let widenSelector = argument("widen", "")
let widenWidth = argument("width", "2400")
// Focus a child of the surface instead of the surface itself.
let focusChild = argument("focus-child", "false")
// Focus a controller instead, when the surface is driven by one.
let focusSelector = argument("focus", "")
// Where the surface is put before every key, so every key starts from the
// same position.
let scrollStart = Double(argument("scroll-start", "400")) ?? 400
// The surface that is opened before the measurement.
let openEvent = argument("open", "")
// A surface that only overflows with a lot of data can be constrained, so
// its contract can be measured in the state the product is in when the data
// is long.
let forceOverflowSelector = argument("force-overflow", "")
// The walk can start from a released focus, the way the browser probe does
// it, so the whole cycle is visible and not only the part after the pane.
let releaseFocus = argument("release-focus", "false")
// The inventory mode: the scroll containers of the page and whether the
// keyboard can reach them.
let auditMode = argument("audit", "false") == "true"
let auditScope = argument("scope", "")
// A script that runs before the surface is measured, for the states that
// need a click to open their surface.
let scriptExpression = argument("script", "")
let expectSelector = argument("expect", "")
let ruleMode = argument("rule", "false") == "true"
let arrowPresses = ruleMode ? 0 : (Int(argument("arrows", "5")) ?? 5)
// The disclosure under test: a panel that is opened with the keyboard and
// measured while it is open.
let panelMode = argument("panel", "false") == "true"
let panelTrigger = argument("panel-trigger", ".alpha2-agent-chip")
let panelPanel = argument("panel-panel", ".alpha2-agent-popover")
let panelWalkLimit = Int(argument("panel-walk", "40")) ?? 40

// A selector has to reach the page as a quoted string, or the script that
// uses it throws and the run reports a surface that never mounted.
func jsonLiteral(_ value: String) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]),
          let text = String(data: data, encoding: .utf8) else { return "\"\"" }
    return text
}

final class Run: NSObject, WKNavigationDelegate {
    let webView: WKWebView
    let url: URL
    let outPath: String
    var result: [String: Any] = [:]
    var tabStops: [String] = []
    var arrowReadings: [[String: Any]] = []
    var arrowTrace: [[Double]] = []
    var currentBefore: [String: Any] = [:]
    var auditContainers: [[String: Any]] = []
    var auditStops: [[String: Any]] = []
    var auditReached: [String] = []
    var auditEntered: [String] = []
    // The walk has to finish a full cycle of the focus order. A walk that
    // runs into the press limit did not, and a state it did not finish says
    // nothing about what it could reach.
    var auditTruncated = false
    weak var window: NSWindow?

    // Every key is tried on its own and its own trace, so the result says
    // which keys move the conversation and how far.
    let arrowKeys: [(name: String, characters: String, keyCode: UInt16)] = [
        ("arrowDown", "\u{F701}", 125),
        ("arrowUp", "\u{F700}", 126),
        ("arrowRight", "\u{F703}", 124),
        ("arrowLeft", "\u{F702}", 123),
        ("pageDown", "\u{F72B}", 121),
        ("space", " ", 49),
    ]

    init(url: URL, outPath: String, width: Double, height: Double) {
        self.url = url
        self.outPath = outPath
        let config = WKWebViewConfiguration()
        // A command line tool has no bundle identifier, so the default data
        // store resolves to a folder named 'undefined' in the working
        // directory and pollutes the tree. The probes measure a page, they
        // do not need a store that survives the run.
        config.websiteDataStore = WKWebsiteDataStore.nonPersistent()
        // The harness boots through two animation frames. A window that the
        // user cannot see does not get them, so the frame signal is a timer.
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
        self.webView = WKWebView(frame: NSRect(x: 0, y: 0, width: width, height: height), configuration: config)
        super.init()
        webView.navigationDelegate = self
    }

    func decode(_ value: Any?) -> [String: Any] {
        let text = (value as? String) ?? "{}"
        return (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] ?? [:]
    }

    func evaluate(_ script: String, then: @escaping (Any?) -> Void) {
        let prepared = script
            .replacingOccurrences(of: "__PANE__", with: paneSelector)
            .replacingOccurrences(of: "__FOCUS_CHILD__", with: focusChild)
            .replacingOccurrences(of: "__FOCUS_EXPR__", with: focusSelector.isEmpty ? "null" : "document.querySelector(" + jsonLiteral(focusSelector) + ")")
            .replacingOccurrences(of: "__SCROLL_START__", with: String(Int(scrollStart)))
        webView.evaluateJavaScript(prepared) { value, _ in then(value) }
    }

// A synthetic page for the engine rule: the elements differ only in what
// they are and whether they carry a tabindex, so the order the Tab key
// produces names the rule of the engine.
let ruleHTML = """
<!doctype html><html><head><meta charset='utf-8'><style>body{margin:0;font:14px system-ui}details{margin:8px 0}</style></head><body>
  <button class='r-button'>button</button>
  <button class='r-button-tabindex' tabindex='0'>button with a tabindex</button>
  <a class='r-link' href='#a'>link</a>
  <a class='r-link-tabindex' href='#b' tabindex='0'>link with a tabindex</a>
  <input class='r-input' aria-label='input'>
  <select class='r-select'><option>one</option></select>
  <details class='r-details'><summary class='r-summary'>summary</summary>text</details>
  <div class='r-div-tabindex' tabindex='0'>div with a tabindex</div>
  <div class='r-div'>plain div</div>
</body></html>
"""
// The inventory of the scroll containers of the page, in the engine the app
// ships with. The browser audit does the same thing in the browser engine;
// this one is the native counterpart, so the gap between the two engines
// is measured instead of found by accident.
let auditScript = """
(() => {
  const MARK = 'data-lv-scroll-audit'
  document.querySelectorAll('[' + MARK + ']').forEach(el => el.removeAttribute(MARK))
  const scope = __SCOPE__
  if (!scope) return JSON.stringify({ missingScope: true, containers: [] })
  const focusable = node => {
    if (node.tabIndex < 0) return false
    if (node.hasAttribute('inert') || node.closest('[inert]')) return false
    if (node.getAttribute('aria-hidden') === 'true') return false
    if (typeof node.disabled === 'boolean' && node.disabled) return false
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden') return false
    return node.getClientRects().length > 0
  }
  const containers = []
  let index = 0
  for (const el of scope.querySelectorAll('*')) {
    const style = getComputedStyle(el)
    const scrolls = style.overflowX === 'auto' || style.overflowX === 'scroll' ||
      style.overflowY === 'auto' || style.overflowY === 'scroll'
    if (!scrolls) continue
    if (style.display === 'none' || style.visibility === 'hidden') continue
    if (el.getClientRects().length === 0) continue
    index += 1
    el.setAttribute(MARK, String(index))
    const descendants = [...el.querySelectorAll('*')].filter(focusable)
    const controllers = el.id
      ? [...document.querySelectorAll('[aria-controls]')].filter(node => node.getAttribute('aria-controls') === el.id)
      : []
    containers.push({
      index,
      tag: el.tagName.toLowerCase(),
      cls: (typeof el.className === 'string' ? el.className : '').split(/\\s+/).filter(Boolean).slice(0, 3).join('.'),
      id: el.id || null,
      scrollable: el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      tabIndex: el.tabIndex,
      role: el.getAttribute('role'),
      label: el.getAttribute('aria-label'),
      focusableDescendants: descendants.length,
      focusableControllers: controllers.filter(focusable).length,
      trace: window.__lvTrace || null,
    })
  }
  return JSON.stringify({ missingScope: false, containers })
})()
"""

// The focus walk reads the element that holds the focus and the number the
// inventory gave it.
let auditFocusScript = """
(() => {
  const el = document.activeElement
  if (!el) return JSON.stringify({ key: 'none', marked: null, inside: null })
  if (el === document.body) return JSON.stringify({ key: 'body', marked: null, inside: null })
  const store = window.__libravionAudit = window.__libravionAudit || { ids: new WeakMap(), seq: 0 }
  if (!store.ids.has(el)) { store.seq += 1; store.ids.set(el, store.seq) }
  const cls = typeof el.className === 'string' ? el.className : ''
  // The container the stop stands on, and the container that holds it. The
  // second one says that the engine really reaches into the container,
  // which a count of focusable descendants cannot promise: the engine of
  // this app leaves the buttons out of the Tab order.
  let inside = null
  let node = el.parentElement
  while (node) {
    const mark = node.getAttribute('data-lv-scroll-audit')
    if (mark) { inside = mark; break }
    node = node.parentElement
  }
  return JSON.stringify({
    key: 'e' + store.ids.get(el),
    marked: el.getAttribute('data-lv-scroll-audit'),
    inside,
    cls: cls.split(/\\s+/).slice(0, 3).join('.'),
    tag: el.tagName.toLowerCase(),
    label: el.getAttribute('aria-label') || '',
  })
})()
"""
    // Where the focus is while the disclosure is open.
    func panelReading(_ then: @escaping ([String: Any]) -> Void) {
        let prepared = panelFocusScript
            .replacingOccurrences(of: "__PANEL__", with: panelPanel)
            .replacingOccurrences(of: "__TRIGGER__", with: panelTrigger)
        webView.evaluateJavaScript(prepared) { [weak self] value, _ in
            guard let self else { return }
            then(self.decode(value))
        }
    }

    // The disclosure is opened the way a person without a mouse would open
    // it, and then it is measured: the focus has to be inside the panel,
    // the Tab key has to stay inside it, and Escape has to close it and
    // give the focus back to the control that opened it.
    func openDisclosure() {
        let triggerScript = "(() => { const el = document.querySelector(" + jsonLiteral(panelTrigger) + "); if (!el) return 'no trigger'; el.focus({ preventScroll: true }); el.click(); return 'clicked' })()"
        webView.evaluateJavaScript(triggerScript) { [weak self] _, _ in
            guard let self else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(700)) {
                self.panelReading { opened in
                    self.result["panelOpened"] = opened
                    self.sendKey(character: "\t", keyCode: 48)
                    DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(250)) {
                        self.panelReading { afterTab in
                            self.result["panelAfterTab"] = afterTab
                            // The arrow key of a list: the option that is
                            // selected has to keep it.
                            self.sendKey(character: "\u{F701}", keyCode: 125)
                            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(250)) {
                                self.panelReading { afterArrow in
                                    self.result["panelAfterArrow"] = afterArrow
                                    self.sendKey(character: "\u{1B}", keyCode: 53)
                                    DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(450)) {
                                        self.panelReading { afterEscape in
                                            self.result["panelAfterEscape"] = afterEscape
                                            self.beginPanelWalk()
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // The walk: the panel is rendered at the end of the document, so a
    // panel that does not take the focus is only reached after the page
    // has been walked. The number of presses is the cost of that.
    func beginPanelWalk() {
        // The disclosure is opened again, because the walk starts from a
        // panel that is open.
        let triggerScript = "(() => { const el = document.querySelector(" + jsonLiteral(panelTrigger) + "); if (!el) return 'no trigger'; el.focus({ preventScroll: true }); el.click(); return 'clicked' })()"
        webView.evaluateJavaScript(triggerScript) { [weak self] _, _ in
            guard let self else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(700)) {
                self.panelReading { reading in
                    if (reading["focusInsidePanel"] as? Bool) == true {
                        // The panel took the focus when it opened: there is
                        // nothing to walk.
                        self.result["panelWalk"] = ["presses": 0, "reached": true, "tookTheFocus": true]
                        self.finish()
                        return
                    }
                    // The focus stayed on the control that opened the panel,
                    // so the panel is only reached by walking the page.
                    self.panelWalk(presses: 0) { walk in
                        self.result["panelWalk"] = walk
                        self.finish()
                    }
                }
            }
        }
    }

    func panelWalk(presses: Int, _ then: @escaping ([String: Any]) -> Void) {
        if presses >= panelWalkLimit {
            then(["presses": presses, "reached": false, "tookTheFocus": false])
            return
        }
        sendKey(character: "\t", keyCode: 48)
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(130)) { [weak self] in
            guard let self else { return }
            self.panelReading { reading in
                if (reading["focusInsidePanel"] as? Bool) == true {
                    then(["presses": presses + 1, "reached": true, "tookTheFocus": false])
                    return
                }
                self.panelWalk(presses: presses + 1, then)
            }
        }
    }

    func start() {
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(60000)) {
            FileHandle.standardError.write("the run did not finish in time\n".data(using: .utf8)!)
            exit(5)
        }
        if ruleMode {
            webView.loadHTMLString(ruleHTML, baseURL: nil)
            return
        }
        webView.load(URLRequest(url: url))
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        waitReady(remaining: 25000)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        FileHandle.standardError.write("navigation failed: \(error.localizedDescription)\n".data(using: .utf8)!)
        exit(3)
    }

    func waitReady(remaining: Int) {
        if ruleMode {
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(400)) { self.beginKeys() }
            return
        }
        webView.evaluateJavaScript("document.documentElement.dataset.harnessReady === '1' || document.documentElement.dataset.harnessError !== undefined || !!document.querySelector('.alpha2-app, .alpha2-sidebar, .alpha2-stream')") { [weak self] result, _ in
            guard let self else { return }
            if (result as? Bool) == true {
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(500)) { self.openSurface() }
                return
            }
            if remaining <= 0 {
                FileHandle.standardError.write("the page did not mount in time\n".data(using: .utf8)!)
                exit(6)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(100)) {
                self.waitReady(remaining: remaining - 100)
            }
        }
    }

    // The surface under test is opened first, and the run refuses to go on
    // when it did not mount: a walk on the wrong surface is not evidence.
    func openSurface() {
        // The disclosure under test is opened and measured by the run.
        if panelMode {
            self.openDisclosure()
            return
        }
        // A state can need a click before its surface is on the page.
        if !scriptExpression.isEmpty {
            evaluate(scriptExpression) { [weak self] _ in
                guard let self else { return }
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(400)) { self.openSurfaceEvent() }
            }
            return
        }
        self.openSurfaceEvent()
    }

    func openSurfaceEvent() {
        guard !openEvent.isEmpty else {
            if expectSelector.isEmpty {
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(600)) { self.beginWiden() }
                return
            }
            self.waitForSurface(remaining: 60)
            return
        }
        let prepared = openScript.replacingOccurrences(of: "__EVENT__", with: openEvent)
        webView.evaluateJavaScript(prepared) { [weak self] _, _ in
            guard let self else { return }
            if expectSelector.isEmpty {
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(600)) { self.beginWiden() }
                return
            }
            self.waitForSurface(remaining: 60)
        }
    }

    func waitForSurface(remaining: Int) {
        let script = "!!document.querySelector(" + jsonLiteral(expectSelector) + ")"
        webView.evaluateJavaScript(script) { [weak self] result, _ in
            guard let self else { return }
            if (result as? Bool) == true {
                self.result["surface"] = ["expected": expectSelector, "mounted": true]
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(600)) { self.beginWiden() }
                return
            }
            if remaining <= 0 {
                self.result["surface"] = ["expected": expectSelector, "mounted": false]
                FileHandle.standardError.write("the surface did not mount: \(expectSelector)\n".data(using: .utf8)!)
                self.finish()
                return
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(100)) {
                self.waitForSurface(remaining: remaining - 1)
            }
        }
    }

    func beginWiden() {
        if widenSelector.isEmpty {
            self.beginForceOverflow()
            return
        }
        let widenScript = """
        (() => {
          const el = document.querySelector('__WIDEN__')
          if (el) { el.style.width = '__WIDTH__'; el.style.minWidth = '__WIDTH__' }
          // The shell re-renders on its clock, which can replace the node, so
          // the width is kept on whatever table is there.
          if (window.__libravionWiden) clearInterval(window.__libravionWiden)
          window.__libravionWidenCount = 0
          window.__libravionWiden = setInterval(() => {
            const table = document.querySelector('__WIDEN__')
            if (table) { table.style.width = '__WIDTH__'; table.style.minWidth = '__WIDTH__' }
            window.__libravionWidenCount += 1
          }, 50)
          const wrap = document.querySelector('__PANE__')
          return JSON.stringify({
            widened: !!el,
            widenedWidth: el ? Math.round(el.getBoundingClientRect().width) : null,
            wrapScrollWidth: wrap ? wrap.scrollWidth : null,
            wrapClientWidth: wrap ? wrap.clientWidth : null,
            wrapTabIndex: wrap ? wrap.tabIndex : null,
            wrapLabel: wrap ? wrap.getAttribute('aria-label') : null,
          })
        })()
        """
        let prepared = widenScript
            .replacingOccurrences(of: "__WIDEN__", with: widenSelector)
            .replacingOccurrences(of: "__WIDTH__", with: widenWidth)
        evaluate(prepared) { [weak self] value in
            guard let self else { return }
            self.result["widened"] = self.decode(value)
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(600)) { self.beginForceOverflow() }
        }
    }

    // A surface that only overflows with a lot of data is constrained here,
    // so the contract can be measured in the state the product is in when
    // the data is long.
    func beginForceOverflow() {
        guard !forceOverflowSelector.isEmpty else {
            self.beginKeys()
            return
        }
        let script = """
        (() => {
          const el = document.querySelector('__FORCE__')
          if (!el) return JSON.stringify({ forced: false })
          el.style.maxHeight = '120px'
          el.style.overflowY = 'auto'
          return JSON.stringify({
            forced: true,
            scrollHeight: el.scrollHeight,
            clientHeight: el.clientHeight,
            tabIndex: el.tabIndex,
            label: el.getAttribute('aria-label'),
          })
        })()
        """
        let prepared = script.replacingOccurrences(of: "__FORCE__", with: forceOverflowSelector)
        evaluate(prepared) { [weak self] value in
            guard let self else { return }
            self.result["forced"] = self.decode(value)
            // The page measures its own overflow, so the contract follows a
            // moment later.
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(700)) { self.beginKeys() }
        }
    }

    // The inventory: every scroll container of the page, and whether the
    // keyboard can reach it.
    func beginAudit() {
        let scopeExpression = auditScope.isEmpty ? "document" : "document.querySelector(" + jsonLiteral(auditScope) + ")"
        let prepared = auditScript.replacingOccurrences(of: "__SCOPE__", with: scopeExpression)
        evaluate(prepared) { [weak self] value in
            guard let self else { return }
            let data = self.decode(value)
            self.auditContainers = (data["containers"] as? [[String: Any]]) ?? []
            if (data["missingScope"] as? Bool) == true {
                self.result["auditError"] = "the scope is not on the page: " + auditScope
                self.finish()
                return
            }
            self.auditStops = []
            self.auditReached = []
            self.auditEntered = []
            // The focus is released first, so the order that follows is the
            // order the Tab key produces.
            evaluate("(() => { const el = document.activeElement; if (el && el !== document.body && typeof el.blur === 'function') el.blur(); return true })()") { [weak self] _ in
                guard let self else { return }
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(80)) {
                    self.runAuditWalk(index: 0, firstKey: nil)
                }
            }
        }
    }

    func runAuditWalk(index: Int, firstKey: String?) {
        guard index < tabPresses else {
            self.auditTruncated = true
            self.finishAudit()
            return
        }
        sendKey(character: "\t", keyCode: 48)
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(60)) { [weak self] in
            guard let self else { return }
            self.evaluate(auditFocusScript) { value in
                let stop = self.decode(value)
                let key = stop["key"] as? String ?? "none"
                let marked = stop["marked"] as? String
                self.auditStops.append([
                    "key": key,
                    "marked": marked ?? NSNull(),
                    "cls": stop["cls"] as? String ?? "",
                    "tag": stop["tag"] as? String ?? "",
                    "label": stop["label"] as? String ?? "",
                ])
                if let marked, !self.auditReached.contains(marked) { self.auditReached.append(marked) }
                if let inside = stop["inside"] as? String, !self.auditEntered.contains(inside) {
                    self.auditEntered.append(inside)
                }
                if let firstKey, key == firstKey {
                    self.finishAudit()
                    return
                }
                self.runAuditWalk(index: index + 1, firstKey: firstKey ?? key)
            }
        }
    }

    func finishAudit() {
        var rows: [[String: Any]] = []
        for container in auditContainers {
            var row = container
            let index = container["index"] as? Int ?? 0
            let reached = auditReached.contains(String(index))
            let descendants = container["focusableDescendants"] as? Int ?? 0
            let controllers = container["focusableControllers"] as? Int ?? 0
            let entered = self.auditEntered.contains(String(index))
            let mechanism: String
            if reached { mechanism = "tab-stop" }
            else if entered { mechanism = "tab-stop-child" }
            else if controllers > 0 { mechanism = "aria-controller" }
            else { mechanism = "none" }
            row["enteredByTheWalk"] = entered
            row["domFocusableDescendants"] = descendants
            row["inTabOrder"] = reached
            row["mechanism"] = mechanism
            row["keyboardReachable"] = mechanism != "none"
            rows.append(row)
        }
        let problems = rows.filter { ($0["scrollable"] as? Bool) == true && ($0["keyboardReachable"] as? Bool) == false }
        result["audit"] = [
            "containers": rows,
            "problems": problems,
            "stops": auditStops,
            "walkTruncated": auditTruncated,
        ]
        evaluate("(() => { document.querySelectorAll('[data-lv-scroll-audit]').forEach(el => el.removeAttribute('data-lv-scroll-audit')); return true })()") { [weak self] _ in
            self?.finish()
        }
    }

    func beginKeys() {
        if auditMode {
            self.beginAudit()
            return
        }
        let afterWiden = """
        (() => {
          const wrap = document.querySelector('__PANE__')
          const table = document.querySelector('.lr-md-table')
          return JSON.stringify({
            tableWidth: table ? Math.round(table.getBoundingClientRect().width) : null,
            tableInlineStyle: table ? table.getAttribute('style') : null,
            widenCount: window.__libravionWidenCount || 0,
            tableCount: document.querySelectorAll('.lr-md-table').length,
            wrapScrollWidth: wrap ? wrap.scrollWidth : null,
            wrapClientWidth: wrap ? wrap.clientWidth : null,
            wrapTabIndex: wrap ? wrap.tabIndex : null,
            wrapLabel: wrap ? wrap.getAttribute('aria-label') : null,
          })
        })()
        """
        evaluate(afterWiden) { [weak self] value in
            guard let self else { return }
            self.result["afterWiden"] = self.decode(value)
            self.beginKeysNow()
        }
    }

    func beginKeysNow() {
        evaluate(installLogger) { [weak self] _ in
            guard let self else { return }
            evaluate(focusPaneScript) { value in
                let data = self.decode(value)
                self.result["focusTarget"] = data
                self.runKey(index: 0)
            }
        }
    }

    func runKey(index: Int) {
        guard index < arrowKeys.count else {
            let moved = arrowReadings.contains { entry in
                let trace = entry["trace"] as? [[Double]] ?? []
                guard let first = trace.first, let last = trace.last else { return false }
                return last[0] != first[0] || last[1] != first[1]
            }
            result["arrowMoved"] = moved
            runTabWalk(index: 0)
            return
        }
        let key = arrowKeys[index]
        // The pane is put back to the same place, so every key starts from
        // the same position.
        evaluate(focusPaneScript) { [weak self] value in
            guard let self else { return }
            self.currentBefore = self.decode(value)
            self.arrowTrace = []
            self.pressAndRead(index: 0, key: key)
        }
    }

    // The position is read after every single press, so the trace says how
    // much one key moves the conversation.
    func pressAndRead(index: Int, key: (name: String, characters: String, keyCode: UInt16)) {
        if index >= arrowPresses {
            finishKey(key: key)
            return
        }
        sendKey(character: key.characters, keyCode: key.keyCode)
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(140)) { [weak self] in
            guard let self else { return }
            evaluate(scrollScript) { value in
                let data = self.decode(value)
                // The trace holds both axes: a code block scrolls sideways,
                // the conversation scrolls down.
                self.arrowTrace.append([data["scrollTop"] as? Double ?? 0, data["scrollLeft"] as? Double ?? 0])
                self.pressAndRead(index: index + 1, key: key)
            }
        }
    }

    func finishKey(key: (name: String, characters: String, keyCode: UInt16)) {
        evaluate(keysScript) { [weak self] value in
            guard let self else { return }
            let log = (value as? String) ?? "[]"
            let trace = self.arrowTrace
            let before = self.currentBefore
            let last = trace.last ?? [0.0, 0.0]
            let after: [String: Any] = ["scrollTop": last[0], "scrollLeft": last[1]]
            self.arrowReadings.append([
                "key": key.name,
                "before": before,
                "after": after,
                "trace": trace,
                "keys": log,
            ])
            self.runKey(index: self.arrowKeys.firstIndex(where: { $0.name == key.name })! + 1)
        }
    }

    // The Tab walk: where does the focus actually stop?
    func runTabWalk(index: Int) {
        guard index < tabPresses else {
            finish()
            return
        }
        if index == 0 && releaseFocus == "true" {
            evaluate("(() => { const el = document.activeElement; if (el && el !== document.body && typeof el.blur === 'function') el.blur(); return true })()") { [weak self] _ in
                guard let self else { return }
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(60)) { self.pressTabOnce() }
            }
            return
        }
        self.pressTabOnce()
    }

    func pressTabOnce() {
        sendKey(character: "\t", keyCode: 48)
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(60)) { [weak self] in
            guard let self else { return }
            self.evaluate(focusScript) { value in
                let stop = (value as? String) ?? "none"
                self.tabStops.append(stop)
                if self.tabStops.count > 1 && self.tabStops[self.tabStops.count - 1] == self.tabStops[0] {
                    self.finish()
                    return
                }
                self.runTabWalk(index: self.tabStops.count)
            }
        }
    }

    func sendKey(character: String, keyCode: UInt16) {
        guard let window = window else { return }
        let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [],
                                     timestamp: ProcessInfo.processInfo.systemUptime,
                                     windowNumber: window.windowNumber, context: nil,
                                     characters: character, charactersIgnoringModifiers: character,
                                     isARepeat: false, keyCode: keyCode)
        guard let event else { return }
        window.sendEvent(event)
        let up = NSEvent.keyEvent(with: .keyUp, location: .zero, modifierFlags: [],
                                  timestamp: ProcessInfo.processInfo.systemUptime,
                                  windowNumber: window.windowNumber, context: nil,
                                  characters: character, charactersIgnoringModifiers: character,
                                  isARepeat: false, keyCode: keyCode)
        if let up { window.sendEvent(up) }
    }

    func finish() {
        evaluate(panesScript) { [weak self] value in
            guard let self else { return }
            let panes = self.decode(value)
            let payload: [String: Any] = [
                "schema": "libravion.webkit-keyboard.v1",
                "engine": "WKWebView (the engine the macOS app ships with)",
                "url": self.url.absoluteString,
                "mode": ruleMode ? "engine-rule" : "app",
                "surface": self.result["surface"] as? [String: Any] ?? ["expected": "", "mounted": false],
                "focusTarget": self.result["focusTarget"] as? [String: Any] ?? [:],
                "panes": panes,
                "audit": self.result["audit"] as? [String: Any] ?? [:],
                "auditError": self.result["auditError"] as? String ?? "",
                "dialogs": panes["dialogs"] as? [String: Any] ?? [:],
                "widened": self.result["widened"] as? [String: Any] ?? [:],
                "forced": self.result["forced"] as? [String: Any] ?? [:],
                "afterWiden": self.result["afterWiden"] as? [String: Any] ?? [:],
                "arrowMoved": self.result["arrowMoved"] as? Bool ?? false,
                "arrowKeys": self.arrowReadings,
                "panel": [
                    "mode": panelMode,
                    "trigger": panelTrigger,
                    "panel": panelPanel,
                    "opened": self.result["panelOpened"] as? [String: Any] ?? [:],
                    "afterTab": self.result["panelAfterTab"] as? [String: Any] ?? [:],
                    "afterArrow": self.result["panelAfterArrow"] as? [String: Any] ?? [:],
                    "afterEscape": self.result["panelAfterEscape"] as? [String: Any] ?? [:],
                    "walk": self.result["panelWalk"] as? [String: Any] ?? [:],
                ],
                "tabPresses": self.tabStops.count,
                "tabStops": self.tabStops,
                "panesReached": Array(Set(self.tabStops.compactMap { stop in
                    stop.hasPrefix("PANE:") ? String(stop.dropFirst(5)) : nil
                })).sorted(),
            ]
            let json = (try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted, .sortedKeys])) ?? Data()
            if !self.outPath.isEmpty {
                try? json.write(to: URL(fileURLWithPath: self.outPath))
            }
            print(String(data: json, encoding: .utf8) ?? "{}")
            exit(0)
        }
    }
}



let app = NSApplication.shared
app.setActivationPolicy(.accessory)

let run = Run(url: url, outPath: outPath, width: width, height: height)
let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: height),
                      styleMask: [.borderless], backing: .buffered, defer: false)
window.contentView = run.webView
run.window = window
// The window has to be on screen and key: an off screen window stops the page
// from running requestAnimationFrame, and only the key window receives the key
// events the walk sends. It stays fully transparent, so the user sees nothing.
let screenFrame = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: width, height: height)
window.setFrameOrigin(NSPoint(x: screenFrame.minX, y: screenFrame.minY))
window.alphaValue = 0
window.isOpaque = false
window.backgroundColor = .clear
window.orderFrontRegardless()
window.makeKey()
app.activate(ignoringOtherApps: true)
run.start()
app.run()
