/**
 * span 止血（PM 12-16 隱私裁定，核心方案 A）：送進 planMasks 的候選一律不帶 span，每個候選都遮整個框。
 *
 * 原因：政策的 inlineValueSpan 把「開頭 20 字以內第一個冒號之前」整段當成標籤。「姓名 王小明 備註: 無」只會得到「無」的 span，
 * 「戶別 5F-3 備註: 已繳」「地址 … 備註: …」也一樣。多段框（splitLongBox 切開的長框）有逐段 chars，planMasks 會走 span 模式，
 * 只遮 span 所在的那一段，值所在的段就外露。mask() 先到先贏，所以後面的規則不會再把整框補遮。
 * 單段框沒有 chars，本來就遮整框，所以這個止血只會讓多段框多遮，不會少遮。
 *
 * 恢復條件：政策保證「span 以外只剩標籤詞」（核心和 AI 科學家），或者 v8.2 的多區間 span。恢復要 PM 裁定，
 * 並重跑雙標籤回歸（test/span-off.test.ts、QA mislabel 第 4 頁）。
 */
import type { Candidate } from '@anon/privacy-core';

/** 拿掉每個候選的 span（不改動輸入）。analysis.worker.ts 呼叫 planMasks 前的最後一次就是安全保證。 */
export function stripSpans(cands: readonly Candidate[]): Candidate[] {
  return cands.map((c) => {
    if (c.span === undefined) return c;
    const { span: _dropped, ...rest } = c;
    return rest;
  });
}

/** 量測建置的探針：原本帶 span、被拿掉的框。spanOutcome 對這些框報 'SPAN_OFF'，不會報 'SPAN'。 */
export function spanBoxIds(cands: readonly Candidate[]): Set<string> {
  return new Set(cands.filter((c) => c.span !== undefined).map((c) => c.boxId));
}

/** 探針的 spanOutcome：原本帶 span 的框一律 'SPAN_OFF'。止血解除時，worker 改回 mask-probe 的 spanOutcomes()。 */
export function spanOffOutcome(ids: ReadonlySet<string> | undefined): Map<string, string[]> {
  return new Map([...(ids ?? [])].map((id): [string, string[]] => [id, ['SPAN_OFF']]));
}
