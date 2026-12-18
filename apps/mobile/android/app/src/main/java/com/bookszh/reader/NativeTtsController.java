package com.bookszh.reader;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.util.Log;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 原生 Android 朗读控制器：TextToSpeech + 朗读队列 + 前台服务。
 * 队列由 JS 一次性传来（当前章到全书末尾），息屏后由前台服务保持进程并逐段、跨章朗读。
 */
public class NativeTtsController implements TextToSpeech.OnInitListener {

    public interface Listener {
        void onState(JSONObject state);
        void onFinish();
        void onError(String message);
    }

    private static final String TAG = "NativeTts";
    private static NativeTtsController instance;

    public static synchronized NativeTtsController getInstance(Context context) {
        if (instance == null) {
            instance = new NativeTtsController(context.getApplicationContext());
        }
        return instance;
    }

    private static class Segment {
        int paragraph;
        String text;
        Segment(int paragraph, String text) { this.paragraph = paragraph; this.text = text; }
    }

    private static class Chapter {
        String bookId;
        String editionId;
        String title;
        int n;
        List<Segment> segments = new ArrayList<>();
        List<Integer> paragraphs = new ArrayList<>();
        Map<Integer, Integer> paraOrder = new LinkedHashMap<>();
    }

    private final Context appContext;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private Listener listener;

    private TextToSpeech tts;
    private boolean ttsReady = false;
    private boolean ttsFailed = false;
    private boolean languageOk = false;

    private final List<Chapter> chapters = new ArrayList<>();
    private int chapterIndex = -1;
    private int segmentIndex = -1;
    private String state = "idle"; // idle | playing | paused
    private float rate = 1f;
    private String voiceURI = "";
    private String activeUtteranceId = null;
    private int utteranceSeq = 0;
    private JSONObject pendingRoot = null;

    private PowerManager.WakeLock wakeLock;
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private Object audioFocusListenerTag;

    private final UtteranceProgressListener utteranceListener = new UtteranceProgressListener() {
        @Override public void onStart(String utteranceId) { }

        @Override public void onDone(String utteranceId) {
            mainHandler.post(() -> {
                if (utteranceId == null || !utteranceId.equals(activeUtteranceId)) return;
                if (!"playing".equals(state)) return;
                activeUtteranceId = null;
                advanceSegment();
            });
        }

        @Override public void onError(String utteranceId) {
            mainHandler.post(() -> {
                if (utteranceId == null || !utteranceId.equals(activeUtteranceId)) return;
                notifyError("朗读中断了，请再点一次播放");
                stopInternal();
            });
        }

        @Override public void onError(String utteranceId, int errorCode) {
            onError(utteranceId);
        }
    };

    private NativeTtsController(Context context) {
        this.appContext = context;
        tts = new TextToSpeech(appContext, this);
    }

    public void setListener(Listener listener) {
        this.listener = listener;
        if (listener != null && !"idle".equals(state)) {
            mainHandler.post(() -> {
                if (this.listener != null) this.listener.onState(buildStatePayload());
            });
        }
    }

