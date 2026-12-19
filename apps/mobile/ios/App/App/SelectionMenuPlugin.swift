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
//   * UIResponder.canPerformAction(_:withSender:) —— iOS 15 及更早的 UIMenuController 路径。
// 输入框 / 文本域等可编辑内容始终保留原生菜单（粘贴、全选）。
// 只在 App 内生效；独立 Web / PWA 没有这层能力，保持系统菜单不动。
enum SelectionMenuSuppressor {
    private static var installed = false
    // 由 SelectionMenu 插件从网页端切换；仅在划线模式下为 true。
    static var isActive = false

    static func installIfNeeded() {
        guard !installed else { return }
        installed = true
        guard let contentViewClass = NSClassFromString("WKContentView") else { return }
        installCanPerformAction(on: contentViewClass)
        if #available(iOS 16.0, *) {
            installEditMenu(on: contentViewClass)
            installPresentEditMenu()
        }
    }

    private static let cutSelector = #selector(UIResponderStandardEditActions.cut(_:))
    private static let pasteSelector = #selector(UIResponderStandardEditActions.paste(_:))

    // 走当前（可能已被替换的）canPerformAction：可编辑内容返回 true，普通正文返回 false。
    private static func isEditableContext(_ responder: UIResponder) -> Bool {
        responder.canPerformAction(cutSelector, withSender: nil)
            || responder.canPerformAction(pasteSelector, withSender: nil)
    }

    @available(iOS 16.0, *)
    private static func installEditMenu(on cls: AnyClass) {
        let selector = NSSelectorFromString("editMenuInteraction:menuForConfiguration:suggestedActions:")
        guard let method = class_getInstanceMethod(cls, selector) else { return }
        typealias OriginalIMP = @convention(c) (AnyObject, Selector, UIEditMenuInteraction, UIEditMenuConfiguration, [UIMenuElement]) -> UIMenu?
        let original = unsafeBitCast(method_getImplementation(method), to: OriginalIMP.self)
        let block: @convention(block) (AnyObject, UIEditMenuInteraction, UIEditMenuConfiguration, [UIMenuElement]) -> UIMenu? = { receiver, interaction, configuration, suggested in
            if isActive, let responder = receiver as? UIResponder, !isEditableContext(responder) {
                return UIMenu(title: "", children: [])
            }
            return original(receiver, selector, interaction, configuration, suggested)
        }
        method_setImplementation(method, imp_implementationWithBlock(block))
    }

    @available(iOS 16.0, *)
    private static func installPresentEditMenu() {
        let selector = NSSelectorFromString("presentEditMenuWithConfiguration:")
        guard let method = class_getInstanceMethod(UIEditMenuInteraction.self, selector) else { return }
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
        method_setImplementation(method, imp_implementationWithBlock(block))
    }

    private static func installCanPerformAction(on cls: AnyClass) {
        let selector = #selector(UIResponder.canPerformAction(_:withSender:))
        guard let method = class_getInstanceMethod(cls, selector) else { return }
        typealias OriginalIMP = @convention(c) (AnyObject, Selector, Selector, Any?) -> Bool
        let original = unsafeBitCast(method_getImplementation(method), to: OriginalIMP.self)
        let block: @convention(block) (AnyObject, Selector, Any?) -> Bool = { receiver, action, sender in
            if isActive, let responder = receiver as? UIResponder {
                // 直接用原始实现判断是否可编辑，避免再次进入本 swizzle 造成递归。
                let editable = original(responder, selector, cutSelector, sender)
                    || original(responder, selector, pasteSelector, sender)
                if !editable { return false }
            }
            return original(receiver, selector, action, sender)
        }
        method_setImplementation(method, imp_implementationWithBlock(block))
    }
}

@objc(SelectionMenuPlugin)
public class SelectionMenuPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SelectionMenuPlugin"
    public let jsName = "SelectionMenu"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setActive", returnType: CAPPluginReturnPromise),
    ]

    @objc func setActive(_ call: CAPPluginCall) {
        let active = call.getBool("active") ?? false
        SelectionMenuSuppressor.isActive = active
        call.resolve()
    }
}
