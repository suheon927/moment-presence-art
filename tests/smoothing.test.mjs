import assert from "node:assert/strict";
import test from "node:test";
import { approach } from "../app/lib/smoothing.ts";

const HALF_LIFE = 260;

test("반감기만큼 지나면 남은 거리의 절반을 좁힌다", () => {
  const next = approach(0, 1, HALF_LIFE, HALF_LIFE);
  assert.ok(Math.abs(next - 0.5) < 1e-6, `${next}`);
});

test("목표를 지나치지 않는다", () => {
  // 프레임이 크게 밀려도 넘어가면 안 됩니다.
  for (const dt of [16, 100, 1000, 60000]) {
    const next = approach(0, 1, dt, HALF_LIFE);
    assert.ok(next <= 1, `dt=${dt}에서 ${next}`);
    assert.ok(next >= 0, `dt=${dt}에서 ${next}`);
  }
});

test("목표가 멈춰 있어도 계속 다가간다", () => {
  // AI가 사람을 놓쳐 목표값이 멈춘 구간을 흉내냅니다. 그동안에도 화면은
  // 이어져 보여야 합니다.
  let shown = 0;
  const target = 0.5;
  const steps = [];
  for (let i = 0; i < 8; i += 1) {
    shown = approach(shown, target, 16, HALF_LIFE);
    steps.push(shown);
  }
  for (let i = 1; i < steps.length; i += 1) {
    assert.ok(steps[i] > steps[i - 1], `${i}번째에서 멈췄습니다`);
  }
  assert.ok(shown < target, "목표에 이미 닿아버렸습니다");
});

test("움직임이 점점 잦아들어 목표에 붙는다", () => {
  let shown = 0;
  for (let i = 0; i < 400; i += 1) shown = approach(shown, 1, 16, HALF_LIFE);
  assert.equal(shown, 1, "목표에 정확히 붙지 않았습니다");
});

test("목표가 내려가도 같은 방식으로 따라간다", () => {
  // 말씀이 바뀌어 누적이 0으로 돌아갈 때입니다.
  let shown = 1;
  const steps = [];
  for (let i = 0; i < 6; i += 1) {
    shown = approach(shown, 0, 16, HALF_LIFE);
    steps.push(shown);
  }
  for (let i = 1; i < steps.length; i += 1) {
    assert.ok(steps[i] < steps[i - 1]);
  }
  assert.ok(shown > 0);
});

test("프레임 간격이 들쭉날쭉해도 진행량이 비슷하다", () => {
  // 16ms씩 10번과 160ms 한 번은 같은 곳에 닿아야 합니다.
  let a = 0;
  for (let i = 0; i < 10; i += 1) a = approach(a, 1, 16, HALF_LIFE);
  const b = approach(0, 1, 160, HALF_LIFE);
  assert.ok(Math.abs(a - b) < 1e-6, `${a} vs ${b}`);
});

test("이상한 값이 들어와도 화면이 깨지지 않는다", () => {
  assert.equal(approach(Number.NaN, 0.4, 16, HALF_LIFE), 0.4);
  assert.equal(approach(0.2, 0.4, 0, HALF_LIFE), 0.2);
  assert.equal(approach(0.2, 0.4, -5, HALF_LIFE), 0.2);
  assert.equal(approach(0.2, 0.4, 16, 0), 0.4);
  assert.ok(Number.isFinite(approach(0.2, 0.4, Number.NaN, HALF_LIFE)));
});
