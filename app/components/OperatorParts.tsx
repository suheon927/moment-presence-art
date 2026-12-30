"use client";

import type { ReactNode } from "react";
import type { FlowStep, HealthItem } from "../lib/operator-status";

export type OperatorTab = "live" | "setup" | "verses";

const TABS: { id: OperatorTab; label: string }[] = [
  { id: "live", label: "전시 중" },
  { id: "setup", label: "맞추기" },
  { id: "verses", label: "말씀" },
];

export function OperatorTabs({
  current,
  onSelect,
}: {
  current: OperatorTab;
  onSelect: (tab: OperatorTab) => void;
}) {
  return (
    <nav className="operator-tabs" aria-label="관리 화면">
      {TABS.map((tab) => (
        <button
          key={tab.id}
          type="button"
          className={tab.id === current ? "is-active" : ""}
          aria-current={tab.id === current ? "page" : undefined}
          onClick={() => onSelect(tab.id)}
          data-testid={`tab-${tab.id}`}
        >
          {tab.label}
        </button>
      ))}
    </nav>
  );
}

const HEALTH_MARK: Record<HealthItem["level"], string> = {
  ok: "M4 10.5l4 4 8-9",
  wait: "M10 3a7 7 0 1 0 .01 0M10 6.5v4l2.5 1.5",
  attention: "M10 2.5a7.5 7.5 0 1 0 .01 0M10 6v5M10 13.4v.8",
};

export function HealthList({ items }: { items: HealthItem[] }) {
  return (
    <ul className="health-list" aria-label="점검 항목">
      {items.map((item) => (
        <li key={item.key} className={`is-${item.level}`}>
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d={HEALTH_MARK[item.level]} />
          </svg>
          <span>
            <strong>{item.title}</strong>
            <small>{item.detail}</small>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function FlowSteps({ steps }: { steps: FlowStep[] }) {
  return (
    <ol className="flow-steps" aria-label="반응 흐름">
      {steps.map((step) => (
        <li
          key={step.key}
          className={step.current ? "is-current" : ""}
          aria-current={step.current ? "step" : undefined}
        >
          <span className="flow-bar" aria-hidden="true">
            <i style={{ transform: `scaleX(${step.progress})` }} />
          </span>
          <strong>{step.label}</strong>
          <small>{step.value}</small>
        </li>
      ))}
    </ol>
  );
}

/** 자주 쓰지 않는 설정을 접어 두는 묶음 */
export function SettingGroup({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <details className="setting-group">
      <summary>{title}</summary>
      <div className="settings-list">{children}</div>
    </details>
  );
}

export function RangeSetting({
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
