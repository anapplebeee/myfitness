import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import ProfileWeightCard from './ProfileWeightCard.vue';

describe('ProfileWeightCard', () => {
  it('没有记录时显示破折号，而不是 0.0 kg', () => {
    const wrapper = mount(ProfileWeightCard, {
      props: {
        latestKg: null,
        deltaKg: 0,
        recordCount: 0,
        goalKg: null,
        tone: 'neutral',
        points: [],
      },
    });
    expect(wrapper.find('.weight__value').text()).toContain('—');
    expect(wrapper.find('.weight__value').text()).not.toMatch(/^0\.0/);
    expect(wrapper.find('.weight__goal').text()).toContain('未设置目标');
  });

  it('有记录时展示公斤数，并用朝向目标的色调', () => {
    const wrapper = mount(ProfileWeightCard, {
      props: {
        latestKg: 72.4,
        deltaKg: -0.6,
        recordCount: 5,
        goalKg: 70,
        tone: 'good',
        points: [73, 72.8, 72.4],
        startDate: '10月1日',
        endDate: '11月27日',
      },
    });
    expect(wrapper.find('.weight__value').text()).toContain('72.4');
    expect(wrapper.find('.weight__delta').classes()).toContain('tone-good');
    expect(wrapper.find('.weight__delta').text()).toContain('-0.6');
    expect(wrapper.find('.weight__dates').text()).toContain('10月1日');
    expect(wrapper.find('.weight__dates').text()).toContain('11月27日');
  });
});
