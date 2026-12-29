// swift-tools-version: 5.9
import PackageDescription

// The native scanner. InkwellScanCore: recognition, no UI, also builds on a Mac (tests and the inkscan benchmark run
// there). InkwellScanner: the Capacitor plugin with its model, card index and limits; `cap sync ios` finds it through
// package.json. INKWELL_CORE=1 leaves the plugin out, so the core needs no third-party package (swift test on a Mac).
import Foundation
let plugin = ProcessInfo.processInfo.environment["INKWELL_CORE"] != "1"
let package = Package(
    name: "InkwellScanner",
    platforms: [.iOS(.v15), .macOS(.v13)],
    products: [.library(name: "InkwellScanCore", targets: ["InkwellScanCore"])] + (plugin ? [.library(name: "InkwellScanner", targets: ["InkwellScannerPlugin"])] : []),
    dependencies: plugin ? [.package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", exact: "8.6.2")] : [],
    targets: [
        .target(name: "InkwellScanCore"),
        .executableTarget(name: "inkscan", dependencies: ["InkwellScanCore"]),
        .testTarget(name: "InkwellScanCoreTests", dependencies: ["InkwellScanCore"], resources: [.copy("Fixtures")]),
    ] + (plugin ? [.target(name: "InkwellScannerPlugin", dependencies: ["InkwellScanCore", .product(name: "Capacitor", package: "capacitor-swift-pm"), .product(name: "Cordova", package: "capacitor-swift-pm")],
                           resources: [.process("Resources/InkwellCorners.mlpackage"), .copy("Resources/card-index.bin"), .copy("Resources/limits.json")])] : [])
)
