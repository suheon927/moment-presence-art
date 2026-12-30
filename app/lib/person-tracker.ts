import type { ArtworkSettings } from "../artwork.config";
import type { PersonBox } from "./person-detector";

/**
 * 천장에서 내려찍는 카메라는 오탐이 잦습니다. 지나가는 그림자, 흔들리는
 * 사물, 조명 변화가 한두 프레임 사람으로 잡히면 말씀이 엉뚱하게
 * 바뀝니다.
 *
 * 그래서 한 프레임의 판단을 그대로 쓰지 않고, 같은 자리에서 반복해서
 * 보이는 대상만 "사람"으로 확정합니다. 확정된 뒤에는 몇 프레임 놓쳐도
 * 유지하므로, 사람이 겹쳐 서거나 잠깐 가려져도 끊기지 않습니다.
 */

export type PersonTrack = {
  id: number;
  box: PersonBox;
  /** 이 대상이 보인 총 프레임 수 */
  hits: number;
  /** 연속으로 놓친 프레임 수(정해 둔 인식 주기로 환산) */
  misses: number;
  /** hits가 기준을 넘어 사람으로 확정되었는지 */
  confirmed: boolean;
  /** 지난 프레임에서 본 중심 위치 */
  lastCenter: { x: number; y: number };
  /**
   * 최근 움직임의 빠르기입니다(정해 둔 인식 주기 한 번에 움직인 거리를
   * 완만하게 평균낸 값).
   * 고정된 기준점과의 거리가 아니라 "지금 움직이고 있는가"를 보기 때문에,
   * 사람이 제자리에서 몸을 움직이거나 조금씩 자리를 옮겨도 머무름이
   * 끊기지 않습니다.
   */
  driftSpeed: number;
  /**
   * 느리게 움직이는 상태로 연속해서 보인 프레임 수입니다(정해 둔 인식
   * 주기로 환산). 한 프레임이라도
   * 놓치면 0으로 돌아갑니다. 카메라 앞을 드나드는 사람이 같은 자리로
   * 돌아와도 머무름이 이어지지 않게 하는 장치입니다.
   */
  settleRun: number;
  /**
   * 충분한 시간 동안 좁은 범위에 머물렀는지입니다.
   *
   * 카메라 앞을 뛰어다니거나 계속 지나다니는 사람은 확정(confirmed)은
   * 되지만 정착(settled)은 되지 않습니다. 이 작품이 세는 것은 "머무름"
   * 이므로, 말씀을 넘기는 판단에는 정착한 사람만 씁니다.
   */
  settled: boolean;
};

/**
 * 왜 사람으로 인정되지 않았는지 알려주는 값입니다. 인식이 안 될 때
 * 무엇을 조절해야 하는지 운영자가 바로 알 수 있게 합니다.
 */
export type TrackerDiagnostics = {
  /** 모델이 person으로 내놓은 개수(필터 전) */
  rawCount: number;
  /** 그중 가장 높은 확률. 모델이 아무것도 못 찾으면 0 */
  bestScore: number;
  /** 확률이 낮아 버려진 개수 */
  rejectedByScore: number;
  /** 너무 작아서 버려진 개수 */
  rejectedByArea: number;
  /** 너무 커서 버려진 개수(렌즈를 가렸을 때) */
  rejectedByOversize: number;
  /** 모양이 사람 같지 않아 버려진 개수 */
  rejectedByShape: number;
  /** 무시하도록 등록한 자리라서 버려진 개수 */
  rejectedByIgnoreZone: number;
};

export type TrackerState = {
  tracks: PersonTrack[];
  nextId: number;
  diagnostics: TrackerDiagnostics;
};

const EMPTY_DIAGNOSTICS: TrackerDiagnostics = {
  rawCount: 0,
  bestScore: 0,
  rejectedByScore: 0,
  rejectedByArea: 0,
  rejectedByOversize: 0,
  rejectedByShape: 0,
  rejectedByIgnoreZone: 0,
};

