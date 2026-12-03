"use client";

import { useState, useSyncExternalStore } from "react";
import { track } from "@/lib/laundry/analytics";
import { setHourCycle } from "@/lib/laundry/clock";
import { currentTheme, setTheme, subscribeTheme } from "@/lib/laundry/theme";
import { useHourCycle } from "@/hooks/useHourCycle";
import { CloseIcon, CogIcon } from "./icons";
import { Modal } from "./Modal";

/** The theme showing now, re-rendering the caller when it changes. */
function useTheme() {
  // The server can't know the theme; it renders light and the browser corrects it right away.
  return useSyncExternalStore(subscribeTheme, currentTheme, () => "light" as const);
}

interface ChoiceProps<T extends string> {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}

/** A row of buttons where exactly one is pressed. */
function Choice<T extends string>({ label, value, options, onChange }: ChoiceProps<T>) {
  return (
    <div className="setting">
      <span className="setting-label">{label}</span>
      <div className="segmented" role="group" aria-label={label}>
        {options.map((option) => (
          <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const THEME_OPTIONS = [
  { value: "light", label: "라이트" },
  { value: "dark", label: "다크" },
] as const;

const CLOCK_OPTIONS = [
  { value: "12", label: "AM/PM" },
  { value: "24", label: "24시간" },
] as const;

/** A cogwheel in the header that opens this browser's display settings: light or dark, and 12- or 24-hour times. */
export function SettingsButton() {
  const [open, setOpen] = useState(false);
  const theme = useTheme();
  const cycle = useHourCycle();

  return (
    <>
      <button type="button" className="settings-button" aria-label="설정" title="설정" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <CogIcon />
      </button>

      <Modal open={open} onClose={() => setOpen(false)} id="settings" labelledBy="settings-title">
        <div className="dialog-head">
          <h2 id="settings-title">설정</h2>
          <button type="button" className="icon-button" aria-label="닫기" onClick={() => setOpen(false)}>
            <CloseIcon />
          </button>
        </div>
        <div className="settings">
          <Choice
            label="화면"
            value={theme}
            options={THEME_OPTIONS}
            onChange={(value) => {
              setTheme(value);
              track("settings", { setting: "theme", value });
            }}
          />
          <Choice
            label="시간 표시"
            value={cycle}
            options={CLOCK_OPTIONS}
            onChange={(value) => {
              setHourCycle(value);
              track("settings", { setting: "clock", value });
            }}
          />
        </div>
      </Modal>
    </>
  );
}
