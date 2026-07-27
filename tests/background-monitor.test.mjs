import assert from "node:assert/strict";
import test from "node:test";
import {
  advanceBackground,
  createBackgroundState,
  isBackgroundReady,
  resolvePresence,
  toBackgroundConfig,
} from "../app/lib/background-monitor.ts";
import { DEFAULT_SETTINGS } from "../app/artwork.config.ts";

const WIDTH = 40;
const HEIGHT = 30;
const SIZE = WIDTH * HEIGHT;

const config = {
  diffThreshold: 18,
  occupiedRatio: 0.03,
  learnRate: 0.02,
  relearnRatio: 0.6,
};

/** 밝기 base로 채운 빈 화면 */
const emptyFrame = (base = 60) => new Uint8Array(SIZE).fill(base);

/** 화면의 일부를 밝은 덩어리로 덮은 화면 */
function frameWithBlob(base, { x, y, w, h, value = 200 }) {
  const frame = emptyFrame(base);
  for (let row = y; row < y + h; row += 1) {
    for (let col = x; col < x + w; col += 1) {
      frame[row * WIDTH + col] = value;
    }
  }
  return frame;
}

const learn = (frames, cfg = config) => {
  let state = createBackgroundState();
  for (const frame of frames) state = advanceBackground(state, frame, cfg);
  return state;
};

const settle = (state, frame, count, cfg = config) => {
  let next = state;
  for (let i = 0; i < count; i += 1) next = advanceBackground(next, frame, cfg);
  return next;
};

test("빈 화면을 여러 번 보면 배경을 배운다", () => {
  const state = learn(Array.from({ length: 10 }, () => emptyFrame()));
  assert.ok(isBackgroundReady(state));
  assert.equal(state.occupied, false);
  assert.equal(state.coverage, 0);
});

test("배경을 배우는 동안에는 점유로 보고하지 않는다", () => {
  // 첫 프레임부터 덩어리가 있어도 준비가 끝나기 전에는 판단하지 않습니다.
  const blob = frameWithBlob(60, { x: 5, y: 5, w: 12, h: 12 });
  let state = createBackgroundState();
  state = advanceBackground(state, emptyFrame(), config);
  state = advanceBackground(state, blob, config);
  assert.equal(isBackgroundReady(state), false);
  assert.equal(state.occupied, false);
});

test("사람만 한 덩어리가 들어오면 자리를 차지한 것으로 본다", () => {
  let state = learn(Array.from({ length: 10 }, () => emptyFrame()));
  // 40x30 화면에서 12x12 = 144픽셀 = 12% (기준 3%를 넘습니다)
  const blob = frameWithBlob(60, { x: 10, y: 8, w: 12, h: 12 });
  state = advanceBackground(state, blob, config);

  assert.equal(state.occupied, true);
  assert.ok(state.coverage > 0.1, `coverage=${state.coverage}`);
});

test("아주 작은 얼룩은 자리를 차지한 것으로 보지 않는다", () => {
  let state = learn(Array.from({ length: 10 }, () => emptyFrame()));
  // 3x3 = 9픽셀 = 0.75%
  state = advanceBackground(
    state,
    frameWithBlob(60, { x: 2, y: 2, w: 3, h: 3 }),
    config,
  );
  assert.equal(state.occupied, false);
});

test("가만히 서 있는 사람은 배경에 흡수되지 않는다", () => {
  // 물체 탐지가 가장 어려워하는 조건입니다. 기본 인식 주기(180ms)로
  // 300프레임 = 약 54초를 버텨야 합니다.
  let state = learn(Array.from({ length: 10 }, () => emptyFrame()));
  const blob = frameWithBlob(60, { x: 10, y: 8, w: 12, h: 12 });
  state = settle(state, blob, 300);

  assert.equal(state.occupied, true, "서 있는 사람이 배경에 흡수됐습니다");
});

