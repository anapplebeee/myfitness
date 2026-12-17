package app.lianji.fit;

import static org.junit.Assert.*;
import org.junit.Test;

public final class WorkoutSnapshotTest {
    private static final long NOW = 1_800_000_000_000L;

    @Test public void restDeadlineChangesToInactivityDeadline() {
        WorkoutSnapshot snapshot = new WorkoutSnapshot(NOW, 1, 6, NOW + 90000);
        assertEquals(NOW + 90000, snapshot.nextChange(NOW));
        assertEquals(NOW + WorkoutSnapshot.MAX_IDLE_MS, snapshot.nextChange(NOW + 90000));
        assertTrue(snapshot.currentAt(NOW));
        assertFalse(snapshot.currentAt(NOW - 1));
        assertFalse(snapshot.currentAt(NOW + WorkoutSnapshot.MAX_IDLE_MS));
    }

    @Test public void badCountsAndImpossibleRestCannotLeakIntoTheUi() {
        WorkoutSnapshot stale = new WorkoutSnapshot(NOW, 100, -1, NOW - 1);
        assertEquals(0, stale.total);
        assertEquals(0, stale.completed);
        assertEquals(0, stale.restEnd);
        WorkoutSnapshot future = new WorkoutSnapshot(NOW, -20, 30000, Long.MAX_VALUE);
        assertEquals(9999, future.total);
        assertEquals(0, future.completed);
        assertEquals(0, future.restEnd);
    }
}
