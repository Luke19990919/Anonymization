// ScreenCaptureKit 擷取基準原型（架構 §13 第 1 階段）。
//
// 只量測：擷取延遲、每幀處理耗時（隔離複製＋逐 tile 完整像素比對）、影格間隔與記憶體。
// 隱私約束：
//   - 不把任何影格寫入磁碟：沒有檔案輸出、不建立 CGImage／影片、不 dump；只在 stdout 印統計數字 JSON。
//   - 影格只存在記憶體；結束時把自有緩衝清零後釋放。
//   - 沒有螢幕錄製權限時直接結束，不嘗試繞過。只有加上 --request-permission 時才呼叫系統授權對話框，
//     由使用者自己決定是否授權。
//   - 動畫視窗（--animate，預設開啟）只畫合成色塊，用來讓畫面持續變動以取得穩定影格率。

import AppKit
import CoreMedia
import CoreVideo
import Foundation
import ScreenCaptureKit

// MARK: - 參數

struct Options {
    var modes: [String] = ["1080p", "retina"]
    var seconds: Double = 15
    var fps: Int32 = 30
    var tile: Int = 64
    var animate = true
    var requestPermission = false
    var queueDepth = 6
}

func parseOptions() -> Options {
    var o = Options()
    var it = CommandLine.arguments.dropFirst().makeIterator()
    while let a = it.next() {
        switch a {
        case "--mode": if let v = it.next() { o.modes = v == "both" ? ["1080p", "retina"] : [v] }
        case "--seconds": if let v = it.next(), let d = Double(v) { o.seconds = d }
        case "--fps": if let v = it.next(), let d = Int32(v) { o.fps = d }
        case "--tile": if let v = it.next(), let d = Int(v) { o.tile = d }
        case "--queue-depth": if let v = it.next(), let d = Int(v) { o.queueDepth = d }
        case "--no-animate": o.animate = false
        case "--request-permission": o.requestPermission = true
        case "-h", "--help":
            print("""
            usage: capture-probe [--mode 1080p|retina|both] [--seconds N] [--fps N] [--tile PX]
                                 [--queue-depth N] [--no-animate] [--request-permission]
            Measures ScreenCaptureKit latency/processing/memory. Never writes frames to disk.
            """)
            exit(0)
        default:
            FileHandle.standardError.write("unknown argument: \(a)\n".data(using: .utf8)!)
            exit(64)
        }
    }
    return o
}

// MARK: - 時間與記憶體

let timebase: mach_timebase_info_data_t = {
    var tb = mach_timebase_info_data_t()
    mach_timebase_info(&tb)
    return tb
}()

@inline(__always) func machToMs(_ t: UInt64) -> Double {
    Double(t) * Double(timebase.numer) / Double(timebase.denom) / 1_000_000
}

func physFootprintBytes() -> UInt64 {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
    let kr = withUnsafeMutablePointer(to: &info) {
        $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
            task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
        }
    }
    return kr == KERN_SUCCESS ? info.phys_footprint : 0
}

// MARK: - 統計

struct Summary: Encodable {
    let count: Int
    let p50: Double
    let p95: Double
    let p99: Double
    let max: Double
    let mean: Double

    init(_ xs: [Double]) {
        let s = xs.sorted()
        count = s.count
        func q(_ p: Double) -> Double {
            guard !s.isEmpty else { return .nan }
            let idx = Int((p * Double(s.count - 1)).rounded(.up))
            return s[min(idx, s.count - 1)]
        }
        p50 = q(0.50)
        p95 = q(0.95)
        p99 = q(0.99)
        max = s.last ?? .nan
        mean = s.isEmpty ? .nan : s.reduce(0, +) / Double(s.count)
    }
}

