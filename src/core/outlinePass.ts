import type { PiecePreview } from "./pieceSelection";
import * as T from "three";
import { FXAAShader } from "three/addons/shaders/FXAAShader.js";
import type { Params } from "./types";
import { isPortrait, isStudio } from "./presets";
import type { materials } from "./toonMaterial";
const vertexShader =
  "varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}";
const edge = `
#include <tonemapping_pars_fragment>
uniform float photo;
varying vec2 vUv;
uniform sampler2D sceneColor,normals,depthMap;
uniform float nearZ,farZ,ortho,width,depthCut,normalCut,fade,outline,ao,transparentBg,mmd;
uniform vec2 pixel;
uniform vec3 ink,topColor,bottomColor;
float linearZ(vec2 uv){
 float d=texture2D(depthMap,uv).r;
 return mix(nearZ*farZ/(farZ-d*(farZ-nearZ)),nearZ+(farZ-nearZ)*d,ortho);
}
float glowMask(float a){return step(.001,a)*(1.-step(.05,a));}
vec2 diff(vec2 a,vec2 b){
 float x=linearZ(a),y=linearZ(b);
 vec4 na=texture2D(normals,a),nb=texture2D(normals,b);
 // 只淡化两端都在皮肤上的法线折线。深度轮廓与跨材质边界保持原强度。
 float edgeWeight=min(na.a,nb.a)==0.?1.:max(na.a,nb.a);
 return vec2(abs(x-y)/max(.0001,min(x,y)),2.*length(na.rgb-nb.rgb)*edgeWeight);
}
void main(){
 vec4 col=texture2D(sceneColor,vUv);
 float z=linearZ(vUv);
 vec2 stepUV=pixel*max(.55,width*.5);
 vec2 crossA=diff(vUv-stepUV,vUv+stepUV);
 vec2 h=vec2(stepUV.x,-stepUV.y);
 vec2 crossB=diff(vUv-h,vUv+h);
 vec2 grad=sqrt(crossA*crossA+crossB*crossB);
 float dz=smoothstep(depthCut*.7,depthCut*1.2,grad.x);
 float dn=smoothstep(normalCut*.8,normalCut*1.4,grad.y);
 float alpha=outline*max(dz*mix(1.,.64,mmd),dn*mix(.80,.13,mmd))/(1.+fade*max(0.,min(z,9.)-3.)*.25);
 float gC=glowMask(texture2D(normals,vUv).a);
 float gN=max(max(glowMask(texture2D(normals,vUv-stepUV).a),glowMask(texture2D(normals,vUv+stepUV).a)),
              max(glowMask(texture2D(normals,vUv-h).a),glowMask(texture2D(normals,vUv+h).a)));
 alpha*=1.-max(gC,gN);
 if(ao>.0&&z<farZ*.99){
 float occlusion=0.;
 for(int i=0;i<12;i++){
 float a=float(i)*2.4;
 float delta=z-linearZ(vUv+vec2(cos(a),sin(a))*pixel*(2.+float(i)*1.4));
 occlusion+=smoothstep(.005,.03,delta)*(1.-smoothstep(.04,.16,delta));
 }
 col.rgb*=1.-occlusion*.045;
 }
 float outAlpha=max(col.a,alpha);
 vec3 rgb=mix(col.rgb/max(col.a,.0001),ink,col.a>.0?alpha:1.);
 // 先对模型做一次色调映射，再与用户选定的背景色合成。
 if(photo>.5) rgb=ACESFilmicToneMapping(max(rgb,vec3(0.)));
 if(transparentBg<.5){rgb=mix(mix(bottomColor,topColor,vUv.y),rgb,outAlpha);outAlpha=1.;}
 vec3 srgb=sRGBTransferOETF(vec4(max(rgb,vec3(0.)),1.)).rgb;
 gl_FragColor=vec4(srgb*outAlpha,outAlpha);
}`;
export class Pipeline {
  readonly hdr: boolean;
  main = new T.WebGLRenderTarget(1, 1);
  lines = new T.WebGLRenderTarget(1, 1, {
    depthTexture: new T.DepthTexture(1, 1),
    magFilter: T.NearestFilter,
    minFilter: T.NearestFilter,
  });
  aux = new T.WebGLRenderTarget(1, 1, {
    depthTexture: new T.DepthTexture(1, 1),
    magFilter: T.NearestFilter,
    minFilter: T.NearestFilter,
  });
  mix = new T.WebGLRenderTarget(1, 1, { depthBuffer: false });
  aa = new T.WebGLRenderTarget(1, 1, { depthBuffer: false });
  output = new T.WebGLRenderTarget(1, 1, { depthBuffer: false });
  quad = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      vertexShader,
      fragmentShader: edge,
      uniforms: {
        photo: { value: 0 },
        toneMappingExposure: { value: 1 },
        sceneColor: { value: null },
        depthMap: { value: null },
        normals: { value: null },
        pixel: { value: new T.Vector2(1, 1) },
        nearZ: { value: 0.01 },
        farZ: { value: 10 },
        ortho: { value: 0 },
        mmd: { value: 0 },
        width: { value: 1 },
        depthCut: { value: 0 },
        normalCut: { value: 0 },
        fade: { value: 0 },
        outline: { value: 0 },
        ao: { value: 0 },
        transparentBg: { value: 0 },
        ink: { value: new T.Color() },
        topColor: { value: new T.Color() },
        bottomColor: { value: new T.Color() },
      },
      depthTest: false,
      depthWrite: false,
    }),
  );
  composite = this.quad.material;
  fxaa = new T.ShaderMaterial({
    ...FXAAShader,
    uniforms: T.UniformsUtils.clone(FXAAShader.uniforms),
    depthTest: false,
    depthWrite: false,
  });
  final = new T.ShaderMaterial({
    vertexShader,
    uniforms: { source: { value: this.aa.texture } },
    depthTest: false,
    depthWrite: false,
    fragmentShader: `varying vec2 vUv;uniform sampler2D source;
 void main(){vec4 c=texture2D(source,vUv);gl_FragColor=vec4(c.a>.00001?c.rgb/c.a:vec3(0.),c.a);}`,
  });
  cam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  constructor(public gl: T.WebGLRenderer) {
    this.hdr =
      gl.extensions.has("EXT_color_buffer_float") ||
      gl.extensions.has("EXT_color_buffer_half_float");
    this.quad.frustumCulled = false;
  }
  render(
    scene: T.Scene,
    camera: T.PerspectiveCamera | T.OrthographicCamera,
    m: ReturnType<typeof materials>,
    p: Params,
    w: number,
    h: number,
    msaa: number,
    exporting = false,
    selection?: PiecePreview,
    wind?: T.Group,
    debug?: T.Group,
    stage?: { m: ReturnType<typeof materials>; root: T.Object3D },
  ) {
    const gl = this.gl;
    // 背面壳的 UV 与前侧孔洞不对齐，镂空模型改走深度与法线通道。
    if (p.outline === "hull" && m.masked) p = { ...p, outline: "screen" };
    const needAux =
      p.outline === "screen" || (p.ao && p.preset.endsWith("clay"));
    const studio = isStudio(p.preset);
    // 范围检查与部位选中预览只用于界面显示，不进入导出或配方。
    m.setInspection(
      m.inspectMetal && !exporting && !studio && !p.preset.endsWith("clay"),
    );
    m.setPicked(exporting || studio ? null : m.pickedSlot);
    m.setPartHighlightActive(!exporting && !studio);
    const type = studio && this.hdr ? T.HalfFloatType : T.UnsignedByteType;
    if (this.main.samples !== msaa || this.main.texture.type !== type) {
      this.main.dispose();
      this.main.texture.type = type;
      this.main.samples = msaa;
    }
    for (const t of [this.main, this.mix, this.aa]) t.setSize(w, h);
    this.aux.setSize(needAux ? w : 1, needAux ? h : 1);
    if (exporting) this.output.setSize(w, h);
    const preview = exporting ? undefined : selection;
    const helper = exporting ? undefined : wind;
    const wire = exporting ? undefined : debug;
    gl.setClearColor(0, 0);
    const stageVisible = stage ? stage.root.visible : false;
    if (stage) {
      stage.m.setInspection(false);
      stage.m.setPicked(null);
      stage.m.setPartHighlightActive(false);
    }
    try {
      const reveal = m.reveal(camera, p);
      if (reveal > 0 && !preview?.isolated) {
        if (stage) stage.root.visible = false;
        this.lines.setSize(w, h);
        m.linePass(true);
        gl.setRenderTarget(this.lines);
        gl.render(scene, camera);
        m.linePass(false);
        m.bindLines(this.lines, reveal, camera.near, camera.far);
        if (stage) stage.root.visible = stageVisible;
      } else if (!isPortrait(p.preset)) this.lines.setSize(1, 1);
      gl.setRenderTarget(this.main);
      m.use("main");
      stage?.m.use("main");
      preview?.begin();
      // 流线不参与透发线稿、描边壳、深度法线和任何导出通道。
      if (helper) scene.add(helper);
      if (wire) scene.add(wire);
      gl.render(scene, camera);
      helper?.removeFromParent();
      wire?.removeFromParent();
      preview?.afterColor();
      if (p.outline === "hull") {
        // 反向壳描边仅作用于角色主体，避免把背景房间整圈裹黑。
        if (stage) stage.root.visible = false;
        m.use("hull");
        gl.autoClear = false;
        gl.render(scene, camera);
        gl.autoClear = true;
        if (stage) stage.root.visible = stageVisible;
      }
      if (needAux) {
        gl.setRenderTarget(this.aux);
        m.use("normal");
        stage?.m.use("normal");
        gl.render(scene, camera);
      }
    } finally {
      if (stage) {
        stage.root.visible = stageVisible;
        stage.m.use("main");
      }
      helper?.removeFromParent();
      wire?.removeFromParent();
      preview?.restore();
      m.linePass(false);
      gl.autoClear = true;
      m.use("main");
    }
    const u = this.composite.uniforms;
    u.photo.value = Number(studio);
    u.toneMappingExposure.value = 2 ** p.exposure;
    u.sceneColor.value = this.main.texture;
    u.depthMap.value = this.aux.depthTexture;
    u.normals.value = this.aux.texture;
    u.pixel.value.set(1 / w, 1 / h);
    u.nearZ.value = camera.near;
    u.farZ.value = camera.far;
    u.ortho.value = Number(camera instanceof T.OrthographicCamera);
    u.mmd.value = Number(m.mmd);
    u.width.value = ((p.width * h) / 768) * (m.mmd ? 0.72 : 1);
    u.depthCut.value = p.depth;
    u.normalCut.value = p.crease;
    u.fade.value = p.fade;
    u.outline.value = Number(p.outline === "screen");
    u.ao.value = Number(p.ao && p.preset.endsWith("clay"));
    u.transparentBg.value = Number(p.background === "transparent");
    u.ink.value.set(p.ink);
    u.topColor.value.set(p.bg);
    u.bottomColor.value.set(p.background === "solid" ? p.bg : p.bg2);
    const draw = (mat: T.ShaderMaterial, dest: T.WebGLRenderTarget | null) => {
      this.quad.material = mat;
      gl.setRenderTarget(dest);
      gl.render(this.quad, this.cam);
    };
    draw(this.composite, this.mix);
    this.fxaa.uniforms.tDiffuse.value = this.mix.texture;
    this.fxaa.uniforms.resolution.value.copy(u.pixel.value);
    draw(this.fxaa, this.aa);
    draw(this.final, exporting ? this.output : null);
    gl.setRenderTarget(null);
  }
  dispose() {
    for (const x of [
      this.main,
      this.lines,
      this.aux,
      this.mix,
      this.aa,
      this.output,
      this.composite,
      this.fxaa,
      this.final,
      this.quad.geometry,
    ])
      x.dispose();
  }
}
