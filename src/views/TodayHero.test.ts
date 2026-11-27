import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import TodayHero from './TodayHero.vue';
import type { TodayTraining } from '../domain/today';

function info(over: Partial<TodayTraining> = {}): TodayTraining {
  return {
    state: 'rest',
    occurrence: null,
    movedTo: null,
    session: null,
    openCount: 0,
    credited: false,
    ...over,
  };
}

const base = {
  todayPlan: null,
  todayPlanSets: 0,
  heroTitle: '今天没有安排',
  doneThisWeek: 1,
  weekGoal: 3,
  demoMode: false,
};

describe('TodayHero', () => {
  it('休息日主按钮是自由训练，不会写成开始训练', () => {
    const wrapper = mount(TodayHero, { props: { ...base, todayInfo: info({ state: 'rest' }) } });
    expect(wrapper.get('[data-testid="today-hero-primary"]').text()).toContain('自由训练');
    expect(wrapper.text()).toContain('休息也是训练的一部分');
  });

  it('部分完成给出继续这场，并提示默认不计入周目标', async () => {
    const session = {
      id: 's1',
      title: '上肢 A',
      businessDate: '2026-11-27',
      exercises: [{ exerciseId: 'x', targetSets: 4, sets: [] }],
    } as unknown as TodayTraining['session'];
    const wrapper = mount(TodayHero, {
      props: {
        ...base,
        heroTitle: '今天只练了一半',
        todayInfo: info({ state: 'partial', session, credited: false }),
      },
    });
    expect(wrapper.get('[data-testid="today-hero-primary"]').text()).toContain('继续这场');
    expect(wrapper.text()).toContain('默认不计入周目标');
    await wrapper.get('[data-testid="today-hero-primary"]').trigger('click');
    expect(wrapper.emitted('continue-session')).toHaveLength(1);
  });
});
