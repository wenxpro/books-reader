import Foundation
import AVFoundation
import MediaPlayer
import UIKit
import Capacitor

// NativeTts — iOS 原生后台朗读插件（AVSpeechSynthesizer + audio 后台模式）
// JS 一次把当前章到全书末尾的分段文本交给原生队列，息屏后由原生继续逐段朗读、跨章连播。
@objc(NativeTtsPlugin)
public class NativeTtsPlugin: CAPPlugin, CAPBridgedPlugin, AVSpeechSynthesizerDelegate, @unchecked Sendable {

    public let identifier = "NativeTtsPlugin"
    public let jsName = "NativeTts"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pause", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "resume", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setRate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVoice", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "nextParagraph", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "prevParagraph", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getVoices", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "previewVoice", returnType: CAPPluginReturnPromise)
    ]

    private struct Segment {
        let paragraph: Int
        let text: String
    }

    private struct Chapter {
        let bookId: String
        let editionId: String
        let n: Int
        let title: String
        let segments: [Segment]
        let paragraphs: [Int]
        let paraOrder: [Int: Int]
    }

    private let synthesizer = AVSpeechSynthesizer()
    private var chapters: [Chapter] = []
    private var chapterIndex = -1
    private var segmentIndex = -1
    private var state = "idle"          // idle | playing | paused
    private var rate: Float = 1.0
    private var voiceURI = ""
    private var currentUtterance: AVSpeechUtterance?
    private var pausedByInterruption = false
    private var loaded = false

    override public func load() {
        super.load()
        if !loaded {
            loaded = true
            synthesizer.delegate = self
            setupRemoteCommands()
            NotificationCenter.default.addObserver(
                self,
                selector: #selector(handleAudioInterruption(_:)),
                name: AVAudioSession.interruptionNotification,
                object: nil
            )
        }
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    // MARK: - JS 接口

    @objc func start(_ call: CAPPluginCall) {
        guard let payloadStr = call.getString("payload"),
              let data = payloadStr.data(using: .utf8),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let rawChapters = root["chapters"] as? [[String: Any]] else {
            call.reject("无效的朗读参数")
            return
        }
        var parsed: [Chapter] = []
        for rc in rawChapters {
            let bookId = rc["bookId"] as? String ?? ""
            let editionId = rc["editionId"] as? String ?? ""
            let n = (rc["n"] as? NSNumber)?.intValue ?? 0
            let title = rc["title"] as? String ?? ""
            guard bookId != "", let rawSegs = rc["segments"] as? [Any] else { continue }
            var segs: [Segment] = []
            var paras: [Int] = []
            var order: [Int: Int] = [:]
            for raw in rawSegs {
                guard let pair = raw as? [Any], pair.count >= 2,
                      let pNum = pair[0] as? NSNumber,
                      let text = pair[1] as? String, !text.isEmpty else { continue }
                let p = pNum.intValue
                if order[p] == nil {
                    order[p] = paras.count
                    paras.append(p)
                }
                segs.append(Segment(paragraph: p, text: text))
            }
            if !segs.isEmpty {
                parsed.append(Chapter(bookId: bookId, editionId: editionId, n: n, title: title, segments: segs, paragraphs: paras, paraOrder: order))
            }
        }
        guard !parsed.isEmpty else {
            call.reject("没有可朗读的正文")
            return
        }
        if let r = root["rate"] as? NSNumber, r.doubleValue > 0 {
            rate = Float(r.doubleValue)
        }
        if let v = root["voiceURI"] as? String {
            voiceURI = v
        }
        stopSynthOnly()
        chapters = parsed
        chapterIndex = 0
        segmentIndex = 0
        pausedByInterruption = false
        state = "playing"
        activateAudioSession()
        emitState()
        updateNowPlaying()
        speakCurrent()
        call.resolve()
    }

    @objc func pause(_ call: CAPPluginCall) {
        pauseInternal()
        call.resolve()
    }

    @objc func resume(_ call: CAPPluginCall) {
        resumeInternal()
        call.resolve()
    }

    @objc func stop(_ call: CAPPluginCall) {
        stopSynthOnly()
        chapters = []
        chapterIndex = -1
        segmentIndex = -1
        pausedByInterruption = false
        state = "idle"
        deactivateAudioSession()
        emitState()
        updateNowPlaying()
        call.resolve()
    }

    @objc func setRate(_ call: CAPPluginCall) {
        if let r = call.getDouble("rate"), r > 0, r <= 4 {
            rate = Float(r)
        }
        call.resolve()
    }

    @objc func setVoice(_ call: CAPPluginCall) {
        voiceURI = call.getString("voiceURI") ?? ""
        call.resolve()
    }

    @objc func nextParagraph(_ call: CAPPluginCall) {
        call.resolve(["moved": jumpParagraph(by: 1)])
    }

    @objc func prevParagraph(_ call: CAPPluginCall) {
        call.resolve(["moved": jumpParagraph(by: -1)])
    }

    @objc func getState(_ call: CAPPluginCall) {
        call.resolve(statePayload())
    }

    private static func isPreferredMandarinVoice(_ v: AVSpeechSynthesisVoice) -> Bool {
        let key = (v.name + " " + v.identifier).lowercased().filter { $0.isLetter || $0.isNumber }
        return key.contains("tingting") || key.contains("yushu") || v.name.contains("婷婷") || v.name.contains("语舒")
    }

    @objc func getVoices(_ call: CAPPluginCall) {
        var voices: [[String: Any]] = []
        let candidates = AVSpeechSynthesisVoice.speechVoices()
            .filter { $0.language.hasPrefix("zh-CN") || $0.language.hasPrefix("zh-Hans") }
            .sorted { $0.quality.rawValue > $1.quality.rawValue }
        let preferred = candidates.filter { NativeTtsPlugin.isPreferredMandarinVoice($0) }
        let picked = preferred.isEmpty ? candidates : preferred
        var seen = Set<String>()
        for v in picked {
            let key = v.name.lowercased().filter { $0.isLetter || $0.isNumber }
            if seen.contains(key) { continue }
            seen.insert(key)
            voices.append([
                "name": v.name,
                "voiceURI": v.identifier,
                "lang": v.language,
                "localService": true,
                "default": false
            ])
        }
        call.resolve(["voices": voices])
    }

    @objc func previewVoice(_ call: CAPPluginCall) {
        let uri = call.getString("voiceURI") ?? ""
        let text = call.getString("text") ?? "床前明月光，疑是地上霜。举头望明月，低头思故乡。"
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            if self.state != "idle" {
                call.reject("正在朗读中，先停止再试听")
                return
            }
            if self.synthesizer.isSpeaking || self.synthesizer.isPaused {
                self.synthesizer.stopSpeaking(at: .immediate)
            }
            let u = AVSpeechUtterance(string: text)
            if !uri.isEmpty, let v = AVSpeechSynthesisVoice(identifier: uri) {
                u.voice = v
            } else if let v = AVSpeechSynthesisVoice(language: "zh-CN") {
                u.voice = v
            }
            u.rate = AVSpeechUtteranceDefaultSpeechRate
            u.volume = 1.0
            self.activateAudioSession()
            self.synthesizer.speak(u)
            call.resolve(["previewing": true])
        }
    }

    // MARK: - 播放核心

    private func currentChapter() -> Chapter? {
        guard chapterIndex >= 0, chapterIndex < chapters.count else { return nil }
        return chapters[chapterIndex]
    }

    private func statePayload() -> [String: Any] {
        if (state == "playing" || state == "paused"),
           let ch = currentChapter(),
           segmentIndex >= 0, segmentIndex < ch.segments.count {
            let seg = ch.segments[segmentIndex]
            return [
                "state": state,
                "chapter": [
                    "bookId": ch.bookId,
                    "editionId": ch.editionId,
                    "n": ch.n,
                    "title": ch.title
                ],
                "chapterIndex": chapterIndex,
                "paragraph": seg.paragraph,
                "paragraphOrdinal": ch.paraOrder[seg.paragraph] ?? 0,
                "paragraphTotal": ch.paragraphs.count
            ]
        }
        return [
            "state": state,
            "chapter": NSNull(),
            "chapterIndex": -1,
            "paragraph": -1,
            "paragraphOrdinal": 0,
            "paragraphTotal": 0
        ]
    }

    private func emitState() {
        notifyListeners("state", data: statePayload())
    }

    private func pickVoice() -> AVSpeechSynthesisVoice? {
        if !voiceURI.isEmpty, let chosen = AVSpeechSynthesisVoice(identifier: voiceURI) {
            return chosen
        }
        if let zhCN = AVSpeechSynthesisVoice(language: "zh-CN") {
            return zhCN
        }
        return AVSpeechSynthesisVoice.speechVoices().first(where: { $0.language.hasPrefix("zh") })
    }

    private func speakCurrent() {
        guard state == "playing", let ch = currentChapter(),
              segmentIndex >= 0, segmentIndex < ch.segments.count else { return }
        let seg = ch.segments[segmentIndex]
        let utterance = AVSpeechUtterance(string: seg.text)
        if let v = pickVoice() {
            utterance.voice = v
        }
        let r = AVSpeechUtteranceDefaultSpeechRate * rate
        utterance.rate = min(AVSpeechUtteranceMaximumSpeechRate, max(AVSpeechUtteranceMinimumSpeechRate, r))
        utterance.pitchMultiplier = 1.0
        utterance.volume = 1.0
        utterance.postUtteranceDelay = 0.05
        currentUtterance = utterance
        synthesizer.speak(utterance)
    }

    private func stopSynthOnly() {
        currentUtterance = nil
        if synthesizer.isSpeaking || synthesizer.isPaused {
            synthesizer.stopSpeaking(at: .immediate)
        }
    }

    private func pauseInternal() {
        guard state == "playing" else { return }
        state = "paused"
        if synthesizer.isSpeaking {
            synthesizer.pauseSpeaking(at: .immediate)
        }
        emitState()
        updateNowPlaying()
    }

    private func resumeInternal() {
        guard state == "paused" else { return }
        state = "playing"
        activateAudioSession()
        emitState()
        updateNowPlaying()
        if synthesizer.isPaused {
            synthesizer.continueSpeaking()
        } else if currentUtterance == nil || !synthesizer.isSpeaking {
            speakCurrent()
        }
    }

    private func jumpParagraph(by delta: Int) -> Bool {
        guard state != "idle", let ch = currentChapter(),
              segmentIndex >= 0, segmentIndex < ch.segments.count else { return false }
        let curParagraph = ch.segments[segmentIndex].paragraph
        guard let ordinal = ch.paraOrder[curParagraph] else { return false }
        let targetOrdinal = ordinal + delta
        guard targetOrdinal >= 0, targetOrdinal < ch.paragraphs.count else { return false }
        let targetParagraph = ch.paragraphs[targetOrdinal]
        guard let targetSeg = ch.segments.firstIndex(where: { $0.paragraph == targetParagraph }) else { return false }
        stopSynthOnly()
        segmentIndex = targetSeg
        if state == "playing" {
            emitState()
            updateNowPlaying()
            speakCurrent()
        } else {
            emitState()
        }
        return true
    }

    private func finishQueue() {
        stopSynthOnly()
        chapters = []
        chapterIndex = -1
        segmentIndex = -1
        state = "idle"
        deactivateAudioSession()
        emitState()
        updateNowPlaying()
        notifyListeners("finish", data: [:])
    }

    // MARK: - AVSpeechSynthesizerDelegate

    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, utterance === self.currentUtterance else { return }
            self.currentUtterance = nil
            guard self.state == "playing", let ch = self.currentChapter() else { return }
            let oldChapter = self.chapterIndex
            let oldParagraph = (self.segmentIndex >= 0 && self.segmentIndex < ch.segments.count) ? ch.segments[self.segmentIndex].paragraph : -1
            self.segmentIndex += 1
            if self.segmentIndex >= ch.segments.count {
                if self.chapterIndex + 1 < self.chapters.count {
                    self.chapterIndex += 1
                    self.segmentIndex = 0
                } else {
                    self.finishQueue()
                    return
                }
            }
            if let nextCh = self.currentChapter(), self.segmentIndex < nextCh.segments.count {
                let nextParagraph = nextCh.segments[self.segmentIndex].paragraph
                if self.chapterIndex != oldChapter || nextParagraph != oldParagraph {
                    self.emitState()
                    self.updateNowPlaying()
                }
                self.speakCurrent()
            } else {
                self.finishQueue()
            }
        }
    }

    public func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        // 停止/跳段/暂停时系统回调，忽略；状态由调用方维护
    }

    // MARK: - 音频会话 / 中断

    private func activateAudioSession() {
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
            try session.setActive(true)
        } catch {
            // 某些环境（如模拟器）可能失败，不影响 continue
        }
    }

    private func deactivateAudioSession() {
        let session = AVAudioSession.sharedInstance()
        try? session.setActive(false, options: [.notifyOthersOnDeactivation])
    }

    @objc private func handleAudioInterruption(_ notification: Notification) {
        guard let info = notification.userInfo,
              let rawType = info[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: rawType) else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            if type == .began {
                if self.state == "playing" {
                    self.pausedByInterruption = true
                    self.pauseInternal()
                }
            } else if type == .ended && self.pausedByInterruption {
                self.pausedByInterruption = false
                let optsRaw = (info[AVAudioSessionInterruptionOptionKey] as? UInt) ?? 0
                let opts = AVAudioSession.InterruptionOptions(rawValue: optsRaw)
                if opts.contains(.shouldResume) {
                    self.resumeInternal()
                }
            }
        }
    }

    // MARK: - 锁屏控制与正在播放

    private func setupRemoteCommands() {
        let center = MPRemoteCommandCenter.shared()
        center.playCommand.isEnabled = true
        center.playCommand.addTarget { [weak self] _ in
            DispatchQueue.main.async { self?.resumeInternal() }
            return .success
        }
        center.pauseCommand.isEnabled = true
        center.pauseCommand.addTarget { [weak self] _ in
            DispatchQueue.main.async { self?.pauseInternal() }
            return .success
        }
        center.togglePlayPauseCommand.isEnabled = true
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            DispatchQueue.main.async {
                guard let self = self else { return }
                if self.state == "playing" { self.pauseInternal() } else if self.state == "paused" { self.resumeInternal() }
            }
            return .success
        }
        center.nextTrackCommand.isEnabled = true
        center.nextTrackCommand.addTarget { [weak self] _ in
            DispatchQueue.main.async { _ = self?.jumpParagraph(by: 1) }
            return .success
        }
        center.previousTrackCommand.isEnabled = true
        center.previousTrackCommand.addTarget { [weak self] _ in
            DispatchQueue.main.async { _ = self?.jumpParagraph(by: -1) }
            return .success
        }
    }

    private func updateNowPlaying() {
        guard state != "idle", let ch = currentChapter(), segmentIndex >= 0, segmentIndex < ch.segments.count else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            return
        }
        let seg = ch.segments[segmentIndex]
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: ch.title.isEmpty ? "books-zh 书房" : ch.title,
            MPMediaItemPropertyArtist: "books-zh 书房",
            MPMediaItemPropertyAlbumTitle: ch.title,
            MPNowPlayingInfoPropertyPlaybackRate: state == "playing" ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: 0,
            MPMediaItemPropertyPlaybackDuration: 0,
            MPNowPlayingInfoPropertyIsLiveStream: true
        ]
        info[MPMediaItemPropertyAlbumTrackNumber] = (ch.paraOrder[seg.paragraph] ?? 0) + 1
        info[MPMediaItemPropertyAlbumTrackCount] = ch.paragraphs.count
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }
}
