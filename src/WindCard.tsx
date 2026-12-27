import type { PointerEvent } from "react";
import { RotateCcw, Wind } from "lucide-react";
import {
  DEFAULT_WIND,
  sanitizeWindConfig,
  WIND_PRESETS,
} from "./core/physicsConfig";
import type { WindConfig } from "./core/types";

const presets = [
  ["off", "无风"],
  ["breeze", "微风"],
  ["fresh", "清风"],
  ["strong", "强风"],
] as const;
const directions = [
  [180, "背后吹"],
  [90, "左侧吹"],
  [270, "右侧吹"],
  [0, "正面吹"],
] as const;

export function WindCard({
  cfg,
  onChange,
  playing,
  canSimulate,
}: {
  cfg: WindConfig;
  onChange: (next: WindConfig) => void;
  playing: boolean;
  canSimulate: boolean;
}) {
  function change(patch: Partial<WindConfig>) {
    onChange(sanitizeWindConfig({ ...cfg, ...patch }));
  }
  function point(event: PointerEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const dx = event.clientX - box.left - box.width / 2;
    const dy = event.clientY - box.top - box.height / 2;
    if (Math.hypot(dx, dy) < 4) return;
    change({ azimuthDeg: ((Math.atan2(-dx, dy) * 180) / Math.PI + 360) % 360 });
  }
  function slider(key: "strength" | "gustiness" | "pitchDeg", label: string) {
    const pitch = key === "pitchDeg";
    const value = cfg[key];
    return (
      <label className="slider">
        {label}
        <input
          type="range"
          aria-label={label}
          min={pitch ? -25 : 0}
          max={pitch ? 45 : 1}
          step={pitch ? 1 : 0.01}
          value={value}
          onChange={(e) => change({ [key]: +e.target.value })}
        />
        <output>{pitch ? value + "°" : Math.round(value * 100) + "%"}</output>
      </label>
    );
  }
  const angle = cfg.azimuthDeg % 360;
  const degrees = Math.round(angle) % 360;
  return (
    <article className="wind-card">
      <div className="wind-toolbar">
        <h3>
          <Wind />
          风向模拟
        </h3>
        <div className="segments" role="group" aria-label="风力预设">
          {presets.map(([preset, label]) => {
            const selected = cfg.strength === WIND_PRESETS[preset];
            return (
              <button
                key={preset}
                aria-pressed={selected}
                className={selected ? "chosen" : ""}
                onClick={() =>
                  change({ preset, strength: WIND_PRESETS[preset] })
                }
              >
                {label}
              </button>
            );
          })}
        </div>
        <button
          className="wind-reset"
          title="重置风场为无风"
          aria-label="重置风场为无风"
          onClick={() => onChange({ ...DEFAULT_WIND })}
        >
          <RotateCcw />
        </button>
      </div>
      <div className="wind-bearing">
        <svg
          viewBox="0 0 100 100"
          className="wind-dial"
          role="slider"
          aria-label="水平风向角"
          aria-valuemin={0}
          aria-valuemax={360}
          aria-valuenow={degrees}
          aria-valuetext={degrees + "°"}
          tabIndex={0}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            point(e);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) point(e);
          }}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 15 : 1;
            if (e.key === "Home") change({ azimuthDeg: 0 });
            else if (e.key === "End") change({ azimuthDeg: 359 });
            else if (
              ["ArrowLeft", "ArrowDown", "ArrowRight", "ArrowUp"].includes(
                e.key,
              )
            )
              change({
                azimuthDeg:
                  (angle +
                    (["ArrowLeft", "ArrowDown"].includes(e.key)
                      ? -step
                      : step) +
                    360) %
                  360,
              });
            else return;
            e.preventDefault();
          }}
        >
          <circle cx="50" cy="50" r="47" fill="#f2f9f8" stroke="#c7dfdd" />
          {Array.from({ length: 36 }, (_, i) => (
            <path
              key={i}
              d={i % 9 ? "M50 6v3" : "M50 5v6"}
              transform={"rotate(" + i * 10 + " 50 50)"}
              stroke={i % 9 ? "#bed4d3" : "#53837f"}
              strokeWidth={i % 9 ? 1 : 2}
            />
          ))}
          <g transform={"rotate(" + angle + " 50 50)"} fill="currentColor">
            <path d="M49 87V24l-6 3 7-14 7 14-6-3v63z" />
            <circle
              cx="50"
              cy="87"
              r="4"
              fill="white"
              stroke="currentColor"
              strokeWidth="2.5"
            />
          </g>
          <circle cx="50" cy="50" r="18" fill="white" stroke="#d2e3df" />
          <text
            x="50"
            y="54"
            textAnchor="middle"
            fontSize="13"
            fontWeight="600"
            fill="#193f43"
          >
            {degrees}°
          </text>
        </svg>
        <div className="wind-quick" role="group" aria-label="来风方向">
          {directions.map(([value, label]) => (
            <button
              key={value}
              aria-pressed={degrees === value}
              onClick={() => change({ azimuthDeg: value })}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {slider("strength", "风力强度")}
      {slider("gustiness", "阵风起伏")}
      {!canSimulate ? (
        <p className="simple-tip">未识别到可受风的物理链，仅预览风向。</p>
      ) : (
        !playing &&
        cfg.strength > 0.001 && (
          <p className="simple-tip">物理已暂停。播放待机后可观察风场变化。</p>
        )
      )}
      <p className="simple-tip">角度表示风的来向，箭头指向吹去的方向。舞台固定风以初始正面为准，0° 前方 +Z，90° 左侧 −X，180° 背后 −Z，270° 右侧 +X。镜头不改变风向。</p>
      <details className="fold-sub">
        <summary>更多风场细节</summary>
        {slider("pitchDeg", "风向仰角")}
        <div className="row">
          风向参考系
          <div className="segments" role="group" aria-label="风向参考系">
            {(["world", "model"] as const).map((space) => (
              <button
                key={space}
                className={cfg.space === space ? "chosen" : ""}
                aria-pressed={cfg.space === space}
                onClick={() => change({ space })}
              >
                {space === "world" ? "舞台固定风" : "跟随人物转"}
              </button>
            ))}
          </div>
        </div>
        <label className="wind-show">
          <input
            type="checkbox"
            checked={cfg.showVisual}
            onChange={(e) => change({ showVisual: e.target.checked })}
          />
          显示风向箭头与风线
        </label>
      </details>
    </article>
  );
}
