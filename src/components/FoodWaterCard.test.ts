import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import FoodWaterCard from './FoodWaterCard.vue';

describe('FoodWaterCard', () => {
  it('展示当前水量与目标，并在快捷按钮上报添加量', async () => {
    const wrapper = mount(FoodWaterCard, {
      props: { totalMl: 300, goalMl: 2000, pct: 15, hint: '再喝一点', amounts: [200, 300, 500] },
    });
    expect(wrapper.text()).toContain('300');
    expect(wrapper.text()).toContain('2000');
    expect(wrapper.get('[role="img"]').attributes('aria-label')).toContain('300');
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('add')?.[0]).toEqual([200]);
  });
});
