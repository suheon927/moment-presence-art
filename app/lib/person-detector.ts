import {
  FilesetResolver,
  ObjectDetector,
  type Detection,
} from "@mediapipe/tasks-vision";
import {
  DETECTION_MODEL,
  DETECTION_MODEL_PATHS,
  type DetectionModel,
} from "../artwork.config";
import {
  FULL_REGION,
  isFullRegion,
  mapBoxToFrame,
  toSourceRect,
  type DetectionRegion,
} from "./detection-region";
import {
  createInferenceTiming,
  recordInference,
  type InferenceTiming,
} from "./inference-timing";
import {
  advanceSlowWatch,
  chooseModel,
  clearlyTooSlow,
  createSlowWatch,
  median,
  rfdetrFits,
  type Benchmarks,
  type SlowWatch,
} from "./laptop-fit";
import {
  RFDETR_INPUT,
  RfdetrRunner,
  drawSamplePerson,
  foundSamplePerson,
  supportsRfdetr,
  withTimeout,
} from "./rfdetr";

export type PersonBox = {
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
};

const WASM_PATH = "/mediapipe/wasm";

const BASE_OPTIONS = {
  runningMode: "VIDEO" as const,
  // 모델이 내놓을 수 있는 후보를 넉넉히 받고, 판단은 person-tracker가
  // 여러 프레임을 모아 합니다. 여기서 미리 자르면 진단이 어려워집니다.
  scoreThreshold: 0.2,
  maxResults: 12,
  categoryAllowlist: ["person"],
};

export type DetectorDelegate = "GPU" | "CPU";

/** ok = 정상, recovering = 스스로 고치는 중, broken = 새로고침이 필요함 */
export type DetectorHealth = "ok" | "recovering" | "broken";

/**
 * MediaPipe(Lite 계열)의 기본값을 CPU로 둡니다. 그래픽 가속을 쓰지 않는
 * 이유가 있습니다. (RF-DETR은 실행 방식이 달라 아래 문제와 무관합니다.)
 *
 * EfficientDet 계열의 마지막 연산인 TFLite_Detection_PostProcess는
 * GPU delegate가 지원하지 않습니다. 브라우저 콘솔에도 이렇게 찍힙니다.
 *
 *   266 operations will run on the GPU,
 *   and the remaining 1 operations will run on the CPU.
 *
 * 즉 GPU를 켜도 감지 결과를 만드는 부분은 CPU로 넘어오고, 그 GPU↔CPU
 * 전환 지점에서 Safari는 "Division by zero"로 멈춥니다. 이 오류는
 * WebAssembly 모듈 전체를 못 쓰게 만들어서 같은 페이지에서는 되살릴 수
 * 없습니다.
 *
 * 이득은 일부인데 위험은 확실하므로 CPU로 시작합니다. Lite 계열은
 * 원래 CPU에서 돌도록 만든 모델이라 전시 환경에서 충분히 빠릅니다.
 * 그래픽 가속을 시험해 보려면 load("GPU")로 부르세요.
 */

/**
 * 잘라낸 화면을 담는 캔버스의 긴 변 상한입니다. 모델 입력이 448×448이라
 * 이보다 크게 넘겨도 곧바로 줄어들 뿐이고, 그리는 비용만 늘어납니다.
 */
const MAX_CROP_SIDE = 640;

/** 속도를 잴 때 버리는 처음 횟수. 준비 비용이 섞여 실제보다 느립니다. */
const BENCHMARK_WARMUP = 1;
/** 속도를 재는 횟수 */
const BENCHMARK_RUNS = 7;
/** 아주 느린 노트북에서 시작이 늘어지지 않게 하는 상한(ms) */
const BENCHMARK_LIMIT_MS = 2500;
/** 상한에 걸려도 이만큼은 잽니다 */
const BENCHMARK_MIN_RUNS = 3;

