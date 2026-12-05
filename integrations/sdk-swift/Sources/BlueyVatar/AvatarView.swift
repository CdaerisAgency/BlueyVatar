#if canImport(SwiftUI)
import SwiftUI

/// Optional SwiftUI convenience view: a round avatar loaded with `AsyncImage`.
///
/// `points` is the size on screen. When `options.size` is not set, the view asks the server for
/// `points` times the display scale (capped at 2048) so the image stays sharp on Retina screens.
/// Invalid options show the placeholder instead of crashing.
@available(iOS 15.0, macOS 12.0, tvOS 15.0, watchOS 8.0, *)
public struct AvatarView: View {
    private let options: AvatarUrlOptions
    private let points: CGFloat

    @Environment(\.displayScale) private var displayScale

    public init(_ options: AvatarUrlOptions, points: CGFloat = 48) {
        self.options = options
        self.points = points
    }

    public var body: some View {
        AsyncImage(url: resolvedUrl) { phase in
            switch phase {
            case .success(let image):
                image.resizable().scaledToFill()
            default:
                Color.gray.opacity(0.2)
            }
        }
        .frame(width: points, height: points)
        .clipShape(Circle())
    }

    private var resolvedUrl: URL? {
        var o = options
        if o.size == nil {
            o.size = min(2048, max(1, Int((points * displayScale).rounded(.up))))
        }
        return try? avatarURL(o)
    }
}
#endif