export type TrackerConfig = {
  /** 새 대상을 추적 목록에 올릴 최소 확률 */
  entryConfidence: number;
  /** 이미 추적 중인 대상을 유지할 최소 확률(진입보다 낮게 두어 깜빡임 방지) */
  holdConfidence: number;
  /** 화면 대비 최소 면적 */
  minimumArea: number;
  /**
   * 화면 대비 최대 면적. 관객이 렌즈를 손으로 가리거나 카메라에 아주
   * 가까이 붙으면 화면 대부분을 덮는 박스가 사람으로 잡힙니다. 천장에서
   * 내려찍는 화면에서 그런 크기는 사람일 수 없으므로 배제합니다.
   */
  maximumArea: number;
  /**
   * 사람으로 보지 않을 자리들입니다. 전시 시작 전에 비어 있는 공간에서
   * 잡히는 것들(그림자, 가구, 조명 얼룩)을 등록해 두면 그 자리에서
   * 움직이지 않는 대상은 무시합니다.
   */
  ignoreZones: PersonBox[];
  /** 가로세로 비율 허용 범위. 지나치게 납작하거나 긴 것은 사물로 봅니다. */
  minAspectRatio: number;
  maxAspectRatio: number;
  /** 사람으로 확정하기까지 필요한 감지 프레임 수 */
  confirmHits: number;
  /** 이만큼 연속으로 놓치면 추적을 포기합니다 */
  maxMisses: number;
  /** 같은 대상으로 볼 최소 겹침(IoU) */
  matchIou: number;
  /** 정착으로 인정하기 위해 살펴보는 프레임 수 */
  settleFrames: number;
  /**
   * 머무름으로 볼 수 있는 최대 이동량(화면 폭 대비 비율). settleFrames
   * 동안 이만큼까지 움직여도 머무르는 것으로 봅니다. 크게 하면 서성거려도
   * 머무름으로 보고, 작게 하면 거의 멈춰 서야 머무름으로 봅니다.
   */
  settleRadius: number;
  /**
   * 겹침이 없어도 같은 사람으로 이어 볼 최대 중심 이동 거리입니다.
   * 사람이 한 걸음 옮겨 박스가 거의 겹치지 않아도 추적이 끊기지 않도록
   * 합니다.
   */
  matchDistance: number;
  /**
   * 이번 프레임이 정해 둔 인식 주기의 몇 배 만에 왔는지입니다. 생략하면 1.
   *
   * 느린 노트북에서는 인식 주기가 자동으로 늘어납니다. 그때도 머무름으로
   * 인정하는 시간과 지나가는 사람을 가르는 빠르기가 그대로이도록, 머무름과
   * 놓침은 횟수가 아니라 이 값만큼 셉니다.
   *
   * confirmHits는 보정하지 않습니다. 시간이 아니라 "몇 번이나 보였는가"를
   * 묻는 값이라, 줄이면 한두 번 스친 오인식이 사람으로 확정됩니다.
   */
  frameScale?: number;
};

/**
 * 한 번 머무름으로 인정한 뒤에는 이 배수만큼 빨라져야 머무름이 풀립니다.
 * 경계에서 붙었다 떨어졌다 하는 것을 막습니다.
 */
const SETTLE_RELEASE_FACTOR = 2.4;

/** 이동 속도를 완만하게 평균내는 정도(0에 가까울수록 둔감) */
const DRIFT_SMOOTHING = 0.45;

/**
 * 인식 시점은 몇 ms씩 흔들립니다. 그 때문에 4.98회가 5회로 인정되지
 * 않아 한 번을 더 기다리는 일을 막는 여유입니다. 주기가 정해 둔 대로면
 * 횟수가 정수라 아무 영향이 없습니다.
 */
const FRAME_TOLERANCE = 0.25;

const scaleOf = (config: TrackerConfig) =>
  Number.isFinite(config.frameScale) ? Math.max(1, config.frameScale ?? 1) : 1;

/**
 * 사람의 가로세로 비율(폭 ÷ 높이) 허용 범위입니다.
 *
 * 카메라 각도에 따라 사람의 모양이 크게 달라지므로 넉넉하게 잡습니다.
 *   똑바로 선 전신  ... 0.20~0.45 (실측: 246×613 = 0.23)
 *   상반신만        ... 0.6~1.2
 *   바로 위에서 내려다봄 ... 0.8~1.5
 *
 * 처음에는 하한을 0.25로 두었다가, 실제 영상에서 **똑바로 선 사람이
 * 이 필터에 걸려 걸러지는 것**을 확인하고 0.15로 낮췄습니다. 이 필터의
 * 목적은 바닥에 길게 늘어진 그림자처럼 사람일 수 없는 모양을 빼는
 * 것이지, 서 있는 사람을 빼는 것이 아닙니다.
 */
