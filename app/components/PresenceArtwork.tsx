"use client";

import {
  Fragment,
  type CSSProperties,
  type ChangeEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ARTWORK_META,
  DEFAULT_SETTINGS,
  VERSES,
  type ArtworkSettings,
  type Verse,
} from "../artwork.config";
import {
  advancePresenceEngine,
  createPresenceEngine,
  forceNextVerse,
  getChargeProgress,
  getTransitionProgress,
  isPresenceEngineState,
  type PresenceEngineState,
  type PresencePhase,
} from "../lib/presence-engine";
import {
  SETTING_LIMITS,
  clampSetting,
  normalizeSettings,
  toTiming,
} from "../lib/settings";
import {
  BrowserPersonDetector,
  type DetectorDelegate,
  type PersonBox,
} from "../lib/person-detector";
import {
  advanceTracker,
  countMovingTracks,
  countPendingTracks,
  createTrackerState,
  getConfirmedPeople,
  getSettledPeople,
  toTrackerConfig,
  type TrackerDiagnostics,
} from "../lib/person-tracker";
import {
  createSequentialOrder,
  createShuffledOrder,
  findOrderPosition,
  moveOrderItem,
  normalizeOrder,
  type VerseOrderMode,
} from "../lib/verse-order";
import {
  splitWords,
  wordSchedule,
  type VerseRole,
} from "../lib/verse-motion";
import { litMarks, markCount } from "../lib/dwell-marks";
import {
  FULL_REGION,
  frameToPreview,
  isFullRegion,
  normalizeRegion,
  previewToFrame,
  regionFromDrag,
  regionZoom,
  toSourceRect,
  type DetectionRegion,
} from "../lib/detection-region";
import {
  createInferenceTiming,
  describeHeadroom,
  type InferenceTiming,
} from "../lib/inference-timing";
import {
  advanceBackground,
  createBackgroundState,
  isBackgroundReady,
  resolvePresence,
  toBackgroundConfig,
} from "../lib/background-monitor";
import {
  cameraFailureNote,
  cameraLostNote,
  detectionFailureNote,
  detectorBrokenNote,
  modelFailureNote,
  noDetectionYetNote,
  videoFailureNote,
  type FailureNote,
} from "../lib/failure-notes";

/**
 * 배경 차분을 계산할 때 쓰는 화면 크기입니다. 작게 줄이면 계산이 가볍고,
 * 픽셀 하나가 여러 픽셀의 평균이 되어 잡티에도 강해집니다.
 */
const BACKGROUND_SAMPLE_WIDTH = 96;
const BACKGROUND_SAMPLE_HEIGHT = 72;

/** 카메라가 끊겼을 때 자동으로 다시 연결해 볼 횟수와 간격 */
const CAMERA_RETRY_LIMIT = 10;
const CAMERA_RETRY_DELAY_MS = 4000;

type InputMode = "manual" | "video" | "camera";
type ModelStatus = "idle" | "loading" | "ready" | "error";

// 설정과 순서는 바뀔 때만, 상태는 매 tick 보냅니다. 관객용 창이 뒤늦게
// 열리면 request-state로 세 종류를 한 번씩 다시 받습니다.
type DisplayMessage =
  | { type: "request-state" }
  | { type: "settings"; settings: ArtworkSettings }
  | { type: "order"; order: number[] }
  | {
      type: "state";
      engine: PresenceEngineState;
      rawPresent: boolean;
    };

// artwork.config.ts의 기본값도 한 번 검증해, 손으로 고친 값이 범위를
// 벗어나도 작품이 멈추지 않게 합니다.
const BASE_SETTINGS = normalizeSettings(DEFAULT_SETTINGS);

const PHASE_LABEL: Record<PresencePhase, string> = {
  idle: "기다리는 중",
  warming: "사람 확인 중",
  gathering: "머무름을 쌓는 중",
  transitioning: "말씀이 바뀌는 중",
  cooldown: "잠시 쉬는 중",
  resting: "같은 관객 · 기다림",
};

// 비율(0.018)과 제어판 표시(1.8%) 사이를 오갈 때 소수점 오차를 남기지 않습니다.
const toPercent = (ratio: number) => Math.round(ratio * 1000) / 10;

// 긴 구절이 화면을 넘치지 않도록 글자 크기를 줄입니다. 글자 수의
// 제곱근에 반비례시키면 구절 길이가 달라도 글 덩어리의 높이가
// 비슷하게 유지됩니다.
const VERSE_CHARACTER_BUDGET = 64;

const verseScale = (text: string) => {
  const length = Math.max(1, [...text].length);
  const scale = Math.min(
    1,
    Math.max(0.42, Math.sqrt(VERSE_CHARACTER_BUDGET / length)),
  );
  return Math.round(scale * 1000) / 1000;
};

const formatSeconds = (milliseconds: number) =>
  `${Math.max(0, milliseconds / 1000).toFixed(milliseconds < 10000 ? 1 : 0)}초`;

/** 재생 순서상 position번째에 놓인 말씀입니다. */
function verseAt(order: number[], position: number): Verse {
  const list = order.length > 0 ? order : [0];
  const slot = ((position % list.length) + list.length) % list.length;
  return VERSES[list[slot]] ?? VERSES[0];
}

/**
 * 말씀 한 겹입니다. 어절마다 시간차를 준 CSS 애니메이션으로 나타나고
 * 사라집니다. 진행률을 매 프레임 계산하지 않으므로 화면이 60fps로
 * 부드럽게 움직입니다.
 */
function VerseLayer({
  verse,
  role,
  transitionMs,
  animate,
}: {
  verse: Verse;
  role: VerseRole;
  transitionMs: number;
  animate: boolean;
}) {
  // 마운트 시점의 값만 기억합니다. 애니메이션이 도는 중에 설정이 바뀌어도
  // 다시 처음부터 재생되지 않습니다.
  const [entrance] = useState(animate);
  const [lockedTransitionMs] = useState(transitionMs);

  const words = useMemo(() => splitWords(verse.text), [verse.text]);
  // 마지막 칸은 구절 출처 자리입니다.
  const steps = useMemo(
    () => wordSchedule(words, verse.reference, lockedTransitionMs, role),
    [words, verse.reference, lockedTransitionMs, role],
  );
  const moving = role === "leaving" || entrance;

  const stepStyle = (index: number): CSSProperties => {
    const step = steps[index];
    return {
      "--word-delay": `${step.delayMs}ms`,
      "--word-duration": `${step.durationMs}ms`,
    } as CSSProperties;
  };

  return (
    <article
      className={`verse-layer ${
        moving ? (role === "leaving" ? "is-leaving" : "is-entering") : ""
      }`}
      style={{ "--verse-scale": verseScale(verse.text) } as CSSProperties}
      aria-hidden={role === "leaving" ? "true" : undefined}
    >
      <p>
        {words.map((word, index) => (
          <Fragment key={`${index}-${word}`}>
            {index > 0 ? " " : null}
            <span className="verse-word" style={stepStyle(index)}>
              {word}
            </span>
          </Fragment>
        ))}
      </p>
      <span className="verse-reference" style={stepStyle(words.length)}>
        {verse.reference}
      </span>
    </article>
  );
}

