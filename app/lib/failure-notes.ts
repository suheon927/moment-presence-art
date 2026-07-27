/**
 * 무인 전시장에서 문제가 생겼을 때, 화면에 원문 오류가 아니라 "무엇이
 * 잘못됐고 무엇을 하면 되는지"가 보이게 합니다.
 *
 * 브라우저와 MediaPipe가 내놓는 메시지는 대부분 영어이고 원인을 짐작하기
 * 어렵습니다(예: "Division by zero"). 여기서 우리가 아는 원인으로
 * 번역합니다.
 */

export type FailureNote = {
  /** 무슨 일이 일어났는지 */
  title: string;
  /** 무엇을 하면 되는지 */
  action: string;
  /** 작품이 스스로 복구를 시도하는 중인지 */
  recovering: boolean;
  /** 원문. 필요할 때만 펼쳐 봅니다. */
  detail?: string;
};

const messageOf = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "";
};

const nameOf = (error: unknown): string =>
  error instanceof Error ? error.name : "";

/** 카메라를 열지 못했을 때 */
export function cameraFailureNote(error: unknown): FailureNote {
  const message = messageOf(error);
  const name = nameOf(error);
  const detail = message || undefined;

  if (name === "NotAllowedError" || /permission|denied/i.test(message)) {
    return {
      title: "카메라 사용이 차단되어 있습니다.",
      action:
        "브라우저 주소창의 카메라 아이콘을 눌러 '허용'으로 바꾼 뒤 다시 연결하세요. Windows에서는 설정 → 개인 정보 및 보안 → 카메라도 확인하세요.",
      recovering: false,
      detail,
    };
  }

  if (name === "NotFoundError" || /not found|no device/i.test(message)) {
    return {
      title: "연결된 카메라를 찾지 못했습니다.",
      action:
        "USB 케이블을 다시 꽂고, 카메라가 컴퓨터에서 인식되는지 확인한 뒤 다시 연결하세요.",
      recovering: false,
      detail,
    };
  }

  if (name === "NotReadableError" || /in use|could not start/i.test(message)) {
    return {
      title: "다른 프로그램이 카메라를 쓰고 있습니다.",
      action:
        "Zoom, 카메라 앱, 다른 브라우저 탭 등을 모두 닫은 뒤 다시 연결하세요.",
      recovering: false,
      detail,
    };
  }

  if (name === "OverconstrainedError") {
    return {
      title: "선택한 카메라를 그 설정으로 열 수 없습니다.",
      action: "'사용할 카메라' 목록에서 다른 장치를 선택해 보세요.",
      recovering: false,
      detail,
    };
  }

  if (/https|secure|localhost/i.test(message)) {
    return {
      title: "안전하지 않은 주소에서는 카메라를 쓸 수 없습니다.",
      action: "주소창에 http://localhost:3000 을 입력해 다시 여세요.",
      recovering: false,
      detail,
    };
  }

  return {
    title: "카메라를 연결하지 못했습니다.",
    action:
      "케이블과 권한을 확인한 뒤 '카메라'를 다시 누르세요. 계속 실패하면 페이지를 새로 고치세요.",
    recovering: false,
    detail,
  };
}

/** 카메라 연결이 도중에 끊겼을 때 */
export function cameraLostNote(attempt: number, maxAttempts: number): FailureNote {
  if (attempt <= maxAttempts) {
    return {
      title: "카메라 연결이 끊어졌습니다.",
      action: `자동으로 다시 연결하고 있습니다. (${attempt}/${maxAttempts}번째 시도) 케이블이 빠졌는지 확인해 주세요.`,
      recovering: true,
    };
  }
  return {
    title: "카메라를 다시 연결하지 못했습니다.",
    action:
      "케이블을 다시 꽂고 '카메라'를 눌러 주세요. 무인 운영 중이었다면 그동안 작품은 반응하지 않았습니다.",
    recovering: false,
  };
}

/** 사람 인식 도중 오류가 났을 때 */
export function detectionFailureNote(
  error: unknown,
  delegate: "GPU" | "CPU",
): FailureNote {
  const message = messageOf(error);
  const detail = message || undefined;

  // Safari 등에서 GPU 가속이 추론 중에 깨질 때 나오는 신호입니다.
  if (/division by zero|_waitUntilIdle|webgl|gpu/i.test(message)) {
    return delegate === "GPU"
      ? {
          title: "그래픽 가속이 불안정합니다.",
          action: "CPU 방식으로 바꿔 다시 시도하고 있습니다.",
          recovering: true,
          detail,
        }
      : {
          // 이미 CPU인데도 같은 오류가 나면 브라우저 쪽 문제입니다.
          title: "이 브라우저에서 사람 인식이 계속 실패합니다.",
          action:
            "페이지를 새로 고친 뒤 다시 시도하세요. 그래도 같으면 Chrome이나 Edge에서 열어주세요.",
          recovering: false,
          detail,
        };
  }

  if (/memory|allocation/i.test(message)) {
    return {
      title: "메모리가 부족합니다.",
      action:
        "다른 프로그램과 브라우저 탭을 닫고, '인식 주기'를 높인 뒤 페이지를 새로 고치세요.",
      recovering: false,
      detail,
    };
  }

  return {
    title: "사람 인식 중 문제가 생겼습니다.",
    action:
      "잠시 뒤 자동으로 다시 시도합니다. 계속 나오면 페이지를 새로 고치세요.",
    recovering: true,
    detail,
  };
}

/**
 * 이 페이지 안에서는 더 복구할 수 없는 상태입니다. WebAssembly 모듈이
 * 한 번 망가지면 새로 열어도 되살아나지 않습니다.
 */
export function detectorBrokenNote(): FailureNote {
  return {
    title: "사람 인식이 멈췄습니다. 페이지를 새로 고쳐야 합니다.",
    action:
      "브라우저를 새로 고친 뒤 '카메라'를 다시 누르세요. Safari에서 자주 생기는 문제이므로, 전시에는 Chrome이나 Edge를 쓰는 편이 안전합니다.",
    recovering: false,
  };
}

/** 감지가 돌고 있는데 한 번도 결과를 내지 못한 상태 */
export function noDetectionYetNote(): FailureNote {
  return {
    title: "AI가 아직 한 번도 화면을 읽지 못했습니다.",
    action:
      "잠시 기다려도 그대로면 페이지를 새로 고치세요. Chrome이나 Edge에서 열면 대부분 해결됩니다.",
    recovering: true,
  };
}

/** 영상 파일을 재생하지 못했을 때 */
export function videoFailureNote(error: unknown): FailureNote {
  const message = messageOf(error);
  return {
    title: "영상을 재생하지 못했습니다.",
    action:
      "브라우저가 지원하는 형식(mp4/H.264)인지 확인하고 다른 파일로 시도해 보세요.",
    recovering: false,
    detail: message || undefined,
  };
}

/** 모델 파일을 못 불러왔을 때 */
export function modelFailureNote(error: unknown): FailureNote {
  const message = messageOf(error);
  if (/fetch|network|404|load/i.test(message)) {
    return {
      title: "사람 인식 모델 파일을 불러오지 못했습니다.",
      action:
        "pnpm install이 끝났는지, public/models 폴더에 파일이 있는지 확인한 뒤 페이지를 새로 고치세요.",
      recovering: false,
      detail: message,
    };
  }
  return {
    title: "사람 인식을 준비하지 못했습니다.",
    action: "페이지를 새로 고치세요. 계속 실패하면 다른 브라우저로 열어보세요.",
    recovering: false,
    detail: message || undefined,
  };
}