export const DEFAULT_TRACKER_SHAPE = {
  minAspectRatio: 0.15,
  maxAspectRatio: 4,
} as const;

/** 운영 설정을 추적기 설정으로 바꿉니다. */
export function toTrackerConfig(
  settings: ArtworkSettings,
  ignoreZones: PersonBox[] = [],
  frameScale = 1,
): TrackerConfig {
  return {
    frameScale,
    ignoreZones,
    maximumArea: settings.maximumPersonArea,
    entryConfidence: settings.detectionConfidence,
    // 유지 기준이 진입 기준보다 높으면 추적이 곧바로 끊기므로 묶어둡니다.
    holdConfidence: Math.min(
      settings.holdConfidence,
      settings.detectionConfidence,
    ),
    minimumArea: settings.minimumPersonArea,
    minAspectRatio: DEFAULT_TRACKER_SHAPE.minAspectRatio,
    maxAspectRatio: DEFAULT_TRACKER_SHAPE.maxAspectRatio,
    confirmHits: settings.confirmHits,
    maxMisses: settings.maxMisses,
    // 겹침 기준을 낮추고, 겹치지 않아도 가까우면 같은 사람으로 봅니다.
    matchIou: 0.12,
    matchDistance: 0.22,
    settleFrames: settings.settleFrames,
    settleRadius: settings.settleRadius,
  };
}

/**
 * 도중에 추적을 새로 시작할 때는 쓰던 번호를 이어서 넘깁니다. 번호가 1로
 * 돌아가면 새로 온 사람이 이미 말씀을 받은 사람의 번호를 물려받습니다.
 */
export function createTrackerState(nextId = 1): TrackerState {
  return { tracks: [], nextId, diagnostics: { ...EMPTY_DIAGNOSTICS } };
}

const area = (box: PersonBox) => Math.max(0, box.width) * Math.max(0, box.height);

const centerOf = (box: PersonBox) => ({
  x: box.x + box.width / 2,
  y: box.y + box.height / 2,
});

const distance = (
  a: { x: number; y: number },
  b: { x: number; y: number },
) => Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);

/**
 * 이 프레임에서 본 위치로 머무름 상태를 갱신합니다.
 *
 * 고정된 기준점에서 얼마나 떨어졌는지가 아니라 **지금 얼마나 빠르게
 * 움직이는지**를 봅니다. 사람은 카메라 앞에서 완전히 멈춰 있을 수
 * 없으므로, 조금씩 자리를 옮기더라도 천천히 움직이는 동안은 계속
 * 머무르는 것으로 인정합니다. 대신 걸어서 지나가는 속도가 되면 풀립니다.
 *
 * 한 번 인정한 뒤에는 더 크게 움직여야 풀리도록 여유를 둡니다.
 */
function advanceSettle(
  previous: Pick<PersonTrack, "lastCenter" | "driftSpeed" | "settleRun" | "settled">,
  box: PersonBox,
  config: TrackerConfig,
) {
  const center = centerOf(box);
  const frames = Math.max(1, Math.floor(config.settleFrames));
  // settleFrames 동안 settleRadius만큼 움직이는 것이 허용 속도입니다.
  const allowedSpeed = Math.max(0, config.settleRadius) / frames;

  const scale = scaleOf(config);
  const step = distance(center, previous.lastCenter) / scale;
  const keep = (1 - DRIFT_SMOOTHING) ** scale;
  const driftSpeed = previous.driftSpeed * keep + step * (1 - keep);

  const limit = previous.settled
    ? allowedSpeed * SETTLE_RELEASE_FACTOR
    : allowedSpeed;
  const slowEnough = driftSpeed <= limit;
  // 처음 본 순간은 1회입니다. 그다음부터는 지난 시간만큼 셉니다.
  const settleRun = !slowEnough
    ? 0
    : previous.settleRun === 0
      ? 1
      : previous.settleRun + scale;

  return {
    lastCenter: center,
    driftSpeed,
    settleRun,
    settled: slowEnough && (previous.settled || settleRun + FRAME_TOLERANCE >= frames),
  };
}

