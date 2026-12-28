import SwiftUI
import WebKit
import OSLog

@MainActor
final class RookHost: NSObject, ObservableObject, WKNavigationDelegate, WKScriptMessageHandler, WKUIDelegate {
    @Published private(set) var message: String?
    private weak var browser: WKWebView?
    private var root: URL?
    private var handshook = false
    private var run = 0
    private var outstanding = 0
    private var receiver: ProReceiver?
    private var generation = UUID()
    private var returnTo: UUID?
    private let files = Documents()
    private let test = ProcessInfo.processInfo.arguments.contains("--selftest")
    private let log = Logger(subsystem: "me.fere.rookscore", category: "host")
    private var watchdog: Task<Void, Never>?
    private var foreground = true
    #if os(macOS)
    private var awake: NSObjectProtocol?
    #endif

    func mount() -> WKWebView {
        let config = WKWebViewConfiguration()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.userContentController.add(self, name: "rook")
        let view = WKWebView(frame: .zero, configuration: config)
        browser = view
        view.navigationDelegate = self
        view.uiDelegate = self
        view.allowsBackForwardNavigationGestures = false
        let fail = "The offline app files are missing or from different builds. Your archive is unchanged. Reinstall the complete app."
        do {
            guard let folder = Bundle.main.resourceURL?.appendingPathComponent("ui", isDirectory: true),
                  try Assets.verify(folder) else { stop(fail); return view }
            if test {
                guard Envelope.test(), try !Assets.verify(folder, expected: String(repeating: "0", count: 64)) else {
                    stop("The startup check accepted an incompatible package. Rebuild before using a board."); return view
                }
            }
            let local = folder.appendingPathComponent("index.html")
            root = local
            watchdog = Task { [weak self] in
                do { try await Task.sleep(for: .seconds(20)) } catch { return }
                self?.stop("The offline recorder did not finish loading. Reopen the app and check the archive.")
            }
            view.loadFileURL(local, allowingReadAccessTo: folder)
        } catch { stop(fail, error: error) }
        return view
    }

    private func local(_ url: URL?) -> Bool {
        guard let url, url.isFileURL, url.query == nil, url.fragment == nil, let root else { return false }
        return url.standardizedFileURL == root.standardizedFileURL
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        let permit = !handshook && action.targetFrame?.isMainFrame == true && local(action.request.url)
        decisionHandler(permit ? .allow : .cancel)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        stop("The recorder closed unexpectedly. Recent unsaved readings may be missing. Reopen the app and resume from the archive.")
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        stop("The local interface could not open. Reopen the app and check the archive.", error: error)
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        stop("The local interface stopped loading. Reopen the app and check the archive.", error: error)
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive event: WKScriptMessage) {
        guard event.name == "rook", event.webView === browser, event.frameInfo.isMainFrame,
              local(event.frameInfo.request.url), message == nil else { return }
        guard let raw = event.body as? String, let request = Envelope.read(raw) else {
            stop("The app requested an incompatible operation. No file or board command was sent. Reopen the complete app.")
            return
        }
        if case .hello = request.action {
            guard !handshook else { return }
            handshook = true
            if !test { watchdog?.cancel() }
            post(["kind": "ready", "test": test], at: 0)
            if test {
                post(["kind": "data", "data": RookWire.startPacket], at: 100)
                post(["kind": "data", "data": RookWire.twoPliesPacket], at: 200)
                post(["kind": "data", "data": RookWire.resultPacket], at: 300)
                post(["kind": "tick"], at: 3299)
                post(["kind": "tick"], at: 3300)
            }
            return
        }
        guard handshook else { return }
        if test {
            if case .tested = request.action { reportTest(true) }
            return
        }
        switch request.action {
        case .hello, .tested: break
        case .scan:
            guard request.run > run else { return }
            cancel()
            run = request.run
            guard foreground else { report(.state(.paused, nil)); return }
            begin()
        case .connect(let slot):
            if request.run == run && foreground { receiver?.choose(slot) }
        case .stop:
            if request.run == run { cancel() }
        case .save(let request):
            guard let browser else { return }
            files.save(request, from: browser) { [weak self] result in
                self?.post(["kind": "saved", "reference": request.id, "outcome": result.rawValue])
            }
        }
    }

