import assert from "node:assert/strict";
import test from "node:test";
import {
  createInferenceTiming,
  describeHeadroom,
  recordInference,
} from "../app/lib/inference-timing.ts";

const feed = (values, state = createInferenceTiming()) => {
  let next = state;
  for (const value of values) next = recordInference(next, value);
  return next;
};

test("첫 측정이 곧바로 평균이 된다", () => {
  // 0에서 출발하면 한동안 실제보다 빠른 것처럼 보입니다.
  const state = recordInference(createInferenceTiming(), 120);
  assert.equal(state.last, 120);
  assert.equal(state.average, 120);
  assert.equal(state.worst, 120);
  assert.equal(state.samples, 1);
});

test("평균이 실제 값으로 수렴한다", () => {
  const state = feed(Array.from({ length: 200 }, () => 90));
  assert.ok(Math.abs(state.average - 90) < 0.5, `average=${state.average}`);
});

test("최대값은 남되 영원히 남지는 않는다", () => {
  // 처음 한 번 크게 튄 값(모델 준비 비용)이 계속 남으면 지금 상태를
  // 잘못 알려 줍니다.
  let state = recordInference(createInferenceTiming(), 900);
  assert.equal(state.worst, 900);

  state = feed(Array.from({ length: 500 }, () => 80), state);
  assert.ok(state.worst < 200, `worst=${state.worst}`);
  assert.ok(state.worst >= 80, "최대값이 평균보다 아래로 내려갔습니다");
});

test("이상한 값은 무시한다", () => {
  const base = recordInference(createInferenceTiming(), 100);
  assert.deepEqual(recordInference(base, Number.NaN), base);
  assert.deepEqual(recordInference(base, -5), base);
  assert.deepEqual(recordInference(base, Number.POSITIVE_INFINITY), base);
});

test("표본이 적으면 판단을 미룬다", () => {
  const note = describeHeadroom(feed([50, 50]), 180);
  assert.equal(note.level, "unknown");
});

test("여유가 많으면 더 무거운 모델도 된다고 알려준다", () => {
  const note = describeHeadroom(feed(Array(30).fill(40)), 180);
  assert.equal(note.level, "roomy");
  assert.match(note.action, /무거운 모델/);
});

test("주기의 절반을 넘으면 적당, 85%를 넘으면 빠듯", () => {
  assert.equal(describeHeadroom(feed(Array(60).fill(110)), 180).level, "fine");
  assert.equal(describeHeadroom(feed(Array(60).fill(165)), 180).level, "tight");
});

test("주기를 넘기면 얼마로 올려야 하는지 숫자로 알려준다", () => {
  const note = describeHeadroom(feed(Array(80).fill(250)), 180);
  assert.equal(note.level, "over");
  assert.match(note.action, /250ms/);
  // 250 × 1.4 = 350 → 10 단위로 올림
  assert.match(note.action, /350ms 이상/);
});

test("인식 주기가 0이어도 계산이 깨지지 않는다", () => {
  const note = describeHeadroom(feed(Array(20).fill(100)), 0);
  assert.equal(note.level, "over");
  assert.ok(note.action.length > 0);
});
