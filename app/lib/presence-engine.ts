export type PresencePhase =
  | "idle"
  | "warming"
  | "gathering"
  | "transitioning"
  | "cooldown"
  /**
   * 앞에 있는 사람이 모두 자기 말씀을 받은 상태입니다. 아직 받지 않은
   * 사람이 와서 머무르면 곧바로 다시 반응합니다.
   */
  | "resting";

/** 엔진이 알아야 하는 관객 상황 */
export type Audience = {
  /** 이미 말씀을 받은 사람이 아직 앞에 있는지 */
  servedPresent: boolean;
  /** 마지막 말씀을 받은 사람이 모두 떠났는지 */
  readerLeft: boolean;
};

export const EMPTY_AUDIENCE: Audience = {
  servedPresent: false,
  readerLeft: false,
};

export type PresenceTiming = {
  warmupMs: number;
  requiredPresenceMs: number;
  transitionMs: number;
  cooldownMs: number;
  absenceGraceMs: number;
  absenceDecayRate: number;
};

export type PresenceEngineState = {
  phase: PresencePhase;
  rawPresent: boolean;
  confirmedPresent: boolean;
  presenceRunMs: number;
  absenceRunMs: number;
  chargeMs: number;
  transitionElapsedMs: number;
  cooldownRemainingMs: number;
  /**
   * 재생 순서상 몇 번째인지입니다. 실제 구절은 app/lib/verse-order.ts의
   * 순서 배열이 결정하므로, 이 값 자체는 구절 번호가 아닙니다.
   */
  orderIndex: number;
  previousOrderIndex: number;
  /**
   * 머무름이 다 차서 바뀐 횟수입니다. 운영자가 손으로 넘긴 것은 세지
   * 않습니다. 이 값이 늘면 누가 말씀을 받았는지 적습니다.
   */
  versesFromPresence: number;
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export function createPresenceEngine(
  initialOrderIndex = 0,
): PresenceEngineState {
  return {
    phase: "idle",
    rawPresent: false,
    confirmedPresent: false,
    presenceRunMs: 0,
    absenceRunMs: 0,
    chargeMs: 0,
    transitionElapsedMs: 0,
    cooldownRemainingMs: 0,
    orderIndex: initialOrderIndex,
    previousOrderIndex: initialOrderIndex,
    versesFromPresence: 0,
  };
}

/**
 * rawPresent는 "아직 말씀을 받지 않은 사람이 머무르고 있는가"입니다. 이미
 * 받은 사람만 있으면 false이고, 그 사실은 audience로 따로 받습니다.
 */
export function advancePresenceEngine(
  previous: PresenceEngineState,
  rawPresent: boolean,
  deltaMs: number,
  timing: PresenceTiming,
  orderLength: number,
  audience: Audience = EMPTY_AUDIENCE,
): PresenceEngineState {
  const dt = clamp(Number.isFinite(deltaMs) ? deltaMs : 0, 0, 1000);
  const next = { ...previous, rawPresent };
  const wasConfirmed = previous.confirmedPresent;

  if (rawPresent) {
    next.presenceRunMs = previous.presenceRunMs + dt;
    next.absenceRunMs = 0;
    if (next.presenceRunMs >= Math.max(0, timing.warmupMs)) {
      next.confirmedPresent = true;
    }
  } else {
    next.presenceRunMs = 0;
    next.absenceRunMs = previous.absenceRunMs + dt;
    if (next.absenceRunMs >= Math.max(0, timing.absenceGraceMs)) {
      next.confirmedPresent = false;
    }
  }

  if (previous.phase === "transitioning") {
    next.transitionElapsedMs = Math.min(
      Math.max(1, timing.transitionMs),
      previous.transitionElapsedMs + dt,
    );

    if (next.transitionElapsedMs >= Math.max(1, timing.transitionMs)) {
      next.phase = "cooldown";
      next.chargeMs = 0;
      next.cooldownRemainingMs = Math.max(0, timing.cooldownMs);
    }
    return next;
  }

  if (previous.phase === "cooldown") {
    // 쉬는 시간은 말씀을 받은 사람이 읽는 시간입니다. 그 사람이 떠났으면
    // 다음 사람을 기다리게 할 이유가 없으므로 바로 끝냅니다.
    next.cooldownRemainingMs = audience.readerLeft
      ? 0
      : Math.max(0, previous.cooldownRemainingMs - dt);
    next.chargeMs = 0;

    if (next.cooldownRemainingMs === 0) {
      next.phase = next.confirmedPresent
        ? "gathering"
        : rawPresent
          ? "warming"
          : audience.servedPresent
            ? "resting"
            : "idle";
    }
    return next;
  }

  const justConfirmed = !wasConfirmed && next.confirmedPresent;

  if (next.confirmedPresent) {
    next.phase = "gathering";
    // 확인을 마친 바로 그 프레임부터 누적하면 준비 시간이 누적 시간에
    // 포함되므로, 다음 프레임부터 시간을 쌓습니다.
    //
    // 실제로 보이는 동안에만 쌓습니다. absenceGrace는 순간적인 인식
    // 누락에도 "머무르고 있다"는 판단을 유지하기 위한 장치이지, 사람이
    // 없는 시간을 적립해 주는 장치가 아닙니다. 이 구분이 없으면 카메라
    // 앞을 짧게 드나드는 것만으로 말씀을 넘길 수 있습니다.
    if (!justConfirmed && rawPresent) {
      next.chargeMs = Math.min(
        Math.max(1, timing.requiredPresenceMs),
        previous.chargeMs + dt,
      );
    }
  } else if (rawPresent) {
    next.phase = "warming";
  } else {
    next.phase = audience.servedPresent ? "resting" : "idle";
    if (next.absenceRunMs >= Math.max(0, timing.absenceGraceMs)) {
      next.chargeMs = Math.max(
        0,
        previous.chargeMs - dt * clamp(timing.absenceDecayRate, 0, 1),
      );
    }
  }

  if (next.chargeMs >= Math.max(1, timing.requiredPresenceMs)) {
    return {
      ...forceNextVerse(next, orderLength),
      versesFromPresence: previous.versesFromPresence + 1,
    };
  }

  return next;
}

export function forceNextVerse(
  previous: PresenceEngineState,
  orderLength: number,
): PresenceEngineState {
  const safeLength = Math.max(1, Math.floor(orderLength));
  return {
    ...previous,
    phase: "transitioning",
    previousOrderIndex: previous.orderIndex,
    orderIndex: (previous.orderIndex + 1) % safeLength,
    transitionElapsedMs: 0,
    cooldownRemainingMs: 0,
  };
}

const PHASES: PresencePhase[] = [
  "idle",
  "warming",
  "gathering",
  "transitioning",
  "cooldown",
  "resting",
];

const NUMERIC_FIELDS = [
  "presenceRunMs",
  "absenceRunMs",
  "chargeMs",
  "transitionElapsedMs",
  "cooldownRemainingMs",
  "orderIndex",
  "previousOrderIndex",
  "versesFromPresence",
] as const;

/**
 * 다른 창에서 받은 상태가 지금 코드와 같은 형식인지 확인합니다.
 *
 * 작품을 업데이트한 뒤 운영자 창만 새로 고치면 두 창의 형식이 어긋날 수
 * 있습니다. 그때 값을 그대로 쓰면 화면에 NaN이 뜨므로, 형식이 다른
 * 메시지는 아예 받지 않습니다.
 */
export function isPresenceEngineState(
  value: unknown,
): value is PresenceEngineState {
  if (typeof value !== "object" || value === null) return false;
  const state = value as Record<string, unknown>;

  if (!PHASES.includes(state.phase as PresencePhase)) return false;
  if (typeof state.rawPresent !== "boolean") return false;
  if (typeof state.confirmedPresent !== "boolean") return false;

  return NUMERIC_FIELDS.every(
    (field) =>
      typeof state[field] === "number" && Number.isFinite(state[field]),
  );
}

export function getChargeProgress(
  state: PresenceEngineState,
  timing: PresenceTiming,
) {
  return clamp(state.chargeMs / Math.max(1, timing.requiredPresenceMs), 0, 1);
}
