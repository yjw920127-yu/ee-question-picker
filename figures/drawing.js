"use strict";
// Pure geometry. No DOM access, resources, user-supplied text, or executable SVG.
const EEDraw=(()=>{
  const width=900,height=600;
  const abs=Math.abs,min=Math.min,max=Math.max;
  const fail=message=>{throw new Error(message)};
  const fields={
    triangle:{numbers:["ab","ac","bc"],flags:["altitude","incircle"]},
    quadratic:{numbers:["a","b","c","xmin","xmax"],flags:["vertex","roots"]}
  };
  function input(raw) {
    if (!raw||typeof raw!=="object"||Array.isArray(raw)) fail("请提供一组完整的作图参数.");
    const proto=Object.getPrototypeOf(raw);
    if (proto!==null&&Object.getPrototypeOf(proto)!==null) fail("作图参数须为普通对象.");
    const props=Object.getOwnPropertyDescriptors(raw);
    const kind=Object.hasOwn(props,"kind")?props.kind.value:null;
    if (kind!=="triangle"&&kind!=="quadratic") fail("只支持三角形或二次函数.");
    const {numbers,flags}=fields[kind],keys=["kind",...numbers,...flags];
    if (Reflect.ownKeys(props).length!==keys.length||keys.some(k=>!Object.hasOwn(props,k)||!Object.hasOwn(props[k],"value")))
      fail("参数缺失或有多余字段，请核对作图参数.");
    const p={kind};
    for (const key of numbers) {
      const v=props[key].value;
      if (!Number.isFinite(v)) fail("长度、系数和区间端点须为有限数值，不能用文字代替.");
      p[key]=v===0?0:v;
    }
    for (const key of flags) {
      const v=props[key].value;
      if (typeof v!=="boolean") fail("标注开关须为 true 或 false.");
      p[key]=v;
    }
    return p;
  }

  // Use integer arithmetic on the decimal input for signs at endpoints and at the
  // vertex. For example, 0.1 x² + 0.6 x + 0.9 has one double root, not two.
  function decimalScale(values) {
    const parts=values.map(v=>{
      const [m,e]=String(v).split("e");
      return [BigInt(m.replace(".","")),Number(e||0)-(m.split(".")[1]||"").length];
    });
    const power=min(0,...parts.map(p=>p[1]));
    const valuesInt=parts.map(([m,e])=>m*10n**BigInt(e-power));
    const unit=10n**BigInt(-power);
    const number=(integer,order)=>{
      const n=Number(String(integer)+"e"+String(power*order));
      if (!Number.isFinite(n)||(integer!==0n&&n===0)) fail("数值精度超出当前作图范围，请简化小数.");
      return n;
    };
    return {valuesInt,unit,number};
  }
  function triangleData(p) {
    const {ab,ac,bc}=p;
    if ([ab,ac,bc].some(n=>n<0.001||n>10000)) fail("每条边的长度须在 0.001 到 10000 之间.");
    const [u,v,w]=[ab,ac,bc].sort((a,b)=>b-a);
    if (w<=u-v) fail("任意两边之和必须大于第三边，不能退化成线段.");
    const [AB,AC,BC]=decimalScale([ab,ac,bc]).valuesInt;
    const numerator=AB*AB-AC*AC+BC*BC;
    const onB=numerator===0n,onC=numerator===2n*BC*BC;
    const x=onB?0:onC?bc:(bc+(ab-ac)*(ab+ac)/bc)/2;
    const h=Math.sqrt((u+(v+w))*(w-(u-v))*(w+(u-v))*(u+(v-w)))/(2*bc);
    const perimeter=ab+ac+bc,r=bc*h/perimeter,ix=(ab+bc-ac)/2;
    const left=min(0,x),right=max(x,bc),k=min(750/(right-left),452/h);
    if (!(k*h>=76&&k*w>=72)||p.incircle&&r*k<25)
      fail("三角形过扁或边长相差过大，当前画幅无法清楚区分各点，请调整边长.");
    const foot=onB?"B":onC?"C":numerator<0n?"left":numerator>2n*BC*BC?"right":"inside";
    return {x,h,r,ix,k,left,right,foot};
  }
  function quadraticData(p) {
    const {a,b,c,xmin,xmax}=p;
    if (abs(a)<0.001||abs(a)>1000) fail("二次项系数 a 的绝对值须在 0.001 到 1000 之间.");
    if (abs(b)>10000||abs(c)>10000) fail("系数 b 和 c 的绝对值不能超过 10000.");
    if (xmin< -100||xmax>100||xmin>=xmax) fail("横坐标须在 −100 到 100 之间，左端点必须小于右端点.");
    const {valuesInt:[A,B,C,L,R],unit,number}=decimalScale([a,b,c,xmin,xmax]);
    if ((R-L)*100n<unit) fail("闭区间的长度至少为 0.01.");
    const d=B*B-4n*A*C,sign=A>0n?1n:-1n;
    function edge(t) {
      const y=(A*t+B*unit)*t+C*unit*unit;
      // Regions 0, 1, 2, 3, 4 are before, on, between, on, after the two roots.
      const side=sign*(2n*A*t+B*unit),s=sign*y;
      const region=s<0n?2:side<0n?(s===0n?1:0):(s===0n?3:4);
      return {side,region,y:number(y,3)};
    }
    const l=edge(L),r=edge(R),delta=number(d,2);
    const vx=l.side===0n?xmin:r.side===0n?xmax:-b/(2*a);
    // The endpoint and vertex are one point when the derivative vanishes there.
    const vy=l.side===0n?l.y:r.side===0n?r.y:-delta/(4*a);
    const hasVertex=l.side<=0n&&r.side>=0n,zeros=[];
    if (d===0n&&hasVertex) zeros.push(vx);
    if (d>0n) {
      // Stable even when one root is very close to zero.
      const q=-0.5*(b+(b<0?-1:1)*Math.sqrt(delta));
      const pair=[q/a,c/q].sort((x,y)=>x-y);
      for (const [i,x] of pair.entries()) {
        const pos=1+2*i;
        if (l.region<=pos&&pos<=r.region) zeros.push(l.region===pos?xmin:r.region===pos?xmax:x);
      }
    }
    const low=min(l.y,r.y,hasVertex?vy:l.y),high=max(l.y,r.y,hasVertex?vy:r.y);
    const sx=680/(max(0,xmax)-min(0,xmin)),sy=414/(max(0,high)-min(0,low));
    const spanX=(xmax-xmin)*sx,spanY=(high-low)*sy;
    if (!(Number.isFinite(sy)&&spanX>=50&&spanY>=7))
      fail("曲线和原点相距过远，在同一幅图上难以辨认，请扩大区间或调整系数.");
    return {l:l.y,r:r.y,vx,vy,hasVertex,zeros,delta,low,high,sx,sy,spanX,spanY};
  }
  function geometry(raw) {
    const p=input(raw);
    return {p,g:p.kind==="triangle"?triangleData(p):quadraticData(p)};
  }
  const validate=raw=>geometry(raw).p;

  // Only finite, normalized JS numbers and internal literal labels reach the SVG.
  const coord=x=>String(Number(x.toFixed(5)));
  const pair=(x,y)=>coord(x)+" "+coord(y);
  const concise=x=>String(Number(x.toPrecision(9)));
  const display=x=>concise(x).replace(/-/g,"−");
  const xy=(x,y)=>"("+display(x)+", "+display(y)+")";
  function rounding(checks,values) {
    if (values.some(v=>Number(concise(v))!==v)) checks.push("核对数值按 9 位有效数字显示.");
  }
  const ink="#111111";
  function paper() {
    const objects=[];
    const parts=['<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600" viewBox="0 0 900 600">',
      '<rect width="900" height="600" fill="white"/>',
      '<g stroke="'+ink+'" fill="none" stroke-linecap="round" stroke-linejoin="round">'];
    function path(role,d,w=3,dashed=false,fill=false) {
      parts.push('<path data-part="'+role+'" d="'+d+'" stroke-width="'+w+'"'+
        (dashed?' stroke-dasharray="10 8"':'')+(fill?' fill="'+ink+'"':'')+'/>');
    }
    // Keep the numeric primitives, never reparse SVG or a free-form AI reply.
    const stroke=(x,y,X,Y,w=3,dashed=false)=>objects.push(["line",x,y,X,Y,w,dashed]);
    function line(role,x,y,X,Y,w,dashed){
      stroke(x,y,X,Y,w,dashed);
      path(role,"M "+pair(x,y)+" L "+pair(X,Y),w,dashed);
    }
    function parabola(pieces){
      const [x,y]=pieces[0],points=[x,y];
      let d="M "+pair(x,y),u=x,v=y;
      for(const [cx,cy,X,Y] of pieces.slice(1)){
        d+=" Q "+pair(cx,cy)+" "+pair(X,Y);
        // Elevate each quadratic to an identical cubic for EE's Bezier tool.
        points.push((u+2*cx)/3,(v+2*cy)/3,(X+2*cx)/3,(Y+2*cy)/3,X,Y);
        u=X;v=Y;
      }
      objects.push(["curve",...points]);path("parabola",d,3.9);
    }
    function circle(role,x,y,r,filled=false) {
      objects.push([filled?"point":"circle",x,y,r]);
      parts.push('<circle data-part="'+role+'" cx="'+coord(x)+'" cy="'+coord(y)+'" r="'+coord(r)+'" '+
        (filled?'fill="'+ink+'" stroke="none"':'stroke-width="3"')+'/>');
    }
    function text(label,x,y,size=32,italic=true) {
      objects.push(["label",x,y,label,italic]);
      const halo=italic?'stroke="none"':'stroke="white" stroke-width="6" paint-order="stroke"';
      parts.push('<text x="'+coord(x)+'" y="'+coord(y+size*0.32)+'" text-anchor="middle" '+halo+' fill="'+ink+
        '" font-family="Times New Roman, STIX Two Text, serif" font-size="'+size+'"'+(italic?' font-style="italic"':'')+'>'+label+'</text>');
    }
    const finish=(checks,ee,warning="")=>({objects,svg:parts.join("")+"</g></svg>",width,height,checks,ee,warning});
    return {path,line,stroke,parabola,circle,text,finish};
  }

  function triangle(p,g) {
    const {ab,ac,bc,altitude,incircle}=p,{x,h,r,ix,k,left,right,foot}=g;
    const s=paper(),X=t=>450+(t-(left+right)/2)*k;
    const top=300-h*k/2,base=300+h*k/2,ax=X(x),bx=X(0),cx=X(bc),iX=X(ix),iY=base-r*k;
    const atVertex=foot==="B"||foot==="C",outside=foot==="left"||foot==="right";
    const checks=["三边 AB = "+ab+"，AC = "+ac+"，BC = "+bc+".",
      "取 B(0, 0)、C"+xy(bc,0)+"，上方交点 A"+xy(x,h)+"."];
    const ee=["画水平线段 BC，长 "+bc+". 以 B、C 为圆心，分别以 "+ab+"、"+ac+" 为半径作圆，取上方交点 A，连接 AB、AC."];
    if (altitude) {
      if (outside) s.line("extension",ax,base,foot==="left"?bx:cx,base,2.5,true);
      if (!atVertex) s.line("altitude",ax,top,ax,base,2.5,true);
      checks.push("AD ⟂ BC，AD = "+display(h)+"，"+(atVertex?"D 与 "+foot+" 重合":outside?
        "D 在 BC 过 "+(foot==="left"?"B":"C")+" 的延长线上":"D 在线段 BC 内")+".");
      ee.push(atVertex?"垂足 D 与 "+foot+" 重合，标出直角.":(outside?"延长 BC. ":"")+"过 A 作 BC 的垂线，垂足记作 D，标出直角.");
    }
    if (incircle) {
      s.circle("incircle",iX,iY,r*k);
      checks.push("内心 I"+xy(ix,r)+"，到三边的距离均为 "+display(r)+".");
      ee.push("取两个内角的平分线交点 I，作与三边相切的圆.");
    }
    s.stroke(ax,top,bx,base,3.7);s.stroke(bx,base,cx,base,3.7);s.stroke(cx,base,ax,top,3.7);
    s.path("triangle","M "+pair(ax,top)+" L "+pair(bx,base)+" L "+pair(cx,base)+" Z",3.7);
    if (altitude) {
      const direction=x<=bc/2?1:-1,side=min(19,h*k*0.115,bc*k*0.14);
      s.stroke(ax,base-side,ax+direction*side,base-side,2.5);
      s.stroke(ax+direction*side,base-side,ax+direction*side,base,2.5);
      s.path("right-angle","M "+pair(ax,base-side)+" H "+coord(ax+direction*side)+" V "+coord(base),2.5);
    }
    for(const [u,v] of [[ax,top],[bx,base],[cx,base]])s.circle("corner",u,v,4.6,true);
    if(altitude&&!atVertex)s.circle("foot",ax,base,4.5,true);
    s.text("A",ax,top-30,36);
    // Keep the two labels on opposite sides when a foot lies near an endpoint.
    const nearB=altitude&&!atVertex&&abs(ax-bx)<48;
    const nearC=altitude&&!atVertex&&abs(ax-cx)<48;
    const labelB=altitude&&foot==="B"?"B(D)":"B",labelC=altitude&&foot==="C"?"C(D)":"C";
    s.text(labelB,bx+(nearB&&ax<bx?22:-17),base+31,34);
    s.text(labelC,cx+(nearC&&ax>cx?-22:17),base+31,34);
    if (altitude&&!atVertex) {
      const shift=nearB?(ax<bx?-21:21):nearC?(ax>cx?21:-21):0;
      s.text("D",ax+shift,base+31,34);
    }
    if (incircle) {
      const radius=r*k,dir=altitude&&iX<ax-0.001?-1:1;
      s.circle("incenter",iX,iY,4.7,true);
      s.text("I",iX+dir*min(22,radius*0.48),iY,min(32,Math.floor(radius*0.78)));
    }
    rounding(checks,[x,h,...(incircle?[ix,r]:[])]);
    const notes=[];
    if (altitude&&outside) notes.push("垂足在底边的延长线上，虚线表示辅助线.");
    if (altitude&&!atVertex&&min(abs(ax-bx),abs(ax-cx))<12) notes.push("垂足与底边端点很近，图中可能难以区分.");
    return s.finish(checks,ee.join("\n"),notes.join(" "));
  }

  function equation({a,b,c}) {
    let out="";
    for (const [v,variable] of [[a,"x^2"],[b,"x"],[c,""]]) {
      if (!v) continue;
      const sign=v<0?"-":out?"+":"";
      out+=sign+(variable&&abs(v)===1?"":String(abs(v))+(variable?"*":""))+variable;
    }
    return "y="+out;
  }
  function ticks(origin,scale,from,to,spacing) {
    const unit=spacing/abs(scale),power=10**Math.floor(Math.log10(unit));
    const step=[1,2,2.5,5,10].find(s=>s*power>=unit)*power;
    const a=(from-origin)/scale,b=(to-origin)/scale,positions=[];
    for (let i=Math.ceil(min(a,b)/step);i<=Math.floor(max(a,b)/step);i++) {
      if (i!==0) positions.push([origin+i*step*scale,display(i*step)]);
    }
    return positions;
  }
  function quadratic(p,g) {
    const {a,b,xmin,xmax,vertex,roots}=p,{l,r,vx,vy,sx,sy,high,delta,zeros,hasVertex}=g;
    const s=paper(),warnings=[],ee=equation(p);
    const ox=110-min(0,xmin)*sx,oy=88+max(0,high)*sy;
    const X=t=>ox+t*sx,Y=t=>oy-t*sy;
    const x1=X(xmin),x2=X(xmax),y1=Y(l),y2=Y(r),tx=X(vx),ty=Y(vy);
    const checks=[
      "闭区间 ["+xmin+", "+xmax+"]，两个端点 "+xy(xmin,l)+"、"+xy(xmax,r)+" 均取到.",
      "顶点 "+xy(vx,vy)+(hasVertex?" 在区间内.":" 在区间外，图中不标出."),
      "判别式 Δ = "+display(delta)+"，"+(zeros.length?
        (delta===0?"区间内有一个二重零点 ":"区间内的零点为 ")+zeros.map(display).join("、")+".":"区间内没有零点.")
    ];
    if (g.spanX<150||g.spanY<60) warnings.push("曲线相对坐标范围较窄，可调整区间查看细节.");
    if (vertex&&hasVertex&&abs(tx-ox)>34&&abs(ty-oy)>34){
      s.stroke(ox,ty,tx,ty,1.8,true);s.stroke(tx,ty,tx,oy,1.8,true);
      s.path("projection","M "+pair(ox,ty)+" H "+coord(tx)+" V "+coord(oy),1.8,true);
    }
    s.line("x-axis",44,oy,854,oy,2.5);
    s.line("y-axis",ox,563,ox,31,2.5);
    for(const sign of [-1,1]){
      s.stroke(857,oy,839,oy+sign*6,2.5);s.stroke(ox,28,ox+sign*6,46,2.5);
    }
    s.path("x-arrow","M "+pair(857,oy)+" l -18 -6 4 6 -4 6 Z",1.2,false,true);
    s.path("y-arrow","M "+pair(ox,28)+" l -6 18 6 -4 6 4 Z",1.2,false,true);
    const xt=ticks(ox,sx,72,822,68),yt=ticks(oy,-sy,63,544,52);
    for (const [x] of xt) s.line("x-tick",x,oy,x,oy-8,2.2);
    for (const [y] of yt) s.line("y-tick",ox,y,ox+8,y,2.2);

    // A quadratic Bézier is exact. Split at the vertex when it is interior so
    // both control points stay in the plot, including for steep parabolas.
    const pieces=[[x1,y1]];
    if (hasVertex&&xmin<vx&&vx<xmax) {
      pieces.push([(x1+tx)/2,ty,tx,ty],[(tx+x2)/2,ty,x2,y2]);
    } else {
      const cy=Y(l+(2*a*xmin+b)*(xmax-xmin)/2);
      pieces.push([(x1+x2)/2,cy,x2,y2]);
    }
    s.parabola(pieces);

    // Label boxes reserve whitespace around the axes, the curve, the point
    // markers and already placed labels. Only internal names and ticks are used.
    const boxes=[],points=[];
    const box=(x,y,w,h)=>({l:x-w/2,r:x+w/2,t:y-h/2,b:y+h/2});
    function possible(z) {
      if (z.l<8||z.r>width-8||z.t<7||z.b>height-7) return false;
      if (z.l<ox+3&&z.r>ox-3||z.t<oy+3&&z.b>oy-3) return false;
      if (boxes.some(o=>o.l<z.r&&o.r>z.l&&o.t<z.b&&o.b>z.t)) return false;
      const start=max(x1,z.l-5),end=min(x2,z.r+5);
      if (start>end) return true;
      const value=x=>{const t=(x-ox)/sx;return Y((a*t+b)*t+p.c)};
      const ordinates=[value(start),value(end)];
      if (start<=tx&&tx<=end) ordinates.push(ty);
      return min(...ordinates)>z.b+5||max(...ordinates)<z.t-5;
    }
    function put(label,size,italic,positions,required=false) {
      const w=size*(italic?0.81:label.length*0.54)+5,h=size*0.91+5;
      const pos=positions.find(([x,y])=>possible(box(x,y,w,h)))||(required&&positions[0]);
      if (!pos) return false;
      boxes.push(box(...pos,w,h));s.text(label,...pos,size,italic);return true;
    }
    function mark(role,x,y) {
      const close=points.find(pt=>Math.hypot(x-pt.x,y-pt.y)<10);
      if (close) {
        if (x===close.x&&y===close.y) return true;
        compressed=true;return false;
      }
      points.push({x,y});boxes.push(box(x,y,16,16));s.circle(role,x,y,5.7,true);
      return true;
    }
    let compressed=false;
    mark("endpoint",x1,y1);mark("endpoint",x2,y2);
    const showVertex=vertex&&hasVertex&&mark("vertex",tx,ty);
    const markedRoots=roots?zeros.filter(t=>mark("root",X(t),oy)):[];
    s.text("x",871,oy-21,34);s.text("y",ox+22,27,34);
    boxes.push(box(871,oy-21,35,35),box(ox+22,27,35,35));
    put("O",29,true,[[-23,27],[23,27],[-23,-27],[26,-27],[-38,27],[38,27]].map(([dx,dy])=>[ox+dx,oy+dy]),true);
    const namePoint=(name,x,y,dir)=>{
      if (x===ox&&y===oy) return; // O already denotes this exact point.
      const options=[[0,29],[24,27],[-24,27],[30,0],[-30,0],[23,-28],[-23,-28],[0,-31]];
      if (!put(name,29,true,options.map(([dx,dy])=>[x+dx,y+dir*dy]))) compressed=true;
    };
    if (showVertex) namePoint("V",tx,ty,a>0?1:-1);
    if (!(showVertex&&delta===0)) {
      markedRoots.filter(v=>v!==0).forEach((v,i)=>namePoint(i===0?"P":"Q",X(v),oy,a>0?-1:1));
    }
    for (const [x,n] of xt) {
      const places=[[x,oy+26],[x,oy-28]];
      // At an axis crossing, print the tick in the open quadrant near the dot.
      if (zeros.some(t=>abs(x-X(t))<1)) {
        const away=x<tx?-1:1,shift=11+7*n.length;
        places.push([x+away*shift,oy+(a>0?27:-27)],[x-away*shift,oy+(a>0?-27:27)]);
      }
      put(n,25,false,places);
    }
    for (const [y,n] of yt) {
      const dx=16+7*n.length;
      put(n,25,false,[[ox-dx,y],[ox+dx+6,y]]);
    }
    if (compressed) warnings.push("部分点过近，图上简化了标记，请以核对数值为准.");
    if (vertex&&hasVertex&&vx===0&&vy===0||roots&&zeros.includes(0))
      checks.push("与原点重合的点统一标作 O.");
    rounding(checks,[l,r,vx,vy,delta,...zeros]);
    return s.finish(checks,ee,warnings.join(" "));
  }
  function render(raw) {
    const {p,g}=geometry(raw);
    return p.kind==="triangle"?triangle(p,g):quadratic(p,g);
  }
  return Object.freeze({validate,render});
})();
