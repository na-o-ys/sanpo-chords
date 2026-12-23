// 3D散歩道の美術: 空・地形・植物・家・人物・仕上げ処理
import * as THREE from "three";
import {RoundedBoxGeometry} from "./vendor/jsm/geometries/RoundedBoxGeometry.js";
import {mergeGeometries,mergeVertices} from "./vendor/jsm/utils/BufferGeometryUtils.js";
import {EffectComposer} from "./vendor/jsm/postprocessing/EffectComposer.js";
import {Pass,FullScreenQuad} from "./vendor/jsm/postprocessing/Pass.js";
import {ShaderPass} from "./vendor/jsm/postprocessing/ShaderPass.js";
import {UnrealBloomPass} from "./vendor/jsm/postprocessing/UnrealBloomPass.js";
import {OutputPass} from "./vendor/jsm/postprocessing/OutputPass.js";

const C=h=>new THREE.Color(h),V3=(x,y,z)=>new THREE.Vector3(x,y,z);
export const smooth=x=>{x=Math.min(1,Math.max(0,x));return x*x*(3-2*x)};
export const uT={value:0};
// 打音は風としてだけ伝える: x=木の揺れ y=葉のざわめき z=水面
export const uB={value:new THREE.Vector3()};
let seed=7;const rnd=()=>(seed=seed*16807%2147483647)/2147483647,pick=a=>a[Math.floor(rnd()*a.length)];
const hash=(x,y)=>{const s=Math.sin(x*127.1+y*311.7)*43758.5453;return s-Math.floor(s)};
const noise=(x,y)=>{const i=Math.floor(x),j=Math.floor(y),u=smooth(x-i),v=smooth(y-j);return (hash(i,j)*(1-u)+hash(i+1,j)*u)*(1-v)+(hash(i,j+1)*(1-u)+hash(i+1,j+1)*u)*v};
const fbm=(x,y)=>noise(x,y)*.55+noise(x*2.1,y*2.1)*.3+noise(x*4.3,y*4.3)*.15;

// 水路は C の町の手前（x = -17.4 〜 -14.6）
export function ground(x,z){
 const l=smooth((-21-x)/40),far=smooth((-72-x)/55),r=smooth((x-8.5)/36);
 const canal=smooth((x+17.7)/.7)*smooth((-14.3-x)/.7);
 return l*(1.5+11*fbm(x*.035,z*.035))+far*30*fbm(x*.018+9,z*.018)+r*(.5+2.4*fbm(x*.07,z*.07))-canal*.95}

// 調ごとの光
const mood=(top,hor,sun,sunI,sky,gnd,hemiI,env,night)=>({top:C(top),hor:C(hor),sun:C(sun),sunI,sky:C(sky),gnd:C(gnd),hemiI,env,night});
export const MOOD={
 A:mood("#58a8ea","#fff1da","#fff0d0",3.5,"#dcecff","#e8cfa4",1.05,.55,0),
 b:mood("#5b55a8","#ffb7a0","#ffb288",2.7,"#c9b4f0","#b98aa8",.95,.5,.35),
 C:mood("#2f9fc4","#d9f7ee","#f2fff2",3.4,"#c8f3ff","#a9d8c4",1.15,.6,0),
 n:mood("#070c26","#2b3a72","#9fb6ff",.75,"#4256a8","#20284a",.6,.22,1)};

const NOISE=`
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fb(vec2 p){return vn(p)*.55+vn(p*2.1+7.)*.3+vn(p*4.3+3.)*.15;}`;
function worldShader(m,color,uni={},extra=""){m.onBeforeCompile=s=>{Object.assign(s.uniforms,uni);
 s.vertexShader=s.vertexShader.replace("#include <common>","#include <common>\nvarying vec3 vWp;varying vec3 vWn;").replace("#include <begin_vertex>","#include <begin_vertex>\nvWp=(modelMatrix*vec4(transformed,1.)).xyz;vWn=mat3(modelMatrix)*normal;");
 s.fragmentShader=s.fragmentShader.replace("#include <common>","#include <common>\nvarying vec3 vWp;varying vec3 vWn;\n"+NOISE+extra).replace("#include <color_fragment>","#include <color_fragment>\n"+color)};
 m.customProgramCacheKey=()=>color+extra;return m}
// 実写素材(CC0)の明暗・凹凸・粗さを、元の配色に重ねる
const AVG={grass:"#97835a",gravel:"#9a7253",stone:"#d2a175",rock:"#a98e6a",bark:"#7c685a",wood:"#422f21",tile:"#914f2c",wool:"#797572",plank:"#7a5839"},TX={};
{const L=new THREE.TextureLoader();await Promise.all(Object.keys(AVG).flatMap(n=>["d","n","r"].map(async k=>{const t=await L.loadAsync(`./tex/${n}_${k}.jpg`);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=8;if(k=="d")t.colorSpace=THREE.SRGBColorSpace;(TX[n]??={})[k]=t})))}
const texU=(n,p="")=>({["tD"+p]:{value:TX[n].d},["tN"+p]:{value:TX[n].n},["tR"+p]:{value:TX[n].r},["tA"+p]:{value:C(AVG[n])}}),texD=(p="")=>`uniform sampler2D tD${p},tN${p},tR${p};uniform vec3 tA${p};`;
const TRI=`vec3 tw(vec3 n){n=pow(abs(n),vec3(6.));return n/(n.x+n.y+n.z);}
vec3 lum(vec3 c,vec3 a){return clamp(vec3(dot(c,vec3(.3,.59,.11))/dot(a,vec3(.3,.59,.11))),0.,2.2);}`;
// o: scale 倍率, amt 明暗, hue 色味, nrm 凹凸, world, color/normal 追加処理, uni, head
function pbr(m,n,o={}){const W=o.world,sc=(o.scale||1).toFixed(3),amt=(o.amt??.8).toFixed(2),hue=(o.hue||0).toFixed(2),nr=(o.nrm??1).toFixed(2),key=n+JSON.stringify([o.scale,o.amt,o.hue,o.nrm,W,o.uv,o.color,o.normal,o.sway,m.vertexColors]);
 m.onBeforeCompile=s=>{Object.assign(s.uniforms,texU(n),{uT,uB},o.uni||{});
 s.vertexShader=s.vertexShader.replace("#include <common>","#include <common>\nvarying vec3 vTp,vTn,vWp;uniform float uT;uniform vec3 uB;").replace("#include <begin_vertex>",`#include <begin_vertex>
  ${o.sway?SWAY(o.sway):""}
  vec4 wp4=vec4(transformed,1.);
  #ifdef USE_INSTANCING
  wp4=instanceMatrix*wp4;
  #endif
  vWp=(modelMatrix*wp4).xyz;${W?"vTp=vWp;vTn=mat3(modelMatrix)*normal;":"vTp=position;vTn=normal;"}`);
 s.fragmentShader=s.fragmentShader.replace("#include <common>","#include <common>\nvarying vec3 vTp,vTn,vWp;uniform float uT;uniform vec3 uB;"+(W?"":"uniform mat3 normalMatrix;")+NOISE+TRI+texD()+(o.head||"")+"\nvec3 bump=vec3(0.);vec2 of=vec2(0.);float rk=1.;")
 .replace("#include <color_fragment>",`#include <color_fragment>
  vec3 T=vTp*${sc},w3=tw(vTn);${o.pre||""}
  ${o.uv?`vec2 U=${o.uv};vec3 td=texture2D(tD,U).rgb,tr=texture2D(tR,U).rgb,tn=texture2D(tN,U).xyz*2.-1.;bump=(tn.x*vec3(0.,0.,1.)+tn.y*normalize(vec3(-sign(vTn.x)*abs(vTn.y),abs(vTn.x)+.001,0.)))*${nr};`
  :`vec2 ux=T.zy+of,uy=T.xz+of,uz=T.xy+of;vec3 td=texture2D(tD,ux).rgb*w3.x+texture2D(tD,uy).rgb*w3.y+texture2D(tD,uz).rgb*w3.z,tr=texture2D(tR,ux).rgb*w3.x+texture2D(tR,uy).rgb*w3.y+texture2D(tR,uz).rgb*w3.z;
  vec2 bx=texture2D(tN,ux).xy*2.-1.,by=texture2D(tN,uy).xy*2.-1.,bz=texture2D(tN,uz).xy*2.-1.;bump=(vec3(0.,bx.y,bx.x)*w3.x+vec3(by.x,0.,by.y)*w3.y+vec3(bz.x,bz.y,0.)*w3.z)*${nr};`}
  diffuseColor.rgb*=mix(vec3(1.),mix(lum(td,tA),clamp(td/tA,0.,2.2),${hue}),${amt})*mix(1.,tr.r,.6);rk=mix(1.,tr.g*1.35,.75);${o.color||""}`)
 .replace("#include <roughnessmap_fragment>","#include <roughnessmap_fragment>\nroughnessFactor=clamp(roughnessFactor*rk,.06,1.);")
 .replace("#include <normal_fragment_maps>",`#include <normal_fragment_maps>\n${o.normal||""}normal=normalize(normal+${W?"(viewMatrix*vec4(bump,0.)).xyz":"normalMatrix*bump"}*(gl_FrontFacing?1.:-1.));`)};
 m.customProgramCacheKey=()=>key;return m}