test("사람이 떠나면 곧 자리가 비었다고 본다", () => {
  let state = learn(Array.from({ length: 10 }, () => emptyFrame()));
  const blob = frameWithBlob(60, { x: 10, y: 8, w: 12, h: 12 });
  state = settle(state, blob, 30);
  assert.equal(state.occupied, true);

  state = advanceBackground(state, emptyFrame(), config);
  assert.equal(state.occupied, false);
  assert.ok(state.coverage < 0.01);
});

test("조명이 바뀌면 사람으로 보지 않고 배경을 다시 배운다", () => {
  let state = learn(Array.from({ length: 10 }, () => emptyFrame(60)));

  // 화면 전체가 밝아집니다.
  state = advanceBackground(state, emptyFrame(180), config);
  assert.equal(state.relearning, true);
  assert.equal(state.occupied, false, "조명 변화를 사람으로 봤습니다");

  // 몇 프레임 안에 새 밝기를 배경으로 받아들입니다.
  state = settle(state, emptyFrame(180), 20);
  assert.equal(state.relearning, false);
  assert.equal(state.occupied, false);
  assert.ok(state.coverage < 0.02, `coverage=${state.coverage}`);
});

test("두고 간 물건은 시간이 지나면 배경으로 흡수된다", () => {
  let state = learn(Array.from({ length: 10 }, () => emptyFrame()));
  const bag = frameWithBlob(60, { x: 10, y: 8, w: 12, h: 12 });
  // 1000프레임 = 약 3분. 사람이 서 있는 시간보다 훨씬 깁니다.
  state = settle(state, bag, 1000);
  assert.equal(state.occupied, false, "물건이 영원히 남았습니다");
});

test("화면 크기가 바뀌면 배경을 새로 만든다", () => {
  let state = learn(Array.from({ length: 10 }, () => emptyFrame()));
  state = advanceBackground(state, new Uint8Array(100).fill(60), config);
  assert.equal(state.model.length, 100);
  assert.equal(state.frames, 1);
  assert.equal(isBackgroundReady(state), false);
});

test("기능을 끄면(0%) 점유로 보고하지 않는다", () => {
  const off = { ...config, occupiedRatio: 0 };
  let state = learn(Array.from({ length: 10 }, () => emptyFrame()), off);
  state = advanceBackground(
    state,
    frameWithBlob(60, { x: 5, y: 5, w: 20, h: 20 }),
    off,
  );
  assert.equal(state.occupied, false);
});

// ── 탐지와 배경을 합치는 규칙 ─────────────────────────────────────────

test("사람으로 확인되면 그때부터 머무름을 유지한다", () => {
  // 탐지가 사람을 확인 → 있음
  let { present, held } = resolvePresence(false, 1, false);
  assert.equal(present, true);
  assert.equal(held, true);

  // 탐지가 놓쳤지만 자리는 차 있음 → 유지
  ({ present, held } = resolvePresence(held, 0, true));
  assert.equal(present, true);
  assert.equal(held, true);

  // 자리가 비었음 → 없음
  ({ present, held } = resolvePresence(held, 0, false));
  assert.equal(present, false);
  assert.equal(held, false);
});

test("배경만으로는 새로 사람을 인정하지 않는다", () => {
  // 커튼이 흔들려 자리가 차 보여도, 탐지가 확인하지 않았으면 없음입니다.
  const { present, held } = resolvePresence(false, 0, true);
  assert.equal(present, false, "배경만으로 사람을 인정했습니다");
  assert.equal(held, false);
});

test("기본 설정이 배경 감시 설정으로 알맞게 변환된다", () => {
  const derived = toBackgroundConfig(DEFAULT_SETTINGS);
  assert.ok(derived.diffThreshold > 0);
  assert.ok(derived.occupiedRatio > 0 && derived.occupiedRatio < 1);
  assert.ok(derived.learnRate > 0 && derived.learnRate < 1);
  assert.ok(derived.relearnRatio > derived.occupiedRatio);
});
