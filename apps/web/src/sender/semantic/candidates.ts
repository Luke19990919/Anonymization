/**
 * 模型開啟時，worker 只呼叫一次 explain()：同一份判定同時給模型（rule／rid 特徵）和規則候選。
 * candidatesFromDecisions 必須和 privacy-core 的 classify() 輸出完全相同（classify = explain + 這個轉換），
 * test/semantic-candidates.test.ts 會用多個合成頁逐筆比對，避免兩邊各自演變。
 */
import type { Candidate, Decision, MaskRect } from '@anon/privacy-core';
import type { MaskOrigin } from '../worker-protocol';

export function candidatesFromDecisions(decisions: readonly Decision[]): Candidate[] {
  const out: Candidate[] = [];
  for (const d of decisions) {
    if (d.action === 'mask' && d.category) {
      const c: Candidate = { boxId: d.boxId, category: d.category, reason: d.reason, confidence: d.confidence };
      if (d.span) c.span = d.span;
      out.push(c);
    }
  }
  return out;
}

/** 量測建置：每個遮罩由哪些來源造成（遮罩合併後可能有多個）。只記來源種類，不含文字。 */
export function maskOrigins(
  masks: readonly MaskRect[],
  groups: { rule: readonly Candidate[]; extra: readonly Candidate[]; semantic: readonly Candidate[]; unkIds?: ReadonlySet<string> },
): MaskOrigin[][] {
  const by = new Map<string, Set<MaskOrigin>>();
  const add = (id: string, o: MaskOrigin) => {
    let s = by.get(id);
    if (!s) by.set(id, (s = new Set()));
    s.add(o);
  };
  for (const c of groups.rule) add(c.boxId, 'rule');
  for (const c of groups.extra) add(c.boxId, c.reason.startsWith('UNKNOWN_') ? 'unreadable' : 'line');
  for (const c of groups.semantic)
    add(c.boxId, !c.reason.startsWith('UNKNOWN_') ? 'model' : groups.unkIds?.has(c.boxId) ? 'unk' : 'failclosed');
  return masks.map((m) => {
    const s = new Set<MaskOrigin>();
    for (const id of m.sourceBoxIds) for (const o of by.get(id) ?? []) s.add(o);
    return [...s].sort();
  });
}