// 風。打音が来ると、ほんの少しだけ大きくしなる
const SWAY=k=>`
 #ifdef USE_INSTANCING
 vec3 ip=instanceMatrix[3].xyz;float wv=sin(uT*1.5+ip.x*.6+ip.z*.45)+.4*sin(uT*3.3+ip.z*1.3)+uB.x*(1.5+.6*sin(ip.x*1.7+ip.z));
 transformed.x+=wv*${k.toFixed(4)}*position.y*position.y;transformed.z+=wv*${(k*.5).toFixed(4)}*position.y*position.y;
 #endif`;
function sway(m,k,leaf){m.onBeforeCompile=s=>{Object.assign(s.uniforms,{uT,uB});
 s.vertexShader=s.vertexShader.replace("#include <common>","#include <common>\nuniform float uT;uniform vec3 uB;").replace("#include <begin_vertex>","#include <begin_vertex>\n"+SWAY(k)+(leaf?`
 float fl=sin(uT*4.+position.x*9.+position.z*7.+position.y*5.);transformed+=vec3(fl,cos(uT*3.3+position.x*8.),-fl)*(.011+.022*uB.y);`:""));
 // 裏向きのカードも表と同じ向きで光を受ける
 s.fragmentShader=s.fragmentShader.replace("#include <normal_fragment_begin>","#include <normal_fragment_begin>\nnormal=normalize(vNormal);");
 // 葉の裏から透ける光
 if(leaf)s.fragmentShader=s.fragmentShader.replace("#include <emissivemap_fragment>",`#include <emissivemap_fragment>
 #if NUM_DIR_LIGHTS>0
 totalEmissiveRadiance+=diffuseColor.rgb*directionalLights[0].color*pow(max(dot(normalize(vViewPosition),-directionalLights[0].direction),0.),2.)*.3;
 #endif`)};m.customProgramCacheKey=()=>"sway"+k+!!leaf;return m}
// 頂点カラー付きで1つの形にまとめる
function paint(g,c0,c1){g=g.index?g.toNonIndexed():g;for(const k in g.attributes)if(k!="position"&&k!="normal")g.deleteAttribute(k);
 const p=g.attributes.position;g.computeBoundingBox();const a=C(c0),b=C(c1||c0),y0=g.boundingBox.min.y,h=Math.max(.001,g.boundingBox.max.y-y0),o=new Float32Array(p.count*3),t=new THREE.Color();
 for(let i=0;i<p.count;i++){t.copy(a).lerp(b,(p.getY(i)-y0)/h).toArray(o,i*3)}g.setAttribute("color",new THREE.BufferAttribute(o,3));return g}
const join=a=>mergeGeometries(a);
const rb=(w,h,d,r=.06,s=2)=>new RoundedBoxGeometry(w,h,d,s,Math.min(r,w/2-.001,h/2-.001,d/2-.001));
const std=(o={})=>new THREE.MeshStandardMaterial({roughness:.85,...o});

// ---- 空
export function makeSky(sc){
 const u={top:{value:C("#fff")},hor:{value:C("#fff")},sunC:{value:C("#fff")},sunD:{value:V3(.4,.5,-.4).normalize()},night:{value:0},uT};
 const m=new THREE.Mesh(new THREE.SphereGeometry(700,48,32),new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,fog:false,uniforms:u,
 vertexShader:"varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
 fragmentShader:NOISE+`varying vec3 d;uniform vec3 top,hor,sunC,sunD;uniform float night,uT;
 void main(){vec3 n=normalize(d);float h=clamp(n.y,0.,1.);vec3 c=mix(hor,top,pow(smoothstep(0.,.5,h),.6))*(1.12-.12*night);
 float s=max(dot(n,sunD),0.);c+=sunC*(pow(s,6.)*.12+pow(s,90.)*.5)*(1.-night*.8);
 float w=smoothstep(.52,.8,fb(vec2(atan(n.z,n.x)*5.+uT*.004,n.y*16.)))*smoothstep(.02,.2,h)*smoothstep(.8,.3,h);c=mix(c,mix(vec3(1.),hor,.35)*(1.-night*.75),w*.45);
 vec2 g=vec2(atan(n.z,n.x)*70.,asin(n.y)*70.),i=floor(g);float r=h21(i);vec2 o=vec2(h21(i+3.),h21(i+9.))*.6+.2;
 c+=night*step(.93,r)*smoothstep(.16,.0,length(fract(g)-o))*(.6+.6*sin(uT*2.+r*90.))*2.2*smoothstep(.0,.12,n.y);
 vec3 md=normalize(vec3(-.75,.34,-.6));float mo=dot(n,md);c+=night*(smoothstep(.9988,.9991,mo)*vec3(2.4,2.3,1.9)+pow(max(mo,0.),220.)*.35*vec3(.7,.8,1.));
 gl_FragColor=vec4(c,1.);}`}));
 m.renderOrder=-10;m.frustumCulled=false;sc.add(m);return{mesh:m,u}}

