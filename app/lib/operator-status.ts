import type { ArtworkSettings } from "../artwork.config";
import type { HeadroomNote } from "./inference-timing";
import type { PresenceEngineState } from "./presence-engine";

/**
 * 운영자가 관리 화면을 열자마자 "지금 괜찮은가, 손댈 것이 있는가"를 한
 * 문장으로 알 수 있게 상태를 풀어 씁니다. 숫자는 필요할 때만 봅니다.
 */

export type OperatorTone = "good" | "wait" | "attention";

export type OperatorSummary = {
  tone: OperatorTone;
  title: string;
  detail: string;
};

export type OperatorSituation = {
  inputMode: "manual" | "video" | "camera";
  mediaReady: boolean;
  /** 카메라나 모델에 문제가 생겨 안내가 떠 있는지 */
  failed: boolean;
  displayOpen: boolean;
  engine: PresenceEngineState;
  settings: ArtworkSettings;
};

const wholeSeconds = (milliseconds: number) =>
  Math.max(0, Math.ceil(milliseconds / 1000));

/** 관객에게 지금 무슨 일이 일어나고 있는지 */
export function describePhase(
  engine: PresenceEngineState,
  settings: ArtworkSettings,
): string {
  switch (engine.phase) {
    case "warming":
      return "누가 왔는지 확인하고 있어요.";
    case "gathering":
      return engine.rawPresent
        ? `관객이 머무르고 있어요. ${wholeSeconds(
            settings.requiredPresenceSeconds * 1000 - engine.chargeMs,
          )}초 뒤에 말씀이 바뀌어요.`
        : "관객이 잠깐 안 보여서 기다리고 있어요.";
    case "transitioning":
      return "말씀이 바뀌고 있어요.";
    case "cooldown":
      return `말씀을 읽는 시간이에요. 길어도 ${wholeSeconds(
        engine.cooldownRemainingMs,
      )}초 뒤에 다음 사람을 받아요.`;
    case "resting":
      return "앞에 있는 관객은 말씀을 받았어요. 다음 사람을 기다려요.";
    default:
      return "관객을 기다리고 있어요.";
  }
}

export function summarizeOperation({
  inputMode,
  mediaReady,
  failed,
  displayOpen,
  engine,
  settings,
}: OperatorSituation): OperatorSummary {
  if (failed) {
    return {
      tone: "attention",
      title: "확인이 필요해요",
      detail: "아래 안내대로 하면 다시 이어져요.",
    };
  }
  if (inputMode === "manual") {
    return {
      tone: "wait",
      title: "카메라가 꺼져 있어요",
      detail: "전시를 시작하려면 카메라를 켜세요.",
    };
  }
  if (!mediaReady) {
    return {
      tone: "wait",
      title: "준비하고 있어요",
      detail: "느린 노트북에서는 십여 초쯤 걸려요.",
    };
  }
  if (!displayOpen) {
    return {
      tone: "attention",
      title: "관객용 화면이 닫혀 있어요",
      detail: "오른쪽 위의 ‘관객용 화면 열기’를 누르세요.",
    };
  }
  return {
    tone: "good",
    title: "잘 돌아가고 있어요",
    detail: describePhase(engine, settings),
  };
}

export type FlowStep = {
  key: "idle" | "warming" | "gathering" | "transitioning" | "cooldown";
  label: string;
  value: string;
  /** 0~1 */
  progress: number;
  current: boolean;
};

const ratio = (value: number, total: number) =>
  Math.min(1, Math.max(0, value / Math.max(1, total)));

/** 기다림에서 쉬는 시간까지 다섯 단계 중 지금 어디쯤인지 */
export function describeFlow(
  engine: PresenceEngineState,
  settings: ArtworkSettings,
): FlowStep[] {
  // 말씀을 받은 관객만 있을 때도 다음 사람을 기다리는 중입니다.
  const phase = engine.phase === "resting" ? "idle" : engine.phase;
  const steps: Omit<FlowStep, "current" | "progress">[] = [
    {
      key: "idle",
      label: engine.phase === "resting" ? "다음 사람 기다림" : "기다림",
      value: "",
    },
    { key: "warming", label: "사람 확인", value: `${settings.warmupSeconds}초` },
    {
      key: "gathering",
      label: "머무름",
      value: `${settings.requiredPresenceSeconds}초`,
    },
    {
      key: "transitioning",
      label: "말씀 바뀜",
      value: `${settings.transitionSeconds}초`,
    },
    {
      key: "cooldown",
      label: "쉬는 시간",
      value: `${settings.cooldownSeconds}초`,
    },
  ];
  const progress: Record<FlowStep["key"], number> = {
    idle: 1,
    warming: ratio(engine.presenceRunMs, settings.warmupSeconds * 1000),
    gathering: ratio(engine.chargeMs, settings.requiredPresenceSeconds * 1000),
    transitioning: ratio(
      engine.transitionElapsedMs,
      settings.transitionSeconds * 1000,
    ),
    cooldown: 1 - ratio(engine.cooldownRemainingMs, settings.cooldownSeconds * 1000),
  };
  const currentIndex = steps.findIndex((step) => step.key === phase);

  return steps.map((step, index) => {
    const current = index === currentIndex;
    const done = index < currentIndex;
    const seconds = Number.parseFloat(step.value);
    return {
      ...step,
      current,
      progress: current ? progress[step.key] : done ? 1 : 0,
      value:
        current && step.value
          ? `${(progress[step.key] * seconds).toFixed(1)}초 / ${step.value}`
          : step.value,
    };
  });
}

