"use strict";
// Web Worker. The module factory, WASM, stdlib and EE library all come from
// the local build inputs. No FileSystemHandle, API key or network bridge.
let runtime;
async function unpack(bytes) {
  const files = fflate.unzipSync(bytes);
  const urls = [];
  const load = file => {
    const url = URL.createObjectURL(new Blob([files[file]], {type:"text/javascript"}));
    urls.push(url);
    return import(url);
  };
  const virtualBase = "https://offline.invalid/";
  self.fetch = async function(input) {
    const name = String(input.url || input);
    if (name === virtualBase+"pyodide.asm.wasm")
      return new Response(files["pyodide.asm.wasm"], {headers:{"Content-Type":"application/wasm"}});
    if (name === virtualBase+"python_stdlib.zip") return new Response(files["python_stdlib.zip"]);
    throw Error("Offline resource missing");
  };
  try {
    const {loadPyodide} = await load("pyodide.mjs");
    const createPyodideModule = (await load("pyodide.asm.mjs")).default;
    const py = await loadPyodide({
      indexURL:virtualBase, lockFileContents:JSON.parse(fflate.strFromU8(files["pyodide-lock.json"])),
      createPyodideModule, fullStdLib:false, stdout:()=>{}, stderr:()=>{},
    });
    self.fetch = async () => { throw Error("Offline worker"); };
    py.unpackArchive(files["ee.zip"],"zip",{extractDir:"/ee"});
    py.runPython("import sys\nsys.path.insert(0, '/ee/lib')\nfrom bridge import dispatch");
    const dispatch = py.globals.get("dispatch");
    return {py, dispatch};
  } finally {
    for (const url of urls) URL.revokeObjectURL(url);
  }
}
const pathFor = id => {
  if (!Number.isSafeInteger(id) || id < 0) throw Error("Bad file");
  return "/bank-" + id + ".qdb";
};
self.onmessage = async ({data:{ticket, request, runtimeBytes, data}}) => {
  let ready = false;
  try {
    if (!runtime) runtime = unpack(runtimeBytes);
    const {py,dispatch} = await runtime;
    ready = true;
    if (request.kind === "drop") {
      for (const id of request.ids) {
        const path = pathFor(id);
        if (py.FS.analyzePath(path).exists) py.FS.unlink(path);
      }
      return self.postMessage({ticket,ok:true});
    }
    if (request.kind === "attach") {
      // The main thread verified the whole file against the saved index.
      py.FS.writeFile(pathFor(request.bank), data);
      return self.postMessage({ticket,ok:true});
    }
    if (request.kind === "inspect-wsd") {
      request.path = pathFor(request.bank)+".wsd";
      try {
        py.FS.writeFile(request.path, data);
        const result = JSON.parse(dispatch(JSON.stringify(request)));
        return self.postMessage({ticket,...result});
      } finally {
        if (py.FS.analyzePath(request.path).exists) py.FS.unlink(request.path);
      }
    }
    if (["catalogue","questions","load-wsd"].includes(request.kind)) {
      request.path = pathFor(request.bank);
      if (data) py.FS.writeFile(request.path, data);
    }
    const result = JSON.parse(dispatch(JSON.stringify(request)));
    if (!result.ok && (data || request.kind === "load-wsd") && py.FS.analyzePath(request.path).exists)
      py.FS.unlink(request.path);
    self.postMessage({ticket,...result});
  } catch {
    self.postMessage({ticket,ok:false,fatal:!ready,error:ready ?
      "读取或回送失败，请检查来源题库." :
      "本地 EE 组件未能启动，请用新版 Chrome 或 Edge 打开完整的 HTML."});
  }
};
