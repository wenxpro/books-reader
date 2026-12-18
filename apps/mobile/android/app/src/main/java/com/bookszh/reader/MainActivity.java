package com.bookszh.reader;

import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativeTtsPlugin.class);
        super.onCreate(savedInstanceState);

        // 软键盘以 edge-to-edge 覆盖 WebView 时，把 IME 高度（去掉系统栏已占的底边）同步给页面，用于抽屉避让
        View root = findViewById(android.R.id.content);
        if (root != null) {
            ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
                int ime = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
                int bars = insets.getInsets(WindowInsetsCompat.Type.systemBars()).bottom;
                int keyboardPx = Math.max(0, ime - bars);
                float density = getResources().getDisplayMetrics().density;
                int keyboardCss = Math.round(keyboardPx / density);
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView != null) {
                    webView.evaluateJavascript(
                        "window.__setKeyboardInset && window.__setKeyboardInset(" + keyboardCss + ")",
                        null
                    );
                }
                return insets;
            });
            ViewCompat.requestApplyInsets(root);
        }

        // 全面屏返回手势（含 Android 13+ 预测性返回）：先按页面历史后退，退到书架/首页再退出 App
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                }
            }
        });
    }
}
