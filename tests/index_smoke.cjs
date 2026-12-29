"use strict";
// node tests/index_smoke.cjs EE-Picker.html
// Only the public exercise set is used. No account, server or real folder is needed.
const assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {execFileSync}=require("node:child_process"),{pathToFileURL}=require("node:url");
const {chromium}=require("playwright");
const sample=path.join(__dirname,"../examples/practice.qdb");
const python=process.env.PYTHON||(process.platform==="win32"?"python":"python3");
const tag="期末试讲",placeholder="offline-placeholder-no-account";
const read=(code,...args)=>execFileSync(python,["-B","-c",code,sample,...args],{encoding:"utf8"});

// Work on private in-memory copies. Retain all native theme/answer bytes and disjoint IDs.
function chapters() {
  const data=JSON.parse(read(`
import base64, json, sqlite3, sys, tempfile
from pathlib import Path
source = sqlite3.connect(Path(sys.argv[1]).as_uri() + "?mode=ro&immutable=1", uri=True)
files = []
for folder, title in [(2, "春季专题"), (3, "秋季专题")]:
    db = sqlite3.connect(":memory:")
    source.backup(db)
    db.execute("DELETE FROM db_directory WHERE (type=3 AND pid<>?) OR (type=2 AND id<>?)", (folder,folder))
    db.execute("DELETE FROM db_bank WHERE id NOT IN (SELECT iid FROM db_directory WHERE type=3)")
    db.execute("UPDATE db_directory SET title=? WHERE id=?", (title,folder))
    db.execute("UPDATE db_info SET name='only-in-original-bank'")
    db.commit()
    assert db.execute("SELECT COUNT(*) FROM db_bank").fetchone()[0] == 3
    if hasattr(db, "serialize"):
        raw = db.serialize()
    else:  # Python 3.10
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "chapter.qdb"
            db.execute("VACUUM INTO ?", (str(target),))
            raw = target.read_bytes()
    files.append(base64.b64encode(raw).decode("ascii"))
    db.close()
source.close()
print(json.dumps(files))
`));
  return data.map((raw,i)=>({name:["函数.qdb","向量.qdb"][i],mimeType:"application/octet-stream",buffer:Buffer.from(raw,"base64")}));
}
function checkExport(file) {
  // Compare native streams in EE directory order rather than trusting the on-screen basket.
  const order=JSON.parse(read(`
import json, sqlite3, sys
from pathlib import Path
def connect(filename):
    return sqlite3.connect(Path(filename).as_uri() + "?mode=ro&immutable=1", uri=True)
original, exported = map(connect, sys.argv[1:])
ids = {(theme,answer): n for n,theme,answer in original.execute("SELECT id,theme,answer FROM db_bank")}
assert exported.execute("PRAGMA quick_check").fetchone() == ("ok",)
assert exported.execute("SELECT COUNT(*) FROM db_bank").fetchone()[0] == 3
assert exported.execute("SELECT COUNT(*) FROM db_bank WHERE mark IS NOT NULL").fetchone()[0] == 0
rows = exported.execute("SELECT b.theme,b.answer FROM db_directory d JOIN db_bank b ON b.id=d.iid WHERE d.type=3 ORDER BY d.serial")
print(json.dumps([ids[tuple(row)] for row in rows]))
`,file));
  assert.deepEqual(order,[3,1,2]);
}