struct ModeReport: Encodable {
    let mode: String
    let requestedWidth: Int
    let requestedHeight: Int
    let deliveredWidth: Int
    let deliveredHeight: Int
    let bytesPerRow: Int
    let pixelFormat: String
    let durationS: Double
    let framesComplete: Int
    let framesIdle: Int
    let framesOther: Int
    let effectiveFps: Double
    let captureLatencyMs: Summary   // 回呼抵達時間 − SCStreamFrameInfo.displayTime
    let frameIntervalMs: Summary    // 相鄰 complete 影格的抵達間隔
    let copyMs: Summary             // 鎖定 + 複製到獨立緩衝（模擬隔離輸出 surface）
    let tileCompareMs: Summary      // 與前一幀逐 tile 完整像素比對（L1 證據成本）
    let callbackTotalMs: Summary    // 回呼內總耗時
    let changedTileRatio: Summary
    let footprintStartMiB: Double
    let footprintPeakMiB: Double
    var footprintEndMiB: Double
}

// MARK: - 擷取輸出

final class Probe: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    let tile: Int
    private let lock = NSLock()

    // 由擷取佇列獨佔存取的狀態
    private var prev: UnsafeMutableRawPointer?
    private var cur: UnsafeMutableRawPointer?
    private var capacity = 0
    private var hasPrev = false
    private var lastArrival: UInt64 = 0

    private(set) var latency: [Double] = []
    private(set) var interval: [Double] = []
    private(set) var copy: [Double] = []
    private(set) var compare: [Double] = []
    private(set) var total: [Double] = []
    private(set) var changedRatio: [Double] = []
    private(set) var complete = 0
    private(set) var idle = 0
    private(set) var other = 0
    private(set) var width = 0
    private(set) var height = 0
    private(set) var bytesPerRow = 0
    private(set) var pixelFormat: OSType = 0
    private(set) var peakFootprint: UInt64 = 0
    private(set) var streamError: String?

    init(tile: Int) {
        self.tile = tile
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        lock.lock(); streamError = "\(error)"; lock.unlock()
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sb: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen else { return }
        let arrival = mach_absolute_time()

        guard
            let attachments = CMSampleBufferGetSampleAttachmentsArray(sb, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
            let info = attachments.first,
            let rawStatus = info[.status] as? Int,
            let status = SCFrameStatus(rawValue: rawStatus)
        else { other += 1; return }

        switch status {
        case .complete: break
        case .idle: idle += 1; return
        default: other += 1; return
        }
        guard let pb = CMSampleBufferGetImageBuffer(sb) else { other += 1; return }
        complete += 1

        if let display = info[.displayTime] as? UInt64, display <= arrival {
            latency.append(machToMs(arrival - display))
        }
        if lastArrival != 0 { interval.append(machToMs(arrival - lastArrival)) }
        lastArrival = arrival

        CVPixelBufferLockBaseAddress(pb, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
        let w = CVPixelBufferGetWidth(pb)
        let h = CVPixelBufferGetHeight(pb)
        let bpr = CVPixelBufferGetBytesPerRow(pb)
        width = w; height = h; bytesPerRow = bpr
        pixelFormat = CVPixelBufferGetPixelFormatType(pb)
        guard let base = CVPixelBufferGetBaseAddress(pb) else { return }
        let rowBytes = w * 4
        let need = rowBytes * h
        if need != capacity { reallocate(need) }
        guard let dst = cur else { return }

        // 1) 複製到自有的獨立緩衝（逐列，去除 padding）
        let t0 = mach_absolute_time()
        for y in 0..<h {
            memcpy(dst + y * rowBytes, base + y * bpr, rowBytes)
        }
        let t1 = mach_absolute_time()

        // 2) 與前一幀逐 tile 完整像素比對（memcmp，無容忍值）
        var changed = 0, tiles = 0
        if hasPrev, let p = prev {
            let cols = (w + tile - 1) / tile
            let rows = (h + tile - 1) / tile
            tiles = cols * rows
            for ty in 0..<rows {
                let y0 = ty * tile, y1 = min(h, y0 + tile)
                for tx in 0..<cols {
                    let x0 = tx * tile * 4, x1 = min(w, (tx + 1) * tile) * 4
                    var same = true
                    var y = y0
                    while same && y < y1 {
                        let off = y * rowBytes + x0
                        if memcmp(p + off, dst + off, x1 - x0) != 0 { same = false }
                        y += 1
                    }
                    if !same { changed += 1 }
                }
            }
        }
        let t2 = mach_absolute_time()

        swap(&prev, &cur)
        hasPrev = true

        copy.append(machToMs(t1 - t0))
        if tiles > 0 {
            compare.append(machToMs(t2 - t1))
            changedRatio.append(Double(changed) / Double(tiles))
        }
        total.append(machToMs(mach_absolute_time() - arrival))
        if complete % 15 == 0 { peakFootprint = max(peakFootprint, physFootprintBytes()) }
    }

    private func reallocate(_ bytes: Int) {
        wipeAndFree()
        prev = UnsafeMutableRawPointer.allocate(byteCount: bytes, alignment: 64)
        cur = UnsafeMutableRawPointer.allocate(byteCount: bytes, alignment: 64)
        capacity = bytes
        hasPrev = false
    }

    /// 結束時清零自有緩衝再釋放（盡力而為；見架構 §4.2 的保證邊界）。
    func wipeAndFree() {
        for p in [prev, cur] {
            if let p { memset(p, 0, capacity); p.deallocate() }
        }
        prev = nil; cur = nil; capacity = 0; hasPrev = false
    }
}

// MARK: - 合成動畫視窗

@MainActor
final class Animator {
    private var window: NSWindow?
    private var timer: Timer?
    private var tick = 0

    func start() {
        let frame = NSRect(x: 40, y: 40, width: 240, height: 240)
        let w = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
        w.level = .floating
        w.isOpaque = true
        w.ignoresMouseEvents = true
        w.contentView?.wantsLayer = true
        w.orderFrontRegardless()
        window = w
        timer = Timer.scheduledTimer(withTimeInterval: 1.0 / 60.0, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.step() }
        }
    }

    private func step() {
        tick += 1
        let hue = CGFloat(tick % 120) / 120
        window?.contentView?.layer?.backgroundColor = NSColor(hue: hue, saturation: 0.8, brightness: 0.9, alpha: 1).cgColor
    }

    func stop() {
        timer?.invalidate()
        window?.orderOut(nil)
        window = nil
    }
}

