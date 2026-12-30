import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SETTINGS } from "../app/artwork.config.ts";
import {
  describeFlow,
  describeHealth,
  describePhase,
  summarizeOperation,
} from "../app/lib/operator-status.ts";
import { createPresenceEngine } from "../app/lib/presence-engine.ts";

const settings = { ...DEFAULT_SETTINGS, requiredPresenceSeconds: 5 };
const engine = (patch = {}) => ({ ...createPresenceEngine(), ...patch });
const situation = (patch = {}) => ({
  inputMode: "camera",
  mediaReady: true,
  failed: false,
  displayOpen: true,
  engine: engine(),
  settings,
  ...patch,
});

test("모두 준비됐을 때만 잘 돌아간다고 말한다", () => {
  assert.equal(summarizeOperation(situation()).tone, "good");
  for (const patch of [
    { inputMode: "manual" },
    { mediaReady: false },
    { displayOpen: false },
    { failed: true },
  ]) {
    assert.notEqual(summarizeOperation(situation(patch)).tone, "good");
  }
});

test("고장은 다른 안내보다 먼저 알린다", () => {
  const summary = summarizeOperation(
    situation({ failed: true, mediaReady: false, displayOpen: false }),
  );
  assert.equal(summary.title, "확인이 필요해요");
});

test("머무르는 동안 남은 시간을 알려 준다", () => {
  const gathering = engine({
    phase: "gathering",
    rawPresent: true,
    chargeMs: 3000,
  });
  assert.match(describePhase(gathering, settings), /2초 뒤에 말씀이 바뀌어요/);
  // 사람이 안 보이는 동안에는 시간이 쌓이지 않으므로 약속하지 않습니다.
  assert.doesNotMatch(
    describePhase({ ...gathering, rawPresent: false }, settings),
    /초 뒤에/,
  );
});

test("흐름은 언제나 다섯 단계이고 지금 단계는 하나다", () => {
  for (const phase of [
    "idle",
    "warming",
    "gathering",
    "transitioning",
    "cooldown",
    "resting",
  ]) {
    const steps = describeFlow(engine({ phase, chargeMs: 2500 }), settings);
    assert.equal(steps.length, 5);
    assert.equal(steps.filter((step) => step.current).length, 1, phase);
    for (const step of steps) {
      assert.ok(step.progress >= 0 && step.progress <= 1, `${phase} ${step.key}`);
    }
  }
  const gathering = describeFlow(
    engine({ phase: "gathering", chargeMs: 2500 }),
    settings,
  )[2];
  assert.equal(gathering.progress, 0.5);
  assert.equal(gathering.value, "2.5초 / 5초");
});

test("시간을 0초로 두어도 진행률이 깨지지 않는다", () => {
  const zero = { ...settings, warmupSeconds: 0, cooldownSeconds: 0 };
  for (const phase of ["warming", "cooldown"]) {
    for (const step of describeFlow(engine({ phase }), zero)) {
      assert.ok(Number.isFinite(step.progress));
      assert.doesNotMatch(step.value, /NaN/);
    }
  }
});

test("점검 항목은 카메라가 준비된 뒤에만 괜찮다고 표시한다", () => {
  const base = {
    inputMode: "camera",
    mediaReady: true,
    failed: false,
    headroom: { level: "fine", title: "", action: "" },
    background: { enabled: true, ready: true, relearning: false, coverage: 0.09 },
    displayOpen: true,
  };
  assert.ok(describeHealth(base).every((item) => item.level === "ok"));

  const off = describeHealth({ ...base, inputMode: "manual", mediaReady: false });
  assert.deepEqual(
    off.map((item) => item.level),
    ["wait", "wait", "wait", "ok"],
  );
  const broken = describeHealth({ ...base, failed: true, displayOpen: false });
  assert.equal(broken[0].level, "attention");
  assert.equal(broken[3].level, "attention");
  const slow = describeHealth({
    ...base,
    headroom: { level: "over", title: "", action: "" },
  });
  assert.equal(slow[1].level, "attention");
});
