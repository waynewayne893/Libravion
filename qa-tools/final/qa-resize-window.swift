import Cocoa
import ApplicationServices

guard CommandLine.arguments.count >= 4,
      let pid = Int32(CommandLine.arguments[1]),
      let width = Double(CommandLine.arguments[2]),
      let height = Double(CommandLine.arguments[3]) else {
    fputs("usage: qa-resize-window.swift <pid> <width> <height>\n", stderr)
    exit(2)
}

let app = AXUIElementCreateApplication(pid)
var windowsRef: CFTypeRef?
let copy = AXUIElementCopyAttributeValue(app, kAXWindowsAttribute as CFString, &windowsRef)
guard copy == .success, let windows = windowsRef as? [AXUIElement], let window = windows.first else {
    fputs("AX windows unavailable: \(copy.rawValue) trusted=\(AXIsProcessTrusted())\n", stderr)
    exit(3)
}
var size = CGSize(width: width, height: height)
let sizeValue = AXValueCreate(.cgSize, &size)!
let setSize = AXUIElementSetAttributeValue(window, kAXSizeAttribute as CFString, sizeValue)
var pos = CGPoint(x: 0, y: 33)
let posValue = AXValueCreate(.cgPoint, &pos)!
let setPos = AXUIElementSetAttributeValue(window, kAXPositionAttribute as CFString, posValue)
print("setSize=\(setSize.rawValue) setPos=\(setPos.rawValue) trusted=\(AXIsProcessTrusted())")
exit(setSize == .success ? 0 : 4)