// ---- 地面と水路
export function makeGround(sc,L){
 const xs=[];for(let x=-190;x<-26;x+=5)xs.push(x);for(let x=-26;x<14;x+=.8)xs.push(x);for(let x=14;x<=110;x+=4)xs.push(x);
 const zs=[];for(let z=70;z>=-L;z-=3.2)zs.push(z);
 const p=[],ix=[],W=xs.length;zs.forEach(z=>xs.forEach(x=>p.push(x,ground(x,z),z)));
 for(let j=0;j<zs.length-1;j++)for(let i=0;i<W-1;i++){const a=j*W+i;ix.push(a,a+1,a+W,a+1,a+W+1,a+W)}
 const g=new THREE.BufferGeometry();g.setAttribute("position",new THREE.Float32BufferAttribute(p,3));g.setIndex(ix);
 // 三角形の表が上を向く並びにそろえる
 {const a=g.index.array;for(let i=0;i<a.length;i+=3){const t=a[i+1];a[i+1]=a[i+2];a[i+2]=t}}
 g.computeVertexNormals();if(g.attributes.normal.getY(0)<0){const a=g.index.array;for(let i=0;i<a.length;i+=3){const t=a[i+1];a[i+1]=a[i+2];a[i+2]=t}g.computeVertexNormals()}
 const cu={};Object.entries({g1:"#a3c67f",g2:"#78a968",sand:"#ecd3a4",sand2:"#d9b681",lav:"#c3b0d8",lav2:"#a08cc4",mar:"#f0c391",mar2:"#dfa56c",tea:"#a5d6cb",tea2:"#7bbab2",stone:"#cfc7b8"}).forEach(([k,v])=>cu[k]={value:C(v)});
 Object.assign(cu,texU("gravel","2"));
 const m=pbr(std({roughness:1}),"grass",{world:true,scale:.24,amt:.95,hue:.22,nrm:1.5,uni:cu,head:"uniform vec3 g1,g2,sand,sand2,lav,lav2,mar,mar2,tea,tea2,stone;"+texD("2"),color:`
 {vec2 q=vWp.xz;float w=(fb(q*.7)-.5)*1.5,x=q.x+w,t=fb(q*.22),f=fb(q*1.7);
 #define BAND(a,b) (smoothstep(a-.35,a+.35,x)*(1.-smoothstep(b-.35,b+.35,x)))
 // 繰り返しが目立たないよう、向きと大きさを変えてもう一度重ねる
 vec2 q2=mat2(.8,-.6,.6,.8)*q*.093;vec3 gd=mix(td,texture2D(tD,q2).rgb,.45)/tA,sd=mix(texture2D(tD2,q*.31).rgb,texture2D(tD2,q2*1.7).rgb,.4)/tA2;
 float bank=smoothstep(-18.6,-18.1,q.x+w*.2)*(1.-smoothstep(-14.1,-13.6,q.x+w*.2)),pt=clamp(BAND(-2.5,2.3)+bank,0.,1.);
 vec3 c=mix(g1,g2,smoothstep(.3,.7,t));c=mix(c,mix(tea,tea2,f),BAND(-13.9,-8.3));c=mix(c,mix(lav,lav2,f),BAND(-8.3,-2.5));c=mix(c,mix(mar,mar2,f),BAND(2.3,6.9));c=mix(c,mix(sand,sand2,f*.8),BAND(-2.5,2.3));c=mix(c,stone,bank);
 vec3 dt=mix(mix(vec3(dot(gd,vec3(.33))),gd,.25),mix(vec3(dot(sd,vec3(.33))),sd,.4),pt);c*=mix(vec3(1.),clamp(dt,.25,1.9),.85)*(.9+.2*vn(q*2.3));
 bump=mix(bump,vec3(texture2D(tN2,q*.31).xy*2.-1.,0.).xzy*1.6,pt);rk=mix(1.,texture2D(tR2,q*.31).g*1.2,pt);
 // 散った花びら
 float px=fwidth(q.x)+fwidth(q.y),dn=smoothstep(.45,.75,fb(q*.16+4.))*.8+.08;for(int i=0;i<2;i++){vec2 g=q*(i==0?5.2:6.7)+float(i)*3.3,id=floor(g),o=vec2(h21(id+1.3),h21(id+7.7))*.5+.25;float a=h21(id+4.1)*6.28;vec2 l=mat2(cos(a),-sin(a),sin(a),cos(a))*(fract(g)-o);l.x*=1.7;
  float pe=step(1.-dn*.55,h21(id+2.9))*(1.-smoothstep(.15,.19,length(l)));c=mix(c,vec3(.9,.5,.58)*(.8+.35*h21(id)),pe*(1.-smoothstep(.07,.2,px))*.85);}
 c=mix(c,vec3(.93,.64,.68),dn*smoothstep(.07,.2,px)*.07);
 diffuseColor.rgb=c;}`});
 const e=new THREE.Mesh(g,m);e.receiveShadow=true;sc.add(e);
 const wm=new THREE.MeshPhysicalMaterial({color:"#4fb3bf",roughness:.12,metalness:.05,transparent:true,opacity:.86,envMapIntensity:1.6});
 wm.onBeforeCompile=s=>{s.uniforms.uT=uT;s.uniforms.uB=uB;s.vertexShader=s.vertexShader.replace("#include <common>","#include <common>\nvarying vec3 vWp;").replace("#include <begin_vertex>","#include <begin_vertex>\nvWp=(modelMatrix*vec4(transformed,1.)).xyz;");
  s.fragmentShader=s.fragmentShader.replace("#include <common>","#include <common>\nvarying vec3 vWp;uniform float uT;uniform vec3 uB;"+NOISE).replace("#include <normal_fragment_maps>",`#include <normal_fragment_maps>
  {vec2 q=vWp.xz*vec2(1.6,.9)+vec2(0.,uT*.5);float e=.08,a=vn(q)+.5*vn(q*2.7+uT*.6);vec2 dq=vec2(vn(q+vec2(e,0.))+.5*vn((q+vec2(e,0.))*2.7+uT*.6)-a,vn(q+vec2(0.,e))+.5*vn((q+vec2(0.,e))*2.7+uT*.6)-a)/e;
  normal=normalize(normal+(viewMatrix*vec4(-dq.x,0.,-dq.y,0.)).xyz*(.17+.1*uB.z));}`)};
 const w=new THREE.Mesh(new THREE.PlaneGeometry(3.9,L+70),wm);w.rotation.x=-Math.PI/2;w.position.set(-16,-.3,(70-L)/2);sc.add(w)}

// ---- 植物（区画ごとのインスタンス）
function blob(r,s,k){let g=new THREE.IcosahedronGeometry(r,3);g.deleteAttribute("uv");g.deleteAttribute("normal");g=mergeVertices(g);const p=g.attributes.position;
 for(let i=0;i<p.count;i++){const x=p.getX(i),y=p.getY(i),z=p.getZ(i),n=1+(noise(x*k+s,y*k+z*k*1.3+s)-.5)*.5;p.setXYZ(i,x*n,y*n*.92,z*n)}g.computeVertexNormals();return g}
// 葉・花・針葉の絵をその場で描く。左下の隅は内側の塊に使う無地
function card(kind){const N=512,c=document.createElement("canvas");c.width=c.height=N;const g=c.getContext("2d"),R=(a,b)=>a+rnd()*(b-a),sh=v=>`rgb(${v},${v},${v})`;
 g.fillStyle="#fff";g.fillRect(0,N-56,56,56);
 const leaf=(x,y,l,w,a,v)=>{g.save();g.translate(x,y);g.rotate(a);const q=g.createLinearGradient(0,0,l,0);q.addColorStop(0,sh(v*.72|0));q.addColorStop(1,sh(v|0));g.fillStyle=q;g.beginPath();g.moveTo(0,0);g.quadraticCurveTo(l*.45,-w,l,0);g.quadraticCurveTo(l*.45,w,0,0);g.fill();g.strokeStyle=sh(v*.62|0);g.lineWidth=1.6;g.beginPath();g.moveTo(0,0);g.lineTo(l*.9,0);g.stroke();for(let i=1;i<4;i++){g.beginPath();g.moveTo(l*.2*i,0);g.lineTo(l*(.2*i+.16),-w*.36);g.moveTo(l*.2*i,0);g.lineTo(l*(.2*i+.16),w*.36);g.stroke()}g.restore()};
 const flower=(x,y,r,v)=>{const a0=R(0,6.28);for(let i=0;i<5;i++){g.save();g.translate(x,y);g.rotate(a0+i*1.2566);const q=g.createRadialGradient(0,0,0,0,0,r);q.addColorStop(0,`rgb(${v*.93|0},${v*.72|0},${v*.79|0})`);q.addColorStop(.4,`rgb(${v},${v*.88|0},${v*.92|0})`);q.addColorStop(1,`rgb(${v},${v*.96|0},${v*.97|0})`);g.fillStyle=q;g.beginPath();g.moveTo(0,0);g.bezierCurveTo(r*.35,-r*.62,r*.95,-r*.5,r,-r*.1);g.lineTo(r*.87,0);g.lineTo(r,r*.1);g.bezierCurveTo(r*.95,r*.5,r*.35,r*.62,0,0);g.fill();g.restore()}
  g.strokeStyle="#d9808e";g.lineWidth=1.5;for(let i=0;i<8;i++){const a=i*.785+a0;g.beginPath();g.moveTo(x,y);g.lineTo(x+Math.cos(a)*r*.36,y+Math.sin(a)*r*.36);g.stroke();g.fillStyle="#f4cf72";g.beginPath();g.arc(x+Math.cos(a)*r*.38,y+Math.sin(a)*r*.38,2.6,0,7);g.fill()}};
 const at=f=>{const a=R(0,6.28),d=Math.sqrt(rnd())*f;return[N/2+Math.cos(a)*d,N/2+Math.sin(a)*d]};
 if(kind=="leaf")for(let i=0;i<84;i++){const[x,y]=at(188);leaf(x,y,R(66,98),R(20,30),Math.atan2(y-N/2,x-N/2)+R(-.9,.9),R(165,255))}
 if(kind=="blossom")for(let i=0;i<58;i++){const[x,y]=at(200);flower(x,y,R(30,46),R(205,255)|0)}
 if(kind=="needle")for(let j=0;j<9;j++){const y0=N*.5+(j-4)*R(34,44),x0=R(40,120)+Math.abs(j-4)*18;for(let i=0;i<44;i++){const x=x0+i*8;g.strokeStyle=sh(R(140,250)|0);g.lineWidth=R(3,5);for(const s of[-1,1]){g.beginPath();g.moveTo(x,y0);g.lineTo(x+R(18,30),y0+s*R(16,28));g.stroke()}}}
 const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=8;return t}
