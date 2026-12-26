import type { Report } from "./types";
import * as T from "three";
import type { Asset } from "./loader";

// 只在双眼骨骼有效时使用头部近似曲面。一次定位，之后跟随模型旋转。
export function eyeFrame(asset: Asset) {
  const h = asset.vrm?.humanoid;
  const left =
    h?.getRawBoneNode("leftEye") ??
    asset.model.getObjectByProperty("name", "左目");
  const right =
    h?.getRawBoneNode("rightEye") ??
    asset.model.getObjectByProperty("name", "右目");
  const bones: T.Bone[] = [];
  if (!left || !right)
    asset.model.traverse((o) => {
      if (o instanceof T.Bone) bones.push(o);
    });
  const find = (re: RegExp) =>
    bones.find((b) => re.test(b.name.replace(/[_. -]/g, "")));
  const a = left ?? find(/(?:lefteye|eyel|eyeleft|左眼)$/i);
  const b = right ?? find(/(?:righteye|eyer|eyeright|右眼)$/i);
  if (!a || !b) return;
  const l = a.getWorldPosition(new T.Vector3()),
    r = b.getWorldPosition(new T.Vector3());
  const span = l.distanceTo(r);
  if (!(span > 0.005 && span < 0.7) || Math.abs(l.y - r.y) > span * 0.45)
    return;
  const c = l.lerp(r, 0.5);
  return new T.Vector4(c.x, c.y, c.z, span);
}

// 不根据底色猜测头发。独立刘海优先，发饰、眉饰和混合部位保留原材质。
export function portraitRole(
  name: string,
  faceAtlas = false,
): Report["portraitRole"] {
  const n = name
    .normalize("NFKC")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^\p{L}]+/gu, " ")
    .trim();
  if (
    /饰|飾|夹|夾|箍|带|帶|簪|花|冠|纱|紗|宝石|金属|眉心|眉钉|\b(?:clip|hairpin|acc|accessor\w*|ornament|band|bow|pin|metal|ribbon|jewel|flower|veil|mask|cap|tie|browring|cloth|dress|shirt|helm\w*|hat|beard)\b/.test(
      n,
    )
  )
    return;
  // 缩写容易与人名、配件重名，只接受与独立脸材质共用贴图的简写。
  if (faceAtlas && /^(?:mei|meimao)$/.test(n)) return "brow";
  if (faceAtlas && /^(?:jie|jiemao)$/.test(n)) return "lash";
  const brow = /眉|まゆ|\b(?:eye ?brows?|brows?)\b/.test(n);
  const lash = /睫|まつげ|\b(?:eye ?lash(?:es)?|lash(?:es)?|eyeliner)\b/.test(
    n,
  );
  const bang =
    /刘海|劉海|前[髪发髮]|\b(?:bangs?|fringe|front ?hair|hair ?front)\b/.test(
      n,
    );
  const hair =
    bang ||
    /髪|髮|头发|头髮|[前后侧长短背]发|^发$|\b(?:hair|ponytail|backhair|sidehair|hairback|hairside|hairfront|braids?)\b/.test(
      n,
    );
  if (
    (hair && (brow || lash)) ||
    /颜|顏|顔|脸|臉|肌|肤|瞳|\b(?:face|skin|body|iris)\b/.test(n)
  )
    return;
  if (brow || lash) return brow && lash ? "brow_lash" : brow ? "brow" : "lash";
  if (hair) return bang ? "fringe" : "hair";
}

export const portraitIds = {
  hair: 1,
  fringe: 2,
  brow: 3,
  lash: 4,
  brow_lash: 5,
};

export const portraitUniforms = `
uniform float uPortrait,uRole,uHairColor,uReveal;
uniform vec4 uEyes;
#ifdef FRINGE_LAYER
 uniform sampler2D uLineMap,uLineDepth;
 uniform vec4 uLineView;
#endif
`;

