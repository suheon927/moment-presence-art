import assert from "node:assert/strict";
import test from "node:test";
import { splitWords, verseTiming } from "../app/lib/verse-motion.ts";

const end = ({ delayMs, durationMs }) => delayMs + durationMs;

test("다음 말씀은 전환이 끝나는 순간에 또렷해진다", () => {
  for (const ms of [1000, 6000, 30000]) {
    assert.equal(end(verseTiming(ms, "entering")), ms);
  }
});

test("이전 말씀은 전환이 끝나기 전에 다 물러난다", () => {
  for (const ms of [1000, 6000, 30000]) {
    const leaving = verseTiming(ms, "leaving");
    assert.equal(leaving.delayMs, 0);
    assert.ok(end(leaving) < ms);
  }
});

test("두 말씀은 잠깐만 겹쳐 화면이 비지도 엉키지도 않는다", () => {
  const ms = 6000;
  const overlap =
    end(verseTiming(ms, "leaving")) - verseTiming(ms, "entering").delayMs;
  assert.ok(overlap > 0, "사이가 비어 끊겨 보입니다");
  assert.ok(overlap < ms * 0.3, `${overlap}ms 동안 겹쳐 글자가 엉킵니다`);
});

test("어절은 빈칸으로만 나누고 글자를 바꾸지 않는다", () => {
  assert.deepEqual(splitWords("  주의 말씀은  내 발에 "), [
    "주의",
    "말씀은",
    "내",
    "발에",
  ]);
});
