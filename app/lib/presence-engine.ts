export type PresencePhase =
  | "idle"
  | "warming"
  | "gathering"
  | "transitioning"
  | "cooldown";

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
  verseIndex: number;
  previousVerseIndex: number;
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export function createPresenceEngine(
  initialVerseIndex = 0,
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
    verseIndex: initialVerseIndex,
    previousVerseIndex: initialVerseIndex,
  };
}

export function advancePresenceEngine(
  previous: PresenceEngineState,
  rawPresent: boolean,
  deltaMs: number,
  timing: PresenceTiming,
  verseCount: number,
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
    next.cooldownRemainingMs = Math.max(
      0,
      previous.cooldownRemainingMs - dt,
    );
    next.chargeMs = 0;

    if (next.cooldownRemainingMs === 0) {
      next.phase = next.confirmedPresent
        ? "gathering"
        : rawPresent
          ? "warming"
          : "idle";
    }
    return next;
  }

  const justConfirmed = !wasConfirmed && next.confirmedPresent;

  if (next.confirmedPresent) {
    next.phase = "gathering";
    // 확인을 마친 바로 그 프레임부터 누적하면 준비 시간이 누적 시간에
    // 포함되므로, 다음 프레임부터 시간을 쌓습니다.
    if (!justConfirmed) {
      next.chargeMs = Math.min(
        Math.max(1, timing.requiredPresenceMs),
        previous.chargeMs + dt,
      );
    }
  } else if (rawPresent) {
    next.phase = "warming";
  } else {
    next.phase = "idle";
    if (next.absenceRunMs >= Math.max(0, timing.absenceGraceMs)) {
      next.chargeMs = Math.max(
        0,
        previous.chargeMs - dt * clamp(timing.absenceDecayRate, 0, 1),
      );
    }
  }

  if (next.chargeMs >= Math.max(1, timing.requiredPresenceMs)) {
    return forceNextVerse(next, verseCount);
  }

  return next;
}

export function forceNextVerse(
  previous: PresenceEngineState,
  verseCount: number,
): PresenceEngineState {
  const safeVerseCount = Math.max(1, Math.floor(verseCount));
  return {
    ...previous,
    phase: "transitioning",
    previousVerseIndex: previous.verseIndex,
    verseIndex: (previous.verseIndex + 1) % safeVerseCount,
    transitionElapsedMs: 0,
    cooldownRemainingMs: 0,
  };
}

export function getChargeProgress(
  state: PresenceEngineState,
  timing: PresenceTiming,
) {
  return clamp(state.chargeMs / Math.max(1, timing.requiredPresenceMs), 0, 1);
}

export function getTransitionProgress(
  state: PresenceEngineState,
  timing: PresenceTiming,
) {
  if (state.phase !== "transitioning") return 1;
  return clamp(state.transitionElapsedMs / Math.max(1, timing.transitionMs), 0, 1);
}
