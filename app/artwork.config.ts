/**
 * 가장 자주 수정하게 될 파일입니다.
 *
 * - 말씀을 바꾸려면 VERSES만 편집하세요.
 * - 기본 반응 시간을 바꾸려면 DEFAULT_SETTINGS를 편집하세요.
 * - 색상, 글꼴, 배치는 app/globals.css의 "작품 디자인" 구역에 있습니다.
 */

export type Verse = {
  id: string;
  text: string;
  reference: string;
};

export type ArtworkSettings = {
  warmupSeconds: number;
  requiredPresenceSeconds: number;
  transitionSeconds: number;
  cooldownSeconds: number;
  absenceGraceSeconds: number;
  absenceDecayRate: number;
  detectionConfidence: number;
  minimumPersonArea: number;
  detectionIntervalMs: number;
};

export const VERSES: Verse[] = [
  {
    id: "example-1",
    text: "예시 말씀 구절 1",
    reference: "말씀 1:1",
  },
  {
    id: "example-2",
    text: "예시 말씀 구절 2",
    reference: "말씀 2:2",
  },
  {
    id: "example-3",
    text: "예시 말씀 구절 3",
    reference: "말씀 3:3",
  },
  {
    id: "example-4",
    text: "예시 말씀 구절 4",
    reference: "말씀 4:4",
  },
  {
    id: "example-5",
    text: "예시 말씀 구절 5",
    reference: "말씀 5:5",
  },
];

export const DEFAULT_SETTINGS: ArtworkSettings = {
  // 사람이 연속으로 감지되어야 "머무름"으로 인정하는 시간
  warmupSeconds: 2,
  // 한 구절을 바꾸기 위해 누적되어야 하는 머무름
  requiredPresenceSeconds: 12,
  // 두 구절이 서로 스며들며 바뀌는 시간
  transitionSeconds: 8,
  // 전환이 끝난 뒤 다시 반응하기 전까지 쉬는 시간
  cooldownSeconds: 30,
  // 순간적인 감지 누락을 무시하는 시간
  absenceGraceSeconds: 1.5,
  // 사람이 떠난 뒤 누적값이 줄어드는 속도(1이면 실시간, 0이면 유지)
  absenceDecayRate: 0.08,
  // AI가 사람이라고 판단해야 하는 최소 확률
  detectionConfidence: 0.48,
  // 화면 전체 대비 사람 박스의 최소 면적(너무 먼 사람 무시)
  minimumPersonArea: 0.018,
  // 사람 인식 주기. 낮을수록 빠르지만 노트북 부하가 커집니다.
  detectionIntervalMs: 280,
};

export const ARTWORK_META = {
  title: "MOMENT",
  subtitle: "머무름이 말씀을 변화시키는 설치 작업",
  storageKey: "moment-artwork-settings-v1",
  channelName: "moment-artwork-display-v1",
};
