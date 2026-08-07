/**
 * 머무름을 "채워지는 막대"가 아니라 "하나씩 놓이는 점"으로 셉니다.
 *
 * 막대는 값이 조금만 흔들려도 눈에 보입니다. AI가 한두 프레임 사람을
 * 놓치면 그 순간 멈춤이 그대로 드러나 턱턱거립니다.
 *
 * 점은 켜졌거나 안 켜졌거나 둘 중 하나입니다. 그 사이의 흔들림은 아예
 * 표현되지 않으므로 보이지 않습니다. 점 하나가 놓이는 순간만 하나의
 * 사건으로 읽히고, 불규칙한 간격은 결함이 아니라 리듬이 됩니다.
 */

/**
 * 점의 최대 개수입니다. 머무름 시간을 길게 잡아도 점이 끝없이 늘어나지
 * 않게 합니다. 이보다 길면 점 하나가 여러 초를 나타냅니다.
 */
export const MAX_DWELL_MARKS = 12;

/** 머무름 시간에 맞는 점의 개수 */
export function markCount(
  requiredSeconds: number,
  maxMarks: number = MAX_DWELL_MARKS,
): number {
  const seconds = Math.max(0, Math.floor(requiredSeconds));
  const limit = Math.max(1, Math.floor(maxMarks));
  return Math.min(limit, Math.max(1, seconds));
}

/** 점 하나가 나타내는 시간(초). 기본 설정에서는 정확히 1초입니다. */
export function secondsPerMark(
  requiredSeconds: number,
  maxMarks: number = MAX_DWELL_MARKS,
): number {
  const seconds = Math.max(0, requiredSeconds);
  return seconds / markCount(seconds, maxMarks);
}

/**
 * 지금 몇 개가 켜져 있어야 하는지.
 *
 * 마지막 점은 머무름이 다 찼을 때만 켜집니다. 다 차면 곧바로 말씀이
 * 바뀌므로, 모든 점이 켜진 모습은 아주 잠깐만 보입니다.
 */
export function litMarks(
  chargeMs: number,
  requiredSeconds: number,
  maxMarks: number = MAX_DWELL_MARKS,
): number {
  const count = markCount(requiredSeconds, maxMarks);
  const requiredMs = Math.max(1, requiredSeconds * 1000);
  if (!Number.isFinite(chargeMs) || chargeMs <= 0) return 0;

  const ratio = Math.min(1, chargeMs / requiredMs);
  return Math.min(count, Math.floor(ratio * count));
}
