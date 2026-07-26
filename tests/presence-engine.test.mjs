import assert from "node:assert/strict";
import test from "node:test";
import {
  advancePresenceEngine,
  createPresenceEngine,
  forceNextVerse,
  getChargeProgress,
} from "../app/lib/presence-engine.ts";

const timing = {
  warmupMs: 1000,
  requiredPresenceMs: 2000,
  transitionMs: 1000,
  cooldownMs: 2000,
  absenceGraceMs: 500,
  absenceDecayRate: 0.1,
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
  assert.equal(state.chargeMs, 700);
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
  assert.equal(state.previousVerseIndex, 0);
  assert.equal(state.verseIndex, 1);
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
  assert.equal(next.previousVerseIndex, 4);
  assert.equal(next.verseIndex, 0);
});