// 塊の表面に葉のカードを敷きつめる
function canopy(bl,n,size,lo,hi,cone){const P=[],Nn=[],U=[],K=[],a=C(lo),b=C(hi),c=new THREE.Color();let y0=1e9,y1=-1e9;bl.forEach(([r,x,y,z,sy=1])=>{y0=Math.min(y0,y-r*sy);y1=Math.max(y1,y+r*sy)});
 const put=(v,nn,u,k)=>{P.push(v.x,v.y,v.z);Nn.push(nn.x,nn.y,nn.z);U.push(...u);c.copy(a).lerp(b,smooth((v.y-y0)/(y1-y0))).multiplyScalar(k);K.push(c.r,c.g,c.b)};
 bl.forEach(([r,x,y,z,sy=1],j)=>{const o=V3(x,y,z),g=(cone?new THREE.ConeGeometry(r*.72,r*sy*1.9,12).toNonIndexed():blob(r*.8,j*3+2,2.2).scale(1,sy,1).toNonIndexed()),p=g.attributes.position,q=g.attributes.normal;
  for(let i=0;i<p.count;i++)put(V3().fromBufferAttribute(p,i).add(o),V3().fromBufferAttribute(q,i),[.04,.04],lo=="#f3b9c8"?.86:.62);
  const m=Math.round(n*r*r*(sy>1?sy*.8:1));for(let i=0;i<m;i++){let d,ctr;const h=1-2*(i+.5)/m,t=i*2.39996+rnd()*.5;
   if(cone){const u=Math.sqrt((i+.5)/m);d=V3(Math.cos(t),.42,Math.sin(t)).normalize();ctr=V3(Math.cos(t)*r*u,r*sy*(.95-1.9*u),Math.sin(t)*r*u).add(o)}
   else{d=V3(Math.cos(t)*Math.sqrt(1-h*h),h,Math.sin(t)*Math.sqrt(1-h*h));ctr=d.clone().multiplyScalar(r*(.84+.24*rnd())).multiply(V3(1,sy,1)).add(o)}
   const f=d.clone().add(V3(rnd()-.5,rnd()-.5,rnd()-.5).multiplyScalar(cone?.35:1.1)).normalize(),tx=cone?V3(d.x,-.55,d.z).normalize():V3(rnd()-.5,rnd()-.5,rnd()-.5).cross(f).normalize(),ty=f.clone().cross(tx).normalize(),s=size*(.75+.5*rnd())*(cone?.7+.5*r:1),k=.78+.34*rnd();
   const Q=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([e,g])=>ctr.clone().addScaledVector(tx,e*s).addScaledVector(ty,g*s));[0,1,2,0,2,3].forEach(e=>put(Q[e],d.clone().lerp(V3(0,1,0),.15).normalize(),[[.12,.12],[.95,.12],[.95,.95],[.12,.95]][e],k))}});
 const g=new THREE.BufferGeometry();g.setAttribute("position",new THREE.Float32BufferAttribute(P,3));g.setAttribute("normal",new THREE.Float32BufferAttribute(Nn,3));g.setAttribute("uv",new THREE.Float32BufferAttribute(U,2));g.setAttribute("color",new THREE.Float32BufferAttribute(K,3));return g}
function trunk(h,r,br=[]){const t=(a,b,r0,r1)=>{const d=b.clone().sub(a),L=d.length(),g=new THREE.CylinderGeometry(r1,r0,L,10,3).translate(0,L/2,0);g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V3(0,1,0),d.normalize()));return g.translate(a.x,a.y,a.z)};
 return paint(mergeGeometries([t(V3(0,-.15,0),V3(.05,h*.5,0),r*1.35,r*.9),t(V3(.05,h*.48,0),V3(0,h,.03),r*.92,r*.6),...br.map(([y,x,Y,z])=>t(V3(.02,y,0),V3(x,Y,z),r*.55,r*.22))]),"#8d7263","#a58877")}
function treeGeos(q){const s=q?.6:1;return[
 [trunk(1.9,.15,[[1.1,.6,1.9,.2],[1.2,-.55,2,-.25]]),canopy([[1.05,0,2.4,0],[.78,.68,1.98,.22],[.74,-.62,2.1,-.28],[.6,.1,2.0,.7]],150*s,.27,"#5f9640","#c0dc78"),"leaf"],
 [trunk(2.6,.13),canopy([[1.15,0,1.35,0,.75],[.95,0,2.15,0,.8],[.7,0,2.95,0,.85],[.42,0,3.6,0,1]],120*s,.34,"#2c5f49","#6fa86f",true),"needle"],
 [trunk(1.5,.12),canopy([[.62,0,2.6,0,2.4]],290*s,.24,"#5c9040","#cce07e"),"leaf"],
 [trunk(1.7,.16,[[.8,.85,1.8,.25],[.9,-.8,1.9,-.3],[1.1,.2,2,-.7],[1,-.1,1.9,.7]]),canopy([[.95,0,2.45,0,.85],[.76,.85,2.05,.25,.85],[.74,-.82,2.12,-.3,.85],[.62,.15,2.1,-.8,.85],[.6,-.1,2.02,.8,.85]],165*s,.25,"#f3b9c8","#fff8f8"),"blossom"]]}
function tuft(n,h,w){const p=[],nn=[],c=[];for(let i=0;i<n;i++){const a=i/n*6.28+rnd(),x=Math.cos(a)*.1,z=Math.sin(a)*.1,H=h*(.65+rnd()*.5),lx=Math.cos(a)*.16,lz=Math.sin(a)*.16,dx=-Math.sin(a)*w,dz=Math.cos(a)*w;
  const A=[x-dx,0,z-dz],B=[x+dx,0,z+dz],D=[x-dx*.7+lx*.4,H*.55,z-dz*.7+lz*.4],E=[x+dx*.7+lx*.4,H*.55,z+dz*.7+lz*.4],T=[x+lx,H,z+lz];
  [[A,B,D],[B,E,D],[D,E,T]].forEach(t=>t.forEach(v=>{p.push(...v);nn.push(0,1,0);const k=.66+.5*v[1]/h;c.push(k,k,k)}))}
 const g=new THREE.BufferGeometry();g.setAttribute("position",new THREE.Float32BufferAttribute(p,3));g.setAttribute("normal",new THREE.Float32BufferAttribute(nn,3));g.setAttribute("color",new THREE.Float32BufferAttribute(c,3));return g}
