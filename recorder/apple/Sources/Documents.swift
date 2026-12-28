import WebKit
import UniformTypeIdentifiers
import OSLog

@MainActor
final class Documents: NSObject {
    enum Outcome: String { case saved, cancelled, failed }
    typealias Reply = @MainActor (Outcome) -> Void
    private var reply: Reply?
    private var temporary: URL?
    private let log = Logger(subsystem: "me.fere.rookscore", category: "export")

    func save(_ request: ExportRequest, from view: WKWebView, completion: @escaping Reply) {
        guard reply == nil else { completion(.failed); return }
        reply = completion
        let bytes = Data(request.text.utf8)
        #if os(macOS)
        guard let window = view.window else { finish(.failed); return }
        let sheet = NSSavePanel()
        sheet.nameFieldStringValue = request.basename
        sheet.canCreateDirectories = true
        sheet.allowedContentTypes = [UTType(filenameExtension: request.kind.rawValue) ?? .data]
        sheet.beginSheetModal(for: window) { [weak self] result in
            guard let self else { return }
            guard result == .OK, let url = sheet.url else { self.finish(.cancelled); return }
            do {
                try bytes.write(to: url, options: .atomic)
                self.finish(.saved)
            } catch { self.finish(.failed, error: error) }
        }
        #else
        guard let parent = view.window?.rootViewController, parent.presentedViewController == nil else {
            finish(.failed); return
        }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let file = folder.appendingPathComponent(request.basename)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
            temporary = folder
            try bytes.write(to: file, options: [.atomic, .completeFileProtection])
            let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
            picker.delegate = self
            picker.modalPresentationStyle = .formSheet
            parent.present(picker, animated: true)
        } catch { finish(.failed, error: error) }
        #endif
    }

    private func finish(_ outcome: Outcome, error: Error? = nil) {
        let completed = reply
        reply = nil
        if let error { log.error("Save failed with system code \((error as NSError).code)") }
        if let folder = temporary {
            temporary = nil
            do { try FileManager.default.removeItem(at: folder) }
            catch { log.error("Export cache cleanup failed with system code \((error as NSError).code)") }
        }
        completed?(outcome)
    }
}

#if os(macOS)
extension RookHost {
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor ([URL]?) -> Void) {
        guard let window = webView.window, frame.isMainFrame else { completionHandler(nil); return }
        let sheet = NSOpenPanel()
        sheet.canChooseDirectories = false
        sheet.canChooseFiles = true
        sheet.allowsMultipleSelection = false
        sheet.allowedContentTypes = [UTType(filenameExtension: "rook") ?? .data]
        sheet.beginSheetModal(for: window) { r in completionHandler(r == .OK ? sheet.urls : nil) }
    }
}
#else
extension Documents: UIDocumentPickerDelegate {
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        finish(urls.isEmpty ? .cancelled : .saved)
    }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { finish(.cancelled) }
}
#endif
