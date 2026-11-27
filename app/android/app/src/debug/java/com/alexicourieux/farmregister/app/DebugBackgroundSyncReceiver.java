// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package com.alexicourieux.farmregister.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;

/**
 * Debug builds only: runs the background sync job once, now, as the periodic job would
 * (`adb shell am broadcast -n com.alexicourieux.farmregister.app/.DebugBackgroundSyncReceiver`).
 */
public class DebugBackgroundSyncReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        WorkManager.getInstance(context.getApplicationContext()).enqueue(OneTimeWorkRequest.from(BackgroundSyncWorker.class));
    }
}
