import type { DetectionModel } from "../artwork.config";

/**
 * 어떤 노트북이 와도 꾸준히 돌아가도록 맞추는 계산입니다.
 *
 * 전시 노트북의 사양은 현장에 가야 알 수 있습니다. 그래서 두 가지를
 * 스스로 정합니다.
 *
 * 1. 켤 때: 가장 정확한 rfdetr부터 재보고, 감당하지 못하면 lite2,
 *    그것도 느리면 lite0을 씁니다.
 * 2. 전시 중: 인식이 느려지면 인식 주기를 늘리고, 여유가 돌아오면
 *    천천히 되돌립니다. 운영자가 정한 주기보다 짧아지지는 않습니다.
 *    rfdetr이 계속 느리면 lite2로 내려갑니다.
 *
 * 주기가 달라져도 "얼마나 서 있어야 머무름인가"는 그대로여야 합니다.
 * 그 보정은 frameScale을 받아 person-tracker가 합니다.
 */

/** 화면이 감지할 때가 되었는지 확인하는 간격(ms) */
export const DETECTION_TICK_MS = 100;

/** 인식에 쓰는 시간이 주기에서 차지해도 되는 비율 */
const TARGET_LOAD = 0.6;
/** 이 비율을 넘으면 주기를 늘립니다 */
const RAISE_LOAD = 0.7;
/** 한 단계 줄여도 이 비율 이하일 때만 줄입니다 */
const LOWER_LOAD = 0.5;
/** 여유가 이만큼 이어져야 한 단계 줄입니다. 오르내림을 막습니다. */
const LOWER_AFTER_MS = 30_000;
/** 자동으로 늘릴 수 있는 한계(실제 간격, ms) */
const MAX_REAL_INTERVAL_MS = 1000;
/** 판단에 쓰는 최근 측정 횟수. 가운데값을 쓰므로 한두 번 튀어도 괜찮습니다. */
const WINDOW = 9;

/**
 * 설정한 주기가 실제로는 몇 ms마다 도는지. 확인을 100ms마다 하므로
 * 180ms로 두면 200ms마다 인식합니다.
 */
export function realIntervalMs(intervalMs: number): number {
  const safe = Number.isFinite(intervalMs) ? intervalMs : 0;
  return (
    Math.max(1, Math.ceil(safe / DETECTION_TICK_MS)) * DETECTION_TICK_MS
  );
}

/** 실제 간격에 맞는 주기 값. 확인 시점이 조금 흔들려도 밀리지 않게 20ms 여유를 둡니다. */
const toIntervalMs = (realMs: number) => realMs - 20;

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

// ── 켤 때: 모델 고르기 ────────────────────────────────────────────────

/**
 * rfdetr을 쓰려면 한 번 인식이 이 시간 안에 끝나야 합니다(ms).
 * lite2보다 엄격합니다. 관객용 화면의 움직임도 같은 그래픽 장치로
 * 그리므로, 인식이 오래 붙잡고 있으면 말씀이 끊겨 보이기 때문입니다.
 */
export const RFDETR_BUDGET_MS = 80;

/** 켤 때 잰 시간으로 rfdetr을 써도 되는지. 재지 못했으면 쓰지 않습니다. */
export function rfdetrFits(samples: readonly number[]): boolean {
  return samples.length > 0 && median(samples) <= RFDETR_BUDGET_MS;
}

/** 전시 중 rfdetr이 이 시간을 넘기는 상태가 이어지면 포기합니다(ms) */
export const RFDETR_DROP_MS = 140;
/** 말씀이 바뀌는 동안 잠깐 느려지는 것과 구분하기 위한 시간(ms) */
const RFDETR_DROP_AFTER_MS = 15_000;

export type SlowWatch = {
  recent: number[];
  /** 느린 상태가 시작된 시각. 느리지 않으면 null */
  slowSince: number | null;
  /** 가벼운 모델로 내려가야 하는지 */
  giveUp: boolean;
};

export const createSlowWatch = (): SlowWatch => ({
  recent: [],
  slowSince: null,
  giveUp: false,
});

export function advanceSlowWatch(
  previous: SlowWatch,
  durationMs: number,
  now: number,
): SlowWatch {
  const recent = [...previous.recent, durationMs].slice(-WINDOW);
  const slow = recent.length === WINDOW && median(recent) > RFDETR_DROP_MS;
  const slowSince = slow ? (previous.slowSince ?? now) : null;
  return {
    recent,
    slowSince,
    giveUp: slowSince !== null && now - slowSince >= RFDETR_DROP_AFTER_MS,
  };
}

/** 켤 때 잰 값(ms). 재지 않았거나 돌지 않았으면 null */
export type Benchmarks = { rfdetr: number | null; lite2: number | null };

export const MODEL_LABELS: Record<DetectionModel, string> = {
  rfdetr: "RF-DETR Nano(가장 정확)",
  lite2: "Lite2",
  lite0: "Lite0(가벼움)",
};

