// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package com.alexicourieux.farmregister.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // A sync running in the hidden page stops before the app opens the same databases (ADR 0011).
        BackgroundSync.stopHidden();
        registerPlugin(BackgroundSyncPlugin.class);
        registerPlugin(SecureTokensPlugin.class);
        registerPlugin(PasskeysPlugin.class);
        super.onCreate(savedInstanceState);
        BackgroundSync.activityCreated(this);
        BackgroundSync.applySchedule(this);
    }

    @Override
    public void onDestroy() {
        BackgroundSync.activityDestroyed(this);
        super.onDestroy();
    }
}
