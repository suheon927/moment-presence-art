import assert from "node:assert/strict";
import test from "node:test";
import {
  FULL_REGION,
  MIN_REGION_SIZE,
  PREVIEW_ASPECT,
  frameToPreview,
  isFullRegion,
  mapBoxToFrame,
  normalizeRegion,
  previewToFrame,
  regionFromDrag,
  regionZoom,
  toSourceRect,
} from "../app/lib/detection-region.ts";

const inFrame = (region) =>
  region.x >= 0 &&
  region.y >= 0 &&
  region.width > 0 &&
  region.height > 0 &&
  region.x + region.width <= 1 + 1e-9 &&
  region.y + region.height <= 1 + 1e-9;

test("기본은 화면 전체다", () => {
  assert.ok(isFullRegion(FULL_REGION));
  assert.ok(isFullRegion(normalizeRegion(null)));
  assert.ok(isFullRegion(normalizeRegion("엉뚱한 값")));
  assert.ok(isFullRegion(normalizeRegion({ x: 0, y: 0 })));
});

test("저장된 값이 깨져 있어도 화면 안에 들어온다", () => {
  const broken = [
    { x: -1, y: -1, width: 5, height: 5 },
    { x: 0.9, y: 0.9, width: 0.5, height: 0.5 },
    { x: 0.5, y: 0.5, width: 0, height: 0 },
    { x: Number.NaN, y: 0.2, width: 0.3, height: 0.3 },
  ];
  for (const value of broken) {
    const region = normalizeRegion(value);
    assert.ok(inFrame(region), `${JSON.stringify(value)} → ${JSON.stringify(region)}`);
  }
});

test("너무 좁게 그리면 최소 크기까지 넓힌다", () => {
  const tiny = normalizeRegion({ x: 0.5, y: 0.5, width: 0.01, height: 0.01 });
  assert.equal(tiny.width, MIN_REGION_SIZE);
  assert.equal(tiny.height, MIN_REGION_SIZE);
  assert.ok(inFrame(tiny));
});

test("화면 끝에 작게 그려도 최소 크기를 지키며 안으로 들어온다", () => {
  // 크기를 먼저 늘리고 위치를 미는 순서가 아니면 화면 밖으로 나갑니다.
  const corner = normalizeRegion({ x: 0.98, y: 0.98, width: 0.02, height: 0.02 });
  assert.equal(corner.width, MIN_REGION_SIZE);
  assert.ok(inFrame(corner));
  assert.ok(corner.x <= 1 - MIN_REGION_SIZE + 1e-9);
});

test("어느 방향으로 끌어도 같은 구역이 된다", () => {
  const a = regionFromDrag({ x: 0.2, y: 0.3 }, { x: 0.7, y: 0.8 });
  const b = regionFromDrag({ x: 0.7, y: 0.8 }, { x: 0.2, y: 0.3 });
  assert.deepEqual(a, b);
  assert.ok(Math.abs(a.x - 0.2) < 1e-9);
  assert.ok(Math.abs(a.width - 0.5) < 1e-9);
});

test("화면 밖까지 끌어도 화면 안에서 끝난다", () => {
  const region = regionFromDrag({ x: -0.5, y: -0.5 }, { x: 1.5, y: 1.5 });
  assert.ok(isFullRegion(region));
});

test("잘라낼 픽셀 사각형이 영상 밖으로 나가지 않는다", () => {
  const region = normalizeRegion({ x: 0.25, y: 0.5, width: 0.5, height: 0.5 });
  const { sx, sy, sw, sh } = toSourceRect(region, 1280, 720);
  assert.equal(sx, 320);
  assert.equal(sy, 360);
  assert.equal(sw, 640);
  assert.equal(sh, 360);
  assert.ok(sx + sw <= 1280);
  assert.ok(sy + sh <= 720);
});

test("잘라낸 화면의 상자를 전체 화면 좌표로 되돌린다", () => {
  const region = { x: 0.25, y: 0.5, width: 0.5, height: 0.5 };
  // 잘라낸 화면의 정중앙 → 전체 화면에서는 (0.5, 0.75)
  const box = { x: 0.4, y: 0.4, width: 0.2, height: 0.2, score: 0.6 };
  const mapped = mapBoxToFrame(box, region);

  assert.ok(Math.abs(mapped.x + mapped.width / 2 - 0.5) < 1e-9);
  assert.ok(Math.abs(mapped.y + mapped.height / 2 - 0.75) < 1e-9);
  // 크기도 구역 비율만큼 줄어들어야 크기 필터가 지금과 같은 뜻을 유지합니다.
  assert.ok(Math.abs(mapped.width - 0.1) < 1e-9);
  assert.ok(Math.abs(mapped.height - 0.1) < 1e-9);
  assert.equal(mapped.score, 0.6);
});

