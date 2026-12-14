import Testing
@testable import ProbeCore

@Suite struct DisplayLatencyRecorderTests {
    @Test func positiveDifferenceIsRecorded() {
        var r = DisplayLatencyRecorder()
        r.record(displayTime: 1_000, arrival: 1_250)
        #expect(r.signedTicks == [250])
        #expect(r.negativeCount == 0)
        #expect(r.missingCount == 0)
    }

    /// 第 1 輪的偏差來源：displayTime 晚於抵達時間的影格被丟掉。現在必須記錄，而且算成負的。
    @Test func negativeDifferenceIsRecordedAndCounted() {
        var r = DisplayLatencyRecorder()
        r.record(displayTime: 5_000, arrival: 4_000)
        #expect(r.signedTicks == [-1_000])
        #expect(r.negativeCount == 1)
    }

    @Test func zeroIsNotNegative() {
        var r = DisplayLatencyRecorder()
        r.record(displayTime: 7, arrival: 7)
        #expect(r.signedTicks == [0])
        #expect(r.negativeCount == 0)
    }

    @Test func missingDisplayTimeProducesNoSample() {
        var r = DisplayLatencyRecorder()
        r.record(displayTime: nil, arrival: 123)
        #expect(r.signedTicks.isEmpty)
        #expect(r.missingCount == 1)
        #expect(r.negativeCount == 0)
    }

    /// 接近 UInt64 上限的時間戳也不能 trap，差值要正確。
    @Test func extremeTimestampsDoNotTrap() {
        var r = DisplayLatencyRecorder()
        r.record(displayTime: UInt64.max, arrival: UInt64.max - 3)
        r.record(displayTime: UInt64.max - 3, arrival: UInt64.max)
        r.record(displayTime: 0, arrival: 9)
        #expect(r.signedTicks == [-3, 3, 9])
        #expect(r.negativeCount == 1)
    }

    /// 每次 record 都恰好落在 samples 或 missing 其中一邊：不會有影格被默默丟掉。
    @Test func everyFrameIsAccountedFor() {
        var r = DisplayLatencyRecorder()
        var expectedNeg = 0, expectedMissing = 0
        for i in 0..<1_000 {
            let arrival = UInt64(1_000_000 + i * 33_333)
            switch i % 3 {
            case 0: r.record(displayTime: nil, arrival: arrival); expectedMissing += 1
            case 1: r.record(displayTime: arrival + UInt64(i), arrival: arrival); if i > 0 { expectedNeg += 1 }
            default: r.record(displayTime: arrival - UInt64(i), arrival: arrival)
            }
        }
        #expect(r.signedTicks.count + r.missingCount == 1_000)
        #expect(r.missingCount == expectedMissing)
        #expect(r.negativeCount == expectedNeg)
        #expect(r.negativeCount == r.signedTicks.filter { $0 < 0 }.count)
    }

    @Test func conversionKeepsSign() throws {
        var r = DisplayLatencyRecorder()
        r.record(displayTime: 3_000_000, arrival: 1_000_000)
        r.record(displayTime: 1_000_000, arrival: 2_500_000)
        // timebase 125/3（Apple silicon 常見值）：1 tick = 41.666… ns
        let ms = r.signedMs(numer: 125, denom: 3)
        try #require(ms.count == 2)
        #expect(abs(ms[0] - (-2_000_000.0 * 125 / 3 / 1_000_000)) < 1e-9)
        #expect(abs(ms[1] - (1_500_000.0 * 125 / 3 / 1_000_000)) < 1e-9)
        // timebase 1/1：ticks 就是 ns
        #expect(r.signedMs(numer: 1, denom: 1) == [-2.0, 1.5])
    }

    @Test func resetClearsEverything() {
        var r = DisplayLatencyRecorder()
        r.record(displayTime: 2, arrival: 1)
        r.record(displayTime: nil, arrival: 1)
        r.reset()
        #expect(r.signedTicks.isEmpty && r.negativeCount == 0 && r.missingCount == 0)
    }

    @Test func summaryIncludesMinForSignedData() {
        let s = Summary([-2, -1, 0, 5])
        #expect(s.min == -2)
        #expect(s.max == 5)
        #expect(s.count == 4)
    }
}
