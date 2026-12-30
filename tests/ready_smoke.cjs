"use strict";
// Exercise the standalone build from the teacher's side, with a full ten-item
// handout. Re-read every selected question, answer, draft and WSD.
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process"),{pathToFileURL}=require("node:url"),{chromium}=require("playwright");
async function run(){
  const tool=path.join(os.homedir(),".local","ops","chrome-test","chrome.cjs");
  const executablePath=fs.existsSync(tool)?execFileSync("node",[tool],{encoding:"utf8"}).trim():process.env.CHROME_FOR_TESTING;
  if(!executablePath||!fs.existsSync(executablePath))throw Error("Chrome for Testing is required");
  const python=process.env.PYTHON||"python3";
  const doc=execFileSync(python,["-B","-c",`
import sys
from test_wsd_import import sheet, document, page, paragraph
lines=[]
for n in range(1,11):
    lines.extend([paragraph(f"第{n}组练习",1,n),paragraph(f"答案{n*n}",2)])
lines.extend([paragraph("备用题",1,11),paragraph("备用答案",2)])
sys.stdout.buffer.write(document(page(lines),sheet=sheet(questions=range(1,12))))
`],{cwd:__dirname});
  const browser=await chromium.launch({headless:true,executablePath});
  try{
    const ctx=await browser.newContext({offline:true,acceptDownloads:true,viewport:{width:1400,height:860}});
    const p=await ctx.newPage(),errors=[];p.setDefaultTimeout(20000);
    p.on("request",r=>{if(/^https?:/i.test(r.url()))errors.push("network")});
    p.on("pageerror",e=>errors.push(e.message));p.on("dialog",d=>d.accept());
    const click=s=>p.locator(s).first().click(),wait=(s,v)=>p.locator(s).filter({hasText:v}).first().waitFor();
    await p.goto(pathToFileURL(path.resolve(process.argv[2])).href);
    await p.setInputFiles("#files",{name:"课堂练习.wsd",mimeType:"application/octet-stream",buffer:doc});
    await wait("#wsd-confirm","载入 11 题");await click("#wsd-confirm");
    await wait("#load-box","新载入");await p.fill("#search","组练习");await wait("#count","找到 10 题");await click("#pick-hits");await wait("#basket-num","10");
    const f=p.locator("#item-figure-host");
    for(let i=1;i<=10;i++){
      await p.locator(".edit-picture").nth(i-1).click();
      await f.locator("#field-ab").fill("8");await f.locator("#field-ac").fill("8");
      await f.locator("#field-bc").fill(String(i+2));await f.locator("#apply-picture").click();
    }
    await click('[aria-label="第 10 题上移"]');
    let downloads=0;p.on("download",()=>downloads++);
    await click("#help");await click("#self-test");
    await wait("#self-result",/自检通过|未完成自检/);
    assert((await p.innerText("#self-result")).includes("自检通过"),await p.innerText("#self-result"));
    if(process.argv[3])await p.screenshot({path:path.join(process.argv[3],"self-test.png")});
    await click("#help-dialog [data-close]");
    assert.equal(downloads,0);
    assert.equal(await p.locator(".remove-picture").count(),10);
    await click("#export");assert(await p.isChecked("#include-pictures"));
    const [dl]=await Promise.all([p.waitForEvent("download"),click("#save-bank")]);
    const zip=fs.readFileSync(await dl.path());assert.equal(downloads,1);
    if(process.argv[3])fs.writeFileSync(path.join(process.argv[3],"ten.zip"),zip);
    execFileSync(python,["-B","-c",`
import io,sys,zipfile,json,tempfile,math
from pathlib import Path
sys.path.insert(0,"lib")
import ee_local,wsd_document,figure_wsd
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z, tempfile.TemporaryDirectory() as d:
    assert len(z.namelist())==32 and z.testzip() is None
    prefix=z.namelist()[0].split('/')[0]+'/'
    dest=Path(d)/"session.qdb";dest.write_bytes(z.read(prefix+"本次选题.qdb"))
    with ee_local.connection(dest) as db:
        rows=[tuple([(k,"".join(map(chr,q["chars"]))) for k,q in ee_local.payload(raw)[0]] for raw in r) for r in db.execute("select b.theme,b.answer from db_directory d join db_bank b on b.id=d.iid where d.type=3 order by d.serial")]
    assert len(rows)==10
    for i,n in enumerate([1,2,3,4,5,6,7,8,10,9],1):
        assert rows[i-1]==([(8,f"第{n}组练习")],[(9,f"答案{n*n}")]),rows[i-1]
        name=prefix+f"配图/第{i:03d}题"
        drawing=json.loads(z.read(name+".json"))["drawing"]
        assert (drawing["ab"],drawing["ac"],drawing["bc"])==(8,8,n+2)
        assert z.read(name+".png").startswith(b"\\x89PNG")
        canvas=wsd_document.parse(z.read(name+".wsd"))["paragraphs"][0]["objs"][0]["canvas"]
        values=list(map(figure_wsd._read,canvas["shapes"]))
        a,b,c=[point[1:3] for point in values if point[0]=="point"][:3]
        assert abs(math.dist(b,c)/math.dist(a,b)*8-(n+2))<0.002
`],{input:zip,cwd:path.resolve(__dirname,"..")});
    assert.deepEqual(errors,[]);console.log("PASS • isolated self-check, ten questions, reordered answers and ten paired native canvases");
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