/** RF-DETR을 열고 처음 돌려 보는 데 허용하는 시간(ms). 넘으면 lite2로 갑니다. */
const RFDETR_OPEN_LIMIT_MS = 20_000;
/** 전시 중 RF-DETR 한 번에 허용하는 시간(ms). 넘으면 멈춘 것으로 봅니다. */
const RFDETR_RUN_LIMIT_MS = 4000;
/** 이만큼 연달아 실패하면 RF-DETR을 포기합니다 */
const RFDETR_MAX_FAILURES = 3;

const nextTask = () => new Promise<void>((done) => setTimeout(done, 0));

export class BrowserPersonDetector {
  private detector: ObjectDetector | null = null;
  private delegate: DetectorDelegate = "CPU";
  private failures = 0;
  private reloading: Promise<void> | null = null;
  private healthState: DetectorHealth = "ok";
  private cropCanvas: HTMLCanvasElement | null = null;
  private timing: InferenceTiming = createInferenceTiming();
  private model: DetectionModel | null = null;
  private runner: RfdetrRunner | null = null;
  private slowWatch: SlowWatch = createSlowWatch();
  private measured: Benchmarks = { rfdetr: null, lite2: null };
  private closed = false;

  /** 지금 어떤 방식으로 돌고 있는지. 운영 화면에 표시합니다. */
  get activeDelegate(): DetectorDelegate {
    return this.runner ? "GPU" : this.delegate;
  }

  /** 한 번 인식에 걸리는 시간. 운영 화면에 표시합니다. */
  get inferenceTiming(): InferenceTiming {
    return this.timing;
  }

  get health(): DetectorHealth {
    return this.healthState;
  }

  /** 지금 쓰고 있는 모델 이름. 운영 화면에 표시합니다. */
  get modelName(): DetectionModel | null {
    return this.model;
  }

  /** 켤 때 잰 모델별 인식 시간 */
  get benchmarks(): Benchmarks {
    return this.measured;
  }

  async load(delegate: DetectorDelegate = "CPU") {
    if (this.detector || this.runner) return;

    // 가장 정확한 모델부터 시도합니다. 안 되면 아래 Lite 계열로 갑니다.
    if (
      this.model === null &&
      (DETECTION_MODEL === "auto" || DETECTION_MODEL === "rfdetr") &&
      (await this.tryRfdetr())
    ) {
      return;
    }
    await this.loadLite(delegate);
  }

  /** 이 노트북이 RF-DETR을 감당하면 켜고 true를 돌려줍니다. */
  private async tryRfdetr(): Promise<boolean> {
    if (!(await supportsRfdetr())) return false;

    const opening = RfdetrRunner.open(DETECTION_MODEL_PATHS.rfdetr);
    let runner: RfdetrRunner | null = null;
    try {
      const deadline = performance.now() + RFDETR_OPEN_LIMIT_MS;
      const left = () => Math.max(1, deadline - performance.now());
      runner = await withTimeout(opening, left());

      const canvas = document.createElement("canvas");
      canvas.width = RFDETR_INPUT;
      canvas.height = RFDETR_INPUT;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("캔버스를 열지 못했습니다.");
      drawSamplePerson(ctx);
      const whole = { sx: 0, sy: 0, sw: RFDETR_INPUT, sh: RFDETR_INPUT };
      const samples: number[] = [];
      // 처음 두 번은 그래픽 장치 준비가 섞여 느리므로 버립니다.
      for (let run = 0; run < 2 + BENCHMARK_RUNS; run += 1) {
        await nextTask();
        const before = performance.now();
        const people = await withTimeout(
          runner.detect(canvas, whole, 0.2, 12),
          left(),
        );
        if (run >= 2) samples.push(performance.now() - before);
        if (!foundSamplePerson(people)) {
          throw new Error("RF-DETR이 확인용 그림을 알아보지 못했습니다.");
        }
      }

      this.measured = { ...this.measured, rfdetr: median(samples) };
      if (this.closed || (DETECTION_MODEL === "auto" && !rfdetrFits(samples))) {
        runner.close();
        return false;
      }
      this.runner = runner;
      this.model = "rfdetr";
      this.healthState = "ok";
      this.failures = 0;
      this.slowWatch = createSlowWatch();
      this.timing = samples.reduce(recordInference, createInferenceTiming());
      return true;
    } catch {
      // 뒤늦게 열리더라도 그래픽 메모리를 붙잡고 있지 않게 합니다.
      if (runner) runner.close();
      else void opening.then((late) => late.close()).catch(() => undefined);
      return false;
    }
  }

