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
  /** 연속으로 놓친 프레임 수 */
  misses: number;
  /** hits가 기준을 넘어 사람으로 확정되었는지 */
  confirmed: boolean;
};

export type TrackerState = {
  tracks: PersonTrack[];
  nextId: number;
};

export type TrackerConfig = {
  /** 새 대상을 추적 목록에 올릴 최소 확률 */
  entryConfidence: number;
  /** 이미 추적 중인 대상을 유지할 최소 확률(진입보다 낮게 두어 깜빡임 방지) */
  holdConfidence: number;
  /** 화면 대비 최소 면적 */
  minimumArea: number;
  /** 가로세로 비율 허용 범위. 지나치게 납작하거나 긴 것은 사물로 봅니다. */
  minAspectRatio: number;
  maxAspectRatio: number;
  /** 사람으로 확정하기까지 필요한 감지 프레임 수 */
  confirmHits: number;
  /** 이만큼 연속으로 놓치면 추적을 포기합니다 */
  maxMisses: number;
  /** 같은 대상으로 볼 최소 겹침(IoU) */
  matchIou: number;
};

/**
 * 사람의 가로세로 비율 허용 범위입니다. 천장에서 내려다보면 사람은 대략
 * 정사각형에 가깝게 보입니다. 길게 늘어진 그림자나 바닥에 놓인 가구는
 * 이 범위를 벗어나므로 배제됩니다.
 */
export const DEFAULT_TRACKER_SHAPE = {
  minAspectRatio: 0.25,
  maxAspectRatio: 4,
} as const;

/** 운영 설정을 추적기 설정으로 바꿉니다. */
export function toTrackerConfig(settings: ArtworkSettings): TrackerConfig {
  return {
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
    matchIou: 0.2,
  };
}

export function createTrackerState(): TrackerState {
  return { tracks: [], nextId: 1 };
}

const area = (box: PersonBox) => Math.max(0, box.width) * Math.max(0, box.height);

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

/** 사람일 수 없는 모양과 크기를 먼저 걸러냅니다. */
function hasPersonShape(box: PersonBox, config: TrackerConfig): boolean {
  if (area(box) < config.minimumArea) return false;
  if (box.height <= 0) return false;
  const ratio = box.width / box.height;
  return ratio >= config.minAspectRatio && ratio <= config.maxAspectRatio;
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
  const candidates = detections.filter(
    (box) =>
      Number.isFinite(box.score) &&
      box.score >= config.holdConfidence &&
      hasPersonShape(box, config),
  );

  const claimed = new Set<number>();
  const tracks: PersonTrack[] = [];

  // 1) 기존 추적 대상을 가장 많이 겹치는 감지 결과와 이어 붙입니다.
  for (const track of previous.tracks) {
    let bestIndex = -1;
    let bestIou = config.matchIou;

    candidates.forEach((box, index) => {
      if (claimed.has(index)) return;
      const iou = intersectionOverUnion(track.box, box);
      if (iou >= bestIou) {
        bestIou = iou;
        bestIndex = index;
      }
    });

    if (bestIndex >= 0) {
      claimed.add(bestIndex);
      const hits = track.hits + 1;
      tracks.push({
        id: track.id,
        box: candidates[bestIndex],
        hits,
        misses: 0,
        confirmed: track.confirmed || hits >= Math.max(1, config.confirmHits),
      });
      continue;
    }

    const misses = track.misses + 1;
    if (misses <= Math.max(0, config.maxMisses)) {
      tracks.push({ ...track, misses });
    }
  }

  // 2) 남은 감지 결과는 새 대상으로 등록합니다. 아직 확정은 아닙니다.
  let nextId = previous.nextId;
  candidates.forEach((box, index) => {
    if (claimed.has(index)) return;
    if (box.score < config.entryConfidence) return;
    tracks.push({
      id: nextId++,
      box,
      hits: 1,
      misses: 0,
      confirmed: Math.max(1, config.confirmHits) <= 1,
    });
  });

  return { tracks, nextId };
}

/** 화면에 표시하고 머무름 계산에 쓸, 확정된 사람들입니다. */
export function getConfirmedPeople(state: TrackerState): PersonBox[] {
  return state.tracks
    .filter((track) => track.confirmed)
    .map((track) => track.box);
}

/** 추적 중이지만 아직 확정되지 않은 대상 수. 운영 화면에서 참고용입니다. */
export function countPendingTracks(state: TrackerState): number {
  return state.tracks.filter((track) => !track.confirmed).length;
}
