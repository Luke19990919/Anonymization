/**
 * 產品類型：唯一來源是 `@anon/privacy-core` 的 DOMAINS（PM 12-17 裁定；signaling 的白名單用同一份）。
 * 這裡只加上 web 端的文案 key。
 */
export { DOMAINS, findDomain, type DomainOption } from '@anon/privacy-core';

export const domainCopyKey = (code: string) => `host.domain.option.${code}`;