export function makePlants(sc,L,lite,avoid=[]){
 const chunks=[],CH=46,tg=treeGeos(lite),tb=pbr(std({vertexColors:true}),"bark",{scale:.9,amt:.9,nrm:1.4,sway:.0045}),rm=pbr(std({vertexColors:true}),"rock",{scale:1.3,nrm:1.3}),lm={};["leaf","needle","blossom"].forEach(k=>lm[k]=sway(std({vertexColors:true,roughness:.72,map:card(k),alphaTest:.42,alphaToCoverage:true,side:THREE.DoubleSide,envMapIntensity:.6}),.0045,true));const town=(x,z)=>x>-29&&avoid.some(a=>z<a+6&&z>a-28),gg=tuft(5,.42,.035),gm=sway(std({vertexColors:true,side:THREE.DoubleSide,roughness:.9}),.32);
 const fg=join([paint(new THREE.CylinderGeometry(.012,.016,.42,5).translate(0,.21,0),"#4f8a45"),paint(new THREE.SphereGeometry(.085,8,6).scale(1,.7,1).translate(0,.45,0),"#ffffff")]),rg=paint(blob(.34,4,3).scale(1.2,.7,1),"#8b8579","#cfc8ba");
 const M=new THREE.Matrix4(),Q=new THREE.Quaternion(),U=V3(0,1,0),c=new THREE.Color();
 const inst=(grp,g,m,a,sh)=>{if(!a.length)return;const I=new THREE.InstancedMesh(g,m,a.length);a.forEach((t,i)=>{Q.setFromAxisAngle(U,t.r);M.compose(V3(t.x,t.y??ground(t.x,t.z),t.z),Q,V3(t.s,t.s*(t.h||1),t.s));I.setMatrixAt(i,M);I.setColorAt(i,c.set(t.c||"#fff"))});I.castShadow=sh;I.receiveShadow=!m.map;I.computeBoundingSphere();grp.add(I)};
 for(let z0=50;z0>-L+CH;z0-=CH){const G=new THREE.Group(),T=[[],[],[],[]],gr=[],fl=[],rk=[];
  for(let i=0;i<30;i++){const x=-24-Math.pow(rnd(),1.4)*70,z=z0-rnd()*CH;if(!town(x,z))T[pick([0,0,1,2,3,3])].push({x,z,r:rnd()*6.28,s:.95+rnd()*1.2,h:.9+rnd()*.3,c:pick(["#fff","#f4f7ea","#e9efe2","#fff6ea"])})}
  // 水路沿いの桜並木
  for(let i=0;i<7;i++){const x=-20+rnd()*.9-(i%2)*2.6,z=z0-(i+rnd()*.4)*CH/7;if(!town(x,z))T[3].push({x,z,r:rnd()*6.28,s:1.05+rnd()*.4,c:pick(["#fff","#fff4f4","#ffeef2"])})}
  for(let i=0;i<1;i++)T[3].push({x:14.5+rnd()*3,z:z0-rnd()*CH,r:rnd()*6.28,s:.55+rnd()*.4,c:"#fff"});
  const N=lite?1100:3800;for(let i=0;i<N;i++){const x=-14+rnd()*36,z=z0-rnd()*CH,k=x<-8.3?["#7fd0bd","#5fb8a6"]:x<-2.5?["#b496da","#cfb4ec","#9d84cc"]:x<2.3?["#a9b86a"]:x<6.9?["#f0b36c","#ecca78","#e09c5c"]:["#8cc25f","#6fae55","#a9d272"];
   if(x>-2.4&&x<2.2&&rnd()<.86)continue;gr.push({x,z,r:rnd()*6.28,s:.8+rnd()*.9,c:pick(k)})}
  for(let i=0;i<(lite?60:170);i++){const x=rnd()<.6?-13.8+rnd()*11:2.6+rnd()*14,z=z0-rnd()*CH;fl.push({x,z,r:0,s:.8+rnd()*.7,c:x<-8.3?pick(["#fff","#9fe8f0","#fff2a8"]):x<-2.5?pick(["#c69bff","#8f6fe0","#ffd0f0"]):x<6.9?pick(["#ffb03a","#ff7d3a","#ffe07a"]):pick(["#fff","#ffd35a","#ff9fb0"])})}
  for(let i=0;i<14;i++){const e=rnd()<.6;rk.push({x:e?(rnd()<.5?-18.2:-13.9)+rnd()*.5-.2:7+rnd()*9,z:z0-rnd()*CH,r:rnd()*6,s:.4+rnd()*.8})}
  T.forEach((a,i)=>{const[t,l,k]=tg[i];inst(G,t,tb,a,true);inst(G,l,lm[k],a,true)});inst(G,gg,gm,gr,false);inst(G,fg,gm,fl,false);inst(G,rg,rm,rk,true);G.userData.z=z0-CH/2;sc.add(G);chunks.push(G)}
 return chunks}
export function makeClouds(sc,L){const g=join([paint(blob(3,1,.6),"#dfe7f5","#fff"),paint(blob(2.3,4,.7).translate(3,-.4,.5),"#dfe7f5","#fff"),paint(blob(2,7,.7).translate(-2.9,-.5,-.3),"#dfe7f5","#fff"),paint(blob(1.5,8,.8).translate(5.1,-.9,0),"#dfe7f5","#fff")]).scale(1.3,.75,1);
 const m=std({vertexColors:true,roughness:1,emissive:"#fff",emissiveIntensity:.12}),n=Math.floor(L/14),I=new THREE.InstancedMesh(g,m,n),M=new THREE.Matrix4(),q=new THREE.Quaternion();
 for(let i=0;i<n;i++){const s=.8+rnd()*1.5;q.setFromAxisAngle(V3(0,1,0),rnd()*6.28);M.compose(V3(-62-rnd()*85,25+rnd()*20,60-rnd()*L),q,V3(s,s,s));I.setMatrixAt(i,M)}I.computeBoundingSphere();sc.add(I);return I}

