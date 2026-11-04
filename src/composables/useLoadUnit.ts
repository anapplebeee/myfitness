import { ref } from 'vue';
import { KEYS } from '../store/storageKeys';

/**
 * 重量显示单位偏好（kg / lb）。
 *
 * 为什么要有：训练页、训练详情、教练页各自持有一个局部 ref，
 * 默认都是 kg。用 lb 的人每进一次训练都要重新点一次单位，
 * 历史里写的又是 kg，同一段数据在两处读起来是两个数
 * （实测 100 kg 在 lb 视角应显示 220.5，详情页却仍写 100 kg）。
 *
 * 这里做成模块级单例 + 本地持久化：三处共享同一份偏好，
 * 用户在任一处切换，其他地方立即跟上，下次启动仍是他选的单位。
 * 存本地而不是 AppState：这是"这台设备怎么显示"，不是业务数据。
 */
export type LoadUnit = 'kg' | 'lb';

const LB_PER_KG = 2.20462;

function read(): LoadUnit {
  try {
    return localStorage.getItem(KEYS.unit) === 'lb' ? 'lb' : 'kg';
  } catch {
    return 'kg';
  }
}

const unit = ref<LoadUnit>(read());

export function kgToDisplay(grams: number, u: LoadUnit): number {
  const kg = grams / 1000;
  return u === 'lb' ? kg * LB_PER_KG : kg;
}

export function displayToKg(value: number, u: LoadUnit): number {
  return u === 'lb' ? value / LB_PER_KG : value;
}

export function useLoadUnit() {
  function setUnit(next: LoadUnit): void {
    if (next === unit.value) return;
    unit.value = next;
    try {
      localStorage.setItem(KEYS.unit, next);
    } catch {
      /* 存不进去就只在本次运行内生效，不影响训练 */
    }
  }

  return { unit, setUnit };
}
