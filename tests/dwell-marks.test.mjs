import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_DWELL_MARKS,
  litMarks,
  markCount,
  secondsPerMark,
} from "../app/lib/dwell-marks.ts";
import { DEFAULT_SETTINGS } from "../app/artwork.config.ts";
import { SETTING_LIMITS } from "../app/lib/settings.ts";

test("기본 설정에서는 점 하나가 정확히 1초다", () => {
  const seconds = DEFAULT_SETTINGS.requiredPresenceSeconds;
  assert.equal(markCount(seconds), seconds);
  assert.equal(secondsPerMark(seconds), 1);
});

test("머무름을 길게 잡아도 점이 끝없이 늘어나지 않는다", () => {
  const { min, max } = SETTING_LIMITS.requiredPresenceSeconds;
  for (let seconds = min; seconds <= max; seconds += 1) {
    const count = markCount(seconds);
    assert.ok(count >= 1 && count <= MAX_DWELL_MARKS, `${seconds}초 → ${count}개`);
    // 점이 나타내는 시간의 합은 언제나 머무름 시간과 같습니다.
    assert.ok(Math.abs(count * secondsPerMark(seconds) - seconds) < 1e-9);
  }
});

test("아직 머무름이 없으면 아무 점도 켜지지 않는다", () => {
  assert.equal(litMarks(0, 5), 0);
  assert.equal(litMarks(-100, 5), 0);
  assert.equal(litMarks(Number.NaN, 5), 0);
});

test("1초마다 점이 하나씩 늘어난다", () => {
  assert.equal(litMarks(999, 5), 0);
  assert.equal(litMarks(1000, 5), 1);
  assert.equal(litMarks(1999, 5), 1);
  assert.equal(litMarks(2000, 5), 2);
  assert.equal(litMarks(4999, 5), 4);
});

test("다 채워야 마지막 점이 켜진다", () => {
  assert.equal(litMarks(5000, 5), 5);
  // 값이 넘쳐도 개수를 넘지 않습니다.
  assert.equal(litMarks(60_000, 5), 5);
});

test("켜진 점은 되돌아갈 수는 있어도 건너뛰지 않는다", () => {
  // 사람이 떠나면 머무름이 줄어들고 점도 하나씩 꺼져야 합니다.
  let previous = 0;
  for (let ms = 0; ms <= 5000; ms += 50) {
    const lit = litMarks(ms, 5);
    assert.ok(lit - previous <= 1, `${ms}ms에서 ${previous}→${lit}로 건너뜁니다`);
    previous = lit;
  }
});

test("점 개수가 줄어드는 긴 머무름에서도 비율이 맞는다", () => {
  // 60초 → 12개, 점 하나가 5초입니다.
  assert.equal(markCount(60), 12);
  assert.equal(secondsPerMark(60), 5);
  assert.equal(litMarks(4999, 60), 0);
  assert.equal(litMarks(5000, 60), 1);
  assert.equal(litMarks(30_000, 60), 6);
  assert.equal(litMarks(60_000, 60), 12);
});

test("설정이 0이나 음수여도 계산이 깨지지 않는다", () => {
  assert.equal(markCount(0), 1);
  assert.equal(markCount(-4), 1);
  assert.ok(Number.isFinite(secondsPerMark(0)));
  // 머무름이 0초면 곧바로 다 찬 것으로 봅니다.
  assert.equal(litMarks(1000, 0), markCount(0));
  assert.equal(litMarks(1000, -4), markCount(-4));
});
