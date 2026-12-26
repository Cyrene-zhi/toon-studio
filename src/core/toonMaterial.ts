import * as T from "three";
import type { Params, Report } from "./types";
import { analyze, type Source } from "./materialAnalyzer";
import { findMetalTrim } from "./metalTrim";
import {
  portraitRole,
  portraitIds,
  portraitUniforms,
  portraitShader,
  lineOutput,
} from "./portrait";
import { defaults, isPortrait, isStudio } from "./presets";
const clayColor = new T.Color("#dbdfe4");
const whiteColor = new T.Color(1, 1, 1);
const zeroColor = new T.Color(0);
const surfaceIds = { standard: 0, face: 1, skin: 2, mixed: 3 };
const skinMask = `
uniform float uSurface,uSkinSoftness;
float skinWeight(vec3 base,float metal) {
  if(uSurface<.5 || uSkinSoftness<=0.) return 0.;
  if(uSurface<2.5) return uSkinSoftness;
  // 合并图集只处理偏暖且非暗褐/品红的漫反射，软遮罩避免在贴图边界切出硬边。
  vec3 c=base/max(base.r,.0001);
  float skin=smoothstep(.04,.13,1.-c.g)*(1.-smoothstep(.45,.60,1.-c.g));
  skin*=smoothstep(-.01,.04,c.g-c.b)*(1.-smoothstep(.23,.38,c.g-c.b));
  return uSkinSoftness*skin*smoothstep(.16,.34,base.r)*(1.-metal)*.92;
}
`;
// 朝向随主光转动的虚拟反射带。原始加算球图保留局部细节，亮暗分区由反射方向决定。
const mmdReflection = `
// 在线性空间采样原始底色，转到近似显示色域区分金边与肤色、白布和红漆。
float goldMask(vec3 col) {
  float chroma = col.r-col.b;
  float hue = (col.g-col.b)/max(.001,chroma);
  return smoothstep(.055,.132,chroma)*smoothstep(.28,.49,col.r)
       * smoothstep(.39,.56,hue)*(1.-smoothstep(1.01,1.11,hue));
}
float silverMask(vec3 col) {
  float delta=col.b-col.r;
  return smoothstep(.015,.04,delta)*(1.-smoothstep(.18,.25,delta))
       * smoothstep(-.01,.012,col.g-col.r)*(1.-smoothstep(.02,.05,col.g-col.b))
       * smoothstep(.16,.31,col.r)*(1.-smoothstep(.85,.96,col.r));
}
vec3 mmdMetalLight(vec3 base, vec3 sphere, vec3 R, float d, float rim, float roughness) {
  vec3 side = vec3(cos(uLightAzimuth),0.,-sin(uLightAzimuth));
  float across = dot(R,side);
  float height = R.y + .12*across + .08*dot(R,uLight);
  float diagonal = across - .5*R.y;
  // 高粗糙度拉宽过渡、压低峰值。细小曲面另按屏幕导数收敛亮带。
  float r = clamp(.35*roughness + uRoughBias,0.,1.);
  float blur = .035*r;
  float edge = fwidth(height);
  float crossEdge = fwidth(diagonal);
  float line = 1.-smoothstep(.009,.046+blur+min(.08,edge),abs(height-.325));
  float crossLine = 1.-smoothstep(.005,.039+blur+min(.08,crossEdge),abs(abs(diagonal)-.68));
  float bounce = 1.-smoothstep(.030,.11+blur+min(.08,edge),abs(height+.46));
  float sky = smoothstep(-.12-blur,.06+blur,height);
  float dark = 1.-smoothstep(.030,.16+blur+min(.08,edge),abs(height-.21));
  vec3 tint = clamp(base / max(.035,max(max(base.r,base.g),base.b)),0.,1.);
  vec3 c = mix(base*.43*vec3(.95,.88,1.21),base*vec3(1.50,1.33,1.12),sky);
  c *= (1.-.56*dark)*(.83+.23*d);
  // 高明度镶边容易被原图高光和球图同时冲白。降低底光，给灯带留出反差。
  if (uMmdMetal > 1.5) {
    float hotBase = smoothstep(.45,.92,max(base.r, max(base.g,base.b)));
    c *= mix(vec3(1.),vec3(.76,.69,.63),hotBase*sky);
    c += sphere*tint*.26;
  } else {
    c += sphere*tint*.84;
  }
  float spec = .81*line/(1.+edge) + .43*crossLine/(1.+crossEdge) + .29*bounce;
  c += mix(tint,vec3(1.),.44)*(spec*(1.-.33*r)+.38*rim);
  vec3 hot = max(c-.78,vec3(0.));
  return min(c,vec3(.78)) + hot/(1.+hot*4.55);
}
`;
const shader = `
vec3 N=normalize(normal);
vec3 L=normalize(mat3(viewMatrix)*uLight);
float d=dot(N,L)*.5+.5;
float w=max(uSoft,fwidth(d));
float band=smoothstep(uCut-w,uCut+w,d);
if(uBands>2.5)band=band*.6+smoothstep(uCut+.205-w,uCut+.205+w,d)*.4;
if(uSculpt>.5)band=smoothstep(.07,1.,d);
vec3 base=uClay>.5?diffuse:diffuseColor.rgb;
vec3 tint=mix(vec3(.59,.67,.94),vec3(.99,.60,.52),uWarm*.5+.5);
vec3 shade=base*mix(vec3(1.),tint*(.56+.19*base),uShadow);
vec3 V=normalize(vViewPosition);
vec3 H=normalize(L+V);
float s=smoothstep(.81+.18*roughnessFactor,.85+.15*roughnessFactor,max(0.,dot(N,H)));
if(uCinematic>.5){
  float ndh=max(0.,dot(N,H));
  float specW=max(.04+.12*roughnessFactor,fwidth(ndh));
  s=smoothstep(.80+.14*roughnessFactor-specW,.85+.10*roughnessFactor+specW,ndh);
}
float rim=pow(1.-clamp(dot(N,V),0.,1.),3.);
float sky=(mat3(viewMatrix)*vec3(0.,1.,0.0)).y;
vec3 outgoingLight=mix(shade,base,band)*(.96+.04*sky+.035*dot(N,mat3(viewMatrix)*vec3(0,1,0)));
float strength=skinWeight(base,metalnessFactor);
float rimAmt=uCinematic>.5
  ? pow(1.-clamp(dot(N,V),0.,1.),3.8)*smoothstep(.36,.82,d)/(1.+1.5*fwidth(d))*mix(1.,.25,strength)
  : rim*(.3+.7*d);
outgoingLight+=uShine*s*mix(vec3(1.),base,metalnessFactor)*(.22+metalnessFactor+.7*(1.-roughnessFactor))+rimAmt*uRim+totalEmissiveRadiance;
if(strength>0.){
  float facial=uSurface>2.5 ? .42 : step(.5,uSurface)*step(uSurface,1.5);
  // 用宽过渡保留主光方向，压低小曲面上交替出现的明暗色块和油亮高光。
  float softness=.22+uSoft*.65+.10*facial+.14*uCinematic;
  float center=uCut-.025-.015*facial;
  float wrapLight=smoothstep(center-softness,center+softness,d);
  float indirect=mix(wrapLight,d,.27+.28*facial);
  vec3 skinTint=uCinematic>.5
    ? vec3(.88,.58,.50)
    : mix(vec3(.69,.51,.56),vec3(.85,.52,.40),uWarm*.5+.5);
  float skinDepth=uCinematic>.5 ? mix(.76,.58,facial) : mix(.90,.74,facial);
  vec3 skinLight=base*mix(vec3(1.),skinTint,(1.-indirect)*uShadow*skinDepth);
  float gloss=pow(max(0.,dot(N,H)),8.)*uShine;
  skinLight+=base*(gloss*mix(.095,.035,facial)+rim*uRim*.09);
  outgoingLight=mix(outgoingLight,skinLight+totalEmissiveRadiance,strength);
}
// 原生球形贴图只使用视图法线，程序化反射则以世界空间为基准。
float metalCoverage = 0.;
if (uReflect > .001 && uClay < .5) {
  vec3 diffuseLight = outgoingLight;
  vec3 sphere = vec3(0.);
  if (uEnvMode > .5) {
    vec2 uvSphere = vec2(.5 + .5*N.x, .5 - .5*N.y);
    vec3 sp = texture2D(uEnvMap, clamp(uvSphere,.002,.998)).rgb;
    if (uEnvMode < 1.5) {
      outgoingLight *= mix(vec3(1.), sp*1.15, uReflect);
    } else {
      // 加算球图按显示亮度绘制。在线性输出里恢复暗色反光，并给亮部留余量。
      sphere = pow(sp,vec3(1./2.2));
      vec3 light = sphere*uReflect;
      vec3 room = max(vec3(0.),1.-outgoingLight);
      outgoingLight += light * min(room*1.42,vec3(1.));
    }
  } else if (uPbrMetal > .5) {
    float r = clamp(roughnessFactor + uRoughBias, .06, .96);
    vec3 eyeDir = isOrthographic ? vec3(0.,0.,1.) : V;
    vec3 metalN = N;
    #ifdef USE_NORMALMAP_TANGENTSPACE
      vec2 du = dFdx(vNormalMapUv), dv = dFdy(vNormalMapUv);
      float area = abs(du.x*dv.y-du.y*dv.x);
      if (area <= 1e-5*length(du)*length(dv) || !(dot(N,N)>.5))
        metalN = nonPerturbedNormal;
    #endif
    vec3 Rw = normalize(transpose(mat3(viewMatrix))*reflect(-eyeDir,metalN));
    float across = dot(Rw.xz,vec2(cos(uLightAzimuth),-sin(uLightAzimuth)));
    float lamp = dot(Rw,uLight);
    float edge = .012 + .18*r*r + fwidth(Rw.y);
    float horizon = smoothstep(-.10-edge,-.10+edge,Rw.y);
    float skyBand = smoothstep(.20-edge,.20+edge,Rw.y);
    float envBand = .28*(1.-horizon) + .74*skyBand + .19*max(Rw.y,0.);
    vec3 skyTint = mix(vec3(.82,.92,1.12),vec3(1.15,.94,.80),uWarm*.5+.5);
    vec3 envTint = mix(vec3(.18,.23,.32),vec3(1.65,1.60,1.52),envBand);
    envTint *= mix(vec3(1.),skyTint,skyBand*.65);
    envTint = mix(envTint,vec3(.83),r*r*.75);
    // 在虚拟长条灯的边界保留像素宽过渡。导数在逐像素金属度判断前计算。
    float width = .075+.40*r*r;
    float feather = .012+.20*r*r+fwidth(across);
    float specPeak = (1.-smoothstep(width-feather,width+feather,abs(across)))
                      * smoothstep(.38-.18*r,.84,lamp);
    float strip = abs(Rw.y-.27-.16*across);
    float bounce = (1.-smoothstep(.035,.085+.22*r*r+fwidth(strip),strip))
                 * smoothstep(-.85,.5,across);
    float mAmt = metalnessFactor*uReflect*smoothstep(.025,.15,metalnessFactor);
    if (uSurface>.5 && uSurface<2.5) mAmt *= 1.-strength;
    vec3 F0 = mix(vec3(.04),base,metalnessFactor);
    float fresnel = pow(1.-clamp(dot(metalN,eyeDir),0.,1.),4.);
    vec3 metalCol = mix(shade,base*envTint,.82)
                  + F0*fresnel*(.50-.3*r)
                  + mix(F0,sqrt(max(F0,vec3(0.))),.52)
                    * (specPeak*1.85 + bounce*.92)*(1.25-r);
    // 仅压缩亮端，避免中间调变灰。
    vec3 hot = max(metalCol-.68,vec3(0.));
    metalCol = min(metalCol,vec3(.68)) + hot/(1.+hot*3.125);
    outgoingLight = mix(outgoingLight,metalCol+totalEmissiveRadiance,mAmt);
  }
  if (uMmdMetal>.5 && uMetalBoost>0.) {
    vec3 eyeDir = isOrthographic ? vec3(0.,0.,1.) : V;
    vec3 R = transpose(mat3(viewMatrix))*reflect(-eyeDir,N);
    // 在逐像素遮罩之前计算导数。无球图时仅使用程序化反射。
    vec3 c = mmdMetalLight(base,sphere,R,d,rim,roughnessFactor);
    vec3 col = pow(max(base,vec3(0.)),vec3(1./2.2));
    float weight = uMmdMetal < 1.5 ? 1. : uMmdMetal < 2.5 ? goldMask(col) : silverMask(col);
    #ifdef METAL_TRIM
      if (uMmdMetal > 3.5)
        weight = vMetalTrim > .75 ? goldMask(col) : vMetalTrim > .25 ? silverMask(col) : 0.;
    #endif
    metalCoverage = weight;
    if (weight > 0.)
      outgoingLight = mix(outgoingLight,mix(diffuseLight,c+totalEmissiveRadiance,uReflect),uMetalBoost*weight);
  }
}
${portraitShader}
if (uGlow>.5 && uClay<.5) {
  vec3 litWhite=mix(base,vec3(.96,.97,1.),.72);
  float gentle=.88+.14*d;
  float haloRim=pow(1.-clamp(dot(N,V),0.,1.),2.2);
  outgoingLight=litWhite*gentle+vec3(.03,.04,.08)*haloRim+totalEmissiveRadiance;
}
#ifdef USE_AOMAP
 outgoingLight*=mix(1.,texture2D(aoMap,vAoMapUv).r,aoMapIntensity);
#endif
if (uInspectMetal>.5) {
  float gray = dot(outgoingLight,vec3(.2126,.7152,.0722));
  outgoingLight = mix(vec3(.015+.18*gray),vec3(.04,1.,.64),metalCoverage);
} else if (uPicked>.5) {
  outgoingLight = mix(outgoingLight,vec3(.04,.90,.78),.38);
}
#ifdef USE_PART_MASK
else if (uPartHighlight>.5 && uPartAlpha>.01) {
  float partM = smoothstep(.18,.55,vPartMask);
  if (partM>.001) outgoingLight = mix(outgoingLight,vec3(.04,.90,.78),.46*partM*uPartAlpha);
}
#endif
`;
function createUniforms() {
  return {
    uPortrait: { value: 0 },
    uCinematic: { value: 0 },
    uHairColor: { value: 0 },
    uEyes: { value: new T.Vector4(0, 0, 0, 0) },
    uReveal: { value: 0 },
    uLinePass: { value: 0 },
    uLineMap: { value: null as T.Texture | null },
    uLineDepth: { value: null as T.Texture | null },
    uLineView: { value: new T.Vector4() },
    uLight: { value: new T.Vector3(0, 0.78, 1).normalize() },
    uSoft: { value: defaults.soft },
    uBands: { value: defaults.bands },
    uCut: { value: defaults.threshold },
    uWarm: { value: defaults.warm },
    uShadow: { value: defaults.shadow },
    uSkinSoftness: { value: defaults.skinSoftness },
    uShine: { value: defaults.shine },
    uReflect: { value: defaults.reflect },
    uMetalBoost: { value: defaults.metalBoost },
    uInspectMetal: { value: 0 },
    uPartHighlight: { value: 0 },
    uRoughBias: { value: defaults.roughBias },
    uLightAzimuth: { value: 0 },
    uRim: { value: defaults.rim },
    uSculpt: { value: 0 },
    uClay: { value: 0 },
  };
}
function syncUniforms(u: ReturnType<typeof createUniforms>, p: Params) {
  const a = (p.light * Math.PI) / 180;
  const clay = p.preset.endsWith("clay");
  const front = isPortrait(p.preset);
  u.uLight.value
    .set(
      Math.sin(a),
      front ? 0.38 + 0.28 * (1 - Math.cos(a)) : 0.78,
      Math.cos(a),
    )
    .normalize();
  u.uPortrait.value = Number(front);
  u.uCinematic.value = Number(p.preset === "anime_cinematic");
  u.uHairColor.value = p.hairColor;
  u.uSoft.value = p.soft;
  u.uBands.value = p.bands;
  u.uCut.value = p.threshold;
  u.uWarm.value = p.warm;
  u.uShadow.value = p.shadow;
  u.uSkinSoftness.value = clay ? 0 : p.skinSoftness;
  u.uShine.value = p.shine;
  u.uReflect.value = clay ? 0 : p.reflect;
  u.uMetalBoost.value = p.metalBoost;
  u.uRoughBias.value = p.roughBias;
  u.uLightAzimuth.value = a;
  u.uRim.value = p.rim;
  u.uSculpt.value = Number(p.preset === "sculpt_clay");
  u.uClay.value = Number(clay);
}
function smooth(g: T.BufferGeometry) {
  if (g.attributes.smoothNormal) return false;
  const pos = g.attributes.position,
    n = g.attributes.normal,
    table = new Map<string, T.Vector3>();
  if (!g.boundingBox) g.computeBoundingBox();
  const diag = g.boundingBox
    ? g.boundingBox.getSize(new T.Vector3()).length()
    : 0;
  const invStep = diag > 0 && Number.isFinite(diag) ? 10000 / diag : 10000;
  const out = new T.BufferAttribute(new Float32Array(pos.count * 3), 3),
    keys = new Array<string>(pos.count),
    tmp = new T.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const k = `${Math.round(pos.getX(i) * invStep)}/${Math.round(pos.getY(i) * invStep)}/${Math.round(pos.getZ(i) * invStep)}`;
    keys[i] = k;
    let v = table.get(k);
    if (!v) {
      v = new T.Vector3();
      table.set(k, v);
    }
    v.add(tmp.fromBufferAttribute(n, i));
  }
  for (const v of table.values()) {
    if (v.lengthSq() > 1e-12) v.normalize();
    else v.set(0, 0, 0);
  }
  let bad = 0;
  for (let i = 0; i < pos.count; i++) {
    const v = table.get(keys[i])!;
    if (!v.lengthSq()) {
      bad++;
      tmp.fromBufferAttribute(n, i).normalize();
      out.setXYZ(i, tmp.x, tmp.y, tmp.z);
    } else {
      out.setXYZ(i, v.x, v.y, v.z);
    }
  }
  g.setAttribute("smoothNormal", out);
  return bad > 0;
}
// 标准和物理材质保留原生扩展。传统材质只转换贴图与颜色，不把球图叠到棚拍反射上。
function photographic(
  src: Source,
  base: T.MeshStandardMaterial,
  u: ReturnType<typeof createUniforms>,
) {
  const native = src.isMeshStandardMaterial && !src.userData.mmd;
  const mat = native ? src.clone() : base.clone();
  if (!native) {
    mat.bumpMap = src.bumpMap ?? null;
    mat.bumpScale = src.bumpScale ?? 1;
    mat.roughness = src.roughness ?? 0.7;
  }
  mat.vertexColors = base.vertexColors;
  mat.visible = src.visible && !src.isOutline;
  mat.onBeforeCompile = (s) => {
    s.uniforms.uRoughBias = u.uRoughBias;
    s.fragmentShader =
      "uniform float uRoughBias;\n" +
      s.fragmentShader.replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
       roughnessFactor=clamp(roughnessFactor+uRoughBias,0.,1.);
       #ifdef USE_NORMALMAP_TANGENTSPACE
         vec2 du=dFdx(vNormalMapUv),dv=dFdy(vNormalMapUv);
         if(abs(du.x*dv.y-du.y*dv.x)<=1.e-5*length(du)*length(dv)||!(dot(normal,normal)>.5))
           normal=nonPerturbedNormal;
       #endif`,
      );
  };
  mat.customProgramCacheKey = () => "studio-pbr-v1";
  return mat;
}
export function materials(
  meshes: T.Mesh[],
  warnings: string[],
  dirty: boolean,
  eyes?: T.Vector4,
) {
  const reports: Report[] = [],
    owned = new Set<T.Material>();
  const u = createUniforms();
  const headCenter = new T.Vector3();
  const liveForward = new T.Vector3(0, 0, 1);
  let hasLiveHead = false;
  const fallback = new T.DataTexture(
    new Uint8Array([255, 255, 255, 255]),
    1,
    1,
  );
  fallback.needsUpdate = true;
  syncUniforms(u, defaults);
  const shellSize = { value: 0 },
    shellColor = { value: new T.Color() };
  const sources = meshes.flatMap((mesh) => [mesh.material].flat() as Source[]);
  const faceMaps = new Set(
    sources
      .filter(
        (s) => s.map && /^(?:face|脸|臉|顏|顔|颜)[._\s\d]*$/i.test(s.name),
      )
      .map((s) => s.map),
  );
  const references = new Map<T.Texture, number>();
  for (const s of sources)
    if (s.map) references.set(s.map, (references.get(s.map) ?? 0) + 1);
  const records = meshes.map((mesh) => {
    const original = mesh.material;
    const merged =
      meshes.length === 1 &&
      (!Array.isArray(original) || original.length === 1);
    const slots = [original].flat().map((raw) => {
      const src = raw as Source;
      const report = analyze(mesh, src, warnings, merged);
      const generic =
        /^(?:(?:material|mesh|object|mat|default|pmd)|[\s_\d.-])*$/i.test(
          src.name,
        );
      const hint = generic && !Array.isArray(original) ? mesh.name : src.name;
      const isolatedMap = generic && src.map && references.get(src.map) === 1;
      const role =
        !src.isOutline &&
        !merged &&
        !report.clay &&
        report.reflect !== "pbr_metal"
          ? (portraitRole(hint, !!src.map && faceMaps.has(src.map)) ??
            (isolatedMap &&
            report.surface !== "face" &&
            report.surface !== "skin"
              ? portraitRole(src.map!.name.replace(/\.[^.]+$/, ""))
              : undefined))
          : undefined;
      if (role) report.portraitRole = role;
      const uRole = { value: role ? portraitIds[role] : 0 };
      const uSkipHair = { value: 0 };
      const reportIndex = reports.length;
      const hasPartMask =
        mesh instanceof T.SkinnedMesh &&
        !!mesh.geometry.getAttribute("skinIndex") &&
        !!mesh.geometry.getAttribute("skinWeight");
      if (hasPartMask && !mesh.geometry.getAttribute("partMask")) {
        mesh.geometry.setAttribute(
          "partMask",
          new T.BufferAttribute(
            new Float32Array(mesh.geometry.attributes.position.count),
            1,
          ),
        );
      }
      const uMmdMetal = { value: 0 };
      const uGlow = { value: 0 };
      const uPicked = { value: 0 };
      const uPartAlpha = {
        value:
          report.mode === "blend" ||
          src.transparent ||
          (src.opacity ?? 1) < 0.95
            ? 0
            : 1,
      };
      const uSurface = { value: surfaceIds[report.surface] };
      const isHairHi =
        !!src.userData.mmd &&
        src.userData.envMode === 2 &&
        (role === "hair" || role === "fringe") &&
        /(?:hi\s*light|highlight|高光|_d?hi\d*(?:\.|$)|(?:^|[_\s.])hi\d*(?:[_\s.+]|$))/i.test(
          `${src.name} ${src.map?.name ?? ""}`,
        );
      if (!src.isOutline) reports.push(report);
      const mask = report.mode === "mask",
        blend = report.mode === "blend";
      const base = new T.MeshStandardMaterial();
      for (const prop of [
        "map",
        "alphaMap",
        "emissiveMap",
        "emissiveIntensity",
        "normalMap",
        "roughnessMap",
        "metalnessMap",
        "aoMap",
        "roughness",
        "metalness",
        "normalScale",
      ] as const)
        if (src[prop] != null) Object.assign(base, { [prop]: src[prop] });
      if (src.color) base.color.copy(src.color);
      if (src.emissive) base.emissive.copy(src.emissive);
      base.side = src.side;
      base.visible = src.visible && !src.isOutline;
      base.transparent = blend;
      base.depthWrite = !blend;
      base.opacity = blend ? src.opacity : 1;
      base.alphaTest = mask ? src.alphaTest || 0.5 : 0;
      base.vertexColors = report.vertex;
      const normal = base.clone(),
        hull = base.clone();
      const native = report.native ? src.clone() : null;
      if (native) {
        native.visible = base.visible;
        native.outlineWidthFactor = 0;
        owned.add(native);
      }
      normal.visible = hull.visible = base.visible && !blend;
      normal.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, {
          uSurface,
          uSkinSoftness: u.uSkinSoftness,
          uRole,
          uSkipHair,
          uLinePass: u.uLinePass,
          uGlow,
        });
        s.fragmentShader =
          "uniform float uLinePass,uRole,uSkipHair,uGlow;\n" +
          skinMask +
          s.fragmentShader.replace("#include <opaque_fragment>", lineOutput);
      };
      normal.customProgramCacheKey = () => "toon-normal-v4";
      hull.side = T.BackSide;
      hull.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, { shellSize, shellColor, uGlow });
        s.vertexShader =
          "attribute vec3 smoothNormal; uniform float shellSize,uGlow;\n" +
          s.vertexShader
            .replace(
              "#include <beginnormal_vertex>",
              "vec3 objectNormal=smoothNormal;",
            )
            .replace(
              "#include <project_vertex>",
              `#include <project_vertex>
 vec3 shellN=normalize(normalMatrix*objectNormal);
 mvPosition.xyz+=shellN*shellSize*(1.-uGlow);
 gl_Position=projectionMatrix*mvPosition;`,
            );
        s.fragmentShader =
          "uniform vec3 shellColor;\n" +
          s.fragmentShader.replace(
            "#include <opaque_fragment>",
            "gl_FragColor=vec4(shellColor,1.);",
          );
      };
      hull.customProgramCacheKey = () => "toon-shell-v2";
      // 只替换光照输出，保留 Three.js 的蒙皮、形态键、实例变换与贴图逻辑。
      base.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, u, {
          uSurface,
          uRole,
          uEnvMap: {
            value:
              src.userData.envMap instanceof T.Texture
                ? src.userData.envMap
                : fallback,
          },
          uEnvMode: {
            value:
              report.reflect === "matcap_mul"
                ? 1
                : report.reflect === "matcap_add"
                  ? 2
                  : 0,
          },
          uPbrMetal: { value: Number(report.reflect === "pbr_metal") },
          uMmdMetal,
          uGlow,
          uPicked,
          uPartAlpha,
        });
        s.fragmentShader =
          (uSkipHair.value ? "#define FRINGE_LAYER\n" : "") +
          portraitUniforms +
          skinMask +
          "uniform sampler2D uEnvMap; uniform float uEnvMode,uPbrMetal,uReflect,uRoughBias,uLightAzimuth;\n" +
          "uniform vec3 uLight;uniform float uSoft,uBands,uCut,uWarm,uShadow,uShine,uRim,uSculpt,uClay;\n" +
          "uniform float uCinematic,uMmdMetal,uMetalBoost,uInspectMetal,uPartHighlight,uPartAlpha,uGlow,uPicked;\n" +
          mmdReflection +
          s.fragmentShader.replace(
            "vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;",
            shader,
          );
        if (report.mmdMetal === "trim") {
          s.vertexShader =
            "attribute float metalTrim; varying float vMetalTrim;\n" +
            s.vertexShader.replace(
              "#include <begin_vertex>",
              "#include <begin_vertex>\nvMetalTrim = metalTrim;",
            );
          s.fragmentShader =
            "#define METAL_TRIM\nvarying float vMetalTrim;\n" +
            s.fragmentShader;
        }
        if (hasPartMask) {
          s.vertexShader =
            "attribute float partMask; varying float vPartMask;\n" +
            s.vertexShader.replace(
              "#include <begin_vertex>",
              "#include <begin_vertex>\nvPartMask = partMask;",
            );
          s.fragmentShader =
            "#define USE_PART_MASK\nvarying float vPartMask;\n" +
            s.fragmentShader;
        }
      };
      base.customProgramCacheKey = () =>
        (report.mmdMetal === "trim" ? "toon-trim-v11" : "toon-cel-v11") +
        (hasPartMask ? "-pm" : "") +
        uSkipHair.value;
      for (const m of [base, normal, hull]) owned.add(m);
      return {
        src,
        base,
        photo: null as T.MeshStandardMaterial | null,
        normal,
        hull,
        native,
        report,
        reportIndex,
        uMmdMetal,
        uGlow,
        uPicked,
        uRole,
        uSkipHair,
        role,
        isHairHi,
        uSurface,
        main: base as T.Material,
      };
    });
    findMetalTrim(mesh, slots);
    return { mesh, original, slots };
  });
  const allSlots = records.flatMap((r) => r.slots);
  const hasFringe = allSlots.some((s) => s.role === "fringe");
  for (const slot of allSlots)
    slot.uSkipHair.value = Number(
      slot.role === (hasFringe ? "fringe" : "hair"),
    );
  const hair = allSlots.filter((s) => s.uSkipHair.value);
  const lines = allSlots.filter(
    (s) => s.role === "brow" || s.role === "lash" || s.role === "brow_lash",
  );
  const facing = new T.Vector3();
  function use(pass: "main" | "normal" | "hull") {
    for (const { mesh, slots, original } of records)
      mesh.material = Array.isArray(original)
        ? slots.map((s) => s[pass])
        : slots[0][pass];
  }
  const masked = reports.some((m) => m.mode === "mask");
  function update(p: Params) {
    syncUniforms(u, p);
    const studio = isStudio(p.preset);
    shellSize.value = p.width * 0.0023;
    shellColor.value.set(p.ink);
    for (const { mesh, slots } of records) {
      if (
        p.outline === "hull" &&
        !masked &&
        (smooth(mesh.geometry) || dirty) &&
        !warnings.includes("网格异常，建议改用屏幕描边")
      )
        warnings.push("网格异常，建议改用屏幕描边");
      for (const slot of slots) {
        const { src, base: b, normal, hull, native, report } = slot;
        if (src.userData.mmd) {
          const glowEdit = p.glowEdits?.slots[slot.reportIndex];
          const glowOn =
            !studio &&
            !p.preset.endsWith("clay") &&
            src.visible &&
            src.opacity >= 0.999 &&
            report.mode !== "blend" &&
            (glowEdit ? glowEdit === "glow" : !!report.mmdGlow);
          report.glowApplied = glowOn;
          slot.uGlow.value = Number(glowOn);
          const inferred =
            report.mmdMetal === "trim" || report.mmdMetal === "procedural";
          const auto =
            !report.mmdMetal || (inferred && !p.inferMetal)
              ? "off"
              : report.mmdMetal === "trim"
                ? "trim"
                : "full";
          const edit = p.metalEdits?.slots[slot.reportIndex];
          const active =
            !glowOn &&
            !studio &&
            !p.preset.endsWith("clay") &&
            p.metalBoost > 0 &&
            p.reflect > 0.001 &&
            src.visible &&
            src.opacity >= 0.999 &&
            report.mode !== "blend";
          report.metalApplied = active ? (edit ?? auto) : "off";
          slot.uMmdMetal.value = {
            off: 0,
            full: 1,
            gold: 2,
            silver: 3,
            trim: 4,
          }[report.metalApplied];
        }
        const side = p.double ? T.DoubleSide : src.side;
        if (studio) {
          if (!slot.photo) {
            slot.photo = photographic(src, normal, u);
            owned.add(slot.photo);
          }
          const photo = slot.photo;
          if (photo.side !== side) {
            photo.side = side;
            photo.needsUpdate = true;
          }
          if (src.userData.mmd) {
            const transparent = src.opacity < 0.999 || report.mode === "blend";
            photo.visible = src.visible;
            photo.opacity = src.opacity;
            if (photo.transparent !== transparent) photo.needsUpdate = true;
            photo.transparent = transparent;
            photo.depthWrite = !transparent;
          }
          slot.main = photo;
          continue;
        }
        if (src.userData.mmd) {
          // 无球形贴图、灰模和关闭反射时沿用 0.2.3 的高光宽度；
          // 厚涂强对比预设对极端 shininess 做对数压缩并钳制 roughness 下限 >= 0.36 防高光闪烁。
          if (p.preset === "anime_cinematic") {
            const rawShin = Number(src.userData.shininess ?? 0);
            const logGloss =
              Math.log1p(Math.min(Math.max(0, rawShin), 600)) /
              Math.log1p(600);
            b.roughness = T.MathUtils.clamp(0.86 - 0.5 * logGloss, 0.36, 0.88);
          } else {
            b.roughness = src.userData.envMode
              ? T.MathUtils.lerp(0.85, src.roughness, u.uReflect.value)
              : 0.85;
          }
          const hiOverlay = p.preset === "anime_cinematic" && slot.isHairHi;
          const transparent =
            hiOverlay || src.opacity < 0.999 || report.mode === "blend";
          const nextAlphaTest = hiOverlay
            ? 0
            : report.mode === "mask"
              ? src.alphaTest || 0.5
              : 0;
          b.visible = src.visible;
          normal.visible = hull.visible = b.visible && !transparent;
          if (b.transparent !== transparent || b.alphaTest !== nextAlphaTest)
            b.needsUpdate = true;
          b.opacity = src.opacity;
          b.transparent = transparent;
          b.alphaTest = nextAlphaTest;
          b.depthWrite = !transparent;
          b.polygonOffset = hiOverlay;
          b.polygonOffsetFactor = hiOverlay ? -1 : 0;
          b.polygonOffsetUnits = hiOverlay ? -1 : 0;
        }
        const clay = p.preset.endsWith("clay") || report.clay;
        if (native) native.side = side;
        if (normal.side !== side) {
          normal.side = side;
          normal.needsUpdate = true;
        }
        const colorMap =
          clay && !b.alphaTest && !b.transparent ? null : (src.map ?? null);
        const vc = report.vertex && !clay;
        if (
          b.map !== colorMap ||
          b.vertexColors !== vc ||
          b.side !== side ||
          b.emissiveMap !== (clay ? null : (src.emissiveMap ?? null))
        )
          b.needsUpdate = true;
        b.map = colorMap;
        b.vertexColors = vc;
        b.side = side;
        b.color.copy(clay ? clayColor : (src.color ?? whiteColor));
        b.emissive.copy(clay ? zeroColor : (src.emissive ?? zeroColor));
        b.emissiveMap = clay ? null : (src.emissiveMap ?? null);
      }
      mesh.receiveShadow = studio;
      // 同一网格的材质槽共用投影开关。保守跳过混合透明网格，避免透明层投下实心黑影。
      mesh.castShadow =
        studio &&
        slots.every(
          ({ photo }) =>
            !photo?.visible ||
            (!photo.transparent &&
              !(
                photo instanceof T.MeshPhysicalMaterial &&
                photo.transmission > 0
              )),
        );
      if (studio) continue;
      for (const s of slots) {
        s.main =
          s.native && p.mtoon && !p.preset.endsWith("clay") ? s.native : s.base;
        s.uRole.value =
          s.main === s.base &&
          !s.uMmdMetal.value &&
          !s.uGlow.value &&
          !(p.preset === "anime_cinematic" && s.isHairHi) &&
          s.role
            ? portraitIds[s.role]
            : 0;
        s.uSurface.value =
          s.main === s.native ? 0 : surfaceIds[s.report.surface];
      }
    }
    if (eyes && isPortrait(p.preset) && !hasLiveHead) {
      const yaw = (p.frontYaw * Math.PI) / 180;
      headCenter
        .set(eyes.x, eyes.y + 0.22 * eyes.w, eyes.z - 0.68 * eyes.w)
        .applyAxisAngle(new T.Vector3(0, 1, 0), yaw);
      u.uEyes.value.set(headCenter.x, headCenter.y, headCenter.z, eyes.w);
    }
    use("main");
  }
  function setLiveHead(center: T.Vector3, forward: T.Vector3, span: number) {
    hasLiveHead = true;
    headCenter.copy(center);
    liveForward.copy(forward).normalize();
    u.uEyes.value.set(center.x, center.y, center.z, span);
  }
  function clearLiveHead(p: Params) {
    hasLiveHead = false;
    if (eyes && isPortrait(p.preset)) {
      const yaw = (p.frontYaw * Math.PI) / 180;
      headCenter
        .set(eyes.x, eyes.y + 0.22 * eyes.w, eyes.z - 0.68 * eyes.w)
        .applyAxisAngle(new T.Vector3(0, 1, 0), yaw);
      u.uEyes.value.set(headCenter.x, headCenter.y, headCenter.z, eyes.w);
    }
  }
  const shaded = (s: (typeof allSlots)[number]) =>
    s.main === s.base && s.base.visible && !s.uMmdMetal.value && !s.uGlow.value;
  const eligible = (s: (typeof allSlots)[number]) =>
    shaded(s) && s.normal.visible;
  const strands = allSlots.filter(
    (s) => s.role === "hair" || s.role === "fringe",
  );
  const canReveal = () => hair.some(eligible) && lines.some(eligible);
  return {
    reports,
    headFrame: eyes ? "eyes" : "normals",
    get character() {
      return (
        strands.some(shaded) &&
        (!!eyes ||
          lines.some(shaded) ||
          reports.some((r) => r.surface === "face"))
      );
    },
    get hasHair() {
      return strands.some(shaded);
    },
    get hasLines() {
      return canReveal();
    },
    reveal(camera: T.Camera, p: Params) {
      u.uReveal.value = 0;
      if (!isPortrait(p.preset) || !p.fringeReveal || !canReveal())
        return 0;
      // 朝向由相机和模型（动态时由实时头部前向）共同决定，转至侧面或背面时关闭透显。
      camera.getWorldDirection(facing);
      let cosine: number;
      if (hasLiveHead) {
        cosine = -facing.dot(liveForward);
      } else {
        const yaw = (p.frontYaw * Math.PI) / 180;
        cosine = -facing.z * Math.cos(yaw) - facing.x * Math.sin(yaw);
      }
      return p.fringeReveal * T.MathUtils.smoothstep(cosine, 0.52, 0.94);
    },
    linePass(active: boolean) {
      u.uLinePass.value = Number(active);
      if (active) use("normal");
    },
    bindLines(
      rt: T.WebGLRenderTarget,
      amount: number,
      near: number,
      far: number,
    ) {
      u.uLineMap.value = rt.texture;
      u.uLineDepth.value = rt.depthTexture;
      u.uLineView.value.set(1 / rt.width, 1 / rt.height, near, far);
      u.uReveal.value = amount;
    },
    inspectMetal: false,
    pickedSlot: null as number | null,
    partHighlight: false,
    setInspection(active: boolean) {
      u.uInspectMetal.value = Number(active);
    },
    setPartHighlightActive(active: boolean) {
      u.uPartHighlight.value = Number(active && this.partHighlight);
    },
    setPartMask(boneIndices: number[] | null) {
      const hasList = !!boneIndices && boneIndices.length > 0;
      const wanted = new Set<number>(hasList ? boneIndices! : []);
      let any = false;
      for (const { mesh } of records) {
        if (!(mesh instanceof T.SkinnedMesh)) continue;
        const pm = mesh.geometry.getAttribute("partMask") as
          | T.BufferAttribute
          | undefined;
        const si = mesh.geometry.getAttribute("skinIndex") as
          | T.BufferAttribute
          | undefined;
        const sw = mesh.geometry.getAttribute("skinWeight") as
          | T.BufferAttribute
          | undefined;
        if (!pm || !si || !sw) continue;
        const arr = pm.array as Float32Array;
        if (!hasList) {
          if (this.partHighlight) {
            arr.fill(0);
            pm.needsUpdate = true;
          }
          continue;
        }
        for (let vi = 0; vi < arr.length; vi++) {
          let sum = 0;
          for (let k = 0; k < 4; k++) {
            const bi = si.array[vi * 4 + k];
            if (wanted.has(bi)) sum += sw.array[vi * 4 + k];
          }
          const clamped = T.MathUtils.clamp(sum, 0, 1);
          arr[vi] = clamped;
          if (clamped > 0.18) any = true;
        }
        pm.needsUpdate = true;
      }
      this.partHighlight = any;
      u.uPartHighlight.value = Number(any);
    },
    setPicked(slotIndex: number | null) {
      for (const s of allSlots)
        s.uPicked.value = Number(
          slotIndex !== null && s.reportIndex === slotIndex,
        );
    },
    mmd: records.some((r) => r.slots.some((s) => s.src.userData.mmd)),
    masked,
    use,
    update,
    setLiveHead,
    clearLiveHead,
    dispose() {
      for (const { mesh, original, slots } of records) {
        mesh.material = original;
        if (slots.some((s) => s.report.mmdMetal === "trim"))
          mesh.geometry.deleteAttribute("metalTrim");
        if (mesh.geometry.getAttribute("partMask"))
          mesh.geometry.deleteAttribute("partMask");
      }
      owned.forEach((m) => m.dispose());
      fallback.dispose();
    },
  };
}
