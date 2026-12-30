/**
 * 줄 끝에 홀로 남으면 어색한 한 글자 말을 다음 어절과 묶습니다.
 *
 * "내 / 길에"처럼 꾸미는 말과 꾸밈을 받는 말이 두 줄로 갈라지면 소리 내어
 * 읽을 때 엉뚱한 곳에서 숨을 쉬게 됩니다. 본문 글자는 바꾸지 않고, 줄이
 * 바뀔 수 있는 자리만 정합니다.
 *
 * 마지막 두 어절도 묶어, 마지막 줄에 한 어절만 덩그러니 남지 않게 합니다.
 * 브라우저가 줄 길이를 고르게 나눠 주는 것(text-wrap: balance)은 줄이
 * 많아지면 멈추므로 긴 구절에는 이것이 필요합니다.
 */
const BINDS_TO_NEXT = new Set([
  "그",
  "이",
  "내",
  "네",
  "곧",
  "한",
  "또",
  "두",
  "온",
  "주",
  "못",
  "다",
]);

/** 이보다 짧은 구절은 마지막 두 어절을 묶지 않습니다. */
const MIN_WORDS_FOR_TAIL = 4;

/** 어절 번호를 줄바꿈 없이 붙어 다닐 묶음으로 나눕니다. */
export function groupWords(words: string[]): number[][] {
  const groups: number[][] = [];
  words.forEach((_, index) => {
    const isTail =
      index === words.length - 1 && words.length >= MIN_WORDS_FOR_TAIL;
    if (index > 0 && (isTail || BINDS_TO_NEXT.has(words[index - 1]))) {
      groups[groups.length - 1].push(index);
    } else {
      groups.push([index]);
    }
  });
  return groups;
}
