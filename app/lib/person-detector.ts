import {
  FilesetResolver,
  ObjectDetector,
  type Detection,
} from "@mediapipe/tasks-vision";
import {
  DETECTION_MODEL,
  DETECTION_MODEL_PATHS,
} from "../artwork.config";

export type PersonBox = {
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
};

const WASM_PATH = "/mediapipe/wasm";
const MODEL_PATH = DETECTION_MODEL_PATHS[DETECTION_MODEL];

const BASE_OPTIONS = {
  baseOptions: { modelAssetPath: MODEL_PATH },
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
 * 기본값을 CPU로 둡니다. 그래픽 가속을 쓰지 않는 이유가 있습니다.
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

export class BrowserPersonDetector {
  private detector: ObjectDetector | null = null;
  private delegate: DetectorDelegate = "CPU";
  private failures = 0;
  private reloading: Promise<void> | null = null;
  private healthState: DetectorHealth = "ok";

  /** 지금 어떤 방식으로 돌고 있는지. 운영 화면에 표시합니다. */
  get activeDelegate(): DetectorDelegate {
    return this.delegate;
  }

  get health(): DetectorHealth {
    return this.healthState;
  }

  /** 지금 쓰고 있는 모델 이름. 운영 화면에 표시합니다. */
  get modelName(): string {
    return DETECTION_MODEL;
  }

  async load(delegate: DetectorDelegate = "CPU") {
    if (this.detector) return;

    const vision = await FilesetResolver.forVisionTasks(WASM_PATH);

    if (delegate === "GPU") {
      try {
        this.detector = await ObjectDetector.createFromOptions(vision, {
          ...BASE_OPTIONS,
          baseOptions: { ...BASE_OPTIONS.baseOptions, delegate: "GPU" },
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
    this.detector = await ObjectDetector.createFromOptions(
      vision,
      BASE_OPTIONS,
    );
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
      try {
        this.detector?.close();
      } catch {
        // 이미 깨진 객체는 닫지 못할 수 있습니다.
      }
      this.detector = null;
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
   * 한 프레임의 감지 결과를 화면 비율(0~1) 좌표로 돌려줍니다.
   * 확률과 크기로 걸러내는 일은 person-tracker가 여러 프레임을 함께
   * 보면서 처리하므로, 여기서는 판단하지 않습니다.
   */
  detect(video: HTMLVideoElement, timestampMs: number): PersonBox[] {
    if (!this.detector || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      return [];
    }

    let result;
    try {
      result = this.detector.detectForVideo(video, timestampMs);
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
    const sourceWidth = Math.max(1, video.videoWidth);
    const sourceHeight = Math.max(1, video.videoHeight);

    return result.detections
      .map((detection) =>
        this.toPersonBox(detection, sourceWidth, sourceHeight),
      )
      .filter((box): box is PersonBox => box !== null);
  }

  close() {
    try {
      this.detector?.close();
    } catch {
      // 이미 깨진 객체는 닫지 못할 수 있습니다.
    }
    this.detector = null;
    this.failures = 0;
    this.healthState = "ok";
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
