import type { PersonBox } from "./person-detector";

/**
 * RF-DETR Nano로 사람을 찾습니다. 셋 중 가장 정확하지만 무거워서,
 * 그래픽 장치(WebGPU)가 받쳐 주는 노트북에서만 씁니다.
 *
 * MediaPipe 웹 버전은 이 모델을 지원하지 않으므로 ONNX Runtime Web으로
 * 돌립니다. 모델과 실행 파일은 모두 public/에 있어 인터넷이 필요 없습니다.
 */

const RUNTIME_URL = "/ort/ort.jspi.bundle.min.mjs";
const RUNTIME_WASM_URL = "/ort/ort-wasm-simd-threaded.jspi.wasm";

/** 모델 입력 한 변의 크기 */
export const RFDETR_INPUT = 384;
/** 91칸짜리 COCO 이름표에서 사람의 자리 */
const PERSON_LABEL = 1;
/** 이보다 많이 겹치는 상자는 같은 사람으로 봅니다 */
const DUPLICATE_IOU = 0.5;

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

// ── 계산 ──────────────────────────────────────────────────────────────

/** 캔버스 픽셀(RGBA)을 모델 입력(색별로 모은 RGB)으로 바꿉니다. */
export function toModelInput(
  rgba: Uint8ClampedArray,
  output: Float32Array,
): Float32Array {
  const pixels = rgba.length / 4;
  for (let channel = 0; channel < 3; channel += 1) {
    const mean = MEAN[channel];
    const std = STD[channel];
    const offset = channel * pixels;
    for (let i = 0; i < pixels; i += 1) {
      output[offset + i] = (rgba[i * 4 + channel] / 255 - mean) / std;
    }
  }
  return output;
}

const overlapRatio = (a: PersonBox, b: PersonBox) => {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (width <= 0 || height <= 0) return 0;
  const shared = width * height;
  return shared / (a.width * a.height + b.width * b.height - shared);
};

/**
 * 모델 출력에서 사람 상자만 꺼냅니다. 좌표는 넘긴 화면 기준 비율(0~1)입니다.
 *
 * 한 사람에게 상자가 둘 나오는 일이 가끔 있습니다(실측: 확률 0.3 이상
 * 상자의 약 4%). 그대로 두면 관객이 둘로 세어져 "한 사람당 말씀 하나"가
 * 깨지므로, 많이 겹치면 확률이 높은 쪽만 남깁니다.
 */
export function readPeople(
  boxes: ArrayLike<number>,
  logits: ArrayLike<number>,
  minScore: number,
  maxResults: number,
): PersonBox[] {
  const count = boxes.length / 4;
  const labels = logits.length / count;
  const found: PersonBox[] = [];

  for (let i = 0; i < count; i += 1) {
    const score = 1 / (1 + Math.exp(-logits[i * labels + PERSON_LABEL]));
    if (!(score >= minScore)) continue;
    const [cx, cy, width, height] = [0, 1, 2, 3].map((k) => boxes[i * 4 + k]);
    if (!(width > 0 && height > 0)) continue;
    found.push({ x: cx - width / 2, y: cy - height / 2, width, height, score });
  }

  found.sort((a, b) => b.score - a.score);
  const kept: PersonBox[] = [];
  for (const box of found) {
    if (kept.length >= maxResults) break;
    if (kept.every((other) => overlapRatio(other, box) <= DUPLICATE_IOU)) {
      kept.push(box);
    }
  }
  return kept;
}

// ── 켤 때 하는 확인 ───────────────────────────────────────────────────

/** drawSamplePerson이 그린 사람의 자리(0~1) */
const SAMPLE_PERSON: PersonBox = {
  x: 0.36,
  y: 0.15,
  width: 0.28,
  height: 0.59,
  score: 1,
};

/**
 * 모델이 사람으로 알아보는 단순한 그림을 그립니다(Chrome에서 실측 확률 0.55).
 *
 * 그래픽 장치에 따라 오류 없이 엉뚱한 값을 내놓는 경우가 있습니다. 그대로
 * 믿으면 전시 내내 아무도 못 알아보므로, 켤 때 이 그림을 알아보는지
 * 확인합니다. 색과 크기를 바꾸면 확률이 달라지니 다시 재야 합니다.
 */
export function drawSamplePerson(ctx: CanvasRenderingContext2D) {
  const oval = (x: number, y: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    ctx.fill();
  };
  const cloth = "rgb(60 60 60)";
  const skin = "rgb(225 180 150)";
  ctx.fillStyle = "rgb(65 60 60)";
  ctx.fillRect(0, 0, RFDETR_INPUT, RFDETR_INPUT);
  ctx.fillStyle = "rgb(150 140 130)";
  ctx.fillRect(0, 289, RFDETR_INPUT, RFDETR_INPUT - 289);
  for (const side of [-1, 1]) {
    oval(192 + side * 18, 212, 16, 64, cloth);
    oval(192 + side * 42, 148, 11, 40, cloth);
    oval(192 + side * 46, 186, 8, 8, skin);
    oval(192 + side * 20, 274, 20, 7, "rgb(20 20 20)");
  }
  oval(192, 146, 40, 46, cloth);
  oval(192, 102, 7, 12, skin);
  oval(192, 80, 15, 20, skin);
  oval(192, 80, 17, 16, "rgb(35 25 25)");
}

