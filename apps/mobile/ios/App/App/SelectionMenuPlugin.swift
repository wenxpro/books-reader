import UIKit
import WebKit
import Capacitor

// 正文选区原生菜单增强：在系统选区菜单（拷贝 / 查询 / 翻译 / 分享）前加入「划线」「写笔记」。
//
// WebKit 的选区菜单构建入口随系统版本变化，两套入口都接上并保留原始实现：
//   * iOS 16–25：WKContentView.editMenuInteraction(_:menuForConfiguration:suggestedActions:)
//     在系统建议菜单（suggestedActions）前追加两个 UIAction；
//   * iOS 26+：WKContentView.buildMenuForWebViewWithBuilder:（UIMenuBuilder）
//     用一个 displayInline 的 UIMenu 把两个 UIAction 插到 root 菜单最前面。
// 自定义动作通过 window.__selectionMenuAction('highlight' | 'note') 交给网页端完成划线 / 写笔记。
// 输入框 / 文本域等可编辑内容不插入自定义项（保留系统粘贴 / 全选菜单）。
// 若入口替换失败（旧系统等），getStatus 返回 installed=false，网页端自动改用底部选区操作条。
enum SelectionMenuSuppressor {
    static let jsBridge = "__selectionMenuAction"
    private static weak var attachedWebView: WKWebView?
    private static var installedEditMenu = false
    private static var installedMenuBuilder = false
    private static var installError = ""
    private static var actionsEnabled = true

    private static var effectiveInstalled: Bool {
        installedEditMenu || installedMenuBuilder
    }

    static func attach(webView: WKWebView?) {
        attachedWebView = webView
    }

