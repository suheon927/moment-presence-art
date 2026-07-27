import assert from "node:assert/strict";
import test from "node:test";
import {
  advanceTracker,
  countMovingTracks,
  countPendingTracks,
  createTrackerState,
  getConfirmedPeople,
  getSettledPeople,
  intersectionOverUnion,
  toTrackerConfig,
} from "../app/lib/person-tracker.ts";
import { DEFAULT_SETTINGS } from "../app/artwork.config.ts";

const config = {
  entryConfidence: 0.6,
  holdConfidence: 0.4,
  minimumArea: 0.02,
  maximumArea: 0.55,
  ignoreZones: [],
  settleFrames: 3,
  settleRadius: 0.1,
  matchDistance: 0.22,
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

test("왜 제외됐는지 진단 정보로 알려준다", () => {
  // 모델이 아무것도 못 찾은 경우
  const empty = advanceTracker(createTrackerState(), [], config);
  assert.deepEqual(empty.diagnostics, {
    rawCount: 0,
    bestScore: 0,
    rejectedByScore: 0,
    rejectedByArea: 0,
    rejectedByOversize: 0,
    rejectedByShape: 0,
    rejectedByIgnoreZone: 0,
  });

  // 찾았지만 확률이 낮은 경우 — 신뢰도를 낮추라고 알 수 있어야 합니다.
  const faint = advanceTracker(
    createTrackerState(),
    [person({ score: 0.25 })],
    config,
  );
  assert.equal(faint.diagnostics.rawCount, 1);
  assert.equal(faint.diagnostics.bestScore, 0.25);
  assert.equal(faint.diagnostics.rejectedByScore, 1);
  assert.equal(faint.diagnostics.rejectedByArea, 0);

  // 확률은 충분하지만 너무 작은 경우
  const tiny = advanceTracker(
    createTrackerState(),
    [person({ width: 0.05, height: 0.05 })],
    config,
  );
  assert.equal(tiny.diagnostics.rejectedByArea, 1);
  assert.equal(tiny.diagnostics.rejectedByScore, 0);

  // 모양이 사람 같지 않은 경우
  const flat = advanceTracker(
    createTrackerState(),
    [person({ x: 0.05, width: 0.9, height: 0.05 })],
    config,
  );
  assert.equal(flat.diagnostics.rejectedByShape, 1);

  // 정상 추적 중에는 제외가 없어야 합니다.
  const ok = advanceTracker(createTrackerState(), [person()], config);
  assert.equal(ok.diagnostics.rawCount, 1);
  assert.equal(ok.diagnostics.rejectedByScore, 0);
  assert.equal(ok.diagnostics.rejectedByArea, 0);
  assert.equal(ok.diagnostics.rejectedByShape, 0);
});

test("기본 설정으로 흔한 확률의 사람을 놓치지 않는다", () => {
  // EfficientDet-Lite0은 확실한 사람도 0.5 정도로 내놓습니다.
  const derived = toTrackerConfig(DEFAULT_SETTINGS);
  const typical = person({ score: 0.5 });
  let state = createTrackerState();
  for (let i = 0; i < derived.confirmHits; i += 1) {
    state = advanceTracker(state, [typical], derived);
  }
  assert.equal(
    getConfirmedPeople(state).length,
    1,
    "기본 설정이 흔한 확률의 사람을 걸러내고 있습니다",
  );
});

// ── 전시장에서 실제로 일어나는 상황들 ──────────────────────────────────

const settleConfig = { ...config, settleFrames: 4, settleRadius: 0.1 };

test("한자리에 서 있는 사람은 머무름으로 인정한다", () => {
  let state = createTrackerState();
  for (let i = 0; i < 6; i += 1) {
    // 제자리에서 미세하게만 움직입니다.
    state = advanceTracker(
      state,
      [person({ x: 0.4 + (i % 2) * 0.005 })],
      settleConfig,
    );
  }
  assert.equal(getSettledPeople(state).length, 1);
  assert.equal(countMovingTracks(state), 0);
});

test("화면을 가로질러 지나가는 사람은 머무름으로 세지 않는다", () => {
  let state = createTrackerState();
  for (let i = 0; i < 8; i += 1) {
    // 매 프레임 화면 폭의 8%씩 이동합니다.
    state = advanceTracker(state, [person({ x: 0.05 + i * 0.08 })], settleConfig);
  }
  assert.equal(getConfirmedPeople(state).length, 1, "추적은 되어야 합니다");
  assert.deepEqual(getSettledPeople(state), [], "머무름으로 세면 안 됩니다");
  assert.equal(countMovingTracks(state), 1);
});

test("카메라 앞을 왔다갔다 하는 아이는 머무름을 쌓지 못한다", () => {
  let state = createTrackerState();
  // 좌우로 크게 오가는 움직임을 반복합니다.
  for (let i = 0; i < 12; i += 1) {
    const x = i % 2 === 0 ? 0.15 : 0.65;
    state = advanceTracker(state, [person({ x })], settleConfig);
    assert.deepEqual(
      getSettledPeople(state),
      [],
      `${i}번째 프레임에서 머무름으로 잡혔습니다`,
    );
  }
});

test("지나가다 멈춰 서면 그때부터 머무름으로 인정한다", () => {
  let state = createTrackerState();
  // 걸어 들어옴
  for (let i = 0; i < 4; i += 1) {
    state = advanceTracker(state, [person({ x: 0.1 + i * 0.09 })], settleConfig);
  }
  assert.deepEqual(getSettledPeople(state), []);

  // 그 자리에 멈춤. 걸어온 속도가 가라앉는 데 몇 프레임 걸립니다.
  let settledAt = -1;
  for (let i = 1; i <= 12; i += 1) {
    state = advanceTracker(state, [person({ x: 0.46 })], settleConfig);
    if (settledAt < 0 && getSettledPeople(state).length === 1) settledAt = i;
  }
  assert.ok(settledAt > 0, "멈춰 섰는데도 머무름으로 인정하지 않았습니다");
  assert.ok(
    settledAt <= 8,
    `멈춘 뒤 ${settledAt}프레임이나 지나서 인정했습니다`,
  );
});

test("여러 사람이 함께 서 있어도 각각 머무름으로 인정한다", () => {
  const left = person({ x: 0.12 });
  const right = person({ x: 0.68 });
  let state = createTrackerState();
  for (let i = 0; i < 6; i += 1) {
    state = advanceTracker(state, [left, right], settleConfig);
  }
  assert.equal(getSettledPeople(state).length, 2);
});

test("한 사람은 서 있고 다른 사람은 지나가면 서 있는 사람만 센다", () => {
  let state = createTrackerState();
  for (let i = 0; i < 7; i += 1) {
    state = advanceTracker(
      state,
      [person({ x: 0.15 }), person({ x: 0.5 + i * 0.06, y: 0.7 })],
      settleConfig,
    );
  }
  const settled = getSettledPeople(state);
  assert.equal(settled.length, 1);
  assert.ok(Math.abs(settled[0].x - 0.15) < 1e-9, "서 있던 사람이 아닙니다");
});

test("서 있던 사람이 자리를 떠나면 머무름이 풀린다", () => {
  let state = createTrackerState();
  for (let i = 0; i < 6; i += 1) {
    state = advanceTracker(state, [person({ x: 0.4 })], settleConfig);
  }
  assert.equal(getSettledPeople(state).length, 1);

  // 같은 사람이 크게 이동하기 시작합니다.
  state = advanceTracker(state, [person({ x: 0.55 })], settleConfig);
  assert.deepEqual(getSettledPeople(state), []);
});

test("렌즈를 가려 화면을 덮는 크기는 사람으로 보지 않는다", () => {
  // 손이 렌즈에 닿으면 화면 대부분이 person으로 잡힙니다.
  const covering = { x: 0.02, y: 0.02, width: 0.95, height: 0.95, score: 0.9 };
  const state = run([[covering], [covering], [covering], [covering]]);
  assert.deepEqual(getConfirmedPeople(state), []);
  assert.equal(state.diagnostics.rejectedByOversize, 1);
});

test("무시하도록 등록한 자리의 고정 오탐은 걸러진다", () => {
  // 커튼 그림자처럼 늘 같은 자리에 잡히는 것을 등록해 둡니다.
  const ghost = person({ x: 0.7, y: 0.1 });
  const zoned = { ...config, ignoreZones: [ghost] };
  const state = run([[ghost], [ghost], [ghost], [ghost]], zoned);

  assert.deepEqual(getConfirmedPeople(state), []);
  assert.equal(state.diagnostics.rejectedByIgnoreZone, 1);
});

test("등록한 자리 앞에 사람이 서면 다시 인식된다", () => {
  const ghost = person({ x: 0.7, y: 0.1 });
  const zoned = { ...config, ignoreZones: [ghost] };
  // 사람은 더 크고 위치도 어긋나므로 겹침이 떨어집니다.
  const visitor = { x: 0.55, y: 0.25, width: 0.3, height: 0.35, score: 0.8 };
  const state = run([[visitor], [visitor], [visitor], [visitor]], zoned);

  assert.equal(getConfirmedPeople(state).length, 1);
  assert.equal(state.diagnostics.rejectedByIgnoreZone, 0);
});

// ── 사람은 카메라 앞에서 완전히 멈춰 있을 수 없다 ──────────────────────

test("몸을 계속 움직이며 서 있어도 머무름이 끊기지 않는다", () => {
  // 제자리에서 좌우로 흔들리는 움직임을 40프레임 이어갑니다.
  let state = createTrackerState();
  let settledFrames = 0;
  for (let i = 0; i < 40; i += 1) {
    const sway = Math.sin(i / 2) * 0.02;
    state = advanceTracker(state, [person({ x: 0.4 + sway })], settleConfig);
    if (getSettledPeople(state).length === 1) settledFrames += 1;
  }
  assert.ok(
    settledFrames > 30,
    `머무름으로 잡힌 프레임이 ${settledFrames}개뿐입니다`,
  );
});

test("조금씩 자리를 옮겨도 같은 사람으로 계속 머무른다", () => {
  // 프레임마다 화면 폭의 1%씩 천천히 이동합니다(제자리에서 자세 바꾸기).
  let state = createTrackerState();
  for (let i = 0; i < 8; i += 1) {
    state = advanceTracker(state, [person({ x: 0.3 })], settleConfig);
  }
  assert.equal(getSettledPeople(state).length, 1);
  const id = state.tracks[0].id;

  let brokeAt = -1;
  for (let i = 1; i <= 25; i += 1) {
    state = advanceTracker(
      state,
      [person({ x: 0.3 + i * 0.01 })],
      settleConfig,
    );
    if (getSettledPeople(state).length === 0 && brokeAt < 0) brokeAt = i;
  }

  assert.equal(brokeAt, -1, `${brokeAt}번째 프레임에서 머무름이 풀렸습니다`);
  assert.equal(state.tracks[0].id, id, "추적 대상이 새로 만들어졌습니다");
});

test("한 걸음 크게 옮겨도 추적이 새로 시작되지 않는다", () => {
  let state = createTrackerState();
  for (let i = 0; i < 6; i += 1) {
    state = advanceTracker(state, [person({ x: 0.3 })], settleConfig);
  }
  const id = state.tracks[0].id;
  const hits = state.tracks[0].hits;

  // 박스 폭(0.2)의 90%를 한 프레임에 이동 — 겹침은 거의 사라집니다.
  state = advanceTracker(state, [person({ x: 0.48 })], settleConfig);

  assert.equal(state.tracks.length, 1, "추적 대상이 둘로 갈라졌습니다");
  assert.equal(state.tracks[0].id, id, "같은 사람으로 이어지지 않았습니다");
  assert.equal(state.tracks[0].hits, hits + 1);
  assert.equal(getConfirmedPeople(state).length, 1, "확정이 풀렸습니다");
});

test("걸어서 지나가면 여전히 머무름으로 세지 않는다", () => {
  // 위와 달리 큰 이동을 계속 이어갑니다.
  let state = createTrackerState();
  for (let i = 0; i < 10; i += 1) {
    state = advanceTracker(
      state,
      [person({ x: 0.05 + i * 0.08 })],
      settleConfig,
    );
    assert.deepEqual(
      getSettledPeople(state),
      [],
      `${i}번째 프레임에서 머무름으로 잡혔습니다`,
    );
  }
  assert.equal(getConfirmedPeople(state).length, 1, "추적은 되어야 합니다");
});

test("겹치지 않고 크기까지 크게 다르면 다른 대상으로 본다", () => {
  // 중심은 가깝지만 면적이 3배 가까이 다른 대상은 잇지 않습니다.
  let state = createTrackerState();
  for (let i = 0; i < 4; i += 1) {
    state = advanceTracker(
      state,
      [{ x: 0.1, y: 0.4, width: 0.2, height: 0.2, score: 0.8 }],
      settleConfig,
    );
  }
  assert.equal(state.tracks.length, 1);

  const bulky = { x: 0.24, y: 0.34, width: 0.34, height: 0.34, score: 0.8 };
  state = advanceTracker(state, [bulky], settleConfig);
  assert.equal(state.tracks.length, 2, "다른 크기를 같은 사람으로 이었습니다");
});

test("AI가 한두 프레임 놓쳐도 머무름이 풀리지 않는다", () => {
  // 게이지가 툭툭 끊겨 보이던 원인입니다. 서 있는 사람은 그대로인데
  // 감지만 잠깐 실패하는 상황을 재현합니다.
  let state = createTrackerState();
  for (let i = 0; i < 8; i += 1) {
    state = advanceTracker(state, [person({ x: 0.4 })], settleConfig);
  }
  assert.equal(getSettledPeople(state).length, 1);

  // maxMisses(2) 안에서 놓칩니다.
  state = advanceTracker(state, [], settleConfig);
  assert.equal(getSettledPeople(state).length, 1, "한 프레임 놓치고 풀렸습니다");
  state = advanceTracker(state, [], settleConfig);
  assert.equal(getSettledPeople(state).length, 1, "두 프레임 놓치고 풀렸습니다");

  // 다시 보이면 그대로 이어집니다.
  state = advanceTracker(state, [person({ x: 0.4 })], settleConfig);
  assert.equal(getSettledPeople(state).length, 1);

  // 그 이상 놓치면 추적 자체가 사라집니다.
  state = advanceTracker(state, [], settleConfig);
  state = advanceTracker(state, [], settleConfig);
  state = advanceTracker(state, [], settleConfig);
  assert.deepEqual(getSettledPeople(state), []);
});

test("아직 인정 전이라면 놓친 뒤 처음부터 다시 센다", () => {
  // 드나드는 사람이 놓침을 이용해 인정받는 일은 여전히 없어야 합니다.
  let state = createTrackerState();
  state = advanceTracker(state, [person({ x: 0.4 })], settleConfig);
  state = advanceTracker(state, [person({ x: 0.4 })], settleConfig);
  assert.deepEqual(getSettledPeople(state), []);

  state = advanceTracker(state, [], settleConfig);
  assert.equal(state.tracks[0].settleRun, 0, "연속 횟수가 남아 있습니다");
  assert.deepEqual(getSettledPeople(state), []);
});

test("등을 돌리고 선 사람의 실제 확률에서도 인식된다", () => {
  // 아래 값은 전시와 같은 조건의 영상에서 실제로 측정한 것입니다.
  // 뒷모습으로 가만히 선 사람이 가장 낮게 나옵니다.
  const BACK_FACING_SCORE = 0.43;
  const derived = toTrackerConfig(DEFAULT_SETTINGS);
  assert.ok(
    derived.entryConfidence < BACK_FACING_SCORE,
    `인식 신뢰도 ${derived.entryConfidence}가 실측값 ${BACK_FACING_SCORE}보다 높아 사람을 놓칩니다`,
  );

  const standing = person({ score: BACK_FACING_SCORE });
  let state = createTrackerState();
  for (let i = 0; i < derived.confirmHits; i += 1) {
    state = advanceTracker(state, [standing], derived);
  }
  assert.equal(getConfirmedPeople(state).length, 1);
});

test("똑바로 선 사람의 실제 박스 모양을 걸러내지 않는다", () => {
  // 실측: 1280×720 화면에서 246×613 박스 = 가로세로비 0.23.
  // 처음에는 하한이 0.25여서 서 있는 사람이 통째로 걸러졌습니다.
  const derived = toTrackerConfig(DEFAULT_SETTINGS);
  const standing = {
    x: 502 / 1280,
    y: 53 / 720,
    width: 246 / 1280,
    height: 613 / 720,
    score: 0.45,
  };

  let state = createTrackerState();
  for (let i = 0; i < derived.confirmHits; i += 1) {
    state = advanceTracker(state, [standing], derived);
  }

  assert.equal(state.diagnostics.rejectedByShape, 0, "모양 때문에 걸렀습니다");
  assert.equal(getConfirmedPeople(state).length, 1);
});
