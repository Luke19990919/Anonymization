// 注意：markReleased 刻意不匯出；RELEASED 只能經 releaseGate() 產生。
export {
  TERMINAL_STATES,
  allowedNext,
  canTransition,
  isTerminal,
  routeTriage,
  createFrame,
  transition,
  reject,
  InvalidFrameTransitionError,
} from './frameMachine.js';
export type { Frame, RejectReason, TriageOutcome } from './frameMachine.js';
export * from './releaseGate.js';