// 按原图的色相恢复彩度，接近中性或冷色的头发不使用暖粉偏移。
// 保留原图的发丝高光和发梢渐变，限制球图和镜面叠加造成的泛白。
export const portraitShader = `
if (uPortrait>.5 && uMmdMetal<.5 && uPbrMetal<.5) {
  // 用世界空间的光向切分头部大明暗，避免每一缕发片、鼻梁和眼窝各自跳色。
  // 双眼间距作为长度单位，在下颌和长发处渐变回实际曲面法线。
  vec3 q = (-vViewPosition-(viewMatrix*vec4(uEyes.xyz,1.)).xyz)/max(.001,uEyes.w);
  vec3 axis = transpose(mat3(viewMatrix))*q;
  float head = step(.001,uEyes.w)*(1.-smoothstep(2.6,4.2,length(q)));
  float side = 1.-smoothstep(.0,.87,uLight.z);
  float nl=2.*d-1.;
  float softW=.018+uSoft;
  float cutoff=2.*(uCut-.49);
  if (uRole>.5 && uRole<2.5) {
    vec3 albedo = pow(max(base,vec3(0.)),vec3(1./2.2));
    float luma = dot(albedo,vec3(.2126,.7152,.0722));
    float rose = smoothstep(.010,.056,albedo.r-albedo.g)
               * smoothstep(.002,.021,albedo.b-albedo.g)
               * smoothstep(-.09,.0,albedo.r-albedo.b)
               * smoothstep(.36,.79,albedo.r);
    float crown = dot(axis*vec3(.52,1.15,.72),uLight)/max(1.,length(axis));
    float incidence = mix(nl,crown,head*.90);
    float lit = smoothstep(-softW,softW,incidence-cutoff-.22*side);
    float shadeAmount = (1.-lit)*uShadow*mix(.56,1.,side);
    float stripe = smoothstep(.87,.915,albedo.g);
    vec3 tint = mix(vec3(luma),albedo,1.15+.15*rose);
    // 彩色环境补光按原发色混合。浅发保留有色反光，深发只提亮反光带。
    float pastel=1.-smoothstep(.15,.34,albedo.r-albedo.g);
    tint *= mix(vec3(1.),vec3(1.008,.872,.851),rose*mix(.44,1.,pastel));
    tint += stripe*rose*vec3(.044,.038,.036);
    tint *= 1.-shadeAmount*mix(vec3(.28,.30,.22),vec3(.12,.38,.19),rose);
    tint += shadeAmount*rose*vec3(.032,.078,.081);
    tint += .018*smoothstep(.22,.78,luma)*lit;
    tint += uShine*.17*smoothstep(.76,.94,d);
    tint += min(max(outgoingLight-base-totalEmissiveRadiance,vec3(0.)),vec3(.06))*.20;
    float edge=pow(1.-clamp(dot(N,V),0.,1.),2.);
    tint += edge*mix(vec3(.21,.29,.38),vec3(1.,.77,.68),side)*uRim*(.38+.62*lit);
    vec3 strands = pow(max(tint,vec3(0.)),vec3(2.2))+totalEmissiveRadiance;
    outgoingLight=mix(outgoingLight,strands,uHairColor);
    #ifdef FRINGE_LAYER
    if (uReveal>0.) {
      vec2 uv=gl_FragCoord.xy*uLineView.xy;
      vec4 line=texture2D(uLineMap,uv);
      float z=texture2D(uLineDepth,uv).x;
      float nearZ=uLineView.z, farZ=uLineView.w;
      float behind= isOrthographic ? -orthographicDepthToViewZ(z,nearZ,farZ)
                                   : -perspectiveDepthToViewZ(z,nearZ,farZ);
      float gap=behind-vViewPosition.z;
      float show=step(.0001,gap)*(1.-smoothstep(.062,.113,gap))*uReveal*line.a;
      // 在线条覆盖处混合显示色，不改变发片自身的透明度、深度与剪影。
      if(show>0.){
        vec3 rgb=pow(max(outgoingLight,vec3(0.)),vec3(1./2.2));
        outgoingLight=pow(mix(rgb,line.rgb,show),vec3(2.2));
      }
    }
    #endif
  } else if(uRole>2.5) {
    outgoingLight=base*vec3(.80,.73,.73)+vec3(.065,.002,.012)+totalEmissiveRadiance;
  } else if(uSurface>.5 && uSurface<2.5) {
    float face=head*(1.-step(1.5,uSurface))*uSkinSoftness;
    float lightFace=dot(axis*vec3(.85,.42,1.),uLight)/max(1.,length(axis));
    float incidence=mix(nl,lightFace,.93*face);
    float lightBand=smoothstep(-softW,softW,incidence-cutoff-.22);
    vec3 skin=mix(outgoingLight-totalEmissiveRadiance,base,(.24+.58*side)*uSkinSoftness);
    // 均衡红通道避免亮部过曝偏橘黄，保留清透微粉瓷白肤色并随主光平滑过渡。
    skin *= mix(vec3(1.),vec3(.98,.89,.92),uSkinSoftness);
    skin *= 1.-side*(1.-lightBand)*uShadow*vec3(.17,.46,.39)*uSkinSoftness;
    outgoingLight=skin+totalEmissiveRadiance;
  } else if(side>0. && uEnvMode>1.5) {
    // 亮色布料上的加算球图也会把背光冲白。只收敛暗面的非金属，保留自发光。
    float dark=1.-smoothstep(-softW,softW,nl-cutoff-.24);
    float pale=smoothstep(.38,.82,min(base.r,min(base.g,base.b)));
    vec3 cloth=mix(base,base*vec3(.58,.50,.66),min(1.,uShadow*2.));
    outgoingLight=mix(outgoingLight,cloth+totalEmissiveRadiance,side*dark*pale*min(1.,uShadow*2.));
  }
}
`;

// 与常规法线通道复用蒙皮、贴图裁切和深度测试。其他前景会遮挡眉睫。
export const lineOutput = `
if(uLinePass>.5){
  if(uSkipHair>.5) discard;
  if(uRole>2.5) {
    vec3 ink=pow(diffuseColor.rgb*vec3(.80,.73,.73)+vec3(.065,.002,.012),vec3(1./2.2));
    float weight=uRole<3.5?1.:uRole<4.5?.68:mix(.62,1.,smoothstep(.05,.22,diffuseColor.r));
    gl_FragColor=vec4(ink,weight);
  } else gl_FragColor=vec4(0.);
} else {
  float normA = uGlow > .5 ? .02 : 1.-.91*skinWeight(diffuseColor.rgb,metalnessFactor);
  gl_FragColor=vec4(normalize(normal)*.5+.5,normA);
}
`;
