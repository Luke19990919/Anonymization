/// 擷取延遲的記錄規則：回呼抵達時間 − `SCStreamFrameInfo.displayTime`（兩者都是 mach_absolute_time ticks）。
///
/// 第 1 輪量測（2026-12-14）只在 `displayTime ≤ 抵達時間` 時記錄，結果約 9 成影格被丟掉，樣本有選樣偏差。
/// 現在的規則：
///   - 每個 complete 影格只要有 displayTime，就記錄**有正負號**的差值，不論正負；
///   - 差值 < 0（影格在預定顯示時間之前送達）另外計數；差值 = 0 不算負；
///   - 沒有 displayTime 的影格不產生樣本，只計入 missing。
/// 所以 `samples.count + missingCount` 等於呼叫 `record` 的次數。
public struct DisplayLatencyRecorder {
    /// 有正負號的差值（ticks）。正值表示回呼在 displayTime 之後抵達。
    public private(set) var signedTicks: [Int64] = []
    public private(set) var negativeCount = 0
    public private(set) var missingCount = 0

    public init() {}

    public mutating func record(displayTime: UInt64?, arrival: UInt64) {
        guard let display = displayTime else {
            missingCount += 1
            return
        }
        // 兩個 UInt64 直接相減，負值會 trap；用 wrapping 相減再以二補數解讀。
        // 只要真正的差值落在 Int64 範圍內（約 ±292 年的 ns），結果就正確。
        let d = Int64(bitPattern: arrival &- display)
        if d < 0 { negativeCount += 1 }
        signedTicks.append(d)
    }

    /// 以 mach timebase（numer/denom）把 ticks 換成毫秒，保留正負號。
    public func signedMs(numer: UInt32, denom: UInt32) -> [Double] {
        let scale = Double(numer) / Double(denom) / 1_000_000
        return signedTicks.map { Double($0) * scale }
    }

    public mutating func reset() {
        signedTicks.removeAll(keepingCapacity: false)
        negativeCount = 0
        missingCount = 0
    }
}
