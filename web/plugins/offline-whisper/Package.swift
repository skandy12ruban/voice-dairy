// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "OfflineWhisper",
    platforms: [.iOS(.v16)],
    products: [
        .library(name: "OfflineWhisper", targets: ["OfflineWhisperPlugin"])
    ],
    dependencies: [
        // Same depth under web/ whether reached as plugins/offline-whisper or node_modules/offline-whisper.
        .package(name: "capacitor-ios", path: "../../ios/App/CapApp-SPM/symlinks/capacitor-ios")
    ],
    targets: [
        // whisper.cpp's official build (b5907 = v1.9.6): Metal on device, ~7.6 MB in the app.
        .binaryTarget(
            name: "whisper",
            url: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-b5907-xcframework.zip",
            checksum: "2482ad38f3c8f25a0521d284c9ad3e5838aaa812f57c936f32624b9b7b1bc36c"),
        .target(
            name: "OfflineWhisperPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-ios"),
                "whisper"
            ],
            path: "ios/Sources/OfflineWhisperPlugin")
    ]
)
