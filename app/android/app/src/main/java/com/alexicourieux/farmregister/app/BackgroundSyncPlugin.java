// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package com.alexicourieux.farmregister.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** The app's side of the background sync (ADR 0011): the Settings switch, and the app page's report. */
@CapacitorPlugin(name = "BackgroundSync")
public class BackgroundSyncPlugin extends Plugin {
    @PluginMethod
    public void isEnabled(PluginCall call) {
        JSObject result = new JSObject();
        result.put("enabled", BackgroundSync.isEnabled(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void setEnabled(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (enabled == null) {
            call.reject("enabled is required");
            return;
        }
        BackgroundSync.setEnabled(getContext(), enabled);
        call.resolve();
    }

    @PluginMethod
    public void done(PluginCall call) {
        BackgroundSync.reportDone(call.getString("result", ""));
        call.resolve();
    }
}
