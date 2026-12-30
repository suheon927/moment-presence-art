import assert from "node:assert/strict";
import test from "node:test";
import {
  createSequentialOrder,
  createShuffledOrder,
  findOrderPosition,
  moveOrderItem,
  normalizeOrder,
  queueNext,
} from "../app/lib/verse-order.ts";

const isPermutation = (order, count) =>
  order.length === count && new Set(order).size === count &&
  order.every((value) => Number.isInteger(value) && value >= 0 && value < count);

test("순서대로 재생 목록을 만든다", () => {
  assert.deepEqual(createSequentialOrder(4), [0, 1, 2, 3]);
  assert.deepEqual(createSequentialOrder(0), []);
  assert.deepEqual(createSequentialOrder(-3), []);
});

test("무작위 섞기는 구절을 빠뜨리거나 겹치지 않는다", () => {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    assert.ok(isPermutation(createShuffledOrder(100), 100));
  }
});

test("난수를 고정하면 섞은 결과를 재현할 수 있다", () => {
  // 난수가 항상 0이면 뒤에서부터 맨 앞과 교환하므로 한 칸씩 밀립니다.
  const fixed = () => 0;
  assert.deepEqual(createShuffledOrder(5, fixed), [1, 2, 3, 4, 0]);
  // 난수가 범위를 벗어나도 순열이 깨지지 않습니다.
  assert.ok(isPermutation(createShuffledOrder(20, () => 5), 20));
  assert.ok(isPermutation(createShuffledOrder(20, () => -5), 20));
  assert.ok(isPermutation(createShuffledOrder(20, () => Number.NaN), 20));
});

test("저장된 순서가 깨져 있어도 순열로 복구한다", () => {
  assert.deepEqual(normalizeOrder(null, 3), [0, 1, 2]);
  assert.deepEqual(normalizeOrder("엉뚱한 값", 3), [0, 1, 2]);
  assert.deepEqual(normalizeOrder([2, 2, 2], 3), [2, 0, 1]);
  assert.deepEqual(normalizeOrder([1, 99, -1, 0.5, "0"], 3), [1, 0, 2]);
});

test("구절을 늘리면 새 구절이 뒤에 붙고 기존 순서는 지켜진다", () => {
  assert.deepEqual(normalizeOrder([2, 0, 1], 5), [2, 0, 1, 3, 4]);
});

test("구절을 줄이면 사라진 인덱스만 빠진다", () => {
  assert.deepEqual(normalizeOrder([4, 1, 3, 0, 2], 3), [1, 0, 2]);
});

test("항목을 다른 자리로 옮긴다", () => {
  const order = [0, 1, 2, 3, 4];
  assert.deepEqual(moveOrderItem(order, 0, 2), [1, 2, 0, 3, 4]);
  assert.deepEqual(moveOrderItem(order, 4, 0), [4, 0, 1, 2, 3]);
  assert.deepEqual(moveOrderItem(order, 2, 2), order);
  // 범위를 벗어나면 원본을 그대로 둡니다.
  assert.deepEqual(moveOrderItem(order, -1, 2), order);
  assert.deepEqual(moveOrderItem(order, 0, 9), order);
});

test("순서를 바꾼 뒤에도 보고 있던 구절의 자리를 찾는다", () => {
  const order = [7, 3, 5];
  assert.equal(findOrderPosition(order, 5), 2);
  assert.equal(findOrderPosition(order, 7), 0);
  // 목록에 없는 구절이면 처음으로 돌아갑니다.
  assert.equal(findOrderPosition(order, 42), 0);
});

test("고른 말씀은 지금 말씀 바로 다음 차례가 된다", () => {
  const order = [10, 11, 12, 13, 14];
  for (let current = 0; current < order.length; current += 1) {
    for (let from = 0; from < order.length; from += 1) {
      if (from === current) continue;
      const next = queueNext(order, from, current);
      assert.ok(next.length === 5 && new Set(next).size === 5);
      const at = next.indexOf(order[current]);
      assert.equal(next[(at + 1) % 5], order[from], `${from} → ${current}`);
    }
  }
  assert.equal(queueNext(order, 2, 2), order);
});