test("화면 전체로 두면 좌표가 그대로다", () => {
  const box = { x: 0.1, y: 0.2, width: 0.3, height: 0.4, score: 0.5 };
  assert.deepEqual(mapBoxToFrame(box, FULL_REGION), box);
});

// ── 미리보기 좌표 옮기기 ────────────────────────────────────────────────

test("영상과 미리보기 비율이 같으면 좌표가 그대로다", () => {
  const box = { x: 0.2, y: 0.3, width: 0.4, height: 0.5 };
  const placed = frameToPreview(box, PREVIEW_ASPECT);
  for (const key of ["x", "y", "width", "height"]) {
    assert.ok(Math.abs(placed[key] - box[key]) < 1e-9, key);
  }
});

test("영상이 더 넓으면 위아래 검은 띠만큼 눌러 그린다", () => {
  // 32:9 영상을 16:9 상자에 넣으면 세로가 절반이 됩니다.
  const placed = frameToPreview(
    { x: 0, y: 0, width: 1, height: 1 },
    32 / 9,
  );
  assert.ok(Math.abs(placed.height - 0.5) < 1e-9);
  assert.ok(Math.abs(placed.y - 0.25) < 1e-9, "위아래 띠가 같지 않습니다");
  assert.equal(placed.width, 1);
});

test("영상이 더 좁으면 좌우 검은 띠만큼 눌러 그린다", () => {
  // 8:9 영상을 16:9 상자에 넣으면 가로가 절반이 됩니다.
  const placed = frameToPreview({ x: 0, y: 0, width: 1, height: 1 }, 8 / 9);
  assert.ok(Math.abs(placed.width - 0.5) < 1e-9);
  assert.ok(Math.abs(placed.x - 0.25) < 1e-9, "좌우 띠가 같지 않습니다");
  assert.equal(placed.height, 1);
});

test("그린 자리와 누른 자리가 서로 맞는다", () => {
  // 이게 어긋나면 그린 구역이 실제와 다른 곳을 봅니다. 눈으로는
  // "조금 안 맞네" 정도로만 보여 알아채기 어렵습니다.
  //
  // 영상 좌표 → 미리보기 → 영상 좌표 방향으로 검사합니다. 반대 방향은
  // 검은 띠 위의 점이 영상 밖이라 되돌아올 수 없습니다.
  for (const aspect of [16 / 9, 4 / 3, 1, 9 / 16, 32 / 9]) {
    for (const point of [
      { x: 0, y: 0 },
      { x: 0.5, y: 0.5 },
      { x: 0.2, y: 0.35 },
      { x: 1, y: 1 },
    ]) {
      const placed = frameToPreview(
        { x: point.x, y: point.y, width: 0, height: 0 },
        aspect,
      );
      const back = previewToFrame(placed, aspect);
      assert.ok(
        Math.abs(back.x - point.x) < 1e-9 && Math.abs(back.y - point.y) < 1e-9,
        `비율 ${aspect.toFixed(2)}에서 (${point.x}, ${point.y}) → (${back.x}, ${back.y})`,
      );
    }
  }
});

test("검은 띠 위를 눌러도 영상 밖 좌표가 나오지 않는다", () => {
  // 32:9 영상이면 위쪽 25%가 검은 띠입니다.
  const top = previewToFrame({ x: 0.5, y: 0.02 }, 32 / 9);
  const bottom = previewToFrame({ x: 0.5, y: 0.98 }, 32 / 9);
  assert.equal(top.y, 0);
  assert.equal(bottom.y, 1);
});

test("구역을 좁힐수록 사람이 커진다", () => {
  assert.equal(regionZoom(FULL_REGION), 1);
  assert.equal(regionZoom({ x: 0, y: 0, width: 0.5, height: 0.5 }), 2);
  // 모델 입력이 정사각형이라 긴 변이 배율을 정합니다.
  assert.equal(regionZoom({ x: 0, y: 0, width: 0.5, height: 0.25 }), 2);
});
