import type { ArtworkSettings } from "../artwork.config";

/**
 * 고정된 카메라의 "빈 화면"을 기억해 두고, 그와 다른 덩어리가 얼마나
 * 자리를 차지하는지 봅니다.
 *
 * 물체 탐지가 가장 약한 조건이 **가만히 서 있는 사람**입니다. 반대로 배경
 * 차분은 그때 가장 강합니다. 움직이지 않아도 배경과 다르기 때문입니다.
 * 그래서 이 신호는 사람을 새로 찾는 데 쓰지 않고, 이미 사람으로 확인된
 * 뒤에 **머무름을 유지하는 근거**로만 씁니다. 사람이 아닌 것이 사람으로
 * 인정되는 일은 여전히 물체 탐지가 막습니다.
 *
 * 계산은 작게 줄인 흑백 화면(예: 96×72) 위에서 하므로 매우 가볍습니다.
 */

export type BackgroundConfig = {
  /** 배경과 다르다고 볼 밝기 차이(0~255) */
  diffThreshold: number;
  /** 자리를 차지했다고 볼 전경 비율(0~1). 0이면 이 기능을 쓰지 않습니다. */
  occupiedRatio: number;
  /** 아무도 없을 때 배경을 따라가는 속도(0~1) */
  learnRate: number;
  /** 이 비율을 넘으면 조명이 바뀐 것으로 보고 배경을 다시 배웁니다 */
  relearnRatio: number;
};

export type BackgroundState = {
  /** 배경으로 기억한 밝기. 화면 크기가 바뀌면 다시 만듭니다. */
  model: Float32Array | null;
  /** 배경을 배운 프레임 수 */
  frames: number;
  /** 배경과 다른 픽셀의 비율(0~1) */
  coverage: number;
  /** 누군가 자리를 차지하고 있는지 */
  occupied: boolean;
  /** 조명 변화로 배경을 다시 배우는 중인지 */
  relearning: boolean;
};

/** 배경을 믿을 수 있게 되기까지 필요한 프레임 수 */
const WARMUP_FRAMES = 8;

/**
 * 전경으로 잡힌 자리도 아주 천천히는 배경에 섞습니다. 그래야 관객이 두고
 * 간 물건이 영원히 "사람 있음"으로 남지 않습니다.
 *
 * 이 값이 균형점입니다. 기본 설정에서
 * - 서 있는 사람: 2분 가까이 계속 사람으로 남습니다.
 * - 두고 간 물건: 2~3분이면 배경으로 흡수됩니다.
 *
 * 전시에서 2분을 꼼짝없이 서 있는 관객은 드물고, 그런 경우에도
 * `한 사람당 말씀 수` 상한이 이미 작품을 멈춰 둡니다.
 */
const FOREGROUND_LEARN_DIVISOR = 8;

/** 조명이 바뀐 것으로 판단했을 때 배경을 새로 배우는 속도 */
const RELEARN_RATE = 0.35;

export function createBackgroundState(): BackgroundState {
  return {
    model: null,
    frames: 0,
    coverage: 0,
    occupied: false,
    relearning: false,
  };
}

/** 배경을 충분히 배웠는지 */
export function isBackgroundReady(state: BackgroundState): boolean {
  return state.model !== null && state.frames >= WARMUP_FRAMES;
}

/**
 * 흑백 한 프레임을 배경 모델에 반영하고 점유 여부를 갱신합니다.
 * gray는 픽셀당 0~255 밝기입니다.
 */
export function advanceBackground(
  previous: BackgroundState,
  gray: ArrayLike<number>,
  config: BackgroundConfig,
): BackgroundState {
  const size = gray.length;
  if (size === 0) return previous;

  // 처음이거나 화면 크기가 바뀌면 지금 화면을 배경으로 삼고 시작합니다.
  if (!previous.model || previous.model.length !== size) {
    const model = new Float32Array(size);
    for (let i = 0; i < size; i += 1) model[i] = gray[i];
    return {
      model,
      frames: 1,
      coverage: 0,
      occupied: false,
      relearning: false,
    };
  }

  const model = previous.model;
  const threshold = Math.max(1, config.diffThreshold);

  let different = 0;
  for (let i = 0; i < size; i += 1) {
    if (Math.abs(gray[i] - model[i]) > threshold) different += 1;
  }
  const coverage = different / size;

  // 화면 대부분이 달라졌다면 사람이 아니라 조명이 바뀐 것입니다.
  if (coverage >= Math.min(1, Math.max(0, config.relearnRatio))) {
    for (let i = 0; i < size; i += 1) {
      model[i] += (gray[i] - model[i]) * RELEARN_RATE;
    }
    return {
      model,
      frames: previous.frames + 1,
      coverage,
      occupied: false,
      relearning: true,
    };
  }

  const ready = previous.frames + 1 >= WARMUP_FRAMES;
  const occupied =
    ready && config.occupiedRatio > 0 && coverage >= config.occupiedRatio;

  // 배경으로 보이는 자리는 정상 속도로, 전경으로 잡힌 자리는 아주 느리게만
  // 따라갑니다. 그래야 서 있는 사람이 배경에 흡수되지 않습니다.
  const base = Math.min(1, Math.max(0, config.learnRate));
  const slow = base / FOREGROUND_LEARN_DIVISOR;
  for (let i = 0; i < size; i += 1) {
    const isForeground = Math.abs(gray[i] - model[i]) > threshold;
    model[i] += (gray[i] - model[i]) * (isForeground ? slow : base);
  }

  return {
    model,
    frames: previous.frames + 1,
    coverage,
    occupied,
    relearning: false,
  };
}

/** 배경을 지금 화면으로 다시 배우게 합니다(운영자가 "빈 화면 기억"을 누를 때). */
export function forgetBackground(): BackgroundState {
  return createBackgroundState();
}

/**
 * 물체 탐지와 배경 점유를 합쳐 최종 "사람 있음"을 정합니다.
 *
 * - 새로 인정하는 것은 언제나 물체 탐지가 합니다(settledCount).
 * - 한 번 인정된 뒤에는 배경이 점유를 말하는 동안 유지합니다.
 *
 * 그래서 서 있는 사람을 모델이 놓치는 순간에도 머무름이 끊기지 않고,
 * 사람이 아닌 것이 새로 인정되는 일은 생기지 않습니다.
 */
export function resolvePresence(
  previousHeld: boolean,
  settledCount: number,
  occupied: boolean,
): { present: boolean; held: boolean } {
  if (settledCount > 0) return { present: true, held: true };
  if (previousHeld && occupied) return { present: true, held: true };
  return { present: false, held: false };
}

/**
 * 운영 설정을 배경 감시 설정으로 바꿉니다. frameScale은 이번 프레임이
 * 정해 둔 인식 주기의 몇 배 만에 왔는지입니다.
 */
export function toBackgroundConfig(
  settings: ArtworkSettings,
  frameScale = 1,
): BackgroundConfig {
  return {
    diffThreshold: settings.backgroundDiffThreshold,
    occupiedRatio: settings.backgroundOccupiedPercent / 100,
    // 인식 주기가 늘어나면 배우는 횟수가 줄어듭니다. 그만큼 한 번에 더
    // 배워야 두고 간 물건이 흡수되는 시간이 그대로입니다.
    learnRate: 1 - (1 - 0.02) ** Math.max(1, frameScale),
    relearnRatio: 0.6,
  };
}
