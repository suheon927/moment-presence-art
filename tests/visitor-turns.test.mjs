import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SETTINGS } from "../app/artwork.config.ts";
import {
  advanceTracker,
  createTrackerState,
  toTrackerConfig,
} from "../app/lib/person-tracker.ts";
import {
  advancePresenceEngine,
  createPresenceEngine,
  EMPTY_AUDIENCE,
} from "../app/lib/presence-engine.ts";
import { normalizeSettings, toTiming } from "../app/lib/settings.ts";
import {
  createTurnsState,
  giveVerse,
  isSamePlace,
  observeVisitors,
} from "../app/lib/visitor-turns.ts";

/**
 * 감지 → 추적 → 차례 → 엔진을 실제 화면과 같은 순서로 돌립니다.
 * scene(초)는 그 순간 AI가 본 상자들과 배경 점유를 돌려줍니다.
 * 말씀이 바뀐 시각(초)의 목록을 돌려줍니다.
 */
function play(scene, seconds, overrides = {}, detectMs = 200) {
  const settings = { ...DEFAULT_SETTINGS, ...overrides };
  const timing = toTiming(settings);
  const limit = settings.versesPerPerson;
  let tracker = createTrackerState();
  let turns = createTurnsState();
  let engine = createPresenceEngine();
  let held = false;
  let present = false;
  let audience = EMPTY_AUDIENCE;
  const changes = [];

  for (let ms = 0; ms <= seconds * 1000; ms += 100) {
    if (ms % detectMs === 0) {
      const { boxes, occupied = false } = scene(ms / 1000);
      const scale = Math.max(1, detectMs / settings.detectionIntervalMs);
      tracker = advanceTracker(
        tracker,
        boxes,
        toTrackerConfig(settings, [], scale),
      );
      ({ turns, held, present, audience } = observeVisitors(
        turns,
        held,
        tracker.tracks,
        occupied,
        ms,
        limit,
        timing.absenceGraceMs,
      ));
    }
    const before = engine.versesFromPresence;
    engine = advancePresenceEngine(engine, present, 100, timing, 100, audience);
    if (engine.versesFromPresence > before) {
      changes.push(ms / 1000);
      turns = giveVerse(turns, limit, timing.requiredPresenceMs);
      held = false;
      present = false;
    }
  }
  return { changes, engine, turns };
}

const at = (x, y = 0.3) => ({ x, y, width: 0.14, height: 0.5, score: 0.7 });
/** from에서 to까지 걸어가는 상자. 화면을 약 4초에 가로지르는 빠르기 */
const walk = (from, to, elapsed, speed = 0.25) => {
  const reach = Math.min(Math.abs(to - from), elapsed * speed);
  return at(from + Math.sign(to - from) * reach);
};
const inFrame = (box) => box.x > -0.05 && box.x < 0.9;

test("한 사람이 5분 서 있어도 말씀은 한 번만 바뀐다", () => {
  const { changes, engine } = play(() => ({ boxes: [at(0.4)] }), 300);
  assert.equal(changes.length, 1);
  assert.ok(changes[0] > 7 && changes[0] < 9, `${changes[0]}초`);
  assert.equal(engine.phase, "resting");
});

test("서 있는 사람을 몇 초씩 놓쳐도 새 사람으로 세지 않는다", () => {
  for (const gap of [1, 2, 3, 5, 8]) {
    const { changes } = play(
      (t) => ({ boxes: t > 10 && t % 20 < gap ? [] : [at(0.4)] }),
      240,
    );
    assert.equal(changes.length, 1, `${gap}초씩 놓쳤을 때 ${changes}`);
  }
});

test("배경 차분이 자리를 가리키는 동안에는 더 오래 놓쳐도 이어 본다", () => {
  const { changes } = play(
    (t) => ({ boxes: t > 10 && t < 50 ? [] : [at(0.4)], occupied: true }),
    150,
  );
  assert.equal(changes.length, 1);
});

test("AI가 놓친 사람을 배경 차분이 붙들어도 두 번째 말씀은 없다", () => {
  const { changes } = play(
    (t) => ({ boxes: t > 5 ? [] : [at(0.4)], occupied: true }),
    50,
  );
  assert.equal(changes.length, 1);
});

