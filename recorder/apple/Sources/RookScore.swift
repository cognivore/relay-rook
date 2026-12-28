import SwiftUI
import WebKit

#if os(macOS)
private struct Display: NSViewRepresentable {
    let host: RookHost
    func makeNSView(context: Context) -> WKWebView { host.mount() }
    func updateNSView(_ view: WKWebView, context: Context) {}
}
#else
private struct Display: UIViewRepresentable {
    let host: RookHost
    func makeUIView(context: Context) -> WKWebView { host.mount() }
    func updateUIView(_ view: WKWebView, context: Context) {}
}
#endif

private struct RecorderWindow: View {
    @Environment(\.scenePhase) private var phase
    @StateObject private var host = RookHost()
    var body: some View {
        ZStack {
            Display(host: host)
            if let error = host.message {
                VStack(spacing: 16) {
                    Image(systemName: "exclamationmark.triangle").font(.largeTitle)
                    Text("Recording stopped").font(.title).bold()
                    Text(error).multilineTextAlignment(.center).frame(maxWidth: 420)
                }
                .padding(32)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(.background)
            }
        }
        .onDisappear { host.unmount() }
        #if os(macOS)
        .frame(minWidth: 380, minHeight: 480)
        .onReceive(NSWorkspace.shared.notificationCenter.publisher(for: NSWorkspace.willSleepNotification)) { _ in host.pause() }
        .onReceive(NSWorkspace.shared.notificationCenter.publisher(for: NSWorkspace.didWakeNotification)) { _ in host.resume() }
        #else
        .onChange(of: phase) { newPhase in
            if newPhase == .background { host.pause() }
            else if newPhase == .active { host.resume() }
        }
        #endif
    }
}

@main
struct RookScore: App {
    var body: some Scene {
        #if os(macOS)
        Window("Rook Score", id: "score") { RecorderWindow() }
            .defaultSize(width: 1100, height: 820)
        #else
        WindowGroup { RecorderWindow() }
        #endif
    }
}
