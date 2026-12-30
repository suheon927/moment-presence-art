import { resolvePresence } from "./background-monitor.ts";
import type { PersonBox } from "./person-detector";
import type { PersonTrack } from "./person-tracker";
import type { Audience } from "./presence-engine";

/**
 * "한 사람당 말씀 하나"를 지키는 곳입니다.
 *
 * 화면 전체에 사람이 있는지가 아니라, 추적 중인 한 사람 한 사람이 이미
 * 말씀을 받았는지를 기억합니다. 받은 사람이 계속 서 있어도 머무름은 더
 * 쌓이지 않고, 옆에 새로 선 사람은 자기 차례를 그대로 받습니다.
 *
 * 얼굴이나 옷차림은 보지 않습니다. 쓰는 것은 상자의 위치와 시간뿐이고,
 * 사람이 떠나면 기록도 지웁니다. 그래서 떠났다가 다시 온 사람은 새
 * 관객으로 봅니다.
 *
 * AI가 서 있는 사람을 몇 초 놓치면 추적 번호가 새로 붙습니다. 그때는
 * "제자리에서 사라졌다가 제자리에서 다시 나타났는가"로 이어 봅니다.
 * 걸어 나간 사람은 움직이다 사라지고, 새로 온 사람은 다른 자리에서
 * 나타나 걸어 들어오므로 이 조건에 걸리지 않습니다.
 */

export type Visitor = {
  /** 이어 붙은 추적 번호. 지금 보이지 않으면 null */
  trackId: number | null;
  /** 이 사람을 가리키는 번호. 추적 번호가 바뀌어도 그대로입니다. */
  key: number;
  /** 한 번이라도 머무름으로 인정되어 관객으로 센 사람인지 */
  known: boolean;
  /** 받은 말씀 수 */
  received: number;
  /** 다음 말씀을 위해 머문 시간 */
  dwellMs: number;
  settled: boolean;
  lastSeenAt: number;
  firstBox: PersonBox;
  box: PersonBox;
  /** 최근 자리. 걸어 나가다 사라졌는지 가릴 때 씁니다. */
  trail: { at: number; box: PersonBox }[];
};

export type TurnsState = {
  visitors: Visitor[];
  nextKey: number;
  updatedAt: number | null;
  /** 마지막 말씀을 받은 사람들 */
  readerKeys: number[];
};

/** 제자리에서 사라진 사람을 기억하는 시간 */
const MEMORY_MS = 10_000;
/** 배경 차분이 그 자리에 누가 있다고 말하는 동안 기억하는 시간 */
const OCCUPIED_MEMORY_MS = 60_000;
/** 걸어 나갔는지 보려고 되돌아보는 시간 */
const TRAIL_MS = 1_200;
/** 같은 자리로 볼 어긋남. 상자 크기의 절반까지, 다만 화면의 이 비율까지 */
const SAME_PLACE_LIMIT = 0.12;

export function createTurnsState(): TurnsState {
  return { visitors: [], nextKey: 1, updatedAt: null, readerKeys: [] };
}

/**
 * 두 상자가 같은 자리인지 봅니다. 마주 보는 두 변이 **함께** 옮겨 갔을
 * 때만 움직인 것으로 칩니다. 앞사람에게 가려 상자가 줄어들면 한쪽 변만
 * 움직이므로, 가만히 서 있는 사람을 옮겨 간 것으로 잘못 보지 않습니다.
 */
export function isSamePlace(a: PersonBox, b: PersonBox): boolean {
  const shift = (startA: number, sizeA: number, startB: number, sizeB: number) =>
    Math.min(
      Math.abs(startA - startB),
      Math.abs(startA + sizeA - startB - sizeB),
    );
  const allow = (sizeA: number, sizeB: number) =>
    Math.min(SAME_PLACE_LIMIT, Math.max(sizeA, sizeB) / 2);

  return (
    shift(a.x, a.width, b.x, b.width) <= allow(a.width, b.width) &&
    shift(a.y, a.height, b.y, b.height) <= allow(a.height, b.height)
  );
}

const gapBetween = (a: PersonBox, b: PersonBox) =>
  Math.hypot(
    a.x + a.width / 2 - b.x - b.width / 2,
    a.y + a.height / 2 - b.y - b.height / 2,
  );