  private async loadLite(delegate: DetectorDelegate) {
    // 이미 고른 모델이 있으면(오류 복구) 다시 재지 않습니다.
    if (this.model) return this.open(this.model, delegate);

    if (DETECTION_MODEL === "lite2" || DETECTION_MODEL === "lite0") {
      await this.open(DETECTION_MODEL, delegate);
      this.model = DETECTION_MODEL;
      return;
    }

    let samples: number[] = [];
    try {
      await this.open("lite2", delegate);
      samples = await this.benchmark(clearlyTooSlow);
      this.measured = { ...this.measured, lite2: median(samples) };
    } catch {
      // 무거운 모델을 열거나 돌리지 못하면 가벼운 모델로 시작합니다.
      samples = [];
    }

    if (chooseModel(samples) === "lite0") {
      this.discardDetector();
      await this.open("lite0", delegate);
      samples = await this.benchmark();
      this.model = "lite0";
    } else {
      this.model = "lite2";
    }

    // 잰 값으로 시작하면 첫 화면부터 처리 여유를 알 수 있습니다.
    this.timing = samples.reduce(recordInference, createInferenceTiming());
  }

  /**
   * 지금 연 모델이 이 노트북에서 한 번에 몇 ms 걸리는지 잽니다. 걸리는
   * 시간은 화면 내용과 거의 무관하므로, 카메라를 켜기 전에 카메라와 같은
   * 크기의 그림으로 잽니다. stopEarly가 참이 되면 더 재지 않습니다.
   */
  private async benchmark(
    stopEarly: (samples: readonly number[]) => boolean = () => false,
  ): Promise<number[]> {
    const detector = this.detector;
    if (!detector) return [];

    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext("2d");
    const samples: number[] = [];
    const startedAt = performance.now();

    for (let run = 0; run < BENCHMARK_WARMUP + BENCHMARK_RUNS; run += 1) {
      // 사이마다 화면이 그려질 틈을 줍니다.
      await nextTask();
      if (ctx) {
        ctx.fillStyle = `hsl(${run * 40} 30% 50%)`;
        ctx.fillRect(run * 60, 0, 400, 720);
      }
      const before = performance.now();
      detector.detectForVideo(canvas, before);
      const after = performance.now();
      if (run >= BENCHMARK_WARMUP) samples.push(after - before);
      if (stopEarly(samples)) break;
      if (
        samples.length >= BENCHMARK_MIN_RUNS &&
        after - startedAt > BENCHMARK_LIMIT_MS
      ) {
        break;
      }
    }
    return samples;
  }

  private async open(model: DetectionModel, delegate: DetectorDelegate) {
    const vision = await FilesetResolver.forVisionTasks(WASM_PATH);
    const modelAssetPath = DETECTION_MODEL_PATHS[model];

    if (delegate === "GPU") {
      try {
        this.detector = await ObjectDetector.createFromOptions(vision, {
          ...BASE_OPTIONS,
          baseOptions: { modelAssetPath, delegate: "GPU" },
        });
        this.delegate = "GPU";
        this.healthState = "ok";
        this.failures = 0;
        return;
      } catch {
        // 아래에서 CPU로 다시 시도합니다.
      }
    }

    // 일부 브라우저(특히 Safari)와 구형 장치에서는 GPU 가속이 불안정합니다.
    // 같은 로컬 모델을 CPU로 열어 계속 작동시킵니다.
    this.detector = await ObjectDetector.createFromOptions(vision, {
      ...BASE_OPTIONS,
      baseOptions: { modelAssetPath },
    });
    this.delegate = "CPU";
    this.healthState = "ok";
    this.failures = 0;
  }

