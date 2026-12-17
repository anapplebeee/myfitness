package app.lianji.fit;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import androidx.annotation.RequiresApi;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** One replaceable silent status, independent from the scheduled end alert (9101). */
@CapacitorPlugin(name = "WorkoutSurface")
public final class WorkoutSurfacePlugin extends Plugin {
    private static final int STATUS_ID = 9102;
    private static final String CHANNEL = "myfit_workout_status_v1";

    // API 26+ supplies an OS-enforced timeout even if the WebView is suspended.
    @RequiresApi(26)
    private boolean allowed(NotificationManager manager) {
        if (Build.VERSION.SDK_INT >= 33 && getContext().checkSelfPermission(
                Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false;
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        return manager.areNotificationsEnabled()
            && (channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        NotificationManager manager = getContext().getSystemService(NotificationManager.class);
        boolean supported = Build.VERSION.SDK_INT >= 26 && manager != null;
        boolean permitted = supported && allowed(manager);
        JSObject result = new JSObject();
        result.put("statusSupported", supported);
        result.put("statusAllowed", permitted);
        result.put("liveUpdateSupported", supported && WorkoutLiveUpdates.supportsPromotion());
        result.put("liveUpdateAllowed", supported && canRequestPromotion(manager, permitted));
        result.put("widgetSupported", getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_APP_WIDGETS));
        call.resolve(result);
    }

    @PluginMethod
    public void openLiveUpdateSettings(PluginCall call) {
        if (!WorkoutLiveUpdates.supportsPromotion()) {
            call.unavailable("Live Updates settings are unavailable");
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().startActivity(new Intent(WorkoutLiveUpdates.SETTINGS_ACTION)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName()));
                call.resolve();
            } catch (ActivityNotFoundException | SecurityException ignored) {
                call.unavailable("Live Updates settings are unavailable");
            }
        });
    }

    @RequiresApi(26)
    private boolean canRequestPromotion(NotificationManager manager, boolean notificationsAllowed) {
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        int importance = channel == null ? NotificationManager.IMPORTANCE_LOW : channel.getImportance();
        return WorkoutLiveUpdates.canRequest(Build.VERSION.SDK_INT, notificationsAllowed,
            importance, () -> WorkoutLiveUpdates.platformAllows(manager));
    }

    @PluginMethod
    public void sync(PluginCall call) {
        Context context = getContext();
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        WorkoutSnapshot state = call.getBoolean("active", false)
            ? new WorkoutSnapshot(System.currentTimeMillis(), call.getInt("completedSets", 0),
                call.getInt("totalSets", 0), call.getLong("restEndsAtMs", 0L))
            : null;
        boolean failed = false;
        try {
            if (manager != null) {
                if (Build.VERSION.SDK_INT >= 26 && state != null && call.getBoolean("showStatus", false)
                        && allowed(manager)) {
                    postStatus(manager, state);
                } else {
                    clearStatus(manager);
                }
            } else {
                clearStatus(null);
            }
        } catch (RuntimeException error) {
            // Permission can be revoked between the check and notify(). Widget is independent.
            failed = true;
            cancelStatus(manager);
        }
        try {
            WorkoutWidget.publish(context, call.getBoolean("showWidget", false) ? state : null);
            if (failed) call.reject("Workout notification unavailable", "STATUS_UNAVAILABLE");
            else call.resolve();
        } catch (RuntimeException error) {
            call.reject("Workout widget unavailable", "WIDGET_UNAVAILABLE");
        }
    }

    @RequiresApi(26)
    private void postStatus(NotificationManager manager, WorkoutSnapshot state) {
        synchronized (WorkoutLiveUpdates.DISMISSAL) {
            if (!WorkoutLiveUpdates.DISMISSAL.wasDismissed()) buildAndPostStatus(manager, state);
        }
    }

    @RequiresApi(26)
    private void buildAndPostStatus(NotificationManager manager, WorkoutSnapshot state) {
        Context context = getContext();
        NotificationChannel channel = new NotificationChannel(CHANNEL,
            context.getString(R.string.workout_channel), NotificationManager.IMPORTANCE_LOW);
        channel.setShowBadge(false);
        channel.setSound(null, null);
        channel.setLockscreenVisibility(Notification.VISIBILITY_SECRET);
        manager.createNotificationChannel(channel);

        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(
                Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            cancelStatus(manager);
            return;
        }
        Notification notification = notificationFor(context, state, System.currentTimeMillis(),
            canRequestPromotion(manager, true));
        manager.notify(STATUS_ID, notification);
    }

    @RequiresApi(26)
    static Notification notificationFor(Context context, WorkoutSnapshot state, long now, boolean requestPromotion) {
        boolean resting = state.restEnd > now;
        long timeout = Math.max(1, state.nextChange(now) - now);
        Notification.Builder builder = new Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_workout_status)
            .setContentTitle(context.getString(resting ? R.string.workout_rest : R.string.workout_title))
            .setContentText(WorkoutWidget.progress(context, state))
            .setVisibility(Notification.VISIBILITY_SECRET)
            .setLocalOnly(true)
            .setContentIntent(WorkoutWidget.openApp(context))
            .setOnlyAlertOnce(true)
            .setOngoing(true)
            .setShowWhen(resting)
            .setTimeoutAfter(timeout);
        if (resting) {
            builder.setWhen(state.restEnd).setUsesChronometer(true).setChronometerCountDown(true);
        } else if (state.total > 0) {
            builder.setProgress(state.total, state.completed, false);
        }
        // Same ID, channel and notification when promotion is disallowed or not picked
        // by the system. Its style is the uncolorized system template, not a custom view.
        if (requestPromotion) {
            String shortProgress = resting || state.total <= 0 ? "" : state.completed + "/" + state.total;
            WorkoutLiveUpdates.request(builder, shortProgress);
            builder.setDeleteIntent(dismissIntent(context, SystemClock.elapsedRealtime() + timeout));
        }
        return builder.build();
    }

    private static PendingIntent dismissIntent(Context context, long expiresAt) {
        String token = WorkoutLiveUpdates.DISMISSAL.token();
        Intent intent = new Intent(context, WorkoutNotificationDismissedReceiver.class)
            .setAction(WorkoutLiveUpdates.DISMISS_ACTION)
            .setData(new Uri.Builder().scheme("myfit").authority("workout-status-dismissed")
                .appendPath(token).appendPath(Long.toString(expiresAt)).build())
            .putExtra(WorkoutLiveUpdates.DISMISS_TOKEN, token)
            .putExtra(WorkoutLiveUpdates.DISMISS_EXPIRY, expiresAt);
        return PendingIntent.getBroadcast(context, 9104, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_ONE_SHOT);
    }

    private static void clearStatus(NotificationManager manager) {
        synchronized (WorkoutLiveUpdates.DISMISSAL) {
            WorkoutLiveUpdates.DISMISSAL.reset();
            cancelStatus(manager);
        }
    }

    static void cancelStatus(NotificationManager manager) {
        if (manager == null) return;
        try {
            manager.cancel(STATUS_ID);
        } catch (RuntimeException ignored) {
            // System service may be shutting down; posted statuses also carry an OS timeout.
        }
    }

    @Override
    protected void handleOnDestroy() {
        clearStatus(getContext().getSystemService(NotificationManager.class));
        try {
            WorkoutWidget.publish(getContext(), null);
        } catch (RuntimeException ignored) {
            // Do not abort Activity teardown if a launcher is unavailable.
        }
    }
}
