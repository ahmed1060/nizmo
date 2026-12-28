import UIKit
import Capacitor

/// The app's screen: Capacitor's, with the app's own plugins registered (mobile/README.md).
class NizmoViewController: CAPBridgeViewController {
    override func viewDidLoad() {
        if let webView = webView {
            // Give both the page and its fixed controls a viewport clear of
            // the status bar, Dynamic Island and home indicator.
            let container = UIView()
            container.backgroundColor = .systemBackground
            view = container
            container.addSubview(webView)
            webView.translatesAutoresizingMaskIntoConstraints = false

            let safeArea = container.safeAreaLayoutGuide
            NSLayoutConstraint.activate([
                webView.topAnchor.constraint(equalTo: safeArea.topAnchor),
                webView.bottomAnchor.constraint(equalTo: safeArea.bottomAnchor),
                webView.leadingAnchor.constraint(equalTo: safeArea.leadingAnchor),
                webView.trailingAnchor.constraint(equalTo: safeArea.trailingAnchor)
            ])
        }
        super.viewDidLoad()
    }

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(NizmoCheckInPlugin())
        bridge?.registerPluginInstance(NizmoFilesPlugin())
    }
}
