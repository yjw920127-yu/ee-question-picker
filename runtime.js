"use strict";
function createEERuntime(){
  let worker, seq=0;
  const inflight=new Map();
  function failed(message="本地 EE 组件已停止，请移除题库并重新打开文件.") {
    worker?.terminate();
    worker=null;
    for (const item of inflight.values()) item.reject(Error(message));
    inflight.clear();
  }
  async function run(request,data) {
    const ticket=++seq, transfers=[];
    let runtimeBytes;
    if (!worker) {
      runtimeBytes=decodeBytes($("ee-runtime").textContent);
      transfers.push(runtimeBytes.buffer);
      const url=URL.createObjectURL(new Blob([packedWorkerScript],{type:"text/javascript"}));
      try { worker=new Worker(url); } finally { URL.revokeObjectURL(url); }
      worker.onerror=()=>failed();
      worker.onmessage=({data:result})=>{
        if (result.fatal) {failed(result.error);return;}
        const job=inflight.get(result.ticket);
        inflight.delete(result.ticket);
        if (job) result.ok?job.resolve(result.value):job.reject(Error(result.error));
      };
    }
    if (data) transfers.push(data.buffer);
    return new Promise((resolve,reject)=>{
      inflight.set(ticket,{resolve,reject});
      try { worker.postMessage({request,ticket,runtimeBytes,data},transfers); }
      catch(e) {
        inflight.delete(ticket);
        // Only the first message carries the runtime. Retry with a fresh worker.
        if (runtimeBytes) failed();
        reject(e);
      }
    });
  }
  return {run,close:()=>failed("已结束自检.")};
}
const eeRuntime=createEERuntime();