// ---- 家と街灯
export const glow=new THREE.MeshStandardMaterial({color:"#ffe2a0",emissive:"#ffb54a",emissiveIntensity:.15,roughness:.4});
const solid=pbr(std({vertexColors:true,roughness:.85}),"stone",{scale:.55,amt:.65,nrm:.7}),plankM=pbr(std({vertexColors:true}),"plank",{scale:.8,amt:.8,nrm:1.2}),roofM=pbr(std({vertexColors:true,roughness:.8}),"tile",{uv:"vec2(vTp.z,vTp.y*1.25)*.3",amt:.95,hue:.12,nrm:1.6});
function gable(w,h,d,o=.18){const s=new THREE.Shape([new THREE.Vector2(-w/2-o,0),new THREE.Vector2(w/2+o,0),new THREE.Vector2(0,h)]);return new THREE.ExtrudeGeometry(s,{depth:d+o*2,bevelEnabled:true,bevelSize:.05,bevelThickness:.05,bevelSegments:2}).translate(0,0,-d/2-o)}
function houseGeo(roof,wall,floors){const H=1.05*floors+.25,W=1.75,D=1.6,a=[paint(rb(W,H,D,.07).translate(0,H/2,0),wall),paint(rb(W+.14,.16,D+.14,.05).translate(0,.08,0),"#b9ab98"),
  paint(rb(.3,.75,.3,.04).translate(.45,H+.72,-.35),"#b0705a"),paint(rb(.4,.09,.4,.03).translate(.45,H+1.12,-.35),"#e9dccb"),
  paint(rb(.46,.8,.08,.04).translate(-.32,.5,D/2+.02),"#8a5236"),paint(new THREE.SphereGeometry(.035,8,6).translate(-.17,.5,D/2+.08),"#ffd27a"),paint(rb(.62,.07,.3,.03).translate(-.32,.97,D/2+.12),roof),paint(rb(.62,.08,.34,.03).translate(-.32,.06,D/2+.2),"#cfc3b2")],w=[];
 for(let f=0;f<floors;f++){const y=.72+f*1.05,P=f?[-.42,.42]:[.4];P.forEach(x=>{w.push(paint(rb(.38,.42,.05,.02).translate(x,y,D/2+.01),"#fff"));a.push(paint(rb(.05,.46,.07,.02).translate(x,y,D/2+.03),"#fff"),paint(rb(.48,.05,.08,.02).translate(x,y,D/2+.03),"#fff"),paint(rb(.52,.12,.16,.03).translate(x,y-.29,D/2+.08),"#9a6a48"),paint(new THREE.SphereGeometry(.11,8,6).scale(1.9,.8,.8).translate(x,y-.2,D/2+.1),"#e8718a","#ffb1bd"))});
  [-1,1].forEach(s=>{w.push(paint(rb(.05,.42,.4,.02).translate(s*(W/2+.01),y,.1),"#fff"));a.push(paint(rb(.07,.05,.5,.02).translate(s*(W/2+.03),y,.1),"#fff"),paint(rb(.07,.46,.05,.02).translate(s*(W/2+.03),y,.1),"#fff"))})}
 return[join(a),join(w),paint(gable(W,.95,D).translate(0,H,0),roof)]}
const HG={home:houseGeo("#d8543f","#fff4e0",1),t1:houseGeo("#2b8f92","#eefaf4",2),t2:houseGeo("#3a7fa8","#fdf3dd",1),t3:houseGeo("#4fae9a","#f6e3d3",3)};
export function house(sc,k,x,z,s=1,r=0){const g=new THREE.Group(),a=new THREE.Mesh(HG[k][0],solid),w=new THREE.Mesh(HG[k][1],glow),t=new THREE.Mesh(HG[k][2],roofM);[a,t].forEach(m=>m.castShadow=m.receiveShadow=true);g.add(a,w,t);g.position.set(x,Math.max(0,ground(x,z))-.03,z);g.rotation.y=r;g.scale.setScalar(s);sc.add(g);return g}
export function town(sc,z){[[-20,2,"t2"],[-20.6,-2.5,"t1"],[-20,-7,"t3"],[-20.8,-11.5,"t2"],[-20.2,-16,"t1"],[-20.4,-21,"t2"],[-23.6,0,"t3"],[-24,-5,"t2"],[-23.8,-9.5,"t1"],[-24.2,-14,"t3"],[-23.6,-19,"t1"]].forEach(([x,d,k])=>house(sc,k,x,z+d,1.25+rnd()*.2,Math.PI/2+(rnd()-.5)*.25));
 const t=join([paint(rb(1.7,7,1.7,.08).translate(0,3.5,0),"#f8eedb"),paint(rb(2,.3,2,.06).translate(0,7,0),"#3a9a98"),paint(new THREE.ConeGeometry(1.45,2.3,4).rotateY(Math.PI/4).translate(0,8.3,0),"#23817f","#5cc2b8"),paint(new THREE.SphereGeometry(.14,10,8).translate(0,9.5,0),"#ffd27a")]);
 const c=join([paint(new THREE.CylinderGeometry(.55,.55,.08,28).rotateZ(Math.PI/2).translate(.87,5.8,0),"#fff")]),h=join([paint(rb(.04,.42,.07,.01).translate(.94,5.98,0),"#333"),paint(rb(.04,.07,.3,.01).translate(.94,5.8,.13),"#333")]);
 const g=new THREE.Group();[new THREE.Mesh(t,solid),new THREE.Mesh(c,glow),new THREE.Mesh(h,solid)].forEach(m=>{m.castShadow=true;g.add(m)});g.position.set(-22,ground(-22,z-9),z-9.2);g.scale.setScalar(1.15);sc.add(g);
 // 水路を渡る橋
 const br=[];for(let i=0;i<11;i++){const u=i/10*2-1;br.push(paint(rb(.5,.16,1.7,.04).rotateZ(-u*.42).translate(u*2.25,.62-u*u*.62,0),"#b98258"))}[-.8,.8].forEach(s=>{for(let i=0;i<5;i++){const u=i/4*2-1;br.push(paint(rb(.1,.75,.1,.03).translate(u*2,.95-u*u*.6,s),"#f3e6d2"))}});
 const b=new THREE.Mesh(join(br),plankM);b.castShadow=b.receiveShadow=true;b.position.set(-16,.05,z-11.5);sc.add(b)}
export function lamps(sc,L){const g=join([paint(new THREE.CylinderGeometry(.045,.07,2.1,8).translate(0,1.05,0),"#3f4456"),paint(new THREE.CylinderGeometry(.14,.18,.14,10).translate(0,.07,0),"#3f4456"),paint(new THREE.ConeGeometry(.24,.2,10).translate(0,2.46,0),"#3f4456")]),b=paint(new THREE.SphereGeometry(.15,14,10).translate(0,2.25,0),"#fff"),n=Math.floor(L/9.3),A=new THREE.InstancedMesh(g,solid,n),B=new THREE.InstancedMesh(b,glow,n),M=new THREE.Matrix4();
 for(let i=0;i<n;i++){const x=i%2?-2.62:6.95;M.makeTranslation(x,0,8-i*9.3);A.setMatrixAt(i,M);B.setMatrixAt(i,M)}A.castShadow=true;[A,B].forEach(o=>{o.computeBoundingSphere();sc.add(o)})}

// ---- 和音の柱
export function columnMat(hex,ys){const c=C(hex).lerp(C("#fff"),.3);return pbr(std({color:c,roughness:1}),"stone",{world:true,scale:.42,amt:.95,hue:.18,nrm:1.25,head:"float mt=0.;",
 pre:`float r_=vWp.y/${ys.toFixed(3)},i_=floor(r_),b_=fract(r_),a_=abs(vWn_().x)>abs(vWn_().z)?vWp.z:vWp.x;float cc=a_/1.15+.5*mod(i_,2.),c_=fract(cc),k_=floor(cc),sd_=1.-smoothstep(.5,.8,abs(vWn_().y));
  float j=(vn(vec2(a_,vWp.y)*7.)-.5)*.035;b_=clamp(b_+j,0.,1.);c_=clamp(c_+j,0.,1.);of=vec2(h21(vec2(i_,k_)),h21(vec2(k_,i_+5.)))*3.*sd_;
  float g_=min(smoothstep(.02,.085,b_)*smoothstep(.98,.915,b_),smoothstep(.01,.042,c_)*smoothstep(.99,.958,c_));mt=(1.-g_)*sd_;`.replaceAll("vWn_()","vTn"),
 color:`diffuseColor.rgb*=1.+sd_*(h21(vec2(i_,k_+.5))-.5)*.34;diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.60,.55,.49)*(.75+.4*vn(vWp.zy*9.+vWp.x*9.)),mt*.85);
  float mo=smoothstep(1.7,.1,vWp.y+fb(vec2(a_*.9,vWp.y*1.4))*1.9-.5)+.35*mt*smoothstep(.5,.75,fb(vec2(a_,vWp.y)*.8));diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.20,.30,.10)*(.6+.9*vn(vec2(a_,vWp.y)*11.)),clamp(mo,0.,1.)*.62*sd_);
  bump*=1.-mt*.5;vec3 ax=abs(vWn_().x)>abs(vWn_().z)?vec3(0.,0.,1.):vec3(1.,0.,0.);bump+=sd_*(vec3(0.,1.,0.)*(smoothstep(.88,.97,b_)-smoothstep(.12,.03,b_))+ax*(smoothstep(.945,.985,c_)-smoothstep(.055,.015,c_)))*.75;
  diffuseColor.rgb*=mix(.7,1.,smoothstep(0.,2.4,vWp.y));`.replaceAll("vWn_()","vTn")})}
