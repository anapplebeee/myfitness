// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { displayToKg, kgToDisplay, useLoadUnit } from './useLoadUnit';
import { immersive, setImmersive } from './useImmersive';
import {
  closeLive,
  closeSession,
  closeTemplateEditor,
  editingTemplateId,
  liveSessionId,
  openSession,
  openSessionId,
  openTemplateEditor,
  startLive,
} from './useOverlay';

describe('UI 状态组合式工具 (useLoadUnit / useImmersive / useOverlay)', () => {
  it('kg 与 lb 换算可逆且切换单位即时生效', () => {
    const { unit, setUnit } = useLoadUnit();
    setUnit('lb');
    expect(unit.value).toBe('lb');
    const lb = kgToDisplay(100_000, 'lb');
    expect(lb).toBeCloseTo(220.462, 2);
    expect(displayToKg(lb, 'lb')).toBeCloseTo(100, 3);
    setUnit('kg');
    expect(unit.value).toBe('kg');
  });

  it('沉浸模式与全屏浮层开关互相独立', () => {
    setImmersive(true);
    expect(immersive.value).toBe(true);
    setImmersive(false);
    expect(immersive.value).toBe(false);

    openTemplateEditor('tpl-1');
    openSession('ses-1');
    startLive('ses-2');
    expect(editingTemplateId.value).toBe('tpl-1');
    expect(openSessionId.value).toBe('ses-1');
    expect(liveSessionId.value).toBe('ses-2');

    closeTemplateEditor();
    closeSession();
    closeLive();
    expect(editingTemplateId.value).toBeNull();
    expect(openSessionId.value).toBeNull();
    expect(liveSessionId.value).toBeNull();
  });
});
