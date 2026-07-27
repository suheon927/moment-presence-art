/**
 * 뚝뚝 끊기는 값을 부드럽게 따라가게 만듭니다.
 *
 * 머무름 게이지가 대표적인 경우입니다. 값 자체는 0.1초마다 갱신되고,
 * AI가 사람을 잠깐 놓치면 그마저 멈춥니다. 그 값을 화면에 그대로 그리면
 * 게이지가 계단처럼 움직입니다.
 *
 * CSS transition으로는 이 문제를 풀 수 없습니다. 값이 바뀔 때마다
 * 애니메이션이 처음부터 다시 시작해서, 빨라졌다 느려졌다를 반복하기
 * 때문입니다. 그래서 매 프레임 목표값으로 조금씩 다가가는 방식을 씁니다.
 */

/**
 * current에서 target 쪽으로 dtMs만큼 다가간 값을 돌려줍니다.
 *
 * halfLifeMs는 "남은 거리의 절반을 좁히는 데 걸리는 시간"입니다. 시간을
 * 기준으로 계산하므로 프레임이 밀리거나 화면 주사율이 달라져도 움직이는
 * 속도가 같습니다.
 *
 * 목표를 지나치는 일이 없으므로 게이지가 출렁이지 않습니다.
 */
export function approach(
  current: number,
  target: number,
  dtMs: number,
  halfLifeMs: number,
): number {
  if (!Number.isFinite(current) || !Number.isFinite(target)) return target;
  if (!Number.isFinite(dtMs) || dtMs <= 0) return current;
  if (!Number.isFinite(halfLifeMs) || halfLifeMs <= 0) return target;

  const remaining = Math.pow(0.5, dtMs / halfLifeMs);
  const next = target + (current - target) * remaining;

  // 충분히 가까워지면 목표에 붙입니다. 끝없이 미세하게 움직이는 것을
  // 막아 화면 갱신도 멈춥니다.
  return Math.abs(target - next) < 1e-4 ? target : next;
}
