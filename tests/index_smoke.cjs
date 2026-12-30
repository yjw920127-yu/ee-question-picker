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

// Distinct directory grants can contain exactly the same relative filenames.
async function namesake(browser,html,files) {
  const ctx=await browser.newContext({offline:true,serviceWorkers:"block",acceptDownloads:true,viewport:{width:1440,height:940}});
  try {
    const local="https://picker.test/namesake.html",errors=[];
    await ctx.route(/^https?:/i,route=>{
      const r=route.request();
      if (r.isNavigationRequest()&&r.url()===local) return route.fulfill({path:html,contentType:"text/html; charset=utf-8"});
      errors.push("network");return route.abort();
    });
    await ctx.addInitScript(instrument,{picker:"directory"});
    await ctx.addInitScript(()=>{
      window.showDirectoryPicker=async()=>{
        const root=await navigator.storage.getDirectory();
        return root.getDirectoryHandle(window.testReads.pickers++?"新册":"旧册");
      };
      window.lookups=[];
      const get=FileSystemDirectoryHandle.prototype.getFileHandle;
      FileSystemDirectoryHandle.prototype.getFileHandle=function(name,opt) {
        window.lookups.push([this.name,name]);return get.call(this,name,opt);
      };
    });
    const p=await ctx.newPage();p.setDefaultTimeout(20000);
    p.on("pageerror",e=>errors.push(e.message));
    p.on("dialog",d=>{errors.push(d.message());return d.dismiss()});
    await p.goto(local);await p.waitForSelector("#example");
    const click=s=>p.locator(s).first().click(),wait=(s,text)=>p.locator(s).filter({hasText:text}).first().waitFor();
    await p.evaluate(async volumes=>{
      const root=await navigator.storage.getDirectory();
      for(const [i,bytes] of volumes.entries()){
        let folder=await root.getDirectoryHandle(i===2?"新册":"旧册",{create:true});
        if(i===1)folder=await folder.getDirectoryHandle("专题",{create:true});
        const handle=await folder.getFileHandle("函数.qdb",{create:true});
        const writer=await handle.createWritable();
        await writer.write(Uint8Array.from(atob(bytes),s=>s.charCodeAt(0)));await writer.close();
      }
    },[...files.map(f=>f.buffer),fs.readFileSync(sample)].map(b=>b.toString("base64")));
    const add=async()=>{
      await click("#open");await p.check("#index-check");await click("#folder-path");
    };
    await add();await wait("#load-box","已记住 2 份题库");
    await add();await wait("#same-name-dialog","函数.qdb");
    assert.equal(await p.locator("#same-name-items button").count(),2);
    await click("#same-name-new");await wait("#load-box","已记住 1 份题库");
    const saved=await p.evaluate(async()=>{
      const value=await window.testStore("personal-index");
      return value.books.map(b=>[b.slot,b.parts,b.rows.length,b.folder?.name||null]);
    });
    assert.equal(saved.length,3);assert.equal(saved.filter(b=>b[3]==="旧册").length,2);
    await p.reload();await wait("#index-caption","3 份题库");
    assert.deepEqual(await p.evaluate(()=>[window.testReads,window.lookups]),[{handles:[],pickers:0,bytes:[]},[]]);
    await click("#mine-open");
    await p.locator("#mine-books .index-book").filter({hasText:"另存 2"}).locator("button").click();
    await p.waitForSelector("#locate-dialog[open],#results[aria-busy=false] .result-card:not(.index-only)");
    const blocked=await p.isVisible("#locate-dialog");
    assert.deepEqual(errors,[]);
    assert(!blocked,"An authorized separate copy should reopen without choosing a file again");
    assert.equal(saved.find(b=>b[0]==="函数.qdb#2")[3],"新册");
    assert.deepEqual(await p.evaluate(()=>window.lookups),[["新册","函数.qdb"]]);
    assert.deepEqual(await p.evaluate(()=>window.testReads),{pickers:0,handles:["函数.qdb"],bytes:["函数.qdb"]});
    await wait("#count","找到 6 题");
    assert.equal(await p.locator(".result-card:not(.index-only)").count(),6);
    // An explicit refusal must stop before looking up any filenames.
    await p.reload();await wait("#index-caption","3 份题库");
    await p.evaluate(()=>{
      window.requested=[];
      FileSystemDirectoryHandle.prototype.requestPermission=async function({mode}){
        window.requested.push([this.name,mode]);return "denied";
      };
    });
    await click("#mine-open");
    await p.locator("#mine-books .index-book").filter({hasText:"另存 2"}).locator("button").click();
    await wait("#locate-reason","未获读取授权");
    assert.deepEqual(await p.evaluate(()=>window.requested),[["新册","read"]]);
    assert.deepEqual(await p.evaluate(()=>[window.testReads,window.lookups]),[{handles:[],pickers:0,bytes:[]},[]]);
    assert.deepEqual(errors,[]);
    console.log("PASS • separate copy uses only its own directory, no prompt or reads of either namesake");
  } finally {await ctx.close();}
}