function ArtworkStage({
  engine,
  settings,
  order,
  rawPresent,
  displayOnly,
}: {
  engine: PresenceEngineState;
  settings: ArtworkSettings;
  order: number[];
  rawPresent: boolean;
  displayOnly?: boolean;
}) {
  const timing = toTiming(settings);
  const transitionProgress = getTransitionProgress(engine, timing);
  const chargeProgress = getChargeProgress(engine, timing);
  const current = verseAt(order, engine.orderIndex);
  const previous = verseAt(order, engine.previousOrderIndex);

  const isTransitioning = engine.phase === "transitioning";
  // 두 구절이 교차하는 순간 배경 빛이 한 번 부풀어 오릅니다.
  const bloom = isTransitioning ? Math.sin(transitionProgress * Math.PI) : 0;

  const stageStyle = {
    // 배경 빛은 계속 이어지는 값이라 그대로 씁니다. 경계가 없어 흔들림이
    // 드러나지 않으므로 점처럼 끊어 셀 이유가 없습니다.
    "--ambient-strength": Math.max(0.08, chargeProgress, bloom),
    "--transition-bloom": bloom,
  } as CSSProperties;

  const total = Math.max(1, order.length);
  const pad = String(total).length;

  // 머무름은 채워지는 막대가 아니라 하나씩 놓이는 점으로 셉니다.
  // 이유는 app/lib/dwell-marks.ts 를 보세요.
  const marks = markCount(settings.requiredPresenceSeconds);
  const lit = litMarks(engine.chargeMs, settings.requiredPresenceSeconds);

  return (
    <section
      className={`artwork-stage ${rawPresent ? "is-sensing" : ""} ${
        displayOnly ? "is-display-only" : ""
      }`}
      style={stageStyle}
      data-testid="artwork-stage"
      aria-label="말씀 작품 화면"
    >
      <div className="ambient ambient-one" aria-hidden="true" />
      <div className="ambient ambient-two" aria-hidden="true" />
      <div className="grain" aria-hidden="true" />

      {/* 낭독 영역은 구절이 바뀌어도 유지되도록 바깥에 둡니다. */}
      <div className="verse-frame" aria-live="polite">
        {isTransitioning && (
          <VerseLayer
            key={`leaving-${previous.id}-${engine.previousOrderIndex}`}
            verse={previous}
            role="leaving"
            transitionMs={timing.transitionMs}
            animate
          />
        )}
        {/* key를 구절마다 바꿔, 새 구절이 들어올 때마다 어절 애니메이션이
            처음부터 재생되게 합니다. */}
        <VerseLayer
          key={`entering-${current.id}-${engine.orderIndex}`}
          verse={current}
          role="entering"
          transitionMs={timing.transitionMs}
          animate={isTransitioning}
        />
      </div>

      <div className="stage-foot">
        <span className="stage-index">
          {String(engine.orderIndex + 1).padStart(pad, "0")} / {total}
        </span>
        <span className="presence-whisper">
          <i aria-hidden="true" />
          {engine.confirmedPresent ? "presence" : "stillness"}
        </span>
      </div>
      <div
        className={`dwell-marks ${lit >= marks ? "is-complete" : ""}`}
        aria-hidden="true"
      >
        {Array.from({ length: marks }, (_, index) => (
          <span
            key={index}
            className={`dwell-mark ${index < lit ? "is-lit" : ""}`}
            // 안쪽에서 바깥으로 갈수록 착지가 아주 조금씩 늦습니다.
            style={{ "--mark-index": index } as CSSProperties}
          />
        ))}
      </div>
    </section>
  );
}

function RangeSetting({
  label,
  hint,
  value,
  min,
  max,
  step,
  unit,
  onChange,
}: {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="range-setting">
      <span>
        <b>{label}</b>
        <output>
          {value}
          {unit}
        </output>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <small>{hint}</small>
    </label>
  );
}

