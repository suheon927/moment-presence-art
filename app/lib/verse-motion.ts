/**
 * 어절이 나타나고 사라지는 리듬을 정합니다.
 *
 * 모든 어절을 같은 간격, 같은 속도로 움직이면 기계가 타이핑하는 것처럼
 * 보입니다. 사람이 문장을 읽거나 말할 때의 리듬은 그렇지 않습니다.
 * 그래서 세 가지를 섞습니다.
 *
 * 1. 쉼표나 마침표 뒤에서는 숨을 한 번 쉽니다.
 * 2. 어절마다 미세하게 다른 지연과 속도를 줍니다. 같은 구절은 언제나
 *    같은 모션이 나오도록, 무작위가 아니라 글자에서 값을 만듭니다.
 * 3. 전체 흐름은 아주 완만하게만 느려집니다.
 *
 * 반대로, 가속을 세게 주면 초반이 한꺼번에 쏟아지고 후반이 뚝뚝
 * 끊어져서 오히려 더 인위적으로 보입니다. 자연스러움은 큰 곡선이
 * 아니라 작은 불규칙함에서 나옵니다.
 */

export type VerseRole = "entering" | "leaving";

export type WordStep = {
  delayMs: number;
  durationMs: number;
};

/** 전환 시간 중 이전 말씀이 빠져나가는 구간 */
export const VERSE_LEAVE_WINDOW = 0.35;
/** 전환 시간 중 다음 말씀이 들어오기 시작하는 지점 */
export const VERSE_ENTER_START = 0.4;

/** 어절 하나가 움직이는 기본 시간 */
const WORD_IN_MS = 720;
const WORD_OUT_MS = 480;

/**
 * 어절 사이 평균 간격의 상한입니다. 이 값이 어절 지속시간보다 훨씬
 * 짧아야 여러 어절이 겹쳐 흐릅니다. 지속시간에 가까우면 한 단어씩
 * 끊어져 보입니다.
 */
const STEP_IN_MS = 92;
const STEP_OUT_MS = 46;

/** 쉼표·마침표 뒤에 얼마나 더 쉴지(한 걸음을 1로 봤을 때) */
const BREATH_WEIGHT = 1;

/** 흔들림의 크기. 걸음 간격 대비 비율입니다. */
const JITTER_RATIO = 0.34;

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/**
 * 글자에서 -1~1 사이 값을 만듭니다. 같은 구절이면 항상 같은 값이 나오므로
 * 다시 볼 때마다 모션이 달라지지 않습니다.
 */
function textJitter(text: string, index: number): number {
  let hash = (2166136261 ^ (index + 1)) >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash ^ text.charCodeAt(i)) >>> 0;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return ((hash % 2001) - 1000) / 1000;
}

/** 구절 본문을 어절로 나눕니다. */
export function splitWords(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

/**
 * 어절 하나하나의 지연과 지속시간을 계산합니다. 마지막 칸은 구절 출처
 * 자리이므로, 반환 길이는 어절 수 + 1입니다.
 *
 * 모든 움직임은 주어진 구간 안에서 끝납니다.
 */
export function wordSchedule(
  words: string[],
  reference: string,
  transitionMs: number,
  role: VerseRole,
): WordStep[] {
  const slots = [...words, reference];
  const count = slots.length;
  const leaving = role === "leaving";

  const baseDuration = leaving ? WORD_OUT_MS : WORD_IN_MS;
  const stepCap = leaving ? STEP_OUT_MS : STEP_IN_MS;
  const offsetMs = leaving ? 0 : transitionMs * VERSE_ENTER_START;
  const windowMs = Math.max(
    baseDuration,
    leaving ? transitionMs * VERSE_LEAVE_WINDOW : transitionMs - offsetMs,
  );

  // 어절마다 걸음의 무게. 쉼표 뒤에는 한 걸음 더 쉽니다.
  const weights = slots.map((_, index) => {
    if (index === 0) return 0;
    const previous = String(slots[index - 1]);
    return 1 + (/[,.!?~]$/.test(previous) ? BREATH_WEIGHT : 0);
  });

  const totalWeight = weights.reduce((sum, w) => sum + w, 0) || 1;
  let running = 0;
  const positions = weights.map((weight) => {
    running += weight;
    return running / totalWeight;
  });

  // 1에 가까울수록 고른 걸음입니다. 등장은 뒤로 갈수록 아주 조금
  // 여유로워지고, 퇴장은 아주 조금 서둘러 흩어집니다.
  const shape = (t: number) => Math.pow(clamp(t, 0, 1), leaving ? 0.92 : 1.1);

  // 마지막 어절이 시작할 수 있는 가장 늦은 시각까지의 폭
  const span = Math.max(
    0,
    Math.min(windowMs - baseDuration, stepCap * Math.max(0, count - 1)),
  );
  const stepGap = count > 1 ? span / (count - 1) : 0;
  const jitterSpread = stepGap * JITTER_RATIO;

  return slots.map((slot, index) => {
    const text = String(slot);
    const wobble = textJitter(text, index);

    // 길고 무거운 어절은 조금 더 천천히 움직입니다.
    const letters = [...text].length;
    const weightFactor = clamp(letters / 7, 0, 1);
    const durationMs = Math.round(
      baseDuration * (0.9 + 0.22 * weightFactor + 0.07 * wobble),
    );

    const rawDelay = offsetMs + span * shape(positions[index]);
    // 흔들림을 더해도 구간 밖으로 나가지 않게 잡아둡니다.
    const latestStart = offsetMs + windowMs - durationMs;
    const delayMs = Math.round(
      clamp(rawDelay + wobble * jitterSpread, offsetMs, Math.max(offsetMs, latestStart)),
    );

    return { delayMs, durationMs };
  });
}