    @Override
    public void onInit(int status) {
        mainHandler.post(() -> {
            if (status == TextToSpeech.SUCCESS) {
                ttsReady = true;
                tts.setOnUtteranceProgressListener(utteranceListener);
                tts.setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build());
                int res = tts.setLanguage(Locale.CHINA);
                if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                    res = tts.setLanguage(Locale.SIMPLIFIED_CHINESE);
                }
                languageOk = !(res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED);
                tts.setSpeechRate(clampRate(rate));
                if (!languageOk) {
                    pendingRoot = null;
                    notifyError("系统缺少中文语音引擎或语音包，请在系统设置中安装");
                } else if (pendingRoot != null) {
                    JSONObject root = pendingRoot;
                    pendingRoot = null;
                    startInternal(root);
                }
            } else {
                ttsFailed = true;
                notifyError("系统语音引擎初始化失败");
            }
        });
    }

    // ---------- 对外接口（主线程） ----------

    public void start(final JSONObject root) {
        mainHandler.post(() -> {
            if (ttsFailed) {
                notifyError("系统语音引擎初始化失败");
                return;
            }
            if (!ttsReady) {
                pendingRoot = root;
                return;
            }
            if (!languageOk) {
                notifyError("系统缺少中文语音引擎或语音包，请在系统设置中安装");
                return;
            }
            startInternal(root);
        });
    }

    public void pause() {
        mainHandler.post(this::pauseInternal);
    }

    public void resume() {
        mainHandler.post(this::resumeInternal);
    }

    public void toggleFromNotification() {
        mainHandler.post(() -> {
            if ("playing".equals(state)) pauseInternal();
            else if ("paused".equals(state)) resumeInternal();
        });
    }

    public void stop() {
        mainHandler.post(() -> stopInternalWithEvents(true));
    }

    public void stopFromNotification() {
        mainHandler.post(() -> stopInternalWithEvents(true));
    }

    public void nextFromNotification() {
        mainHandler.post(() -> jumpParagraphInternal(1));
    }

    public void prevFromNotification() {
        mainHandler.post(() -> jumpParagraphInternal(-1));
    }

    public void setRate(float value) {
        if (value > 0 && value <= 4) {
            rate = value;
            mainHandler.post(() -> { if (ttsReady) tts.setSpeechRate(clampRate(rate)); });
        }
    }

    public void setVoice(String uri) {
        voiceURI = uri == null ? "" : uri;
    }

    public boolean nextParagraph() {
        return jumpParagraphInternal(1);
    }

    public boolean prevParagraph() {
        return jumpParagraphInternal(-1);
    }

    public JSONObject statePayload() {
        return buildStatePayload();
    }

    public List<Voice> getChineseVoices() {
        List<Voice> out = new ArrayList<>();
        if (tts == null) return out;
        try {
            if (!ttsReady) return out;
            Set<Voice> voices = tts.getVoices();
            if (voices == null) return out;
            for (Voice v : voices) {
                Locale loc = v.getLocale();
                if (loc != null && loc.getLanguage() != null && loc.getLanguage().toLowerCase(Locale.ROOT).startsWith("zh")) {
                    out.add(v);
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "getVoices failed", e);
        }
        return out;
    }

    /** 试听：用系统语音引擎念一句示例（不影响朗读队列）。 */
    public void previewVoice(final String uri, final String text) {
        mainHandler.post(() -> {
            if (!"idle".equals(state)) return;
            if (tts == null || !ttsReady) {
                notifyError("系统语音引擎未就绪");
                return;
            }
            try {
                if (uri != null && !uri.isEmpty()) {
                    Set<Voice> voices = tts.getVoices();
                    if (voices != null) {
                        for (Voice v : voices) {
                            if (uri.equals(v.getName())) { tts.setVoice(v); break; }
                        }
                    }
                } else {
                    tts.setLanguage(Locale.CHINA);
                }
                tts.setSpeechRate(clampRate(rate));
                tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "preview-" + System.nanoTime());
            } catch (Exception e) {
                Log.w(TAG, "preview failed", e);
            }
        });
    }

    // ---------- 内部实现 ----------

    private float clampRate(float r) {
        if (r < 0.5f) return 0.5f;
        if (r > 2.0f) return 2.0f;
        return r;
    }

    private void startInternal(JSONObject root) {
        List<Chapter> parsed = new ArrayList<>();
        JSONArray rawChapters = root.optJSONArray("chapters");
        if (rawChapters != null) {
            for (int i = 0; i < rawChapters.length(); i++) {
                JSONObject rc = rawChapters.optJSONObject(i);
                if (rc == null) continue;
                Chapter ch = new Chapter();
                ch.bookId = rc.optString("bookId", "");
                ch.editionId = rc.optString("editionId", "");
                ch.n = rc.optInt("n", 0);
                ch.title = rc.optString("title", "");
                JSONArray rawSegs = rc.optJSONArray("segments");
                if (rawSegs == null) continue;
                for (int j = 0; j < rawSegs.length(); j++) {
                    JSONArray pair = rawSegs.optJSONArray(j);
                    if (pair == null || pair.length() < 2) continue;
                    int p = pair.optInt(0, -1);
                    String text = pair.optString(1, "");
                    if (p < 0 || text.isEmpty()) continue;
                    if (!ch.paraOrder.containsKey(p)) {
                        ch.paraOrder.put(p, ch.paragraphs.size());
                        ch.paragraphs.add(p);
                    }
                    ch.segments.add(new Segment(p, text));
                }
                if (!ch.segments.isEmpty()) parsed.add(ch);
            }
        }
        if (parsed.isEmpty()) {
            notifyError("没有可朗读的正文");
            return;
        }
        double r = root.optDouble("rate", 1.0);
        if (r > 0) {
            rate = (float) r;
            tts.setSpeechRate(clampRate(rate));
        }
        voiceURI = root.optString("voiceURI", "");
        stopTtsOnly();
        chapters.clear();
        chapters.addAll(parsed);
        chapterIndex = 0;
        segmentIndex = 0;
        state = "playing";
        acquireAudioFocus();
        acquireWakeLock();
        NativeTtsService.ensureRunning(appContext);
        emitState();
        NativeTtsService.updateNotification(appContext);
        speakCurrent();
    }

    private void emitState() {
        Listener l = listener;
        if (l != null) l.onState(buildStatePayload());
    }

    private JSONObject buildStatePayload() {
        JSONObject o = new JSONObject();
        try {
            if (("playing".equals(state) || "paused".equals(state)) && chapterIndex >= 0 && chapterIndex < chapters.size()) {
                Chapter ch = chapters.get(chapterIndex);
                if (segmentIndex >= 0 && segmentIndex < ch.segments.size()) {
                    Segment seg = ch.segments.get(segmentIndex);
                    JSONObject chapterObj = new JSONObject();
                    chapterObj.put("bookId", ch.bookId);
                    chapterObj.put("editionId", ch.editionId);
                    chapterObj.put("n", ch.n);
                    chapterObj.put("title", ch.title);
                    o.put("state", state);
                    o.put("chapter", chapterObj);
                    o.put("chapterIndex", chapterIndex);
                    o.put("paragraph", seg.paragraph);
                    Integer ord = ch.paraOrder.get(seg.paragraph);
                    o.put("paragraphOrdinal", ord == null ? 0 : ord);
                    o.put("paragraphTotal", ch.paragraphs.size());
                    return o;
                }
            }
            o.put("state", state);
            o.put("chapter", JSONObject.NULL);
            o.put("chapterIndex", -1);
            o.put("paragraph", -1);
            o.put("paragraphOrdinal", 0);
            o.put("paragraphTotal", 0);
        } catch (Exception e) {
            Log.w(TAG, "build state failed", e);
        }
        return o;
    }

    public String getTitle() {
        if (chapterIndex >= 0 && chapterIndex < chapters.size()) {
            String t = chapters.get(chapterIndex).title;
            if (t != null && !t.isEmpty()) return t;
        }
        return "books-zh 书房";
    }

    public String getNotificationText() {
        if (chapterIndex >= 0 && chapterIndex < chapters.size()) {
            Chapter ch = chapters.get(chapterIndex);
            if (segmentIndex >= 0 && segmentIndex < ch.segments.size()) {
                Segment seg = ch.segments.get(segmentIndex);
                Integer ord = ch.paraOrder.get(seg.paragraph);
                String prefix = "playing".equals(state) ? "正在朗读" : "已暂停";
                return prefix + " · 第 " + ((ord == null ? 0 : ord) + 1) + " / " + ch.paragraphs.size() + " 段";
            }
        }
        return "";
    }

    public String getState() {
        return state;
    }

    private void speakCurrent() {
        if (!"playing".equals(state) || !ttsReady) return;
        if (chapterIndex < 0 || chapterIndex >= chapters.size()) return;
        Chapter ch = chapters.get(chapterIndex);
        if (segmentIndex < 0 || segmentIndex >= ch.segments.size()) return;
        applyVoice();
        Segment seg = ch.segments.get(segmentIndex);
        utteranceSeq += 1;
        String id = "tts-" + utteranceSeq;
        activeUtteranceId = id;
        int res = tts.speak(seg.text, TextToSpeech.QUEUE_FLUSH, null, id);
        if (res == TextToSpeech.ERROR) {
            notifyError("朗读启动失败");
        }
    }

    private void applyVoice() {
        if (tts == null) return;
        if (voiceURI == null || voiceURI.isEmpty()) {
            tts.setLanguage(Locale.CHINA);
            return;
        }
        try {
            Set<Voice> voices = tts.getVoices();
            if (voices != null) {
                for (Voice v : voices) {
                    if (voiceURI.equals(v.getName())) {
                        tts.setVoice(v);
                        return;
                    }
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "applyVoice failed", e);
        }
    }

    private void advanceSegment() {
        if (!"playing".equals(state)) return;
        if (chapterIndex < 0 || chapterIndex >= chapters.size()) return;
        Chapter ch = chapters.get(chapterIndex);
        int oldChapter = chapterIndex;
        int oldParagraph = (segmentIndex >= 0 && segmentIndex < ch.segments.size()) ? ch.segments.get(segmentIndex).paragraph : -1;
        segmentIndex += 1;
        if (segmentIndex >= ch.segments.size()) {
            if (chapterIndex + 1 < chapters.size()) {
                chapterIndex += 1;
                segmentIndex = 0;
            } else {
                finishQueue();
                return;
            }
        }
        Chapter nextCh = chapters.get(chapterIndex);
        int newParagraph = nextCh.segments.get(segmentIndex).paragraph;
        if (chapterIndex != oldChapter || newParagraph != oldParagraph) {
            emitState();
            NativeTtsService.updateNotification(appContext);
        }
        speakCurrent();
    }

    private void pauseInternal() {
        if (!"playing".equals(state)) return;
        stopTtsOnly();
        state = "paused";
        releaseWakeLock();
        emitState();
        NativeTtsService.updateNotification(appContext);
    }

    private void resumeInternal() {
        if (!"paused".equals(state)) return;
        state = "playing";
        acquireAudioFocus();
        acquireWakeLock();
        emitState();
        NativeTtsService.updateNotification(appContext);
        speakCurrent();
    }

    private boolean jumpParagraphInternal(int delta) {
        if ("idle".equals(state) || chapterIndex < 0 || chapterIndex >= chapters.size()) return false;
        Chapter ch = chapters.get(chapterIndex);
        if (segmentIndex < 0 || segmentIndex >= ch.segments.size()) return false;
        int curP = ch.segments.get(segmentIndex).paragraph;
        Integer ordObj = ch.paraOrder.get(curP);
        if (ordObj == null) return false;
        int targetOrd = ordObj + delta;
        if (targetOrd < 0 || targetOrd >= ch.paragraphs.size()) return false;
        int targetPara = ch.paragraphs.get(targetOrd);
        int targetSeg = -1;
        for (int i = 0; i < ch.segments.size(); i++) {
            if (ch.segments.get(i).paragraph == targetPara) { targetSeg = i; break; }
        }
        if (targetSeg < 0) return false;
        stopTtsOnly();
        segmentIndex = targetSeg;
        if ("playing".equals(state)) {
            emitState();
            NativeTtsService.updateNotification(appContext);
            speakCurrent();
        } else {
            emitState();
            NativeTtsService.updateNotification(appContext);
        }
        return true;
    }

    private void stopTtsOnly() {
        activeUtteranceId = null;
        if (tts != null) {
            try { tts.stop(); } catch (Exception ignored) { }
        }
    }

    private void stopInternalWithEvents(boolean notifyStop) {
        stopTtsOnly();
        boolean wasActive = !"idle".equals(state);
        chapters.clear();
        chapterIndex = -1;
        segmentIndex = -1;
        state = "idle";
        releaseAudioFocus();
        releaseWakeLock();
        emitState();
        NativeTtsService.stop(appContext);
        if (!wasActive && notifyStop) return;
    }

    private void stopInternal() {
        stopInternalWithEvents(false);
    }

    private void finishQueue() {
        stopTtsOnly();
        chapters.clear();
        chapterIndex = -1;
        segmentIndex = -1;
        state = "idle";
        releaseAudioFocus();
        releaseWakeLock();
        emitState();
        NativeTtsService.stop(appContext);
        Listener l = listener;
        if (l != null) l.onFinish();
    }

    private void notifyError(String message) {
        Listener l = listener;
        if (l != null) l.onError(message == null ? "朗读出错" : message);
    }

    // ---------- 音频焦点 / WakeLock ----------

    private void acquireAudioFocus() {
        try {
            if (audioManager == null) audioManager = (AudioManager) appContext.getSystemService(Context.AUDIO_SERVICE);
            if (audioManager == null) return;
            AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build();
            if (Build.VERSION.SDK_INT >= 26) {
                AudioFocusRequest.Builder b = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                        .setAudioAttributes(attrs)
                        .setWillPauseWhenDucked(true)
                        .setOnAudioFocusChangeListener(focusChange -> { });
                focusRequest = b.build();
                audioManager.requestAudioFocus(focusRequest);
            } else {
                audioManager.requestAudioFocus(null, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
            }
        } catch (Exception e) {
            Log.w(TAG, "requestAudioFocus failed", e);
        }
    }

    private void releaseAudioFocus() {
        try {
            if (audioManager == null) return;
            if (Build.VERSION.SDK_INT >= 26 && focusRequest != null) {
                audioManager.abandonAudioFocusRequest(focusRequest);
                focusRequest = null;
            } else {
                audioManager.abandonAudioFocus(null);
            }
        } catch (Exception ignored) { }
    }

    private void acquireWakeLock() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) appContext.getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "bookszh:native-tts");
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null && !wakeLock.isHeld()) wakeLock.acquire();
        } catch (Exception e) {
            Log.w(TAG, "acquireWakeLock failed", e);
        }
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Exception ignored) { }
    }
}
