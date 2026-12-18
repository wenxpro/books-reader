import UIKit
import Capacitor

class MainViewController: CAPBridgeViewController {
    override open func viewDidLoad() {
        super.viewDidLoad()
        // 全面屏手势：允许在 WKWebView 内从屏幕边缘滑动返回 / 前进（跟随页面历史）
        webView?.allowsBackForwardNavigationGestures = true
    }

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(NativeTtsPlugin())
    }
}
