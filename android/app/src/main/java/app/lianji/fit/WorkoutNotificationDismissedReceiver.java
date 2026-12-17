package app.lianji.fit;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;

/** Receives only the immutable, explicit deleteIntent for this app's own Live Update. */
public final class WorkoutNotificationDismissedReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (!WorkoutLiveUpdates.DISMISS_ACTION.equals(intent.getAction())) return;
        synchronized (WorkoutLiveUpdates.DISMISSAL) {
            if (WorkoutLiveUpdates.DISMISSAL.mark(intent.getStringExtra(WorkoutLiveUpdates.DISMISS_TOKEN),
                    intent.getLongExtra(WorkoutLiveUpdates.DISMISS_EXPIRY, 0), SystemClock.elapsedRealtime())) {
                // A newer update may have been queued while the user's dismissal was being delivered.
                WorkoutSurfacePlugin.cancelStatus(context.getSystemService(NotificationManager.class));
            }
        }
    }
}
