import UIKit
import WebKit
import Capacitor

// 划线模式内屏蔽系统选区菜单（拷贝 / 查询 / 翻译 / 分享），保留系统选区与拖动手柄。
//
// iPadOS 16+ 的选区菜单由 WKContentView 上的 UIEditMenuInteraction 弹出，网页端
// preventDefault(contextmenu) 无法稳定关闭（WebKit bug 244149 等），所以在原生壳里
// 直接接管三个入口：
//   * WKContentView.editMenuInteraction(_:menuForConfiguration:suggestedActions:)
//     —— iOS 16+ 实际弹菜单的委托方法，返回空 UIMenu 即不显示；
//   * UIEditMenuInteraction.presentEditMenu(with:) —— 呈现时兜底；
//   * WKContentView.canPerformAction(_:withSender:) —— iOS 15 及更早的 UIMenuController 路径。
// 输入框 / 文本域等可编辑内容始终保留原生菜单（粘贴、全选）。
// 只在 App 的划线模式内生效；独立 Web / PWA 没有这层能力，保持系统菜单不动。
// 所有替换都通过 class_replaceMethod 加在 WKContentView 自身上，避免误改继承来的
// UIResponder 实现；getStatus 把安装结果回报给网页端设置页做自检。
enum SelectionMenuSuppressor {
    // 由 SelectionMenu 插件从网页端切换；仅在划线模式下为 true。
    static var isActive = false
    private static var installedEditMenu = false
    private static var installedPresentEditMenu = false
    private static var installedCanPerformAction = false
    private static var installError = ""

    // 可重复调用：每个入口只替换一次；上次没找到（系统版本差异等）时下次进入划线模式再试。
    static func installIfNeeded() {
        if effectiveInstalled { return }
        guard let contentViewClass = NSClassFromString("WKContentView") else {
            installError = "找不到 WKContentView"
            return
        }
        if !installedCanPerformAction {
            installedCanPerformAction = installCanPerformAction(on: contentViewClass)
        }
        if #available(iOS 16.0, *) {
            if !installedEditMenu { installedEditMenu = installEditMenu(on: contentViewClass) }
            if !installedPresentEditMenu { installedPresentEditMenu = installPresentEditMenu() }
        }
        if effectiveInstalled {
            installError = ""
        } else if installError.isEmpty {
            installError = "系统选区菜单方法未找到"
        }
    }

    // 对应系统版本实际走的那条路径是否已替换成功
    private static var effectiveInstalled: Bool {
        if #available(iOS 16.0, *) {
            return installedEditMenu || installedPresentEditMenu
        }
        return installedCanPerformAction
    }

    static func status() -> [String: Any] {
        var payload: [String: Any] = [
            "installed": effectiveInstalled,
            "canPerformAction": installedCanPerformAction,
            "editMenu": installedEditMenu,
            "presentEditMenu": installedPresentEditMenu,
            "active": isActive,
        ]
        if !installError.isEmpty {
            payload["error"] = installError
        }
        return payload
    }

    private static let cutSelector = #selector(UIResponderStandardEditActions.cut(_:))
    private static let pasteSelector = #selector(UIResponderStandardEditActions.paste(_:))

    // 走当前（可能已被替换的）canPerformAction：可编辑内容返回 true，普通正文返回 false。
    private static func isEditableContext(_ responder: UIResponder) -> Bool {
        responder.canPerformAction(cutSelector, withSender: nil)
            || responder.canPerformAction(pasteSelector, withSender: nil)
    }

    @available(iOS 16.0, *)
    private static func installEditMenu(on cls: AnyClass) -> Bool {
        let selector = NSSelectorFromString("editMenuInteraction:menuForConfiguration:suggestedActions:")
        guard let method = class_getInstanceMethod(cls, selector) else { return false }
        typealias OriginalIMP = @convention(c) (AnyObject, Selector, UIEditMenuInteraction, UIEditMenuConfiguration, [UIMenuElement]) -> UIMenu?
        let original = unsafeBitCast(method_getImplementation(method), to: OriginalIMP.self)
        let block: @convention(block) (AnyObject, UIEditMenuInteraction, UIEditMenuConfiguration, [UIMenuElement]) -> UIMenu? = { receiver, interaction, configuration, suggested in
            if isActive, let responder = receiver as? UIResponder, !isEditableContext(responder) {
                return UIMenu(title: "", children: [])
            }
            return original(receiver, selector, interaction, configuration, suggested)
        }
        class_replaceMethod(cls, selector, imp_implementationWithBlock(block), method_getTypeEncoding(method))
        return true
    }

    @available(iOS 16.0, *)
    private static func installPresentEditMenu() -> Bool {
        let selector = NSSelectorFromString("presentEditMenuWithConfiguration:")
        guard let method = class_getInstanceMethod(UIEditMenuInteraction.self, selector) else { return false }
        typealias OriginalIMP = @convention(c) (AnyObject, Selector, UIEditMenuConfiguration) -> Void
        let original = unsafeBitCast(method_getImplementation(method), to: OriginalIMP.self)
        let block: @convention(block) (AnyObject, UIEditMenuConfiguration) -> Void = { receiver, configuration in
            if isActive,
               let interaction = receiver as? UIEditMenuInteraction,
               let responder = interaction.view as? UIResponder,
               !isEditableContext(responder) {
                return
            }
            original(receiver, selector, configuration)
        }
        class_replaceMethod(UIEditMenuInteraction.self, selector, imp_implementationWithBlock(block), method_getTypeEncoding(method))
        return true
    }

    private static func installCanPerformAction(on cls: AnyClass) -> Bool {
        let selector = #selector(UIResponder.canPerformAction(_:withSender:))
        guard let method = class_getInstanceMethod(cls, selector) else { return false }
        typealias OriginalIMP = @convention(c) (AnyObject, Selector, Selector, Any?) -> Bool
        let original = unsafeBitCast(method_getImplementation(method), to: OriginalIMP.self)
        let block: @convention(block) (AnyObject, Selector, Any?) -> Bool = { receiver, action, sender in
            if isActive, let responder = receiver as? UIResponder {
                // 直接用原始实现判断是否可编辑，避免再次进入本替换造成递归。
                let editable = original(responder, selector, cutSelector, sender)
                    || original(responder, selector, pasteSelector, sender)
                if !editable { return false }
            }
            return original(receiver, selector, action, sender)
        }
        // class_replaceMethod：WKContentView 自己没实现该方法时新增到子类，而不是改到 UIResponder 上
        class_replaceMethod(cls, selector, imp_implementationWithBlock(block), method_getTypeEncoding(method))
        return true
    }
}

@objc(SelectionMenuPlugin)
public class SelectionMenuPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SelectionMenuPlugin"
    public let jsName = "SelectionMenu"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setActive", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
    ]

    @objc func setActive(_ call: CAPPluginCall) {
        let active = call.getBool("active") ?? false
        if active { SelectionMenuSuppressor.installIfNeeded() }
        SelectionMenuSuppressor.isActive = active
        call.resolve()
    }

    @objc func getStatus(_ call: CAPPluginCall) {
        call.resolve(SelectionMenuSuppressor.status())
    }
}
