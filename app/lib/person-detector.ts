import {
  FilesetResolver,
  ObjectDetector,
  type Detection,
} from "@mediapipe/tasks-vision";

export type PersonBox = {
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
};

const WASM_PATH = "/mediapipe/wasm";
const MODEL_PATH = "/models/efficientdet_lite0_uint8.tflite";

export class BrowserPersonDetector {
  private detector: ObjectDetector | null = null;

  async load() {
    if (this.detector) return;

    const vision = await FilesetResolver.forVisionTasks(WASM_PATH);
    const commonOptions = {
      baseOptions: {
        modelAssetPath: MODEL_PATH,
      },
      runningMode: "VIDEO" as const,
      scoreThreshold: 0.3,
      maxResults: 8,
      categoryAllowlist: ["person"],
    };

    try {
      this.detector = await ObjectDetector.createFromOptions(vision, {
        ...commonOptions,
        baseOptions: {
          ...commonOptions.baseOptions,
          delegate: "GPU",
        },
      });
    } catch {
      // 일부 내장 브라우저나 구형 장치에서는 GPU delegate를 지원하지
      // 않습니다. 같은 로컬 모델을 CPU로 다시 열어 계속 작동시킵니다.
      this.detector = await ObjectDetector.createFromOptions(
        vision,
        commonOptions,
      );
    }
  }

  detect(
    video: HTMLVideoElement,
    timestampMs: number,
    confidence: number,
    minimumArea: number,
  ): PersonBox[] {
    if (!this.detector || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      return [];
    }

    const result = this.detector.detectForVideo(video, timestampMs);
    const sourceWidth = Math.max(1, video.videoWidth);
    const sourceHeight = Math.max(1, video.videoHeight);

    return result.detections
      .map((detection) =>
        this.toPersonBox(
          detection,
          sourceWidth,
          sourceHeight,
          confidence,
          minimumArea,
        ),
      )
      .filter((box): box is PersonBox => box !== null);
  }

  close() {
    this.detector?.close();
    this.detector = null;
  }

  private toPersonBox(
    detection: Detection,
    sourceWidth: number,
    sourceHeight: number,
    confidence: number,
    minimumArea: number,
  ): PersonBox | null {
    const category = detection.categories[0];
    const box = detection.boundingBox;

    if (!category || !box || category.score < confidence) return null;
    if (
      (box.width * box.height) / (sourceWidth * sourceHeight) <
      minimumArea
    ) {
      return null;
    }

    return {
      x: box.originX / sourceWidth,
      y: box.originY / sourceHeight,
      width: box.width / sourceWidth,
      height: box.height / sourceHeight,
      score: category.score,
    };
  }
}
