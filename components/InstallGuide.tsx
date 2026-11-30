"use client";

import { CloseIcon } from "./icons";
import { Modal } from "./Modal";

interface InstallGuideProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Shown when "이 기기 끝나면 알림" is tapped in iPhone/iPad Safari, where web push
 * only works once the site is added to the home screen. Three pictures walk
 * through it: Share, 홈 화면에 추가, then open from the home screen icon.
 */
export function InstallGuide({ open, onClose }: InstallGuideProps) {
  return (
    <Modal open={open} onClose={onClose} id="install-guide" labelledBy="install-guide-title">
      {open && (
        <div className="guide">
          <div className="dialog-head">
            <h2 id="install-guide-title">iPhone에서 알림 받기</h2>
            <button type="button" className="icon-button" aria-label="닫기" onClick={onClose}>
              <CloseIcon />
            </button>
          </div>
          <p className="dialog-note">iPhone은 홈 화면에 추가한 뒤에만 알림을 받을 수 있어요. 한 번만 하면 돼요.</p>

          <ol className="guide-steps">
            <li>
              <ShareStep />
              <p>
                <b>1</b> 아래쪽 <strong>공유</strong> 버튼을 눌러요. 안 보이면 <strong>⋯</strong> 버튼을 먼저 눌러요.
              </p>
            </li>
            <li>
              <AddStep />
              <p>
                <b>2</b> <strong>홈 화면에 추가</strong>를 누르고, 오른쪽 위 <strong>추가</strong>를 눌러요.
              </p>
            </li>
            <li>
              <OpenStep />
              <p>
                <b>3</b> 홈 화면의 <strong>세탁 모니터링</strong> 아이콘으로 열고, 기기를 눌러 <strong>이 기기 끝나면 알림</strong>을 다시
                눌러요.
              </p>
            </li>
          </ol>

          <button type="button" className="primary guide-done" onClick={onClose}>
            확인
          </button>
        </div>
      )}
    </Modal>
  );
}

/** Safari's bottom toolbar with the Share button circled. */
function ShareStep() {
  return (
    <svg className="guide-art" viewBox="0 0 240 150" role="img" aria-label="Safari 아래쪽 도구 막대의 공유 버튼">
      <rect className="g-phone" x="20" y="6" width="200" height="150" rx="22" />
      <rect className="g-screen" x="28" y="14" width="184" height="142" rx="16" />
      <rect className="g-line" x="44" y="32" width="120" height="8" rx="4" />
      <rect className="g-line" x="44" y="48" width="150" height="8" rx="4" />
      <rect className="g-line" x="44" y="64" width="96" height="8" rx="4" />
      <rect className="g-bar" x="28" y="96" width="184" height="54" />
      <rect className="g-url" x="44" y="104" width="152" height="16" rx="8" />
      <path className="g-icon" d="M52 134l-5 5 5 5M76 134l5 5-5 5" />
      <path className="g-icon" d="M150 134h10v10h-10zM153 131h4M181 133v12M175 133h12v12h-12z" />
      <g className="g-hot">
        <path d="M113 136v-10M109 130l4-4 4 4M108 133h-2v12h14v-12h-2" />
        <circle cx="113" cy="136" r="13" />
      </g>
    </svg>
  );
}

/** The share sheet with 홈 화면에 추가 highlighted. */
function AddStep() {
  const rows = ["복사", "읽기 목록에 추가", "책갈피 추가"];

  return (
    <svg className="guide-art" viewBox="0 0 240 150" role="img" aria-label="공유 메뉴의 홈 화면에 추가">
      <rect className="g-phone" x="20" y="6" width="200" height="150" rx="22" />
      <rect className="g-screen" x="28" y="14" width="184" height="142" rx="16" />
      <rect className="g-sheet" x="36" y="22" width="168" height="128" rx="12" />
      {rows.map((label, i) => (
        <g key={label}>
          <text className="g-text" x="50" y={44 + i * 24}>
            {label}
          </text>
          <rect className="g-glyph" x="180" y={34 + i * 24} width="12" height="12" rx="3" />
        </g>
      ))}
      <g className="g-hot">
        <rect x="40" y="108" width="160" height="26" rx="8" />
        <text className="g-hot-text" x="50" y="126">
          홈 화면에 추가
        </text>
        <path d="M180 115h12v12h-12zM186 118v6M183 121h6" />
      </g>
    </svg>
  );
}

/** A home screen with the app's icon circled. */
function OpenStep() {
  const others = [
    [44, 26],
    [86, 26],
    [128, 26],
    [170, 26],
    [44, 74],
    [128, 74],
    [170, 74],
  ];

  return (
    <svg className="guide-art" viewBox="0 0 240 150" role="img" aria-label="홈 화면의 세탁 모니터링 아이콘">
      <rect className="g-phone" x="20" y="6" width="200" height="150" rx="22" />
      <rect className="g-home" x="28" y="14" width="184" height="142" rx="16" />
      {others.map(([x, y]) => (
        <rect key={`${x}-${y}`} className="g-app" x={x} y={y} width="28" height="28" rx="7" />
      ))}
      <g className="g-hot">
        <circle cx="100" cy="88" r="22" />
      </g>
      <rect x="86" y="74" width="28" height="28" rx="7" fill="#ffffff" />
      <image href="/apple-icon.png" x="86" y="74" width="28" height="28" clipPath="inset(0 round 7px)" />
      <text className="g-label" x="100" y="120" textAnchor="middle">
        세탁 모니터링
      </text>
    </svg>
  );
}