  /**
   * GPU 가속이 만들어지기는 했지만 추론 중에 깨지는 브라우저가 있습니다
   * (예: Safari에서 나는 "Division by zero" 오류). 그럴 때 CPU로 바꿔
   * 다시 엽니다. 한 번 CPU로 내려오면 더 시도하지 않습니다.
   */
  private recoverOnCpu(): Promise<void> {
    if (this.reloading) return this.reloading;

    this.healthState = "recovering";
    this.reloading = (async () => {
      this.discardDetector();
      try {
        await this.load("CPU");
      } catch {
        // WebAssembly 모듈이 이미 망가진 경우입니다. 이 페이지 안에서는
        // 되살릴 수 없으므로, 새로고침이 필요하다고 알립니다. 이 상태를
        // 남기지 않으면 화면이 "복구 중"에서 영원히 멈춥니다.
        this.healthState = "broken";
      }
    })().finally(() => {
      this.reloading = null;
    });

    return this.reloading;
  }

  /**
   * 전시 중에 RF-DETR이 멈추거나 계속 느리면 Lite 계열로 내려갑니다.
   * 새로 고치기 전에는 다시 올라가지 않습니다. 오르내리면 그때마다
   * 인식이 잠깐씩 비기 때문입니다.
   */
  private stepDownFromRfdetr(): Promise<void> {
    if (this.reloading) return this.reloading;

    this.healthState = "recovering";
    this.runner?.close();
    this.runner = null;
    this.model = null;
    this.reloading = this.loadLite("CPU")
      .then(() => {
        if (this.closed) this.discardDetector();
      })
      .catch(() => {
        this.healthState = "broken";
      })
      .finally(() => {
        this.reloading = null;
      });
    return this.reloading;
  }

  private async detectWithRfdetr(
    runner: RfdetrRunner,
    video: HTMLVideoElement,
    region: DetectionRegion,
  ): Promise<PersonBox[] | null> {
    const startedAt = performance.now();
    try {
      const people = await withTimeout(
        runner.detect(
          video,
          toSourceRect(region, video.videoWidth, video.videoHeight),
          BASE_OPTIONS.scoreThreshold,
          BASE_OPTIONS.maxResults,
        ),
        RFDETR_RUN_LIMIT_MS,
      );
      const endedAt = performance.now();
      this.failures = 0;
      this.timing = recordInference(this.timing, endedAt - startedAt);
      this.slowWatch = advanceSlowWatch(
        this.slowWatch,
        endedAt - startedAt,
        endedAt,
      );
      if (this.slowWatch.giveUp && DETECTION_MODEL === "auto") {
        void this.stepDownFromRfdetr();
      }
      return people.map((box) => mapBoxToFrame(box, region));
    } catch {
      this.failures += 1;
      const stuck = performance.now() - startedAt >= RFDETR_RUN_LIMIT_MS;
      if (stuck || this.failures >= RFDETR_MAX_FAILURES) {
        void this.stepDownFromRfdetr();
      }
      return null;
    }
  }

