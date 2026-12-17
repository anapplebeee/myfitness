package app.lianji.fit;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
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
        JSObject result = new JSObject();
        result.put("statusSupported", Build.VERSION.SDK_INT >= 26 && manager != null);
        result.put("statusAllowed", Build.VERSION.SDK_INT >= 26 && manager != null && allowed(manager));
        result.put("widgetSupported", getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_APP_WIDGETS));
        call.resolve(result);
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
                    manager.cancel(STATUS_ID);
                }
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
        Context context = getContext();
        NotificationChannel channel = new NotificationChannel(CHANNEL,
            context.getString(R.string.workout_channel), NotificationManager.IMPORTANCE_LOW);
        channel.setShowBadge(false);
        channel.setSound(null, null);
        channel.setLockscreenVisibility(Notification.VISIBILITY_SECRET);
        manager.createNotificationChannel(channel);

        long now = System.currentTimeMillis();
        boolean resting = state.restEnd > now;
        Notification.Builder builder = new Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_workout_status)
            .setContentTitle(context.getString(resting ? R.string.workout_rest : R.string.workout_title))
            .setContentText(WorkoutWidget.progress(context, state))
            .setVisibility(Notification.VISIBILITY_SECRET)
            .setContentIntent(WorkoutWidget.openApp(context))
            .setOnlyAlertOnce(true)
            .setOngoing(true)
            .setShowWhen(resting)
            .setTimeoutAfter(Math.max(1, state.nextChange(now) - now));
        if (resting) {
            builder.setWhen(state.restEnd).setUsesChronometer(true).setChronometerCountDown(true);
        } else if (state.total > 0) {
            builder.setProgress(state.total, state.completed, false);
        }
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(
                Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            cancelStatus(manager);
            return;
        }
        manager.notify(STATUS_ID, builder.build());
    }

    private static void cancelStatus(NotificationManager manager) {
        if (manager == null) return;
        try {
            manager.cancel(STATUS_ID);
        } catch (RuntimeException ignored) {
            // System service may be shutting down; posted statuses also carry an OS timeout.
        }
    }

    @Override
    protected void handleOnDestroy() {
        cancelStatus(getContext().getSystemService(NotificationManager.class));
        try {
            WorkoutWidget.publish(getContext(), null);
        } catch (RuntimeException ignored) {
            // Do not abort Activity teardown if a launcher is unavailable.
        }
    }
}
