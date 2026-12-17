import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import ProfileWeightCard from './ProfileWeightCard.vue';

describe('ProfileWeightCard', () => {
  it('没有记录时显示破折号，而不是 0.0 kg', () => {
    const wrapper = mount(ProfileWeightCard, {
      props: {
        latestKg: null,
        changeLabel: '',
        goalKg: null,
        tone: 'neutral',
        points: [],
      },
    });
    expect(wrapper.find('.weight__value').text()).toContain('—');
    expect(wrapper.find('.weight__value').text()).not.toMatch(/^0\.0/);
    expect(wrapper.find('.weight__goal').text()).toContain('未设置目标');
    expect(wrapper.find('svg').exists()).toBe(false);
    expect(wrapper.get('.weight__hint').text()).toContain('记体重');
  });

  it('有记录时展示公斤数，并用朝向目标的色调', () => {
    const wrapper = mount(ProfileWeightCard, {
      props: {
        latestKg: 72.4,
        changeLabel: '较 7 天前 -0.6 kg',
        goalKg: 70,
        tone: 'good',
        points: [73, 72.8, 72.4],
        startDate: '10月1日',
        endDate: '11月27日',
      },
    });
    expect(wrapper.find('.weight__value').text()).toContain('72.4');
    expect(wrapper.find('.weight__delta').classes()).toContain('tone-good');
    expect(wrapper.find('.weight__delta').text()).toBe('较 7 天前 -0.6 kg');
    expect(wrapper.find('.weight__dates').text()).toContain('10月1日');
    expect(wrapper.find('.weight__dates').text()).toContain('11月27日');
    expect(wrapper.find('svg').exists()).toBe(true);
    expect(wrapper.find('.weight__hint').exists()).toBe(false);
  });

  it('不足两条记录时不展示涨跌文案', () => {
    const wrapper = mount(ProfileWeightCard, {
      props: {
        latestKg: 72.4,
        changeLabel: '',
        goalKg: 70,
        tone: 'neutral',
        points: [72.4],
        startDate: '10月1日',
        endDate: '10月1日',
      },
    });
    expect(wrapper.find('.weight__delta').exists()).toBe(false);
    expect(wrapper.find('svg').exists()).toBe(false);
    expect(wrapper.find('.weight__dates').exists()).toBe(false);
    expect(wrapper.get('.weight__hint').text()).toContain('再记录一天');
  });
});
