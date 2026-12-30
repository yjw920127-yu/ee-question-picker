"use strict";
// Use a separate, short-lived worker. Even an interrupted check cannot replace
// an open chapter, modify teacher preferences or consume a pending handout.
function setupSelfCheck(){
  const start=$("self-test"),output=$("self-result");
  start.onclick=async()=>{
    if(start.disabled)return;
    start.disabled=true;output.classList.remove("error");
    const runtime=createEERuntime();
    let timer;
    const timeout=new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error("等待超过 90 秒")),90000);
    });
    const check=async()=>{
      output.textContent="正在读取 6 道自编示例…";
      const rows=await runtime.run({kind:"catalogue",bank:1},decodeBytes(practiceData));
      if(rows.length!==6||rows.some((r,i)=>r.revision!==practiceRows[i].revision))
        throw Error("示例数据不完整");
      output.textContent="正在核对换序后的题目与答案…";
      const selected=[rows[4],rows[0]];
      const bank=await runtime.run({kind:"transfer",title:"离线检查",
        rows:selected.map(({id,revision})=>({bank:1,id,revision}))});
      const read=await runtime.run({kind:"catalogue",bank:2},decodeBytes(bank.file));
      if(read.length!==2||read.some((r,i)=>!r.hasAnswer||r.revision!==selected[i].revision))
        throw Error("题目、顺序或答案未通过核对");
      output.textContent="正在核对 WSD 原生图元…";
      for(const drawing of [
        {kind:"triangle",ab:5,ac:5,bc:6,altitude:true,incircle:true},
        {kind:"quadratic",a:1,b:-2,c:-3,xmin:-2,xmax:4,vertex:true,roots:true}
      ]){
        const {objects}=EEDraw.render(drawing);
        const result=await runtime.run({kind:"figure",objects});
        if(!result.file||!result.count||result.count!==objects.length)throw Error("配图未通过核对");
      }
    };
    try{
      await Promise.race([check(),timeout]);
      output.textContent="自检通过. 已读取 6 道示例，核对 2 道换序题及答案，回读 2 份原生配图. 实际下载和 EE 排版仍需自行检查.";
    }catch(e){
      output.classList.add("error");
      output.textContent="未完成自检. "+e.message+" 请检查解压后的网页是否完整，或用新版 Chrome、Edge 重试.";
    }finally{
      clearTimeout(timer);runtime.close();start.disabled=false;
    }
  };
}
