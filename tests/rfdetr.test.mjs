import assert from "node:assert/strict";
import test from "node:test";
import {
  foundSamplePerson,
  readPeople,
  toModelInput,
  withTimeout,
} from "../app/lib/rfdetr.ts";
import {
  RFDETR_BUDGET_MS,
  RFDETR_DROP_MS,
  advanceSlowWatch,
  createSlowWatch,
  describeFit,
  rfdetrFits,
} from "../app/lib/laptop-fit.ts";

const logit = (p) => Math.log(p / (1 - p));
/** [cx, cy, w, h, 확률, 이름표] 목록을 모델 출력 모양으로 바꿉니다. */
const output = (rows) => {
  const boxes = rows.flatMap((row) => row.slice(0, 4));
  const logits = rows.flatMap(([, , , , score, label = 1]) =>
    Array.from({ length: 91 }, (_, i) => (i === label ? logit(score) : -12)),
  );
  return [new Float32Array(boxes), new Float32Array(logits)];
};

test("사람 상자만 왼쪽 위 기준 비율 좌표로 꺼낸다", () => {
  const found = readPeople(
    ...output([
      [0.5, 0.5, 0.2, 0.6, 0.9],
      [0.2, 0.5, 0.2, 0.6, 0.9, 62],
      [0.8, 0.5, 0.1, 0.4, 0.1],
    ]),
    0.2,
    12,
  );
  assert.equal(found.length, 1);
  const [box] = found;
  for (const [key, value] of Object.entries({
    x: 0.4,
    y: 0.2,
    width: 0.2,
    height: 0.6,
    score: 0.9,
  })) {
    assert.ok(Math.abs(box[key] - value) < 1e-5, `${key}: ${box[key]}`);
  }
});

test("한 사람에게 겹친 상자는 하나로, 나란히 선 두 사람은 둘로 센다", () => {
  const same = output([
    [0.5, 0.5, 0.2, 0.6, 0.5],
    [0.51, 0.5, 0.2, 0.62, 0.9],
  ]);
  const kept = readPeople(...same, 0.2, 12);
  assert.equal(kept.length, 1);
  assert.ok(kept[0].score > 0.89);

  const pair = output([
    [0.4, 0.5, 0.2, 0.6, 0.9],
    [0.52, 0.5, 0.2, 0.6, 0.8],
  ]);
  assert.equal(readPeople(...pair, 0.2, 12).length, 2);
});

test("확률이 높은 순서로 정한 수만큼만 돌려준다", () => {
  const rows = [0.3, 0.9, 0.6].map((score, i) => [0.2 + i * 0.3, 0.5, 0.1, 0.5, score]);
  const found = readPeople(...output(rows), 0.2, 2);
  assert.deepEqual(found.map((box) => box.score.toFixed(1)), ["0.9", "0.6"]);
});

test("픽셀을 색별로 모아 정규화한다", () => {
  const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]);
  const input = toModelInput(rgba, new Float32Array(6));
  assert.ok(Math.abs(input[0] - (1 - 0.485) / 0.229) < 1e-5);
  assert.ok(Math.abs(input[1] - -0.485 / 0.229) < 1e-5);
  assert.ok(Math.abs(input[3] - (1 - 0.456) / 0.224) < 1e-5);
});

test("그래픽 장치가 멈추면 기다리지 않고 실패로 본다", async () => {
  await assert.rejects(withTimeout(new Promise(() => {}), 10));
  assert.equal(await withTimeout(Promise.resolve(3), 1000), 3);
});

test("RF-DETR은 재 본 노트북이 충분히 빠를 때만 쓴다", () => {
  assert.equal(rfdetrFits([]), false);
  assert.equal(rfdetrFits([45, 900, 44, 46, 45]), true);
  assert.equal(rfdetrFits(Array(5).fill(RFDETR_BUDGET_MS + 1)), false);
});

test("전시 중 잠깐 느려진 것은 넘기고, 계속 느릴 때만 내려간다", () => {
  const run = (watch, ms, from, to) => {
    for (let now = from; now <= to; now += 200) {
      watch = advanceSlowWatch(watch, ms, now);
    }
    return watch;
  };
  const slow = RFDETR_DROP_MS + 50;
  // 말씀이 바뀌는 8초 동안만 느린 경우
  let watch = run(createSlowWatch(), slow, 0, 8000);
  assert.equal(watch.giveUp, false);
  watch = run(watch, 45, 8200, 12_000);
  assert.equal(watch.slowSince, null);
  assert.equal(run(watch, slow, 12_200, 32_000).giveUp, true);
});

test("운영자 화면에 고른 모델과 잰 시간을 보여 준다", () => {
  assert.equal(
    describeFit("rfdetr", { rfdetr: 45.2, lite2: null }),
    "RF-DETR Nano(가장 정확) · 켤 때 RF-DETR 45ms",
  );
  assert.equal(
    describeFit("lite0", { rfdetr: null, lite2: 300 }),
    "Lite0(가벼움) · 켤 때 Lite2 300ms",
  );
});

test("엉뚱한 값을 내놓는 그래픽 장치를 켤 때 걸러낸다", () => {
  const right = { x: 0.36, y: 0.15, width: 0.28, height: 0.58, score: 0.7 };
  assert.equal(foundSamplePerson([right]), true);
  assert.equal(foundSamplePerson([]), false);
  assert.equal(foundSamplePerson([{ ...right, score: Number.NaN }]), false);
  assert.equal(foundSamplePerson([{ ...right, score: 0.21 }]), false);
  assert.equal(foundSamplePerson([{ ...right, x: 0, y: 0 }]), false);
});
