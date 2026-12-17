package app.lianji.fit;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.text.format.DateFormat;
import android.widget.RemoteViews;
import java.util.Date;

/** Pinned by the user. A time-stamped snapshot, not a background service. */
public final class WorkoutWidget extends AppWidgetProvider {
    private static final String REFRESH = "app.lianji.fit.WORKOUT_REFRESH";
    // Never persist workout data in a second store. After process death a refresh is neutral.
    private static WorkoutSnapshot current;

    static PendingIntent openApp(Context context) {
        Intent intent = new Intent(context, MainActivity.class)
            .setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, 9102, intent, PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent refreshIntent(Context context) {
        return PendingIntent.getBroadcast(context, 9103,
            new Intent(context, WorkoutWidget.class).setAction(REFRESH), PendingIntent.FLAG_IMMUTABLE);
    }

    static String progress(Context context, WorkoutSnapshot state) {
        return state.total > 0
            ? context.getString(R.string.workout_progress, state.completed, state.total)
            : context.getString(R.string.workout_return);
    }

    static synchronized void publish(Context context, WorkoutSnapshot snapshot) {
        current = snapshot;
        redraw(context);
    }

    private static synchronized void redraw(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager == null) return;
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, WorkoutWidget.class));
        if (ids.length == 0) return;
        long now = System.currentTimeMillis();
        if (current != null && !current.currentAt(now)) current = null;
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.workout_widget);
        views.setOnClickPendingIntent(R.id.workout_widget, openApp(context));
        if (current != null) {
            java.text.DateFormat clock = DateFormat.getTimeFormat(context);
            views.setTextViewText(R.id.workout_primary, progress(context, current));
            views.setTextViewText(R.id.workout_secondary, current.restEnd > now
                ? context.getString(R.string.workout_rest_until, clock.format(new Date(current.restEnd)))
                : context.getString(R.string.workout_updated, clock.format(new Date(current.updatedAt))));
        } else {
            views.setTextViewText(R.id.workout_primary, context.getString(R.string.workout_today));
            views.setTextViewText(R.id.workout_secondary, context.getString(R.string.workout_open));
        }
        manager.updateAppWidget(ids, views);
        AlarmManager alarm = context.getSystemService(AlarmManager.class);
        if (alarm == null) return;
        // Inexact, non-waking refresh only. This never requests exact-alarm access;
        // while asleep the launcher may still show the absolute end time until refresh.
        if (current == null) alarm.cancel(refreshIntent(context));
        else alarm.set(AlarmManager.RTC, current.nextChange(now), refreshIntent(context));
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (REFRESH.equals(intent.getAction())) redraw(context);
        else super.onReceive(context, intent);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        redraw(context);
    }

    @Override
    public void onDisabled(Context context) {
        AlarmManager alarm = context.getSystemService(AlarmManager.class);
        if (alarm != null) alarm.cancel(refreshIntent(context));
    }
}
