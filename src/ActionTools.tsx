import { useEffect, useReducer } from "react";
import { actions, type ActionId } from "./core/actionPresets";
import type { ActionController } from "./core/actionController";

type Props = {
  action: ActionController;
  playing: boolean;
  applyPlayback: (playing: boolean) => void;
  manualExpression: boolean;
};

export function ActionTools({
  action,
  playing,
  applyPlayback,
  manualExpression,
}: Props) {
  const [, refresh] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    action.onChange = refresh;
    return () => {
      action.onChange = undefined;
    };
  }, [action]);
  const percent = Math.round(action.progress * 100);
  return (
    <section className="action-tools" aria-label="基础动作">
      <div className="expr-head">
        <span>基础动作</span>
        <button
          className="expr-more"
          onClick={() => {
            if (action.sequence) action.play("neutral");
            else action.demo();
            applyPlayback(true);
          }}
        >
          {action.sequence ? "结束连播" : "一键连播"}
        </button>
        <select
          aria-label="动作速度"
          value={action.speed}
          onChange={(e) => {
            action.speed = Number(e.target.value);
            refresh();
          }}
        >
          {[0.5, 0.75, 1, 1.25, 1.5].map((n) => (
            <option key={n} value={n}>
              {n}× 速度
            </option>
          ))}
        </select>
      </div>
      <div className="expr-grid">
        {(Object.keys(actions) as ActionId[]).map((k) => (
          <button
            key={k}
            className={action.id === k ? "chosen" : ""}
            aria-pressed={action.id === k}
            onClick={() => {
              action.play(k);
              applyPlayback(true);
            }}
          >
            {actions[k].label}
          </button>
        ))}
      </div>
      {action.active && (
        <div className="action-track">
          <div className="action-progress">
            <input
              type="range"
              aria-label="动作进度"
              min={0}
              max={1000}
              value={Math.round(action.progress * 1000)}
              onChange={(e) => {
                action.seek(Number(e.target.value) / 1000);
                applyPlayback(false);
              }}
            />
            <output>{percent}%</output>
            <button onClick={() => applyPlayback(!playing)}>
              {playing ? "定格" : "继续"}
            </button>
            {action.id !== "neutral" && (
              <button
                onClick={() => {
                  action.replay();
                  applyPlayback(true);
                }}
              >
                重播
              </button>
            )}
          </div>
          <div className="motion-toggles">
            <label
              title={
                manualExpression ? "手动表情优先，选择自然状态后恢复联动" : ""
              }
            >
              <input
                type="checkbox"
                disabled={manualExpression}
                checked={action.expression && !manualExpression}
                onChange={(e) => {
                  action.expression = e.target.checked;
                  if (!playing) action.seeking = true;
                  refresh();
                  applyPlayback(playing);
                }}
              />
              {manualExpression ? "手动表情优先" : "表情联动"}
            </label>
            <label>
              <input
                type="checkbox"
                checked={action.breathing}
                onChange={(e) => {
                  action.breathing = e.target.checked;
                  if (!playing) action.seeking = true;
                  refresh();
                  applyPlayback(playing);
                }}
              />
              保留呼吸
            </label>
          </div>
        </div>
      )}
    </section>
  );
}
