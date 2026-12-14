/** 與整數相差 ≤ SNAP_EPSILON 的座標先吸附到該整數（避免 99.9999999 被 floor 成 99）。 */
export const SNAP_EPSILON = 1e-9;
