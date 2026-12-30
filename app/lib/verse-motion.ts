/**
 * 말씀이 바뀌는 시간 배분을 정합니다.
 *
 * 이전 말씀은 초점이 풀리듯 흐려지며 물러나고, 그 자리에서 다음 말씀이
 * 또렷해집니다. 글자는 자리를 옮기지 않고 말씀 전체가 한 덩어리로
 * 바뀝니다. 어절을 하나씩 움직이면 말씀보다 움직임이 먼저 보입니다.
 *
 * 두 말씀은 둘 다 흐릿할 때만 잠깐 겹칩니다. 겹치지 않으면 화면이 텅 비어
 * 끊겨 보이고, 또렷할 때 겹치면 글자가 엉켜 보입니다.
 *
 * 흐려지는 정도와 속도 곡선은 app/globals.css 의 verse-blur-in,
 * verse-blur-out 에 있습니다.
 */

export type VerseRole = "entering" | "leaving";

/** 전환 시간 중 이전 말씀이 다 물러나는 지점 */
export const VERSE_LEAVE_END = 0.53;
/** 전환 시간 중 다음 말씀이 떠오르기 시작하는 지점 */
export const VERSE_ENTER_START = 0.28;

/** 구절 본문을 어절로 나눕니다. */
export function splitWords(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

/** 말씀 한 겹이 언제 시작해 얼마나 걸리는지 계산합니다. */
export function verseTiming(
  transitionMs: number,
  role: VerseRole,
): { delayMs: number; durationMs: number } {
  const total = Math.max(0, transitionMs);
  if (role === "leaving") {
    return { delayMs: 0, durationMs: Math.round(total * VERSE_LEAVE_END) };
  }
  const delayMs = Math.round(total * VERSE_ENTER_START);
  return { delayMs, durationMs: total - delayMs };
}
