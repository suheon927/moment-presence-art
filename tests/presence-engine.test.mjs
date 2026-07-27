import assert from "node:assert/strict";
import test from "node:test";
import {
  advancePresenceEngine,
  createPresenceEngine,
  forceNextVerse,
  getChargeProgress,
  isPresenceEngineState,
} from "../app/lib/presence-engine.ts";

const timing = {
  warmupMs: 1000,
  requiredPresenceMs: 2000,
  transitionMs: 1000,
  cooldownMs: 2000,
  absenceGraceMs: 500,
  absenceDecayRate: 0.1,
  maxVersesPerVisit: 0,
};

test("준비 시간이 지난 다음 프레임부터 머무름을 누적한다", () => {
  let state = createPresenceEngine();
  state = advancePresenceEngine(state, true, 500, timing, 5);
  assert.equal(state.phase, "warming");
  assert.equal(state.chargeMs, 0);

  state = advancePresenceEngine(state, true, 500, timing, 5);
  assert.equal(state.phase, "gathering");
  assert.equal(state.confirmedPresent, true);
  assert.equal(state.chargeMs, 0);

  state = advancePresenceEngine(state, true, 750, timing, 5);
  assert.equal(state.chargeMs, 750);
});

test("짧은 인식 누락은 사람의 머무름을 끊지 않는다", () => {
  let state = createPresenceEngine();
  state = advancePresenceEngine(state, true, 1000, timing, 5);
  state = advancePresenceEngine(state, true, 500, timing, 5);
  state = advancePresenceEngine(state, false, 200, timing, 5);

  assert.equal(state.confirmedPresent, true);
  assert.equal(state.phase, "gathering");
  // 쌓아둔 값은 지켜지지만, 보이지 않는 동안 늘어나지는 않습니다.
  assert.equal(state.chargeMs, 500);

  // 다시 보이면 그 지점부터 이어서 쌓습니다.
  state = advancePresenceEngine(state, true, 300, timing, 5);
  assert.equal(state.chargeMs, 800);
});

test("카메라 앞을 드나들어도 없는 시간은 적립되지 않는다", () => {
  // 예전에는 absenceGrace 안에 돌아오면 사라진 시간까지 쌓여서, 짧게
  // 드나드는 것만으로 말씀을 넘길 수 있었습니다.
  let state = createPresenceEngine();
  state = advancePresenceEngine(state, true, 1000, timing, 5);

  let visibleMs = 0;
  for (let round = 0; round < 6; round += 1) {
    state = advancePresenceEngine(state, true, 300, timing, 5);
    visibleMs += 300;
    state = advancePresenceEngine(state, false, 400, timing, 5);
  }

  assert.equal(state.chargeMs, visibleMs);
  assert.ok(state.chargeMs < timing.requiredPresenceMs);
  assert.notEqual(state.phase, "transitioning");
});

test("사람이 떠나면 누적값이 천천히 감소한다", () => {
  let state = createPresenceEngine();
  state = advancePresenceEngine(state, true, 1000, timing, 5);
  state = advancePresenceEngine(state, true, 1000, timing, 5);
  assert.equal(state.chargeMs, 1000);

  state = advancePresenceEngine(state, false, 500, timing, 5);
  assert.equal(state.confirmedPresent, false);
  assert.equal(state.phase, "idle");
  assert.equal(state.chargeMs, 950);
});

test("누적 임계점에서 다음 구절로 전환하고 완료 뒤 쉰다", () => {
  let state = createPresenceEngine();
  state = advancePresenceEngine(state, true, 1000, timing, 5);
  state = advancePresenceEngine(state, true, 1000, timing, 5);
  state = advancePresenceEngine(state, true, 1000, timing, 5);

  assert.equal(state.phase, "transitioning");
  assert.equal(state.previousOrderIndex, 0);
  assert.equal(state.orderIndex, 1);
  assert.equal(getChargeProgress(state, timing), 1);

  state = advancePresenceEngine(state, true, 1000, timing, 5);
  assert.equal(state.phase, "cooldown");
  assert.equal(state.cooldownRemainingMs, 2000);
  assert.equal(state.chargeMs, 0);

  state = advancePresenceEngine(state, true, 500, timing, 5);
  assert.equal(state.phase, "cooldown");
  assert.equal(state.cooldownRemainingMs, 1500);
  assert.equal(state.chargeMs, 0);
});