// The picker runs unchanged. Count both handle access and actual source reads across each reload.
function instrument({picker,uncloneable,deny}) {
  const reads=window.testReads={pickers:0,handles:[],bytes:[]};
  const bytes=File.prototype.arrayBuffer;
  File.prototype.arrayBuffer=function() {
    if (/\.qdb$/i.test(this.name)) reads.bytes.push(this.name);
    return bytes.call(this);
  };
  if (picker==="input") {
    Object.defineProperty(window,"showOpenFilePicker",{configurable:true,value:undefined});
  } else {
    const original=FileSystemFileHandle.prototype.getFile;
    FileSystemFileHandle.prototype.getFile=function() {
      reads.handles.push(this.name);return original.call(this);
    };
    const directory=async()=>(await navigator.storage.getDirectory()).getDirectoryHandle("QBank");
    window.showDirectoryPicker=async()=>{
      reads.pickers++;
      return directory();
    };
    window.showOpenFilePicker=async options=>{
      reads.pickers++;
      if (!options.multiple) throw Error("Multiple files must be selectable");
      const handles=[];
      for await (const dir of (await directory()).values()) {
        for await (const file of dir.values()) handles.push(file);
      }
      return handles.sort((a,b)=>b.name.localeCompare(a.name,"zh-CN"));
    };
    if (deny&&sessionStorage.getItem("revoke")) {
      window.deniedFiles=[];
      for (const method of ["queryPermission","requestPermission"]) {
        FileSystemFileHandle.prototype[method]=async function() {
          window.deniedFiles.push(this.name);return "denied";
        };
      }
    }
  }
  if (uncloneable) {
    // Some browsers grant read access but cannot store that permission across sessions.
    window.rejectedHandles=0;
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,key) {
      if (key==="personal-index"&&value.books.some(b=>b.folder instanceof FileSystemDirectoryHandle)) {
        window.rejectedHandles++;
        throw new DOMException("Test directory handle cannot be cloned","DataCloneError");
      }
      return put.apply(this,arguments);
    };
  }
  window.testStore=async key=>{
    const db=await new Promise((ok,fail)=>{
      const req=indexedDB.open("ee-picker.library.v1");
      req.onsuccess=()=>ok(req.result);req.onerror=()=>fail(req.error);
    });
    try {
      return await new Promise((ok,fail)=>{
        const req=db.transaction("index","readonly").objectStore("index").get(key);
        req.onsuccess=()=>ok(req.result);req.onerror=()=>fail(req.error);
      });
    } finally {db.close();}
  };
}
async function putChapters(p,files) {
  await p.evaluate(async inputs=>{
    const root=await navigator.storage.getDirectory();
    const folder=await root.getDirectoryHandle("QBank",{create:true});
    for (const [index,input] of inputs.entries()) {
      const dir=await folder.getDirectoryHandle(["甲册","乙册"][index],{create:true});
      const file=await dir.getFileHandle(input.name,{create:true}),writer=await file.createWritable();
      await writer.write(Uint8Array.from(atob(input.raw),c=>c.charCodeAt(0)));
      await writer.close();
    }
  },files.map(f=>({name:f.name,raw:f.buffer.toString("base64")})));
}
async function inspectIndex(p,handleKind) {
  const saved=await p.evaluate(async()=>{
    const data=await window.testStore("personal-index");
    if (!data) return null;
    const invalid=[];
    function check(v) {
      if (!v||typeof v!=="object") return;
      if (v instanceof FileSystemDirectoryHandle||v instanceof FileSystemFileHandle) return;
      if (!Array.isArray(v)&&Object.getPrototypeOf(v)!==Object.prototype) {invalid.push(v.constructor.name);return;}
      for (const [k,item] of Object.entries(v)) {
        if (/^(answer|solution|theme|images?|pictures?|blob|bytes|data|key|apiKey|authorization|token|password)$/i.test(k)) invalid.push(k);
        check(item);
      }
    }
    check(data);
    const books=data.books.map(b=>{
      const handle=b.folder;
      if (handle instanceof FileSystemFileHandle&&handle.name!==b.fileName) invalid.push("mismatched filename");
      return [b.fileName,b.rows.length,handle?.kind||null];
    });
    return {invalid,raw:JSON.stringify(data),books};
  });
  assert(saved,"missing personal index");
  assert.deepEqual(saved.invalid,[],"Unexpected binary object or private field in the index");
  assert.deepEqual(saved.books.sort(),[["函数.qdb",3,handleKind],["向量.qdb",3,handleKind]].sort());
  assert(!saved.raw.includes(placeholder));
  assert.doesNotMatch(saved.raw,/only-in-original-bank|SQLite format 3|U1FMaXRlIGZvcm1hdCAz|data:image|;base64|代入，得|由向量数量积的坐标表示/);
  assert(saved.raw.includes("单位向量")&&saved.raw.includes("取值范围")&&saved.raw.includes("春季专题"));
}