export function intersectionOverUnion(a: PersonBox, b: PersonBox): number {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);

  if (right <= left || bottom <= top) return 0;

  const overlap = (right - left) * (bottom - top);
  const union = area(a) + area(b) - overlap;
  return union <= 0 ? 0 : overlap / union;
}

type RejectReason =
  | "score"
  | "area"
  | "oversize"
  | "shape"
  | "ignoreZone"
  | null;

/** 사람일 수 없는 모양과 크기를 먼저 걸러냅니다. */
function rejectReason(box: PersonBox, config: TrackerConfig): RejectReason {
  if (!Number.isFinite(box.score) || box.score < config.holdConfidence) {
    return "score";
  }
  const size = area(box);
  if (size < config.minimumArea) return "area";
  // 상한이 없거나 잘못된 값이면 크기 제한을 걸지 않습니다.
  if (Number.isFinite(config.maximumArea) && size > config.maximumArea) {
    return "oversize";
  }
  if (box.height <= 0) return "shape";
  const ratio = box.width / box.height;
  if (ratio < config.minAspectRatio || ratio > config.maxAspectRatio) {
    return "shape";
  }
  // 등록해 둔 자리와 많이 겹치면 그 자리의 사물로 봅니다. 사람이 그 앞을
  // 지나가면 박스가 커지거나 어긋나므로 겹침이 떨어져 통과합니다.
  for (const zone of config.ignoreZones ?? []) {
    if (intersectionOverUnion(zone, box) >= 0.55) return "ignoreZone";
  }
  return null;
}

/**
 * 한 프레임의 감지 결과를 추적 상태에 반영합니다. 감지에 실패한
 * 프레임에서도 빈 배열로 호출해야 놓친 횟수가 올라갑니다.
 */
