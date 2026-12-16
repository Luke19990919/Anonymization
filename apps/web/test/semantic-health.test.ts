/**
 * ADR-015（PM 12-16）：N_recover = 3、T_escalate = 累計真正失敗 30 s；預算跳過暫停計時。
 * 驗收情境對應：預算跳過連續 60 s 不終止；失敗 20 s → 成功 1 幀 → 再失敗 20 s 不終止；持續失敗 30 s 終止。
 */
import { describe, expect, it } from 'vitest';
import { faultAt, parseFaultPlan } from '../src/sender/semantic/model';
import { SemanticHealth } from '../src/sender/semantic/health';

const run = (h: SemanticHealth, evs: ['success' | 'failure' | 'neutral', number][]) => evs.map(([e, t]) => h.record(e, t));
const every = (ev: 'success' | 'failure' | 'neutral', from: number, to: number, step = 1000) => {
  const out: ['success' | 'failure' | 'neutral', number][] = [];
  for (let t = from; t < to; t += step) out.push([ev, t]);
  return out;
};

describe('SemanticHealth', () => {
  it('一次失敗後，前兩次成功照 B，第三次成功恢復', () => {
    const h = new SemanticHealth();
    expect(run(h, [['success', 0], ['failure', 1000], ['success', 2000], ['success', 3000], ['success', 4000], ['success', 5000]])).toEqual(['normal', 'b', 'b', 'b', 'normal', 'normal']);
  });

  it('恢復期間再失敗就重新計數；預算跳過不推進也不重設恢復', () => {
    const h = new SemanticHealth();
    expect(run(h, [['failure', 0], ['success', 1], ['neutral', 2], ['success', 3], ['failure', 4], ['success', 5], ['success', 6], ['success', 7]])).toEqual(['b', 'b', 'b', 'b', 'b', 'b', 'b', 'normal']);
  });

  it('持續真正失敗累計到 30 s 就升級', () => {
    const h = new SemanticHealth();
    const v = run(h, every('failure', 0, 31_001));
    expect(v.indexOf('escalate')).toBe(30); // t = 30 s 那一幀結算後 F = 30 s
    expect(v.slice(0, 30).every((x) => x === 'b')).toBe(true);
  });

  it('只有預算跳過，60 s 也不升級', () => {
    const h = new SemanticHealth();
    expect(run(h, every('neutral', 0, 60_001)).every((x) => x === 'b')).toBe(true);
  });

  it('失敗 20 s → 成功 1 幀 → 再失敗 20 s：成功歸零，不升級', () => {
    const h = new SemanticHealth();
    const v = run(h, [...every('failure', 0, 20_000), ['success', 20_000], ...every('failure', 21_000, 41_000)]);
    expect(v).not.toContain('escalate');
  });

  it('預算跳過期間暫停計時，不歸零：失敗 20 s、跳過 60 s、再失敗 10 s → 升級', () => {
    const h = new SemanticHealth();
    // 最後一個失敗幀到第一個跳過幀的間隔（1 s）也算進 F（「這一幀到下一幀」）
    const v = run(h, [...every('failure', 0, 20_000), ...every('neutral', 20_000, 80_000), ...every('failure', 80_000, 92_000)]);
    const first = v.indexOf('escalate');
    expect(first).toBeGreaterThan(0);
    // 失敗 20 幀（0–19 s）結算 20 s；80 s 起再 10 幀 → 第 90 s 那一幀結算到 30 s
    expect(first).toBe(20 + 60 + 10);
  });
});

describe('VITE_PERF_MODEL_FAULT_PLAN（量測建置的時間窗故障）', () => {
  it('解析種類與 [from, to) 時間窗', () => {
    const plan = parseFaultPlan('timeout:0-20000,skip:20000-40000,timeout:40000-50000,success:20000-20001');
    expect(plan).toHaveLength(4);
    expect(faultAt(plan, 0)).toBe('timeout');
    expect(faultAt(plan, 19_999)).toBe('timeout');
    expect(faultAt(plan, 20_000)).toBe('success'); // 重疊時 success 優先
    expect(faultAt(plan, 20_001)).toBe('skip');
    expect(faultAt(plan, 45_000)).toBe('timeout');
    expect(faultAt(plan, 50_000)).toBeNull();
  });
  it('格式錯誤就丟錯（量測建置不默默忽略）', () => {
    expect(() => parseFaultPlan('slow:0-10')).toThrow();
    expect(parseFaultPlan('')).toEqual([]);
  });
});