async function exercise(browser,html,files,{picker,uncloneable=false,deny=false}) {
  const opfs=picker!=="input",handleKind=opfs&&!uncloneable?picker:null;
  const automatic=!!handleKind&&!deny;
  const ctx=await browser.newContext({offline:true,acceptDownloads:true,serviceWorkers:"block",viewport:{width:1280,height:860}});
  const errors=[],confirmations=[];
  try {
    // Chrome denies OPFS on file:. For the native handle case, fulfil only this synthetic
    // navigation from the same built HTML. There is no server. The file picker case uses file:.
    const local="https://picker.test/app.html";
    await ctx.route(/^https?:/i,route=>{
      const r=route.request();
      if (opfs&&r.isNavigationRequest()&&r.url()===local) return route.fulfill({path:html,contentType:"text/html; charset=utf-8"});
      errors.push("Unexpected external request");return route.abort("blockedbyclient");
    });
    await ctx.addInitScript(instrument,{picker,uncloneable,deny});
    const p=await ctx.newPage();p.setDefaultTimeout(20000);
    p.on("websocket",()=>errors.push("Unexpected WebSocket"));
    p.on("pageerror",e=>errors.push(e.message));
    p.on("console",m=>{if(m.type()==="error")errors.push(m.text().slice(0,120));});
    p.on("dialog",async d=>{
      if (d.type()==="confirm") {confirmations.push(d.message());await d.accept();}
      else {errors.push("Unexpected dialog: "+d.type());await d.dismiss();}
    });
    const click=s=>p.locator(s).first().click(),reads=()=>p.evaluate(()=>window.testReads);
    const row=n=>p.locator("#results .result-card").filter({has:p.locator(".source small",{hasText:new RegExp("^#"+n+"$")})});
    const tags=n=>row(n).locator(".tags .pill").allTextContents();
    const example=async()=>{await p.waitForSelector("#results[aria-busy=false] .result-card");await p.waitForSelector("#example");};
    const waitRows=async ids=>p.waitForFunction(expected=>{
      const root=document.querySelector("#results[aria-busy=false]");
      const ids=[...root?.querySelectorAll(".result-card .source small")||[]].map(x=>Number(x.textContent.slice(1))).sort();
      return document.querySelector("#example").hidden&&!document.querySelector("#open").disabled&&ids.join()===expected.join();
    },ids);
    const select=async(selector,inputs)=>{
      const [chooser]=await Promise.all([p.waitForEvent("filechooser"),click(selector)]);
      await chooser.setFiles(inputs);
    };
    const search=async(query,ids)=>{await p.fill("#search",query);await waitRows(ids);};
    const all=[1,2,3,4,5,6],first=[1,2,3],cold={pickers:0,handles:[],bytes:[]};
    const checkCold=async()=>{
      assert.deepEqual(await reads(),cold,"Searching the index should never read a chapter");
      assert.equal(await p.locator(".result-card:not(.index-only), .result-card .solution").count(),0);
    };
    await p.goto(opfs?local:pathToFileURL(html).href);await example();
    if (opfs) await putChapters(p,files);
    else {
      assert.equal(await p.evaluate(()=>typeof window.showOpenFilePicker),"undefined");
      // A normal open remains transient, including after a page reload.
      await click("#open");assert(!await p.isChecked("#index-check"));
      await select("#files-path",files[0]);await waitRows(first);
      assert.equal(await p.evaluate(()=>window.testStore("personal-index")),undefined);
      await p.reload();await example();
    }
    // Make accidental persistence of the input value observable. Never press Send.
    await click("#ai-open");await click("#ai-settings");await p.fill("#ai-key",placeholder);
    await click("#ai-enable");await click("#ai-close");
    await click("#open");assert(!await p.isChecked("#index-check"));await p.check("#index-check");
    if (picker==="input") await select("#files-path",files);
    else await click(picker==="file"?"#files-path":"#folder-path");
    await waitRows(all);
    await p.waitForFunction(async()=>!!await window.testStore("personal-index"));
    await inspectIndex(p,handleKind);
    if (opfs) {
      const initial=await reads();
      assert.equal(initial.pickers,1);
      assert.deepEqual(initial.handles.sort(),files.map(f=>f.name).sort());
    }
    if (uncloneable) {
      assert.equal(await p.evaluate(()=>window.rejectedHandles),1);
      assert.match(await p.innerText("#load-box"),/重选文件/);
    }
    await row(2).locator(".edit-tags").click();await p.fill("#tag-text",tag);await click("#apply-tag");
    await row(2).locator(".tags .pill").filter({hasText:tag}).waitFor();
    await p.waitForFunction(async label=>(await window.testStore("marks"))?.includes(label),tag);
    if (deny) await p.evaluate(()=>sessionStorage.setItem("revoke","yes"));
    await p.reload();await waitRows(all);await checkCold();await inspectIndex(p,handleKind);
    await search(tag,[2]);assert.deepEqual(await tags(2),[tag]);
    await search("单位向量",[6]);await checkCold();
    await search("春季专题",first);await checkCold();
    // Even bulk marking and undo must stay local and preserve pre-existing labels.
    await click("#tag-matches");await p.fill("#tag-text","筛选临时标");await click("#apply-tag");
    await p.waitForSelector("#undo-tags");await waitRows(first);
    for (const n of first) assert((await tags(n)).includes("筛选临时标"));
    await click("#undo-tags");await p.waitForSelector("#undo-tags",{state:"hidden"});await waitRows(first);
    for (const n of first) assert.deepEqual(await tags(n),n===2?[tag]:[]);
    await checkCold();
    if (deny) assert.deepEqual(await p.evaluate(()=>window.deniedFiles),[]);
    await row(2).locator(".load-original").click();
    if (!automatic) {
      await p.waitForSelector("#locate-dialog[open]");assert((await p.innerText("#locate-names")).includes(files[0].name));
      if (deny) {
        assert.deepEqual(await p.evaluate(()=>[...new Set(window.deniedFiles)]),[files[0].name]);
        await checkCold();
      }
      await select("#locate-select",files[0]);
    }
    await p.waitForSelector("#results[aria-busy=false] .result-card:not(.index-only) .pick");
    await search("",all);
    for (const n of all) assert.equal(await row(n).evaluate(e=>e.classList.contains("index-only")),n>3);
    assert.deepEqual(await tags(2),[tag]);
    for (const n of [3,1,2]) await row(n).locator(".pick").click();
    assert.equal(await p.innerText("#basket-num"),"3");
    await click("#export");await p.waitForSelector("#export-review[aria-busy=false]");
    const [download]=await Promise.all([p.waitForEvent("download"),click("#save-bank")]);
    assert.equal(await download.failure(),null);checkExport(await download.path());
    await click("#send-dialog [data-close]");await click("#clear-picks");
    const expected={pickers:0,handles:automatic?[files[0].name]:[],bytes:[files[0].name]};
    assert.deepEqual(await reads(),expected,"Only the selected chapter should have been read");
    await click("#mine-open");await p.waitForSelector("#mine-dialog[open]");
    const before=confirmations.length;
    await click("#mine-clear");
    await p.waitForFunction(async()=>await window.testStore("personal-index")===undefined);
    assert.equal(confirmations.length,before+1);
    assert.deepEqual(await reads(),expected);
    assert((await p.evaluate(()=>window.testStore("marks"))).includes(tag));
    // Reopen the original file independently to prove that the label still belongs to this row.
    await p.reload();await example();await click("#open");assert(!await p.isChecked("#index-check"));
    await select("#files-path",files[0]);await waitRows(first);
    for (const n of first) assert.deepEqual(await tags(n),n===2?[tag]:[]);
    assert.equal(await p.evaluate(()=>window.testStore("personal-index")),undefined);
    assert.deepEqual(errors,[]);
    const mode=opfs?"offline OPFS "+picker+(uncloneable?" (uncloneable)":deny?" (permission denied)":""):"file: input fallback";
    console.log("PASS • "+mode+" • index opt-in, cold search, one-chapter load, transfer order, clear and retained marks");
  } finally {await ctx.close();}
}

async function run() {
  if (!process.argv[2]) throw Error("Pass the built HTML");
  const html=path.resolve(process.argv[2]),managed=path.join(os.homedir(),".local","ops","chrome-test","chrome.cjs");
  const executablePath=fs.existsSync(managed)?execFileSync("node",[managed],{encoding:"utf8"}).trim():process.env.CHROME_FOR_TESTING;
  if (!executablePath||!fs.existsSync(executablePath)) throw Error("Chrome for Testing is required");
  const files=chapters(),browser=await chromium.launch({executablePath,headless:true});
  try {
    for (const mode of [{picker:"input"},{picker:"directory"},{picker:"directory",uncloneable:true},
      {picker:"file"},{picker:"file",deny:true}]) await exercise(browser,html,files,mode);
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
