"use strict";
// Compare only literal numeric conditions. A match here never certifies the rest of a request.
function figureComparison(request,p){
  const s=request.replace(/[！-～]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xfee0)).replace(/[−–]/g,"-").toUpperCase();
  const notes=[],patch={};
  // An instruction can revise an earlier sentence. Neither the order of the
  // numbers nor their grammatical role is safe to guess in a revision.
  if(/改|换成|换为|替换|调整|变为|变成|原来|原先|先前|而是|不是|不再|增至|减至|缩短|延长|加长|比|扩大|增加到|减小到|→|=>/.test(s))return {notes,patch};
  if(p.kind==="quadratic"){
    // A range for y (or a display window) is not a domain for x.
    if(/值域|函数值|纵轴|纵坐标|Y\s*(?:的\s*)?(?:轴|∈|范围|取值|坐标|[在为是]\s*(?:区间)?\s*\[)|F\s*\(X\)\s*∈|视窗|视野|显示范围/.test(s))
      return {notes,patch};
    const intervals=[...s.matchAll(/\[\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*,\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*\]/g)];
    if(intervals.length===1){
      const [,a,b]=intervals[0],x=Number(a),y=Number(b);
      if(Number.isFinite(x)&&Number.isFinite(y)&&(x!==p.xmin||y!==p.xmax)){
        notes.push("文字中读到区间 ["+x+", "+y+"]，AI 给出 ["+p.xmin+", "+p.xmax+"].");
        patch.xmin=x;patch.xmax=y;
      }
    }
  }else{
    const found=new Map([["ab",new Set()],["ac",new Set()],["bc",new Set()]]);
    const side="(AB|AC|BC|BA|CA|CB)";
    // In “AB、AC 为 5、6”, the first number is not the length of AC.
    // Only treat a named pair as equal when that equality is explicit.
    if(new RegExp("(?<![A-Z])"+side+"\\s*(?:和|与|、|,)\\s*"+side+"(?!\\s*(?:均|都))").test(s))return {notes,patch};
    const length=String.raw`(?:的?长度?(?:为|是)?|等于|为|是|=)`;
    // Do not compare a numerator, radical coefficient, algebraic expression or unit conversion as a length.
    const value=String.raw`([+-]?(?:\d+(?:\.\d+)?|\.\d+))(?=\s*(?:[,、;](?!\s*[-+.\d])|[。!?)\n]|[.](?![0-9])|$|作|画|的三角形))`;
    const one=new RegExp("(?<![A-Z])"+side+"\\s*"+length+"\\s*"+value,"g");
    const two=new RegExp("(?<![A-Z])"+side+"\\s*(和|与|、|,|=)\\s*"+side+"\\s*(都|均)?"+length+"\\s*"+value,"g");
    function add(id,n){
      const key=[...id.toLowerCase()].sort().join("");
      if(Number.isFinite(Number(n)))found.get(key).add(Number(n));
    }
    for(const [,id,n] of s.matchAll(one)) add(id,n);
    for(const [,u,join,v,both,n] of s.matchAll(two)){
      if(join==="="||both){add(u,n);add(v,n)}
    }
    for(const [id,values] of found){
      if(values.size!==1||values.has(p[id]))continue;
      const [n]=values;
      patch[id]=n;notes.push(id.toUpperCase()+" 从文字中读到 "+n+"，AI 给出 "+p[id]+".");
    }
  }
  return {notes,patch};
}
