package app.lianji.fit;

import static org.junit.Assert.*;
import static org.junit.Assume.assumeTrue;
import android.app.Notification;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Does not post notifications, alter device permissions or assume the OEM shows a chip. */
@RunWith(AndroidJUnit4.class)
public final class WorkoutLiveUpdatesDeviceTest {
    @Test public void packagedManifestContainsNormalPromotionPermission() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String[] permissions = context.getPackageManager().getPackageInfo(
            context.getPackageName(), PackageManager.GET_PERMISSIONS).requestedPermissions;
        assertNotNull(permissions);
        assertTrue(java.util.Arrays.asList(permissions).contains("android.permission.POST_PROMOTED_NOTIFICATIONS"));
        assertFalse(java.util.Arrays.asList(permissions).contains("android.permission.SYSTEM_ALERT_WINDOW"));
    }

    @Test public void ordinaryRestStillUsesTheSameCountdownAndPrivacy() {
        assumeTrue(Build.VERSION.SDK_INT >= 26);
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        long now = System.currentTimeMillis();
        Notification ordinary = WorkoutSurfacePlugin.notificationFor(context,
            new WorkoutSnapshot(now, 1, 4, now + 25_000L), now, false);
        assertEquals(now + 25_000L, ordinary.when);
        assertTrue(ordinary.extras.getBoolean(Notification.EXTRA_SHOW_CHRONOMETER));
        assertFalse(ordinary.extras.getBoolean(WorkoutLiveUpdates.REQUEST));
        assertEquals(Notification.VISIBILITY_SECRET, ordinary.visibility);
        assertNull(ordinary.deleteIntent);
    }

    @Test public void android16FactoryRequestsPromotionWhileRetainingPrivateSystemTemplate() {
        assumeTrue(Build.VERSION.SDK_INT >= 36 && WorkoutLiveUpdates.supportsPromotion());
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        long now = System.currentTimeMillis();
        Notification notification;
        synchronized (WorkoutLiveUpdates.DISMISSAL) {
            notification = WorkoutSurfacePlugin.notificationFor(context,
                new WorkoutSnapshot(now, 2, 5, now + 35_000L), now, true);
        }
        assertTrue(notification.extras.getBoolean(WorkoutLiveUpdates.REQUEST));
        assertTrue(notification.extras.getBoolean(Notification.EXTRA_SHOW_CHRONOMETER));
        assertEquals(now + 35_000L, notification.when);
        assertEquals(Notification.VISIBILITY_SECRET, notification.visibility);
        assertEquals(Notification.FLAG_ONGOING_EVENT, notification.flags & Notification.FLAG_ONGOING_EVENT);
        assertEquals(Notification.FLAG_LOCAL_ONLY, notification.flags & Notification.FLAG_LOCAL_ONLY);
        assertNull(notification.contentView);
        assertNotNull(notification.deleteIntent);
    }
}
