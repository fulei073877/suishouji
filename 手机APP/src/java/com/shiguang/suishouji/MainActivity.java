package com.shiguang.suishouji;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.Charset;

public class MainActivity extends Activity {

    private static final String PREF = "app";
    private static final String KEY_SERVER = "server";
    private static final int REQ_FILE = 1001;

    private WebView web;
    private TextView gear;
    private ValueCallback<Uri[]> fileCallback;
    private SharedPreferences sp;
    private long lastBackAt = 0L;
    private boolean errorPageShown = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        sp = getSharedPreferences(PREF, MODE_PRIVATE);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#f4f6fb"));

        web = new WebView(this);
        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        gear = new TextView(this);
        gear.setText("⚙");
        gear.setTextColor(Color.parseColor("#6b7280"));
        gear.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        gear.setGravity(Gravity.CENTER);
        GradientDrawable bg = new GradientDrawable();
        bg.setShape(GradientDrawable.OVAL);
        bg.setColor(Color.parseColor("#eef1f8"));
        gear.setBackground(bg);
        gear.setAlpha(0.85f);
        gear.setVisibility(View.GONE);
        gear.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                showServerDialog(null);
            }
        });
        int size = dp(36);
        int top = dp(10);
        int right = dp(10);
        FrameLayout.LayoutParams gp = new FrameLayout.LayoutParams(size, size);
        gp.gravity = Gravity.TOP | Gravity.END;
        gp.topMargin = top;
        gp.rightMargin = right;
        root.addView(gear, gp);

        setContentView(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setLoadsImagesAutomatically(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " SuishoujiApp/1.0");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        }
        web.setScrollBarStyle(View.SCROLLBARS_INSIDE_OVERLAY);
        web.setBackgroundColor(Color.parseColor("#f4f6fb"));
        web.addJavascriptInterface(new Bridge(), "AndroidApp");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase();
                if ("sjapp".equals(scheme)) {
                    String act = u.getHost() == null ? "" : u.getHost().toLowerCase();
                    if ("retry".equals(act)) {
                        load();
                    } else if ("server".equals(act)) {
                        showServerDialog("填随手记服务端的地址，可带端口，不用写 /m 或 /api");
                    }
                    return true;
                }
                if ("http".equals(scheme) || "https".equals(scheme)) {
                    String host = u.getHost() == null ? "" : u.getHost();
                    String baseHost = Uri.parse(base()).getHost();
                    if (baseHost != null && baseHost.equalsIgnoreCase(host)) {
                        return false;
                    }
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                injectBlobHook();
                injectEntryWatcher();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request.isForMainFrame()) {
                    String detail = "";
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && error != null) {
                        detail = reasonText(error.getErrorCode(), String.valueOf(error.getDescription()));
                    } else if (error != null) {
                        detail = String.valueOf(error.getDescription());
                    }
                    showErrorPage(detail);
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request,
                                            WebResourceResponse res) {
                super.onReceivedHttpError(view, request, res);
                if (request.isForMainFrame() && res != null && res.getStatusCode() >= 400) {
                    showErrorPage("服务器返回 HTTP " + res.getStatusCode()
                            + "（服务可能没启动好）");
                }
            }

            @Override
            public void onReceivedSslError(WebView view, android.webkit.SslErrorHandler handler,
                                           SslError error) {
                handler.cancel();
                showErrorPage("HTTPS 证书校验失败，试试把地址改成 http:// 开头");
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (fileCallback != null) {
                    fileCallback.onReceiveValue(null);
                }
                fileCallback = callback;
                try {
                    startActivityForResult(params.createIntent(), REQ_FILE);
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });

        web.setDownloadListener(new android.webkit.DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition,
                                        String mimeType, long contentLength) {
                if (url != null && url.startsWith("data:")) {
                    return;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                } catch (Exception ignored) {
                }
            }
        });

        if (base().isEmpty()) showServerDialog(null); else load();

        if (getIntent() != null && "com.shiguang.suishouji.SETUP".equals(getIntent().getAction())) {
            showServerDialog("输入新的服务器地址，保存后重新连接");
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null && "com.shiguang.suishouji.SETUP".equals(intent.getAction())) {
            showServerDialog("输入新的服务器地址，保存后重新连接");
        }
    }

    private int dp(int v) {
        return Math.round(getResources().getDisplayMetrics().density * v);
    }

    private String base() {
        String v = sp.getString(KEY_SERVER, "");
        return v == null ? "" : v.trim();
    }

    private void load() {
        String b = base();
        if (b.isEmpty()) { showServerDialog(null); return; }
        errorPageShown = false;
        gear.setVisibility(View.GONE);
        web.loadUrl(entryUrl(b));
    }

    /** 用户可能连 /m、/api 一起粘进来，这里统一补成一个入口地址 */
    private String entryUrl(String b) {
        String v = b == null ? "" : b.trim().replaceAll("/+$", "");
        v = v.replaceAll("(?i)/api$", "");
        if (v.matches("(?i).*/(m|app)$")) return v;
        return v + "/m";
    }

    /** 主框架加载失败时，用 App 自己的提示页替换 WebView 自带的英文错误页 */
    private void showErrorPage(String reason) {
        if (errorPageShown) return;
        errorPageShown = true;
        gear.setVisibility(View.VISIBLE);
        web.loadDataWithBaseURL(null, errorHtml(reason), "text/html", "UTF-8", null);
    }

    private String errorHtml(String reason) {
        String url = esc(entryUrl(base()));
        String why = esc(reason == null || reason.trim().isEmpty() ? "无法连接到服务器" : reason.trim());
        return "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\">"
                + "<style>"
                + "*{box-sizing:border-box}"
                + "body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;"
                + "background:#f4f6fb;font-family:-apple-system,'PingFang SC','Noto Sans SC',sans-serif;"
                + "color:#182033;padding:24px}"
                + ".card{width:100%;max-width:360px;background:#fff;border-radius:20px;padding:26px 22px 22px;"
                + "box-shadow:0 16px 40px rgba(24,32,51,.10);text-align:center}"
                + ".logo{width:52px;height:52px;border-radius:16px;margin:0 auto 14px;display:flex;"
                + "align-items:center;justify-content:center;color:#fff;font-size:26px;font-weight:700;"
                + "background:linear-gradient(135deg,#7c9cff,#9d7cff);box-shadow:0 10px 22px rgba(124,156,255,.35)}"
                + "h1{font-size:17px;margin:0 0 8px;font-weight:600}"
                + "p{margin:0;font-size:13px;line-height:1.6;color:#5b6478}"
                + ".addr{display:inline-block;max-width:100%;margin:14px 0 0;padding:7px 11px;border-radius:9px;"
                + "background:#f1f4fb;font-size:12px;color:#3d4a66;word-break:break-all}"
                + ".reason{margin-top:10px;font-size:12px;color:#8b93a7}"
                + ".btns{display:flex;flex-direction:column;gap:10px;margin-top:22px}"
                + "a.btn{display:block;text-decoration:none;border-radius:12px;padding:12px 14px;"
                + "font-size:14.5px;font-weight:600}"
                + ".primary{background:linear-gradient(135deg,#7c9cff,#9d7cff);color:#fff}"
                + ".ghost{background:#f1f4fb;color:#3d4a66}"
                + "</style></head><body><div class=\"card\">"
                + "<div class=\"logo\">!</div>"
                + "<h1>连不上你的随手记服务器</h1>"
                + "<p>笔记都存在你自己的服务器上，现在这个地址没有响应。</p>"
                + "<div class=\"addr\">" + url + "</div>"
                + "<p class=\"reason\">" + why + "</p>"
                + "<div class=\"btns\">"
                + "<a class=\"btn primary\" href=\"sjapp://retry\""
                + " onclick=\"try{AndroidApp.retry();return false}catch(e){}\">重新连接</a>"
                + "<a class=\"btn ghost\" href=\"sjapp://server\""
                + " onclick=\"try{AndroidApp.openServer();return false}catch(e){}\">修改服务器地址</a>"
                + "</div></div></body></html>";
    }

    private String reasonText(int code, String raw) {
        String t;
        if (code == WebViewClient.ERROR_HOST_LOOKUP) {
            t = "域名解析失败，检查地址里的域名是否写对";
        } else if (code == WebViewClient.ERROR_CONNECT) {
            t = "服务器拒绝连接，端口没开或服务没启动";
        } else if (code == WebViewClient.ERROR_TIMEOUT) {
            t = "连接超时，服务器或网络不通";
        } else if (code == WebViewClient.ERROR_UNSUPPORTED_SCHEME) {
            t = "地址协议不对，应该以 http:// 或 https:// 开头";
        } else if (code == WebViewClient.ERROR_FAILED_SSL_HANDSHAKE) {
            t = "HTTPS 握手失败，试试把地址改成 http:// 开头";
        } else if (code == WebViewClient.ERROR_BAD_URL) {
            t = "地址格式不对，检查有没有多余字符";
        } else {
            t = "网络错误：" + raw;
        }
        return t;
    }

    private static String esc(String s) {
        return s == null ? "" : s.replace("&", "&amp;").replace("<", "&lt;")
                .replace(">", "&gt;").replace("\"", "&quot;");
    }

    private void injectBlobHook() {
        String js = "(function(){if(window.__sjAppHook)return;window.__sjAppHook=true;" +
                "var oc=HTMLAnchorElement.prototype.click;" +
                "HTMLAnchorElement.prototype.click=function(){" +
                "try{if(this.download&&this.href&&this.href.indexOf('blob:')===0&&window.AndroidApp){" +
                "var name=this.download;fetch(this.href).then(function(r){return r.text();})" +
                ".then(function(t){window.AndroidApp.saveFile(name,t);});return;}}catch(e){}" +
                "return oc.apply(this,arguments);};})();";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
            web.evaluateJavascript(js, null);
        } else {
            web.loadUrl("javascript:" + js);
        }
    }

    private void injectEntryWatcher() {
        String js = "(function(){if(window.__sjGearHook)return;window.__sjGearHook=true;" +
                "function upd(){try{var e=document.getElementById('entry');" +
                "var panel=document.getElementById('sj-note-panel');" +
                "var show=!!e&&!panel&&getComputedStyle(e).display!=='none';" +
                "if(window.AndroidApp&&window.AndroidApp.setEntryVisible)window.AndroidApp.setEntryVisible(!!show);" +
                "}catch(err){}}" +
                "setInterval(upd,700);upd();})();";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
            web.evaluateJavascript(js, null);
        } else {
            web.loadUrl("javascript:" + js);
        }
    }

    private void showServerDialog(String hint) {
        final boolean firstRun = base().isEmpty();
        final EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setSingleLine(true);
        input.setText(base());
        input.setHint("https://");
        input.setSelection(input.getText().length());
        int pad = dp(18);
        FrameLayout box = new FrameLayout(this);
        box.setPadding(pad, dp(6), pad, 0);
        box.addView(input, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        AlertDialog.Builder b = new AlertDialog.Builder(this)
                .setTitle("随手记服务器地址")
                .setMessage(hint == null ? "填随手记服务端的地址，可带端口，不用写 /m、/api" : hint)
                .setView(box)
                .setPositiveButton("保存并连接", null)
                .setCancelable(!firstRun);
        if (!firstRun) b.setNegativeButton("取消", null);
        final AlertDialog dlg = b.create();
        dlg.show();
        dlg.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            String v2 = input.getText().toString().trim();
            if (v2.isEmpty()) {
                Toast.makeText(MainActivity.this, "先填服务器地址", Toast.LENGTH_SHORT).show();
                return;
            }
            if (!v2.matches("(?i)^https?://\\S+$")) {
                v2 = "http://" + v2;
            }
            v2 = v2.replaceAll("/+$", "").replaceAll("(?i)/api$", "").replaceAll("(?i)/(m|app)$", "");
            v2 = v2.replaceAll("/+$", "");
            sp.edit().putString(KEY_SERVER, v2).apply();
            dlg.dismiss();
            load();
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            if (fileCallback != null) {
                Uri[] result = null;
                if (resultCode == RESULT_OK && data != null) {
                    if (data.getClipData() != null) {
                        int n = data.getClipData().getItemCount();
                        result = new Uri[n];
                        for (int i = 0; i < n; i++) {
                            result[i] = data.getClipData().getItemAt(i).getUri();
                        }
                    } else if (data.getData() != null) {
                        result = new Uri[]{data.getData()};
                    }
                }
                fileCallback.onReceiveValue(result);
                fileCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastBackAt < 2000) {
            super.onBackPressed();
        } else {
            lastBackAt = now;
            Toast.makeText(this, "再按一次退出", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.destroy();
        }
        super.onDestroy();
    }

    /** 网页里点「导出 md」时，把内容写到手机的「下载」目录 */
    public class Bridge {
        @JavascriptInterface
        public void setEntryVisible(boolean visible) {
            runOnUiThread(() -> gear.setVisibility(visible ? View.VISIBLE : View.GONE));
        }

        /** 错误页上的「重新连接」 */
        @JavascriptInterface
        public void retry() {
            runOnUiThread(() -> load());
        }

        /** 错误页上的「修改服务器地址」 */
        @JavascriptInterface
        public void openServer() {
            runOnUiThread(() -> showServerDialog("填随手记服务端的地址，可带端口，不用写 /m 或 /api"));
        }

        @JavascriptInterface
        public void saveFile(String name, String content) {
            String fileName = (name == null || name.trim().isEmpty()) ? "笔记.md" : name.trim();
            try {
                byte[] bytes = content == null ? new byte[0] : content.getBytes(Charset.forName("UTF-8"));
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
                    cv.put(MediaStore.Downloads.MIME_TYPE, "text/markdown");
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                    if (uri == null) throw new IllegalStateException("无法创建下载文件");
                    OutputStream os = getContentResolver().openOutputStream(uri);
                    if (os == null) throw new IllegalStateException("无法写入下载文件");
                    os.write(bytes);
                    os.close();
                } else {
                    File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                    if (!dir.exists()) dir.mkdirs();
                    File f = new File(dir, fileName);
                    FileOutputStream fos = new FileOutputStream(f);
                    fos.write(bytes);
                    fos.close();
                }
                runOnUiThread(() -> Toast.makeText(MainActivity.this,
                        "已保存到「下载」：" + fileName, Toast.LENGTH_SHORT).show());
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(MainActivity.this,
                        "保存失败：" + e.getMessage(), Toast.LENGTH_LONG).show());
            }
        }
    }
}

