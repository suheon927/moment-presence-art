"use client";

import {
  type CSSProperties,
  type ChangeEvent,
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
} from "../artwork.config";
import {
  advancePresenceEngine,
  createPresenceEngine,
  forceNextVerse,
  getChargeProgress,
  getTransitionProgress,
  type PresenceEngineState,
  type PresencePhase,
  type PresenceTiming,
} from "../lib/presence-engine";
import {
  BrowserPersonDetector,
  type PersonBox,
} from "../lib/person-detector";

type InputMode = "manual" | "video" | "camera";
type ModelStatus = "idle" | "loading" | "ready" | "error";

type DisplayMessage =
  | { type: "request-state" }
  | {
      type: "state";
      engine: PresenceEngineState;
      settings: ArtworkSettings;
      rawPresent: boolean;
      peopleCount: number;
    };

const PHASE_LABEL: Record<PresencePhase, string> = {
  idle: "기다리는 중",
  warming: "사람 확인 중",
  gathering: "머무름을 쌓는 중",
  transitioning: "말씀이 바뀌는 중",
  cooldown: "잠시 쉬는 중",
};

const toTiming = (settings: ArtworkSettings): PresenceTiming => ({
  warmupMs: settings.warmupSeconds * 1000,
  requiredPresenceMs: settings.requiredPresenceSeconds * 1000,
  transitionMs: settings.transitionSeconds * 1000,
  cooldownMs: settings.cooldownSeconds * 1000,
  absenceGraceMs: settings.absenceGraceSeconds * 1000,
  absenceDecayRate: settings.absenceDecayRate,
});

const formatSeconds = (milliseconds: number) =>
  `${Math.max(0, milliseconds / 1000).toFixed(milliseconds < 10000 ? 1 : 0)}초`;

