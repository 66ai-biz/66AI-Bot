package com.ai66.bot;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.view.KeyEvent;
import android.view.Menu;
import android.view.MenuItem;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/**
 * 66AI Bot mobile shell.
 * Runs the shared 66AI Chat web front end and points its /api/* calls to a configured
 * 66AI Chat server (cloud or LAN). Seedance media generation and remote computer-use
 * are available through the same unified backend; direct local GUI control stays on desktop.
 */
public class MainActivity extends Activity {
    private static final String PREFS = "66ai_bot_mobile";
    private static final String KEY_SERVER = "server_url";
    private static final String ASSET_INDEX = "file:///android_asset/index.html";
    private static final int REQ_FILE = 1001;

    private WebView web;
    private SharedPreferences prefs;
    private ValueCallback<Uri[]> filePathCallback;

    public static class Bridge {
        private final MainActivity activity;
        Bridge(MainActivity activity) { this.activity = activity; }

        @JavascriptInterface
        public String getServerUrl() { return activity.getServerUrl(); }

        @JavascriptInterface
        public void setServerUrl(String url) { activity.setServerUrl(url); }

        @JavascriptInterface
        public void openServerSettings() { activity.runOnUiThread(activity::showServerDialog); }

        @JavascriptInterface
        public String getCapabilities() {
            return "[\"66ai-chat\",\"seedance\",\"computer-use-remote\"]";
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setUserAgentString(s.getUserAgentString() + " 66AIBotMobile/0.2.25");

        web.addJavascriptInterface(new Bridge(this), "AndroidBridge");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, android.webkit.WebResourceRequest request) {
                if (ASSET_INDEX.equals(request.getUrl().toString())) {
                    return injectedIndex();
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, android.webkit.WebResourceRequest request) {
                Uri uri = request.getUrl();
                if ("http".equals(uri.getScheme()) || "https".equals(uri.getScheme())) {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    return true;
                }
                return false;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                filePathCallback = callback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                startActivityForResult(Intent.createChooser(intent, "选择文件"), REQ_FILE);
                return true;
            }
        });

        if (getServerUrl().isEmpty()) {
            showServerDialog();
        } else {
            loadApp();
        }
    }

    private WebResourceResponse injectedIndex() {
        try (InputStream in = getAssets().open("index.html")) {
            String html = new String(in.readAllBytes(), StandardCharsets.UTF_8);
            String base = getServerUrl().replaceAll("/+$", "");
            String inject = "<script>window.__66AI_API_BASE__=" + jsString(base) + ";" +
                    "window.__66AI_MOBILE__={capabilities:['66ai-chat','seedance','computer-use-remote']};" +
                    "(function(){var f=window.fetch.bind(window);window.fetch=function(i,o){" +
                    "var b=window.__66AI_API_BASE__;if(b&&typeof i==='string'&&i.indexOf('/api/')===0){" +
                    "return f(b+i,o);}return f(i,o);};})();</script>";
            int pos = html.indexOf("</head>");
            if (pos > 0) html = html.substring(0, pos) + inject + html.substring(pos);
            else html = inject + html;
            return new WebResourceResponse("text/html", "utf-8", new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            Log.e("66AIBot", "index injection failed", e);
            return null;
        }
    }

    private static String jsString(String s) {
        return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n") + "\"";
    }

    private void loadApp() {
        web.loadUrl(ASSET_INDEX);
    }

    String getServerUrl() {
        return prefs.getString(KEY_SERVER, "").trim();
    }

    void setServerUrl(String url) {
        String clean = url == null ? "" : url.trim().replaceAll("/+$", "");
        prefs.edit().putString(KEY_SERVER, clean).apply();
    }

    void showServerDialog() {
        final EditText input = new EditText(this);
        input.setHint("https://your-chat-server 或 http://192.168.1.x:3000");
        input.setText(getServerUrl());
        input.setSingleLine(true);
        new AlertDialog.Builder(this)
                .setTitle("66AI Bot 服务器地址")
                .setMessage("填写 66AI Chat 服务端地址（云端或局域网）。聊天、生视频与远程电脑操控均由该服务提供。")
                .setView(input)
                .setPositiveButton("保存并连接", (d, w) -> {
                    String url = input.getText().toString().trim();
                    if (!url.startsWith("http://") && !url.startsWith("https://")) {
                        Toast.makeText(this, "地址需以 http:// 或 https:// 开头", Toast.LENGTH_SHORT).show();
                        return;
                    }
                    setServerUrl(url);
                    loadApp();
                })
                .setNegativeButton("取消", (d, w) -> {
                    if (getServerUrl().isEmpty()) loadApp();
                })
                .show();
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        menu.add(0, 1, 0, "服务器设置");
        menu.add(0, 2, 1, "能力说明");
        menu.add(0, 3, 2, "重新加载");
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == 1) showServerDialog();
        else if (item.getItemId() == 2) {
            new AlertDialog.Builder(this)
                    .setTitle("已整合能力")
                    .setMessage("66AI Chat：账号、官方模型、连续对话与社区\n" +
                            "Seedance 生视频：1080P/4K、10 秒、横竖屏、百秒动画\n" +
                            "Computer Use：桌面端直接操控本机 GUI；手机端通过远程/云电脑入口调用\n\n" +
                            "服务端：" + (getServerUrl().isEmpty() ? "未配置" : getServerUrl()))
                    .setPositiveButton("知道了", null)
                    .show();
        } else if (item.getItemId() == 3) loadApp();
        return true;
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE && filePathCallback != null) {
            Uri[] results = null;
            if (resultCode == Activity.RESULT_OK && data != null && data.getData() != null) {
                results = new Uri[]{data.getData()};
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && web.canGoBack()) {
            web.goBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }
}