export type HealthItem = {
  key: "camera" | "speed" | "background" | "display";
  level: "ok" | "wait" | "attention";
  title: string;
  detail: string;
};

export type HealthSituation = {
  inputMode: "manual" | "video" | "camera";
  mediaReady: boolean;
  failed: boolean;
  headroom: HeadroomNote;
  background: {
    enabled: boolean;
    ready: boolean;
    relearning: boolean;
    coverage: number;
  };
  displayOpen: boolean;
};

/** 왼쪽에 늘 보이는 네 가지 점검 항목 */
export function describeHealth({
  inputMode,
  mediaReady,
  failed,
  headroom,
  background,
  displayOpen,
}: HealthSituation): HealthItem[] {
  const watching = inputMode !== "manual" && mediaReady && !failed;
  const source = inputMode === "video" ? "녹화 영상" : "카메라";

  const camera: HealthItem = {
    key: "camera",
    level: failed ? "attention" : watching ? "ok" : "wait",
    title: failed
      ? `${source} 상태를 확인하세요`
      : inputMode === "manual"
        ? "카메라가 꺼져 있어요"
        : watching
          ? inputMode === "video"
            ? "녹화 영상을 재생하고 있어요"
            : "카메라가 연결됐어요"
          : `${source} 준비 중이에요`,
    detail: "영상은 저장하지 않아요",
  };

  const speed: HealthItem = !watching
    ? {
        key: "speed",
        level: "wait",
        title: "인식 속도",
        detail: "카메라를 켜면 확인해요",
      }
    : headroom.level === "unknown"
      ? { key: "speed", level: "wait", title: "인식 속도를 재고 있어요", detail: "몇 초면 돼요" }
      : headroom.level === "over"
        ? {
            key: "speed",
            level: "attention",
            title: "노트북이 느려요",
            detail: "전원을 연결하고 다른 프로그램을 닫으세요",
          }
        : headroom.level === "tight"
          ? {
              key: "speed",
              level: "ok",
              title: "인식 속도가 빠듯해요",
              detail: "느려지면 자동으로 맞춰요",
            }
          : {
              key: "speed",
              level: "ok",
              title: "인식 속도에 여유가 있어요",
              detail: "이 노트북에 자동으로 맞췄어요",
            };

  const backdrop: HealthItem = !background.enabled
    ? {
        key: "background",
        level: "ok",
        title: "빈 배경을 쓰지 않아요",
        detail: "맞추기에서 켤 수 있어요",
      }
    : !watching
      ? {
          key: "background",
          level: "wait",
          title: "빈 배경",
          detail: "카메라를 켜면 기억해요",
        }
      : !background.ready || background.relearning
        ? {
            key: "background",
            level: "wait",
            title: background.relearning
              ? "조명이 바뀌어 다시 기억하는 중이에요"
              : "빈 배경을 기억하는 중이에요",
            detail: "잠깐 자리를 비워 주세요",
          }
        : {
            key: "background",
            level: "ok",
            title: "빈 배경을 기억했어요",
            detail: `지금 화면의 ${Math.round(
              background.coverage * 100,
            )}%가 배경과 달라요`,
          };

  const display: HealthItem = displayOpen
    ? {
        key: "display",
        level: "ok",
        title: "관객용 화면이 열려 있어요",
        detail: "위와 같은 모습이 나가고 있어요",
      }
    : {
        key: "display",
        level: "attention",
        title: "관객용 화면이 닫혀 있어요",
        detail: "오른쪽 위에서 열 수 있어요",
      };

  return [camera, speed, backdrop, display];
}
