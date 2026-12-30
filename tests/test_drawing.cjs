"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const {validate,render}=vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,"../figures/drawing.js"),"utf8")+"\nEEDraw");
const T={kind:"triangle",ab:5,ac:5,bc:6,altitude:true,incircle:true};
const Q={kind:"quadratic",a:1,b:-2,c:-3,xmin:-2,xmax:4,vertex:true,roots:true};
const close=(a,b,epsilon=0.00008)=>assert(Math.abs(a-b)<epsilon,a+" versus "+b);
const paths=(svg,part)=>Array.from(svg.matchAll(new RegExp('<path data-part="'+part+'" d="([^"]+)"',"g")),m=>m[1]);
const pts=(svg,part)=>Array.from(svg.matchAll(new RegExp('<circle data-part="'+part+'" cx="([^"]+)" cy="([^"]+)" r="([^"]+)"',"g")),m=>m.slice(1).map(Number));
const nums=d=>(d.match(/-?(?:\d+\.?\d*|\.\d+)/g)||[]).map(Number);
const labels=svg=>[...svg.matchAll(/<text x="([^"]+)" y="([^"]+)"[^>]*font-size="([^"]+)"[^>]*>([^<]+)<\/text>/g)];
const rejected=x=>{for(const f of [validate,render])assert.throws(()=>f(x),/[\u3400-\u9fff]/)};
let checked=0;
function safe(result) {
 const {svg,width,height,checks,ee}=result;checked++;
 assert.equal(width,900);assert.equal(height,600);
 assert.match(svg,/^<svg .*viewBox="0 0 900 600"><rect .*fill="white"\/>/);
 assert.match(svg,/<\/g><\/svg>$/);assert.doesNotMatch(svg,/NaN|Infinity|undefined|<script|<!|<image|foreignObject|href=|style=("|')url|on\w+=|javascript:/i);
 assert(checks.length&&checks.every(t=>typeof t==="string"&&t.length));assert(ee&&typeof ee==="string");
 const bounds=[];
 for(const [,x,y,font,t] of labels(svg)){
  const r=Number(font),c=Number(x),v=Number(y)-0.32*r;
  const w=r*(/^[A-Zxy]$/.test(t)?0.65:0.50*t.length),h=r*0.73;
  assert(c-w/2>=0&&c+w/2<=width&&v-h/2>=0&&v+h/2<=height,"label outside "+t);
  for(const [a,b,l,k,name] of bounds)assert(Math.abs(c-a)>=(w+l)/2||Math.abs(v-b)>=(h+k)/2,"overlap "+name+" and "+t);
  bounds.push([c,v,w,h,t]);
 }
}
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function triangle(p) {
 const data=render(p),{svg}=data;safe(data);
 const [x,y,x0,y0,x1,y1]=nums(paths(svg,"triangle")[0]);close(y0,y1);
 const A=[x,y],B=[x0,y0],C=[x1,y1],s=(x1-x0)/p.bc;assert(y<y0&&x0<x1);
 close(dist(A,B),p.ab*s,0.0002);close(dist(A,C),p.ac*s,0.0002);
 if(p.incircle){
  const [[ix,iy,r]]=pts(svg,"incircle"),[[dx,dy]]=pts(svg,"incenter");close(dx,ix);close(dy,iy);
  for(const [U,V] of [[A,B],[A,C],[B,C]]){
   const distance=Math.abs((V[0]-U[0])*(iy-U[1])-(V[1]-U[1])*(ix-U[0]))/dist(U,V);
   close(distance,r);
  }
 }else assert.equal(pts(svg,"incircle").length+pts(svg,"incenter").length,0);
 if(p.altitude){
  const [sx,sy,ex,ey]=nums(paths(svg,"right-angle")[0]);close(sx,x);close(ey,y0);close(Math.abs(sx-ex),ey-sy);
  if(x!==x0&&x!==x1){
   const [a,b,c,d]=nums(paths(svg,"altitude")[0]);close(a,x);close(c,x);close(b,y);close(d,y0);
  }
  assert.equal(paths(svg,"extension").length,Number(x<x0||x>x1));
 }else assert(!/data-part="(?:right-angle|altitude|extension)"/.test(svg));
 return data;
}
function quadratic(p) {
 const data=render(p),{svg}=data;safe(data);
 const [,oy]=nums(paths(svg,"x-axis")[0]),[ox]=nums(paths(svg,"y-axis")[0]);
 const sx=680/(Math.max(0,p.xmax)-Math.min(0,p.xmin));
 const f=x=>p.a*x*x+p.b*x+p.c,v=-p.b/(2*p.a);
 const values=[f(p.xmin),f(p.xmax),0];if(v>p.xmin&&v<p.xmax)values.push(f(v));
 const sy=414/(Math.max(...values)-Math.min(...values));
 const X=x=>ox+sx*x,Y=y=>oy-sy*y;
 const [start,end]=pts(svg,"endpoint");close(start[0],X(p.xmin));close(start[1],Y(f(p.xmin)));
 close(end[0],X(p.xmax));close(end[1],Y(f(p.xmax)));
 const chunks=paths(svg,"parabola")[0].split(" Q ").map(nums);let [x,y]=chunks.shift();
 close(x,start[0]);close(y,start[1]);assert(chunks.length>=1&&chunks.length<=2);
 for(const [cx,cy,px,py] of chunks){
  for(let n=0;n<=10;n++){
   const t=n/10,u=1-t,xx=u*u*x+2*t*u*cx+t*t*px,yy=u*u*y+2*t*u*cy+t*t*py;
   assert(xx>=0&&xx<=900&&yy>=0&&yy<=600);
   close(yy,Y(f((xx-ox)/sx)),0.003);
  }
  x=px;y=py;
 }
 close(x,end[0]);close(y,end[1]);
 for(const [a,b] of pts(svg,"vertex")){assert(p.vertex&&v>=p.xmin&&v<=p.xmax);close(a,X(v));close(b,Y(f(v)),0.001)}
 for(const [a,b] of pts(svg,"root")){assert(p.roots);close(b,oy);close(Y(f((a-ox)/sx)),oy,0.003)}
 if(!p.vertex)assert(!paths(svg,"projection").length);
 for(const mark of ["x","y","O"])assert.equal(labels(svg).filter(m=>m[4]===mark).length,1);
 return data;
}
for(const raw of [null,undefined,true,"x",[],new Date(),{},Object.create(T),{...T,ab:"5"},{...T,altitude:"true"},
 {...T,ab:-3},{...T,ab:0},{...T,ab:Infinity},{...T,ac:NaN},{...T,bc:10},{...T,bc:10.1},{...T,bc:9.999999},
 {...Q,a:-0},{...Q,b:null},{...Q,b:1e20},{...Q,c:Infinity},{...Q,a:0.0001},{...Q,xmin:5},{...Q,xmax:101},
 {...Q,xmax:-1.999},{...Q,roots:0},{...Q,extra:3},{...Q,kind:'"><script>'},{...Q,vertex:undefined},
 {...T,[Symbol("ignored")]:1},JSON.parse('{"__proto__":{},"kind":"triangle","ab":5,"ac":5,"bc":6,"altitude":true,"incircle":true}')])rejected(raw);
for(const sample of [Q,T])for(const k of Object.keys(sample)){const other={...sample};delete other[k];rejected(other)}
let invoked=false;rejected(Object.defineProperty({...T},"ab",{get(){invoked=true;return 5}}));assert(!invoked);
assert.deepEqual({...validate(Object.freeze({...Q,c:-0}))},{...Q,c:0});
const normal=triangle(T);assert.match(normal.checks.join(" "),/AD = 4/);assert.match(normal.checks.join(" "),/1\.5/);
for(const [ab,ac,bc] of [[3,4,5],[3,5,4],[5,3,4],[6,3,4],[3,6,4],[5,5,5],[4,4.99,3],[.3,.5,.4]]){
 const data=triangle({...T,ab,ac,bc});if(ab===3&&ac===5||ab===.3)assert(data.svg.includes("B(D)"));
 if(ab===5&&ac===3)assert(data.svg.includes("C(D)"));
}
for(const a of [true,false])for(const b of [true,false]){
 triangle({...T,incircle:a,altitude:b});const q=quadratic({...Q,vertex:a,roots:b});
 assert.equal(pts(q.svg,"vertex").length,Number(a));assert.equal(pts(q.svg,"root").length,b?2:0);
}
assert.equal(render(Q).ee,"y=x^2-2*x-3");assert.equal(render({...Q,a:-1,b:0,c:0}).ee,"y=-x^2");
for(const [a,b,c,xmin,xmax,n] of [[1,0,-1,-1,1,2],[1,0,0,0,1,1],[1,-2,1,-2,4,1],[.1,.6,.9,-5,1,1],
 [1,0,1,-2,2,0],[1,0,-1,0,2,1],[1,0,-1,2,3,0],[1,0,-1,-3,-2,0],[1,0,-.00001,-3,3,2],
 [1,.01,0,-3,3,2],[1,2,1.0000000000000002,-4,1,0],[1,-2,.9999999999999999,-3,3,2],
 [-1,0,4,-2,2,2],[1,0,-1,1,2,1],[1,0,-1,-2,-1,1],[1,0,-1,-.5,.5,0]]){
 const data=quadratic({...Q,a,b,c,xmin,xmax});
 const line=data.checks[2];assert.equal(line.includes("没有零点")?0:line.includes("二重")?1:line.split("零点为 ")[1].split("、").length,n);
}
for(const [a,c] of [[3,-0.7],[-3,0.7]])for(const [xmin,xmax] of [[0,0.4],[-0.4,0]]){
 const data=quadratic({...Q,a,b:0,c,xmin,xmax});
 assert.match(data.svg,/>V<\/text>/);
 assert.doesNotMatch(data.warning,/点过近/);
}
let seed=5403;
const rand=n=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed%n};
for(let i=0;i<500;i++){
 const ab=3+rand(11),ac=3+rand(11),bc=Math.max(3,Math.abs(ab-ac)+1+rand(2*Math.min(ab,ac)-1));
 triangle({...T,ab,ac,bc,altitude:i%2===0,incircle:i%3!==0});
 const a=(rand(2)?1:-1)*(1+rand(10))/2,b=rand(19)-9,c=rand(31)-15;
 const xmin=-2-rand(9),xmax=2+rand(9);
 quadratic({...Q,a,b,c,xmin,xmax,vertex:true,roots:true});
}
console.log("PASS",checked,"render checks plus strict validation.");
