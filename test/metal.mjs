import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { PNG } from "pngjs";
import { browser, errors, page } from "./browser.mjs";
import { fixture } from "./fixtures.mjs";

const file = (name,buffer)=>({name,buffer,mimeType:"application/octet-stream"});
function png(sample) {
  const img = new PNG({width:64,height:64});
  for(let i=0;i<4096;i++) img.data.set([...sample(i%64),255],4*i);
  return PNG.sync.write(img);
}
// 同色双球或共用一张金属度贴图的单球。按局部 X 重排 UV，避免球面接缝干扰分区。
function balls(split) {
  const src=fixture("texture"), end=20+src.readUInt32LE(12);
  const doc=JSON.parse(src.subarray(20,end));
  const bin=Buffer.from(src.subarray(end+8));
  const prim=doc.meshes[0].primitives[0];
  const offset=k=>doc.bufferViews[doc.accessors[prim.attributes[k]].bufferView].byteOffset;
  const pos=offset("POSITION"), uv=offset("TEXCOORD_0");
  for(let i=0;i<doc.accessors[prim.attributes.POSITION].count;i++)
    bin.writeFloatLE(.5+bin.readFloatLE(pos+12*i)*.55,uv+i*8);
  doc.materials=(split?[1]:[1,0]).map(metallicFactor=>({
    pbrMetallicRoughness:{baseColorFactor:[.83,.43,.05,1], metallicFactor,
      roughnessFactor:metallicFactor?.2:.8,
      ...(split?{metallicRoughnessTexture:{index:0}}:{})}}));
  doc.meshes=doc.materials.map((_,material)=>({primitives:[{...prim,material}]}));
  doc.nodes=doc.meshes.map((_,mesh)=>({mesh,translation:[split?0:2*mesh-1,0,0]}));
  doc.scenes[0].nodes=doc.nodes.map(n=>n.mesh);
  doc.buffers[0].uri="mesh.bin";
  doc.images=[{uri:"mask.png"}];
  return [file(split?"mask.gltf":"balls.gltf",Buffer.from(JSON.stringify(doc))),
    file("mesh.bin",bin),file("mask.png",png(x=>[255,255,x<32?255:0]))];
}
// 最小 PMX 2.0 立方体。球图按横向分色，用于检查转动视角时的采样方向。
function cube(mode,utf8=false,name="surface",sphere="sphere.png",alpha=1,atlas=false){
  const bytes=Buffer.alloc(4096);let i=0;
  const u=(...vs)=>vs.forEach(v=>bytes[i++]=v);
  const int=v=>{bytes.writeInt32LE(v,i);i+=4};
  const f=(...vs)=>vs.forEach(v=>{bytes.writeFloatLE(v,i);i+=4});
  const str=s=>{const b=Buffer.from(s,utf8?"utf8":"utf16le");int(b.length);u(...b)};
  u(...Buffer.from("PMX "));f(2);u(8,Number(utf8),0,1,1,1,1,1,1);
  ["cube","","",""].forEach(str);
  int(atlas?34:24);
  for(let axis=0;axis<3;axis++)for(const sign of [-1,1])
    for(const [a,b] of [[-1,-1],[1,-1],[1,1],[-1,1]]){
      const p=[0,0,0],n=[0,0,0];
      p[axis]=n[axis]=sign;p[(axis+1)%3]=a*sign;p[(axis+2)%3]=b;
      f(...p,...n,atlas ? .1 : 0,0);u(0,0);f(1);
    }
  // 两侧各一枚突起的金扣，中心红漆与周围平坦黄布共用同一槽、同一贴图。
  if(atlas)for(const z of [-1,1]){
    for(const [a,b] of [[-1,-1],[1,-1],[1,1],[-1,1]]){
      f(a*.19,b*.19,z*1.01,a*.6,b*.6,z*Math.sqrt(.28),.1,.5);u(0,0);f(1);
    }
    f(0,0,z*1.15,0,0,z,.9,.5);u(0,0);f(1);
  }
  const indices=atlas?60:36;
  int(indices);for(let j=0;j<24;j+=4)u(j,j+1,j+2,j,j+2,j+3);
  if(atlas)for(const j of [24,29])for(let t=0;t<4;t++)u(j+t,j+(t+1)%4,j+4);
  int(1);str(sphere);int(1);str(name);str("");
  f(...(atlas?[1,1,1]:[.36,.23,.15]),alpha,0,0,0,4,0,0,0);u(1);f(0,0,0,1,1);
  u(atlas?0:255,atlas?255:0,mode,1,0);str("");int(indices);
  int(1);str("root");str("");f(0,0,0);u(255);int(0);u(0,0);f(0,1,0);
  int(0);int(0);int(0);int(0);
  return file(name+mode+".pmx",bytes.subarray(0,i));
}
const control=page.getByRole("slider",{name:/金属\/反射/});
async function load(files){
 await page.locator("#model").setInputFiles(files);
 await page.locator(".meta").filter({hasText:files[0].name}).waitFor({timeout:6000});
}
async function render(on){
 await control.press(on?"End":"Home");
 const dl=page.waitForEvent("download");
 await page.locator(".primary").click();
 const zip=unzipSync(readFileSync(await(await dl).path()));
 const m=JSON.parse(Buffer.from(zip["render_manifest.json"]));
 assert.equal(m.params.reflect,Number(on));
 const read=k=>PNG.sync.read(Buffer.from(zip[k+".png"])).data;
 return {m,front:read("front"),left:read("three_quarter_left")};
}
function count(a,b,x0,x1,y0=0,y1=512){
 let changes=0;
 for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
   const i=4*(y*512+x);
   if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>3)changes++;
 }
 return changes;
}
try{
 await page.getByRole("button",{name:"高级",exact:true}).click();
 await page.getByText("512",{exact:true}).click();
 await load(balls(false));
 const a=await render(true), b=await render(false);
 assert.deepEqual(a.m.materials.map(m=>m.reflect),["pbr_metal","none"]);
 assert(count(a.front,b.front,0,250)>1000);
 assert.equal(count(a.front,b.front,262,512),0);
 await load(balls(true));
 const c=await render(true), d=await render(false);
 assert.equal(c.m.materials[0].reflect,"pbr_metal");
 assert(count(c.front,d.front,100,240)>1000);
 assert.equal(count(c.front,d.front,280,412,165,345),0);
 // 同一金属区比较反射增量，排除普通明暗和机位变化。
 const diff=(a,b)=>Int16Array.from(a,(v,i)=>v-b[i]);
 assert(count(diff(c.front,d.front),diff(c.left,d.left),175,235,206,285)>150);
 for (const mode of [1,2]){
   await load([cube(mode,mode===2),file("sphere.png",png(x=>x<22?[240,90,10]:[25,120,200]))]);
   const on=await render(true), off=await render(false);
   assert.equal(on.m.materials[0].reflect,mode===1?"matcap_mul":"matcap_add");
   assert(count(on.front,off.front,150,350)>1000);
   assert(count(diff(on.front,off.front),diff(on.left,off.left),120,392,180,330)>500);
 }
 await load([cube(1)]);
 const missing=await render(true);
 assert.equal(missing.m.materials[0].reflect,"none");
 assert(missing.m.warnings.some(s=>s.includes("缺少反射贴图 sphere.png")));
 // 同一几何、底色和弱加算球图，仅改变命名或透明度。没有可靠依据时保持原生球图。
 const boost=page.getByRole("slider",{name:/金属增强/});
 const weak=png(x=>[x/2,x/2,x/2]);
 async function panel(name,sphere,expected,mode=2,alpha=1){
   await load([cube(mode,true,name,sphere,alpha),file(sphere,weak)]);
   assert.equal(await boost.count(),Number(expected),name);
 }
 await panel("金属2","neutral.png",true);
 const enhanced=await render(true);
 assert.equal(enhanced.m.materials[0].mmdMetal,"material");
 assert.equal(enhanced.m.params.metalBoost,1);
 await boost.press("Home");
 const native=await render(true);
 assert.equal(native.m.params.metalBoost,0);
 assert(count(enhanced.front,native.front,150,350)>1000);
 async function importRecipe(params){
   await page.locator('input[accept=".json"]').setInputFiles(
     file("recipe.json",Buffer.from(JSON.stringify({params}))));
 }
 async function restore(params,value){
   await importRecipe(params);
   await page.waitForFunction(v=>Array.from(document.querySelectorAll('label.slider'))
     .some(el=>el.textContent.includes("金属增强")&&el.querySelector("input").value===v),String(value));
 }
 await restore(enhanced.m.params,1);
 const replay=await render(true);
 assert.deepEqual(replay.m.params,enhanced.m.params);
 assert(replay.front.equals(enhanced.front));
 const legacy={...enhanced.m.params};
 delete legacy.metalBoost;
 await restore(legacy,0);
 assert((await render(true)).front.equals(native.front));
 await boost.press("End");
 await panel("trim","Metal_01.png",true);
 const fromMap=await render(true);
 assert.equal(fromMap.m.materials[0].mmdMetal,"sphere");
 assert(fromMap.front.equals(enhanced.front));
 await panel("宝石","metal.png",false);
 assert((await render(true)).front.equals(native.front));
 await panel("metal","jewel2.png",false);
 await panel("GoldEye","metal.png",false);
 await panel("Skin","silver.png",false);
 await panel("髮","metal.png",false);
 await panel("metallurgy","neutral.png",false);
 await panel("金属乘算","metal.png",false,1);
 await panel("金属透明","metal.png",false,2,.5);
 await load([cube(2,true,"金属缺图","metal.png")]);
 const recovered=await render(true);
 assert(recovered.m.warnings.some(s=>s.includes("缺少反射贴图")));
 assert.equal(recovered.m.materials[0].mmdMetal,"procedural");
 await load([cube(0,true,"金属扣")]);
 const auto=await render(true);
 assert.equal(auto.m.materials[0].reflect,"none");
 assert.equal(auto.m.materials[0].metalApplied,"full");
 assert(auto.front.equals(recovered.front));
 await page.locator(".materials summary").click();
 const inspect=page.getByLabel("显示金属范围");
 await inspect.check();
 assert((await render(true)).front.equals(auto.front));
 await inspect.uncheck();
 const select=page.getByLabel(/金属修正 1 /);
 await select.selectOption("off");
 const plain=await render(true);
 assert.equal(plain.m.materials[0].metalApplied,"off");
 assert(count(auto.front,plain.front,150,350)>1000);
 await select.selectOption("auto");
 const older={...auto.m.params};
 delete older.metalEdits;
 delete older.inferMetal;
 await restore(older,1);
 await page.waitForFunction(()=>!document.querySelector(".metal-tools input").checked);
 assert((await render(true)).front.equals(plain.front));
 await page.getByLabel(/识别无球图/).check();
 await restore(plain.m.params,1);
 await page.waitForFunction(()=>document.querySelector(".materials select").value==="off");
 assert((await render(true)).front.equals(plain.front));
 await load([cube(0,true,"银灰件")]);
 assert.equal(await select.inputValue(),"auto");
 await select.selectOption("full");
 assert((await render(true)).front.equals(auto.front));
 // A foreign slot edit is dropped. The new asset has no detected metal,
 // so the boost control disappears before the imported preset settles.
 await importRecipe(plain.m.params);
 await page.locator(".alert").filter({hasText:"已跳过材质修正"}).waitFor();
 assert.equal(await select.inputValue(),"auto");
 assert.equal(await boost.count(),0);
 const foreign=await render(true);
 assert.equal(foreign.m.params.metalBoost,1);
 assert.equal(foreign.m.params.metalEdits,null);
 assert(foreign.front.equals(plain.front));
 // 材质保留乘算标志但未绑定球图，只有金扣外圈应随自动识别而变化。
 await load([cube(1,true,"Body","atlas.png",1,true),
   file("atlas.png",png(x=>x<34?[220,184,112]:[200,30,42]))]);
 const trim=await render(true);
 assert.equal(trim.m.materials[0].mmdMetal,"trim");
 assert.equal(trim.m.materials[0].metalApplied,"trim");
 const infer=page.getByLabel(/识别无球图/);
 await infer.uncheck();
 const original=await render(true);
 assert(count(trim.front,original.front,200,312,200,312)>120);
 assert.equal(count(trim.front,original.front,250,262,250,262),0);
 assert.equal(count(trim.front,original.front,115,190,170,330),0);
 await select.selectOption("gold");
 const gold=await render(true);
 assert(count(gold.front,original.front,115,190,170,330)>500);
 assert.equal(count(gold.front,original.front,250,262,250,262),0);
 await select.selectOption("silver");
 assert((await render(true)).front.equals(original.front));
 await infer.check();
 await load([cube(0,true,"Costume","cord.png",1,true),
   file("cord.png",png(()=>[246,178,37]))]);
 assert.equal((await render(true)).m.materials[0].metalApplied,"off");
 assert.deepEqual(errors,[]);
 console.log("METAL PASS");
}finally{await browser.close()}
