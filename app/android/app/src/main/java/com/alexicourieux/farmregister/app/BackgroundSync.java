// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package com.alexicourieux.farmregister.app;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewClientCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import java.io.IOException;
import java.io.InputStream;
import java.lang.ref.WeakReference;
import java.util.Collections;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Sync while the app is closed (ADR 0011). A periodic WorkManager job runs the app's own sync: in
 * the app's page if the app is still in memory, else in a hidden web view that loads the app with
 * `?background-sync` from the same origin (https://localhost), so it reads the same databases.
 * The two pages never run together: the app's page holds a storage lock, and opening the app stops
 * the hidden page first. Only counts are logged, never anything from the farm's records.
 */
public final class BackgroundSync {
    static final String TAG = "FarmBackgroundSync";
    private static final String PREFS = "background_sync";
    private static final String KEY_ENABLED = "enabled";
    private static final String WORK_NAME = "farm-register-background-sync";
    private static final String ORIGIN = "https://localhost";
    /** WorkManager allows 15 minutes at least; Android stretches it further to save battery. */
    private static final long INTERVAL_MINUTES = 30;

    private static WeakReference<MainActivity> activity = new WeakReference<>(null);
    @Nullable private static WebView hidden;
    @Nullable private static Runnable onDone;
    /** The run in progress: a report for another one (late, after a timeout) is ignored. */
    @Nullable private static String currentRun;

    private BackgroundSync() {}

    // --- The setting and the schedule ------------------------------------------------------

    /** On by default: people expect their entries to reach the others without opening the app. */
    static boolean isEnabled(Context context) {
        return prefs(context).getBoolean(KEY_ENABLED, true);
    }

    static void setEnabled(Context context, boolean enabled) {
        prefs(context).edit().putBoolean(KEY_ENABLED, enabled).apply();
        applySchedule(context);
    }

    /** Schedules the job if the setting is on (keeping the running schedule), cancels it otherwise. */
    static void applySchedule(Context context) {
        WorkManager work = WorkManager.getInstance(context.getApplicationContext());
        if (!isEnabled(context)) {
            work.cancelUniqueWork(WORK_NAME);
            return;
        }
        Constraints constraints = new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).setRequiresBatteryNotLow(true).build();
        PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(BackgroundSyncWorker.class, INTERVAL_MINUTES, TimeUnit.MINUTES).setConstraints(constraints).build();
        work.enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.KEEP, request);
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    // --- The app's activity ----------------------------------------------------------------

    static void activityCreated(MainActivity a) {
        activity = new WeakReference<>(a);
    }

    static void activityDestroyed(MainActivity a) {
        if (activity.get() == a) activity = new WeakReference<>(null);
    }

    // --- One run (main thread) -------------------------------------------------------------

    /** Starts a sync and calls `done` when the page reports it, or at once if it can't run. Main thread only. */
    static void run(Context context, Runnable done) {
        if (onDone != null) {
            // Another run (the periodic job and a manual one) is still going: leave it alone.
            Log.i(TAG, "a sync is already running");
            done.run();
            return;
        }
        String run = UUID.randomUUID().toString();
        onDone = done;
        currentRun = run;
        MainActivity a = activity.get();
        WebView appView = a != null && a.getBridge() != null ? a.getBridge().getWebView() : null;
        if (appView != null) {
            // The app is in memory: its page syncs (it holds the storage) and reports through the plugin.
            appView.evaluateJavascript(
                "(function(){ if (typeof window.farmRegisterBackgroundSync !== 'function') return false; window.farmRegisterBackgroundSync('" + run + "'); return true; })()",
                (started) -> {
                    if (!"true".equals(started)) finish(run, "busy (app page without background sync)");
                }
            );
            return;
        }
        startHidden(context.getApplicationContext(), run);
    }

    /** The page's report, from the hidden page or from the app's plugin. */
    static void reportDone(String report) {
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                JSONObject r = new JSONObject(report);
                // Logged field by field: only the status and counts, whatever the page sent.
                String summary = r.optString("status", "?") + " farms=" + r.optInt("farms") + " synced=" + r.optInt("synced") + " offline=" + r.optInt("offline") + " failed=" + r.optInt("failed");
                finish(r.optString("run", ""), summary);
            } catch (JSONException e) {
                Log.w(TAG, "unreadable report ignored");
            }
        });
    }

    /** Stops a hidden sync at once: the app is being opened, or the job ran out of time. Main thread only. */
    static void stopHidden() {
        if (hidden != null) {
            hidden.stopLoading();
            hidden.destroy();
            hidden = null;
            Log.i(TAG, "hidden page stopped");
        }
        end();
    }

    private static void finish(String run, String summary) {
        if (currentRun == null || !currentRun.equals(run)) {
            Log.i(TAG, "report of an earlier run ignored");
            return;
        }
        Log.i(TAG, "sync finished: " + summary);
        if (hidden != null) {
            hidden.destroy();
            hidden = null;
        }
        end();
    }

    private static void end() {
        currentRun = null;
        Runnable done = onDone;
        onDone = null;
        if (done != null) done.run();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private static void startHidden(Context context, String run) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            // A very old system WebView: no safe way for the page to report. The app syncs when opened.
            finish(run, "busy (WebView too old)");
            return;
        }
        WebViewAssetLoader loader = new WebViewAssetLoader.Builder().setDomain("localhost").addPathHandler("/", new PublicAssets(context)).build();
        WebView view = new WebView(context);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        view.setWebViewClient(
            new WebViewClientCompat() {
                @Override
                public WebResourceResponse shouldInterceptRequest(@NonNull WebView v, @NonNull WebResourceRequest request) {
                    return loader.shouldInterceptRequest(request.getUrl());
                }

                /** The hidden page never leaves the app's own files. */
                @Override
                public boolean shouldOverrideUrlLoading(@NonNull WebView v, @NonNull WebResourceRequest request) {
                    Uri url = request.getUrl();
                    return !"https".equals(url.getScheme()) || !"localhost".equals(url.getHost());
                }
            }
        );
        // The page's console stays out of the system log: an error could quote a farm's data.
        view.setWebChromeClient(
            new WebChromeClient() {
                @Override
                public boolean onConsoleMessage(ConsoleMessage message) {
                    return true;
                }
            }
        );
        // The report channel, open to the app's own origin only.
        WebViewCompat.addWebMessageListener(
            view,
            "FarmRegisterBackground",
            Collections.singleton(ORIGIN),
            (v, message, origin, isMainFrame, reply) -> {
                String data = message.getData();
                if (!isMainFrame || data == null) return;
                if (data.contains("\"secrets.")) answerSecrets(context, v, data, reply);
                else reportDone(data);
            }
        );
        hidden = view;
        Log.i(TAG, "hidden page started");
        view.loadUrl(ORIGIN + "/?background-sync=" + run);
    }

    /**
     * The hidden page's access to the account tokens (ADR 0014): it has no Capacitor bridge, so it
     * asks over the channel opened for the app's own origin. Off the main thread; answered on it.
     */
    private static void answerSecrets(Context context, WebView page, String request, JavaScriptReplyProxy reply) {
        Handler main = new Handler(Looper.getMainLooper());
        new Thread(() -> {
            JSONObject answer = new JSONObject();
            String type = "?";
            try {
                JSONObject r = new JSONObject(request);
                type = r.optString("type");
                // The page matches each answer to its request.
                answer.put("id", r.optString("id"));
                if ("secrets.getAll".equals(type)) {
                    answer.put("values", new JSONObject(SecureTokens.all(context)));
                } else if ("secrets.set".equals(type) && r.has("key") && r.has("value")) {
                    SecureTokens.put(context, r.getString("key"), r.getString("value"));
                } else if ("secrets.remove".equals(type) && r.has("key")) {
                    SecureTokens.remove(context, r.getString("key"));
                } else {
                    throw new IllegalArgumentException("unknown request");
                }
                answer.put("ok", true);
            } catch (Exception e) {
                try {
                    answer.put("ok", false);
                } catch (JSONException ignored) {
                    // A literal key: can't fail.
                }
            }
            // The request's type only: never a key or a value.
            Log.i(TAG, "secure store: " + type + (answer.optBoolean("ok") ? "" : " refused"));
            String text = answer.toString();
            main.post(() -> {
                // Only to the page that asked, if it is still the hidden page.
                if (hidden == page) reply.postMessage(text);
            });
        }).start();
    }

    /** The app's files (assets/public), served as Capacitor serves them: index.html for any page. */
    private static final class PublicAssets implements WebViewAssetLoader.PathHandler {
        private final Context context;

        PublicAssets(Context context) {
            this.context = context;
        }

        @Nullable
        @Override
        public WebResourceResponse handle(@NonNull String path) {
            String file = path.isEmpty() || path.endsWith("/") ? path + "index.html" : path;
            try {
                InputStream in = context.getAssets().open("public/" + file);
                return new WebResourceResponse(mimeOf(file), null, in);
            } catch (IOException notFound) {
                if (file.contains(".")) return null;
                try {
                    return new WebResourceResponse("text/html", "utf-8", context.getAssets().open("public/index.html"));
                } catch (IOException e) {
                    return null;
                }
            }
        }

        private static String mimeOf(String file) {
            int dot = file.lastIndexOf('.');
            String ext = dot >= 0 ? file.substring(dot + 1).toLowerCase(Locale.ROOT) : "";
            switch (ext) {
                case "html":
                    return "text/html";
                case "js":
                case "mjs":
                    return "text/javascript";
                case "css":
                    return "text/css";
                case "wasm":
                    return "application/wasm";
                case "json":
                case "webmanifest":
                    return "application/json";
                case "svg":
                    return "image/svg+xml";
                case "png":
                    return "image/png";
                case "woff2":
                    return "font/woff2";
                default:
                    return "application/octet-stream";
            }
        }
    }
}