/** 운영자 화면에 보일 한 줄. 왜 이 모델인지 숫자로 알 수 있게 합니다. */
export function describeFit(
  model: DetectionModel,
  benchmarks: Benchmarks,
): string {
  const parts = [MODEL_LABELS[model]];
  if (benchmarks.rfdetr !== null) {
    parts.push(`켤 때 RF-DETR ${Math.round(benchmarks.rfdetr)}ms`);
  }
  if (benchmarks.lite2 !== null) {
    parts.push(`켤 때 Lite2 ${Math.round(benchmarks.lite2)}ms`);
  }
  return parts.join(" · ");
}

/**
 * lite2를 쓰려면 한 번 인식이 이 시간 안에 끝나야 합니다(ms).
 * 기본 주기(실제 200ms)의 60%입니다.
 */
export const LITE2_BUDGET_MS = 120;

/** 켤 때 잰 lite2의 시간으로 모델을 고릅니다. 재지 못했으면 가벼운 쪽입니다. */
export function chooseModel(lite2Samples: readonly number[]): DetectionModel {
  if (lite2Samples.length === 0) return "lite0";
  return median(lite2Samples) <= LITE2_BUDGET_MS ? "lite2" : "lite0";
}

/**
 * 두 번 연달아 기준의 두 배를 넘으면 더 재지 않습니다. 느린 노트북일수록
 * 재는 시간도 길어져, 작품이 늦게 시작되기 때문입니다.
 */
export function clearlyTooSlow(lite2Samples: readonly number[]): boolean {
  return (
    lite2Samples.length >= 2 &&
    lite2Samples.slice(-2).every((ms) => ms > LITE2_BUDGET_MS * 2)
  );
}

// ── 전시 중: 인식 주기 조절 ───────────────────────────────────────────

export type PaceState = {
  /** 지금 쓰는 인식 주기(ms) */
  intervalMs: number;
  /** 최근 인식 시간들(ms) */
  recent: number[];
  /** 줄여도 될 만큼 여유로운 상태가 시작된 시각. 아니면 null */
  calmSince: number | null;
};

export function createPace(baseIntervalMs: number): PaceState {
  return { intervalMs: baseIntervalMs, recent: [], calmSince: null };
}

/**
 * 인식 한 번에 걸린 시간을 반영해 다음 주기를 정합니다.
 * baseIntervalMs는 운영자가 정한 주기이고, 그보다 짧아지지 않습니다.
 */
export function advancePace(
  previous: PaceState,
  durationMs: number,
  baseIntervalMs: number,
  now: number,
): PaceState {
  const recent =
    Number.isFinite(durationMs) && durationMs >= 0
      ? [...previous.recent, durationMs].slice(-WINDOW)
      : previous.recent;

  // 운영자가 주기를 올렸다면 바로 따릅니다.
  const intervalMs = Math.max(previous.intervalMs, baseIntervalMs);
  if (recent.length < WINDOW) return { intervalMs, recent, calmSince: null };

  const typical = median(recent);
  const real = realIntervalMs(intervalMs);

  if (typical > real * RAISE_LOAD) {
    const wanted = Math.min(
      MAX_REAL_INTERVAL_MS,
      realIntervalMs(typical / TARGET_LOAD),
    );
    return {
      intervalMs: Math.max(intervalMs, toIntervalMs(wanted)),
      recent,
      calmSince: null,
    };
  }

  const lowerReal = real - DETECTION_TICK_MS;
  const canLower =
    intervalMs > baseIntervalMs && typical <= lowerReal * LOWER_LOAD;
  if (!canLower) return { intervalMs, recent, calmSince: null };

  const calmSince = previous.calmSince ?? now;
  if (now - calmSince < LOWER_AFTER_MS) return { intervalMs, recent, calmSince };

  return {
    intervalMs: Math.max(baseIntervalMs, toIntervalMs(lowerReal)),
    recent,
    calmSince: now,
  };
}

// ── 머무름 판단을 지키는 보정 ─────────────────────────────────────────

/** 오래 멈췄다 돌아온 한 번을 지나치게 길게 쳐주지 않기 위한 상한 */
const MAX_FRAME_SCALE = 5;

/**
 * 지난 인식부터 지금까지가 "운영자가 정한 주기"의 몇 배인지.
 *
 * 횟수로 정한 설정(머무름 판정 5회 등)은 이 주기를 전제로 한 시간입니다.
 * 주기가 두 배로 늘면 한 번을 두 번으로 쳐야 같은 시간이 됩니다.
 */
export function frameScale(elapsedMs: number, baseIntervalMs: number): number {
  if (!Number.isFinite(elapsedMs)) return 1;
  const scale = elapsedMs / realIntervalMs(baseIntervalMs);
  return Math.min(MAX_FRAME_SCALE, Math.max(1, scale));
}
