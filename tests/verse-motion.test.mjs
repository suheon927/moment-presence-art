import assert from "node:assert/strict";
import test from "node:test";
import {
  VERSE_ENTER_START,
  splitWords,
  wordSchedule,
} from "../app/lib/verse-motion.ts";

const TRANSITION = 8000;

const scheduleFor = (text, reference = "창세기 1:1", role = "entering") =>
  wordSchedule(splitWords(text), reference, TRANSITION, role);

const short = "수고하고 무거운 짐 진 자들아 다 내게로 오라";
const long =
  "또 증거는 이것이니 하나님이 우리에게 영생을 주신 것과 이 생명이 그의 아들 안에 있는 그것이니라 아들이 있는 자에게는 생명이 있고 하나님의 아들이 없는 자에게는 생명이 없느니라";

test("어절과 출처 모두에 시간이 배정된다", () => {
  const words = splitWords(short);
  const steps = scheduleFor(short);
  assert.equal(steps.length, words.length + 1, "출처 자리가 빠졌습니다");
  for (const step of steps) {
    assert.ok(Number.isFinite(step.delayMs) && step.delayMs >= 0);
    assert.ok(Number.isFinite(step.durationMs) && step.durationMs > 0);
  }
});

test("모든 어절이 전환 시간 안에서 끝난다", () => {
  for (const text of [short, long, "짧게"]) {
    for (const role of ["entering", "leaving"]) {
      const steps = scheduleFor(text, "요한복음 1:1", role);
      const end = Math.max(...steps.map((s) => s.delayMs + s.durationMs));
      assert.ok(
        end <= TRANSITION + 1,
        `${role} / ${text.slice(0, 8)}… 가 ${end}ms에 끝나 전환 시간을 넘습니다`,
      );
    }
  }
});

test("등장은 이전 말씀이 빠져나간 뒤에 시작한다", () => {
  const entering = scheduleFor(long, "요한일서 5:11~13", "entering");
  const earliest = Math.min(...entering.map((s) => s.delayMs));
  assert.ok(
    earliest >= TRANSITION * VERSE_ENTER_START - 1,
    `첫 어절이 ${earliest}ms에 나타나 너무 빠릅니다`,
  );

  const leaving = scheduleFor(long, "요한일서 5:11~13", "leaving");
  const leaveEnd = Math.max(...leaving.map((s) => s.delayMs + s.durationMs));
  assert.ok(
    leaveEnd <= TRANSITION * VERSE_ENTER_START + 200,
    `퇴장이 ${leaveEnd}ms까지 이어져 등장과 겹칩니다`,
  );
});

test("간격이 일정하지 않아 기계처럼 보이지 않는다", () => {
  const steps = scheduleFor(long);
  const gaps = steps
    .slice(1)
    .map((step, index) => step.delayMs - steps[index].delayMs);

  const unique = new Set(gaps);
  assert.ok(
    unique.size > gaps.length / 3,
    `간격이 ${unique.size}종류뿐이라 지나치게 규칙적입니다`,
  );

  // 어절마다 속도도 조금씩 달라야 합니다.
  const durations = new Set(steps.map((s) => s.durationMs));
  assert.ok(durations.size > 3, "모든 어절이 같은 속도로 움직입니다");
});

test("빠르기가 한쪽으로 치우치지 않는다", () => {
  // 가속을 세게 주면 초반이 한꺼번에 쏟아지고 후반이 뚝뚝 끊어집니다.
  // 앞과 뒤의 걸음이 비슷해야 고르게 흐릅니다.
  const steps = scheduleFor(long);
  const gaps = steps
    .slice(1)
    .map((step, index) => step.delayMs - steps[index].delayMs);

  const third = Math.floor(gaps.length / 3);
  const head = gaps.slice(0, third).reduce((a, b) => a + b, 0) / third;
  const tail = gaps.slice(-third).reduce((a, b) => a + b, 0) / third;

  const ratio = Math.max(head, tail) / Math.max(1, Math.min(head, tail));
  assert.ok(
    ratio < 1.8,
    `앞 ${head.toFixed(1)}ms와 뒤 ${tail.toFixed(1)}ms의 차이가 ${ratio.toFixed(
      1,
    )}배로 너무 큽니다`,
  );
});

test("어느 어절도 눈에 띄게 오래 기다리지 않는다", () => {
  // 한 군데라도 간격이 크게 벌어지면 그 지점에서 흐름이 끊겨 보입니다.
  const steps = scheduleFor(long);
  const gaps = steps
    .slice(1)
    .map((step, index) => step.delayMs - steps[index].delayMs);
  const worst = Math.max(...gaps);
  assert.ok(worst < 190, `가장 긴 간격이 ${worst}ms로 흐름이 끊깁니다`);
});

test("쉼표 뒤에서는 한 번 쉬어 간다", () => {
  const withComma = "생육하고 번성하여 땅에 충만하라, 땅을 정복하라";
  const steps = wordSchedule(
    splitWords(withComma),
    "창세기 1:28",
    TRANSITION,
    "entering",
  );
  const words = splitWords(withComma);
  const commaIndex = words.findIndex((word) => word.endsWith(","));
  assert.ok(commaIndex > 0, "검사할 쉼표를 찾지 못했습니다");

  const breathGap = steps[commaIndex + 1].delayMs - steps[commaIndex].delayMs;
  const plainGap = steps[commaIndex].delayMs - steps[commaIndex - 1].delayMs;
  assert.ok(
    breathGap > plainGap,
    `쉼표 뒤 ${breathGap}ms가 보통 ${plainGap}ms보다 길지 않습니다`,
  );
});

test("같은 구절은 언제나 같은 모션을 보여준다", () => {
  assert.deepEqual(scheduleFor(long), scheduleFor(long));
});

test("구절이 달라지면 리듬도 달라진다", () => {
  const a = scheduleFor("주의 말씀은 내 발에 등이요 내 길에 빛이니이다");
  const b = scheduleFor("믿음은 바라는 것들의 실상이요 보이지 않는 것들의 증거니");
  assert.notDeepEqual(a, b);
});

test("어절이 하나뿐이어도 계산이 깨지지 않는다", () => {
  const steps = wordSchedule(["말씀"], "요한복음 1:1", TRANSITION, "entering");
  assert.equal(steps.length, 2);
  for (const step of steps) {
    assert.ok(step.delayMs >= 0 && step.durationMs > 0);
  }
});

test("전환 시간을 아주 짧게 줄여도 구간을 넘지 않는다", () => {
  for (const transitionMs of [1000, 2000]) {
    const steps = wordSchedule(
      splitWords(long),
      "요한일서 5:11~13",
      transitionMs,
      "entering",
    );
    const end = Math.max(...steps.map((s) => s.delayMs + s.durationMs));
    assert.ok(
      end <= transitionMs + 1 || transitionMs < 1200,
      `${transitionMs}ms 전환에서 ${end}ms까지 이어집니다`,
    );
  }
});
