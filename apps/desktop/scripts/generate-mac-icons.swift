#!/usr/bin/env swift
import AppKit
import CoreGraphics
import Foundation

// The existing Fulcrum Interlock is redrawn as two properly closed, mirrored
// vector paths. No external artwork or font is required. Coordinate system:
// 1024-square canvas; outer silhouette inset 96px, clear interior padding.
let space = CGColorSpace(name: CGColorSpace.sRGB)!
func color(_ hex: UInt32, _ alpha: CGFloat = 1) -> CGColor {
    CGColor(srgbRed: CGFloat((hex >> 16) & 255) / 255,
            green: CGFloat((hex >> 8) & 255) / 255,
            blue: CGFloat(hex & 255) / 255, alpha: alpha)
}
func roundedPolygon(_ vertices: [CGPoint], radius: CGFloat) -> CGPath {
    let path = CGMutablePath()
    func toward(_ a: CGPoint, _ b: CGPoint) -> CGPoint {
        let l = hypot(b.x-a.x,b.y-a.y)
        let d = min(radius,l*0.25)/l
        return CGPoint(x:a.x+(b.x-a.x)*d,y:a.y+(b.y-a.y)*d)
    }
    for i in vertices.indices {
        let v=vertices[i], a=toward(v,vertices[(i+vertices.count-1)%vertices.count]), b=toward(v,vertices[(i+1)%vertices.count])
        if i == 0 { path.move(to:a) } else { path.addLine(to:a) }
        path.addQuadCurve(to:b,control:v)
    }
    path.closeSubpath(); return path
}
func gradient(_ ctx: CGContext, path: CGPath, top: UInt32, bottom: UInt32, y0: CGFloat, y1: CGFloat) {
    ctx.saveGState(); ctx.addPath(path); ctx.clip()
    let g=CGGradient(colorsSpace:space,colors:[color(top),color(bottom)] as CFArray,locations:[0,1])!
    ctx.drawLinearGradient(g,start:CGPoint(x:512,y:y0),end:CGPoint(x:512,y:y1),options:[.drawsBeforeStartLocation,.drawsAfterEndLocation]);ctx.restoreGState()
}
func makeIcon(dark: Bool, size: Int) -> CGImage {
    let ctx=CGContext(data:nil,width:size,height:size,bitsPerComponent:8,bytesPerRow:0,space:space,bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.scaleBy(x:CGFloat(size)/1024,y:CGFloat(size)/1024)
    ctx.translateBy(x:0,y:1024); ctx.scaleBy(x:1,y:-1)
    let tile=CGPath(roundedRect:CGRect(x:96,y:96,width:832,height:832),cornerWidth:188,cornerHeight:188,transform:nil)
    ctx.saveGState(); ctx.setShadow(offset:CGSize(width:0,height:14),blur:27,color:color(0x000000,dark ? 0.40 : 0.17));ctx.setFillColor(color(dark ? 0x141519 : 0xF5F6F8));ctx.addPath(tile);ctx.fillPath();ctx.restoreGState()
    gradient(ctx,path:tile,top:dark ? 0x27292F : 0xFFFFFF,bottom:dark ? 0x0B0C10 : 0xEDEFF3,y0:96,y1:928)
    ctx.setStrokeColor(color(dark ? 0xFFFFFF : 0xFFFFFF,dark ? 0.13 : 0.90));ctx.setLineWidth(2);ctx.addPath(tile);ctx.strokePath()
    // Preserve the proportions and diagonal negative space of the original SVG.
    let raw: [(CGFloat,CGFloat)] = [(0,82),(154,82),(154,253),(259,358),(297,358),(297,512),(0,512)]
    let factor:CGFloat=1.02, offset:CGFloat=(1024-512*factor)/2
    let left=roundedPolygon(raw.map{CGPoint(x:offset+$0.0*factor,y:offset+$0.1*factor)},radius:14)
    let right=roundedPolygon(raw.map{CGPoint(x:1024-(offset+$0.0*factor),y:1024-(offset+$0.1*factor))},radius:14)
    for (p,top,bottom) in [(left,dark ? UInt32(0x627BFF) : UInt32(0x4565E8),dark ? UInt32(0x3653D5) : UInt32(0x2643B7)),(right,dark ? UInt32(0xA294FF) : UInt32(0x7965F8),dark ? UInt32(0x684DE2) : UInt32(0x5540CA))] {
        ctx.saveGState();ctx.setShadow(offset:CGSize(width:0,height:9),blur:18,color:color(0x101D55,dark ? 0.37 : 0.18));ctx.addPath(p);ctx.setFillColor(color(bottom));ctx.fillPath();ctx.restoreGState()
        gradient(ctx,path:p,top:top,bottom:bottom,y0:offset,y1:1024-offset)
        ctx.addPath(p);ctx.setStrokeColor(color(0xFFFFFF,dark ? 0.17 : 0.25));ctx.setLineWidth(1.6);ctx.strokePath()
    }
    return ctx.makeImage()!
}
func write(_ image: CGImage, _ path: URL) throws {
    let png=NSBitmapImageRep(cgImage:image).representation(using:.png,properties:[:])!
    try png.write(to:path,options:.atomic)
}
let output=URL(fileURLWithPath:CommandLine.arguments[1],isDirectory:true)
try FileManager.default.createDirectory(at:output,withIntermediateDirectories:true)
for (name,dark) in [("icon-macos",false),("icon-macos-dark",true)] {
    try write(makeIcon(dark:dark,size:1024),output.appendingPathComponent(name+".png"))
    try write(makeIcon(dark:dark,size:512),output.appendingPathComponent(name+"@512.png"))
    try write(makeIcon(dark:dark,size:64),output.appendingPathComponent(name+"@64.png"))
}
