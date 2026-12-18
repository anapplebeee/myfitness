<script setup lang="ts">
import { shortDate, weekdayLabel } from '../domain/units';
import type { DaySchedule } from '../domain/day-schedule';
import type { PlannedOccurrence } from '../domain/week';
import ExerciseSheet from './ExerciseSheet.vue';

defineProps<{ schedule: DaySchedule; canManage?: boolean }>();
const emit = defineEmits<{
  close: [];
  session: [id: string];
  resume: [id: string];
  start: [dayId: string];
  manage: [occurrence: PlannedOccurrence];
  week: [];
}>();
</script>

<template>
  <ExerciseSheet :label="shortDate(schedule.date) + ' 训练日程'" @close="emit('close')">
    <div class="sheet__panel schedule">
      <div class="sheet__head">
        <div>
          <p class="label">{{ weekdayLabel(schedule.date) }} · 训练日程</p>
          <h2 class="h2">{{ shortDate(schedule.date) }}</h2>
        </div>
        <button class="icon-btn" aria-label="关闭" @click="emit('close')">✕</button>
      </div>
      <p v-if="schedule.ahead" class="tiny">按当前模板预览，这一周的正式安排尚未生成。</p>
      <p v-if="!schedule.sessions.length && !schedule.live && (!schedule.items.length ||
        schedule.items.every(i => i.occurrence.disposition !== 'scheduled'))" class="small">{{ schedule.empty }}</p>
      <article v-for="item in schedule.items" :key="item.occurrence.id" class="schedule__item dayitem">
        <div class="row between gap-6">
          <strong>{{ item.occurrence.title }}</strong>
          <span class="chip chip--sm">{{ item.stateLabel }}</span>
        </div>
        <ul v-if="item.moves.length" class="schedule__moves tiny">
          <li v-for="(name, index) of item.moves" :key="index">{{ name }}</li>
        </ul>
        <p v-else class="tiny">还没有动作清单。</p>
        <div v-if="!schedule.ahead" class="row gap-6 wrap">
          <button v-if="item.startDayId" class="btn btn--action btn--sm" @click="emit('start', item.startDayId)">开始训练</button>
          <button v-if="item.completed" class="btn btn--ghost btn--sm" @click="emit('session', item.completed.id)">查看记录</button>
          <button v-if="canManage && !item.completed && schedule.live?.occurrenceId !== item.occurrence.id"
            class="btn btn--ghost btn--sm" @click="emit('manage', item.occurrence)">管理安排</button>
        </div>
      </article>
      <template v-if="schedule.live">
        <button v-if="schedule.canResume" class="btn btn--action btn--block" @click="emit('resume', schedule.live.id)">继续「{{ schedule.live.title }}」</button>
        <button v-else class="btn btn--ghost btn--block" @click="emit('session', schedule.live.id)">查看未结束的「{{ schedule.live.title }}」</button>
      </template>
      <div v-if="schedule.sessions.some(s => !schedule.items.some(i => i.completed?.id === s.id))" class="schedule__records">
        <p class="label">当天实录</p>
        <template v-for="session of schedule.sessions" :key="session.id">
          <button v-if="!schedule.items.some(i => i.completed?.id === session.id)" class="btn btn--ghost btn--block"
            @click="emit('session', session.id)">查看「{{ session.title }}」</button>
        </template>
      </div>
      <button class="btn btn--primary btn--block" @click="emit('week')">看这一周</button>
    </div>
  </ExerciseSheet>
</template>

<style scoped>
.schedule, .schedule__records { display: grid; gap: 10px; }
.schedule__item { display: grid; gap: 7px; padding: 11px; border-radius: var(--radius-md); border: 1px solid var(--line); }
.schedule__moves { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 112px), 1fr)); gap: 3px 12px; padding: 0 0 0 16px; margin: 0; }
.schedule__item strong { overflow-wrap: anywhere; }
</style>
