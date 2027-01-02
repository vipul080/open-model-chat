// Draws the app icon. Usage: icon out.iconset
import AppKit
let out = CommandLine.arguments[1]
try! FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
func draw(_ px: Int) -> Data {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let c = NSGraphicsContext.current!.cgContext, s = CGFloat(px) / 1024, rgb = CGColorSpaceCreateDeviceRGB()
    c.scaleBy(x: s, y: s)
    func col(_ h: Int, _ a: CGFloat = 1) -> CGColor { CGColor(colorSpace: rgb, components: [CGFloat(h >> 16 & 255) / 255, CGFloat(h >> 8 & 255) / 255, CGFloat(h & 255) / 255, a])! }
    func grad(_ cs: [CGColor], _ at: [CGFloat]) -> CGGradient { CGGradient(colorsSpace: rgb, colors: cs as CFArray, locations: at)! }
    c.addPath(CGPath(roundedRect: CGRect(x: 100, y: 100, width: 824, height: 824), cornerWidth: 186, cornerHeight: 186, transform: nil)); c.clip()
    c.drawLinearGradient(grad([col(0x12303a), col(0x050b12)], [0, 1]), start: CGPoint(x: 300, y: 924), end: CGPoint(x: 700, y: 100), options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    let mid = CGPoint(x: 512, y: 512)
    c.drawRadialGradient(grad([col(0x22d3ee, 0.55), col(0x22d3ee, 0)], [0, 1]), startCenter: mid, startRadius: 200, endCenter: mid, endRadius: 430, options: [])
    c.saveGState(); c.addEllipse(in: CGRect(x: 262, y: 262, width: 500, height: 500)); c.clip()
    c.drawLinearGradient(grad([col(0x5eead4), col(0x0891b2), col(0x0b3b66)], [0, 0.5, 1]), start: CGPoint(x: 360, y: 762), end: CGPoint(x: 660, y: 262), options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    c.drawRadialGradient(grad([col(0x34d399, 0.9), col(0x34d399, 0)], [0, 1]), startCenter: CGPoint(x: 640, y: 380), startRadius: 0, endCenter: CGPoint(x: 640, y: 380), endRadius: 260, options: [])
    for (i, w) in [(0, 26.0), (1, 16.0), (2, 9.0)] {  // the swirl
        let y = 560 - CGFloat(i) * 84, p = CGMutablePath()
        p.move(to: CGPoint(x: 230, y: y - 60)); p.addCurve(to: CGPoint(x: 800, y: y + 70), control1: CGPoint(x: 420, y: y + 190), control2: CGPoint(x: 590, y: y - 190))
        c.addPath(p); c.setStrokeColor(col(0xecfeff, 0.5 - CGFloat(i) * 0.1)); c.setLineWidth(w); c.setLineCap(.round); c.strokePath()
    }
    c.drawRadialGradient(grad([col(0xffffff, 0.75), col(0xffffff, 0)], [0, 1]), startCenter: CGPoint(x: 420, y: 650), startRadius: 0, endCenter: CGPoint(x: 420, y: 650), endRadius: 150, options: [])
    c.restoreGState()
    NSGraphicsContext.current!.flushGraphics()
    return rep.representation(using: .png, properties: [:])!
}
for n in [16, 32, 128, 256, 512] {
    try! draw(n).write(to: URL(fileURLWithPath: "\(out)/icon_\(n)x\(n).png"))
    try! draw(n * 2).write(to: URL(fileURLWithPath: "\(out)/icon_\(n)x\(n)@2x.png"))
}
