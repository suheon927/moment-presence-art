import type { PersonBox } from "./person-detector";

/**
 * 카메라 화면에서 **어디를 볼지** 정합니다.
 *
 * 지금까지는 1280×720 전체를 그대로 모델에 넘겼습니다. 그런데 모델의
 * 입력은 448×448이라, 넘기는 순간 화면이 그 크기로 줄어듭니다. 관객이
 * 화면의 일부만 차지한다면 실제로 모델이 보는 사람은 아주 작아집니다.
 *
 * 관객이 서는 구역만 잘라서 넘기면, 같은 448×448 안에서 사람이 차지하는
 * 픽셀이 몇 배로 늘어납니다. 모델을 바꾸지 않고 확률을 올리는 방법이고,
 * 화면 밖 통로를 지나는 사람도 자연스럽게 걸러집니다.
 *
 * 좌표는 모두 화면 비율(0~1)입니다. 잘라낸 화면에서 나온 결과는
 * mapBoxToFrame으로 다시 전체 화면 기준으로 되돌립니다. 그래야 크기·모양
 * 필터와 무시 구역이 지금까지와 같은 의미를 유지합니다.
 */

export type DetectionRegion = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export const FULL_REGION: DetectionRegion = {
  x: 0,
  y: 0,
  width: 1,
  height: 1,
};

/**
 * 너무 좁게 잡으면 사람이 구역을 넘쳐 잘린 몸만 보이고, 오히려 인식이
 * 나빠집니다. 한 변의 최소 크기를 정해 둡니다.
 */
export const MIN_REGION_SIZE = 0.15;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** 저장된 값이나 사용자가 그린 값을 안전한 범위로 정리합니다. */
export function normalizeRegion(value: unknown): DetectionRegion {
  if (!value || typeof value !== "object") return FULL_REGION;

  const raw = value as Partial<Record<keyof DetectionRegion, unknown>>;
  const numbers = (["x", "y", "width", "height"] as const).map((key) => {
    const found = raw[key];
    return typeof found === "number" && Number.isFinite(found) ? found : null;
  });
  if (numbers.some((entry) => entry === null)) return FULL_REGION;

  const [rawX, rawY, rawWidth, rawHeight] = numbers as number[];

  // 먼저 크기를 최소치 이상으로 맞춘 뒤, 화면 밖으로 나가지 않게 밀어
  // 넣습니다. 순서가 반대면 화면 끝에 그린 구역이 최소 크기를 못 갖습니다.
  const width = Math.min(1, Math.max(MIN_REGION_SIZE, rawWidth));
  const height = Math.min(1, Math.max(MIN_REGION_SIZE, rawHeight));
  const x = Math.min(clamp01(rawX), 1 - width);
  const y = Math.min(clamp01(rawY), 1 - height);

  return { x: Math.max(0, x), y: Math.max(0, y), width, height };
}

/** 화면 전체를 보는 상태인지 */
export function isFullRegion(region: DetectionRegion): boolean {
  return (
    region.x <= 0.001 &&
    region.y <= 0.001 &&
    region.width >= 0.999 &&
    region.height >= 0.999
  );
}

/** 끌기 시작점과 끝점으로 구역을 만듭니다. 어느 방향으로 끌어도 됩니다. */
export function regionFromDrag(
  start: { x: number; y: number },
  end: { x: number; y: number },
): DetectionRegion {
  const x = Math.min(clamp01(start.x), clamp01(end.x));
  const y = Math.min(clamp01(start.y), clamp01(end.y));
  return normalizeRegion({
    x,
    y,
    width: Math.abs(clamp01(end.x) - clamp01(start.x)),
    height: Math.abs(clamp01(end.y) - clamp01(start.y)),
  });
}

/** 원본 화면에서 잘라낼 픽셀 사각형 */
export function toSourceRect(
  region: DetectionRegion,
  sourceWidth: number,
  sourceHeight: number,
): { sx: number; sy: number; sw: number; sh: number } {
  const width = Math.max(1, sourceWidth);
  const height = Math.max(1, sourceHeight);
  return {
    sx: Math.round(region.x * width),
    sy: Math.round(region.y * height),
    sw: Math.max(1, Math.round(region.width * width)),
    sh: Math.max(1, Math.round(region.height * height)),
  };
}

/**
 * 잘라낸 화면 기준(0~1)으로 나온 상자를 전체 화면 기준(0~1)으로
 * 되돌립니다.
 */
export function mapBoxToFrame(
  box: PersonBox,
  region: DetectionRegion,
): PersonBox {
  return {
    x: region.x + box.x * region.width,
    y: region.y + box.y * region.height,
    width: box.width * region.width,
    height: box.height * region.height,
    score: box.score,
  };
}

/**
 * 미리보기 상자는 16:9인데 영상은 그렇지 않을 수 있습니다. 그때 위아래나
 * 좌우에 검은 띠가 생깁니다. 아래 두 함수가 그 띠를 계산해, 영상 좌표와
 * 미리보기 좌표를 서로 옮깁니다.
 *
 * 이 계산이 틀리면 사람 상자와 감지 구역이 실제 위치에서 어긋나 보입니다.
 * 눈으로는 "조금 안 맞네" 정도로만 보여서 알아채기 어렵습니다.
 */
export const PREVIEW_ASPECT = 16 / 9;

/** 영상 비율(0~1) 상자를 미리보기 안의 비율 상자로 */
export function frameToPreview(
  box: DetectionRegion,
  videoAspect: number,
  previewAspect: number = PREVIEW_ASPECT,
): DetectionRegion {
  if (videoAspect > previewAspect) {
    // 영상이 더 넓다 → 위아래에 띠
    const scale = previewAspect / videoAspect;
    return {
      x: box.x,
      y: (1 - scale) / 2 + box.y * scale,
      width: box.width,
      height: box.height * scale,
    };
  }

  const scale = videoAspect / previewAspect;
  return {
    x: (1 - scale) / 2 + box.x * scale,
    y: box.y,
    width: box.width * scale,
    height: box.height,
  };
}

/** 미리보기 안에서 누른 자리를 영상 비율(0~1) 좌표로 */
export function previewToFrame(
  point: { x: number; y: number },
  videoAspect: number,
  previewAspect: number = PREVIEW_ASPECT,
): { x: number; y: number } {
  if (videoAspect > previewAspect) {
    const scale = previewAspect / videoAspect;
    return {
      x: clamp01(point.x),
      y: clamp01((clamp01(point.y) - (1 - scale) / 2) / scale),
    };
  }

  const scale = videoAspect / previewAspect;
  return {
    x: clamp01((clamp01(point.x) - (1 - scale) / 2) / scale),
    y: clamp01(point.y),
  };
}

/**
 * 구역을 잘라 얻는 배율입니다. 모델 입력에서 사람이 몇 배 커지는지를
 * 뜻하며, 운영자 화면에 그대로 보여 줍니다.
 *
 * 모델 입력은 정사각형이라 긴 변이 크기를 정합니다. 그래서 넓이가 아니라
 * 긴 변의 비율로 셉니다.
 */
export function regionZoom(region: DetectionRegion): number {
  const longest = Math.max(region.width, region.height);
  return 1 / Math.max(0.01, longest);
}