test("앞사람이 떠나면 다음 사람은 쉬는 시간을 기다리지 않는다", () => {
  // 첫 사람은 17초에 떠나고, 다음 사람이 20초에 들어와 같은 자리에 섭니다.
  const { changes } = play((t) => {
    const boxes = [];
    if (t < 17) boxes.push(at(0.4));
    else boxes.push(walk(0.4, 1.2, t - 17));
    if (t >= 20) boxes.push(walk(0, 0.4, t - 20));
    return { boxes: boxes.filter(inFrame), occupied: true };
  }, 120);
  assert.equal(changes.length, 2, `${changes}`);
  assert.ok(changes[1] < 31, `다음 사람이 ${changes[1]}초에 받았습니다`);
});

test("앞사람이 나간 쪽으로 다음 사람이 바로 들어와도 새 사람이다", () => {
  const { changes } = play((t) => {
    const boxes = [];
    if (t < 17) boxes.push(at(0.4));
    else if (t < 19.5) boxes.push(walk(0.4, 0.95, t - 17));
    if (t >= 21) boxes.push(walk(0.88, 0.4, t - 21));
    return { boxes: boxes.filter(inFrame) };
  }, 120);
  assert.equal(changes.length, 2, `${changes}`);
});

test("앞사람이 계속 서 있어도 옆에 온 사람은 자기 말씀을 받는다", () => {
  const { changes } = play((t) => {
    const boxes = [at(0.2)];
    if (t >= 15) boxes.push(walk(0.88, 0.6, t - 15));
    return { boxes, occupied: true };
  }, 300);
  assert.equal(changes.length, 2, `${changes}`);
});

test("함께 온 일행은 같은 말씀을 함께 받는다", () => {
  const { changes } = play(
    () => ({ boxes: [at(0.2), at(0.45), at(0.7)] }),
    300,
  );
  assert.equal(changes.length, 1, `${changes}`);
});

test("바뀌기 직전에 온 사람은 자기 차례를 따로 받는다", () => {
  const { changes } = play((t) => {
    const boxes = [at(0.2)];
    if (t >= 6) boxes.push(at(0.7));
    return { boxes };
  }, 300);
  assert.equal(changes.length, 2, `${changes}`);
});

test("받은 사람과 떠난 사람만으로는 머무름이 쌓이지 않는다", () => {
  // 옆 사람이 잠깐 서 있다 떠납니다. 남은 사람 때문에 배경 점유는 계속
  // 켜져 있지만, 그것만으로 말씀이 바뀌면 안 됩니다.
  const { changes } = play((t) => {
    const boxes = [at(0.2)];
    if (t >= 50 && t < 53) boxes.push(at(0.7));
    return { boxes, occupied: true };
  }, 200);
  assert.equal(changes.length, 1, `${changes}`);
});

test("나란히 선 두 사람을 번갈아 놓쳐도 차례가 뒤바뀌지 않는다", () => {
  const { changes } = play((t) => {
    const tick = Math.round(t * 5);
    const boxes = [];
    if (tick % 7 !== 0) boxes.push(at(0.35));
    if (tick % 5 !== 0) boxes.push(at(0.53));
    return { boxes };
  }, 300);
  assert.equal(changes.length, 1, `${changes}`);
});

test("느린 노트북의 1초 주기에서도 한 사람에 하나다", () => {
  const { changes } = play(
    (t) => ({ boxes: t > 20 && t % 30 < 5 ? [] : [at(0.4)] }),
    300,
    {},
    1000,
  );
  assert.equal(changes.length, 1, `${changes}`);
});

test("말씀 수를 늘리거나 0으로 두면 그만큼 받는다", () => {
  const stay = () => ({ boxes: [at(0.4)] });
  assert.equal(play(stay, 300, { versesPerPerson: 3 }).changes.length, 3);
  assert.ok(play(stay, 300, { versesPerPerson: 0 }).changes.length > 5);
});

test("앞사람에게 가려 상자가 줄어든 것은 옮겨 간 것이 아니다", () => {
  const whole = { x: 0.4, y: 0.2, width: 0.14, height: 0.6, score: 1 };
  assert.equal(isSamePlace(whole, { ...whole, height: 0.25 }), true);
  assert.equal(isSamePlace(whole, { ...whole, x: 0.5 }), false);
});

test("예전에 저장한 한 관객당 6개 설정은 이어받지 않는다", () => {
  const stored = { maxVersesPerVisit: 6, requiredPresenceSeconds: 9 };
  const settings = normalizeSettings(stored, DEFAULT_SETTINGS);
  assert.equal(settings.versesPerPerson, 1);
  assert.equal(settings.requiredPresenceSeconds, 9);
});