    // 可重复调用：入口只替换一次；上次没找到（系统版本差异等）时下次查询再试。
    static func installIfNeeded() {
        if effectiveInstalled { return }
        guard let contentViewClass = NSClassFromString("WKContentView") else {
            installError = "找不到 WKContentView"
            return
        }
        if #available(iOS 16.0, *) {
            if !installedEditMenu { installedEditMenu = installEditMenu(on: contentViewClass) }
            if !installedMenuBuilder { installedMenuBuilder = installMenuBuilder(on: contentViewClass) }
        } else {
            installError = "需要 iOS 16 及以上"
        }
        if effectiveInstalled {
            installError = ""
        } else if installError.isEmpty {
            installError = "系统选区菜单方法未找到"
        }
    }

    static func status() -> [String: Any] {
        installIfNeeded()
        NSLog("[SelectionMenu] status installed=%d editMenu=%d menuBuilder=%d actionsEnabled=%d error=%@",
              effectiveInstalled ? 1 : 0, installedEditMenu ? 1 : 0, installedMenuBuilder ? 1 : 0,
              actionsEnabled ? 1 : 0, installError as NSString)
        var payload: [String: Any] = [
            "installed": effectiveInstalled,
            "editMenu": installedEditMenu,
            "menuBuilder": installedMenuBuilder,
            "actionsEnabled": actionsEnabled,
        ]
        if !installError.isEmpty { payload["error"] = installError }
        return payload
    }

    static func setActionsEnabled(_ enabled: Bool) {
        actionsEnabled = enabled
    }

    private static let cutSelector = #selector(UIResponderStandardEditActions.cut(_:))
    private static let pasteSelector = #selector(UIResponderStandardEditActions.paste(_:))

    // 输入框 / 文本域等可编辑内容保持系统原生菜单（粘贴、全选）
    private static func isEditableContext(_ responder: UIResponder) -> Bool {
        responder.canPerformAction(cutSelector, withSender: nil)
            || responder.canPerformAction(pasteSelector, withSender: nil)
    }

    @available(iOS 16.0, *)
    private static func customActions(responder: UIResponder?) -> [UIMenuElement] {
        guard actionsEnabled else { return [] }
        let highlight = UIAction(title: "划线", image: UIImage(systemName: "highlighter")) { _ in
            notifyWeb("highlight", responder: responder)
        }
        let note = UIAction(title: "写笔记", image: UIImage(systemName: "square.and.pencil")) { _ in
            notifyWeb("note", responder: responder)
        }
        return [highlight, note]
    }

    // iOS 16–25：UIEditMenuInteraction 委托方法
    @available(iOS 16.0, *)
    private static func installEditMenu(on cls: AnyClass) -> Bool {
        let selector = NSSelectorFromString("editMenuInteraction:menuForConfiguration:suggestedActions:")
        guard let method = class_getInstanceMethod(cls, selector) else { return false }
        typealias OriginalIMP = @convention(c) (AnyObject, Selector, UIEditMenuInteraction, UIEditMenuConfiguration, [UIMenuElement]) -> UIMenu?
        let original = unsafeBitCast(method_getImplementation(method), to: OriginalIMP.self)
        let block: @convention(block) (AnyObject, UIEditMenuInteraction, UIEditMenuConfiguration, [UIMenuElement]) -> UIMenu? = { receiver, interaction, configuration, suggested in
            let base = original(receiver, selector, interaction, configuration, suggested)
            guard let responder = receiver as? UIResponder, !isEditableContext(responder) else { return base }
            let custom = customActions(responder: responder)
            guard !custom.isEmpty else { return base }
            let existing = base?.children ?? suggested
            return UIMenu(title: base?.title ?? "", options: base?.options ?? [], children: custom + existing)
        }
        class_replaceMethod(cls, selector, imp_implementationWithBlock(block), method_getTypeEncoding(method))
        return true
    }

    // iOS 26+：UIMenuBuilder 入口（callout 菜单通过 buildMenuWithBuilder: 构建）
    @available(iOS 16.0, *)
    private static func installMenuBuilder(on cls: AnyClass) -> Bool {
        let selector = NSSelectorFromString("buildMenuForWebViewWithBuilder:")
        guard let method = class_getInstanceMethod(cls, selector) else { return false }
        typealias OriginalIMP = @convention(c) (AnyObject, Selector, AnyObject) -> Void
        let original = unsafeBitCast(method_getImplementation(method), to: OriginalIMP.self)
        let block: @convention(block) (AnyObject, AnyObject) -> Void = { receiver, builder in
            original(receiver, selector, builder)
            let editable = (receiver as? UIResponder).map(isEditableContext) ?? false
            NSLog("[SelectionMenu] buildMenu editable=%d actionsEnabled=%d", editable ? 1 : 0, actionsEnabled ? 1 : 0)
            guard let responder = receiver as? UIResponder, !editable,
                  let menuBuilder = builder as? UIMenuBuilder else { return }
            let custom = customActions(responder: responder)
            guard !custom.isEmpty else { return }
            // UIMenuBuilder 只接受 UIMenu 作为子菜单；displayInline 让两项平铺在菜单最前面
            let inline = UIMenu(title: "", options: [.displayInline], children: custom)
            menuBuilder.insertChild(inline, atStartOfMenu: .root)
        }
        class_replaceMethod(cls, selector, imp_implementationWithBlock(block), method_getTypeEncoding(method))
        return true
    }

    private static func notifyWeb(_ action: String, responder: UIResponder?) {
        guard let webView = findWebView(from: responder) else { return }
        let js = "window.\(jsBridge) && window.\(jsBridge)('\(action)')"
        DispatchQueue.main.async {
            webView.evaluateJavaScript(js) { _, error in
                if let error = error {
                    NSLog("[SelectionMenu] JS bridge error: %@", error.localizedDescription)
                }
            }
        }
    }

    private static func findWebView(from responder: UIResponder?) -> WKWebView? {
        if let webView = attachedWebView { return webView }
        var view: UIView? = responder as? UIView
        while let current = view {
            if let webView = current as? WKWebView { return webView }
            view = current.superview
        }
        return nil
    }
}

@objc(SelectionMenuPlugin)
public class SelectionMenuPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SelectionMenuPlugin"
    public let jsName = "SelectionMenu"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setActionsEnabled", returnType: CAPPluginReturnPromise),
    ]

    @objc func getStatus(_ call: CAPPluginCall) {
        call.resolve(SelectionMenuSuppressor.status())
    }

    @objc func setActionsEnabled(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled") ?? true
        SelectionMenuSuppressor.setActionsEnabled(enabled)
        call.resolve()
    }
}