function ArtworkStage({
  engine,
  settings,
  rawPresent,
  displayOnly,
}: {
  engine: PresenceEngineState;
  settings: ArtworkSettings;
  rawPresent: boolean;
  displayOnly?: boolean;
}) {
  const timing = toTiming(settings);
  const transitionProgress = getTransitionProgress(engine, timing);
  const chargeProgress = getChargeProgress(engine, timing);
  const current = VERSES[engine.verseIndex] ?? VERSES[0];
  const previous = VERSES[engine.previousVerseIndex] ?? current;

  const stageStyle = {
    "--charge-progress": `${chargeProgress * 100}%`,
    "--ambient-strength": Math.max(0.08, chargeProgress),
    "--old-opacity":
      engine.phase === "transitioning" ? 1 - transitionProgress : 0,
    "--new-opacity":
      engine.phase === "transitioning" ? transitionProgress : 1,
    "--old-blur": `${transitionProgress * 10}px`,
    "--new-blur": `${(1 - transitionProgress) * 10}px`,
    "--old-translate": `${transitionProgress * -20}px`,
    "--new-translate": `${(1 - transitionProgress) * 20}px`,
  } as CSSProperties;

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

      <div className="verse-frame">
        {engine.phase === "transitioning" && (
          <article className="verse-layer verse-previous" aria-hidden="true">
            <p>{previous.text}</p>
            <span>{previous.reference}</span>
          </article>
        )}
        <article className="verse-layer verse-current" aria-live="polite">
          <p>{current.text}</p>
          <span>{current.reference}</span>
        </article>
      </div>

      <div className="stage-foot">
        <span className="stage-index">
          {String(engine.verseIndex + 1).padStart(2, "0")} /{" "}
          {String(VERSES.length).padStart(2, "0")}
        </span>
        <span className="presence-whisper">
          <i aria-hidden="true" />
          {engine.confirmedPresent ? "presence" : "stillness"}
        </span>
      </div>
      <div className="charge-line" aria-hidden="true">
        <span />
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
  const [settings, setSettings] =
    useState<ArtworkSettings>(DEFAULT_SETTINGS);
  const [engine, setEngine] = useState<PresenceEngineState>(() =>
    createPresenceEngine(),
  );
  const [inputMode, setInputMode] = useState<InputMode>("manual");
  const [manualPresent, setManualPresent] = useState(false);
  const [rawPresent, setRawPresent] = useState(false);
  const [people, setPeople] = useState<PersonBox[]>([]);
  const [modelStatus, setModelStatus] = useState<ModelStatus>("idle");
  const [mediaReady, setMediaReady] = useState(false);
  const [mediaError, setMediaError] = useState("");
  const [operationNotice, setOperationNotice] = useState("");
  const [cameraDevices, setCameraDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedCamera, setSelectedCamera] = useState("");
  const [videoName, setVideoName] = useState("");
  const [videoAspect, setVideoAspect] = useState(16 / 9);
  const [showDisplayPrompt, setShowDisplayPrompt] = useState(displayOnly);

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

  const timing = useMemo(() => toTiming(settings), [settings]);
  const chargeProgress = getChargeProgress(engine, timing);
  const peopleCount =
    inputMode === "manual" ? (manualPresent ? 1 : 0) : people.length;
  const latestDisplayStateRef = useRef<DisplayMessage>({
    type: "state",
    engine,
    settings,
    rawPresent,
    peopleCount,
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
    latestDisplayStateRef.current = {
      type: "state",
      engine,
      settings,
      rawPresent,
      peopleCount,
    };
  }, [engine, peopleCount, rawPresent, settings]);

  useEffect(() => {
    if (displayOnly) return;
    const stored = window.localStorage.getItem(ARTWORK_META.storageKey);
    if (!stored) {
      settingsLoadedRef.current = true;
      return;
    }
    try {
      const storedSettings = {
        ...DEFAULT_SETTINGS,
        ...JSON.parse(stored),
      } as ArtworkSettings;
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
      if (event.data.type === "request-state" && !displayOnly) {
        channel.postMessage(latestDisplayStateRef.current);
      }
      if (event.data.type === "state" && displayOnly) {
        setEngine(event.data.engine);
        setSettings(event.data.settings);
        setRawPresent(event.data.rawPresent);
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
      settings,
      rawPresent,
      peopleCount,
    } satisfies DisplayMessage);
  }, [displayOnly, engine, peopleCount, rawPresent, settings]);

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
          VERSES.length,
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
    setPeople([]);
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

  const ensureDetector = useCallback(async () => {
    if (detectorRef.current) return;
    if (detectorPromiseRef.current) return detectorPromiseRef.current;

    setModelStatus("loading");
    setMediaError("");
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
          const boxes = detector.detect(
            video,
            now,
            currentSettings.detectionConfidence,
            currentSettings.minimumPersonArea,
          );
          setPeople(boxes);
          updateRawPresence(boxes.length > 0);
        } catch (error) {
          setPeople([]);
          updateRawPresence(false);
          setMediaError(
            error instanceof Error
              ? `사람 인식 중 오류: ${error.message}`
              : "사람 인식 중 오류가 발생했습니다.",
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
        setPeople([]);
        updateRawPresence(false);
      }
    };

    const timer = window.setInterval(detect, 100);
    return () => window.clearInterval(timer);
  }, [
    displayOnly,
    inputMode,
    mediaReady,
    modelStatus,
    updateRawPresence,
  ]);

  const selectManualMode = useCallback(() => {
    stopMedia();
    setInputMode("manual");
    setMediaError("");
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
      setMediaError("");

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
        setMediaError(
          error instanceof Error
            ? error.message
            : "영상 파일을 열지 못했습니다.",
        );
      } finally {
        input.value = "";
      }
    },
    [ensureDetector, stopMedia],
  );

  const startCamera = useCallback(
    async (deviceId?: string) => {
      stopMedia();
      const operationId = mediaOperationRef.current;
      setInputMode("camera");
      setMediaError("");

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
            setMediaError(
              "카메라 연결이 끊어졌습니다. 장치를 확인한 뒤 다시 연결해주세요.",
            );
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
        const activeDeviceId =
          ownedStream.getVideoTracks()[0]?.getSettings().deviceId;
        if (activeDeviceId) setSelectedCamera(activeDeviceId);
      } catch (error) {
        if (operationId !== mediaOperationRef.current) {
          releaseOwnedStream();
          return;
        }
        releaseOwnedStream();
        setMediaReady(false);
        setPeople([]);
        updateRawPresence(false);
        setMediaError(
          error instanceof DOMException && error.name === "NotAllowedError"
            ? "카메라 권한이 필요합니다. 브라우저에서 허용한 뒤 다시 연결해주세요."
            : error instanceof Error
              ? error.message
              : "카메라를 연결하지 못했습니다.",
        );
      }
    },
    [ensureDetector, stopMedia, updateRawPresence],
  );

  const updateSetting = <Key extends keyof ArtworkSettings>(
    key: Key,
    value: ArtworkSettings[Key],
  ) => {
    setSettings((current) => ({ ...current, [key]: value }));
  };

  const detectionBoxStyle = (person: PersonBox): CSSProperties => {
    const containerAspect = 16 / 9;
    if (videoAspect > containerAspect) {
      const verticalScale = containerAspect / videoAspect;
      return {
        left: `${person.x * 100}%`,
        top: `${((1 - verticalScale) / 2 + person.y * verticalScale) * 100}%`,
        width: `${person.width * 100}%`,
        height: `${person.height * verticalScale * 100}%`,
      };
    }

    const horizontalScale = videoAspect / containerAspect;
    return {
      left: `${((1 - horizontalScale) / 2 + person.x * horizontalScale) * 100}%`,
      top: `${person.y * 100}%`,
      width: `${person.width * horizontalScale * 100}%`,
      height: `${person.height * 100}%`,
    };
  };

  const openDisplayWindow = () => {
    const displayUrl = new URL(window.location.href);
    displayUrl.searchParams.set("display", "1");
    const child = window.open(
      displayUrl,
      "moment-artwork-display",
      "popup=yes,width=1280,height=800",
    );
    if (!child) {
      setOperationNotice(
        "관객용 창이 차단되었습니다. 팝업을 허용하고 다시 시도해주세요.",
      );
    } else {
      setOperationNotice("");
    }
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
          <button className="button-quiet" type="button" onClick={enterFullscreen}>
            미리보기 전체 화면
          </button>
          <button
            className="button-primary"
            type="button"
            onClick={openDisplayWindow}
            data-testid="open-display"
          >
            관객용 화면 열기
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
          <div className="stage-wrap" ref={stageRef}>
            <ArtworkStage
              engine={engine}
              settings={settings}
              rawPresent={rawPresent}
            />
          </div>

          <div className="preview-status" aria-live="polite">
            <div className={`phase-dot phase-${engine.phase}`} aria-hidden="true" />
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
                  setMediaError(
                    inputMode === "camera"
                      ? "카메라 영상을 읽지 못했습니다. 다시 연결해주세요."
                      : "선택한 영상을 재생하지 못했습니다.",
                  );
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
            </div>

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

            {mediaError && <p className="inline-error">{mediaError}</p>}

            <div className="detection-summary">
              <span>
                <i className={rawPresent ? "is-on" : ""} aria-hidden="true" />
                {inputMode === "manual"
                  ? `수동 입력 · ${manualPresent ? "있음" : "없음"}`
                  : `사람 ${peopleCount}명`}
              </span>
              <span>
                {inputMode === "manual"
                  ? "AI 미사용"
                  : `AI ${
                      modelStatus === "ready"
                        ? "준비됨"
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
                  min={0}
                  max={10}
                  step={0.5}
                  unit="초"
                  onChange={(value) => updateSetting("warmupSeconds", value)}
                />
                <RangeSetting
                  label="필요한 머무름"
                  hint="이 시간이 누적되면 다음 말씀이 시작됩니다."
                  value={settings.requiredPresenceSeconds}
                  min={3}
                  max={120}
                  step={1}
                  unit="초"
                  onChange={(value) =>
                    updateSetting("requiredPresenceSeconds", value)
                  }
                />
                <RangeSetting
                  label="전환 시간"
                  hint="두 구절이 서로 스며드는 시간입니다."
                  value={settings.transitionSeconds}
                  min={1}
                  max={30}
                  step={1}
                  unit="초"
                  onChange={(value) => updateSetting("transitionSeconds", value)}
                />
                <RangeSetting
                  label="쉬는 시간"
                  hint="사람이 계속 있어도 곧바로 다시 바뀌지 않습니다."
                  value={settings.cooldownSeconds}
                  min={0}
                  max={180}
                  step={5}
                  unit="초"
                  onChange={(value) => updateSetting("cooldownSeconds", value)}
                />
                <RangeSetting
                  label="인식 신뢰도"
                  hint="오인식이 많으면 높이고, 놓치는 사람이 많으면 낮추세요."
                  value={settings.detectionConfidence}
                  min={0.3}
                  max={0.85}
                  step={0.01}
                  unit=""
                  onChange={(value) =>
                    updateSetting("detectionConfidence", value)
                  }
                />
                <RangeSetting
                  label="최소 사람 크기"
                  hint="멀리 있는 작은 사람도 인식하려면 낮추세요."
                  value={Math.round(settings.minimumPersonArea * 1000) / 10}
                  min={0.5}
                  max={12}
                  step={0.5}
                  unit="%"
                  onChange={(value) =>
                    updateSetting("minimumPersonArea", value / 100)
                  }
                />
              </div>
              <button
                type="button"
                className="text-button"
                onClick={() => setSettings(DEFAULT_SETTINGS)}
              >
                기본값으로 되돌리기
              </button>
            </details>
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
                setEngine((current) => forceNextVerse(current, VERSES.length))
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