export function PresenceArtwork({
  displayOnly = false,
}: {
  displayOnly?: boolean;
}) {
  const [settings, setSettings] = useState<ArtworkSettings>(BASE_SETTINGS);
  const [engine, setEngine] = useState<PresenceEngineState>(() =>
    createPresenceEngine(),
  );
  const [inputMode, setInputMode] = useState<InputMode>("manual");
  const [manualPresent, setManualPresent] = useState(false);
  const [rawPresent, setRawPresent] = useState(false);
  const [people, setPeople] = useState<PersonBox[]>([]);
  const [modelStatus, setModelStatus] = useState<ModelStatus>("idle");
  const [mediaReady, setMediaReady] = useState(false);
  const [failure, setFailure] = useState<FailureNote | null>(null);
  const [operationNotice, setOperationNotice] = useState("");
  const [cameraDevices, setCameraDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedCamera, setSelectedCamera] = useState("");
  const [videoName, setVideoName] = useState("");
  const [videoAspect, setVideoAspect] = useState(16 / 9);
  const [showDisplayPrompt, setShowDisplayPrompt] = useState(displayOnly);
  const [pendingTracks, setPendingTracks] = useState(0);
  const [movingTracks, setMovingTracks] = useState(0);
  const [background, setBackground] = useState({
    coverage: 0,
    occupied: false,
    relearning: false,
    ready: false,
  });
  // 전시 시작 전에 등록해 두는 "사람이 아닌 것들"의 자리
  const [ignoreZones, setIgnoreZones] = useState<PersonBox[]>([]);
  // 관객이 서는 구역. 이 부분만 잘라서 AI에 넘깁니다.
  const [region, setRegion] = useState<DetectionRegion>(FULL_REGION);
  // 구역을 끌어서 그리는 중일 때의 시작·현재 지점
  const [drag, setDrag] = useState<{
    start: { x: number; y: number };
    end: { x: number; y: number };
  } | null>(null);
  const [inferenceTiming, setInferenceTiming] =
    useState<InferenceTiming>(createInferenceTiming);
  const [diagnostics, setDiagnostics] = useState<TrackerDiagnostics | null>(
    null,
  );
  const [activeDelegate, setActiveDelegate] = useState<DetectorDelegate | null>(
    null,
  );
  // 서버와 첫 화면이 같아야 하므로 순서대로 시작한 뒤, 화면이 뜬 다음
  // 저장된 순서를 불러오거나 무작위로 섞습니다.
  const [order, setOrder] = useState<number[]>(() =>
    createSequentialOrder(VERSES.length),
  );
  const [orderMode, setOrderMode] = useState<VerseOrderMode>("shuffled");

  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const detectorRef = useRef<BrowserPersonDetector | null>(null);
  const detectorPromiseRef = useRef<Promise<void> | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const objectUrlRef = useRef("");
  const rawPresentRef = useRef(false);
  const settingsRef = useRef(settings);
  const settingsLoadedRef = useRef(false);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const mediaOperationRef = useRef(0);
  const trackerRef = useRef(createTrackerState());
  const orderRef = useRef(order);
  const orderLoadedRef = useRef(false);
  const displayWindowRef = useRef<Window | null>(null);
  const cameraRetryRef = useRef({ attempt: 0, timer: 0 });
  const ignoreZonesRef = useRef<PersonBox[]>([]);
  const regionRef = useRef<DetectionRegion>(FULL_REGION);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const backgroundRef = useRef(createBackgroundState());
  const backgroundHeldRef = useRef(false);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const startCameraRef = useRef<((deviceId?: string) => void) | null>(null);

  const timing = useMemo(() => toTiming(settings), [settings]);
  const headroom = useMemo(
    () => describeHeadroom(inferenceTiming, settings.detectionIntervalMs),
    [inferenceTiming, settings.detectionIntervalMs],
  );
  const chargeProgress = getChargeProgress(engine, timing);
  const peopleCount =
    inputMode === "manual" ? (manualPresent ? 1 : 0) : people.length;
  const latestStateMessageRef = useRef<DisplayMessage>({
    type: "state",
    engine,
    rawPresent,
  });

  const updateRawPresence = useCallback((present: boolean) => {
    rawPresentRef.current = present;
    setRawPresent(present);
  }, []);

  useEffect(() => {
    settingsRef.current = settings;
    if (!displayOnly && settingsLoadedRef.current) {
      window.localStorage.setItem(
        ARTWORK_META.storageKey,
        JSON.stringify(settings),
      );
    }
  }, [displayOnly, settings]);

  useEffect(() => {
    latestStateMessageRef.current = { type: "state", engine, rawPresent };
  }, [engine, rawPresent]);

  useEffect(() => {
    ignoreZonesRef.current = ignoreZones;
    if (!displayOnly) {
      window.localStorage.setItem(
        ARTWORK_META.ignoreZoneStorageKey,
        JSON.stringify(ignoreZones),
      );
    }
  }, [displayOnly, ignoreZones]);

  useEffect(() => {
    regionRef.current = region;
    // 보는 구역이 달라지면 기억해 둔 빈 화면은 더 이상 맞지 않습니다.
    // 그대로 두면 구역 전체가 "배경과 다름"으로 잡힙니다.
    backgroundRef.current = createBackgroundState();
    backgroundHeldRef.current = false;
    if (!displayOnly) {
      window.localStorage.setItem(
        ARTWORK_META.regionStorageKey,
        JSON.stringify(region),
      );
    }
  }, [displayOnly, region]);

  useEffect(() => {
    if (displayOnly) return;
    const stored = window.localStorage.getItem(ARTWORK_META.regionStorageKey);
    if (!stored) return;
    try {
      const parsed: unknown = JSON.parse(stored);
      const restored = normalizeRegion(parsed);
      const timer = window.setTimeout(() => setRegion(restored), 0);
      return () => window.clearTimeout(timer);
    } catch {
      window.localStorage.removeItem(ARTWORK_META.regionStorageKey);
    }
  }, [displayOnly]);

  useEffect(() => {
    if (displayOnly) return;
    const stored = window.localStorage.getItem(
      ARTWORK_META.ignoreZoneStorageKey,
    );
    if (!stored) return;
    try {
      const parsed: unknown = JSON.parse(stored);
      if (!Array.isArray(parsed)) return;
      const zones = parsed.filter(
        (zone): zone is PersonBox =>
          typeof zone === "object" &&
          zone !== null &&
          ["x", "y", "width", "height"].every(
            (key) => typeof (zone as Record<string, unknown>)[key] === "number",
          ),
      );
      const timer = window.setTimeout(() => setIgnoreZones(zones), 0);
      return () => window.clearTimeout(timer);
    } catch {
      window.localStorage.removeItem(ARTWORK_META.ignoreZoneStorageKey);
    }
  }, [displayOnly]);

  useEffect(() => {
    orderRef.current = order;
    if (!displayOnly && orderLoadedRef.current) {
      window.localStorage.setItem(
        ARTWORK_META.orderStorageKey,
        JSON.stringify({ mode: orderMode, order }),
      );
    }
  }, [displayOnly, order, orderMode]);

  useEffect(() => {
    if (displayOnly) {
      orderLoadedRef.current = true;
      return;
    }

    const stored = window.localStorage.getItem(ARTWORK_META.orderStorageKey);
    let restored: number[] | null = null;
    let mode: VerseOrderMode = "shuffled";

    if (stored) {
      try {
        const parsed = JSON.parse(stored) as {
          mode?: unknown;
          order?: unknown;
        };
        mode = parsed.mode === "sequential" ? "sequential" : "shuffled";
        restored = normalizeOrder(parsed.order, VERSES.length);
      } catch {
        window.localStorage.removeItem(ARTWORK_META.orderStorageKey);
      }
    }

    // 저장된 순서가 없으면 무작위로 섞어 시작합니다. 서버가 그린 첫
    // 화면과 어긋나지 않도록 화면이 뜬 다음에 바꿉니다.
    const next =
      restored ??
      (mode === "sequential"
        ? createSequentialOrder(VERSES.length)
        : createShuffledOrder(VERSES.length));

    const timer = window.setTimeout(() => {
      setOrderMode(mode);
      setOrder(next);
      setEngine(createPresenceEngine());
    }, 0);
    orderLoadedRef.current = true;
    return () => window.clearTimeout(timer);
  }, [displayOnly]);

  useEffect(() => {
    if (displayOnly) return;
    const stored = window.localStorage.getItem(ARTWORK_META.storageKey);
    if (!stored) {
      settingsLoadedRef.current = true;
      return;
    }
    try {
      // 저장된 값은 손으로 고칠 수 있으므로 그대로 믿지 않습니다.
      const storedSettings = normalizeSettings(
        JSON.parse(stored),
        BASE_SETTINGS,
      );
      const timer = window.setTimeout(() => setSettings(storedSettings), 0);
      settingsLoadedRef.current = true;
      return () => window.clearTimeout(timer);
    } catch {
      window.localStorage.removeItem(ARTWORK_META.storageKey);
    }
    settingsLoadedRef.current = true;
  }, [displayOnly]);

  useEffect(() => {
    if (!("BroadcastChannel" in window)) return;
    const channel = new BroadcastChannel(ARTWORK_META.channelName);
    channelRef.current = channel;

    channel.onmessage = (event: MessageEvent<DisplayMessage>) => {
      const message = event.data;

      if (message.type === "request-state") {
        if (displayOnly) return;
        channel.postMessage({
          type: "settings",
          settings: settingsRef.current,
        } satisfies DisplayMessage);
        channel.postMessage({
          type: "order",
          order: orderRef.current,
        } satisfies DisplayMessage);
        channel.postMessage(latestStateMessageRef.current);
        return;
      }

      if (!displayOnly) return;
      if (message.type === "settings") {
        setSettings(normalizeSettings(message.settings, BASE_SETTINGS));
      }
      if (message.type === "order") {
        setOrder(normalizeOrder(message.order, VERSES.length));
      }
      if (message.type === "state") {
        // 형식이 다른 창에서 온 상태는 무시합니다. 화면에 NaN이 뜨거나
        // 멈추는 것보다, 마지막으로 받은 정상 상태를 유지하는 편이 낫습니다.
        if (!isPresenceEngineState(message.engine)) return;
        setEngine(message.engine);
        setRawPresent(message.rawPresent === true);
      }
    };

    if (displayOnly) {
      channel.postMessage({ type: "request-state" } satisfies DisplayMessage);
    }

    return () => {
      channel.close();
      channelRef.current = null;
    };
  }, [displayOnly]);

  useEffect(() => {
    if (displayOnly) return;
    channelRef.current?.postMessage({
      type: "state",
      engine,
      rawPresent,
    } satisfies DisplayMessage);
  }, [displayOnly, engine, rawPresent]);

  useEffect(() => {
    if (displayOnly) return;
    channelRef.current?.postMessage({
      type: "settings",
      settings,
    } satisfies DisplayMessage);
  }, [displayOnly, settings]);

  useEffect(() => {
    if (displayOnly) return;
    channelRef.current?.postMessage({
      type: "order",
      order,
    } satisfies DisplayMessage);
  }, [displayOnly, order]);

  useEffect(() => {
    if (displayOnly) return;
    let lastTick = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const delta = Math.min(1000, now - lastTick);
      lastTick = now;
      const currentTiming = toTiming(settingsRef.current);

      setEngine((current) =>
        advancePresenceEngine(
          current,
          rawPresentRef.current,
          delta,
          currentTiming,
          orderRef.current.length,
        ),
      );
    }, 100);

    return () => window.clearInterval(timer);
  }, [displayOnly]);

  const stopMedia = useCallback(() => {
    mediaOperationRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;

    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = "";
    }

    const video = videoRef.current;
    if (video) {
      video.pause();
      video.srcObject = null;
      video.removeAttribute("src");
      video.load();
    }

    setMediaReady(false);
    trackerRef.current = createTrackerState();
    setPeople([]);
    setPendingTracks(0);
    setMovingTracks(0);
    updateRawPresence(false);
  }, [updateRawPresence]);

  useEffect(
    () => () => {
      mediaOperationRef.current += 1;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      detectorRef.current?.close();
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    },
    [],
  );

  /**
   * 영상을 작게 줄여 흑백 밝기 배열로 뽑습니다. 96×72면 7천 픽셀도
   * 안 되므로 계산 부담이 거의 없습니다.
   */
  const sampleGrayscale = useCallback(
    (video: HTMLVideoElement, region: DetectionRegion): Uint8Array | null => {
      if (!video.videoWidth || !video.videoHeight) return null;

      let canvas = sampleCanvasRef.current;
      if (!canvas) {
        canvas = document.createElement("canvas");
        canvas.width = BACKGROUND_SAMPLE_WIDTH;
        canvas.height = BACKGROUND_SAMPLE_HEIGHT;
        sampleCanvasRef.current = canvas;
      }

      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;

      try {
        // 배경 비교도 AI와 같은 구역만 봅니다. 구역 밖 통로를 지나는
        // 사람이 "자리를 차지했다"로 잡히면 안 됩니다.
        const { sx, sy, sw, sh } = toSourceRect(
          region,
          video.videoWidth,
          video.videoHeight,
        );
        ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
        const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const gray = new Uint8Array(canvas.width * canvas.height);
        for (let i = 0, p = 0; i < gray.length; i += 1, p += 4) {
          // 사람 눈이 느끼는 밝기에 맞춘 가중 평균입니다.
          gray[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
        }
        return gray;
      } catch {
        // 다른 출처의 영상은 픽셀을 읽을 수 없습니다. 그때는 배경 차분
        // 없이 AI 판단만으로 계속 작동합니다.
        return null;
      }
    },
    [],
  );

  const ensureDetector = useCallback(async () => {
    if (detectorRef.current) return;
    if (detectorPromiseRef.current) return detectorPromiseRef.current;

    setModelStatus("loading");
    setFailure(null);
    const detector = new BrowserPersonDetector();
    detectorPromiseRef.current = detector
      .load()
      .then(() => {
        detectorRef.current = detector;
        setModelStatus("ready");
      })
      .catch((error: unknown) => {
        detector.close();
        setModelStatus("error");
        setFailure(modelFailureNote(error));
        throw error;
      })
      .finally(() => {
        detectorPromiseRef.current = null;
      });

    return detectorPromiseRef.current;
  }, []);

  useEffect(() => {
    if (
      displayOnly ||
      inputMode === "manual" ||
      !mediaReady ||
      modelStatus !== "ready"
    ) {
      return;
    }

    let lastDetectionAt = 0;
    let lastVideoTime = -1;
    // 감지가 한 번이라도 성공했는지. 한 번도 못 했다면 모델이 사람을
    // 놓치는 게 아니라 인식 자체가 돌지 않는 것이므로 다르게 안내합니다.
    let everSucceeded = false;
    const startedAt = performance.now();

    const detect = () => {
      const now = performance.now();
      const video = videoRef.current;
      const detector = detectorRef.current;
      const currentSettings = settingsRef.current;

      if (
        video &&
        detector &&
        !video.paused &&
        video.currentTime !== lastVideoTime &&
        now - lastDetectionAt >= currentSettings.detectionIntervalMs
      ) {
        lastDetectionAt = now;
        lastVideoTime = video.currentTime;
        try {
          // 한 프레임의 판단을 그대로 쓰지 않고, 여러 프레임에 걸쳐 같은
          // 자리에서 반복해 보인 대상만 사람으로 확정합니다.
          trackerRef.current = advanceTracker(
            trackerRef.current,
            detector.detect(video, now, regionRef.current),
            toTrackerConfig(currentSettings, ignoreZonesRef.current),
          );
          setInferenceTiming(detector.inferenceTiming);
          setPeople(getConfirmedPeople(trackerRef.current));
          setPendingTracks(countPendingTracks(trackerRef.current));
          setMovingTracks(countMovingTracks(trackerRef.current));
          setDiagnostics(trackerRef.current.diagnostics);
          setActiveDelegate(detector.activeDelegate);
          everSucceeded = true;

          // 고정된 카메라의 빈 화면과 비교해, 그 자리에 무언가 남아
          // 있는지도 함께 봅니다. AI가 가만히 서 있는 사람을 놓치는
          // 순간에도 머무름이 끊기지 않게 하는 신호입니다.
          const gray = sampleGrayscale(video, regionRef.current);
          if (gray) {
            backgroundRef.current = advanceBackground(
              backgroundRef.current,
              gray,
              toBackgroundConfig(currentSettings),
            );
            const bg = backgroundRef.current;
            setBackground({
              coverage: bg.coverage,
              occupied: bg.occupied,
              relearning: bg.relearning,
              ready: isBackgroundReady(bg),
            });
          }

          // 말씀을 넘기는 판단은 "한자리에 머문 사람"만 씁니다. 지나가거나
          // 뛰어다니는 사람은 박스로는 보이지만 머무름을 쌓지 않습니다.
          const settled = getSettledPeople(trackerRef.current);
          const resolved = resolvePresence(
            backgroundHeldRef.current,
            settled.length,
            backgroundRef.current.occupied,
          );
          backgroundHeldRef.current = resolved.held;
          updateRawPresence(resolved.present);
          // 일시적인 오류로 남은 안내문은 정상 감지가 돌아오면 지웁니다.
          setFailure((current) => (current ? null : current));
        } catch (error) {
          trackerRef.current = createTrackerState();
          setPeople([]);
          setPendingTracks(0);
          setMovingTracks(0);
          updateRawPresence(false);
          setFailure(
            detectionFailureNote(error, detector.activeDelegate),
          );
        }
      } else if (
        video &&
        now - lastDetectionAt >
          Math.max(1500, currentSettings.detectionIntervalMs * 5)
      ) {
        // 카메라 케이블이 빠지거나 영상이 정지되면 마지막 감지 결과가
        // 화면에 영구히 남지 않도록 안전하게 "사람 없음"으로 되돌립니다.
        lastDetectionAt = now;
        trackerRef.current = createTrackerState();
        setPeople([]);
        setPendingTracks(0);
        setMovingTracks(0);
        updateRawPresence(false);
      }

      // 스스로 고칠 수 없는 상태가 되면 그렇게 알립니다. 이 확인이 없으면
      // 화면이 "복구 중"에서 영원히 멈춥니다.
      if (detector?.health === "broken") {
        setFailure(detectorBrokenNote());
      } else if (!everSucceeded && now - startedAt > 6000) {
        setFailure((current) => current ?? noDetectionYetNote());
      }
    };

    const timer = window.setInterval(detect, 100);
    return () => {
      window.clearInterval(timer);
      // 입력을 바꾸면 이전 화면에서 쌓은 추적 기록과 배경을 버립니다.
      trackerRef.current = createTrackerState();
      backgroundRef.current = createBackgroundState();
      backgroundHeldRef.current = false;
    };
  }, [
    displayOnly,
    inputMode,
    mediaReady,
    modelStatus,
    sampleGrayscale,
    updateRawPresence,
  ]);

  const selectManualMode = useCallback(() => {
    stopMedia();
    setInputMode("manual");
    setFailure(null);
    updateRawPresence(manualPresent);
  }, [manualPresent, stopMedia, updateRawPresence]);

  const toggleManualPresence = useCallback(() => {
    setManualPresent((current) => {
      const next = !current;
      updateRawPresence(next);
      return next;
    });
  }, [updateRawPresence]);

  useEffect(() => {
    if (displayOnly || inputMode !== "manual") return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        event.code === "Space" &&
        !target?.matches("input, button, select, textarea")
      ) {
        event.preventDefault();
        toggleManualPresence();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [displayOnly, inputMode, toggleManualPresence]);

  const handleVideoFile = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const input = event.currentTarget;
      const file = input.files?.[0];
      if (!file) return;

      stopMedia();
      const operationId = mediaOperationRef.current;
      setInputMode("video");
      setVideoName(file.name);
      setFailure(null);

      let objectUrl = "";
      try {
        await ensureDetector();
        if (operationId !== mediaOperationRef.current) return;

        const video = videoRef.current;
        if (!video) throw new Error("영상 화면을 준비하지 못했습니다.");

        objectUrl = URL.createObjectURL(file);
        objectUrlRef.current = objectUrl;
        video.src = objectUrl;
        video.loop = true;
        video.muted = true;
        video.playsInline = true;
        await video.play();
        if (operationId !== mediaOperationRef.current) {
          if (objectUrlRef.current === objectUrl) objectUrlRef.current = "";
          if (video.src === objectUrl) {
            video.pause();
            video.removeAttribute("src");
            video.load();
          }
          URL.revokeObjectURL(objectUrl);
          return;
        }

        setVideoAspect(video.videoWidth / Math.max(1, video.videoHeight));
        setMediaReady(true);
      } catch (error) {
        if (operationId !== mediaOperationRef.current) return;
        if (objectUrl) {
          if (objectUrlRef.current === objectUrl) objectUrlRef.current = "";
          URL.revokeObjectURL(objectUrl);
        }
        const video = videoRef.current;
        if (video?.src === objectUrl) {
          video.pause();
          video.removeAttribute("src");
          video.load();
        }
        setMediaReady(false);
        setFailure(videoFailureNote(error));
      } finally {
        input.value = "";
      }
    },
    [ensureDetector, stopMedia],
  );

  /**
   * 무인 운영 중 카메라가 빠지거나 잠들면 사람이 와서 누를 수 없습니다.
   * 그래서 일정 간격으로 스스로 다시 연결해 봅니다.
   */
  const scheduleCameraRetry = useCallback((deviceId?: string) => {
    const state = cameraRetryRef.current;
    state.attempt += 1;
    setMediaReady(false);
    setPeople([]);
    updateRawPresence(false);
    setFailure(cameraLostNote(state.attempt, CAMERA_RETRY_LIMIT));

    if (state.attempt > CAMERA_RETRY_LIMIT) return;
    window.clearTimeout(state.timer);
    state.timer = window.setTimeout(() => {
      startCameraRef.current?.(deviceId);
    }, CAMERA_RETRY_DELAY_MS);
  }, [updateRawPresence]);

  const startCamera = useCallback(
    async (deviceId?: string) => {
      stopMedia();
      const operationId = mediaOperationRef.current;
      setInputMode("camera");
      setFailure(null);

      let ownedStream: MediaStream | null = null;
      const releaseOwnedStream = () => {
        if (!ownedStream) return;
        ownedStream.getTracks().forEach((track) => track.stop());
        if (streamRef.current === ownedStream) streamRef.current = null;
        const video = videoRef.current;
        if (video?.srcObject === ownedStream) {
          video.pause();
          video.srcObject = null;
        }
      };

      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error(
            "이 브라우저에서는 카메라를 사용할 수 없습니다. HTTPS 또는 localhost에서 열어주세요.",
          );
        }

        await ensureDetector();
        if (operationId !== mediaOperationRef.current) return;

        ownedStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: deviceId
            ? {
                deviceId: { exact: deviceId },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              }
            : {
                facingMode: { ideal: "environment" },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
        });
        if (operationId !== mediaOperationRef.current) {
          releaseOwnedStream();
          return;
        }

        streamRef.current = ownedStream;
        ownedStream.getVideoTracks().forEach((track) => {
          const clearStalePresence = () => {
            setPeople([]);
            updateRawPresence(false);
          };
          const handleTrackEnded = () => {
            if (operationId !== mediaOperationRef.current) return;
            clearStalePresence();
            setMediaReady(false);
            scheduleCameraRetry(deviceId);
          };
          track.addEventListener("ended", handleTrackEnded);
          track.addEventListener("mute", clearStalePresence);
        });
        const video = videoRef.current;
        if (!video) throw new Error("카메라 화면을 준비하지 못했습니다.");
        video.srcObject = ownedStream;
        video.muted = true;
        video.playsInline = true;
        await video.play();
        if (operationId !== mediaOperationRef.current) {
          releaseOwnedStream();
          return;
        }

        setVideoAspect(video.videoWidth / Math.max(1, video.videoHeight));
        setMediaReady(true);

        try {
          const devices = (
            await navigator.mediaDevices.enumerateDevices()
          ).filter((item) => item.kind === "videoinput");
          if (operationId !== mediaOperationRef.current) {
            releaseOwnedStream();
            return;
          }
          setCameraDevices(devices);
        } catch {
          // 장치 이름 목록을 가져오지 못해도 이미 연결된 카메라는 유지합니다.
        }

        if (operationId !== mediaOperationRef.current) {
          releaseOwnedStream();
          return;
        }
        const activeDeviceId = ownedStream
          .getVideoTracks()[0]
          ?.getSettings().deviceId;
        if (activeDeviceId) setSelectedCamera(activeDeviceId);
        // 연결에 성공했으니 자동 재연결 기록을 지웁니다.
        window.clearTimeout(cameraRetryRef.current.timer);
        cameraRetryRef.current.attempt = 0;
      } catch (error) {
        if (operationId !== mediaOperationRef.current) {
          releaseOwnedStream();
          return;
        }
        releaseOwnedStream();
        setMediaReady(false);
        setPeople([]);
        updateRawPresence(false);
        setFailure(cameraFailureNote(error));
      }
    },
    [ensureDetector, scheduleCameraRetry, stopMedia, updateRawPresence],
  );

  // 자동 재연결이 최신 startCamera를 부를 수 있게 연결해 둡니다.
  useEffect(() => {
    startCameraRef.current = (deviceId) => {
      void startCamera(deviceId);
    };
  }, [startCamera]);

  useEffect(
    () => () => {
      window.clearTimeout(cameraRetryRef.current.timer);
    },
    [],
  );

  const updateSetting = (key: keyof ArtworkSettings, value: number) => {
    setSettings((current) => ({
      ...current,
      [key]: clampSetting(key, value, current[key]),
    }));
  };

  /**
   * 순서를 바꿔도 지금 보이는 구절은 그대로 유지합니다. 운영 중에 목록을
   * 손봐도 화면이 갑자기 튀지 않습니다.
   */
  const applyOrder = (next: number[], mode?: VerseOrderMode) => {
    const currentVerseIndex = order[engine.orderIndex] ?? 0;
    setOrder(next);
    if (mode) setOrderMode(mode);
    setEngine((current) => ({
      ...current,
      orderIndex: findOrderPosition(next, currentVerseIndex),
      previousOrderIndex: findOrderPosition(next, currentVerseIndex),
    }));
  };

  const shuffleOrder = () => {
    applyOrder(createShuffledOrder(VERSES.length), "shuffled");
  };

  const resetOrder = () => {
    applyOrder(createSequentialOrder(VERSES.length), "sequential");
  };

  const moveVerse = (position: number, offset: number) => {
    applyOrder(moveOrderItem(order, position, position + offset));
  };

  const jumpToPosition = (position: number) => {
    setEngine((current) => ({
      ...current,
      phase: "transitioning",
      previousOrderIndex: current.orderIndex,
      orderIndex: position,
      transitionElapsedMs: 0,
      cooldownRemainingMs: 0,
    }));
  };

  /** 영상 좌표의 상자를 미리보기 안의 자리로 옮겨 그립니다. */
  const detectionBoxStyle = (box: DetectionRegion): CSSProperties => {
    const placed = frameToPreview(box, videoAspect);
    return {
      left: `${placed.x * 100}%`,
      top: `${placed.y * 100}%`,
      width: `${placed.width * 100}%`,
      height: `${placed.height * 100}%`,
    };
  };

  const regionBoxStyle = detectionBoxStyle;

  /** 미리보기에서 누른 자리를 영상 비율(0~1) 좌표로 되돌립니다. */
  const pointerRatio = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return previewToFrame(
      {
        x: (event.clientX - rect.left) / Math.max(1, rect.width),
        y: (event.clientY - rect.top) / Math.max(1, rect.height),
      },
      videoAspect,
    );
  };

  /**
   * PPT 발표 모드처럼, 관객용 창을 두 번째 화면(세로 모니터)에 바로
   * 띄웁니다. Window Management 권한을 주면 화면을 스스로 찾아 옮기고,
   * 권한이 없거나 지원하지 않는 브라우저에서는 일반 창으로 열립니다.
   */
  const openDisplayWindow = async () => {
    const displayUrl = new URL(window.location.href);
    displayUrl.searchParams.set("display", "1");

    let placement = "popup=yes,width=1280,height=800";
    let target: {
      left: number;
      top: number;
      width: number;
      height: number;
    } | null = null;
    let notice = "";

    type ScreenDetailed = {
      availLeft: number;
      availTop: number;
      availWidth: number;
      availHeight: number;
      isPrimary: boolean;
    };
    type ScreenDetails = {
      screens: ScreenDetailed[];
      currentScreen: ScreenDetailed;
    };
    const api = window as unknown as {
      getScreenDetails?: () => Promise<ScreenDetails>;
    };

    if (typeof api.getScreenDetails === "function") {
      try {
        const details = await api.getScreenDetails();
        // 지금 제어판이 있는 화면이 아닌 다른 화면 중, 가장 세로로 긴 것을
        // 관객용으로 씁니다.
        const others = details.screens.filter(
          (screen) => screen !== details.currentScreen,
        );
        const chosen = others.sort(
          (a, b) =>
            b.availHeight / Math.max(1, b.availWidth) -
            a.availHeight / Math.max(1, a.availWidth),
        )[0];

        if (chosen) {
          target = {
            left: chosen.availLeft,
            top: chosen.availTop,
            width: chosen.availWidth,
            height: chosen.availHeight,
          };
          placement = `popup=yes,left=${target.left},top=${target.top},width=${target.width},height=${target.height}`;
        } else {
          notice =
            "두 번째 화면을 찾지 못했습니다. 모니터를 확장 모드로 연결한 뒤 다시 눌러주세요.";
        }
      } catch {
        notice =
          "화면 배치 권한이 없어 일반 창으로 열었습니다. 창을 세로 모니터로 옮기고 전체 화면을 눌러주세요.";
      }
    } else {
      notice =
        "이 브라우저는 자동 화면 배치를 지원하지 않습니다. 창을 세로 모니터로 옮기고 전체 화면을 눌러주세요.";
    }

    const child = window.open(displayUrl, "moment-artwork-display", placement);
    if (!child) {
      setOperationNotice(
        "관객용 창이 차단되었습니다. 팝업을 허용하고 다시 시도해주세요.",
      );
      return;
    }

    displayWindowRef.current = child;
    if (target) {
      // 창이 만들어진 뒤 한 번 더 옮깁니다. 일부 브라우저는 window.open의
      // 위치 지정을 무시합니다.
      try {
        child.moveTo(target.left, target.top);
        child.resizeTo(target.width, target.height);
      } catch {
        // 옮기지 못해도 창 자체는 열려 있으므로 그대로 둡니다.
      }
    }
    setOperationNotice(notice);
  };

  const closeDisplayWindow = () => {
    displayWindowRef.current?.close();
    displayWindowRef.current = null;
    setOperationNotice("");
  };

  const enterFullscreen = async () => {
    try {
      await stageRef.current?.requestFullscreen();
      setOperationNotice("");
    } catch {
      setOperationNotice("전체 화면을 시작하지 못했습니다.");
    }
  };

  const enterDisplayFullscreen = async () => {
    try {
      await document.documentElement.requestFullscreen();
      setShowDisplayPrompt(false);
      setOperationNotice("");
    } catch {
      setOperationNotice(
        "전체 화면을 시작하지 못했습니다. 브라우저 메뉴에서 전체 화면을 선택해주세요.",
      );
    }
  };

  if (displayOnly) {
    return (
      <main className="display-shell">
        <ArtworkStage
          engine={engine}
          settings={settings}
          order={order}
          rawPresent={rawPresent}
          displayOnly
        />
        {showDisplayPrompt && (
          <aside className="display-start" role="dialog" aria-modal="true">
            <div>
              <span>관객용 화면</span>
              <h1>작품을 전체 화면으로 시작할까요?</h1>
              <p>종료하려면 Esc 키를 누르세요.</p>
              {operationNotice && (
                <p className="display-start-error" role="alert">
                  {operationNotice}
                </p>
              )}
              <div>
                <button
                  type="button"
                  className="button-primary"
                  onClick={enterDisplayFullscreen}
                >
                  전체 화면 시작
                </button>
                <button
                  type="button"
                  className="button-quiet"
                  onClick={() => setShowDisplayPrompt(false)}
                >
                  지금은 창으로 보기
                </button>
              </div>
            </div>
          </aside>
        )}
      </main>
    );
  }

  const phaseDetail =
    engine.phase === "warming"
      ? `${formatSeconds(engine.presenceRunMs)} / ${settings.warmupSeconds}초`
      : engine.phase === "cooldown"
        ? `${formatSeconds(engine.cooldownRemainingMs)} 남음`
        : engine.phase === "transitioning"
          ? `${Math.round(getTransitionProgress(engine, timing) * 100)}%`
          : `${Math.round(chargeProgress * 100)}%`;

  return (
    <main className="control-shell">
      <header className="app-header">
        <div className="brand-lockup">
          <span>{ARTWORK_META.title}</span>
          <p>{ARTWORK_META.subtitle}</p>
        </div>
        <div className="header-actions">
          <button
            className="button-quiet"
            type="button"
            onClick={enterFullscreen}
          >
            미리보기 전체 화면
          </button>
          <button
            className="button-quiet"
            type="button"
            onClick={closeDisplayWindow}
          >
            관객용 화면 닫기
          </button>
          <button
            className="button-primary"
            type="button"
            onClick={openDisplayWindow}
            data-testid="open-display"
          >
            세로 화면에 관객용 열기
          </button>
        </div>
      </header>
      {operationNotice && (
        <p className="operation-notice" role="alert">
          {operationNotice}
        </p>
      )}

      <div className="workspace">
        <section className="preview-column">
          <div className="stage-wrap is-portrait-preview" ref={stageRef}>
            <ArtworkStage
              engine={engine}
              settings={settings}
              order={order}
              rawPresent={rawPresent}
            />
          </div>

          <div className="preview-status" aria-live="polite">
            <div
              className={`phase-dot phase-${engine.phase}`}
              aria-hidden="true"
            />
            <div>
              <span>현재 상태</span>
              <b>{PHASE_LABEL[engine.phase]}</b>
            </div>
            <strong>{phaseDetail}</strong>
          </div>
        </section>

        <aside className="control-panel" aria-label="작품 제어판">
          <section className="panel-section">
            <div className="section-heading">
              <div>
                <span>01</span>
                <h2>입력 선택</h2>
              </div>
              <small>영상은 저장되지 않습니다</small>
            </div>

            <div className="mode-tabs" role="group" aria-label="입력 방식">
              <button
                type="button"
                className={inputMode === "manual" ? "is-active" : ""}
                onClick={selectManualMode}
                data-testid="mode-manual"
              >
                수동
              </button>
              <button
                type="button"
                className={inputMode === "video" ? "is-active" : ""}
                onClick={() => fileInputRef.current?.click()}
                data-testid="mode-video"
              >
                녹화 영상
              </button>
              <button
                type="button"
                className={inputMode === "camera" ? "is-active" : ""}
                onClick={() => startCamera()}
                data-testid="mode-camera"
              >
                카메라
              </button>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="video/*"
              className="visually-hidden"
              onChange={handleVideoFile}
              aria-label="테스트 영상 선택"
            />

            <div className="input-preview">
              <video
                ref={videoRef}
                className={inputMode === "manual" ? "is-hidden" : ""}
                playsInline
                muted
                onLoadedMetadata={(event) =>
                  setVideoAspect(
                    event.currentTarget.videoWidth /
                      Math.max(1, event.currentTarget.videoHeight),
                  )
                }
                onResize={(event) =>
                  setVideoAspect(
                    event.currentTarget.videoWidth /
                      Math.max(1, event.currentTarget.videoHeight),
                  )
                }
                onError={() => {
                  if (inputMode === "manual") return;
                  setPeople([]);
                  updateRawPresence(false);
                  setMediaReady(false);
                  if (inputMode === "camera") {
                    scheduleCameraRetry(selectedCamera || undefined);
                  } else {
                    setFailure(videoFailureNote(null));
                  }
                }}
              />

              {inputMode === "manual" && (
                <button
                  type="button"
                  className={`manual-presence ${
                    manualPresent ? "is-present" : ""
                  }`}
                  onClick={toggleManualPresence}
                  aria-pressed={manualPresent}
                  data-testid="manual-presence"
                >
                  <span className="person-mark" aria-hidden="true">
                    <i />
                    <b />
                  </span>
                  <strong>
                    {manualPresent
                      ? "가상 사람 있음 · 시뮬레이션"
                      : "가상 사람 없음 · 시뮬레이션"}
                  </strong>
                  <small>클릭 또는 Space 키로 전환</small>
                </button>
              )}

              {inputMode !== "manual" && (
                <div className="detection-overlay" aria-hidden="true">
                  {people.map((person, index) => (
                    <span
                      key={`${index}-${person.score}`}
                      style={detectionBoxStyle(person)}
                    >
                      person {Math.round(person.score * 100)}%
                    </span>
                  ))}
                </div>
              )}

              {inputMode !== "manual" && !mediaReady && (
                <div className="media-placeholder">
                  {modelStatus === "loading"
                    ? "사람 인식 모델 준비 중…"
                    : inputMode === "camera"
                      ? "카메라 연결을 기다리는 중"
                      : "녹화 영상을 선택해주세요"}
                </div>
              )}

              {/*
                끌어서 감지 구역을 그립니다. 그린 구역만 잘라 AI에 넘기므로
                모델 입력에서 사람이 그만큼 커집니다.

                이 층은 미리보기 안에서 마지막에 와야 합니다. 안내 문구가
                뒤에 오면 불투명한 배경이 그려 둔 구역을 덮어 버립니다.
              */}
              {inputMode !== "manual" && (
                <div
                  className="region-picker"
                  role="button"
                  tabIndex={0}
                  aria-label="끌어서 감지 구역 지정"
                  onPointerDown={(event) => {
                    try {
                      event.currentTarget.setPointerCapture(event.pointerId);
                    } catch {
                      // 포인터를 붙잡지 못해도 그리기는 됩니다.
                    }
                    const point = pointerRatio(event);
                    // 시작점은 ref에도 둡니다. 빠르게 끌면 다시 그려지기
                    // 전에 pointerup이 와서, state만 보면 시작점이 아직
                    // 비어 있어 끌기가 통째로 무시됩니다.
                    dragStartRef.current = point;
                    setDrag({ start: point, end: point });
                  }}
                  onPointerMove={(event) => {
                    const start = dragStartRef.current;
                    if (!start) return;
                    setDrag({ start, end: pointerRatio(event) });
                  }}
                  onPointerUp={(event) => {
                    const start = dragStartRef.current;
                    dragStartRef.current = null;
                    setDrag(null);
                    if (!start) return;

                    const end = pointerRatio(event);
                    // 그리려던 게 아니라 그냥 눌렀을 때는 바꾸지 않습니다.
                    const dragged =
                      Math.abs(end.x - start.x) > 0.04 &&
                      Math.abs(end.y - start.y) > 0.04;
                    if (dragged) setRegion(regionFromDrag(start, end));
                  }}
                  onPointerCancel={() => {
                    dragStartRef.current = null;
                    setDrag(null);
                  }}
                >
                  {!isFullRegion(region) && !drag && (
                    <span
                      className="region-box"
                      style={regionBoxStyle(region)}
                      aria-hidden="true"
                    />
                  )}
                  {drag && (
                    <span
                      className="region-box is-drawing"
                      style={regionBoxStyle(
                        regionFromDrag(drag.start, drag.end),
                      )}
                      aria-hidden="true"
                    />
                  )}
                </div>
              )}
            </div>

            {inputMode !== "manual" && (
              <p className="media-caption">
                {isFullRegion(region)
                  ? "미리보기에서 관객이 서는 자리를 끌어서 지정하면, 그 구역만 잘라 AI에 넘겨 인식이 정확해집니다."
                  : `감지 구역 지정됨 · 이 구역만 봅니다 (사람이 약 ${regionZoom(
                      region,
                    ).toFixed(1)}배 크게 보입니다)`}
              </p>
            )}

            {inputMode === "video" && videoName && (
              <p className="media-caption" title={videoName}>
                재생 중 · {videoName}
              </p>
            )}

            {inputMode === "camera" && cameraDevices.length > 0 && (
              <label className="camera-select">
                <span>사용할 카메라</span>
                <select
                  value={selectedCamera}
                  onChange={(event) => {
                    setSelectedCamera(event.target.value);
                    startCamera(event.target.value);
                  }}
                >
                  {cameraDevices.map((device, index) => (
                    <option key={device.deviceId} value={device.deviceId}>
                      {device.label || `카메라 ${index + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {failure && (
              <div
                className={`failure-note ${failure.recovering ? "is-recovering" : ""}`}
                role="alert"
              >
                <strong>{failure.title}</strong>
                <p>{failure.action}</p>
                {failure.detail && (
                  <details>
                    <summary>기술 정보</summary>
                    <code>{failure.detail}</code>
                  </details>
                )}
              </div>
            )}

            {inputMode !== "manual" && diagnostics && (
              <div className="detection-diagnostics" aria-live="polite">
                <p>
                  <b>AI가 찾은 후보</b>
                  <span>{diagnostics.rawCount}개</span>
                </p>
                <p>
                  <b>가장 높은 확률</b>
                  <span>
                    {diagnostics.bestScore > 0
                      ? diagnostics.bestScore.toFixed(2)
                      : "—"}
                  </span>
                </p>
                <p>
                  <b>확률 미달로 제외</b>
                  <span>{diagnostics.rejectedByScore}개</span>
                </p>
                <p>
                  <b>크기 미달로 제외</b>
                  <span>{diagnostics.rejectedByArea}개</span>
                </p>
                <p>
                  <b>너무 커서 제외</b>
                  <span>{diagnostics.rejectedByOversize}개</span>
                </p>
                <p>
                  <b>모양 때문에 제외</b>
                  <span>{diagnostics.rejectedByShape}개</span>
                </p>
                <p>
                  <b>무시하도록 등록해 제외</b>
                  <span>{diagnostics.rejectedByIgnoreZone}개</span>
                </p>
                <p>
                  <b>한 번 인식에 걸리는 시간</b>
                  <span>
                    {inferenceTiming.samples === 0
                      ? "아직 없음"
                      : `평균 ${Math.round(
                          inferenceTiming.average,
                        )}ms · 최대 ${Math.round(inferenceTiming.worst)}ms`}
                  </span>
                </p>
                <p>
                  <b>처리 여유</b>
                  <span>
                    {headroom.title}
                    {inferenceTiming.samples >= 5 &&
                      ` · 주기의 ${Math.round(
                        (inferenceTiming.average /
                          Math.max(1, settings.detectionIntervalMs)) *
                          100,
                      )}%`}
                  </span>
                </p>
                <p>
                  <b>보고 있는 구역</b>
                  <span>
                    {isFullRegion(region)
                      ? "화면 전체"
                      : `${Math.round(region.width * 100)}×${Math.round(
                          region.height * 100,
                        )}% · 사람이 약 ${regionZoom(region).toFixed(1)}배 크게`}
                  </span>
                </p>
                <p>
                  <b>배경과 다른 부분</b>
                  <span>
                    {settings.backgroundOccupiedPercent === 0
                      ? "사용 안 함"
                      : !background.ready
                        ? "배우는 중"
                        : background.relearning
                          ? "조명 변화"
                          : `${(background.coverage * 100).toFixed(1)}%${
                              background.occupied ? " · 자리 참" : ""
                            }`}
                  </span>
                </p>
                <small>
                  {diagnostics.rawCount === 0
                    ? "AI가 사람을 아예 찾지 못하고 있습니다. 카메라에 상반신이나 전신이 보이게 하세요. 얼굴만 화면을 가득 채우면 사람으로 잡히지 않습니다."
                    : diagnostics.rejectedByScore > 0
                      ? `찾기는 했지만 확률이 낮아 제외됩니다. 인식 신뢰도를 ${Math.max(
                          0.2,
                          Math.floor(diagnostics.bestScore * 100 - 5) / 100,
                        ).toFixed(2)} 아래로 낮춰보세요.`
                      : diagnostics.rejectedByOversize > 0
                      ? "화면을 거의 덮는 크기라 제외됩니다. 카메라가 가려졌거나 너무 가깝습니다."
                      : diagnostics.rejectedByArea > 0
                        ? "찾기는 했지만 너무 작아 제외됩니다. 최소 사람 크기를 낮추세요."
                        : diagnostics.rejectedByIgnoreZone > 0
                          ? "무시하도록 등록한 자리입니다. 사람이 그 앞에 서면 다시 인식됩니다."
                          : diagnostics.rejectedByShape > 0
                            ? "찾기는 했지만 사람 모양이 아니라고 판단했습니다."
                            : "정상적으로 사람을 추적하고 있습니다."}
                </small>
                {headroom.level !== "unknown" && headroom.level !== "fine" && (
                  <small className={`headroom-note is-${headroom.level}`}>
                    {headroom.action}
                  </small>
                )}
                <div className="ignore-zone-actions">
                  {!isFullRegion(region) && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setRegion(FULL_REGION)}
                    >
                      감지 구역을 화면 전체로 되돌리기
                    </button>
                  )}
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setIgnoreZones(people)}
                    disabled={people.length === 0}
                  >
                    지금 잡힌 {people.length}개를 사람 아님으로 등록
                  </button>
                  {ignoreZones.length > 0 && (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => setIgnoreZones([])}
                    >
                      등록 {ignoreZones.length}개 지우기
                    </button>
                  )}
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      backgroundRef.current = createBackgroundState();
                      backgroundHeldRef.current = false;
                      setBackground({
                        coverage: 0,
                        occupied: false,
                        relearning: false,
                        ready: false,
                      });
                    }}
                  >
                    지금 화면을 빈 배경으로 기억
                  </button>
                </div>
              </div>
            )}

            <div className="detection-summary">
              <span>
                <i className={rawPresent ? "is-on" : ""} aria-hidden="true" />
                {inputMode === "manual"
                  ? `수동 입력 · ${manualPresent ? "있음" : "없음"}`
                  : `사람 ${peopleCount}명${
                      movingTracks > 0 ? ` · 지나가는 중 ${movingTracks}` : ""
                    }${
                      pendingTracks > 0 ? ` · 확인 중 ${pendingTracks}` : ""
                    }`}
              </span>
              <span>
                {inputMode === "manual"
                  ? "AI 미사용"
                  : `AI ${
                      modelStatus === "ready"
                        ? `준비됨${activeDelegate ? ` · ${activeDelegate}` : ""}`
                        : modelStatus === "loading"
                          ? "불러오는 중"
                          : modelStatus === "error"
                            ? "오류"
                            : "대기"
                    }`}
              </span>
            </div>
          </section>

          <section className="panel-section">
            <div className="section-heading">
              <div>
                <span>02</span>
                <h2>반응 흐름</h2>
              </div>
              <small>현재 설정은 자동 저장</small>
            </div>

            <div className="flow-meter">
              <span style={{ width: `${chargeProgress * 100}%` }} />
            </div>
            <div className="flow-summary">
              <div>
                <span>머무름 누적</span>
                <b>
                  {formatSeconds(engine.chargeMs)} /{" "}
                  {settings.requiredPresenceSeconds}초
                </b>
              </div>
              <div>
                <span>변경 후 대기</span>
                <b>{settings.cooldownSeconds}초</b>
              </div>
            </div>

            <details className="settings-details">
              <summary>시간과 감도 조절</summary>
              <div className="settings-list">
                <RangeSetting
                  label="사람 확인"
                  hint="짧게 지나가는 사람은 반응하지 않게 합니다."
                  value={settings.warmupSeconds}
                  {...SETTING_LIMITS.warmupSeconds}
                  unit="초"
                  onChange={(value) => updateSetting("warmupSeconds", value)}
                />
                <RangeSetting
                  label="필요한 머무름"
                  hint="이 시간이 누적되면 다음 말씀이 시작됩니다."
                  value={settings.requiredPresenceSeconds}
                  {...SETTING_LIMITS.requiredPresenceSeconds}
                  unit="초"
                  onChange={(value) =>
                    updateSetting("requiredPresenceSeconds", value)
                  }
                />
                <RangeSetting
                  label="전환 시간"
                  hint="두 구절이 서로 스며드는 시간입니다."
                  value={settings.transitionSeconds}
                  {...SETTING_LIMITS.transitionSeconds}
                  unit="초"
                  onChange={(value) =>
                    updateSetting("transitionSeconds", value)
                  }
                />
                <RangeSetting
                  label="쉬는 시간"
                  hint="사람이 계속 있어도 곧바로 다시 바뀌지 않습니다."
                  value={settings.cooldownSeconds}
                  {...SETTING_LIMITS.cooldownSeconds}
                  unit="초"
                  onChange={(value) => updateSetting("cooldownSeconds", value)}
                />
                <RangeSetting
                  label="떠난 뒤 감소 속도"
                  hint={
                    settings.absenceDecayRate <= 0
                      ? "사람이 떠나도 누적된 머무름을 그대로 유지합니다."
                      : `사람이 떠나면 누적된 머무름이 약 ${Math.round(
                          settings.requiredPresenceSeconds /
                            settings.absenceDecayRate,
                        )}초에 걸쳐 사라집니다.`
                  }
                  value={settings.absenceDecayRate}
                  {...SETTING_LIMITS.absenceDecayRate}
                  unit=""
                  onChange={(value) => updateSetting("absenceDecayRate", value)}
                />
                <RangeSetting
                  label="인식 신뢰도"
                  hint="새로 나타난 사람을 인정하는 기준입니다. 오인식이 많으면 높이세요."
                  value={settings.detectionConfidence}
                  {...SETTING_LIMITS.detectionConfidence}
                  unit=""
                  onChange={(value) =>
                    updateSetting("detectionConfidence", value)
                  }
                />
                <RangeSetting
                  label="유지 신뢰도"
                  hint="이미 확인된 사람을 계속 따라가는 기준입니다. 인식 신뢰도보다 낮게 두세요."
                  value={settings.holdConfidence}
                  {...SETTING_LIMITS.holdConfidence}
                  unit=""
                  onChange={(value) => updateSetting("holdConfidence", value)}
                />
                <RangeSetting
                  label="확정에 필요한 횟수"
                  hint={`같은 자리에서 이만큼 반복해 보여야 사람으로 봅니다. 약 ${(
                    (settings.confirmHits * settings.detectionIntervalMs) /
                    1000
                  ).toFixed(1)}초가 걸립니다. 사물 오인식이 있으면 올리세요.`}
                  value={settings.confirmHits}
                  {...SETTING_LIMITS.confirmHits}
                  unit="회"
                  onChange={(value) => updateSetting("confirmHits", value)}
                />
                <RangeSetting
                  label="놓침 허용 횟수"
                  hint="사람이 겹치거나 잠깐 가려져도 이만큼은 계속 있는 것으로 봅니다."
                  value={settings.maxMisses}
                  {...SETTING_LIMITS.maxMisses}
                  unit="회"
                  onChange={(value) => updateSetting("maxMisses", value)}
                />
                <RangeSetting
                  label="머무름 판정 횟수"
                  hint={`이만큼(약 ${(
                    (settings.settleFrames * settings.detectionIntervalMs) /
                    1000
                  ).toFixed(
                    1,
                  )}초) 한자리에 있어야 머무름으로 봅니다. 지나가는 사람과 뛰어다니는 아이를 걸러냅니다.`}
                  value={settings.settleFrames}
                  {...SETTING_LIMITS.settleFrames}
                  unit="회"
                  onChange={(value) => updateSetting("settleFrames", value)}
                />
                <RangeSetting
                  label="머무름 허용 반경"
                  hint="이 범위 안에서만 움직이면 머무르는 것으로 봅니다. 낮추면 거의 멈춰 서야 반응합니다."
                  value={toPercent(settings.settleRadius)}
                  min={toPercent(SETTING_LIMITS.settleRadius.min)}
                  max={toPercent(SETTING_LIMITS.settleRadius.max)}
                  step={toPercent(SETTING_LIMITS.settleRadius.step)}
                  unit="%"
                  onChange={(value) =>
                    updateSetting("settleRadius", value / 100)
                  }
                />
                <RangeSetting
                  label="최소 사람 크기"
                  hint="멀리 있는 작은 사람도 인식하려면 낮추세요."
                  value={toPercent(settings.minimumPersonArea)}
                  min={toPercent(SETTING_LIMITS.minimumPersonArea.min)}
                  max={toPercent(SETTING_LIMITS.minimumPersonArea.max)}
                  step={toPercent(SETTING_LIMITS.minimumPersonArea.step)}
                  unit="%"
                  onChange={(value) =>
                    updateSetting("minimumPersonArea", value / 100)
                  }
                />
                <RangeSetting
                  label="최대 사람 크기"
                  hint="이보다 큰 것은 사람으로 보지 않습니다. 관객이 렌즈를 가리거나 바짝 붙었을 때 반응하지 않게 합니다."
                  value={toPercent(settings.maximumPersonArea)}
                  min={toPercent(SETTING_LIMITS.maximumPersonArea.min)}
                  max={toPercent(SETTING_LIMITS.maximumPersonArea.max)}
                  step={toPercent(SETTING_LIMITS.maximumPersonArea.step)}
                  unit="%"
                  onChange={(value) =>
                    updateSetting("maximumPersonArea", value / 100)
                  }
                />
                <RangeSetting
                  label="한 관객당 말씀 수"
                  hint={
                    settings.maxVersesPerVisit === 0
                      ? "제한 없이 계속 넘어갑니다. 한 사람이 오래 서 있으면 말씀이 끝없이 바뀝니다."
                      : `한 사람이 떠나기 전까지 ${settings.maxVersesPerVisit}개까지만 넘깁니다. 다 넘기면 기다리고, 사람이 떠나면 다시 반응합니다.`
                  }
                  value={settings.maxVersesPerVisit}
                  {...SETTING_LIMITS.maxVersesPerVisit}
                  unit="개"
                  onChange={(value) =>
                    updateSetting("maxVersesPerVisit", value)
                  }
                />
                <RangeSetting
                  label="배경 점유 기준"
                  hint={
                    settings.backgroundOccupiedPercent === 0
                      ? "배경 차분을 쓰지 않습니다. AI 판단만으로 움직입니다."
                      : "화면이 이만큼 배경과 달라지면 그 자리에 누군가 있다고 봅니다. 확인된 사람이 가만히 서 있어 AI가 놓쳐도 머무름이 끊기지 않습니다."
                  }
                  value={settings.backgroundOccupiedPercent}
                  {...SETTING_LIMITS.backgroundOccupiedPercent}
                  unit="%"
                  onChange={(value) =>
                    updateSetting("backgroundOccupiedPercent", value)
                  }
                />
                <RangeSetting
                  label="배경 민감도"
                  hint="배경과 다르다고 볼 밝기 차이입니다. 낮추면 예민해지고, 조명이 흔들리는 곳에서는 올리세요."
                  value={settings.backgroundDiffThreshold}
                  {...SETTING_LIMITS.backgroundDiffThreshold}
                  unit=""
                  onChange={(value) =>
                    updateSetting("backgroundDiffThreshold", value)
                  }
                />
                <RangeSetting
                  label="인식 주기"
                  hint="낮추면 반응이 빨라지고, 높이면 노트북 부하가 줄어듭니다."
                  value={settings.detectionIntervalMs}
                  {...SETTING_LIMITS.detectionIntervalMs}
                  unit="ms"
                  onChange={(value) =>
                    updateSetting("detectionIntervalMs", value)
                  }
                />
              </div>
              <button
                type="button"
                className="text-button"
                onClick={() => setSettings(BASE_SETTINGS)}
              >
                기본값으로 되돌리기
              </button>
            </details>
          </section>

          <section className="panel-section">
            <div className="section-heading">
              <div>
                <span>03</span>
                <h2>말씀 순서</h2>
              </div>
              <small>{VERSES.length}개</small>
            </div>

            <div className="order-tabs" role="group" aria-label="순서 방식">
              <button
                type="button"
                className={orderMode === "shuffled" ? "is-active" : ""}
                onClick={shuffleOrder}
                data-testid="order-shuffle"
              >
                무작위로 섞기
              </button>
              <button
                type="button"
                className={orderMode === "sequential" ? "is-active" : ""}
                onClick={resetOrder}
                data-testid="order-sequential"
              >
                성경 순서대로
              </button>
            </div>
            <p className="order-hint">
              {orderMode === "shuffled"
                ? "무작위 순서입니다. 다시 누르면 새로 섞이고, 아래에서 직접 옮길 수도 있습니다."
                : "말씀을 넣은 순서 그대로 재생합니다."}
            </p>

            <ol className="order-list" data-testid="order-list">
              {order.map((verseIndex, position) => {
                const verse = VERSES[verseIndex];
                if (!verse) return null;
                const isCurrent = position === engine.orderIndex;
                return (
                  <li
                    key={verse.id}
                    className={isCurrent ? "is-current" : ""}
                    aria-current={isCurrent ? "true" : undefined}
                  >
                    <b>{String(position + 1).padStart(3, "0")}</b>
                    <button
                      type="button"
                      className="order-jump"
                      onClick={() => jumpToPosition(position)}
                      title="이 말씀으로 바로 넘기기"
                    >
                      <strong>{verse.reference}</strong>
                      <small>{verse.text}</small>
                    </button>
                    <span className="order-move">
                      <button
                        type="button"
                        onClick={() => moveVerse(position, -1)}
                        disabled={position === 0}
                        aria-label={`${verse.reference} 위로`}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        onClick={() => moveVerse(position, 1)}
                        disabled={position === order.length - 1}
                        aria-label={`${verse.reference} 아래로`}
                      >
                        ↓
                      </button>
                    </span>
                  </li>
                );
              })}
            </ol>
          </section>

          <section className="panel-section panel-actions">
            <button
              type="button"
              className="button-quiet"
              onClick={() => {
                setEngine(createPresenceEngine());
                setManualPresent(false);
                updateRawPresence(false);
              }}
              data-testid="reset-flow"
            >
              처음부터
            </button>
            <button
              type="button"
              className="button-outline"
              onClick={() =>
                setEngine((current) => forceNextVerse(current, order.length))
              }
              data-testid="force-next"
            >
              다음 말씀 미리보기
            </button>
          </section>
        </aside>
      </div>
    </main>
  );
}