// MARK: - 主流程

func fail(_ code: String, _ message: String, exitCode: Int32) -> Never {
    let obj: [String: String] = ["error": code, "message": message]
    if let d = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted, .sortedKeys]),
       let s = String(data: d, encoding: .utf8) { print(s) }
    exit(exitCode)
}

@MainActor
func runMode(_ mode: String, opts: Options, display: SCDisplay) async throws -> ModeReport {
    let did = display.displayID
    let nativeW = CGDisplayCopyDisplayMode(did)?.pixelWidth ?? display.width * 2
    let nativeH = CGDisplayCopyDisplayMode(did)?.pixelHeight ?? display.height * 2
    let (w, h) = mode == "1080p" ? (1920, 1080) : (nativeW, nativeH)

    let cfg = SCStreamConfiguration()
    cfg.width = w
    cfg.height = h
    cfg.minimumFrameInterval = CMTime(value: 1, timescale: opts.fps)
    cfg.pixelFormat = kCVPixelFormatType_32BGRA
    cfg.queueDepth = opts.queueDepth
    cfg.showsCursor = true
    cfg.capturesAudio = false

    let filter = SCContentFilter(display: display, excludingWindows: [])
    let probe = Probe(tile: opts.tile)
    let queue = DispatchQueue(label: "capture-probe.frames", qos: .userInteractive)
    let stream = SCStream(filter: filter, configuration: cfg, delegate: probe)
    try stream.addStreamOutput(probe, type: .screen, sampleHandlerQueue: queue)

    let startFoot = physFootprintBytes()
    let t0 = Date()
    try await stream.startCapture()
    try await Task.sleep(nanoseconds: UInt64(opts.seconds * 1_000_000_000))
    try await stream.stopCapture()
    let dur = Date().timeIntervalSince(t0)

    // 等擷取佇列清空後再讀統計與清零
    let report: ModeReport = queue.sync {
        let peak = max(probe.peakFootprint, physFootprintBytes())
        let fmt = probe.pixelFormat
        let fourcc = String(bytes: [24, 16, 8, 0].map { UInt8((fmt >> $0) & 0xff) }, encoding: .ascii) ?? "\(fmt)"
        let r = ModeReport(
            mode: mode, requestedWidth: w, requestedHeight: h,
            deliveredWidth: probe.width, deliveredHeight: probe.height, bytesPerRow: probe.bytesPerRow,
            pixelFormat: fourcc, durationS: dur,
            framesComplete: probe.complete, framesIdle: probe.idle, framesOther: probe.other,
            effectiveFps: Double(probe.complete) / dur,
            captureLatencyMs: Summary(probe.latency), frameIntervalMs: Summary(probe.interval),
            copyMs: Summary(probe.copy), tileCompareMs: Summary(probe.compare),
            callbackTotalMs: Summary(probe.total), changedTileRatio: Summary(probe.changedRatio),
            footprintStartMiB: Double(startFoot) / 1_048_576, footprintPeakMiB: Double(peak) / 1_048_576,
            footprintEndMiB: 0
        )
        probe.wipeAndFree()
        return r
    }
    if let err = probe.streamError { fail("STREAM_STOPPED", err, exitCode: 3) }
    var final = report
    final.footprintEndMiB = Double(physFootprintBytes()) / 1_048_576
    return final
}

