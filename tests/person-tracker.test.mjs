import assert from "node:assert/strict";
import test from "node:test";
import {
  advanceTracker,
  countPendingTracks,
  createTrackerState,
  getConfirmedPeople,
  intersectionOverUnion,
  toTrackerConfig,
} from "../app/lib/person-tracker.ts";
import { DEFAULT_SETTINGS } from "../app/artwork.config.ts";

const config = {
  entryConfidence: 0.6,
  holdConfidence: 0.4,
  minimumArea: 0.02,
  minAspectRatio: 0.25,
  maxAspectRatio: 4,
  confirmHits: 3,
  maxMisses: 2,
  matchIou: 0.2,
};

// 화면 가운데 서 있는 사람. 면적 0.04로 최소 기준을 넘습니다.
const person = (overrides = {}) => ({
  x: 0.4,
  y: 0.4,
  width: 0.2,
  height: 0.2,
  score: 0.8,
  ...overrides,
});

const run = (frames, trackerConfig = config) =>
  frames.reduce(
    (state, detections) => advanceTracker(state, detections, trackerConfig),
    createTrackerState(),
  );

test("겹침 비율을 정확히 계산한다", () => {
  const a = { x: 0, y: 0, width: 0.2, height: 0.2, score: 1 };
  assert.equal(intersectionOverUnion(a, a), 1);
  assert.equal(
    intersectionOverUnion(a, { x: 0.5, y: 0.5, width: 0.2, height: 0.2, score: 1 }),
    0,
  );
  const half = intersectionOverUnion(a, {
    x: 0.1,
    y: 0,
    width: 0.2,
    height: 0.2,
    score: 1,
  });
  assert.ok(half > 0.3 && half < 0.34, `예상과 다릅니다: ${half}`);
});

test("한두 프레임 스치는 오탐은 사람으로 확정하지 않는다", () => {
  const state = run([[person()], [], [person()], []]);
  assert.deepEqual(getConfirmedPeople(state), []);
});

test("같은 자리에서 반복해서 보이면 사람으로 확정한다", () => {
  const state = run([[person()], [person()], [person()]]);
  const people = getConfirmedPeople(state);
  assert.equal(people.length, 1);
  assert.equal(countPendingTracks(state), 0);
});

test("확정 전에는 추적 중으로만 잡힌다", () => {
  const state = run([[person()], [person()]]);
  assert.deepEqual(getConfirmedPeople(state), []);
  assert.equal(countPendingTracks(state), 1);
});

test("확정된 사람은 잠깐 가려져도 유지되고, 오래 사라지면 지워진다", () => {
  let state = run([[person()], [person()], [person()]]);
  assert.equal(getConfirmedPeople(state).length, 1);

  // maxMisses(2)까지는 유지
  state = advanceTracker(state, [], config);
  assert.equal(getConfirmedPeople(state).length, 1);
  state = advanceTracker(state, [], config);
  assert.equal(getConfirmedPeople(state).length, 1);

  // 그 이상 놓치면 폐기
  state = advanceTracker(state, [], config);
  assert.equal(getConfirmedPeople(state).length, 0);
  assert.equal(state.tracks.length, 0);
});

test("확률이 낮은 감지로는 새 사람을 만들지 않는다", () => {
  const faint = person({ score: 0.5 });
  const state = run([[faint], [faint], [faint], [faint]]);
  assert.deepEqual(getConfirmedPeople(state), []);
  assert.equal(state.tracks.length, 0);
});

test("확정된 사람은 낮은 확률로도 계속 따라간다", () => {
  let state = run([[person()], [person()], [person()]]);
  assert.equal(getConfirmedPeople(state).length, 1);

  // 진입 기준(0.6)보다 낮지만 유지 기준(0.4)은 넘는 값
  state = advanceTracker(state, [person({ score: 0.45 })], config);
  assert.equal(getConfirmedPeople(state).length, 1);
  assert.equal(state.tracks[0].misses, 0);
});

test("너무 작거나 납작한 것은 사람으로 보지 않는다", () => {
  const tiny = person({ width: 0.05, height: 0.05 });
  const flat = person({ x: 0.05, width: 0.9, height: 0.05 });
  const state = run([
    [tiny, flat],
    [tiny, flat],
    [tiny, flat],
    [tiny, flat],
  ]);
  assert.deepEqual(getConfirmedPeople(state), []);
});

test("여러 사람이 각각 따로 추적된다", () => {
  const left = person({ x: 0.1 });
  const right = person({ x: 0.7 });
  const state = run([
    [left, right],
    [left, right],
    [left, right],
  ]);
  assert.equal(getConfirmedPeople(state).length, 2);
  assert.equal(new Set(state.tracks.map((t) => t.id)).size, 2);
});

test("겹쳐 선 사람이 하나로 합쳐져도 남은 사람은 유지된다", () => {
  const left = person({ x: 0.3 });
  const right = person({ x: 0.45 });
  let state = run([
    [left, right],
    [left, right],
    [left, right],
  ]);
  assert.equal(getConfirmedPeople(state).length, 2);

  // 두 사람이 완전히 겹쳐 하나로만 잡히는 프레임
  state = advanceTracker(state, [person({ x: 0.38 })], config);
  assert.equal(getConfirmedPeople(state).length, 2, "가려진 사람이 사라졌습니다");
});

test("사람이 천천히 움직여도 같은 사람으로 이어진다", () => {
  let state = createTrackerState();
  for (let step = 0; step < 6; step += 1) {
    state = advanceTracker(
      state,
      [person({ x: 0.3 + step * 0.03 })],
      config,
    );
  }
  assert.equal(getConfirmedPeople(state).length, 1);
  assert.equal(state.tracks[0].id, 1, "추적 대상이 새로 만들어졌습니다");
});

test("기본 설정은 유지 기준이 진입 기준을 넘지 않는다", () => {
  const derived = toTrackerConfig(DEFAULT_SETTINGS);
  assert.ok(derived.holdConfidence <= derived.entryConfidence);

  const inverted = toTrackerConfig({
    ...DEFAULT_SETTINGS,
    detectionConfidence: 0.5,
    holdConfidence: 0.8,
  });
  assert.equal(inverted.holdConfidence, 0.5);
});
