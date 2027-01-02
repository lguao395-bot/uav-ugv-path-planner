import type { CSSProperties, ReactNode } from "react";

interface SliderProps {
  label: string;
  value: number;
  display: string;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}

export function Slider({ label, value, display, min, max, step, onChange }: SliderProps) {
  const fill = { "--fill-pos": `${((value - min) / (max - min)) * 100}%` } as CSSProperties;
  return (
    <label className="field">
      <span className="field-head">
        {label}
        <output>{display}</output>
      </span>
      <input type="range" style={fill} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

interface SelectProps<T extends string> {
  label: string;
  value: T;
  options: Array<[T, string]>;
  disabled?: boolean;
  onChange: (value: T) => void;
}

export function Select<T extends string>({ label, value, options, disabled, onChange }: SelectProps<T>) {
  return (
    <label className="field">
      <span className="field-head">{label}</span>
      <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([id, text]) => (
          <option key={id} value={id}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

interface SwitchProps {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export function Switch({ label, hint, checked, onChange }: SwitchProps) {
  return (
    <label className="switch">
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

interface SegmentedProps<T extends string> {
  label: string;
  value: T;
  options: Array<[T, ReactNode]>;
  onChange: (value: T) => void;
}

export function Segmented<T extends string>({ label, value, options, onChange }: SegmentedProps<T>) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>
          {text}
        </button>
      ))}
    </div>
  );
}

export function Row({ label, topic, tone, children }: { label: string; topic?: string; tone?: "ok" | "bad"; children: ReactNode }) {
  return (
    <div>
      <dt>
        {label}
        {topic && <code>{topic}</code>}
      </dt>
      <dd className={tone}>{children}</dd>
    </div>
  );
}
