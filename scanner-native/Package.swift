// swift-tools-version: 5.9
import PackageDescription

// The native scanner. InkwellScanCore: recognition, no UI, also builds on a Mac (tests and benchmark run there).
// inkscan: the benchmark over a folder of photos. The Capacitor plugin (Sources/InkwellScannerPlugin) is added to the
// app target only behind INKWELL_PLUGIN=1, so the core needs no third-party package.
import Foundation
let plugin = ProcessInfo.processInfo.environment["INKWELL_PLUGIN"] == "1"
let package = Package(
    name: "InkwellScanner",
    platforms: [.iOS(.v15), .macOS(.v13)],
    products: [.library(name: "InkwellScanCore", targets: ["InkwellScanCore"])] + (plugin ? [.library(name: "InkwellScannerPlugin", targets: ["InkwellScannerPlugin"])] : []),
    dependencies: plugin ? [.package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", exact: "8.6.2")] : [],
    targets: [
        .target(name: "InkwellScanCore"),
        .executableTarget(name: "inkscan", dependencies: ["InkwellScanCore"]),
        .testTarget(name: "InkwellScanCoreTests", dependencies: ["InkwellScanCore"], resources: [.copy("Fixtures")]),
    ] + (plugin ? [.target(name: "InkwellScannerPlugin", dependencies: ["InkwellScanCore", .product(name: "Capacitor", package: "capacitor-swift-pm"), .product(name: "Cordova", package: "capacitor-swift-pm")])] : [])
)
