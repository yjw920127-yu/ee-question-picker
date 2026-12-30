"use strict";
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process"),{pathToFileURL}=require("node:url"),{chromium}=require("playwright");
async function run(){
  const tool=path.join(os.homedir(),".local","ops","chrome-test","chrome.cjs");
  const executablePath=fs.existsSync(tool)?execFileSync("node",[tool],{encoding:"utf8"}).trim():process.env.CHROME_FOR_TESTING;
  if(!executablePath||!fs.existsSync(executablePath))throw Error("Chrome for Testing is required");
  const browser=await chromium.launch({headless:true,executablePath});
  try{
    const source=path.resolve(__dirname,"../examples/practice.qdb");
    const ctx=await browser.newContext({offline:true,acceptDownloads:true,viewport:{width:1440,height:960}});
    const p=await ctx.newPage(),errors=[];
    p.on("request",r=>{if(/^https?:/i.test(r.url()))errors.push("network")});
    p.on("pageerror",e=>errors.push(e.message));
    const prompts=[];
    p.on("dialog",d=>{prompts.push(d.message());return d.accept();});p.setDefaultTimeout(14000);
    const click=s=>p.locator(s).first().click();
    const save=async s=>{
      const [dl]=await Promise.all([p.waitForEvent("download"),click(s)]);
      return fs.readFileSync(await dl.path());
    };
    const snap=async name=>{if(process.argv[3])await p.screenshot({path:path.join(process.argv[3],name+".png")})};
    await p.goto(pathToFileURL(path.resolve(process.argv[2])).href);
    await p.setInputFiles("#files",source);
    await p.locator("#load-box").filter({hasText:"新载入"}).waitFor();
    for(const i of [0,2,4])await p.locator(".pick").nth(i).click();
    const f=p.locator("#item-figure-host"),edit=i=>p.locator(".edit-picture").nth(i).click();
    await edit(0);await f.locator("#field-bc").fill("12");
    assert(await f.locator("#apply-picture").isDisabled());
    await f.locator("#field-bc").fill("8");await snap("edit");
    await f.locator("#apply-picture").click();
    await edit(2);await f.locator("#quad").click();await f.locator("#apply-picture").click();
    await click('[aria-label="第 3 题上移"]');
    await click('[aria-label="替换第 1 题"]');
    await p.getByRole("button",{name:"换到第 1 题",exact:true}).first().click();
    assert.equal(await p.locator(".remove-picture").count(),1);
    await click("#replace-undo");assert.equal(await p.locator(".remove-picture").count(),2);
    await click("#save-list");await p.fill("#list-name","课前练习");await click("#keep-list");
    await p.locator("#list-notice").filter({hasText:"已保存"}).waitFor();
    await click("#lists-dialog [data-close]");await click("#manage");
    const backup=await save("#save-tags"),data=JSON.parse(backup);
    assert.equal(data.version,3);
    const rows=data.lists[0].items;
    assert.deepEqual(rows.map(r=>[r.number,r.drawing?.kind]),[["1","triangle"],["5","quadratic"],["3",undefined]]);
    assert.equal(rows[0].drawing.bc,8);
    assert(!backup.includes("request"));assert(!backup.includes("ticket"));
    await click("#manage-dialog [data-close]");await click("#clear-picks");
    await p.reload();await p.setInputFiles("#files",source);
    await p.locator("#load-box").filter({hasText:"新载入"}).waitFor();
    await click("#lists");await click(".list-tools .muted");
    await edit(0);assert.equal(await f.locator("#field-bc").inputValue(),"8");
    await f.locator("#field-bc").fill("6");await f.locator("#return-picker").click();
    await snap("basket");await click("#export");await snap("send");
    const zip=await save("#save-bank");
    if(process.argv[3])fs.writeFileSync(path.join(process.argv[3],"packet.zip"),zip);
    assert(zip.subarray(0,2).equals(Buffer.from("PK")));
    await p.uncheck("#include-pictures");const plain=await save("#save-bank");
    execFileSync(process.env.PYTHON||"python3",["-B","-c",`
import io,json,sys,sqlite3,tempfile,zipfile
from pathlib import Path
sys.path.insert(0,"lib")
from wsd_document import parse
payload=sys.stdin.buffer.read()
with zipfile.ZipFile(io.BytesIO(payload[:int(sys.argv[2])])) as z:
    assert z.testzip() is None and len(z.namelist())==8
    folder=z.namelist()[0].split("/")[0]+"/"
    assert folder.startswith("EE-") and all(f.startswith(folder) for f in z.namelist())
    bank=z.read(folder+"本次选题.qdb")
    assert bank==payload[int(sys.argv[2]):] or bank.startswith(b'SQLite format 3')
    def rows(data):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"exercise.qdb"
            p.write_bytes(data)
            db=sqlite3.connect(p.as_uri()+"?mode=ro",uri=True)
            try:return list(db.execute("SELECT b.theme,b.answer FROM db_directory d JOIN db_bank b ON b.id=d.iid WHERE d.type=3 ORDER BY d.serial"))
            finally:db.close()
    with sqlite3.connect(Path(sys.argv[1]).as_uri()+"?mode=ro",uri=True) as original:
        reference=[original.execute("SELECT theme,answer FROM db_bank WHERE id=?",(n,)).fetchone() for n in (1,5,3)]
    assert rows(bank)==rows(payload[int(sys.argv[2]):])==reference
    for n,kind in enumerate(("triangle","quadratic"),1):
        base=folder+f"配图/第{n:03d}题"
        p=json.loads(z.read(base+".json"))["drawing"]
        assert p["kind"]==kind and (n!=1 or p["bc"]==8)
        png=z.read(base+".png")
        assert png.startswith(b"\\x89PNG") and int.from_bytes(png[16:20],"big")==1800
        shapes=parse(z.read(base+".wsd"))["paragraphs"][0]["objs"][0]["canvas"]["shapes"]
        assert any((s.get("seg") or s["seglists"][0][0]).get("circle") for s in shapes)==(n==1)
`,source,String(zip.length)],{input:Buffer.concat([zip,plain]),cwd:path.resolve(__dirname,"..")});
    await click("#send-dialog [data-close]");await click("#clear-picks");
    // Same name and order, distinct drawing. Reimport of the same copy is idempotent.
    await click("#manage");
    rows[0].drawing.bc=7;
    for(let i=0;i<2;i++){
      await p.setInputFiles("#tags-file",{name:"another.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(data))});
      await click("#confirm-restore");
    }
    const copies=JSON.parse(await save("#save-tags")).lists;
    assert.deepEqual(copies.map(l=>[l.name,l.items[0].drawing.bc]),[["课前练习",8],["课前练习（2）",7]]);
    await click("#manage-dialog [data-close]");
    // Import a list made on a different version of question 1.
    data.lists[0].name="早期练习";
    rows[0].revision="f".repeat(64);
    await click("#manage");
    await p.setInputFiles("#tags-file",{name:"early.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(data))});
    await click("#confirm-restore");await click("#manage-dialog [data-close]");
    await click("#lists");await click(".list-recover");
    await click("#recovery-number");await click(".recovery-hit");await click("#recovery-apply");
    await click("#recovery-finish");
    assert.match(await p.locator("#replace-desc").innerText(),/第 1 题.*旧配图未带入/);
    assert.deepEqual(await p.locator(".edit-picture").allTextContents(),["＋ 配图","二次函数 · 改图","＋ 配图"]);
    await click("#lists");await click(".list-recover");
    const draft=JSON.parse(await save("#recovery-drawing"));
    assert.deepEqual(draft.drawing,rows[0].drawing);
    await click("#recovery-number");await click(".recovery-hit");await click("#recovery-apply");
    prompts.length=0;await click("#recovery-finish");
    assert.equal(prompts.length,1);
    assert.match(prompts[0],/替换当前选题篮和未存的配图/);
    assert.deepEqual(errors,[]);console.log("PASS • attachment, replacement, ordering, persistence, ZIP, QDB bytes, PNG and native WSD");
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
