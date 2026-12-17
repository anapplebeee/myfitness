package app.lianji.fit;

import static org.junit.Assert.*;
import android.app.NotificationManager;
import org.junit.Test;

public final class WorkoutLiveUpdatesTest {
    @Test public void oldOsRuntimeDenialAndSilentMinAllFallBackWithoutProbing() {
        WorkoutLiveUpdates.PromotionPermission unexpected = () -> {
            throw new AssertionError("Should not query promotion settings");
        };
        assertFalse(WorkoutLiveUpdates.canRequest(35, true, NotificationManager.IMPORTANCE_LOW, unexpected));
        assertFalse(WorkoutLiveUpdates.canRequest(36, false, NotificationManager.IMPORTANCE_LOW, unexpected));
        assertFalse(WorkoutLiveUpdates.canRequest(36, true, NotificationManager.IMPORTANCE_MIN, unexpected));
        assertFalse(WorkoutLiveUpdates.canRequest(36, true, NotificationManager.IMPORTANCE_NONE, unexpected));
    }

    @Test public void standardLowPriorityIsEligibleOnlyWithSystemPermission() {
        assertTrue(WorkoutLiveUpdates.canRequest(36, true, NotificationManager.IMPORTANCE_LOW, () -> true));
        assertTrue(WorkoutLiveUpdates.canRequest(37, true, NotificationManager.IMPORTANCE_DEFAULT, () -> true));
        assertFalse(WorkoutLiveUpdates.canRequest(36, true, NotificationManager.IMPORTANCE_LOW, () -> false));
    }

    @Test public void dismissalHidesOnlyTheCurrentRecordingAndRejectsLateCallbacks() {
        WorkoutLiveUpdates.Dismissal guard = new WorkoutLiveUpdates.Dismissal();
        String original = guard.token();
        assertFalse(guard.mark("another", 500, 100));
        assertFalse(guard.mark(original, 500, 500)); // Android rest timeout is not a swipe
        assertFalse(guard.mark(original, 500, 501));
        assertFalse(guard.wasDismissed());
        assertTrue(guard.mark(original, 500, 499));
        assertTrue(guard.wasDismissed());
        assertEquals(original, guard.token());
        guard.reset();
        assertFalse(guard.wasDismissed());
        assertNotEquals(original, guard.token());
        assertFalse(guard.mark(original, 700, 600)); // previous recording's queued intent
    }
}
