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
        heroTitle: '上肢 A',
        todayInfo: info({ state: 'partial', session, credited: false }),
      },
    });
    expect(wrapper.get('[data-testid="today-hero-primary"]').text()).toContain('继续这场');
    expect(wrapper.text()).toContain('默认不计入周目标');
    await wrapper.get('[data-testid="today-hero-primary"]').trigger('click');
    expect(wrapper.emitted('continue-session')).toHaveLength(1);
  });

  it('恢复上次训练，热身与已跳过的组不会占下一个工作组的位置', () => {
    const session = {
      title: '上肢 A', businessDate: '2026-12-03', status: 'active',
      exercises: [{
        exerciseId: 'bb-bench', targetSets: 3, sets: [
          { kind: 'warmup', status: 'completed' },
          { kind: 'work', status: 'completed' },
          { kind: 'work', status: 'skipped' },
          { kind: 'work', status: 'planned' },
        ],
      }],
    } as unknown as TodayTraining['session'];
    const wrapper = mount(TodayHero, { props: {
      ...base, heroTitle: '上肢 A', todayInfo: info({ state: 'live', session }),
    } });
    expect(wrapper.get('.hero__title').text()).toBe('上肢 A');
    expect(wrapper.get('[data-testid="hero-work-sets"]').text()).toContain('1/3 组');
    expect(wrapper.get('[data-testid="hero-next-set"]').text()).toContain('第 3 组');
    expect(wrapper.text()).toContain('12月3日');
  });

  it('自报训练没有逐组记录，不能显示虚构的容量和百分比', () => {
    const session = { title: '慢跑', exercises: [], completionBasis: 'selfReported' } as unknown as TodayTraining['session'];
    const wrapper = mount(TodayHero, { props: {
      ...base, heroTitle: '慢跑', todayInfo: info({ state: 'done', session }),
    } });
    expect(wrapper.text()).toContain('自报');
    expect(wrapper.text()).not.toMatch(/0 kg|100%|0\/0/);
  });
});
