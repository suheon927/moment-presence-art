import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { VERSES } from "../app/artwork.config.ts";

const projectRoot = new URL("../", import.meta.url);

async function render(pathname = "/") {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request(`http://localhost${pathname}`, {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("운영자 화면을 서버에서 렌더링한다", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<html lang="ko">/i);
  assert.match(html, /<title>MOMENT/);
  assert.match(html, /머무름이 말씀을 변화시키는 설치 작업/);
  // 본문은 어절마다 태그로 나뉘어 있으므로 태그를 걷어내고 봅니다.
  assert.match(
    html.replace(/<[^>]+>/g, ""),
    /하나님의 형상대로 사람을 창조하시되/,
  );
  assert.match(html, /창세기 1:27/);
  assert.match(html, /관객용 화면 열기/);
  assert.match(html, /카메라 켜기/);
  for (const tab of ["전시 중", "맞추기", "말씀"]) {
    assert.match(html, new RegExp(`>${tab}</button>`));
  }

  // 말씀 한 겹이 전환 시간을 넘겨받아야 합니다.
  assert.match(html, /--verse-duration:\d+ms/);
  // 첫 화면은 애니메이션 없이 바로 보여야 합니다.
  assert.doesNotMatch(html, /verse-layer is-entering/);
  // 관객용 창이 열리기 전에는 가로 화면으로 미리 봅니다.
  assert.match(html, /--preview-aspect:1\.77/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape/);
  assert.doesNotMatch(html, /react-loading-skeleton/);
});

test("관객용 경로는 작품 화면만 렌더링한다", async () => {
  const response = await render("/?display=1");
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /말씀 작품 화면/);
  assert.doesNotMatch(html, /관리 화면/);
  assert.doesNotMatch(html, /관객용 화면 열기/);
});

test("모든 말씀이 화면에 올릴 수 있는 형태다", () => {
  assert.ok(VERSES.length > 0);
  // id가 겹치면 전환 애니메이션이 엉키므로 반드시 유일해야 합니다.
  assert.equal(new Set(VERSES.map((verse) => verse.id)).size, VERSES.length);

  for (const verse of VERSES) {
    assert.match(verse.id, /^verse-\d{3}$/);
    assert.ok(verse.text.trim().length > 0, `${verse.id} 본문이 비었습니다`);
    assert.ok(
      verse.reference.trim().length > 0,
      `${verse.id} 출처가 비었습니다`,
    );
    // 절 번호(1. 2.)는 본문에서 걷어내고 출처에만 남깁니다.
    assert.doesNotMatch(verse.text, /(^|\s)\d+\.\s/, `${verse.id}`);
  }
});

test("말씀·반응 설정·디자인이 분리되어 있다", async () => {
  const [config, css, component, packageJson] = await Promise.all([
    readFile(new URL("app/artwork.config.ts", projectRoot), "utf8"),
    readFile(new URL("app/globals.css", projectRoot), "utf8"),
    readFile(
      new URL("app/components/PresenceArtwork.tsx", projectRoot),
      "utf8",
    ),
    readFile(new URL("package.json", projectRoot), "utf8"),
  ]);

  assert.equal((config.match(/id: "verse-/g) ?? []).length, 100);
  assert.equal(
    (config.match(/id: "verse-/g) ?? []).length,
    (config.match(/reference: "/g) ?? []).length,
  );
  assert.match(config, /requiredPresenceSeconds/);
  assert.match(config, /transitionSeconds/);
  assert.match(css, /작품 디자인/);
  assert.match(component, /BrowserPersonDetector/);
  assert.match(packageJson, /@mediapipe\/tasks-vision/);
  assert.doesNotMatch(packageJson, /react-loading-skeleton/);
});
