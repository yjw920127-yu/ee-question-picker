"use strict";
// Only the six public exercises, real downloads and synthetic pasted replies.
const assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {execFileSync}=require("node:child_process"),{pathToFileURL}=require("node:url"),{chromium}=require("playwright");
const sample=fs.readFileSync(path.resolve("examples/practice.qdb"));
const bank=(name,buffer)=>({name,buffer,mimeType:"application/octet-stream"});
async function run(){
  const tool=path.join(os.homedir(),".local","ops","chrome-test","chrome.cjs");
  const executablePath=fs.existsSync(tool)?execFileSync("node",[tool],{encoding:"utf8"}).trim():process.env.CHROME_FOR_TESTING;
  if(!executablePath||!fs.existsSync(executablePath))throw Error("Chrome for Testing is required");
  const browser=await chromium.launch({headless:true,executablePath});
  const errors=[];
  try{
    let p;
    async function start(){
      const ctx=await browser.newContext({offline:true,acceptDownloads:true,viewport:{width:1440,height:940}});
      p=await ctx.newPage();p.setDefaultTimeout(24000);
      p.on("request",r=>{if(/^https?:/i.test(r.url()))errors.push("network")});
      p.on("pageerror",e=>errors.push(e.message));p.on("dialog",d=>d.accept());
      await p.goto(pathToFileURL(path.resolve(process.argv[2])).href);
      await p.locator(".pick").first().waitFor();
    }
    const click=s=>p.locator(s).first().click(),wait=(s,text)=>p.locator(s).filter({hasText:text}).first().waitFor();
    const save=async()=>{
      const [dl]=await Promise.all([p.waitForEvent("download"),click("#save-bank")]);
      const data=fs.readFileSync(await dl.path());await click("#send-dialog [data-close]");return data;
    };
    const load=async(name,buffer,remember=false)=>{
      await click("#open");await p.setChecked("#index-check",remember);
      await p.setInputFiles("#files",bank(name,buffer));
      await wait("#load-box","新载入");await p.locator("#results[aria-busy=false] .result-card").first().waitFor();
    };
    const cold=async()=>{await p.reload();await wait("#index-caption","1 份题库")};
    function readBack(bytes){
      execFileSync(process.env.PYTHON||"python3",["-B","-c",`
from pathlib import Path
import sqlite3,sys,tempfile
def rows(db):
    return db.execute("SELECT b.md5,b.theme,b.answer FROM db_directory d JOIN db_bank b ON d.iid=b.id WHERE d.type=3 ORDER BY d.serial").fetchall()
with tempfile.TemporaryDirectory() as tmp:
    path=Path(tmp)/"copy.qdb"
    path.write_bytes(sys.stdin.buffer.read())
    db=sqlite3.connect(path.as_uri()+"?mode=ro",uri=True)
    result=rows(db)
    db.close()
orig=sqlite3.connect(Path("examples/practice.qdb").resolve().as_uri()+"?mode=ro",uri=True)
items=orig.execute("SELECT md5,theme,answer FROM db_bank ORDER BY id").fetchall()
assert result==[items[4],items[0]]
`],{input:bytes});
    }
    await start();await load("原库.qdb",sample,true);
    for(const n of [4,0])await p.locator(".pick").nth(n).click();
    await click("#save-list");await p.fill("#list-name","周三");await click("#keep-list");await wait("#list-notice","已保存");
    await click("#lists-dialog [data-close]");await click("#export");
    const copy=await save();readBack(copy);await click("#clear-picks");await cold();
    await load("带走.qdb",copy);await click("#manage");await click("#migration > summary");await wait("#move-status","已打开 2 题");
    await click("#move-lists summary");await click("#move-lists button");await click(".list-tools .muted");
    assert.deepEqual(await p.locator(".basket-line small").allTextContents(),["带走 · #1","带走 · #2"]);
    await click("#export");readBack(await save());await click("#clear-picks");await cold();
    await click("#lists");await click(".list-tools .muted");await click("#export");await p.waitForSelector("#locate-dialog[open]");
    await click("#locate-dialog [data-close]");await load("带走.qdb",copy);
    await click("#export");await click("#send-copies summary");await wait("#send-copies","原库 #5 → 带走 #1");readBack(await save());
    assert.deepEqual(await p.locator(".basket-line small").allTextContents(),["原库 · #5","原库 · #1"]);
    await p.context().close();

    await start();
    const root=fs.mkdtempSync(path.join(os.tmpdir(),"picker-folders-")),sub=path.join(root,"旧题"),chapter=path.join(sub,"函数.qdb");
    fs.mkdirSync(sub);fs.writeFileSync(chapter,sample);
    try{
      const grouped=async()=>{
        await click("#open");await p.check("#index-check");await click("#batch-folder-open");
        await p.setInputFiles("#batch-directory",root);await p.fill(".folder-row input","高一");await click("#apply-folders");
        await wait("#load-box","已记住 1 份题库");
      };
      await grouped();await cold();await click("#mine-open");await click("#mine-books button");
      await p.waitForSelector("#locate-dialog[open]");await p.setInputFiles("#locate-files",bank("函数.qdb",copy));
      await wait("#locate-update","核对并更新");await click("#locate-update");await wait("#load-box","已记住 1 份题库");
      await cold();await p.fill("#search","高一");await wait("#count","找到 2 题");
      await grouped();await cold();await click("#mine-open");await wait("#mine-summary","已记住 1 份题库，共 6 题");
      assert.equal(await p.locator("#mine-books .index-book").count(),1);
      assert.deepEqual(fs.readFileSync(chapter),sample);
      // The teacher can also open a new edition temporarily and decide to keep it later.
      await click("#mine-dialog [data-close]");await click("#open");await p.uncheck("#index-check");
      await p.setInputFiles("#files",bank("函数.qdb",copy));await click("#same-name-items button");await wait("#load-box","新载入");
      await click("#mine-open");await click("#mine-current");await wait("#mine-status","已加入");
      await wait("#mine-books","高一 / 旧题 / 函数.qdb");await click("#mine-dialog [data-close]");
      await cold();await click("#mine-open");await click("#mine-books button");await p.waitForSelector("#locate-dialog[open]");
      await p.setInputFiles("#locate-files",bank("函数.qdb",sample));await wait("#locate-update","核对并更新");
      await click("#locate-update");await wait("#load-box","已记住 1 份题库");
      await cold();await p.fill("#search","高一");await wait("#count","找到 6 题");
      fs.writeFileSync(chapter,copy);await grouped();await cold();await click("#mine-open");
      await wait("#mine-summary","已记住 1 份题库，共 2 题");await wait("#mine-books","高一 / 旧题 / 函数.qdb");
    }finally{
      await p.context().close();fs.unlinkSync(chapter);fs.rmdirSync(sub);fs.rmdirSync(root);
    }

    await start();
    const propose=async prefix=>{
      await click("#ai-open");await click("#ai-tag");await p.waitForSelector("#ai-samples input");
      await click("#ai-manual summary");await click("#ai-copy");
      const batch=(await p.inputValue("#ai-prompt")).match(/EE-[0-9a-f-]+/)[0];
      const items=[6,5,4,3,2,1].map(id=>({id,tags:[prefix+id]}));
      await p.fill("#ai-paste",JSON.stringify({batch,items}));await click("#ai-parse");await wait("#ai-pending","6");
    };
    const draft=()=>p.locator("#ai-proposals .text").first(),choice=()=>p.locator("#ai-proposals input[type=checkbox]").first();
    for(let i=0;i<6;i++)await p.locator(".pick").nth(i).click();
    await click("#export");const practice=await save();await click("#clear-picks");
    await load("自用练习.qdb",practice);await propose("练习");await draft().fill("个人备课草稿");await choice().uncheck();await click("#ai-close");
    await p.reload();await p.locator(".pick").first().waitFor();await propose("示例");
    assert.equal(await draft().inputValue(),"示例1");assert(await choice().isChecked());
    await draft().fill("仅供示例修改");await click("#ai-close");
    await click("#ai-open");assert.equal(await draft().inputValue(),"仅供示例修改");
    await click("#ai-none");await choice().check();await click("#ai-decline");await wait("#ai-pending","5");await click("#ai-close");
    for(let i=0;i<2;i++){
      await load("自用练习.qdb",practice);await click("#ai-open");await draft().waitFor();
      await wait("#ai-pending","6");assert.equal(await draft().inputValue(),"个人备课草稿");assert(!await choice().isChecked());
      await click("#ai-close");await p.reload();await p.locator(".pick").first().waitFor();
    }
    assert.deepEqual(errors,[]);console.log("PASS • list and basket with reopened copies, grouped refresh, independent demo drafts");
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