// Both directories have the same relative filename. Only the second copy changes.
async function updateCopy(browser,html,files,manual) {
  const ctx=await browser.newContext({offline:true,serviceWorkers:"block",viewport:{width:1440,height:940}});
  try {
    let accept=true;
    const local="https://picker.test/target.html",errors=[],confirmations=[];
    await ctx.route(/^https?:/i,route=>{
      const r=route.request();
      if(r.isNavigationRequest()&&r.url()===local)return route.fulfill({path:html,contentType:"text/html; charset=utf-8"});
      errors.push("network");return route.abort();
    });
    await ctx.addInitScript(instrument,{picker:"directory"});
    await ctx.addInitScript(()=>{
      window.showDirectoryPicker=async()=>{
        const root=await navigator.storage.getDirectory();
        return root.getDirectoryHandle(window.chosenFolder||(window.testReads.pickers++?"新册":"旧册"));
      };
    });
    const p=await ctx.newPage();p.setDefaultTimeout(15000);
    const click=s=>p.locator(s).first().click(),wait=(s,text)=>p.locator(s).filter({hasText:text}).first().waitFor();
    p.on("pageerror",e=>errors.push(e.message));
    p.on("dialog",async d=>{confirmations.push(d.message());if(accept)await d.accept();else await d.dismiss()});
    await p.goto(local);await p.waitForSelector("#example");
    async function write(name,bytes) {
      await p.evaluate(async({name,bytes})=>{
        const root=await navigator.storage.getDirectory();
        const folder=await root.getDirectoryHandle(name,{create:true});
        const dir=await folder.getDirectoryHandle("专题",{create:true});
        const h=await dir.getFileHandle("函数.qdb",{create:true});
        const writer=await h.createWritable();
        await writer.write(Uint8Array.from(atob(bytes),s=>s.charCodeAt(0)));await writer.close();
      },{name,bytes:bytes.toString("base64")});
    }
    const emptyReads={pickers:0,handles:[],bytes:[]};
    const saved=()=>p.evaluate(async()=>(await window.testStore("personal-index")).books.map(b=>[b.slot,b.label,b.folder?.name||null,b.rows.length,b.hash]));
    const lists=p.locator("#mine-books .index-book");
    const view=async()=>{
      await click("#mine-open");
      assert.equal(await lists.count(),2);
      assert(!(await lists.first().innerText()).includes("另存"));
      await lists.filter({hasText:"另存 2"}).locator("button").click();
      await wait("#locate-names","另存 2");
    };
    await write("旧册",files[0].buffer);await write("新册",files[1].buffer);
    await click("#open");await p.check("#index-check");await click("#folder-path");await wait("#load-box","已记住 1 份题库");
    await click("#unload");await p.waitForSelector("#example");
    await click("#open");assert(!await p.isChecked("#index-check"));await click("#folder-path");
    await wait("#same-name-file","函数.qdb");await click("#same-name-new");await wait("#load-box","新载入");
    await click("#mine-open");await click("#mine-current");await wait("#mine-status","已加入");
    const before=await saved();
    assert.deepEqual(before.map(b=>b.slice(0,4)),[
      ["专题/函数.qdb","函数 · 专题","旧册",3],["专题/函数.qdb#2","函数 · 专题（另存 2）","新册",3]]);
    const next=fs.readFileSync(sample);
    await write("新册",next);await p.reload();await wait("#index-caption","2 份题库");
    assert.deepEqual(await p.evaluate(()=>window.testReads),emptyReads);
    const picks=p.locator(".result-card .pick");
    await picks.nth(0).click();await picks.nth(3).click();
    for(let i=0;i<2;i++) {
      await p.locator(".edit-picture").nth(i).click();await click("#item-figure-host #quad");
      await p.fill("#item-figure-host #field-c",String(i+1));await click("#item-figure-host #apply-picture");
    }
    const basket=()=>p.locator(".basket-line small").allTextContents();
    const titles=await basket();assert.equal(titles.length,2);assert(titles[1].includes("另存 2"));
    assert.equal(await p.locator(".remove-picture").count(),2);
    await view();await wait("#locate-reason","原文件已经变更");
    accept=false;await click("#locate-update");await wait("#load-box","保留原先打开的版本");
    assert.match(confirmations.at(-1),/另存 2/);
    assert.deepEqual(await saved(),before);assert.deepEqual(await basket(),titles);
    assert.equal(await p.locator(".remove-picture").count(),2);
    accept=true;
    if(manual) await p.evaluate(()=>{
      FileSystemDirectoryHandle.prototype.requestPermission=async()=>"denied";
    });
    await view();
    if(manual){
      await wait("#locate-reason","未获读取授权");
      const supply=async(name,buffer)=>p.setInputFiles("#locate-files",{name,mimeType:"application/octet-stream",buffer});
      await supply("函数.qdb",next);await wait("#locate-update","核对并更新");
      await supply("其他.qdb",Buffer.from("unmatched"));await wait("#locate-update","更新索引");
      await supply("函数.qdb",next);
    }
    await wait("#locate-update","核对并更新");await click("#locate-update");await wait("#load-box","已记住 1 份题库");
    assert.match(confirmations.at(-1),/另存 2/);
    const after=await saved();
    assert.deepEqual(after[0],before[0]);
    assert.deepEqual(after[1].slice(0,4),[before[1][0],before[1][1],manual?null:"新册",6]);
    assert.equal(after[1][4],require("node:crypto").createHash("sha256").update(next).digest("hex"));
    assert.deepEqual(await basket(),titles);assert.equal(await p.locator(".remove-picture").count(),2);
    for(let i=0;i<2;i++) {
      await p.locator(".edit-picture").nth(i).click();
      assert.equal(await p.inputValue("#item-figure-host #field-c"),String(i+1));
      await click("#item-figure-host #return-picker");
    }
    await click("#clear-picks");await p.reload();await wait("#index-caption","2 份题库");
    assert.deepEqual(await saved(),after);assert.deepEqual(await p.evaluate(()=>window.testReads),emptyReads);
    await click("#mine-open");await lists.first().locator("button").click();await wait("#count","找到 3 题");
    if(!manual) {
      await click("#mine-open");await lists.filter({hasText:"另存 2"}).locator("button").click();
      await wait("#count","找到 6 题");
      // Folder-wide refresh has no preselected index, even if the bytes match.
      const ask=async()=>{
        await p.evaluate(()=>{window.chosenFolder="新册"});
        await click("#mine-open");await click("#mine-add");await click("#folder-path");
        await wait("#same-name-file","专题 / 函数.qdb");
        assert.equal(await p.locator("#same-name-items button").count(),2);
      };
      const choose=async()=>{
        await ask();await p.locator("#same-name-items button").filter({hasText:"另存 2"}).click();
        await wait("#load-box","已记住 1 份题库");
        await p.reload();await wait("#index-caption","2 份题库");
      };
      const openTemporary=async name=>{
        await click("#unload");await p.waitForSelector("#example");
        await p.evaluate(value=>{window.chosenFolder=value},name);
        await click("#open");assert(!await p.isChecked("#index-check"));await click("#folder-path");
        await click("#same-name-items button");await wait("#load-box","新载入");
      };
      await write("新册",files[0].buffer);
      await ask();await click("#same-name-dialog [data-close]");await wait("#load-box","已取消更新");
      assert.deepEqual(await saved(),after);
      // A temporary version at the first location must not displace the
      // first saved index when the second changes to its saved bytes.
      await write("临时册",files[1].buffer);
      await openTemporary("临时册");assert.deepEqual(await saved(),after);
      await choose();assert.match(confirmations.at(-1),/另存 2/);
      const identical=await saved();
      assert.deepEqual(identical[0],before[0]);
      assert.deepEqual(identical[1],[before[1][0],before[1][1],"新册",3,before[0][4]]);
      await openTemporary("旧册");assert.deepEqual(await saved(),identical);
      await choose();assert.deepEqual(await saved(),identical);
      // Single-file selection has no relative path. A matching digest alone
      // must not move either copy or give its grant to the other index.
      await p.evaluate(()=>{
        window.showOpenFilePicker=async()=>{
          const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle("新册");
          return [await (await dir.getDirectoryHandle("专题")).getFileHandle("函数.qdb")];
        };
      });
      await click("#open");await p.check("#index-check");await click("#files-path");
      await wait("#same-name-items","另存 2");
      await p.locator("#same-name-items button").filter({hasText:"另存 2"}).click();
      await wait("#load-box","已记住 1 份题库");
      await p.reload();await wait("#index-caption","2 份题库");
      const selected=await saved();
      assert.deepEqual(selected[0],before[0]);
      assert.deepEqual(selected[1],[before[1][0],before[1][1],"函数.qdb",3,before[0][4]]);
      console.log("PASS • folder and file refresh, cancellation, selected copy and identical grants");
    }
    assert.deepEqual(errors,[]);
    console.log("PASS • nested copy",manual?"manual after denial":"authorized","cancel and update, two drawings, first index and grant unchanged");
  }finally{await ctx.close()}
}

async function run() {
  if (!process.argv[2]) throw Error("Pass the built HTML");
  const html=path.resolve(process.argv[2]),managed=path.join(os.homedir(),".local","ops","chrome-test","chrome.cjs");
  const executablePath=fs.existsSync(managed)?execFileSync("node",[managed],{encoding:"utf8"}).trim():process.env.CHROME_FOR_TESTING;
  if (!executablePath||!fs.existsSync(executablePath)) throw Error("Chrome for Testing is required");
  const files=chapters(),browser=await chromium.launch({executablePath,headless:true});
  try {
    await namesake(browser,html,files);
    for (const manual of [false,true]) await updateCopy(browser,html,files,manual);
    for (const mode of [{picker:"input"},{picker:"directory"},{picker:"directory",uncloneable:true},
      {picker:"file"},{picker:"file",deny:true}]) await exercise(browser,html,files,mode);
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
