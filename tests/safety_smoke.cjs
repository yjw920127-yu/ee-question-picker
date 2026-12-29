"use strict";
// node tests/safety_smoke.cjs EE-Picker.html
// Two in-memory handouts, built exclusively from the public worker fixtures.
const assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {execFileSync}=require("node:child_process"),{pathToFileURL}=require("node:url");
const {chromium}=require("playwright");

function handout(name,start,stems) {
  const python=process.env.PYTHON||(process.platform==="win32"?"python":"python3");
  const buffer=execFileSync(python,["-B","-c",`
import sys
from test_wsd_import import sheet, document, page, paragraph
start, stems = int(sys.argv[1]), sys.argv[2:]
ids = range(start, start + len(stems))
lines = [paragraph("课堂练习说明", 4)]
for i, text in zip(ids, stems):
    lines.extend([paragraph(text, 1, i), paragraph(text + "答", 2)])
sys.stdout.buffer.write(document(page(lines), sheet=sheet(questions=ids)))
`,String(start),...stems],{cwd:__dirname});
  return {name:name+".wsd",mimeType:"application/octet-stream",buffer};
}

async function run() {
  if (!process.argv[2]) throw Error("Pass the built HTML");
  const managed=path.join(os.homedir(),".local","ops","chrome-test","chrome.cjs");
  const executablePath=fs.existsSync(managed)?execFileSync("node",[managed],{encoding:"utf8"}).trim():process.env.CHROME_FOR_TESTING;
  if (!executablePath||!fs.existsSync(executablePath)) throw Error("Chrome for Testing is required");
  const a=Array.from("甲乙丙丁戊己庚辛壬癸子丑",s=>"周练"+s),b=["补练甲","讲评乙","补练丙","补练丁"];
  const files=[handout("甲卷",1,a),handout("乙卷",21,b)];
  const browser=await chromium.launch({executablePath,headless:true});
  try {
    const ctx=await browser.newContext({offline:true,acceptDownloads:true,viewport:{width:1280,height:860}});
    const p=await ctx.newPage(),errors=[];
    p.setDefaultTimeout(25000);
    p.on("pageerror",e=>errors.push(e.message));
    p.on("console",m=>{if (m.type()==="error") errors.push(m.text().slice(0,120));});
    ctx.on("request",r=>{if (/^https?:/i.test(r.url())) errors.push(r.url());});
    const el=s=>p.locator(s),click=s=>el(s).click(),all=s=>el(s).allTextContents(),text=s=>el(s).innerText();
    const ready=()=>el("#results[aria-busy=false] .result-card").first().waitFor();
    const basket=()=>all("#basket-items .basket-title"),tags=()=>all("#results .tags .pill");
    const pick=i=>el("#results .pick").nth(i).click();
    async function select(file,count) {
      await el("#handout-select").selectOption({label:file.name+" · "+count+" 题"});
      await ready();assert.equal(await text("#count"),"找到 "+count+" 题");
    }
    async function checkSelection(expected,total=12) {
      assert.equal(await text("#batch-total"),"已勾选 "+expected.length+" / "+total+" 题");
      await el("#batch-rows .sequence-stem").filter({hasText:"读取题面"}).first().waitFor({state:"hidden"});
      assert.deepEqual(await all("#batch-rows .sequence-item:has(input:checked) .sequence-stem"),expected);
      assert.equal(await el("#apply-tag").isDisabled(),!expected.length);
    }
    async function tag(label) {
      await p.fill("#tag-text",label);await click("#apply-tag");await ready();
    }
    async function download(whole,expected) {
      const n=expected.length;
      await click(whole?"#save-whole":"#export");
      await el("#export-review[aria-busy=false]").waitFor();
      assert((await text("#send-total")).includes(whole?"全部 "+n+" 题":n+" 道题，来自 2 份文件"));
      assert.equal(await text("#save-bank"),(whole?"下载新题库":"下载中转题库")+" · "+n+" 题");
      const [d]=await Promise.all([p.waitForEvent("download"),click("#save-bank")]);
      const name=d.suggestedFilename(),buffer=fs.readFileSync(await d.path());
      assert(name.endsWith("·"+n+"题.qdb"));
      await click("#send-dialog [data-close]");
      return {file:{name,buffer,mimeType:"application/octet-stream"},expected};
    }

    await p.goto(pathToFileURL(path.resolve(process.argv[2])).href);await ready();
    await p.setInputFiles("#files",files);
    for (const file of files) {
      await el("#wsd-dialog[open] #wsd-label").filter({hasText:file.name}).waitFor();
      await click("#wsd-confirm");
    }
    await el("#load-box").filter({hasText:"新载入 2 份"}).waitFor();await ready();
    assert(await el("#handout-select").isVisible());assert(await el("#save-whole").isDisabled());
    await select(files[0],a.length);
    await pick(1);await pick(0);
    // The first screenful and the explicit all-pages action have different scopes.
    await click("#tag-matches");await checkSelection(a.slice(0,8));
    await click("#batch-all");await click("#batch-rows .sequence-more");await checkSelection(a);
    await click("#batch-none");await checkSelection([]);
    await click("#batch-page");await checkSelection(a.slice(0,8));
    await tag("首批");assert.deepEqual(await tags(),Array(8).fill("首批"));
    await click("#next");await ready();
    assert.deepEqual(await all("#results .question"),a.slice(8));assert.deepEqual(await tags(),[]);
    await click("#undo-tags");await ready();
    await click("#tag-matches");await checkSelection(a.slice(8));
    await click("#batch-rows .sequence-more");await checkSelection(a.slice(8));
    await tag("再练");assert.deepEqual(await tags(),Array(4).fill("再练"));
    await el("#results .favorite").first().click();await ready();
    await el("#results .edit-tags").nth(1).click();await tag("保留");
    await click("#undo-tags");await ready();
    assert.deepEqual(await all("#results .result-card:has(.favorite[aria-pressed=true]) .question"),[a[8]]);
    assert.deepEqual(await tags(),["保留"]);
    assert.deepEqual(await el("#results .result-card").nth(1).locator(".tags .pill").allTextContents(),["保留"]);
    // The basket still targets the picked order, even from the other page.
    const original=[a[1],a[0]];
    assert.deepEqual(await basket(),original);
    await click("#batch");await checkSelection(original,2);assert(await el("#batch-page").isHidden());
    await tag("篮中");await click("#prev");await ready();
    assert.deepEqual(await tags(),["篮中","篮中"]);
    assert.deepEqual(await all("#results .result-card:has(.tags .pill) .question"),a.slice(0,2));
    await click("#undo-tags");await ready();assert.deepEqual(await tags(),[]);
    assert.deepEqual(await basket(),original);

    // One of three matches is already picked. Append only the two remaining hits.
    await select(files[1],b.length);await pick(2);await p.fill("#search","补练");
    await el("#count").filter({hasText:"找到 3 题"}).waitFor();await ready();
    assert.equal(await text("#pick-hits"),"再选入 2 题");await click("#pick-hits");
    const picked=[...original,b[2],b[0],b[3]];
    assert.deepEqual(await basket(),picked);assert(await el("#pick-hits").isHidden());
    assert.equal(await text("#save-whole"),"另存整份 · 4 题");
    assert.equal(await text("#export-label"),"送回 EE · 篮中 5 题");
    const whole=await download(true,b),partial=await download(false,picked);
    assert.deepEqual(await basket(),picked);

    // Discard all staged files and verify the actual downloaded stems, answers and order.
    p.once("dialog",d=>d.accept());await click("#clear-picks");
    for (const {file,expected} of [whole,partial]) {
      await p.reload();await ready();await p.setInputFiles("#files",file);
      await el("#load-box").filter({hasText:"新载入"}).waitFor();await ready();await p.check("#answers");
      assert.deepEqual(await all("#results .question"),expected);
      assert.deepEqual(await all("#results details[open] .solution"),expected.map(t=>"答案"+t+"答"));
    }
    assert.deepEqual(errors,[]);
    console.log("Passed: paged tagging, selective undo, basket scope, full and filtered handout downloads.");
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
