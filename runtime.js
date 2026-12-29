"use strict";
const eeRuntime = (() => {
  let worker, seq=0;
  const inflight=new Map();
  function failed() {
    worker?.terminate();
    worker=null;
    for (const item of inflight.values()) item.reject(Error("本地 EE 组件已停止，请移除题库并重新打开文件."));
    inflight.clear();
  }
  async function run(request,data) {
    const ticket=++seq, transfers=[];
    let runtimeBytes;
    if (!worker) {
      const url=URL.createObjectURL(new Blob([packedWorkerScript],{type:"text/javascript"}));
      try { worker=new Worker(url); } finally { URL.revokeObjectURL(url); }
      worker.onerror=failed;
      worker.onmessage=({data:result})=>{
        const job=inflight.get(result.ticket);
        inflight.delete(result.ticket);
        if (job) result.ok?job.resolve(result.value):job.reject(Error(result.error));
      };
      runtimeBytes=decodeBytes($("ee-runtime").textContent);
      transfers.push(runtimeBytes.buffer);
    }
    if (data) transfers.push(data.buffer);
    return new Promise((resolve,reject)=>{
      inflight.set(ticket,{resolve,reject});
      try { worker.postMessage({request,ticket,runtimeBytes,data},transfers); }
      catch(e) { inflight.delete(ticket); reject(e); }
    });
  }
  return {run};
})();