export const slabMat=hex=>pbr(new THREE.MeshPhysicalMaterial({color:hex,roughness:.62,clearcoat:.35,clearcoatRoughness:.35,emissive:hex,emissiveIntensity:0}),"wood",{scale:.36,amt:.42,nrm:1.5});
export const rounded=rb;
// 点線の床: 縁に沿った小さな棒
export function ghost(w,l,hex){const a=[],T=.075,s=.34;const edge=(len,f)=>{const n=Math.max(2,Math.round(len/.42)),d=len/n;for(let i=0;i<n;i++)a.push(f(d*.58,-len/2+d*(i+.5)))};
 for(const y of[0,-.34]){for(const q of[-1,1]){edge(l,(d,p)=>new THREE.BoxGeometry(T,T,d).translate(q*w/2,y,p));edge(w,(d,p)=>new THREE.BoxGeometry(d,T,T).translate(p,y,q*l/2))}}
 for(const i of[-1,1])for(const j of[-1,1])a.push(new THREE.BoxGeometry(T,s,T).translate(i*w/2,-.17,j*l/2));
 const g=new THREE.Group(),col=C(hex),e=new THREE.Mesh(mergeGeometries(a),new THREE.MeshBasicMaterial({color:col,transparent:true,depthWrite:false})),f=new THREE.Mesh(rb(w,.32,l,.08).translate(0,-.17,0),new THREE.MeshPhysicalMaterial({color:col,transparent:true,opacity:.2,roughness:.15,clearcoat:1,depthWrite:false}));g.add(f,e);g.userData.face=f;return g}
export function arc(pts,hex){const m=new THREE.Mesh(mergeGeometries(pts.map(p=>new THREE.SphereGeometry(.085,10,8).translate(p.x,p.y,p.z))),new THREE.MeshBasicMaterial({color:hex,transparent:true,depthWrite:false}));return m}

// ---- 歩くふたり
export function person(o){const g=new THREE.Group(),b=new THREE.Group();g.add(b);const M=(c,r=.75)=>std({color:c,roughness:r}),add=(p,ge,m,x=0,y=0,z=0)=>{const e=new THREE.Mesh(ge,m);e.position.set(x,y,z);e.castShadow=true;e.receiveShadow=true;p.add(e);return e};
 const wl=(c,k)=>pbr(M(c,.95),"wool",{scale:k,amt:.9,nrm:1.6}),skin=M("#ffdcc2",.6),hair=M(o.hair,.5),coat=wl(o.coat,2.2),low=wl(o.legs,3),shoe=M(o.shoe,.45),acc=wl(o.scarf,4);
 const leg=[-1,1].map(s=>{const p=new THREE.Group();p.position.set(s*.115,.62,0);add(p,new THREE.CapsuleGeometry(.078,.4,6,12),low,0,-.27,0);add(p,new THREE.SphereGeometry(.105,14,10).scale(.9,.65,1.45),shoe,0,-.55,-.05);b.add(p);return p});
 const pf=o.long?[[0,1.33],[.12,1.33],[.2,1.27],[.23,1.1],[.24,.92],[.31,.62],[.37,.36],[.35,.33],[0,.36]]:[[0,1.33],[.13,1.33],[.22,1.27],[.25,1.1],[.265,.85],[.285,.62],[.27,.59],[0,.62]];
 add(b,new THREE.LatheGeometry(new THREE.SplineCurve(pf.map(p=>new THREE.Vector2(...p))).getPoints(36).map(p=>{p.x=Math.max(0,p.x);return p}).reverse(),32),coat);
 for(let i=0;i<3;i++)add(b,new THREE.SphereGeometry(.022,8,6),acc,0,1.14-i*.15,-.245-i*.008);
 const arm=[-1,1].map(s=>{const p=new THREE.Group();p.position.set(s*.235,1.22,0);add(p,new THREE.CapsuleGeometry(.066,.34,6,12),coat,0,-.2,0);add(p,new THREE.SphereGeometry(.068,12,10),skin,0,-.45,0);p.rotation.z=s*.16;b.add(p);return p});
 add(b,new THREE.TorusGeometry(.14,.065,10,22).rotateX(Math.PI/2),acc,0,1.37,0);const tail=add(b,rb(.13,.42,.06,.03).translate(0,-.2,0),acc,.09,1.36,.17);
 const hd=new THREE.Group();hd.position.y=1.63;b.add(hd);add(hd,new THREE.SphereGeometry(.27,28,22).scale(1,.96,.96),skin);
 const h=add(hd,new THREE.SphereGeometry(.302,30,22,0,6.2832,0,o.bob?1.95:1.62),hair,0,.015,.015);h.rotation.x=.55;hair.side=THREE.DoubleSide;
 if(o.bob){add(hd,new THREE.SphereGeometry(.27,22,16).scale(1.08,.8,.72),hair,0,-.12,.11)}else add(hd,new THREE.SphereGeometry(.1,12,10).scale(1.3,.7,1),hair,.05,.29,.02);
 [-1,1].forEach(s=>{add(hd,new THREE.SphereGeometry(.026,10,8).scale(1,1.5,.6),M("#33283a",.25),s*.095,-.03,-.25);add(hd,new THREE.SphereGeometry(.04,10,8).scale(1,.6,.3),M("#ff9d96"),s*.155,-.1,-.215)});
 if(o.hat){const t=add(hd,new THREE.SphereGeometry(.31,26,12).scale(1,.42,1),wl(o.hat,2.4),.03,.25,.04);t.rotation.z=-.16;add(hd,new THREE.SphereGeometry(.035,8,6),M(o.hat),.05,.4,.04)}
 g.userData={b,leg,arm,tail,hd,side:o.side};return g}
export function pose(g,ph,air,amp){const u=g.userData,s=Math.sin(ph)*.62*amp;u.leg[0].rotation.x=air?.75:s;u.leg[1].rotation.x=air?-.6:-s;
 // 内側の腕はつないだまま、外側の腕だけ振る
 const o=u.side>0?1:0,i=1-o;u.arm[o].rotation.x=air?-1.1:(o?s:-s)*1.05;u.arm[o].rotation.z=(o?1:-1)*(air?.7:.16);u.arm[i].rotation.x=air?-.5:Math.sin(ph*.5)*.18*amp;u.arm[i].rotation.z=(i?1:-1)*.62;
 u.b.rotation.z=Math.sin(ph)*.035*amp;u.hd.rotation.z=-Math.sin(ph)*.05*amp;u.tail.rotation.x=.35+Math.sin(ph*1.3)*.16+(air?.7:0)}

