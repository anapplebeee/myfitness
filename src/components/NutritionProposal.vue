<script setup lang="ts">
import { nextTick, onDeactivated, ref, watch } from 'vue';
import { useToast } from '../composables/useToast';
import { nutritionDraft, type NutritionChoice, type NutritionDraft } from '../domain/nutrition-draft';
import { businessDate } from '../domain/units';
import { derived, store } from '../store/appStore';
import NutritionScopeCheck from './NutritionScopeCheck.vue';

const { push } = useToast();
const draft = ref<(Extract<NutritionDraft, { ok: true }> & { choice: NutritionChoice }) | null>(null);
const inScope = ref(false);
const review = ref<HTMLElement>();
const heading = ref<HTMLElement>();
let trigger: HTMLButtonElement | null = null;

function dismiss(): void {
  draft.value = null;
  inScope.value = false;
}

function prepare(choice: NutritionChoice) {
  return nutritionDraft(store.state, derived.latestWeight.value, businessDate(), choice);
}

async function preview(choice: NutritionChoice, event: MouseEvent): Promise<void> {
  dismiss();
  const proposal = prepare(choice);
  if (!proposal.ok) {
    push(proposal.error, 'error');
    return;
  }
  trigger = event.currentTarget as HTMLButtonElement;
  draft.value = { ...proposal, choice };
  await nextTick();
  // 打开预览时落在标题而不是卡片中间；不滚动焦点两次，也不弹出软键盘。
  review.value?.scrollIntoView({ block: 'start', behavior: 'auto' });
  heading.value?.focus({ preventScroll: true });
}

function dismissReview(): void {
  dismiss();
  trigger?.focus({ preventScroll: true });
}

function adopt(): void {
  if (!draft.value || !inScope.value) return;
  const next = prepare(draft.value.choice);
  if (!next.ok || next.revision !== draft.value.revision) {
    dismiss();
    push('资料或目标有变，请重新估算', 'error');
    return;
  }
  store.setTargets(next.kcal, next.protein);
  dismissReview();
  push('已采纳为当前目标，历史记录未改变', 'success');
}

watch(() => {
  if (!draft.value) return true;
  const next = prepare(draft.value.choice);
  return next.ok && next.revision === draft.value.revision;
}, (valid) => { if (!valid) dismiss(); });
onDeactivated(dismiss);
</script>

<template>
  <div class="nutrition-proposal">
    <div class="nutrition-proposal__triggers">
      <button type="button" class="btn btn--ghost btn--sm" @click="preview('formula', $event)">按身体数据估算</button>
      <button v-if="derived.latestWeight.value" type="button" class="btn btn--ghost btn--sm" @click="preview('protein', $event)">用蛋白参考</button>
      <slot />
    </div>

    <section v-if="draft" ref="review" class="nutrition-proposal__review" data-testid="nutrition-draft" aria-label="估算预览">
      <div class="nutrition-proposal__head">
        <div>
          <p>营养目标</p>
          <h3 ref="heading" tabindex="-1">{{ draft.choice === 'formula' ? '估算预览' : '蛋白质参考' }}</h3>
        </div>
        <span class="nutrition-proposal__tag">未采纳</span>
      </div>

      <div v-if="inScope" class="nutrition-proposal__results" role="status">
        <div class="nutrition-proposal__comparison">
          <div class="nutrition-proposal__legend" aria-hidden="true">
            <span></span><span>当前</span><span></span><span>建议</span>
          </div>
          <div v-if="draft.choice === 'formula'" class="nutrition-proposal__metric">
            <span class="nutrition-proposal__name">热量</span>
            <span class="nutrition-proposal__before">{{ store.state.targetKcal ?? '未设置' }}</span>{{ ' ' }}<span aria-hidden="true">→</span>
            <strong>{{ draft.kcal }} <small>kcal</small></strong>
          </div>
          <div class="nutrition-proposal__metric">
            <span class="nutrition-proposal__name">蛋白质</span>
            <span class="nutrition-proposal__before">{{ store.state.targetProtein ?? '未设置' }}</span>{{ ' ' }}<span aria-hidden="true">→</span>
            <strong>{{ draft.protein }} <small>g</small></strong>
          </div>
        </div>
        <p class="nutrition-proposal__basis">{{ draft.basis }}</p>
      </div>
      <p v-else class="nutrition-proposal__basis nutrition-proposal__pending">核对适用范围后查看估算值。</p>

      <NutritionScopeCheck v-model="inScope" />
      <div class="nutrition-proposal__decisions">
        <button type="button" class="btn btn--ghost" @click="dismissReview">取消估算</button>
        <button type="button" class="btn btn--action" :disabled="!inScope" @click="adopt">采纳估算</button>
      </div>
      <p class="nutrition-proposal__note">仅更新目标，不改变已记饮食。</p>
    </section>
  </div>