  /**
   * 한 프레임의 감지 결과를 **전체 화면** 비율(0~1) 좌표로 돌려줍니다.
   * 확률과 크기로 걸러내는 일은 person-tracker가 여러 프레임을 함께
   * 보면서 처리하므로, 여기서는 판단하지 않습니다.
   *
   * region을 주면 그 구역만 잘라 모델에 넘깁니다. 결과 좌표는 전체 화면
   * 기준으로 되돌려 주므로, 부르는 쪽은 구역을 신경 쓸 필요가 없습니다.
   *
   * null은 "사람이 없다"가 아니라 "이번에는 보지 못했다"입니다. 모델을
   * 바꾸는 중이거나 인식에 실패한 경우이므로, 머무름을 끊지 않습니다.
   */
  async detect(
    video: HTMLVideoElement,
    timestampMs: number,
    region: DetectionRegion = FULL_REGION,
  ): Promise<PersonBox[] | null> {
    if (
      this.runner &&
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
    ) {
      return this.detectWithRfdetr(this.runner, video, region);
    }
    if (this.reloading) return null;
    if (!this.detector || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      return [];
    }

    const startedAt = performance.now();
    // 구역이 전체라면 캔버스를 거치지 않습니다. 그리는 비용이 그대로
    // 절약되고, 지금까지와 완전히 같은 경로로 돕니다.
    const source = isFullRegion(region) ? video : this.cropped(video, region);
    if (!source) return [];

    let result;
    try {
      result = this.detector.detectForVideo(source, timestampMs);
    } catch (error) {
      this.failures += 1;
      // 몇 번 연달아 실패하면 가속 문제로 보고 CPU로 내려갑니다. 복구는
      // 배경에서 진행되고, 그 사이 프레임은 "사람 없음"으로 넘깁니다.
      if (this.delegate === "GPU" && this.failures >= 3) {
        void this.recoverOnCpu();
        return [];
      }
      // 이미 CPU인데도 계속 실패하면 이 페이지에서는 더 손쓸 수 없습니다.
      if (this.failures >= 8) {
        this.healthState = "broken";
      }
      throw error;
    }

    this.failures = 0;
    if (this.healthState !== "broken") this.healthState = "ok";
    this.timing = recordInference(this.timing, performance.now() - startedAt);

    // 모델이 돌려주는 좌표는 방금 넘긴 화면 기준입니다. 잘라 넘겼다면
    // 그 화면의 크기로 나눈 뒤 전체 화면 기준으로 되돌립니다.
    const sourceWidth = Math.max(
      1,
      source === video ? video.videoWidth : source.width,
    );
    const sourceHeight = Math.max(
      1,
      source === video ? video.videoHeight : source.height,
    );

    return result.detections
      .map((detection) =>
        this.toPersonBox(detection, sourceWidth, sourceHeight),
      )
      .filter((box): box is PersonBox => box !== null)
      .map((box) => mapBoxToFrame(box, region));
  }

  /**
   * 구역만 잘라 캔버스에 그립니다. 캔버스는 한 번 만들어 두고 크기가
   * 달라질 때만 다시 잡습니다. 매 프레임 새로 만들면 그것만으로도
   * 인식 주기를 잡아먹습니다.
   */
  private cropped(
    video: HTMLVideoElement,
    region: DetectionRegion,
  ): HTMLCanvasElement | null {
    if (!video.videoWidth || !video.videoHeight) return null;

    const { sx, sy, sw, sh } = toSourceRect(
      region,
      video.videoWidth,
      video.videoHeight,
    );
    // 원본보다 크게 그리지는 않습니다. 없는 정보가 생기지 않습니다.
    const scale = Math.min(1, MAX_CROP_SIDE / Math.max(sw, sh));
    const width = Math.max(1, Math.round(sw * scale));
    const height = Math.max(1, Math.round(sh * scale));

    let canvas = this.cropCanvas;
    if (!canvas) {
      canvas = document.createElement("canvas");
      this.cropCanvas = canvas;
    }
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, width, height);
    return canvas;
  }

  private discardDetector() {
    try {
      this.detector?.close();
    } catch {
      // 이미 깨진 객체는 닫지 못할 수 있습니다.
    }
    this.detector = null;
  }

  close() {
    this.closed = true;
    this.runner?.close();
    this.runner = null;
    this.discardDetector();
    this.failures = 0;
    this.healthState = "ok";
    this.cropCanvas = null;
    this.model = null;
    this.measured = { rfdetr: null, lite2: null };
    this.timing = createInferenceTiming();
  }

  private toPersonBox(
    detection: Detection,
    sourceWidth: number,
    sourceHeight: number,
  ): PersonBox | null {
    const category = detection.categories[0];
    const box = detection.boundingBox;

    if (!category || !box) return null;

    return {
      x: box.originX / sourceWidth,
      y: box.originY / sourceHeight,
      width: box.width / sourceWidth,
      height: box.height / sourceHeight,
      score: category.score,
    };
  }
}
