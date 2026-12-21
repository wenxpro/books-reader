import UIKit
import Capacitor

class MainViewController: CAPBridgeViewController {
    override open func viewDidLoad() {
        super.viewDidLoad()
        // 全面屏手势：允许在 WKWebView 内从屏幕边缘滑动返回 / 前进（跟随页面历史）
        webView?.allowsBackForwardNavigationGestures = true
        // 正文系统选区菜单增加「划线 / 写笔记」（保留系统拷贝 / 查询）；失败时网页端用底部工具条
        SelectionMenuSuppressor.installIfNeeded()
    }

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(NativeTtsPlugin())
        bridge?.registerPluginInstance(SelectionMenuPlugin())
        SelectionMenuSuppressor.attach(webView: webView)
        SelectionMenuSuppressor.installIfNeeded()
    }
}
