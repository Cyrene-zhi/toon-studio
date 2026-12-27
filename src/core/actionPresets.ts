// A pose describes contact and timing, never a model's bone indices.
export const actions = {
  neutral: { label: "自然待机", zone: "neutral", seconds: 0.94 },
  wave: { label: "打招呼", zone: "front", seconds: 1.85 },
  think: { label: "思考", zone: "face", seconds: 1.26 },
  fold: { label: "双手抱胸", zone: "crossed", seconds: 1.32 },
} as const;
export type ActionId = keyof typeof actions;
export type ArmKey = "open" | "wave" | "waveOut" | "think" | "fold";
export const armKeys: ArmKey[] = ["open", "wave", "waveOut", "think", "fold"];
export const emptyArm = () => ({
  open: 0,
  wave: 0,
  waveOut: 0,
  think: 0,
  fold: 0,
});
export type ArmMix = ReturnType<typeof emptyArm>;
export const influence = (a: ArmMix) =>
  a.open + a.wave + a.waveOut + a.think + a.fold;
export const neutralFrame = () => ({
  arms: [emptyArm(), emptyArm()],
  face: { wave: 0, think: 0, fold: 0 },
});
export type ActionFrame = ReturnType<typeof neutralFrame>;
