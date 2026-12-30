"use strict";
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process"),{pathToFileURL}=require("node:url"),{chromium}=require("playwright");

async function run(){
  const tool=path.join(os.homedir(),".local","ops","chrome-test","chrome.cjs");
  const executablePath=fs.existsSync(tool)?execFileSync("node",[tool],{encoding:"utf8"}).trim():process.env.CHROME_FOR_TESTING;
  if(!executablePath||!fs.existsSync(executablePath))throw Error("Chrome for Testing is required");
  const browser=await chromium.launch({headless:true,executablePath});
  try{
    const source=fs.readFileSync(path.join(__dirname,"../examples/practice.qdb"));
    const errors=[];
    async function start(){
      const ctx=await browser.newContext({offline:true,acceptDownloads:true,viewport:{width:1280,height:800}});
      const p=await ctx.newPage();p.setDefaultTimeout(16000);
      p.on("request",r=>{if(/^https?:/i.test(r.url()))errors.push("network")});
      p.on("pageerror",e=>errors.push(e.message));p.on("dialog",d=>d.accept());
      await p.goto(pathToFileURL(path.resolve(process.argv[2])).href);
      await p.locator(".pick").first().waitFor();return p;
    }
    let p=await start();
    const click=s=>p.locator(s).first().click(),wait=(s,text)=>p.locator(s).filter({hasText:text}).first().waitFor();
    const save=async s=>{
      const [dl]=await Promise.all([p.waitForEvent("download"),click(s)]);
      return fs.readFileSync(await dl.path());
    };
    const open=async(name,remember=false)=>{
      await click("#open");if(remember)await p.check("#index-check");
      await p.setInputFiles("#files",{name,mimeType:"application/octet-stream",buffer:source});
      await wait("#load-box","新载入");
    };
    const restore=async buffer=>{
      await p.setInputFiles("#tags-file",{name:"个人备份.json",mimeType:"application/json",buffer});
      await wait("#restore-summary","备份有");await click("#confirm-restore");
      await wait("#marks-state","已合并备份");
    };
    await open("旧目录.qdb");
    await click(".edit-tags");await p.fill("#tag-text","晨练，讲评");await click("#apply-tag");
    for(const n of [4,0])await p.locator(".pick").nth(n).click();
    await click(".edit-picture");await click("#item-figure-host #quad");await click("#item-figure-host #apply-picture");
    await click("#save-list");await p.fill("#list-name","周三练习");await click("#keep-list");await wait("#list-notice","已保存");
    await click("#lists-dialog [data-close]");await click("#manage");await click("#migration > summary");
    await wait("#move-status","已打开 2 题");
    const json=await save("#save-tags"),zip=await save("#pack-move");
    const packed=execFileSync(process.env.PYTHON||"python3",["-B","-c",`
import sys,zipfile,io
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:
    prefix=z.namelist()[0].split("/")[0]+"/"
    assert prefix.startswith("EE-") and z.testzip() is None and sorted(z.namelist())==sorted([prefix+"个人备份.json",prefix+"换机清单.txt"])
    guide=z.read(prefix+"换机清单.txt").decode("utf-8-sig")
    assert "旧目录.qdb #5　有配图" in guide and "旧目录.qdb #1" in guide
    assert "晨练" not in guide and "数量积" not in guide
    sys.stdout.buffer.write(z.read(prefix+"个人备份.json"))
`],{input:zip});
    assert.deepEqual(json,packed);
    const backup=JSON.parse(packed);
    assert.deepEqual(backup.lists[0].items.map(i=>i.number),["5","1"]);
    assert.equal(backup.lists[0].items[0].drawing.kind,"quadratic");
    for(const marker of ["数量积","request","ticket","apiKey","indexStem","fileHandle","data:image"])assert(!json.includes(marker));
    await p.context().close();p=await start();
    await click("#manage");await restore(packed);
    assert(await p.locator("#safety-copy").isHidden());
    await click("#migration > summary");await wait("#move-status","待补 2 题");
    await click("#move-lists summary");await wait("#move-lists","旧目录.qdb #5");
    if(process.argv[3])await p.screenshot({path:path.join(process.argv[3],"moving.png")});
    await click("#manage-dialog [data-close]");await open("异地重命名.qdb",true);
    await click("#manage");await click("#migration > summary");await wait("#move-status","已打开 2 题");
    await click("#move-lists summary");await click("#move-lists button");await click(".list-tools .muted");
    assert.deepEqual((await p.locator(".basket-line small").allTextContents()).map(s=>s.split("#").pop()),["5","1"]);
    assert((await p.locator(".edit-picture").first().innerText()).includes("二次函数"));
    await click("#clear-picks");await p.reload();await click("#manage");
    await click("#migration > summary");await wait("#move-status","仅索引 2 题");
    const different=structuredClone(backup);different.lists[0].items[0].drawing.a=-1;
    await restore(Buffer.from(JSON.stringify(different)));
    const before=await save("#save-previous");assert.deepEqual(JSON.parse(before),backup);
    const merged=JSON.parse(await save("#save-tags"));assert.equal(merged.lists.length,2);
    await restore(Buffer.from(JSON.stringify(different)));
    await p.reload();await click("#manage");assert.deepEqual(await save("#save-previous"),before);
    await p.setInputFiles("#tags-file",{name:"other.json",mimeType:"application/json",buffer:Buffer.from("{}")});
    await wait("#restore-summary","不是支持的");assert(await p.isDisabled("#confirm-restore"));
    assert.deepEqual(JSON.parse(await save("#save-tags")),merged);
    assert.deepEqual(errors,[]);console.log("PASS • two independent profiles, move archive, renamed originals, index-only, pre-merge backup and invalid input");
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
