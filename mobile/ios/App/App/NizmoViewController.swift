import UIKit
import Capacitor

/// The app's screen: Capacitor's, with the app's own plugins registered (mobile/README.md).
/// The web view is the whole screen, the clock's place and the home bar's included: the page
/// keeps its own controls clear of them (README, The whole screen). Framed inside the safe area,
/// it left a white strip above the page and one below.
class NizmoViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(NizmoCheckInPlugin())
        bridge?.registerPluginInstance(NizmoFilesPlugin())
    }
}
