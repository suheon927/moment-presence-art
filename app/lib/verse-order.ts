/**
 * 말씀이 나오는 순서입니다. 엔진은 "순서상 몇 번째"만 세고, 실제로 어떤
 * 구절인지는 이 배열이 결정합니다. 덕분에 순서를 바꿔도 머무름 계산에는
 * 영향이 없습니다.
 *
 * 배열은 0부터 count-1까지의 인덱스가 정확히 한 번씩 들어간 순열입니다.
 */

export type VerseOrderMode = "shuffled" | "sequential";

export function createSequentialOrder(count: number): number[] {
  const safeCount = Math.max(0, Math.floor(count));
  return Array.from({ length: safeCount }, (_, index) => index);
}

/** Fisher-Yates 셔플. random을 넣으면 결과를 재현할 수 있어 검사에 씁니다. */
export function createShuffledOrder(
  count: number,
  random: () => number = Math.random,
): number[] {
  const order = createSequentialOrder(count);
  for (let index = order.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1));
    // 난수가 범위를 벗어나거나 숫자가 아니어도 순열이 깨지지 않게 합니다.
    const swap = Number.isFinite(target)
      ? Math.min(Math.max(0, target), index)
      : index;
    [order[index], order[swap]] = [order[swap], order[index]];
  }
  return order;
}

/**
 * 저장된 순서나 다른 창에서 받은 순서를 그대로 믿지 않습니다. 구절을
 * 추가하거나 지운 뒤에도 쓸 수 있도록, 살아 있는 인덱스는 순서를
 * 지키고 새로 생긴 인덱스는 뒤에 붙입니다.
 */
export function normalizeOrder(value: unknown, count: number): number[] {
  const safeCount = Math.max(0, Math.floor(count));
  if (!Array.isArray(value)) return createSequentialOrder(safeCount);

  const seen = new Set<number>();
  const order: number[] = [];

  for (const item of value) {
    if (typeof item !== "number" || !Number.isInteger(item)) continue;
    if (item < 0 || item >= safeCount) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    order.push(item);
  }

  for (let index = 0; index < safeCount; index += 1) {
    if (!seen.has(index)) order.push(index);
  }

  return order;
}

/** 목록에서 항목 하나를 다른 자리로 옮깁니다. */
export function moveOrderItem(
  order: number[],
  from: number,
  to: number,
): number[] {
  if (from === to) return order;
  if (from < 0 || from >= order.length) return order;
  if (to < 0 || to >= order.length) return order;

  const next = [...order];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/**
 * 고른 말씀을 지금 보이는 말씀 바로 다음 차례로 옮깁니다. 지금 말씀이
 * 목록의 마지막이면 다음 차례는 맨 앞입니다.
 */
export function queueNext(
  order: number[],
  from: number,
  current: number,
): number[] {
  if (from === current || order.length < 2) return order;
  if (current === order.length - 1) return moveOrderItem(order, from, 0);
  // 앞에 있던 것을 빼면 지금 말씀이 한 칸 당겨집니다.
  return moveOrderItem(order, from, from < current ? current : current + 1);
}

/**
 * 순서를 바꾼 뒤에도 지금 보이는 구절을 그대로 유지하기 위해, 그 구절이
 * 옮겨간 자리를 찾습니다. 없으면 0으로 돌아갑니다.
 */
export function findOrderPosition(order: number[], verseIndex: number): number {
  const position = order.indexOf(verseIndex);
  return position < 0 ? 0 : position;
}