</template>

<style scoped>
.nutrition-proposal { margin-top: var(--sp-3); }
.nutrition-proposal__triggers { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
.nutrition-proposal button { min-height: 44px; }
.nutrition-proposal__review {
  display: grid;
  gap: var(--sp-3);
  margin-top: var(--sp-3);
  padding: var(--sp-3);
  background: var(--paper-card);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-md);
  scroll-margin-top: 70px;
}
.nutrition-proposal__head { display: flex; justify-content: space-between; align-items: center; gap: var(--sp-2); }
.nutrition-proposal__head p { color: var(--text-2); font-size: var(--fs-caption); }
.nutrition-proposal__head h3 { font-size: 21px; line-height: 1.3; font-weight: var(--fw-bold); }
.nutrition-proposal__head h3:focus:not(:focus-visible) { outline: none; }
.nutrition-proposal__tag {
  padding: 3px 8px;
  border: 1px solid var(--line-strong);
  border-radius: 999px;
  color: var(--text-2);
  font-size: var(--fs-caption);
  white-space: nowrap;
}
.nutrition-proposal__comparison {
  overflow: hidden;
  border-radius: var(--radius-sm);
  background: var(--card);
  border: 1px solid var(--line);
}
.nutrition-proposal__metric, .nutrition-proposal__legend {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, .86fr) 18px minmax(0, 1.32fr);
  gap: 4px;
  align-items: baseline;
  padding-inline: var(--sp-2);
  font-variant-numeric: tabular-nums;
}
.nutrition-proposal__legend { padding-block: 7px 3px; color: var(--text-2); font-size: var(--fs-caption); }
.nutrition-proposal__metric { min-height: 37px; padding-block: 6px; border-top: 1px solid var(--line); }
.nutrition-proposal__metric > span, .nutrition-proposal__metric > strong { overflow-wrap: anywhere; }
.nutrition-proposal__name { color: var(--text); font-weight: var(--fw-medium); font-size: var(--fs-label); }
.nutrition-proposal__before, .nutrition-proposal__metric span[aria-hidden] { color: var(--text-2); font-size: var(--fs-caption); }
.nutrition-proposal__metric strong { color: var(--action-ink); font-size: clamp(17px, 4.8vw, 22px); line-height: 1.15; }
.nutrition-proposal__metric small { font-size: var(--fs-caption); color: var(--text-2); font-weight: var(--fw-medium); }
.nutrition-proposal__basis { margin-top: 6px; font-size: var(--fs-caption); color: var(--text-2); line-height: 1.5; }
.nutrition-proposal__pending { margin-top: 0; }
.nutrition-proposal__decisions { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.45fr); gap: var(--sp-2); }
.nutrition-proposal__decisions .btn { padding-inline: 8px; min-height: 46px; }
.nutrition-proposal__decisions .btn--action { font-weight: var(--fw-bold); }
.nutrition-proposal__note { margin-top: -5px; font-size: var(--fs-caption); color: var(--text-2); }
</style>
