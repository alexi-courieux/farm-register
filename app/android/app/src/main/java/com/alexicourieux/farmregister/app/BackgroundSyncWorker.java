// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package com.alexicourieux.farmregister.app;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** The periodic job (ADR 0011): one sync of every farm on a server, two minutes at most. */
public class BackgroundSyncWorker extends Worker {
    private static final long TIMEOUT_SECONDS = 120;

    public BackgroundSyncWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        if (!BackgroundSync.isEnabled(getApplicationContext())) return Result.success();
        Handler main = new Handler(Looper.getMainLooper());
        CountDownLatch finished = new CountDownLatch(1);
        main.post(() -> BackgroundSync.run(getApplicationContext(), finished::countDown));
        try {
            if (!finished.await(TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
                Log.w(BackgroundSync.TAG, "sync took too long, stopped");
                main.post(BackgroundSync::stopHidden);
            }
        } catch (InterruptedException e) {
            main.post(BackgroundSync::stopHidden);
            Thread.currentThread().interrupt();
        }
        // An offline or failed sync waits for the next run, which retries everything anyway.
        return Result.success();
    }

    @Override
    public void onStopped() {
        new Handler(Looper.getMainLooper()).post(BackgroundSync::stopHidden);
    }
}
