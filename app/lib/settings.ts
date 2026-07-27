import type { ArtworkSettings } from "../artwork.config";
import type { PresenceTiming } from "./presence-engine";

export type SettingLimit = {
  min: number;
  max: number;
  step: number;
};

/**
 * 각 설정이 가질 수 있는 범위입니다. 제어판 슬라이더와 저장된 설정 검증이
 * 이 표를 함께 사용하므로, 범위를 바꾸면 두 곳에 동시에 반영됩니다.
 *
 * 기본값은 app/artwork.config.ts의 DEFAULT_SETTINGS에 있고, 그 값도
 * normalizeSettings를 거쳐 이 범위 안으로 맞춰집니다.
 */
export const SETTING_LIMITS: Record<keyof ArtworkSettings, SettingLimit> = {
  warmupSeconds: { min: 0, max: 10, step: 0.5 },
  requiredPresenceSeconds: { min: 3, max: 120, step: 1 },
  transitionSeconds: { min: 1, max: 30, step: 1 },
  cooldownSeconds: { min: 0, max: 180, step: 5 },
  absenceGraceSeconds: { min: 0, max: 10, step: 0.5 },
  absenceDecayRate: { min: 0, max: 1, step: 0.05 },
  detectionConfidence: { min: 0.2, max: 0.9, step: 0.01 },
  minimumPersonArea: { min: 0.002, max: 0.12, step: 0.001 },
  detectionIntervalMs: { min: 80, max: 1000, step: 20 },
  holdConfidence: { min: 0.15, max: 0.8, step: 0.01 },
  confirmHits: { min: 1, max: 12, step: 1 },
  maxMisses: { min: 0, max: 20, step: 1 },
  settleFrames: { min: 1, max: 20, step: 1 },
  settleRadius: { min: 0.02, max: 0.5, step: 0.01 },
  maximumPersonArea: { min: 0.1, max: 1, step: 0.05 },
  maxVersesPerVisit: { min: 0, max: 30, step: 1 },
  backgroundDiffThreshold: { min: 4, max: 70, step: 1 },
  backgroundOccupiedPercent: { min: 0, max: 30, step: 0.5 },
};

const SETTING_KEYS = Object.keys(SETTING_LIMITS) as (keyof ArtworkSettings)[];

const toClamped = (
  key: keyof ArtworkSettings,
  value: unknown,
): number | null => {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const { min, max } = SETTING_LIMITS[key];
  return Math.min(max, Math.max(min, value));
};

/**
 * 값 하나를 허용 범위 안으로 맞춥니다. 숫자가 아니면 fallback을 쓰고,
 * fallback도 쓸 수 없으면 그 항목의 최소값으로 돌아갑니다. 최소값은 모두
 * 작품이 계속 돌아가는 값이라 어떤 경우에도 화면이 멈추지 않습니다.
 */
export function clampSetting(
  key: keyof ArtworkSettings,
  value: unknown,
  fallback?: unknown,
): number {
  return (
    toClamped(key, value) ??
    toClamped(key, fallback) ??
    SETTING_LIMITS[key].min
  );
}

/**
 * 브라우저에 저장된 설정이나 다른 창에서 받은 설정을 신뢰하지 않고
 * 다시 확인합니다. 문자열이나 NaN이 섞여 들어오면 시간 계산이 조용히
 * 멈춰 작품이 영구히 반응하지 않게 되므로, 값을 쓰기 전에 반드시
 * 통과시킵니다.
 */
export function normalizeSettings(
  value: unknown,
  fallback?: Partial<ArtworkSettings>,
): ArtworkSettings {
  const source =
    typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : {};

  const result = {} as ArtworkSettings;
  for (const key of SETTING_KEYS) {
    result[key] = clampSetting(key, source[key], fallback?.[key]);
  }
  return result;
}

/** 초 단위 설정을 엔진이 쓰는 밀리초 타이밍으로 바꿉니다. */
export const toTiming = (settings: ArtworkSettings): PresenceTiming => ({
  warmupMs: settings.warmupSeconds * 1000,
  requiredPresenceMs: settings.requiredPresenceSeconds * 1000,
  transitionMs: settings.transitionSeconds * 1000,
  cooldownMs: settings.cooldownSeconds * 1000,
  absenceGraceMs: settings.absenceGraceSeconds * 1000,
  absenceDecayRate: settings.absenceDecayRate,
  maxVersesPerVisit: settings.maxVersesPerVisit,
});
