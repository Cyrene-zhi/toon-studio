export type WindConfig = {
  preset: "off" | "breeze" | "fresh" | "strong";
  strength: number;
  azimuthDeg: number;
  pitchDeg: number;
  gustiness: number;
  space: "world" | "model";
  showVisual: boolean;
};

import type { Vector3Tuple } from "three";
export type Tier = "auto" | "lite" | "standard" | "high";
export type MetalEdit = "full" | "gold" | "silver" | "off";
export type MetalEdits = { hash: string; slots: Record<string, MetalEdit> };
export type GlowEdit = "glow" | "off";
export type GlowEdits = { hash: string; slots: Record<string, GlowEdit> };
export type Style =
  | "universal_cel"
  | "anime_clean"
  | "anime_warm"
  | "anime_front"
  | "anime_cinematic"
  | "minimal_no_outline"
  | "studio_product"
  | "studio_portrait"
  | "anime_grey_clay"
  | "sculpt_clay";
export type Params = {
  preset: Style;
  gpu: Tier;
  resolution: number;
  projection: "perspective" | "ortho";
  frontYaw: number;
  focus: Vector3Tuple | null;
  expression: number;
  expressionPreset: string;
  strength: number;
  idle: boolean;
  standPose: boolean;
  turntable: boolean;
  lookAt: boolean;
  blink: boolean;
  idleStrength: number;
  background: "solid" | "gradient" | "transparent";
  bg: string;
  bg2: string;
  outline: "screen" | "hull" | "off";
  ink: string;
  width: number;
  depth: number;
  crease: number;
  fade: number;
  bands: number;
  threshold: number;
  soft: number;
  warm: number;
  shadow: number;
  skinSoftness: number;
  hairColor: number;
  fringeReveal: number;
  reflect: number;
  metalBoost: number;
  inferMetal: boolean;
  metalEdits: MetalEdits | null;
  glowEdits: GlowEdits | null;
  roughBias: number;
  rim: number;
  shine: number;
  light: number;
  exposure: number;
  fill: number;
  key: number;
  selfShadow: number;
  mtoon: boolean;
  double: boolean;
  ao: boolean;
};
export interface Report {
  name: string;
  portraitRole?: "hair" | "fringe" | "brow" | "lash" | "brow_lash";
  readonly reflect: "none" | "matcap_mul" | "matcap_add" | "pbr_metal";
  mmdMetal?: "material" | "sphere" | "procedural" | "trim";
  metalApplied?: MetalEdit | "trim";
  mmdGlow?: boolean;
  glowApplied?: boolean;
  readonly weakMetal?: boolean;
  surface: "standard" | "face" | "skin" | "mixed";
  mode: "opaque" | "mask" | "blend";
  fraction: number;
  partial: number;
  vertex: boolean;
  texture: boolean;
  emission: boolean;
  clay: boolean;
  native: boolean;
}
export type Profile = {
  renderer: string;
  maxSize: number;
  buffer: number;
  samples: number;
  auto: Tier;
};
export type SceneTransform = {
  visible: boolean;
  scale: number;
  x: number;
  y: number;
  z: number;
  yawDeg: number;
};
export type SceneManifestInfo = {
  name: string;
  sha256: string;
  files: Record<string, string>;
  transform: SceneTransform;
};
export type Manifest = {
  version: number;
  input: string;
  sha256: string;
  files: Record<string, string>;
  params: Params;
  gpu: Profile;
  tier: Tier;
  materials: Report[];
  warnings: string[];
  views: Record<string, unknown>;
  environmentScene?: SceneManifestInfo;
};
