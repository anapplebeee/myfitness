<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useBackLayer } from '../composables/useBackLayer';

defineProps<{ label: string }>();
const emit = defineEmits<{ close: [] }>();
const root = ref<HTMLElement>();
useBackLayer(() => emit('close'));

let origin: HTMLElement | null = null;
let enterFrame: number | undefined;
function focusClose(): void {
  // 面板展开期间若已经点进搜索框，不再抢走键盘。
  const sheet = root.value;
  if (!sheet?.isConnected || document.activeElement !== origin) return;
  // 进入动画刚开始时 visibility 仍为 hidden，直接 focus() 无效。
  if (sheet.classList.contains('sheet-enter-active') && getComputedStyle(sheet).visibility === 'hidden') {
    enterFrame = requestAnimationFrame(focusClose);
    return;
  }
  sheet.querySelector<HTMLElement>('.sheet__head button:enabled')?.focus({ preventScroll: true });
}

onMounted(() => {
  origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  focusClose();
});

onBeforeUnmount(() => {
  if (enterFrame !== undefined) cancelAnimationFrame(enterFrame);
  // 保存自定义动作会同时关闭两层，不要把焦点交给正在退场的选择器。
  if (origin?.isConnected && !origin.closest('.sheet-leave-active')) origin.focus({ preventScroll: true });
});

function onKey(event: KeyboardEvent): void {
  if (event.isComposing || event.defaultPrevented) return;
  if (event.key === 'Escape') {
    event.stopPropagation();
    event.preventDefault();
    emit('close');
  } else if (event.key === 'Tab' && root.value) {
    // 搜索/切图会改变选项，只在用户按 Tab 时读取当前顺序。
    const stops = Array.from(root.value.querySelectorAll<HTMLElement>(
      'button:enabled, input:enabled, select:enabled, textarea:enabled, a[href], [tabindex="0"]',
    )).filter(el => el.tabIndex >= 0 && !el.closest('[inert]') && el.getClientRects().length);
    const first = stops[0], last = stops.at(-1);
    if (document.activeElement === root.value || document.activeElement === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }
}
</script>

<template>
  <div ref="root" class="sheet" role="dialog" aria-modal="true" :aria-label="label" tabindex="-1"
    @click.self="emit('close')" @keydown="onKey">
    <slot />
  </div>
</template>
