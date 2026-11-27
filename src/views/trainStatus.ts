/**
 * 训练页某一计划日的徽标文案。
 *
 * 从 TrainView 抽出，是为了能单独测"已完成 / 今天 / 已豁免"的语义，
 * 不再只靠端到端点选才能发现颜色和文案用反了。
 */
export interface PlanDayInfo {
  status: 'open' | 'done' | 'moved' | 'later' | 'excused' | 'cancelled' | 'none';
  occurrenceId: string | null;
  movedTo: string | null;
  sessionId: string | null;
}

export function trainDayChip(
  info: PlanDayInfo,
  today: string,
  shortDate: (date: string) => string,
): { text: string; cls: string } | null {
  if (info.status === 'done') return { text: '已完成', cls: 'chip--success' };
  if (info.status === 'moved') return { text: `顺延至 ${shortDate(info.movedTo ?? '')}`, cls: '' };
  // 今天 = 可执行；已豁免 = 本周不做。二者绝不能再用同一颜色。
  if (info.status === 'open') return { text: '今天', cls: 'chip--on' };
  if (info.status === 'later') {
    const when = info.movedTo ?? '';
    if (when && when < today) return { text: '未完成', cls: 'chip--warn' };
    return { text: shortDate(when), cls: '' };
  }
  if (info.status === 'excused') return { text: '已豁免', cls: '' };
  if (info.status === 'cancelled') return { text: '已取消', cls: '' };
  return null;
}
