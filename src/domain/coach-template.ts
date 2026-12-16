import { TEMPLATE_BY_ID } from '../content/exercises';
import type { Template } from '../content/types';
import { cloneTemplate, validateTemplate } from './template';

export type CoachTemplateDraft = { ok: true; template: Template } | { ok: false; message: string };

/** Compose an unsaved copy from a reviewed built-in plan, without AI, history or dates. */
export function draftCoachTemplate(id: string, slots: readonly number[], gymConfirmed: boolean): CoachTemplateDraft {
  if (!gymConfirmed) return { ok: false, message: '先确认你能使用健身房器材。' };
  const sorted = [...slots].sort((a, b) => a - b);
  if (new Set(sorted).size !== sorted.length || sorted.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
    return { ok: false, message: '训练日必须是不同的星期。' };
  }
  const source = TEMPLATE_BY_ID.get(sorted.length === 2 ? 'full-2' : sorted.length === 3 ? 'full-3' : '');
  if (!source || source.id === id || !id.trim() || source.days.length !== sorted.length) {
    return { ok: false, message: '本机草稿目前支持每周 2 或 3 次的内置全身模板。' };
  }
  const sourceCopy = cloneTemplate(source);
  const template: Template = {
    id,
    title: `本机草稿 · ${source.title}`,
    subtitle: `按你选的训练日，复制内置健身房模板「${source.title}」。请在启用前核对动作与器材。`,
    level: source.level,
    equipment: source.equipment,
    progression: source.progression,
    version: 1,
    daysPerWeek: sorted.length,
    days: sourceCopy.days.map((day, index) => ({
      id: `${id}-d${index}`,
      slot: sorted[index]!,
      title: day.title,
      exercises: day.exercises,
    })),
  };
  const issues = validateTemplate(template);
  return issues.length ? { ok: false, message: issues[0]!.message } : { ok: true, template };
}
