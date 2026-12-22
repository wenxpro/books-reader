# books-zh 书房 · iOS / iPadOS / Android App

把 monorepo 的 `packages/reader-core` 网页阅读器 + 外置内容目录用 [Capacitor 7](https://capacitorjs.com/) 封装成原生 App，并配一套**原生后台 TTS 插件** `NativeTts`：息屏或切到后台后，由原生层继续逐段朗读、跨章连播，不再依赖 WebView 里的 `speechSynthesis`。

## 目录

```
apps/mobile/
├── package.json / package-lock.json
├── capacitor.config.json      appId: com.bookszh.reader，webDir: www
├── scripts/build-web.mjs      把 packages/reader-core + 外置内容目录（--content 或 BOOKS_DIR）复制成 www/（构建产物，不入库）
├── ios/App/App/
│   ├── AppDelegate.swift
│   ├── SceneDelegate.swift        UIScene 生命周期代理（iOS 26 SDK 起要求接入 UIScene）
│   ├── MainViewController.swift   CAPBridgeViewController 子类，注册 NativeTtsPlugin
│   ├── NativeTtsPlugin.swift      AVSpeechSynthesizer 原生朗读队列
│   ├── SelectionMenuPlugin.swift  系统选区菜单增加「划线 / 写笔记」（保留系统拷贝/查询）
│   ├── Info.plist                 UIBackgroundModes = audio + UIApplicationSceneManifest
│   └── Base.lproj/Main.storyboard 根控制器指向 MainViewController
└── android/app/src/main/java/com/bookszh/reader/
    ├── MainActivity.java          注册 NativeTtsPlugin
    ├── NativeTtsPlugin.java       Capacitor 插件入口
    ├── NativeTtsController.java   TextToSpeech + 分段/跨章队列 + 音频焦点/WakeLock
    └── NativeTtsService.java      前台服务（mediaPlayback）+ MediaSession 通知
```

## 原生朗读流程

1. 用户点「朗读」时，网页端（`packages/reader-core/src/core/tts.js` 的 `buildNativeTtsQueue`）按当前文字版本（原文/白话/对照）把**当前章到全书末尾**逐章取回，切成 ≤55 字的朗读片段（`[段落下标, 文本]`）。
2. 通过 `packages/reader-core/lib/tts-native.js` 把整条队列一次交给原生插件 `NativeTts.start`。
3. 原生端接管后：逐句合成；读完一段通知页面更新高亮/滚动；读完一章自动切到队列里的下一章；全部读完通知 `finish`。页面在后台被挂起也不影响原生继续播。
4. 页面回到前台时，原生的 `state` 事件（或 `getState`）会让阅读器自动切到正在朗读的章节与段落并恢复高亮。
5. 锁屏/通知栏：iOS 用 `MPNowPlayingInfoCenter` + `MPRemoteCommandCenter`；Android 用前台服务通知 + 平台 `MediaSession`（上一段 / 暂停继续 / 下一段 / 停止）。

网页 / PWA 环境不加载 Capacitor 原生桥时，仍走原来的 Web Speech API（`packages/reader-core/lib/tts.js`），并保留 v19 的「Screen Wake Lock 屏幕常亮」方案。

## 正文选区的系统菜单增强

iPadOS 16+ 的选区菜单（拷贝 / 查询 / 翻译 / 分享）由 WKWebView 的 `UIEditMenuInteraction` 弹出，网页端 `preventDefault(contextmenu)` 无法稳定增删系统菜单项。App 通过 `SelectionMenu` Capacitor 插件（`SelectionMenuPlugin.swift` + 网页端 `packages/reader-core/lib/selection-menu.js`）在系统选区菜单里：

- 保留系统的拷贝 / 查询 / 翻译 / 分享等全部菜单项，并在前面加入「划线」「写笔记」两个 `UIAction`；
- 点按后通过 `window.__selectionMenuAction('highlight' | 'note')` 回调网页端，用当前选区快照完成划线 / 写笔记；「划线」使用上次用过的颜色（默认琥珀黄），在点已有高亮的操作面板里可换 5 色；
- 输入框 / 文本域保持系统原生粘贴、全选菜单，不插入自定义项；
- 白话模式由网页端调用 `setActionsEnabled(false)`，不显示划线动作；
- 不再屏蔽或替换系统菜单，也没有划线模式、顶栏划线入口或设置开关。

插件同时接两套 `WKContentView` 菜单构建入口（`class_replaceMethod` 只作用于 `WKContentView` 自身，不误改 `UIResponder` 基类）：

- iOS 16–25：`editMenuInteraction(_:menuForConfiguration:suggestedActions:)`，在系统建议动作前追加两个 `UIAction`；
- iOS 26+（含 iPadOS 27）：`buildMenuForWebViewWithBuilder:`，用 `UIMenu(options: [.displayInline])` 插入 `UIMenuBuilder` 的 `.root` 最前面（新系统上旧的 `editMenuInteraction:` 委托方法已不存在）。

`getStatus` 返回 `installed / editMenu / menuBuilder / actionsEnabled / error`。网页端启动时查询 `hasNativeMenu()`：为 true 时走系统菜单，为 false（旧系统、方法未找到、旧版插件）时自动回退底部的正文选区工具条。

独立 Web / PWA / Android 原生壳没有这层原生菜单能力（Android 暂未接入插件），正文选区后显示底部固定工具条（5 个色点 + 复制 / 写笔记）；点已有高亮弹出操作面板（写笔记 / 复制 / 删除划线）。详情见 `docs/reader-next.md` §1 与 `packages/reader-core/src/components/SelectionBar.vue`、`packages/reader-core/lib/selection-bar.js`。

## 构建前置

- **通用**：Node 22+；先 `npm install`。
- 内容目录（`--content` / `BOOKS_DIR`）的结构与字段规范见 [`docs/content-authoring.md`](../../docs/content-authoring.md)；
- `npm run build:web` 等价于 `node scripts/build-web.mjs`，同样需要 `BOOKS_DIR` 或 `node scripts/build-web.mjs --content <内容目录>`；构建会复制 `data/library.json`，把 `data/relations.json` 与全文搜索索引 `data/search-index.json` 压缩为 `.json.gz` 后放入 `www`，若内容目录有 `data/public-notes/` 也整目录带到 `www/data/public-notes/`（公共笔记随包离线可用）（原始 JSON 不进包，体积约省 13 MB；缺失索引时警告并跳过，App 内全文搜索不可用，其余功能正常）。注意：包内只有压缩版，搜索与关联的解压依赖 WebKit 的 `DecompressionStream`（iOS 17+ / 现代 Android WebView）；低版本系统上搜索面板提示索引不可用、关联气泡不显示，阅读本身不受影响；
- **iOS**：macOS + Xcode + CocoaPods；真机需要 Apple ID（免费 Personal Team）或付费团队签名。在 Xcode 里为 App target 选择签名 Team，或在 `xcodebuild` 命令后追加 `DEVELOPMENT_TEAM=<TEAM_ID>`。
- **Android**：**JDK 21+**（Capacitor 7 / AGP 8.7.2 的 Java 编译目标为 21；用默认 JDK 17 会报 `invalid source release: 21`）、Android SDK（设置 `ANDROID_HOME` / `ANDROID_SDK_ROOT`，或写入 `android/local.properties` 的 `sdk.dir`）、可用的 Gradle（wrapper 缓存或网络；wrapper 下载失败时可设 `GRADLE_BIN` 指向本机 Gradle 8.9+）。

本机具体的 JDK/Gradle 路径、设备 UDID、网络与 adb 踩坑见工作区 `.notes/android-build/`、`.notes/ios-device/`，不写进本仓库。

## 构建

```bash
cd apps/mobile
npm install
# 生成 apps/mobile/www（reader-core + 书稿，约 24 MB）；内容目录必填：
node scripts/build-web.mjs --content <内容目录>
# 或 BOOKS_DIR=<内容目录> npm run sync（build-web + cap sync）
npx cap sync           # 同步到 ios/ 与 android/（在 build-web 之后执行）

# iOS（macOS + Xcode + CocoaPods）
npx cap open ios       # 在 Xcode 选签名 Team 后 Run 到 iPad / iPhone
# 命令行（真机 UDID 用 `xcrun devicectl list devices` 查；签名 Team 可在 Xcode 选择或加 DEVELOPMENT_TEAM=<TEAM_ID>）：
xcodebuild -workspace ios/App/App.xcworkspace -scheme App -configuration Debug \
  -destination 'platform=iOS,id=<设备 UDID>' -derivedDataPath ios/build \
  -allowProvisioningUpdates -allowProvisioningDeviceRegistration build
xcrun devicectl device install app --device <设备 UDID> ios/build/Build/Products/Debug-iphoneos/App.app
xcrun devicectl device process launch --device <设备 UDID> com.bookszh.reader
xcrun devicectl device capture screenshot --device <设备 UDID> --destination /tmp/ipad.png

# Android（JDK 21 + Android SDK；脚本自动选择 Gradle 并校验前置条件）
npm run build:android
# 或手动：JAVA_HOME=<jdk21> ./android/gradlew -p android assembleDebug
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

本机已完成的验证：

- iOS 真机（iPad Air，免费 Personal Team 签名，描述文件 7 天有效）：已安装并启动；页面朗读/暂停/继续/上一段/下一段/停止、原生状态与页面高亮同步、读完自动切下一章并同步页面均通过。息屏续读与锁屏控制待在真机上补测。
- iOS 编译：`xcodebuild` 模拟器与真机（`-allowProvisioningUpdates`）均编译通过；工程已改为 UIScene 生命周期（`SceneDelegate.swift` + `UIApplicationSceneManifest`），解决 iOS 26 SDK 下 `UIScene life cycle is required` 启动即退出的问题；并关闭 `ENABLE_USER_SCRIPT_SANDBOXING` 以兼容 CocoaPods 脚本阶段。
- Android 真机（Samsung SM-S9280，Android 17）：已安装，息屏后原生 TTS 继续朗读并自动切下一章、亮屏后页面同步高亮与章节；暂停/继续/上一段/下一段/停止均通过。另外 `gradle assembleDebug`（Gradle 8.13 + JDK 21）编译通过，产物在 `android/app/build/outputs/apk/debug/app-debug.apk`（约 13–15 MB；调试包，上架需另行签名）。
- iOS `0.2.0`（2026-12-22）：以独立仓库 `books-zh` 全量内容构建安装到 iPad Air 5 并启动；脚本模拟手点回归（WDA/XCUITest 真实触摸）21 项中 20 项通过——搜索与软键盘、长按系统选区菜单「划线 / 写笔记」、划线与删除、原生朗读起播/暂停/停止、旋转重排、按钮返回均实测通过；边缘右滑系统返回、锁屏续播与飞行模式离线已同日真机手测通过（脚本合成拖拽未触发边缘返回系方法局限）。锁屏界面的播放控制按钮未单独核对。详见 `docs/manual-regression.md` 的脚本验证状态。
- 网页端：monorepo 的 `sh scripts/precommit.sh` 全部通过（含完整书稿一致性测试）；用模拟 Capacitor 插件的浏览器端到端测试验证了「原生队列 / 暂停继续 / 停止 / 跨章切 UI 不重启 / 播完」流程。

> 真机安装 iOS 需要 Apple ID（免费 Personal Team 即可，7 天有效）或付费开发者账号；Android 调试 APK 可直接 `adb install`。上架商店需另配图标/隐私说明与正式签名。

## 各端后台配置说明

- **iOS / iPadOS**：`Info.plist` 已加 `UIBackgroundModes: audio`；`NativeTtsPlugin` 启动时把 `AVAudioSession` 设为 `.playback` / `.spokenAudio` 并激活；没有额外的运行时权限弹窗；App Store 审核时说明「听书 / 无障碍朗读」用途。部署目标 iOS 15.0（Xcode 27 模拟器 SDK 的最低要求）。
- **Android**：Manifest 已声明 `FOREGROUND_SERVICE`、`FOREGROUND_SERVICE_MEDIA_PLAYBACK`（Android 14+ 必需）、`POST_NOTIFICATIONS`、`WAKE_LOCK`，以及 `NativeTtsService` 的 `foregroundServiceType="mediaPlayback"`。Android 13+ 第一次开始朗读时会请求通知权限（拒绝也不影响朗读，只是看不到通知栏/锁屏控制）。部分机型需在系统设置里安装中文 TTS 语音包（Google 语音服务或厂商引擎）。
- 版本号：`apps/mobile/package.json`、`package-lock.json`、iOS `MARKETING_VERSION` 与 Android `versionName` 与根 `package.json` 统一（当前 `0.2.0`），由 `scripts/validate-packages.mjs` 校验一致；发版时随四个 npm 包一起递增。`.github/workflows/release.yml` 只打包/发布四个 npm 包，不构建原生 App；发版后仍需在本机按上面的命令重新 `build:web` + `cap sync` 并用 Xcode / Android 工具链签名打包。
