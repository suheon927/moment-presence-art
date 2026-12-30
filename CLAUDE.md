# MOMENT (moment-presence-art)

카메라 앞에 사람이 **머무른 시간**이 쌓이면 말씀 구절이 초점이 옮겨 가듯 바뀌는 전시 설치 작품.
지나가는 사람에게는 반응하지 않는 것이 작품의 주제다. 이 성질을 깨는 변경은 하지 않는다.

상세 설명, 전시 운영법, 문제 해결은 `README.md`에 있다. 감지·모션·레이아웃을 고치기 전에 해당 절을 먼저 읽는다.

## 명령

Node 22.13 이상, pnpm 11.9.0.

```bash
pnpm install
pnpm dev                       # http://localhost:3000
pnpm test                      # lint + typecheck + build + 전체 테스트
node --test tests/*.test.mjs   # 테스트만. rendered-html 테스트는 빌드 결과(dist)가 필요
pnpm build && pnpm start       # 전시용 실행
```

- 주소는 항상 `localhost`. `0.0.0.0`이나 `192.168.*`로는 카메라가 동작하지 않는다.
- 카메라 없이 확인하려면 운영자 화면의 `맞추기`에서 `수동 시험`을 고르고 Space 키로 가상 관객을 세운다.

## 구조

Next.js App Router 코드를 vinext(Vite)로 실행한다. 서버 기능은 거의 없고 작품은 브라우저 안에서 돈다.

| 경로 | 역할 |
| --- | --- |
| `app/artwork.config.ts` | 말씀(`VERSES`), 기본값(`DEFAULT_SETTINGS`), 모델 선택, 저장 키 |
| `app/components/PresenceArtwork.tsx` | 카메라, 운영자 화면, 관객용 화면 연결 |
| `app/lib/person-detector.ts` | 사람 인식 (한 프레임). 모델 셋을 고르고 바꾼다 |
| `app/lib/rfdetr.ts` | RF-DETR Nano 실행 (ONNX Runtime Web, WebGPU) |
| `app/lib/person-tracker.ts` | 여러 프레임으로 사람 확정, 머무름과 지나감 구분 |
| `app/lib/laptop-fit.ts` | 켤 때 속도를 재서 모델 선택, 느려지면 인식 주기 조절 |
| `app/lib/visitor-turns.ts` | 사람마다 말씀을 받았는지 기억. 한 사람당 하나, 새로 온 사람에게 차례를 줌 |
| `app/lib/background-monitor.ts` | 배경 차분으로 자리 점유 판단 |
| `app/lib/presence-engine.ts` | 누적 → 전환 → 쉬는 시간 상태 계산 |
| `app/lib/verse-motion.ts` | 말씀이 바뀌는 시간 배분 |
| `app/lib/verse-lines.ts` | 함께 다닐 어절을 묶어 줄바꿈 정리 |
| `app/lib/operator-status.ts` | 운영자 화면의 상태 문장, 흐름, 점검 항목 |
| `app/components/OperatorParts.tsx` | 운영자 화면의 작은 부품 |
| `app/lib/settings.ts` | 설정 허용 범위(`SETTING_LIMITS`). 슬라이더와 저장값 검증이 함께 쓴다 |
| `app/globals.css` | 작품과 제어판 디자인 |

흐름: 감지 → 추적 → 관객 차례(배경 차분으로 유지) → 상태 엔진 → 화면

화면은 둘이다. `/`는 운영자용, `/?display=1`은 관객용이다. 같은 컴퓨터의 같은 브라우저에서 `BroadcastChannel`로 동기화한다.

## 지켜야 할 규칙

- **개인정보:** 영상을 저장하거나 외부로 보내지 않는다. 얼굴 인식과 신원 식별도 넣지 않는다.
- **오프라인:** 설치 후 인터넷 없이 돌아야 한다. 모델, WASM, 글꼴은 `public/`에 두고 CDN이나 외부 글꼴을 쓰지 않는다.
- **판단의 역할 분담:** 사람을 새로 인정하는 것은 AI 인식만 한다. 배경 차분은 이미 확인된 사람을 유지하는 데만 쓴다.
- **한 사람당 말씀 하나:** 엔진에는 "아직 받지 않은 사람이 머무르는가"만 넘긴다. 배경 차분은 누구인지 모르므로, 이미 받은 사람이 앞에 있을 때는 유지 근거로 쓰지 않는다.
- **주기가 바뀌어도 머무름 기준은 그대로:** 인식 주기는 노트북 속도에 따라 자동으로 늘어난다. 횟수로 세는 판단을 새로 넣을 때는 `frameScale`로 시간을 보정한다. `confirmHits`는 오인식 방지용이라 보정하지 않는다.
- **Lite 계열은 CPU로, GPU는 RF-DETR만:** MediaPipe를 GPU로 바꾸면 Safari에서 `Division by zero`로 멈춘다. RF-DETR은 ONNX Runtime의 WebGPU로 따로 돌며, 조건이 안 맞거나 느리거나 멈추면 반드시 Lite2로 내려가야 한다. 이 되돌림 경로를 없애지 않는다.
- **`detect()`의 `null`과 `[]`는 다르다:** `null`은 "이번에는 보지 못함"(모델 교체 중), `[]`는 "사람 없음"이다. `null`로 머무름을 끊지 않는다.
- **`detectionConfidence`를 0.43 이상으로 올리지 않는다:** 뒷모습으로 선 관객의 실측 확률이 0.43이라 놓치게 된다. 오인식은 `confirmHits`부터 조절한다.
- **두 창의 상태 형식을 바꾸면** `ARTWORK_META.channelName`의 버전을 올린다. localStorage 형식을 바꾸면 해당 키의 버전을 올린다.
- **CSS 순서:** `@container stage (max-aspect-ratio: 1 / 1)` 블록은 같은 선택자의 기본값보다 뒤에 둔다. 앞에 두면 세로 화면 값이 무시된다.
- **영상 요소는 하나만:** 운영자 화면의 탭을 옮겨도 `<video>`를 새로 그리지 않는다. 새로 그리면 카메라가 끊긴다. 말씀 탭에서는 보이지 않게만 한다.
- **운영자 화면은 단순하게:** 항상 보이는 버튼을 늘리지 않는다. 자주 쓰지 않는 것은 접어 두거나 `맞추기`에 둔다.
- **`app/fonts.css`는 생성된 파일**이므로 직접 고치지 않는다.
- **말씀 수정:** `id`는 겹치지 않게 하고, 본문에 절 번호를 넣지 않는다. 범위는 `reference`에 `요한일서 5:11~13`처럼 적는다. 성경 본문을 기억으로 채우거나 임의로 다듬지 않는다.

## 작업 방식

- `app/lib/`의 계산 로직은 화면과 분리된 채로 두고, 동작을 바꾸면 `tests/`의 검사도 함께 고친다.
- 마치기 전에 `pnpm test`를 통과시킨다.
- 테스트는 실제 카메라 인식률을 보장하지 않는다. 감지 값을 바꿨다면 카메라나 녹화 영상으로 확인해야 한다고 알린다.
- 주석, README, 화면 문구, 커밋 메시지는 한국어로 쓴다.
- 기본값이나 동작을 바꾸면 README의 해당 수치도 맞춘다.
