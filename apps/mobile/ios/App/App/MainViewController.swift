import UIKit
import Capacitor

class MainViewController: CAPBridgeViewController {
    override open func viewDidLoad() {
        super.viewDidLoad()
        // 全面屏手势：允许在 WKWebView 内从屏幕边缘滑动返回 / 前进（跟随页面历史）
        webView?.allowsBackForwardNavigationGestures = true
        // 划线模式内屏蔽系统选区菜单（保留选区手柄）；普通阅读不受影响
        SelectionMenuSuppressor.installIfNeeded()
    }

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(NativeTtsPlugin())
        bridge?.registerPluginInstance(SelectionMenuPlugin())
    }
}