    private func begin(resuming id: UUID? = nil) {
        let epoch = UUID()
        generation = epoch
        let radio = ProReceiver { [weak self] report in
            guard let self, self.generation == epoch, self.receiver != nil, self.foreground else { return }
            self.report(report)
        }
        receiver = radio
        radio.start(resuming: id)
    }

    private func post(_ fields: [String: Any], at: Int? = nil) {
        guard let browser, message == nil else { return }
        var value = fields
        value["v"] = RookWire.protocolID
        value["run"] = run
        value["at"] = at ?? Int(DispatchTime.now().uptimeNanoseconds / 1_000_000)
        do {
            let bytes = try JSONSerialization.data(withJSONObject: value)
            let text = String(decoding: bytes, as: UTF8.self)
            outstanding += 1
            browser.callAsyncJavaScript("window.rookReceive(text); return true;", arguments: ["text": text],
                in: nil, in: .page) { [weak self] reply in
                guard let self else { return }
                self.outstanding -= 1
                if case .failure(let error) = reply {
                    self.stop("The recorder could not process a device report. Recent readings may be missing. Reopen the app and check the archive.", error: error)
                }
            }
        } catch { stop("A board event could not be delivered. Check the archive before continuing.", error: error) }
    }
    private func report(_ report: ProReceiver.Report) {
        guard outstanding < 128 else {
            cancel()
            post(["kind": "state", "state": RookWire.Phase.overload.rawValue])
            return
        }
        switch report {
        case .tick: post(["kind": "tick"])
        case .bytes(let data): post(["kind": "data", "data": data.base64EncodedString()])
        case .choice(let slot, let pro, let strength):
            post(["kind": "choice", "slot": slot, "pro": pro, "strength": strength])
        case .state(let state, let code):
            switch state {
            case .searching: break
            case .connecting, .online, .retrying: preventSleep(true)
            default: cancel()
            }
            var event: [String: Any] = ["kind": "state", "state": state.rawValue]
            if let code { event["code"] = code }
            post(event)
        }
    }
    private func preventSleep(_ value: Bool) {
        #if os(macOS)
        if let current = awake, !value {
            ProcessInfo.processInfo.endActivity(current)
            awake = nil
        } else if value && awake == nil {
            awake = ProcessInfo.processInfo.beginActivity(options: [.idleSystemSleepDisabled, .idleDisplaySleepDisabled],
                reason: "Recording a live Chessnut Pro game")
        }
        #else
        UIApplication.shared.isIdleTimerDisabled = value
        #endif
    }
    private func cancel() {
        returnTo = nil
        let old = receiver
        receiver = nil
        old?.close()
        preventSleep(false)
    }
    func pause() {
        foreground = false
        if let receiver {
            let target = receiver.resumable
            report(.state(.paused, nil))
            if message == nil { returnTo = target }
        }
    }
    func resume() {
        foreground = true
        if let target = returnTo, message == nil, receiver == nil, browser != nil {
            returnTo = nil
            begin(resuming: target)
        }
    }
    func unmount() {
        watchdog?.cancel()
        cancel()
        browser?.configuration.userContentController.removeScriptMessageHandler(forName: "rook")
        browser = nil
    }
    private func stop(_ reason: String, error: Error? = nil) {
        guard message == nil else { return }
        cancel()
        watchdog?.cancel()
        let code = (error as NSError?)?.code
        log.error("\(reason, privacy: .public) System code \(code.map(String.init) ?? "unavailable", privacy: .public)")
        message = reason
        if test { reportTest(false) }
    }
    private func reportTest(_ success: Bool) {
        watchdog?.cancel()
        let outcome = "Rook Score selftest \(success ? "passed" : "failed") \(RookWire.digest)\n"
        let bytes = Data(outcome.utf8)
        FileHandle.standardOutput.write(bytes)
        #if os(macOS)
        NSApp.terminate(nil)
        #else
        let marker = FileManager.default.temporaryDirectory.appendingPathComponent("rook-check.txt")
        do { try bytes.write(to: marker, options: .atomic) }
        catch { log.error("Could not record the local smoke test status. System code \((error as NSError).code)") }
        #endif
    }
}
