// 擁有者：AI 科學家（src/policy/）。此為核心工程師依協調內容建立的初版，可直接覆寫。
import type { Rect } from '../types.js';

/** 頁面上下文。網頁版沒有無障礙樹，可選欄位可以不填。 */
export type PageContext = {
  frameWidth: number;
  frameHeight: number;
  dpiScale?: number;
  locale?: string;
  knownInputFields?: Rect[];
  notificationRegions?: Rect[];
};
