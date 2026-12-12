// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "BiometricUnlock",
    platforms: [.iOS(.v16)],
    products: [
        .library(name: "BiometricUnlock", targets: ["BiometricUnlockPlugin"])
    ],
    dependencies: [
        .package(name: "capacitor-ios", path: "../../ios/App/CapApp-SPM/symlinks/capacitor-ios")
    ],
    targets: [
        .target(
            name: "BiometricUnlockPlugin",
            dependencies: [.product(name: "Capacitor", package: "capacitor-ios")],
            path: "ios/Sources/BiometricUnlockPlugin")
    ]
)