// ---- 舞う花びら（夜は蛍もまじる）
export function effects(sc,lite){const n=lite?170:420,pg=new THREE.PlaneGeometry(.15,.12,4,4);{const p=pg.attributes.position;for(let i=0;i<p.count;i++){let x=p.getX(i)/.075,y=p.getY(i)/.06;const w=Math.sqrt(Math.max(0,1-Math.pow(Math.abs(x*.9+.1),2.4)))*(.62+.38*x);const nx=x>.9?x-.28*(1-Math.min(1,Math.abs(y)*1.6)):x;p.setXYZ(i,nx*.075,y*w*.06,(x*x*.35+y*y*.3)*.05)}pg.computeVertexNormals()}
 const am=new THREE.InstancedMesh(pg,std({side:THREE.DoubleSide,roughness:.6,color:"#ffffff",emissive:"#ff9fb4",emissiveIntensity:.12}),n),ff=new THREE.InstancedMesh(new THREE.SphereGeometry(.035,6,5),new THREE.MeshBasicMaterial({color:C("#ffd873").multiplyScalar(2.4)}),44);
 for(const m of[am,ff]){m.frustumCulled=false;sc.add(m)}
 const s=Array.from({length:n},()=>[rnd(),rnd(),rnd(),rnd()]),M=new THREE.Matrix4(),Q=new THREE.Quaternion(),E=new THREE.Euler(),o=V3(1,1,1),v=V3();s.forEach((q,i)=>am.setColorAt(i,C(pick(["#ffd6de","#ffe9ec","#ffc4d1","#fff5f5"]))));
 const w=(a,k)=>((a%k)+k)%k;
 // gust: 打音で少しずつ進む風の距離, lift: ふわりと浮く量
 return{update(c,night,t,gust,lift){for(let i=0;i<n;i++){const q=s[i],f=.6+q[3]*.8,x=c.x-24+w(q[0]*46-t*.55*f-gust*f-c.x,46),y=.15+w(q[1]*15-t*.42*f,15)+lift*f,z=c.z-40+w(q[2]*58+t*.2*f+gust*.35*f-c.z,58);
   E.set(t*1.1*f+i+gust*1.4,t*.6+i*2,Math.sin(t*1.3*f+i)*1.2);v.set(x+Math.sin(t*.9*f+i)*.55,y+Math.sin(t*1.4*f+i)*.18,z);o.setScalar(.8+q[3]*.6);am.setMatrixAt(i,M.compose(v,Q.setFromEuler(E),o))}am.instanceMatrix.needsUpdate=true;
  ff.visible=night>.45;if(ff.visible){for(let i=0;i<44;i++){const q=s[i];v.set(c.x-14+w(q[1]*30+Math.sin(t*.3+i)*1.5-c.x,30),.5+q[2]*4+Math.sin(t*.7+i)*.4,c.z-26+w(q[0]*36-c.z,36));o.setScalar(Math.max(0,Math.sin(t*1.5+i*2.3))*(night-.45)*1.8);ff.setMatrixAt(i,M.compose(v,Q.identity(),o))}ff.instanceMatrix.needsUpdate=true}}}}

// ---- 仕上げ: 接触影 → ブルーム → 階調 → 箱庭ぼかしと周辺減光
const VS="varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}";
class ScenePass extends Pass{
 constructor(sc,cam){super();this.sc=sc;this.cam=cam;this.ao=true;this.rt=new THREE.WebGLRenderTarget(4,4,{type:THREE.HalfFloatType,samples:4,depthTexture:new THREE.DepthTexture(4,4,THREE.UnsignedIntType)});this.at=new THREE.WebGLRenderTarget(4,4,{depthBuffer:false});
  const U=()=>({tD:{value:this.rt.depthTexture},pI:{value:new THREE.Matrix4()},P11:{value:1},res:{value:new THREE.Vector2()}});
  this.am=new THREE.ShaderMaterial({uniforms:U(),vertexShader:VS,depthTest:false,depthWrite:false,fragmentShader:`varying vec2 vUv;uniform sampler2D tD;uniform mat4 pI;uniform float P11;uniform vec2 res;
  vec3 vp(vec2 u){vec4 p=pI*vec4(vec3(u,texture2D(tD,u).x)*2.-1.,1.);return p.xyz/p.w;}
  void main(){float d=texture2D(tD,vUv).x;if(d>.99999){gl_FragColor=vec4(1.);return;}vec3 P=vp(vUv);vec2 e=1./res;
  vec3 r=vp(vUv+vec2(e.x,0.))-P,l=P-vp(vUv-vec2(e.x,0.)),u=vp(vUv+vec2(0.,e.y))-P,b=P-vp(vUv-vec2(0.,e.y));
  vec3 N=normalize(cross(abs(r.z)<abs(l.z)?r:l,abs(u.z)<abs(b.z)?u:b));
  float R=1.5,sr=min(R*P11*.5/-P.z,.16),a=6.2832*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))),o=0.;
  for(int i=0;i<14;i++){float k=(float(i)+.5)/14.,t=a+float(i)*2.39996;vec2 q=vUv+vec2(cos(t)*res.y/res.x,sin(t))*sr*k;vec3 v=vp(q)-P;float v2=dot(v,v),vn=dot(v,N);o+=pow(max(R*R-v2,0.)/(R*R),2.)*max(vn-.03,0.)/(sqrt(v2)+.05);}
  gl_FragColor=vec4(vec3(mix(clamp(1.-o/14.*2.6,0.,1.),1.,smoothstep(70.,130.,-P.z))),1.);}`});
  this.cm=new THREE.ShaderMaterial({uniforms:{tC:{value:this.rt.texture},tA:{value:this.at.texture},res:{value:new THREE.Vector2()},on:{value:1}},vertexShader:VS,depthTest:false,depthWrite:false,fragmentShader:`varying vec2 vUv;uniform sampler2D tC,tA;uniform vec2 res;uniform float on;
  void main(){vec4 c=texture2D(tC,vUv);if(on>.5){float a=0.;for(int x=-2;x<2;x++)for(int y=-2;y<2;y++)a+=texture2D(tA,vUv+(vec2(x,y)+.5)/res).x;a/=16.;c.rgb*=mix(vec3(.30,.27,.42),vec3(1.),a);}gl_FragColor=c;}`});
  this.q=new FullScreenQuad(this.am)}
 setSize(w,h){this.rt.setSize(w,h);const a=Math.max(1,w>>1),b=Math.max(1,h>>1);this.at.setSize(a,b);this.am.uniforms.res.value.set(a,b);this.cm.uniforms.res.value.set(a,b)}
 render(R,wb){R.setRenderTarget(this.rt);R.clear();R.render(this.sc,this.cam);
  if(this.ao){this.am.uniforms.pI.value.copy(this.cam.projectionMatrixInverse);this.am.uniforms.P11.value=this.cam.projectionMatrix.elements[5];this.q.material=this.am;R.setRenderTarget(this.at);this.q.render(R)}
  this.cm.uniforms.on.value=this.ao?1:0;this.q.material=this.cm;R.setRenderTarget(this.renderToScreen?null:wb);this.q.render(R)}}
export function pipeline(R,sc,cam){
 const cp=new EffectComposer(R,new THREE.WebGLRenderTarget(4,4,{type:THREE.HalfFloatType})),sp=new ScenePass(sc,cam),bl=new UnrealBloomPass(new THREE.Vector2(256,256),.34,.7,1.3),
 fin=new ShaderPass({uniforms:{tDiffuse:{value:null},px:{value:new THREE.Vector2()},amt:{value:1}},vertexShader:VS,fragmentShader:`varying vec2 vUv;uniform sampler2D tDiffuse;uniform vec2 px;uniform float amt;
 void main(){float k=amt*(smoothstep(.2,.0,vUv.y)+smoothstep(.78,1.,vUv.y)*.8);vec3 c=texture2D(tDiffuse,vUv).rgb;if(k>.01){vec3 s=c;for(int i=0;i<16;i++){float r=sqrt((float(i)+.5)/16.),t=float(i)*2.39996;s+=texture2D(tDiffuse,vUv+vec2(cos(t),sin(t))*r*k*6.*px).rgb;}c=s/17.;}
 float l=dot(c,vec3(.3,.59,.11));c=mix(vec3(l),c,1.03);vec2 v=vUv-.5;c*=1.-dot(v,v)*.3;gl_FragColor=vec4(c,1.);}`});
 [sp,bl,new OutputPass(),fin].forEach(p=>cp.addPass(p));
 return{cp,sp,bl,fin,size(w,h,pr){cp.setPixelRatio(pr);cp.setSize(w,h);fin.uniforms.px.value.set(1/w,1/h)}}}

