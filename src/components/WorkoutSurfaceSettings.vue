<script setup lang="ts">
import { Capacitor } from '@capacitor/core';
import { useWorkoutSurface } from '../composables/useWorkoutSurface';

const { capabilities, device, error, storageWarning, setPreference } = useWorkoutSurface();
const android = Capacitor.getPlatform() === 'android';
</script>

<template>
  <section v-if="capabilities?.statusSupported || capabilities?.widgetSupported || error" class="card surface-settings">
    <p class="label">训练时的系统显示</p>
    <label v-if="capabilities?.statusSupported" class="surface-option">
      <input type="checkbox" :checked="device.status"
        @change="setPreference('status', ($event.target as HTMLInputElement).checked)" />
      <span>
        <span class="h3">{{ android ? '状态栏训练进度' : '训练实时活动' }}</span>
        <span class="tiny">录制时显示工作组进度和休息倒计时，离开录制页即收起。休息结束提醒单独设置。</span>
        <span v-if="device.status && !capabilities.statusAllowed" class="tiny warn" role="status">
          {{ android ? '尚未显示。请在上方开启通知，并检查系统的「训练进度与休息计时」通知类别。' : '请在系统设置中允许 MyFit 实时活动。' }}
        </span>
      </span>
    </label>
    <label v-if="capabilities?.widgetSupported" class="surface-option">
      <input type="checkbox" :checked="device.widget"
        @change="setPreference('widget', ($event.target as HTMLInputElement).checked)" />
      <span>
        <span class="h3">桌面小组件显示训练进度</span>
        <span class="tiny">长按桌面，在小组件中添加 MyFit。开启后展示工作组进度和休息结束时间；关闭后只保留打开应用的入口。</span>
      </span>
    </label>
    <p class="tiny">仅在本机生效。不会显示动作名称、训练重量或私人笔记。</p>
    <p v-if="storageWarning || error" class="tiny warn" role="status">{{ storageWarning || error }}</p>
  </section>
</template>

<style scoped>
.surface-settings { display: grid; gap: 12px; }
.surface-option { display: flex; align-items: flex-start; gap: 12px; min-height: 44px; }
.surface-option input { flex: none; margin: 3px 0 0; accent-color: var(--success-ink); }
.surface-option > span { display: grid; gap: 4px; }
.surface-option .tiny { line-height: 1.55; }
.warn { color: var(--clay); }
</style>
