import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SETTINGS } from "../app/artwork.config.ts";
import {
  LITE2_BUDGET_MS,
  advancePace,
  chooseModel,
  clearlyTooSlow,
  createPace,
  frameScale,
  realIntervalMs,
} from "../app/lib/laptop-fit.ts";
import {
  advanceTracker,
  createTrackerState,
  getSettledPeople,
  toTrackerConfig,
} from "../app/lib/person-tracker.ts";
import {
  advanceBackground,
  createBackgroundState,
  toBackgroundConfig,
} from "../app/lib/background-monitor.ts";
import {
  advancePresenceEngine,
  createPresenceEngine,
} from "../app/lib/presence-engine.ts";
import { toTiming } from "../app/lib/settings.ts";

const BASE = DEFAULT_SETTINGS.detectionIntervalMs;

test("빠른 노트북은 lite2, 느린 노트북은 lite0을 고른다", () => {
  assert.equal(chooseModel([60, 62, 61]), "lite2");
  assert.equal(chooseModel(Array(5).fill(LITE2_BUDGET_MS)), "lite2");
  assert.equal(chooseModel([300, 310, 290]), "lite0");
});

test("한 번 튄 값으로 모델을 바꾸지 않는다", () => {
  assert.equal(chooseModel([60, 900, 62, 61, 63]), "lite2");
});

test("재지 못했으면 가벼운 모델을 쓴다", () => {
  assert.equal(chooseModel([]), "lite0");
});

test("확실히 느릴 때만 속도 재기를 일찍 끝낸다", () => {
  assert.equal(clearlyTooSlow([900]), false);
  assert.equal(clearlyTooSlow([900, 60]), false);
  assert.equal(clearlyTooSlow([150, 160]), false);
  assert.equal(clearlyTooSlow([900, 950]), true);
});

/** 인식 시간이 durationOf(now)인 노트북에서 seconds초 동안 돌립니다. */
const runPace = (state, durationOf, seconds, from = 0, base = BASE) => {
  let now = from;
  const seen = [];
  let pace = state;
  while (now < from + seconds * 1000) {
    const duration = durationOf(now);
    pace = advancePace(pace, duration, base, now);
    seen.push(pace.intervalMs);
    now += Math.max(realIntervalMs(pace.intervalMs), duration);
  }
  return { pace, seen, now };
};

test("빠른 노트북에서는 설정한 주기를 그대로 쓴다", () => {
  const { seen } = runPace(createPace(BASE), () => 80, 120);
  assert.deepEqual([...new Set(seen)], [BASE]);
});

test("한 번 멈칫한 것으로는 주기를 바꾸지 않는다", () => {
  let count = 0;
  const { seen } = runPace(
    createPace(BASE),
    () => ((count += 1) === 20 ? 3000 : 80),
    30,
  );
  assert.deepEqual([...new Set(seen)], [BASE]);
});

test("전시 중 느려지면 몇 초 안에 주기를 늘려 쉴 틈을 만든다", () => {
  const { pace } = runPace(createPace(BASE), () => 220, 5);
  assert.ok(pace.intervalMs > BASE);
  assert.ok(220 / realIntervalMs(pace.intervalMs) <= 0.6);
});

test("여유가 돌아오면 천천히 원래 주기로 돌아온다", () => {
  const slow = runPace(createPace(BASE), () => 220, 10);
  const soon = runPace(slow.pace, () => 70, 20, slow.now);
  assert.equal(soon.pace.intervalMs, slow.pace.intervalMs);
  const later = runPace(soon.pace, () => 70, 120, soon.now);
  assert.equal(later.pace.intervalMs, BASE);
});

test("속도가 일정하면 주기가 오르내리지 않는다", () => {
  for (let duration = 20; duration <= 900; duration += 10) {
    const settled = runPace(createPace(BASE), () => duration, 60);
    const after = runPace(settled.pace, () => duration, 300, settled.now);
    assert.equal(new Set(after.seen).size, 1, `${duration}ms에서 흔들립니다`);
  }
});

test("운영자가 정한 주기보다 짧아지지 않고, 1초를 넘게 늘리지 않는다", () => {
  assert.equal(runPace(createPace(600), () => 30, 120, 0, 600).pace.intervalMs, 600);
  assert.ok(runPace(createPace(BASE), () => 5000, 200).pace.intervalMs <= 1000);
  // 운영자가 이미 더 길게 정했다면 그 값을 지킵니다.
  assert.equal(
    runPace(createPace(1000), () => 5000, 200, 0, 1000).pace.intervalMs,
    1000,
  );
});

test("설정한 주기대로 돌면 보정하지 않는다", () => {
  assert.equal(frameScale(200, 180), 1);
  assert.equal(frameScale(100, 180), 1);
  assert.equal(frameScale(400, 180), 2);
  assert.equal(frameScale(Number.NaN, 180), 1);
  // 오래 멈췄다 돌아와도 한 번을 지나치게 길게 치지 않습니다.
  assert.equal(frameScale(60_000, 180), 5);
});

// ── 주기가 달라져도 작품의 주제가 그대로인지 ─────────────────────────

