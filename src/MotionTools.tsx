import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { Studio } from "./core/renderer";
import type { TurnTempo } from "./core/characterTurn";

type TurnState = "idle" | "running" | "paused";
type Props = {
  studio: Studio;
  eyeRequest: number;
  stopTable: (standing?: boolean) => void;
  turn: TurnState;
};

export function MotionTools({ studio, eyeRequest, stopTable, turn }: Props) {
  const [panel, setPanel] = useState<"turn" | "character" | "eyes" | null>(
    null,
  );
  const [tempo, setTempo] = useState<TurnTempo>("normal");
  const canStep = !!studio.data?.asset.mmd?.turnRig;
  const [speed, setSpeed] = useState<90 | 180 | 270>(180);
  const [direction, setDirection] = useState<-1 | 1>(1);
  const [gaze, setGaze] = useState<{ x: number; y: number } | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const hasEyes = studio.data?.asset.mmd?.rigSummary.eyes;
  useEffect(() => {
    if (eyeRequest && hasEyes) {
      setPanel("eyes");
      container.current?.scrollIntoView({ block: "nearest" });
    }
  }, [eyeRequest, hasEyes]);
  function point(x: number, y: number) {
    x = Math.min(1, Math.max(-1, x));
    y = Math.min(1, Math.max(-1, y));
    setGaze({ x, y });
    studio.setManualEyeGaze(x * 0.22, y * 0.16);
  }
  function drag(e: PointerEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    point(
      (2 * (e.clientX - r.left)) / r.width - 1,
      (2 * (e.clientY - r.top)) / r.height - 1,
    );
  }
  function start(angle: 180 | 360) {
    stopTable();
    studio.startTurn(angle, direction, speed);
  }
  return (
    <div className="motion-tools" ref={container}>
      <div className="segments">
        <button
          aria-expanded={panel === "character"}
          className={panel === "character" ? "chosen" : ""}
          onClick={() => setPanel(panel === "character" ? null : "character")}
        >
          角色转身
        </button>
        <button
          aria-expanded={panel === "turn"}
          className={panel === "turn" ? "chosen" : ""}
          onClick={() => setPanel(panel === "turn" ? null : "turn")}
        >
          转身测试
        </button>
        {hasEyes && (
          <button
            aria-expanded={panel === "eyes"}
            className={panel === "eyes" ? "chosen" : ""}
            onClick={() => setPanel(panel === "eyes" ? null : "eyes")}
          >
            调眼神
          </button>
        )}
        {turn !== "idle" && (
          <button onClick={() => studio.pauseTurn()}>
            {turn === "paused" ? "继续转身" : "暂停定格"}
          </button>
        )}
      </div>
      {panel === "character" && !canStep && (
        <div className="motion-options">
          <small>
            未识别到可换步的双腿骨链和鞋底权重。可用转身测试观察头发和衣物惯性。
          </small>
          <button onClick={() => setPanel("turn")}>打开转身测试</button>
        </div>
      )}
      {panel === "character" && canStep && (
        <div className="motion-options">
          <div className="row">
            <select
              aria-label="角色转身方向"
              value={direction}
              onChange={(e) => setDirection(e.target.value === "1" ? 1 : -1)}
            >
              <option value={1}>向右转</option>
              <option value={-1}>向左转</option>
            </select>
            <select
              aria-label="角色转身节奏"
              value={tempo}
              onChange={(e) => setTempo(e.target.value as TurnTempo)}
            >
              <option value="slow">舒缓</option>
              <option value="normal">自然</option>
              <option value="quick">快速</option>
            </select>
          </div>
          <div className="segments">
            <button
              disabled={turn !== "idle"}
              onClick={() => {
                stopTable(true);
                studio.startCharacterTurn(direction, tempo);
              }}
            >
              {studio.characterTurning
                ? turn === "paused"
                  ? "已定格"
                  : "转身中…"
                : studio.facingBack
                  ? "转回正面"
                  : "转向背面"}
            </button>
            <button
              onClick={() => {
                stopTable();
                studio.resetSpin();
                studio.poseForExport();
              }}
            >
              重置正面
            </button>
          </div>
          <small>从当前朝向转 180°，换步后留出发梢和裙摆回落的时间。</small>
        </div>
      )}
      {panel === "turn" && (
        <div className="motion-options">
          <div className="row">
            <select
              aria-label="转身方向"
              value={direction}
              onChange={(e) => setDirection(e.target.value === "1" ? 1 : -1)}
            >
              <option value={1}>向右转</option>
              <option value={-1}>向左转</option>
            </select>
            <select
              aria-label="转身速度"
              value={speed}
              onChange={(e) =>
                setSpeed(Number(e.target.value) as 90 | 180 | 270)
              }
            >
              <option value={90}>慢速 90°/秒</option>
              <option value={180}>中速 180°/秒</option>
              <option value={270}>快速 270°/秒</option>
            </select>
          </div>
          <div className="segments">
            <button
              disabled={studio.characterTurning}
              onClick={() => start(180)}
            >
              转 180°
            </button>
            <button
              disabled={studio.characterTurning}
              onClick={() => start(360)}
            >
              转 360°
            </button>
            <button
              onClick={() => {
                stopTable();
                studio.resetSpin();
                studio.poseForExport();
              }}
            >
              返回正面
            </button>
          </div>
          <small>
            平滑启停，转完保留 3 秒惯性。方向和速度在下次启动时生效。
          </small>
        </div>
      )}
      {panel === "eyes" && hasEyes && (
        <div className="motion-options gaze-box">
          <div
            role="group"
            tabIndex={0}
            aria-label="视线控制盘"
            title="拖动或按方向键调整眼神"
            className="gaze-pad"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              drag(e);
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) drag(e);
            }}
            onKeyDown={(e) => {
              if (
                ![
                  "ArrowUp",
                  "ArrowDown",
                  "ArrowLeft",
                  "ArrowRight",
                  "Home",
                ].includes(e.key)
              )
                return;
              e.preventDefault();
              if (e.key === "Home") point(0, 0);
              else
                point(
                  (gaze?.x ?? 0) +
                    (e.key === "ArrowRight"
                      ? 0.1
                      : e.key === "ArrowLeft"
                        ? -0.1
                        : 0),
                  (gaze?.y ?? 0) +
                    (e.key === "ArrowDown"
                      ? 0.1
                      : e.key === "ArrowUp"
                        ? -0.1
                        : 0),
                );
            }}
          >
            <span
              style={{
                left: 50 + 45 * (gaze?.x ?? 0) + "%",
                top: 50 + 44 * (gaze?.y ?? 0) + "%",
              }}
            />
          </div>
          <div>
            <button onClick={() => point(0, 0)}>回正</button>
            <button
              className={!gaze ? "chosen" : ""}
              onClick={() => {
                setGaze(null);
                studio.clearManualEyeGaze();
              }}
            >
              恢复跟随
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