test("수동 넘기기는 마지막 구절에서 첫 구절로 순환한다", () => {
  const state = createPresenceEngine(4);
  const next = forceNextVerse(state, 5);

  assert.equal(next.phase, "transitioning");
  assert.equal(next.previousOrderIndex, 4);
  assert.equal(next.orderIndex, 0);
});

test("형식이 다른 창에서 온 상태는 받지 않는다", () => {
  const valid = createPresenceEngine(3);
  assert.equal(isPresenceEngineState(valid), true);

  // 예전 코드가 보내던 형식(verseIndex)에는 orderIndex가 없습니다.
  const legacy = { ...valid, verseIndex: 0, previousVerseIndex: 0 };
  delete legacy.orderIndex;
  delete legacy.previousOrderIndex;
  assert.equal(isPresenceEngineState(legacy), false);

  assert.equal(isPresenceEngineState(null), false);
  assert.equal(isPresenceEngineState("상태"), false);
  assert.equal(isPresenceEngineState({ ...valid, phase: "무엇" }), false);
  assert.equal(isPresenceEngineState({ ...valid, chargeMs: Number.NaN }), false);
  assert.equal(isPresenceEngineState({ ...valid, chargeMs: "0" }), false);
  assert.equal(isPresenceEngineState({ ...valid, rawPresent: 1 }), false);
});

test("한 관객이 계속 서 있으면 정해진 개수까지만 넘어간다", () => {
  const limited = { ...timing, maxVersesPerVisit: 2 };
  const hold = (state, ms = 500) =>
    advancePresenceEngine(state, true, ms, limited, 5);

  let state = createPresenceEngine();
  // 사람이 떠나지 않고 계속 서 있습니다.
  for (let tick = 0; tick < 60; tick += 1) state = hold(state);

  assert.equal(state.versesThisVisit, 2, "상한을 넘겨 넘어갔습니다");
  assert.equal(state.phase, "resting");
  assert.equal(state.orderIndex, 2);

  // 더 서 있어도 바뀌지 않습니다.
  for (let tick = 0; tick < 40; tick += 1) state = hold(state);
  assert.equal(state.orderIndex, 2);
  assert.equal(state.phase, "resting");
});

test("관객이 떠나면 다음 관객은 처음부터 반응을 받는다", () => {
  const limited = { ...timing, maxVersesPerVisit: 1 };
  let state = createPresenceEngine();
  for (let tick = 0; tick < 40; tick += 1) {
    state = advancePresenceEngine(state, true, 500, limited, 5);
  }
  assert.equal(state.phase, "resting");
  assert.equal(state.versesThisVisit, 1);

  // 완전히 떠납니다.
  for (let tick = 0; tick < 6; tick += 1) {
    state = advancePresenceEngine(state, false, 500, limited, 5);
  }
  assert.equal(state.phase, "idle");
  assert.equal(state.versesThisVisit, 0, "방문 기록이 지워지지 않았습니다");

  // 새 관객이 오면 다시 넘어갑니다.
  const before = state.orderIndex;
  for (let tick = 0; tick < 40; tick += 1) {
    state = advancePresenceEngine(state, true, 500, limited, 5);
  }
  assert.notEqual(state.orderIndex, before);
});

test("상한을 0으로 두면 제한하지 않는다", () => {
  const unlimited = { ...timing, maxVersesPerVisit: 0 };
  let state = createPresenceEngine();
  for (let tick = 0; tick < 200; tick += 1) {
    state = advancePresenceEngine(state, true, 500, unlimited, 5);
  }
  assert.ok(state.versesThisVisit > 3, "제한 없이 넘어가지 않았습니다");
  assert.notEqual(state.phase, "resting");
});
