import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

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
  assert.match(html, /예시 말씀 구절 1/);
  assert.match(html, /관객용 화면 열기/);
  assert.match(html, /사람 없음/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape/);
  assert.doesNotMatch(html, /react-loading-skeleton/);
});

test("관객용 경로는 작품 화면만 렌더링한다", async () => {
  const response = await render("/?display=1");
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /말씀 작품 화면/);
  assert.doesNotMatch(html, /작품 제어판/);
  assert.doesNotMatch(html, /관객용 화면 열기/);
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

  assert.equal((config.match(/id: "example-/g) ?? []).length, 5);
  assert.match(config, /requiredPresenceSeconds/);
  assert.match(config, /transitionSeconds/);
  assert.match(css, /작품 디자인/);
  assert.match(component, /BrowserPersonDetector/);
  assert.match(packageJson, /@mediapipe\/tasks-vision/);
  assert.doesNotMatch(packageJson, /react-loading-skeleton/);
});
