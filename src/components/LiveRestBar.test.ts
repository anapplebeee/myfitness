import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import LiveRestBar from './LiveRestBar.vue';

describe('LiveRestBar', () => {
  it('计时中显示剩余时间，可加时或跳过', async () => {
    const wrapper = mount(LiveRestBar, {
      props: { running: true, finished: false, remainingText: '1:30' },
    });
    expect(wrapper.text()).toContain('1:30');
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('add30')).toHaveLength(1);
  });

  it('结束后给出可操作的提示，而不是直接消失', async () => {
    const wrapper = mount(LiveRestBar, {
      props: { running: false, finished: true, remainingText: '0:00' },
    });
    expect(wrapper.get('[role="status"]').text()).toContain('可以开始下一组');
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('dismiss')).toHaveLength(1);
  });
});