/** 확인용 그림에서 사람을 제자리에 찾았는지 */
export function foundSamplePerson(people: readonly PersonBox[]): boolean {
  return people.some(
    (box) => box.score >= 0.3 && overlapRatio(box, SAMPLE_PERSON) >= 0.5,
  );
}

// ── 실행 ──────────────────────────────────────────────────────────────

type Tensor = { data: ArrayLike<number>; dispose?: () => void };
type Session = {
  run(feeds: Record<string, unknown>): Promise<Record<string, Tensor>>;
  release(): Promise<void>;
};
type Runtime = {
  env: { wasm: { numThreads: number; wasmPaths: { wasm: string } } };
  Tensor: new (type: "float32", data: Float32Array, dims: number[]) => Tensor;
  InferenceSession: {
    create(url: string, options: Record<string, unknown>): Promise<Session>;
  };
};
type GpuAdapter = { features: { has(name: string): boolean } };

/**
 * 이 브라우저와 그래픽 장치가 RF-DETR을 돌릴 조건을 갖췄는지 봅니다.
 *
 * - shader-f16: 모델이 반정밀도라 필요합니다. 없는 장치는 어차피 느립니다.
 * - WebAssembly.Suspending: 이 기능이 없는 Safari에서 쓰는 다른 실행
 *   방식은 CPU와 메모리를 계속 잡아먹는 문제가 보고되어 쓰지 않습니다.
 */
export async function supportsRfdetr(): Promise<boolean> {
  try {
    if (!("Suspending" in WebAssembly)) return false;
    const gpu = (
      navigator as unknown as {
        gpu?: { requestAdapter(options: object): Promise<GpuAdapter | null> };
      }
    ).gpu;
    const adapter = await gpu?.requestAdapter({
      powerPreference: "high-performance",
    });
    return adapter?.features.has("shader-f16") ?? false;
  } catch {
    return false;
  }
}

/** 정한 시간 안에 끝나지 않으면 실패로 봅니다. 그래픽 장치가 멈춘 경우입니다. */
export function withTimeout<T>(work: Promise<T>, limitMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`GPU 응답이 ${limitMs}ms 안에 오지 않았습니다.`)),
      limitMs,
    );
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

export class RfdetrRunner {
  private readonly canvas = document.createElement("canvas");
  private readonly input = new Float32Array(3 * RFDETR_INPUT * RFDETR_INPUT);
  private readonly runtime: Runtime;
  private readonly session: Session;
  private running: Promise<unknown> = Promise.resolve();

  private constructor(runtime: Runtime, session: Session) {
    this.runtime = runtime;
    this.session = session;
    this.canvas.width = RFDETR_INPUT;
    this.canvas.height = RFDETR_INPUT;
  }

  static async open(modelUrl: string): Promise<RfdetrRunner> {
    // 이 모델을 쓰는 노트북에서만 받도록, 필요할 때 불러옵니다.
    // 전체 주소로 적어야 개발 서버(pnpm dev)도 public 파일을 그대로 줍니다.
    const runtimeUrl = new URL(RUNTIME_URL, window.location.href).href;
    const runtime = (await import(
      /* @vite-ignore */ /* webpackIgnore: true */ runtimeUrl
    )) as Runtime;
    runtime.env.wasm.numThreads = 1;
    runtime.env.wasm.wasmPaths = { wasm: RUNTIME_WASM_URL };
    const session = await runtime.InferenceSession.create(modelUrl, {
      executionProviders: ["webgpu"],
      logSeverityLevel: 3,
    });
    return new RfdetrRunner(runtime, session);
  }

  /** source의 (sx, sy, sw, sh) 부분에서 사람을 찾습니다. */
  async detect(
    source: CanvasImageSource,
    rect: { sx: number; sy: number; sw: number; sh: number },
    minScore: number,
    maxResults: number,
  ): Promise<PersonBox[]> {
    const ctx = this.canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("캔버스를 열지 못했습니다.");
    const size = RFDETR_INPUT;
    ctx.drawImage(source, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, size, size);
    toModelInput(ctx.getImageData(0, 0, size, size).data, this.input);

    const input = new this.runtime.Tensor("float32", this.input, [
      1,
      3,
      size,
      size,
    ]);
    const work = this.session.run({ input });
    this.running = work.catch(() => undefined);
    const { dets, labels } = await work;
    return readPeople(dets.data, labels.data, minScore, maxResults);
  }

  /** 돌고 있던 인식이 끝난 뒤에 정리합니다. */
  close() {
    void this.running
      .then(() => this.session.release())
      .catch(() => undefined);
  }
}
