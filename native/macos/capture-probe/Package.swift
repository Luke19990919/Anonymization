// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "capture-probe",
    platforms: [.macOS(.v14)],
    targets: [
        // 純邏輯（統計、延遲記錄規則），不碰 ScreenCaptureKit，可以單元測試。
        .target(
            name: "ProbeCore",
            path: "Sources/ProbeCore"
        ),
        .executableTarget(
            name: "CaptureProbe",
            dependencies: ["ProbeCore"],
            path: "Sources/CaptureProbe"
        ),
        .testTarget(
            name: "ProbeCoreTests",
            dependencies: ["ProbeCore"],
            path: "Tests/ProbeCoreTests"
        ),
    ],
    swiftLanguageModes: [.v5]
)