/** 시각마다 관객의 중심 x를 주면, 그 노트북에서 언제 머무름이 되는지 봅니다. */
const watch = (centerAt, realMs, { seconds = 12, jitter = () => 0 } = {}) => {
  let state = createTrackerState();
  let last = null;
  const presentAt = [];
  let index = 0;
  for (let t = 0; t <= seconds * 1000; t += realMs) {
    const now = t + jitter(index);
    index += 1;
    const x = centerAt(now / 1000);
    const boxes =
      x === null || x < 0.05 || x > 0.95
        ? []
        : [{ x: x - 0.09, y: 0.2, width: 0.18, height: 0.6, score: 0.7 }];
    const scale = last === null ? 1 : frameScale(now - last, BASE);
    last = now;
    state = advanceTracker(
      state,
      boxes,
      toTrackerConfig(DEFAULT_SETTINGS, [], scale),
    );
    presentAt.push([now, getSettledPeople(state).length > 0]);
  }
  return presentAt;
};
const firstSettled = (log) => log.find(([, present]) => present)?.[0] ?? null;
const INTERVALS = [200, 300, 400, 500, 600, 800, 1000];

test("주기가 0.4초까지 늘어도 머무름 판정 시간이 거의 같다", () => {
  const jitter = (i) => [0, 6, -4, 3, -6][i % 5];
  const normal = firstSettled(watch(() => 0.5, 200));
  assert.equal(normal, 800);
  for (const real of [300, 400]) {
    const at = firstSettled(watch(() => 0.5, real, { jitter }));
    assert.ok(Math.abs(at - normal) <= 110, `${real}ms: ${at}ms`);
  }
});

test("아주 느린 노트북에서도 머무름은 빨라지지 않고 조금 늦어질 뿐이다", () => {
  for (const real of INTERVALS) {
    const at = firstSettled(watch(() => 0.5, real));
    assert.ok(at >= 800 && at <= 2000, `${real}ms: ${at}ms`);
  }
});

test("어떤 주기에서도 걸어서 지나가는 사람은 머무름이 아니다", () => {
  // 초당 화면 폭의 25%(천천히)부터 100%(빠르게)까지
  for (const speed of [0.25, 0.35, 0.5, 0.75, 1]) {
    for (const real of INTERVALS) {
      // 인식 시점이 어긋나는 경우를 함께 봅니다.
      for (const offset of [0, 0.05, 0.13, 0.21]) {
        const log = watch((t) => 0.05 + offset * speed + t * speed, real);
        assert.equal(firstSettled(log), null, `속도 ${speed}, ${real}ms`);
      }
    }
  }
});

test("같은 빠르기의 움직임은 주기와 무관하게 같은 판단을 받는다", () => {
  // 허용 빠르기는 주기 한 번에 0.12/5 = 0.024, 즉 초당 0.12입니다.
  for (const real of INTERVALS) {
    assert.notEqual(firstSettled(watch((t) => 0.2 + t * 0.05, real)), null);
    assert.equal(
      firstSettled(watch((t) => 0.1 + t * 0.2, real, { seconds: 4 })),
      null,
      `${real}ms`,
    );
  }
});

test("머무르던 사람이 떠나면 비슷한 시간 안에 풀린다", () => {
  for (const real of INTERVALS) {
    const log = watch((t) => (t < 6 ? 0.5 : null), real);
    const gone = log.find(([t, present]) => t >= 6000 && !present)[0] - 6000;
    assert.ok(gone <= 1300, `${real}ms: ${gone}ms`);
  }
});

test("말씀이 바뀌기까지 서 있는 시간이 약 8초로 유지된다", () => {
  const timing = toTiming(DEFAULT_SETTINGS);
  for (const real of [200, 300, 400]) {
    const log = watch(() => 0.5, real, { seconds: 15 });
    let engine = createPresenceEngine();
    let changedAt = null;
    for (let t = 0; t <= 15_000 && changedAt === null; t += 100) {
      const present = log.findLast(([at]) => at <= t)[1];
      engine = advancePresenceEngine(engine, present, 100, timing, 5);
      if (engine.phase === "transitioning") changedAt = t;
    }
    assert.ok(
      changedAt >= 7700 && changedAt <= 8100,
      `${real}ms: ${changedAt}ms`,
    );
  }
});

test("두고 간 물건이 배경으로 흡수되는 시간도 그대로다", () => {
  const absorbedAt = (real) => {
    const scale = frameScale(real, BASE);
    const config = toBackgroundConfig(DEFAULT_SETTINGS, scale);
    const empty = new Uint8Array(1000).fill(120);
    const object = empty.slice().fill(60, 0, 100);
    let state = createBackgroundState();
    for (let i = 0; i < 20; i += 1) {
      state = advanceBackground(state, empty, config);
    }
    for (let t = 0; t < 600_000; t += real) {
      state = advanceBackground(state, object, config);
      if (!state.occupied) return t;
    }
    return Infinity;
  };
  const normal = absorbedAt(200);
  for (const real of [400, 800]) {
    const ratio = absorbedAt(real) / normal;
    assert.ok(ratio > 0.9 && ratio < 1.1, `${real}ms: ${ratio}`);
  }
});
