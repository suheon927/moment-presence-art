/**
 * 사람 인식 한 번에 몇 밀리초가 걸리는지 재고, 그 값이 지금 설정에서
 * 감당 가능한지 판단합니다.
 *
 * 이걸 재지 않으면 알 수 없는 것이 있습니다. 전시용 노트북이 설정한
 * 인식 주기를 실제로 지키고 있는지입니다. 추론이 주기보다 오래 걸리면
 * 프레임이 밀리고, 여러 프레임을 겹쳐 보는 이 작품의 판단 근거가 그만큼
 * 얇아집니다. 화면에는 "가끔 못 알아본다"로만 보이기 때문에 원인을
 * 짐작하기 어렵습니다.
 *
 * 더 무거운 모델로 바꿀 수 있는지도 이 숫자로 정합니다.
 */

export type InferenceTiming = {
  /** 가장 최근 한 번 (ms) */
  last: number;
  /** 최근 흐름의 평균 (ms) */
  average: number;
  /** 최근에 가장 오래 걸린 값 (ms) */
  worst: number;
  /** 잰 횟수 */
  samples: number;
};

/**
 * 평균이 새 값을 따라가는 정도. 작을수록 안정적이지만 변화가 늦게
 * 반영됩니다.
 */
const AVERAGE_WEIGHT = 0.12;

/**
 * 최악값은 조금씩 잊습니다. 그러지 않으면 처음 몇 프레임의 준비 비용이
 * 영원히 남아, 지금 상태를 잘못 알려 줍니다.
 */
const WORST_DECAY = 0.995;

export function createInferenceTiming(): InferenceTiming {
  return { last: 0, average: 0, worst: 0, samples: 0 };
}

/** 한 번의 측정을 반영합니다. */
export function recordInference(
  previous: InferenceTiming,
  durationMs: number,
): InferenceTiming {
  if (!Number.isFinite(durationMs) || durationMs < 0) return previous;

  // 첫 측정은 평균을 그 값으로 시작합니다. 0에서 출발하면 한동안 실제보다
  // 빠른 것처럼 보입니다.
  const average =
    previous.samples === 0
      ? durationMs
      : previous.average + (durationMs - previous.average) * AVERAGE_WEIGHT;

  return {
    last: durationMs,
    average,
    worst: Math.max(durationMs, previous.worst * WORST_DECAY),
    samples: previous.samples + 1,
  };
}

export type HeadroomLevel = "unknown" | "roomy" | "fine" | "tight" | "over";

export type HeadroomNote = {
  level: HeadroomLevel;
  /** 지금 상태 한 줄 */
  title: string;
  /** 무엇을 하면 되는지 */
  action: string;
};

/**
 * 평균 추론 시간을 설정한 인식 주기와 견줍니다.
 *
 * 기준은 비율입니다. 주기가 180ms인데 추론이 170ms 걸린다면 쉬는 시간이
 * 거의 없다는 뜻이고, 다른 일(화면 그리기, 배경 비교)이 끼어들면 곧바로
 * 주기를 넘깁니다.
 */
export function describeHeadroom(
  timing: InferenceTiming,
  intervalMs: number,
): HeadroomNote {
  if (timing.samples < 5) {
    return {
      level: "unknown",
      title: "재는 중",
      action: "몇 초만 기다리면 이 노트북의 처리 여유가 나옵니다.",
    };
  }

  const interval = Math.max(1, intervalMs);
  const ratio = timing.average / interval;

  if (ratio >= 1) {
    return {
      level: "over",
      title: "인식 주기를 못 지키고 있습니다",
      action: `한 번 인식에 평균 ${Math.round(
        timing.average,
      )}ms가 걸려 주기 ${Math.round(
        interval,
      )}ms를 넘습니다. 인식 주기를 ${Math.ceil(
        (timing.average * 1.4) / 10,
      ) * 10}ms 이상으로 올리거나, 다른 프로그램과 브라우저 탭을 닫으세요.`,
    };
  }

  if (ratio >= 0.85) {
    return {
      level: "tight",
      title: "여유가 거의 없습니다",
      action:
        "화면 그리기 같은 다른 일이 겹치면 주기를 넘길 수 있습니다. 인식 주기를 조금 올리는 편이 안전합니다.",
    };
  }

  if (ratio >= 0.5) {
    return {
      level: "fine",
      title: "적당합니다",
      action: "지금 설정으로 안정적으로 돌고 있습니다.",
    };
  }

  return {
    level: "roomy",
    title: "여유가 많습니다",
    action: `주기의 ${Math.round(
      ratio * 100,
    )}%만 쓰고 있습니다. 인식 주기를 줄여 더 자주 보거나, 더 무거운 모델도 감당할 수 있습니다.`,
  };
}
