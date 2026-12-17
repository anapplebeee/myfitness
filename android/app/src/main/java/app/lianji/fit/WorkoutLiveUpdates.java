package app.lianji.fit;

import android.app.Notification;
import android.app.NotificationManager;
import android.os.Build;
import java.lang.reflect.Method;
import java.util.UUID;

/** Public Android Live Updates compatibility. No OEM or hidden APIs are needed. */
final class WorkoutLiveUpdates {
    static final int FIRST_SDK = 36;
    // Public Notification.EXTRA_REQUEST_PROMOTED_ONGOING and Settings action.
    // Using the documented extra lets this feature keep compileSdk and AndroidX unchanged.
    static final String REQUEST = "android.requestPromotedOngoing";
    static final String SETTINGS_ACTION = "android.settings.APP_NOTIFICATION_PROMOTION_SETTINGS";
    static final String DISMISS_ACTION = "app.lianji.fit.DISMISS_WORKOUT_LIVE_UPDATE";
    static final String DISMISS_TOKEN = "token";
    static final String DISMISS_EXPIRY = "expiry";
    static final Dismissal DISMISSAL = new Dismissal();

    private static final Method CAN_POST = publicMethod(NotificationManager.class, "canPostPromotedNotifications");
    private static final Method SHORT_TEXT = publicMethod(Notification.Builder.class, "setShortCriticalText", String.class);

    private static Method publicMethod(Class<?> owner, String name, Class<?>... args) {
        if (Build.VERSION.SDK_INT < FIRST_SDK) return null;
        try {
            return owner.getMethod(name, args);
        } catch (NoSuchMethodException | RuntimeException | LinkageError ignored) {
            // A particular system build may not expose this (flagged) public SDK API.
            return null;
        }
    }

    static boolean supportsPromotion() {
        return CAN_POST != null;
    }

    interface PromotionPermission { boolean allowed(); }

    // Lazy probe: never query the newer platform if there is no usable base notification.
    static boolean canRequest(int sdk, boolean notificationsAllowed, int importance, PromotionPermission system) {
        return sdk >= FIRST_SDK && notificationsAllowed && importance > NotificationManager.IMPORTANCE_MIN
            && system.allowed();
    }

    static boolean platformAllows(NotificationManager manager) {
        if (CAN_POST == null) return false;
        try {
            return Boolean.TRUE.equals(CAN_POST.invoke(manager));
        } catch (ReflectiveOperationException | RuntimeException | LinkageError ignored) {
            return false;
        }
    }

    static void request(Notification.Builder builder, String shortProgress) {
        builder.getExtras().putBoolean(REQUEST, true);
        if (SHORT_TEXT != null && !shortProgress.isEmpty() && shortProgress.length() <= 7) {
            try {
                SHORT_TEXT.invoke(builder, shortProgress);
            } catch (ReflectiveOperationException | RuntimeException | LinkageError ignored) {
                // Optional chip text. Rest continues to use the framework chronometer.
            }
        }
    }

    /** In-process token, not a session identifier. All access serialized with post/cancel. */
    static final class Dismissal {
        private String token;
        private boolean dismissed;

        String token() {
            if (token == null) token = UUID.randomUUID().toString();
            return token;
        }

        boolean wasDismissed() { return dismissed; }

        boolean mark(String candidate, long expiresAt, long now) {
            // The OS also delivers deleteIntent for setTimeoutAfter. Do not mute
            // later working sets merely because their preceding rest reached zero.
            if (token == null || !token.equals(candidate) || now >= expiresAt) return false;
            dismissed = true;
            return true;
        }

        void reset() {
            token = null;
            dismissed = false;
        }
    }
}
