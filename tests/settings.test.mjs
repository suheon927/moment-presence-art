import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SETTINGS } from "../app/artwork.config.ts";
import {
  SETTING_LIMITS,
  clampSetting,
  normalizeSettings,
  toTiming,
} from "../app/lib/settings.ts";
import {
  advancePresenceEngine,
  createPresenceEngine,
} from "../app/lib/presence-engine.ts";

const SETTING_KEYS = Object.keys(SETTING_LIMITS);

// 화면이 실제로 시작할 때 쓰는 값입니다.
const BASE_SETTINGS = normalizeSettings(DEFAULT_SETTINGS);

test("기본값은 손대지 않아도 그대로 통과한다", () => {
  assert.deepEqual(BASE_SETTINGS, DEFAULT_SETTINGS);

  for (const key of SETTING_KEYS) {
    const value = BASE_SETTINGS[key];
    const { min, max } = SETTING_LIMITS[key];
    assert.ok(Number.isFinite(value), `${key}가 숫자가 아닙니다`);
    assert.ok(value >= min && value <= max, `${key}가 범위를 벗어났습니다`);
  }
});

test("슬라이더 눈금과 기본값이 어긋나지 않는다", () => {
  for (const key of SETTING_KEYS) {
    const { min, step } = SETTING_LIMITS[key];
    const steps = (BASE_SETTINGS[key] - min) / step;
    assert.ok(
      Math.abs(steps - Math.round(steps)) < 1e-6,
      `${key} 기본값 ${BASE_SETTINGS[key]}는 ${step} 눈금에 맞지 않습니다`,
    );
  }
});

test("저장된 설정이 없거나 형식이 깨지면 기본값을 쓴다", () => {
  for (const broken of [null, undefined, "깨진 값", 42, []]) {
    assert.deepEqual(normalizeSettings(broken, BASE_SETTINGS), BASE_SETTINGS);
  }
  assert.deepEqual(normalizeSettings({}, BASE_SETTINGS), BASE_SETTINGS);
});

test("숫자가 아닌 값은 기본값으로 되돌린다", () => {
  const normalized = normalizeSettings(
    {
      warmupSeconds: "2",
      requiredPresenceSeconds: null,
      transitionSeconds: Number.NaN,
      cooldownSeconds: Number.POSITIVE_INFINITY,
      detectionConfidence: { value: 0.5 },
    },
    BASE_SETTINGS,
  );

  assert.deepEqual(normalized, BASE_SETTINGS);
});

test("범위를 벗어난 값은 허용 범위로 맞춘다", () => {
  const normalized = normalizeSettings(
    {
      warmupSeconds: -5,
      requiredPresenceSeconds: 9000,
      detectionConfidence: 0,
      minimumPersonArea: 5,
    },
    BASE_SETTINGS,
  );

  assert.equal(normalized.warmupSeconds, SETTING_LIMITS.warmupSeconds.min);
  assert.equal(
    normalized.requiredPresenceSeconds,
    SETTING_LIMITS.requiredPresenceSeconds.max,
  );
  assert.equal(
    normalized.detectionConfidence,
    SETTING_LIMITS.detectionConfidence.min,
  );
  assert.equal(
    normalized.minimumPersonArea,
    SETTING_LIMITS.minimumPersonArea.max,
  );
});

test("정상 값은 그대로 두고 모르는 키는 버린다", () => {
  const normalized = normalizeSettings(
    { warmupSeconds: 3.5, cooldownSeconds: 0, somethingElse: "무시" },
    BASE_SETTINGS,
  );

  assert.equal(normalized.warmupSeconds, 3.5);
  assert.equal(normalized.cooldownSeconds, 0);
  assert.deepEqual(Object.keys(normalized).sort(), [...SETTING_KEYS].sort());
});

test("기본값 없이 검증해도 작품이 돌아가는 값만 남는다", () => {
  const normalized = normalizeSettings({ warmupSeconds: "없음" });

  for (const key of SETTING_KEYS) {
    assert.equal(normalized[key], SETTING_LIMITS[key].min);
  }
});

test("값 하나만 바꿀 때도 범위를 벗어나지 않는다", () => {
  assert.equal(clampSetting("cooldownSeconds", 9999), 180);
  assert.equal(clampSetting("cooldownSeconds", -1), 0);
  assert.equal(clampSetting("cooldownSeconds", 45), 45);
  // 슬라이더에서 숫자가 아닌 값이 오면 지금 값을 유지합니다.
  assert.equal(clampSetting("cooldownSeconds", Number.NaN, 45), 45);
});

test("설정이 깨져 있어도 머무름 감지가 멈추지 않는다", () => {
  // 예전에는 저장된 설정에 문자열이 섞이면 warmupMs가 NaN이 되어
  // 사람을 영원히 확정하지 못했습니다.
  const timing = toTiming(
    normalizeSettings(
      { warmupSeconds: "빠르게", requiredPresenceSeconds: "" },
      BASE_SETTINGS,
    ),
  );
  for (const value of Object.values(timing)) {
    assert.ok(Number.isFinite(value));
  }

  // 엔진은 한 번에 최대 1초까지만 진행하므로 준비 시간을 나눠 채웁니다.
  let state = createPresenceEngine();
  for (let elapsed = 0; elapsed <= timing.warmupMs; elapsed += 1000) {
    state = advancePresenceEngine(state, true, 1000, timing, 5);
  }
  state = advancePresenceEngine(state, true, 1000, timing, 5);

  assert.equal(state.confirmedPresent, true);
  assert.equal(state.phase, "gathering");
  assert.ok(state.chargeMs > 0);
});
