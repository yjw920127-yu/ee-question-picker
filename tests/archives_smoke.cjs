"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {execFileSync}=require("node:child_process"),{pathToFileURL}=require("node:url");
const {chromium}=require("playwright");
function sheet(extra=""){
  const bytes=execFileSync(process.env.PYTHON||"python3",["-B","-c",`
from test_wsd_document import document, page, paragraph
from test_wsd_import import sheet
import sys
text=["复习讲义"+sys.argv[1],"1.甲题","2.乙题","参考答案","1.甲答","2.乙答"]
sys.stdout.buffer.write(document(page([paragraph(t,4) for t in text]),sheet=sheet(questions=())))
`,extra],{cwd:__dirname});
  return {name:"旧卷.wsd",mimeType:"application/octet-stream",buffer:bytes};
}
async function run(){
  const tool=path.join(os.homedir(),".local","ops","chrome-test","chrome.cjs");
  const executablePath=fs.existsSync(tool)?execFileSync("node",[tool],{encoding:"utf8"}).trim():process.env.CHROME_FOR_TESTING;
  if(!executablePath||!fs.existsSync(executablePath))throw Error("Chrome for Testing is required");
  const browser=await chromium.launch({headless:true,executablePath});
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"ee-sources-"));
  const files=[],dirs=[];
  try{
    const ctx=await browser.newContext({offline:true,acceptDownloads:true,viewport:{width:1310,height:780}});
    const p=await ctx.newPage(),errors=[];p.setDefaultTimeout(16000);
    p.on("request",r=>{if(/^https?:/i.test(r.url()))errors.push("network")});
    p.on("pageerror",e=>errors.push(e.message));p.on("dialog",d=>d.accept());
    const click=s=>p.locator(s).first().click(),wait=(s,text)=>p.locator(s).filter({hasText:text}).first().waitFor();
    const save=async s=>{
      const [dl]=await Promise.all([p.waitForEvent("download"),click(s)]);
      return fs.readFileSync(await dl.path());
    };
    const snap=async name=>{if(process.argv[3])await p.screenshot({path:path.join(process.argv[3],name+".png")})};
    await p.goto(pathToFileURL(path.resolve(process.argv[2])).href);
    await click(".pick");await click("#export");const single=await save("#save-bank");
    await click("#send-dialog [data-close]");await click("#clear-picks");
    const sample=fs.readFileSync(path.join(__dirname,"../examples/practice.qdb"));
    await click("#open");await p.check("#index-check");await click("#batch-folder-open");
    for(const [name,data] of [["高一",sample],["高二",single]]){
      const base=path.join(tmp,name),root=path.join(base,"QBank"),sub=path.join(root,"旧题");
      for(const dir of [base,root,sub]){fs.mkdirSync(dir);dirs.push(dir)}
      for(const file of [path.join(sub,"函数.qdb"),path.join(root,"$local.qdb")]){
        fs.writeFileSync(file,data);files.push(file);
      }
      await p.setInputFiles("#batch-directory",root);
    }
    const inputs=p.locator(".folder-row input");assert.equal(await inputs.count(),2);
    await inputs.first().fill("高一");await inputs.last().fill("高一");
    assert(await p.isDisabled("#apply-folders"));
    await inputs.last().fill("高二");await snap("folders");await click("#apply-folders");
    await wait("#load-box","已记住 2 份题库");
    for(const query of ["高二","高一"]){
      await p.fill("#search",query);await wait("#count",query==="高二"?"找到 1 题":"找到 6 题");
      assert((await p.locator(".result-card .source").first().innerText()).includes(query));
      if(query==="高二")await p.reload();
    }
    for(const [i,file] of files.entries())assert.deepEqual(fs.readFileSync(file),i<2?sample:single);
    const open=async extra=>{await p.setInputFiles("#files",sheet(extra));await p.waitForSelector("#wsd-editor")};
    await open("");await p.fill("#wsd-find","乙题");await p.press("#wsd-find","Enter");
    assert.equal(await p.locator(".wsd-match").getAttribute("data-number"),"3");
    assert(await p.isDisabled("#wsd-confirm"));
    await p.fill("#wsd-find","");await p.selectOption("#wsd-kind","answer");await click("#wsd-next");
    assert.equal(await p.locator(".wsd-match").getAttribute("data-number"),"4");
    await click('#wsd-paragraphs [data-number="2"]');
    await p.check("#wsd-strip-numbers");await click("#wsd-undo");
    assert(await p.isChecked("#wsd-strip-numbers"));
    for(const n of [2,3]){
      await click('#wsd-paragraphs [data-number="'+n+'"]');await click("#wsd-answer");
      await click('#wsd-paragraphs [data-number="'+(n+3)+'"]');await click("#wsd-add");
    }
    const plan=await save("#wsd-save-plan"),value=JSON.parse(plan);
    assert.deepEqual(Object.keys(value).sort(),["format","groups","hash","stripNumbers","version"]);
    assert.equal(value.groups.length,2);
    assert(!plan.includes("旧卷")&&!plan.includes("甲答"));await click("#wsd-cancel");
    const resume=buffer=>p.setInputFiles("#wsd-plan-file",{name:"记录.json",mimeType:"application/json",buffer});
    await open("改");await resume(plan);await wait("#wsd-plan-state","不一致");
    assert(await p.isDisabled("#wsd-confirm"));await click("#wsd-cancel");
    await open("");await resume(plan);await wait("#wsd-plan-state","已恢复 2 题");
    assert(await p.isChecked("#wsd-strip-numbers"));await snap("split");
    await click("#wsd-undo");
    assert(await p.isDisabled("#wsd-confirm"));assert(!await p.isChecked("#wsd-strip-numbers"));
    await resume(plan);await wait("#wsd-plan-state","已恢复 2 题");
    value.groups[1].answer=[5,5];await resume(Buffer.from(JSON.stringify(value)));
    await wait("#wsd-plan-state","当前分题未改变");assert.equal(await p.innerText("#wsd-confirm"),"载入 2 题");
    await click("#wsd-confirm");await wait("#load-box","新载入");
    await p.selectOption("#handout-select",{index:1});await click("#save-whole");const selected=await save("#save-bank");
    execFileSync(process.env.PYTHON||"python3",["-B","-c",`
import sqlite3,sys,tempfile
from pathlib import Path
sys.path.insert(0,"lib")
import ee_local
with tempfile.TemporaryDirectory() as d:
    dest=Path(d)/"selected.qdb";dest.write_bytes(sys.stdin.buffer.read())
    with ee_local.connection(dest) as db:
        data=[ee_local.read_one(row) for row in db.execute("select b.plain,b.theme,b.answer from db_directory d join db_bank b on b.id=d.iid where d.type=3 order by d.serial")]
    assert [(r["stem"],r["answer"]) for r in data]==[("甲题","甲答"),("乙题","乙答")],data
`],{cwd:path.resolve(__dirname,".."),input:selected});
    assert.deepEqual(errors,[]);console.log("PASS • two roots, identical filenames, search after reload, split plan, changed sheet, restored answers");
  }finally{
    await browser.close();
    for(const f of files)fs.unlinkSync(f);
    for(const d of dirs.reverse())fs.rmdirSync(d);
    fs.rmdirSync(tmp);
  }
}
run().catch(e=>{console.error(e);process.exitCode=1});