struct Report: Encodable {
    let tool = "capture-probe"
    let os: String
    let machine: String
    let display: [String: Int]
    let options: [String: String]
    let framesWrittenToDisk = 0
    let modes: [ModeReport]
}

func sysctlString(_ name: String) -> String {
    var size = 0
    sysctlbyname(name, nil, &size, nil, 0)
    var buf = [CChar](repeating: 0, count: size)
    sysctlbyname(name, &buf, &size, nil, 0)
    return String(cString: buf)
}

let opts = parseOptions()

guard CGPreflightScreenCaptureAccess() else {
    if opts.requestPermission {
        _ = CGRequestScreenCaptureAccess()
        fail("PERMISSION_REQUESTED",
             "已請系統顯示螢幕錄製授權。請由使用者在「系統設定 › 隱私權與安全性 › 螢幕與系統錄音」允許後，重新啟動終端機再執行。",
             exitCode: 2)
    }
    fail("SCREEN_RECORDING_NOT_PERMITTED",
         "沒有螢幕錄製權限。請由使用者在「系統設定 › 隱私權與安全性 › 螢幕與系統錄音」允許執行本程式的終端機（或加上 --request-permission 讓系統詢問），之後重新啟動終端機。本程式不會繞過此權限。",
         exitCode: 2)
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)

Task { @MainActor in
    do {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let display = content.displays.first(where: { $0.displayID == CGMainDisplayID() }) ?? content.displays.first
        else { fail("NO_DISPLAY", "找不到可擷取的顯示器", exitCode: 4) }

        let animator = Animator()
        if opts.animate { animator.start() }
        try await Task.sleep(nanoseconds: 500_000_000)

        var modes: [ModeReport] = []
        for m in opts.modes {
            modes.append(try await runMode(m, opts: opts, display: display))
        }
        animator.stop()

        let mode = CGDisplayCopyDisplayMode(display.displayID)
        let report = Report(
            os: ProcessInfo.processInfo.operatingSystemVersionString,
            machine: sysctlString("machdep.cpu.brand_string"),
            display: [
                "pointsWidth": display.width, "pointsHeight": display.height,
                "pixelWidth": mode?.pixelWidth ?? 0, "pixelHeight": mode?.pixelHeight ?? 0,
            ],
            options: [
                "seconds": "\(opts.seconds)", "fps": "\(opts.fps)", "tile": "\(opts.tile)",
                "queueDepth": "\(opts.queueDepth)", "animate": "\(opts.animate)",
            ],
            modes: modes
        )
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted, .sortedKeys]
        enc.nonConformingFloatEncodingStrategy = .convertToString(positiveInfinity: "inf", negativeInfinity: "-inf", nan: "nan")
        print(String(data: try enc.encode(report), encoding: .utf8) ?? "{}")
        exit(0)
    } catch {
        fail("CAPTURE_FAILED", "\(error)", exitCode: 5)
    }
}
app.run()
