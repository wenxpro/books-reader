package com.bookszh.reader;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.speech.tts.Voice;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.List;
import java.util.Locale;
import org.json.JSONObject;

@CapacitorPlugin(name = "NativeTts")
public class NativeTtsPlugin extends Plugin {

    private NativeTtsController controller;

    private final NativeTtsController.Listener listener = new NativeTtsController.Listener() {
        @Override
        public void onState(JSONObject state) {
            try {
                notifyListeners("state", JSObject.fromJSONObject(state));
            } catch (Exception ignored) { }
        }

        @Override
        public void onFinish() {
            notifyListeners("finish", new JSObject());
        }

        @Override
        public void onError(String message) {
            JSObject o = new JSObject();
            o.put("message", message == null ? "朗读出错" : message);
            notifyListeners("error", o);
        }
    };

    @Override
    public void load() {
        controller = NativeTtsController.getInstance(getContext());
        controller.setListener(listener);
    }

    private void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT < 33) return;
        try {
            if (getActivity() == null) return;
            if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(getActivity(), new String[]{ Manifest.permission.POST_NOTIFICATIONS }, 7791);
            }
        } catch (Exception ignored) { }
    }

    @PluginMethod
    public void start(PluginCall call) {
        String payload = call.getString("payload");
        if (payload == null) {
            call.reject("缺少朗读参数");
            return;
        }
        try {
            JSONObject root = new JSONObject(payload);
            requestNotificationPermission();
            controller.start(root);
            call.resolve();
        } catch (Exception e) {
            call.reject("无效的朗读参数");
        }
    }

    @PluginMethod
    public void pause(PluginCall call) {
        controller.pause();
        call.resolve();
    }

    @PluginMethod
    public void resume(PluginCall call) {
        controller.resume();
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        controller.stop();
        call.resolve();
    }

    @PluginMethod
    public void setRate(PluginCall call) {
        Double r = call.getDouble("rate");
        if (r != null) controller.setRate(r.floatValue());
        call.resolve();
    }

    @PluginMethod
    public void setVoice(PluginCall call) {
        controller.setVoice(call.getString("voiceURI", ""));
        call.resolve();
    }

    @PluginMethod
    public void nextParagraph(PluginCall call) {
        boolean moved = controller.nextParagraph();
        JSObject ret = new JSObject();
        ret.put("moved", moved);
        call.resolve(ret);
    }

    @PluginMethod
    public void prevParagraph(PluginCall call) {
        boolean moved = controller.prevParagraph();
        JSObject ret = new JSObject();
        ret.put("moved", moved);
        call.resolve(ret);
    }

    @PluginMethod
    public void getState(PluginCall call) {
        try {
            call.resolve(JSObject.fromJSONObject(controller.statePayload()));
        } catch (Exception e) {
            call.resolve(new JSObject());
        }
    }

    @PluginMethod
    public void getVoices(PluginCall call) {
        JSArray arr = new JSArray();
        try {
            List<Voice> voices = controller.getChineseVoices();
            for (Voice v : voices) {
                JSObject o = new JSObject();
                Locale loc = v.getLocale();
                String lang = loc == null ? "zh-CN" : loc.toLanguageTag();
                o.put("name", v.getName());
                o.put("voiceURI", v.getName());
                o.put("lang", lang);
                o.put("localService", !v.isNetworkConnectionRequired());
                o.put("default", false);
                arr.put(o);
            }
        } catch (Exception ignored) { }
        JSObject ret = new JSObject();
        try {
            ret.put("voices", arr);
        } catch (Exception ignored) { }
        call.resolve(ret);
    }

    @PluginMethod
    public void previewVoice(PluginCall call) {
        String uri = call.getString("voiceURI", "");
        String text = call.getString("text", "床前明月光，疑是地上霜。举头望明月，低头思故乡。");
        if (!"idle".equals(controller.getState())) {
            call.reject("正在朗读中，先停止再试听");
            return;
        }
        controller.previewVoice(uri, text);
        JSObject ret = new JSObject();
        ret.put("previewing", true);
        call.resolve(ret);
    }
}
