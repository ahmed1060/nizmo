import Foundation
import Capacitor
import QuickLook
import UIKit

/**
 Files the web view can't show or download (lib/mobile/files.ts;
 LATER_CHANGES_PLAN.md §7.77). The page fetches a file with the person's own
 session and hands it over; this never asks the server for anything.

 - open: a PDF, in iOS's own viewer (Quick Look) over the page;
 - save: any file, where the person says in iOS's own Files screen, so the app
   needs no permission.

 Until then a file is kept in the app's own temporary folder, which no other
 app can read, and is removed once that screen closes.

 Errors reject with a code: FILE_UNAVAILABLE.
 */
@objc(NizmoFilesPlugin)
public class NizmoFilesPlugin: CAPPlugin, CAPBridgedPlugin, QLPreviewControllerDataSource, QLPreviewControllerDelegate, UIDocumentPickerDelegate {
    public let identifier = "NizmoFilesPlugin"
    public let jsName = "NizmoFiles"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
    ]

    /// A file on its way to the person, with its name as Nizmo shows it: without its extension.
    private final class HandedFile: NSObject, QLPreviewItem {
        let previewItemURL: URL?
        let previewItemTitle: String?

        init(_ url: URL) {
            previewItemURL = url
            previewItemTitle = url.deletingPathExtension().lastPathComponent
        }
    }

    private static let folder = FileManager.default.temporaryDirectory.appendingPathComponent("handed-files", isDirectory: true)

    /// The PDF being shown.
    private var shown: HandedFile?
    /// The file being saved, and the call waiting to hear whether it was.
    private var saving: (call: CAPPluginCall, file: URL)?

    override public func load() {
        // Anything left from a run that was closed while a file was on the screen.
        try? FileManager.default.removeItem(at: Self.folder)
    }

    @objc func open(_ call: CAPPluginCall) {
        guard let file = keep(call) else { return }
        DispatchQueue.main.async {
            guard let screen = self.freeScreen() else {
                self.refuse(call, file)
                return
            }
            self.shown = HandedFile(file)
            let viewer = QLPreviewController()
            viewer.dataSource = self
            viewer.delegate = self
            screen.present(viewer, animated: true) { call.resolve() }
        }
    }

    @objc func save(_ call: CAPPluginCall) {
        guard let file = keep(call) else { return }
        DispatchQueue.main.async {
            guard let screen = self.freeScreen() else {
                self.refuse(call, file)
                return
            }
            self.saving = (call, file)
            let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
            picker.delegate = self
            screen.present(picker, animated: true)
        }
    }

    // MARK: - The viewer

    public func numberOfPreviewItems(in controller: QLPreviewController) -> Int {
        shown == nil ? 0 : 1
    }

    public func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
        shown ?? HandedFile(Self.folder)
    }

    public func previewControllerDidDismiss(_ controller: QLPreviewController) {
        if let url = shown?.previewItemURL { remove(url) }
        shown = nil
    }

    // MARK: - The Files screen

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        finishSaving(!urls.isEmpty)
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        finishSaving(false)
    }

    private func finishSaving(_ saved: Bool) {
        guard let (call, file) = saving else { return }
        saving = nil
        remove(file)
        call.resolve(["saved": saved])
    }

    // MARK: - The file

    /// The app's screen, while nothing else is over it.
    private func freeScreen() -> UIViewController? {
        guard let screen = bridge?.viewController, screen.presentedViewController == nil else { return nil }
        return screen
    }

    private func refuse(_ call: CAPPluginCall, _ file: URL) {
        remove(file)
        call.reject("The file couldn't be shown.", "FILE_UNAVAILABLE")
    }

    /// The file handed over, in a folder of its own so its name stays as it is; nil once the call is refused.
    private func keep(_ call: CAPPluginCall) -> URL? {
        guard let text = call.getString("data"), let data = Data(base64Encoded: text) else {
            call.reject("No file was given.", "FILE_UNAVAILABLE")
            return nil
        }
        let own = Self.folder.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let file = own.appendingPathComponent(Self.safeName(call.getString("name") ?? ""), isDirectory: false)
        do {
            try FileManager.default.createDirectory(at: own, withIntermediateDirectories: true)
            try data.write(to: file, options: [.atomic, .completeFileProtection])
            return file
        } catch {
            remove(file)
            call.reject("The file couldn't be kept.", "FILE_UNAVAILABLE", error)
            return nil
        }
    }

    /// The page makes the name fit for a phone (phoneFileName); this only keeps it inside its folder.
    private static func safeName(_ name: String) -> String {
        let safe = name.components(separatedBy: CharacterSet(charactersIn: "/\\:").union(.controlCharacters)).joined(separator: "-")
        return safe.isEmpty || safe.hasPrefix(".") ? "Nizmo" + safe : safe
    }

    /// The file and the folder made for it.
    private func remove(_ file: URL) {
        try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
    }
}
