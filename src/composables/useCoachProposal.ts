import { computed, ref } from 'vue';
import { checkTrainingConstraints, type TrainingConstraints } from '../domain/coach-constraints';
import type { TrainingReply } from '../domain/coach-conversation';
import type { CoachBasis } from '../domain/coach-protocol';
import type { NutritionPreview } from '../store/coach-write';

export type CoachProposal =
  | { kind: 'training'; basis: CoachBasis; plan: TrainingReply; constraints: TrainingConstraints; id: string; manualImport?: boolean }
  | { kind: 'nutrition'; basis: CoachBasis; target: NutritionPreview };
type SavedReceipt = { ok: true; message: string; templateId?: string };
type Receipt = SavedReceipt | { ok: false; error: string };
type Flow = { phase: 'idle' } | { phase: 'saved'; receipt: SavedReceipt }
  | { phase: 'draft' | 'review' | 'saving'; proposal: CoachProposal };

function capture(proposal: CoachProposal): CoachProposal {
  const basis = { ...proposal.basis };
  if (proposal.kind === 'nutrition') return { ...proposal, basis, target: { ...proposal.target } };
  const { scheduledDays, allowedDays, forbiddenDays } = proposal.constraints;
  return {
    ...proposal, basis,
    constraints: {
      ...proposal.constraints, scheduledDays: scheduledDays?.slice(), allowedDays: allowedDays?.slice(), forbiddenDays: forbiddenDays?.slice(),
    },
    plan: { ...proposal.plan, days: proposal.plan.days.map(day => ({
      ...day, movements: day.movements.map(movement => ({ ...movement })),
    })) },
  };
}

/** Session-only confirmation flow. The caller owns UI events; only confirm can reach the write port. */
export function useCoachProposal(ops: {
  isCurrent: (basis: CoachBasis) => boolean;
  commit: (command: CoachProposal) => Promise<Receipt>;
  staleMessage: string;
}) {
  const flow = ref<Flow>({ phase: 'idle' });
  const accepted = ref(false);
  const item = computed(() => 'proposal' in flow.value ? flow.value.proposal : null);
  const basis = computed(() => item.value?.basis);
  const checking = computed(() => flow.value.phase === 'review' || flow.value.phase === 'saving');
  const saving = computed(() => flow.value.phase === 'saving');
  const receipt = computed(() => flow.value.phase === 'saved' ? flow.value.receipt.message : '');
  const savedTemplateId = computed(() => flow.value.phase === 'saved' ? flow.value.receipt.templateId : undefined);
  const plan = computed<TrainingReply | undefined>({
    get: () => item.value?.kind === 'training' ? item.value.plan : undefined,
    set(next) {
      if (flow.value.phase === 'review' && flow.value.proposal.kind === 'training' && next) {
        flow.value = { phase: 'review', proposal: { ...flow.value.proposal, plan: next } };
      }
    },
  });
  const manualImport = computed(() => item.value?.kind === 'training' && item.value.manualImport === true);
  const target = computed(() => item.value?.kind === 'nutrition' ? item.value.target : undefined);
  const planConstraints = computed(() => item.value?.kind === 'training' ? item.value.constraints : undefined);

  function clear(): void {
    if (saving.value) return;
    flow.value = { phase: 'idle' };
    accepted.value = false;
  }
  function offer(proposal: CoachProposal) {
    if (saving.value) return;
    flow.value = { phase: 'draft', proposal: capture(proposal) };
    accepted.value = false;
  }
  function refineConstraints(constraints: TrainingConstraints) {
    if (flow.value.phase !== 'draft' || flow.value.proposal.kind !== 'training') return;
    const proposal = flow.value.proposal;
    if (checkTrainingConstraints(proposal.plan, constraints)) clear();
    else offer({ ...proposal, constraints });
  }
  function review() {
    if (flow.value.phase !== 'draft') return;
    flow.value = { phase: 'review', proposal: flow.value.proposal };
    accepted.value = false;
  }
  function back() {
    if (flow.value.phase !== 'review') return;
    flow.value = { phase: 'draft', proposal: flow.value.proposal };
    accepted.value = false;
  }
  async function confirm(): Promise<Receipt | null> {
    if (flow.value.phase !== 'review') return null;
    const proposal = flow.value.proposal;
    if (!ops.isCurrent(proposal.basis)) {
      clear();
      return { ok: false, error: ops.staleMessage };
    }
    if (proposal.kind === 'nutrition' && !accepted.value) return { ok: false, error: '请先核对适用范围。' };
    const command = capture(proposal);
    flow.value = { phase: 'saving', proposal };
    let result: Receipt;
    try { result = await ops.commit(command); }
    catch { result = { ok: false, error: '未能确认本机保存，请检查存储空间并重试。' }; }
    flow.value = result.ok ? { phase: 'saved', receipt: result } : { phase: 'review', proposal };
    if (result.ok) accepted.value = false;
    return result;
  }

  return { plan, target, planConstraints, manualImport, basis, checking, saving, receipt, savedTemplateId, accepted, clear, offer, refineConstraints, review, back, confirm };
}