/** 추적 결과 한 번을 반영합니다. now는 밀리초 시각입니다. */
export function advanceTurns(
  previous: TurnsState,
  tracks: PersonTrack[],
  occupied: boolean,
  now: number,
): TurnsState {
  const elapsed =
    previous.updatedAt === null
      ? 0
      : Math.min(1000, Math.max(0, now - previous.updatedAt));
  const byId = new Map(tracks.map((track) => [track.id, track]));
  const memoryMs = occupied ? OCCUPIED_MEMORY_MS : MEMORY_MS;

  let nextKey = previous.nextKey;
  const live: Visitor[] = [];
  const missing: Visitor[] = [];

  for (const visitor of previous.visitors) {
    const track =
      visitor.trackId === null ? undefined : byId.get(visitor.trackId);

    if (track) {
      byId.delete(track.id);
      const seen = track.misses === 0;
      const settled = track.confirmed && track.settled;
      live.push({
        ...visitor,
        box: track.box,
        settled,
        dwellMs: visitor.dwellMs + (settled && visitor.settled ? elapsed : 0),
        lastSeenAt: seen ? now : visitor.lastSeenAt,
        trail: seen
          ? [
              ...visitor.trail.filter(({ at }) => now - at <= TRAIL_MS),
              { at: now, box: track.box },
            ]
          : visitor.trail,
      });
      continue;
    }

    // 관객으로 센 적 없는 사람과 걸어 나간 사람은 기억하지 않습니다.
    if (!visitor.known) continue;
    if (
      visitor.trackId !== null &&
      !isSamePlace(visitor.trail[0].box, visitor.box)
    ) {
      continue;
    }
    if (now - visitor.lastSeenAt > memoryMs) continue;
    missing.push({ ...visitor, trackId: null, settled: false });
  }

  for (const track of byId.values()) {
    live.push({
      trackId: track.id,
      key: nextKey++,
      known: false,
      received: 0,
      dwellMs: 0,
      settled: track.confirmed && track.settled,
      lastSeenAt: now,
      firstBox: track.box,
      box: track.box,
      trail: [{ at: now, box: track.box }],
    });
  }

  // 머무름으로 처음 인정되는 순간, 조금 전 이 자리에서 사라진 사람인지
  // 확인합니다. 처음 나타난 자리도 함께 봐야, 걸어 들어와 앞사람이 섰던
  // 자리에 선 새 관객을 앞사람으로 착각하지 않습니다.
  const visitors = live.map((visitor) => {
    if (visitor.known || !visitor.settled) return visitor;

    let match = -1;
    missing.forEach((candidate, index) => {
      if (
        !isSamePlace(candidate.box, visitor.firstBox) ||
        !isSamePlace(candidate.box, visitor.box)
      ) {
        return;
      }
      if (
        match < 0 ||
        gapBetween(candidate.box, visitor.box) <
          gapBetween(missing[match].box, visitor.box)
      ) {
        match = index;
      }
    });
    if (match < 0) return { ...visitor, known: true };

    const [same] = missing.splice(match, 1);
    return {
      ...visitor,
      known: true,
      key: same.key,
      received: same.received,
      dwellMs: same.dwellMs,
    };
  });

  return {
    visitors: [...visitors, ...missing],
    nextKey,
    updatedAt: now,
    readerKeys: previous.readerKeys,
  };
}

/** 이 사람이 받을 말씀이 남아 있는지. 상한이 0이면 제한하지 않습니다. */
const isWaiting = (visitor: Visitor, limit: number) =>
  limit <= 0 || visitor.received < limit;

/** 한자리에 머무르고 있고 아직 말씀을 받지 않은 사람 수 */
export function countWaiting(state: TurnsState, limit: number): number {
  return state.visitors.filter(
    (visitor) =>
      visitor.trackId !== null &&
      visitor.known &&
      visitor.settled &&
      isWaiting(visitor, limit),
  ).length;
}

/** 말씀을 이미 받은 사람인지. 운영자 화면의 상자에 표시합니다. */
export function isServedTrack(
  state: TurnsState,
  trackId: number,
  limit: number,
): boolean {
  return state.visitors.some(
    (visitor) => visitor.trackId === trackId && !isWaiting(visitor, limit),
  );
}

export function readAudience(
  state: TurnsState,
  limit: number,
  occupied: boolean,
  graceMs: number,
): Audience {
  const now = state.updatedAt ?? 0;
  const here = state.visitors.filter(
    (visitor) =>
      visitor.trackId !== null ||
      occupied ||
      now - visitor.lastSeenAt <= Math.max(0, graceMs),
  );
  return {
    servedPresent: here.some((visitor) => !isWaiting(visitor, limit)),
    readerLeft:
      state.readerKeys.length > 0 &&
      !here.some((visitor) => state.readerKeys.includes(visitor.key)),
  };
}

/**
 * 인식 한 번을 반영하고, 아직 말씀을 받지 않은 사람이 머무르고 있는지
 * 정합니다.
 *
 * 배경 차분은 자리에 무언가 있다는 것만 알고 누구인지는 모릅니다. 이미
 * 받은 사람이 함께 있으면 그 사람 때문에 켜진 것일 수 있으므로, 그때는
 * 머무름을 유지하는 근거로 쓰지 않습니다.
 */
export function observeVisitors(
  previous: TurnsState,
  previousHeld: boolean,
  tracks: PersonTrack[],
  occupied: boolean,
  now: number,
  limit: number,
  graceMs: number,
) {
  const turns = advanceTurns(previous, tracks, occupied, now);
  const audience = readAudience(turns, limit, occupied, graceMs);
  const { present, held } = resolvePresence(
    previousHeld,
    countWaiting(turns, limit),
    occupied && !audience.servedPresent,
  );
  return { turns, audience, present, held };
}

/**
 * 머무름이 다 차서 말씀이 바뀌었을 때, 누가 그 말씀을 받았는지 적습니다.
 *
 * 함께 머문 일행은 같은 말씀을 함께 받은 것으로 봅니다. 바뀌기 직전에
 * 막 도착한 사람(필요한 머무름의 절반을 못 채운 사람)은 넣지 않으므로
 * 자기 차례를 따로 받습니다.
 */
export function giveVerse(
  state: TurnsState,
  limit: number,
  requiredPresenceMs: number,
): TurnsState {
  const waiting = state.visitors.filter(
    (visitor) => visitor.known && isWaiting(visitor, limit),
  );
  const visible = waiting.filter(
    (visitor) => visitor.trackId !== null && visitor.settled,
  );
  // AI가 놓쳐 배경 차분으로만 유지되던 사람이 받는 경우도 있습니다.
  const candidates = visible.length > 0 ? visible : waiting;
  const longest = Math.max(0, ...candidates.map(({ dwellMs }) => dwellMs));
  const enough = Math.min(longest, requiredPresenceMs / 2);
  const readers = new Set(
    candidates
      .filter(({ dwellMs }) => dwellMs >= enough)
      .map(({ key }) => key),
  );

  return {
    ...state,
    readerKeys: [...readers],
    visitors: state.visitors.map((visitor) =>
      readers.has(visitor.key)
        ? { ...visitor, received: visitor.received + 1, dwellMs: 0 }
        : visitor,
    ),
  };
}