export function advanceTracker(
  previous: TrackerState,
  detections: PersonBox[],
  config: TrackerConfig,
): TrackerState {
  const diagnostics: TrackerDiagnostics = {
    rawCount: detections.length,
    bestScore: detections.reduce(
      (best, box) =>
        Number.isFinite(box.score) && box.score > best ? box.score : best,
      0,
    ),
    rejectedByScore: 0,
    rejectedByArea: 0,
    rejectedByOversize: 0,
    rejectedByShape: 0,
    rejectedByIgnoreZone: 0,
  };

  const candidates: PersonBox[] = [];
  for (const box of detections) {
    const reason = rejectReason(box, config);
    if (reason === null) {
      candidates.push(box);
      continue;
    }
    if (reason === "score") diagnostics.rejectedByScore += 1;
    if (reason === "area") diagnostics.rejectedByArea += 1;
    if (reason === "oversize") diagnostics.rejectedByOversize += 1;
    if (reason === "shape") diagnostics.rejectedByShape += 1;
    if (reason === "ignoreZone") diagnostics.rejectedByIgnoreZone += 1;
  }

  const claimed = new Set<number>();
  const tracks: PersonTrack[] = [];

  // 1) 기존 추적 대상을 이 프레임의 감지 결과와 이어 붙입니다.
  //
  // 겹침(IoU)만 보면 사람이 한 걸음 옮겨 박스가 거의 안 겹칠 때 추적이
  // 끊기고, 확정과 머무름을 처음부터 다시 쌓아야 합니다. 그래서 겹침이
  // 부족하더라도 중심이 가깝고 크기가 비슷하면 같은 사람으로 봅니다.
  //
  // 가장 잘 맞는 짝부터 정합니다. 앞 번호부터 고르게 하면, 나란히 선 두
  // 사람 중 한 명을 놓친 순간 그 번호가 옆 사람에게 옮겨 붙습니다. 그러면
  // 누가 말씀을 받았는지가 뒤바뀝니다.
  const pairs: { track: number; candidate: number; score: number }[] = [];
  previous.tracks.forEach((track, trackIndex) => {
    const trackCenter = centerOf(track.box);
    const trackArea = area(track.box);

    candidates.forEach((box, index) => {
      const iou = intersectionOverUnion(track.box, box);
      if (iou >= config.matchIou) {
        // 겹치는 쪽을 늘 먼저 고릅니다.
        pairs.push({ track: trackIndex, candidate: index, score: 1 + iou });
        return;
      }

      const gap = distance(trackCenter, centerOf(box));
      if (gap > Math.max(0, config.matchDistance)) return;

      // 크기가 비슷해야 같은 사람으로 봅니다. 갑자기 커지거나 작아지면
      // 다른 대상일 가능성이 큽니다.
      const boxArea = area(box);
      const larger = Math.max(trackArea, boxArea);
      const smaller = Math.min(trackArea, boxArea);
      if (larger <= 0 || smaller / larger < 0.45) return;

      // 가까울수록 높은 점수. 겹치는 후보(1 이상)보다는 항상 낮습니다.
      const score = 1 - gap / Math.max(1e-6, config.matchDistance);
      if (score > 0) {
        pairs.push({ track: trackIndex, candidate: index, score });
      }
    });
  });

  const matched = new Map<number, number>();
  for (const pair of pairs.sort((a, b) => b.score - a.score)) {
    if (matched.has(pair.track) || claimed.has(pair.candidate)) continue;
    matched.set(pair.track, pair.candidate);
    claimed.add(pair.candidate);
  }

  previous.tracks.forEach((track, trackIndex) => {
    const bestIndex = matched.get(trackIndex);
    if (bestIndex !== undefined) {
      const hits = track.hits + 1;
      const box = candidates[bestIndex];
      tracks.push({
        id: track.id,
        box,
        hits,
        misses: 0,
        confirmed: track.confirmed || hits >= Math.max(1, config.confirmHits),
        ...advanceSettle(track, box, config),
      });
      return;
    }

    const misses = track.misses + scaleOf(config);
    // 설정이 0이면 곧바로 놓습니다.
    const allowedMisses =
      config.maxMisses > 0 ? config.maxMisses + FRAME_TOLERANCE : 0;
    if (misses <= allowedMisses) {
      // AI는 사람이 그대로 서 있어도 한두 프레임을 놓칩니다. 그때마다
      // 머무름을 풀어버리면 게이지가 툭툭 끊겨 보이고, 실제로도 누적이
      // 멈춥니다. 그래서 이미 머무르고 있던 사람은 maxMisses 안에서는
      // 계속 머무르는 것으로 봅니다.
      //
      // 아직 머무름으로 인정되기 전이라면 연속 횟수를 0으로 되돌립니다.
      // 카메라 앞을 드나드는 사람이 그것만으로 인정받지 못하게 하는
      // 장치는 그대로입니다.
      tracks.push({
        ...track,
        misses,
        settleRun: 0,
        driftSpeed: 0,
      });
    }
  });

  // 2) 남은 감지 결과는 새 대상으로 등록합니다. 아직 확정은 아닙니다.
  let nextId = previous.nextId;
  candidates.forEach((box, index) => {
    if (claimed.has(index)) return;
    if (box.score < config.entryConfidence) return;
    const center = centerOf(box);
    tracks.push({
      id: nextId++,
      box,
      hits: 1,
      misses: 0,
      confirmed: Math.max(1, config.confirmHits) <= 1,
      ...advanceSettle(
        { lastCenter: center, driftSpeed: 0, settleRun: 0, settled: false },
        box,
        config,
      ),
    });
  });

  return { tracks, nextId, diagnostics };
}

/** 사람으로 확정된 대상들. 운영 화면에 박스로 표시합니다. */
export function getConfirmedPeople(state: TrackerState): PersonBox[] {
  return state.tracks
    .filter((track) => track.confirmed)
    .map((track) => track.box);
}

/**
 * 확정된 데다 한자리에 머무르고 있는 사람들. 말씀을 넘길지 판단하는
 * 기준은 이쪽입니다. 지나가거나 뛰어다니는 사람은 여기 포함되지 않습니다.
 */
export function getSettledPeople(state: TrackerState): PersonBox[] {
  return state.tracks
    .filter((track) => track.confirmed && track.settled)
    .map((track) => track.box);
}

/** 추적 중이지만 아직 확정되지 않은 대상 수. 운영 화면에서 참고용입니다. */
export function countPendingTracks(state: TrackerState): number {
  return state.tracks.filter((track) => !track.confirmed).length;
}

/** 확정됐지만 아직 머무르지 않는(지나가는 중인) 사람 수. */
export function countMovingTracks(state: TrackerState): number {
  return state.tracks.filter((track) => track.confirmed && !track.settled)
    .length;
}
