// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package com.alexicourieux.farmregister.app;

import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Map;

/** The app page's access to the account tokens kept with a Keystore key (ADR 0014). */
@CapacitorPlugin(name = "SecureTokens")
public class SecureTokensPlugin extends Plugin {
    /**
     * On the legacy bridge (a very old system WebView) every frame, the sandboxed plugin frames of
     * ADR 0003 included, could call this plugin: it refuses, and tokens stay in the device record.
     */
    private boolean refused(PluginCall call) {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) && !getBridge().getConfig().isUsingLegacyBridge()) return false;
        call.reject("unavailable");
        return true;
    }

    @PluginMethod
    public void getAll(PluginCall call) {
        if (refused(call)) return;
        Map<String, String> all;
        try {
            all = SecureTokens.all(getContext());
        } catch (Exception e) {
            call.reject("unavailable: " + e.getClass().getSimpleName());
            return;
        }
        JSObject values = new JSObject();
        for (Map.Entry<String, String> e : all.entrySet()) values.put(e.getKey(), e.getValue());
        JSObject result = new JSObject();
        result.put("values", values);
        call.resolve(result);
    }

    @PluginMethod
    public void set(PluginCall call) {
        if (refused(call)) return;
        String key = call.getString("key");
        String value = call.getString("value");
        if (key == null || value == null) {
            call.reject("key and value are required");
            return;
        }
        try {
            SecureTokens.put(getContext(), key, value);
            call.resolve();
        } catch (Exception e) {
            call.reject("not saved: " + e.getClass().getSimpleName());
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        if (refused(call)) return;
        String key = call.getString("key");
        if (key == null) {
            call.reject("key is required");
            return;
        }
        try {
            SecureTokens.remove(getContext(), key);
            call.resolve();
        } catch (Exception e) {
            call.reject("not removed");
        }
    }
}
