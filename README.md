# MOMENT

카메라 영상에서 사람을 인식하고, 머무른 시간이 쌓이면 말씀 구절을
천천히 전환하는 디지털 아트 프로토타입입니다.

영상은 서버로 전송하거나 저장하지 않습니다. 사람 인식 모델과 필요한
파일을 프로젝트 안에 포함했기 때문에 설치 환경에서는 인터넷 없이도
작동할 수 있습니다.

## 지금 바로 테스트하기

Node.js 22 이상과 pnpm이 필요합니다.

```bash
pnpm install
pnpm dev
```

브라우저에서 `http://localhost:3000`을 엽니다.

1. **수동**: `사람 없음`을 클릭하거나 Space 키를 누릅니다.
2. **녹화 영상**: 아이폰으로 촬영한 영상을 선택합니다.
3. **카메라**: 카메라 권한을 허용하고 사용할 장치를 선택합니다.
   Mac에서 연속성 카메라가 준비되어 있으면 iPhone도 목록에 나타납니다.

카메라는 브라우저 보안 정책상 `localhost` 또는 HTTPS 주소에서만
작동합니다. 단순히 HTML 파일을 더블클릭해서 연 방식에서는 사용할 수
없습니다.

## 관객용 화면

상단의 `관객용 화면 열기`를 누르면 제어판이 없는 별도 창이 열립니다.
그 창을 외부 모니터, 프로젝터 또는 Sidecar로 연결한 iPad에 옮긴 다음
`전체 화면 시작`을 눌러 사용합니다. 전체 화면은 Esc 키로 끝냅니다.

운영자 화면:

- 카메라 영상과 사람 인식 박스
- 감지된 사람 수
- 체류시간 누적값
- 전환 및 대기 상태
- 시간과 감도 조절

관객용 화면:

- 말씀과 시각 효과만 표시
- 운영자 화면의 상태를 실시간으로 반영

두 창은 같은 브라우저에서 열어야 합니다.

## 말씀 바꾸기

[`app/artwork.config.ts`](app/artwork.config.ts)의 `VERSES` 배열만
편집합니다.

```ts
export const VERSES = [
  {
    id: "example-1",
    text: "표시할 말씀",
    reference: "성경 1:1",
  },
];
```

같은 형식의 항목을 추가하면 구절 수는 자동으로 늘어납니다.

## 기본 반응 시간 바꾸기

같은 파일의 `DEFAULT_SETTINGS`에서 바꿉니다.

- `warmupSeconds`: 사람으로 확정하기까지의 시간
- `requiredPresenceSeconds`: 말씀 전환에 필요한 누적 체류시간
- `transitionSeconds`: 말씀이 서로 스며드는 시간
- `cooldownSeconds`: 전환 후 다시 반응하지 않는 시간
- `absenceGraceSeconds`: 순간적인 인식 누락을 무시하는 시간
- `absenceDecayRate`: 사람이 떠난 뒤 누적값이 줄어드는 속도
- `detectionConfidence`: 사람 인식 신뢰도
- `minimumPersonArea`: 너무 멀리 있는 작은 사람을 무시하는 기준

운영자 화면의 `시간과 감도 조절`에서 주요 시간, 인식 신뢰도,
최소 사람 크기를 바로 보정할 수 있습니다. 조절한 값은 해당 브라우저에
자동 저장됩니다.

## 디자인 바꾸기

[`app/globals.css`](app/globals.css)에서 `작품 디자인`이라고 표시한
구역을 편집합니다.

- 전체 색상: 파일 상단의 `:root`
- 말씀 글꼴과 크기: `.verse-layer p`
- 구절 출처: `.verse-layer span`
- 말씀 위치: `.verse-frame`
- 전환 흐림 정도: `PresenceArtwork.tsx`의 `old-blur`, `new-blur`
- 배경 빛: `.ambient-one`, `.ambient-two`

말씀 데이터, 상태 계산, 사람 인식, 화면 디자인이 서로 분리되어 있어
한 부분을 바꿔도 나머지 기능에 영향을 적게 주도록 구성했습니다.

## 주요 구조

```text
app/artwork.config.ts             말씀과 기본 설정
app/lib/presence-engine.ts        체류시간·전환·대기 상태 계산
app/lib/person-detector.ts        MediaPipe 사람 인식
app/components/PresenceArtwork.tsx 카메라·영상·화면 연결
app/globals.css                   작품과 제어판 디자인
public/models/                    로컬 AI 모델
public/mediapipe/wasm/            로컬 AI 실행 파일
tests/                            상태 엔진과 렌더링 검사
```

## 전시용으로 사용할 때

- 카메라를 고정하고 화면에 보이는 사람 크기에 맞춰
  `minimumPersonArea`를 조절합니다.
- 연속성 카메라를 장시간 쓰면 iPhone을 유선으로 연결해 충전합니다.
- 노트북의 자동 잠자기, 화면 보호기, 자동 업데이트 시간을 확인합니다.
- 운영 시작 시 브라우저와 작품 주소가 자동으로 열리게 설정합니다.
- 영상은 저장하지 않는다는 안내를 전시장에 표시하는 것을 권장합니다.

## 검사

```bash
pnpm lint
pnpm build
node --test tests/*.test.mjs
```
