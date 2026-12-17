/**
 * 產品類型白名單：web（主持人頁 H1、受測者頁 S1）和 signaling（`POST /session` 只接受這裡的代碼）共用的唯一來源
 * （PM 12-17 裁定，host-session-contract v2 §2.2）。支援與否依 ADR-014 §13 的 LOGO 判定，由 PM 和 AI 科學家維護；
 * 新增或移除類型只改這裡和 ui-spec §5 的文案（`host.domain.option.<code>`、`.desc`）。
 */
export type DomainOption = { readonly code: string; readonly supported: boolean };

export const DOMAINS: readonly DomainOption[] = Object.freeze([
  // v1（12-25）：沒有產品類型選單，主持人頁固定送 'general'（PM 12-17；核心同意，只是白名單的資料變更）。
  // v1 只用規則、沒有模型，遮蔽對每種產品都一樣，所以 supported。v1.1 恢復選單時再決定它的去留。
  Object.freeze({ code: 'general', supported: true }),
  Object.freeze({ code: 'eduAdmin', supported: true }), // z6 LOGO 99.11%（ADR-014 §14）
  Object.freeze({ code: 'propertyHospitality', supported: false }), // z7 LOGO 91.48%
  Object.freeze({ code: 'fitness', supported: false }), // z11 只有盲測值，沒有 LOGO
  Object.freeze({ code: 'autoService', supported: false }), // z12 只有盲測值，沒有 LOGO
  Object.freeze({ code: 'other', supported: false }),
]);

export function findDomain(code: string | null | undefined): DomainOption | null {
  return DOMAINS.find((d) => d.code === code) ?? null;
}

/**
 * signaling 的 `POST /session` 用：只有**支援的**代碼可以建立工作階段。
 * 不支援的類型在 H1 就擋下、不會呼叫 `POST /session`（ui-spec 4A.8：「checked 但類型不支援」照理不會發生）。
 */
export function isSupportedDomain(code: unknown): code is string {
  return typeof code === 'string' && DOMAINS.some((d) => d.code === code && d.supported);
}
