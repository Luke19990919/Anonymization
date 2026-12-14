/// 分位數統計。空輸入時各值為 NaN（JSONEncoder 會用 nonConformingFloatEncodingStrategy 處理）。
public struct Summary: Encodable, Equatable {
    public let count: Int
    public let min: Double
    public let p50: Double
    public let p95: Double
    public let p99: Double
    public let max: Double
    public let mean: Double

    public init(_ xs: [Double]) {
        let s = xs.sorted()
        count = s.count
        func q(_ p: Double) -> Double {
            guard !s.isEmpty else { return .nan }
            let idx = Int((p * Double(s.count - 1)).rounded(.up))
            return s[Swift.min(idx, s.count - 1)]
        }
        min = s.first ?? .nan
        p50 = q(0.50)
        p95 = q(0.95)
        p99 = q(0.99)
        max = s.last ?? .nan
        mean = s.isEmpty ? .nan : s.reduce(0, +) / Double(s.count)
    }
}
