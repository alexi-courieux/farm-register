// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package com.alexicourieux.farmregister.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import androidx.work.OneTimeWorkRequest;
import androidx.work.OutOfQuotaPolicy;
import androidx.work.WorkManager;

/**
 * Debug builds only: runs the background sync job once, now, as the periodic job would
 * (`adb shell am broadcast -n com.alexicourieux.farmregister.app/.DebugBackgroundSyncReceiver`).
 * Expedited, so it goes through JobScheduler like the periodic job: Android then keeps the process
 * running for it, instead of freezing a cached app halfway through.
 */
public class DebugBackgroundSyncReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(BackgroundSyncWorker.class).setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST).build();
        WorkManager.getInstance(context.getApplicationContext()).enqueue(request);
    }
}
