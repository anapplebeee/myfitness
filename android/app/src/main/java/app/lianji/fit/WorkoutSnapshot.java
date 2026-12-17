package app.lianji.fit;

/** A transient, bounded projection. No name, routine, exercise, note, token or ID. */
final class WorkoutSnapshot {
    static final long MAX_IDLE_MS = 90 * 60 * 1000L;

    final long updatedAt;
    final int completed;
    final int total;
    final long restEnd;

    WorkoutSnapshot(long now, int completed, int total, long restEnd) {
        this.updatedAt = now;
        this.total = Math.min(9999, Math.max(0, total));
        this.completed = Math.min(this.total, Math.max(0, completed));
        this.restEnd = restEnd > now && restEnd <= now + MAX_IDLE_MS ? restEnd : 0;
    }

    boolean currentAt(long now) {
        return now >= updatedAt && now < updatedAt + MAX_IDLE_MS;
    }

    long nextChange(long now) {
        return restEnd > now ? restEnd : updatedAt + MAX_IDLE_MS;
    }
}
