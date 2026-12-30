import assert from "node:assert/strict";
import test from "node:test";
import { VERSES } from "../app/artwork.config.ts";
import { groupWords } from "../app/lib/verse-lines.ts";
import { splitWords } from "../app/lib/verse-motion.ts";

const grouped = (text) => {
  const words = splitWords(text);
  return groupWords(words).map((group) =>
    group.map((index) => words[index]).join(" "),
  );
};

test("꾸미는 한 글자 말은 다음 어절과 함께 다닌다", () => {
  assert.deepEqual(grouped("그 코에 생기를 내 길에 두고 마침내 살았다"), [
    "그 코에",
    "생기를",
    "내 길에",
    "두고",
    "마침내 살았다",
  ]);
});

test("마지막 두 어절은 묶되 아주 짧은 구절은 그대로 둔다", () => {
  assert.deepEqual(grouped("하나 둘째 셋째"), ["하나", "둘째", "셋째"]);
  assert.deepEqual(grouped("하나 둘째 셋째 넷째"), ["하나", "둘째", "셋째 넷째"]);
  assert.deepEqual(grouped(""), []);
});

test("모든 말씀에서 어절이 빠지거나 순서가 바뀌지 않는다", () => {
  for (const verse of VERSES) {
    const words = splitWords(verse.text);
    assert.deepEqual(
      groupWords(words).flat(),
      words.map((_, index) => index),
      verse.id,
    );
  }
});
