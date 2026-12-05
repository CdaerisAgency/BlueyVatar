// swift-tools-version:5.7
import PackageDescription

let package = Package(
    name: "BlueyVatar",
    platforms: [
        .iOS(.v13),
        .macOS(.v10_15),
        .tvOS(.v13),
        .watchOS(.v6),
    ],
    products: [
        .library(name: "BlueyVatar", targets: ["BlueyVatar"]),
    ],
    targets: [
        .target(name: "BlueyVatar"),
        .testTarget(name: "BlueyVatarTests", dependencies: ["BlueyVatar"]),
    ]
)
