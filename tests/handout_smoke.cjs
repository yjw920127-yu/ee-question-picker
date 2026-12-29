"use strict";
// node tests/handout_smoke.cjs EE-Picker.html
// Use the same synthetic documents as the worker tests, entirely in memory.
const assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {execFileSync}=require("node:child_process"),{pathToFileURL}=require("node:url");
const {chromium}=require("playwright");

function handout(name,lines=[]) {
  const python=process.env.PYTHON||(process.platform==="win32"?"python":"python3");
  const buffer=execFileSync(python,["-B","-c",`
import sys
from struct import pack
from test_handout_stage import tagged, unmarked
from test_wsd_document import document, page, paragraph
from test_wsd_import import sheet
from test_wsd_table import anchor, grid
import wsd, wsd_document

def unsupported():
    table = anchor(grid([paragraph("格", 4)], ids=(0,), span=2), 4)
    return document(page([paragraph("1.前题", 4), paragraph("2.含表题", 4), table, paragraph("3.后题", 4)]),
                    sheet=sheet(questions=()))

def classified():
    raw = sheet(questions=(1, 2, 3))
    pos = dict(wsd.read_stylesheet(wsd.R(raw, 0, wsd_document.VERSION), {})["_sections"])["parastyle"]
    styles = pack("<HH", 3, 3) + b"".join(pack("<HBI", i, 0, i << 16 | 8) for i in (1, 2, 3))
    return document(page([paragraph("甲题", 2, 1), paragraph("乙题", 1, 2), paragraph("丙题", 3, 3)]),
                    sheet=raw[:pos] + styles)

name, *lines = sys.argv[1:]
data = (document(page([paragraph(t, 4) for t in lines]), sheet=sheet(questions=()))
        if lines else {"tagged": tagged, "unmarked": unmarked, "classified": classified, "unsupported": unsupported}[name]())
sys.stdout.buffer.write(data)
`,name,...lines],{cwd:__dirname});
  return {name:name+".wsd",mimeType:"application/octet-stream",buffer};
}

async function run() {
  if (!process.argv[2]) throw Error("Pass the built HTML");
  const managed=path.join(os.homedir(),".local","ops","chrome-test","chrome.cjs");
  const executablePath=fs.existsSync(managed)?execFileSync("node",[managed],{encoding:"utf8"}).trim():process.env.CHROME_FOR_TESTING;
  if (!executablePath||!fs.existsSync(executablePath)) throw Error("Chrome for Testing is required");
  const tagged=handout("tagged"),unmarked=handout("unmarked");
  const browser=await chromium.launch({executablePath,headless:true});
  try {
    const ctx=await browser.newContext({offline:true,acceptDownloads:true,viewport:{width:1280,height:860}});
    const p=await ctx.newPage(),errors=[];
    p.setDefaultTimeout(25000);
    p.on("pageerror",e=>errors.push(e.message));
    p.on("console",m=>{if (m.type()==="error") errors.push(m.text().slice(0,120));});
    p.on("request",r=>{if (/^https?:/i.test(r.url())) errors.push(r.url());});
    const click=s=>p.locator(s).click(),text=s=>p.locator(s).innerText();
    const ready=()=>p.waitForSelector("#results[aria-busy=false] .result-card");
    const paragraph=n=>click('#wsd-paragraphs [data-number="'+n+'"]');
    const pair=async (stem,reply,role="answer")=>{
      await paragraph(stem);await click("#wsd-"+role);await paragraph(reply);
    };
    // Read each rendered number once, without KaTeX's duplicate accessibility text.
    const parts=(scope,selector)=>p.locator(scope).evaluateAll((rows,selector)=>rows.map(row=>
      Array.from(row.querySelectorAll(selector),part=>{
        const copy=part.cloneNode(true);
        for (const math of copy.querySelectorAll(".katex")) math.replaceWith(math.querySelector("annotation").textContent);
        return copy.textContent;
      })),selector);
    const load=async message=>{
      await p.locator("#load-box").filter({hasText:message}).waitFor();
      await ready();
    };
    async function checkCards(numbers,expected) {
      await p.check("#answers");
      assert.deepEqual(await p.locator(".result-card .source small").allTextContents(),numbers);
      const actual=await parts(".result-card",".question,details[open] .solution");
      assert.deepEqual(actual,expected);
    }
    async function checkBatch(button) {
      await click(button);await p.waitForSelector("#ai-dialog[open] #ai-samples input");
      assert.equal(await p.inputValue("#ai-scope"),"batch");
      assert.equal(await p.inputValue("#ai-limit"),"10");
      assert.equal(await p.isChecked("#ai-images"),false);
      assert.deepEqual(await p.locator("#ai-samples .parts").allTextContents(),["甲题","乙题","丙题"]);
      await click("#ai-close");
    }
    async function saveAndReopen(expected,excluded,batch=false) {
      const basket=()=>p.locator("#basket-items .basket-line small").allTextContents();
      const before=await basket();
      await click("#save-whole");
      assert.equal(await text("#send-title"),"另存本讲义题库");
      assert.equal(await text('label[for="transfer-name"]'),"新题库名称");
      assert((await text("#send-total")).includes("全部 "+expected.length+" 题"));
      await p.waitForSelector('#export-review[aria-busy="false"]');
      const [download]=await Promise.all([p.waitForEvent("download"),click("#save-bank")]);
      const name=download.suggestedFilename(),buffer=fs.readFileSync(await download.path());
      assert(name.endsWith("·"+expected.length+"题.qdb"));
      assert.match(await text("#export-state"),/我的题库.*添加或更新题库/);
      assert.equal(buffer.subarray(0,16).toString(),"SQLite format 3\0");
      for (const t of excluded) assert(!buffer.includes(Buffer.from(t,"utf16le")),t);
      if (batch) await checkBatch("#tag-exported");
      else await click("#send-dialog [data-close]");
      assert.deepEqual(await basket(),before);
      if (before.length) {
        p.once("dialog",d=>d.accept());
        await click("#clear-picks");
      }
      // Drop the worker and its staged bank. Only the downloaded bytes are available.
      await p.reload();await ready();
      await p.setInputFiles("#files",{name,buffer,mimeType:"application/octet-stream"});
      await load("新载入");
      assert(await p.isHidden("#handout-bar"));
      await checkCards(expected.map((_,i)=>"#"+(i+1)),expected);
    }
    await p.goto(pathToFileURL(path.resolve(process.argv[2])).href);await ready();
    assert((await p.getAttribute("#files","accept")).split(",").includes(".wsd"));
    await p.setInputFiles("#files",tagged);
    await p.waitForSelector("#wsd-dialog[open] #wsd-recognized");
    assert.match(await text("#wsd-summary"),/识别到 2 题.*1 题已跳过/);
    assert.match(await text("#wsd-warnings"),/第 2 题/);
    await click("#wsd-confirm");await load("新载入");
    assert.match(await text("#load-box"),/第 2 题已跳过/);
    assert.match(await text("#handout-tip"),/已跳过 1 题/);
    const auto=[["甲题","答案甲答"],["丙题","解析丙解"]];
    await checkCards(["#1","#3"],auto);
    await p.locator(".pick").nth(1).click();

    // Cancel a partially selected document without disturbing the previous selection.
    await p.setInputFiles("#files",unmarked);
    await paragraph(2);await click("#wsd-cancel");await load("已取消载入讲义");
    await checkCards(["#1","#3"],auto);
    assert.equal(await text("#basket-num"),"1");
    assert.equal(await p.locator(".picked .source small").innerText(),"#3");
    // Saving the whole handout must ignore both the filter and basket selection.
    await p.fill("#search","甲题");
    await p.locator("#count").filter({hasText:"找到 1 题"}).waitFor();await ready();
    await saveAndReopen(auto,["待核答案"]);

    await p.reload();await ready();
    await p.setInputFiles("#files",unmarked);
    await p.waitForSelector("#wsd-dialog[open] #wsd-editor");
    assert(await p.isDisabled("#wsd-confirm"));
    assert(await p.isDisabled('#wsd-paragraphs [data-number="5"]'));
    await paragraph(2);await paragraph(3);await click("#wsd-add");
    await paragraph(3);
    assert(await p.isDisabled("#wsd-confirm"));
    assert.match(await text("#wsd-state"),/已划给第 1 题/);
    await click("#wsd-undo");await paragraph(4);await click("#wsd-add");
    // Pair both questions with the separate answer key after marking all stems.
    await click('#wsd-groups [data-edit="0"]');
    await click("#wsd-answer");await paragraph(7);
    await click("#wsd-solution");await paragraph(8);await click("#wsd-add");
    await click('#wsd-groups [data-edit="1"]');
    await click("#wsd-answer");await paragraph(9);
    await click("#wsd-confirm");await load("新载入");
    const manual=[["甲题\n甲续行","答案甲答","解析甲解"],["乙题","答案乙答"]];
    await checkCards(["#1","#2"],manual);
    await saveAndReopen(manual,["练习标题","参考答案"]);

    // The automatic skip belongs only to the automatic selection.
    await p.reload();await ready();await p.setInputFiles("#files",tagged);
    await click("#wsd-manual");
    assert.doesNotMatch(await text("#wsd-dialog"),/跳过/);
    await click("#wsd-auto");assert.match(await text("#wsd-warnings"),/第 2 题已跳过/);
    await click("#wsd-manual");
    await pair(1,2);await click("#wsd-add");await pair(5,6,"solution");
    assert.doesNotMatch(await text("#wsd-dialog"),/跳过/);
    await click("#wsd-confirm");await load("新载入");
    await checkCards(["#1","#2"],auto);
    assert.doesNotMatch(await p.textContent("#load-box"),/跳过/);
    assert.doesNotMatch(await text("#handout-tip"),/跳过/);
    await click("#save-whole");assert.doesNotMatch(await text("#raw-tip"),/跳过/);
    await click("#send-dialog [data-close]");

    await p.reload();await ready();
    const lines=["1.甲题","2.乙题","3.丙题","1.25米","1.甲答","2.乙答","8.异号答案"];
    const numbered=handout("numbered",lines),strip="#wsd-strip-numbers";
    const preview=async ()=>(await parts("#wsd-paragraphs button",".parts")).flat();
    const openNumbered=async ()=>{
      await p.setInputFiles("#files",numbered);await p.waitForSelector(strip);
      assert.equal(await p.isChecked(strip),false);
      assert.deepEqual(await preview(),lines);
    };
    await openNumbered();await p.check(strip);await click("#wsd-close");
    await load("已取消载入讲义");await openNumbered();
    for (let n=1;n<=3;n++) {await pair(n,n+4);await click("#wsd-add");}
    await paragraph(4);
    assert.deepEqual(await preview(),lines);
    await p.check(strip);
    assert.deepEqual(await preview(),["甲题","乙题","丙题","1.25米","甲答","乙答","8.异号答案"]);
    await p.uncheck(strip);assert.deepEqual(await preview(),lines);
    await p.check(strip);await click("#wsd-confirm");await load("新载入");
    const cleaned=[["甲题","答案甲答"],["乙题","答案乙答"],["丙题","答案8.异号答案"],["1.25米"]];
    await checkCards(["#1","#2","#3","#4"],cleaned);
    await saveAndReopen(cleaned,["1.甲题","2.乙题","3.丙题","1.甲答","2.乙答"]);

    // A bad table must leave the manual selection intact for correction and retry.
    await p.reload();await ready();await p.setInputFiles("#files",handout("unsupported"));
    await paragraph(1);await click("#wsd-add");
    await paragraph(2);await paragraph(3);await click("#wsd-add");
    await paragraph(4);await p.check(strip); // Submit the last stem without saving it separately.
    const groups=()=>p.locator("#wsd-groups small").allTextContents();
    assert.deepEqual(await groups(),["题干 1","题干 2–3"]);
    assert.equal(await text("#wsd-confirm"),"载入 3 题");
    await click("#wsd-confirm");
    await p.locator("#wsd-state, #load-box").filter({hasText:/第 2 题.*表格/}).first().waitFor();
    assert(await p.isVisible("#wsd-dialog[open] #wsd-editor"),await text("#load-box"));
    assert.match(await text("#wsd-state"),/第 2 题/);
    assert.deepEqual(await groups(),["题干 1","题干 2–3","题干 4"]);
    assert(await p.isChecked(strip));assert(await p.isEnabled('#wsd-groups [data-edit="0"]'));
    await click('#wsd-groups [data-remove="1"]');await click("#wsd-confirm");await load("新载入");
    await checkCards(["#1","#2"],[["前题"],["后题"]]);

    // Native classes follow the stem styles, deliberately out of ordinal order.
    await p.reload();await ready();await p.setInputFiles("#files",handout("classified"));
    await click("#wsd-confirm");await load("新载入");
    const all=["二类题","一类题","三类题"];
    const classes=async (expected,filter)=>{
      if (filter) await click('#ee-classes button[data-ee-class="'+filter+'"]');
      await ready();
      assert.deepEqual(await p.locator(".result-card .source .ee-class:visible").allTextContents(),expected);
      assert.equal(await p.locator(".result-card").count(),expected.length);
    };
    await classes(all);await checkBatch("#tag-loaded");
    await classes(["一类题"],1);await classes(["一类题","三类题"],3);await classes(all,"all");
    await classes(["二类题"],2);await click("#clear-filters");await classes(all);
    await classes(["三类题"],3);
    await saveAndReopen([["甲题"],["乙题"],["丙题"]],[],true);await classes(all);

    // A reply for the basket must not silently accept an earlier, checked draft.
    await p.evaluate(()=>{Object.defineProperty(navigator,"clipboard",{value:{writeText:async()=>{}}});});
    const paste=async (stem,tag)=>{
      await click("#ai-manual summary");await click("#ai-copy");
      const prompt=await p.inputValue("#ai-prompt"),batch=prompt.match(/EE-[-a-f0-9]+/)[0];
      assert.deepEqual(JSON.parse(prompt.split("\n").at(-1)).items,[{id:1,stem}]);
      await p.fill("#ai-paste",JSON.stringify({batch,items:[{id:1,tags:[tag]}]}));
      await click("#ai-parse");await p.waitForSelector("#ai-review");
    };
    const proposals=()=>p.locator("#ai-proposals .ai-entry").evaluateAll(rows=>rows.map(row=>[
      row.querySelector("strong").textContent.split(" · ").at(-1),
      row.querySelector("input.text").value,row.querySelector("input[type=checkbox]").checked]));
    await click("#tag-loaded");
    const choices=p.locator("#ai-samples input");
    await choices.nth(1).uncheck();await choices.nth(2).uncheck();
    await paste("甲题","旧建议");await p.fill("#ai-proposals input.text","旧草稿");await click("#ai-close");
    await p.locator(".pick").nth(2).click();await click("#tag-loaded");
    await p.waitForSelector("#ai-samples input");
    assert.equal(await p.inputValue("#ai-scope"),"batch");
    await p.selectOption("#ai-scope","basket");await p.waitForSelector("#ai-tag:enabled");
    await paste("丙题","篮中建议");
    assert.deepEqual(await proposals(),[["#3","篮中建议",true]]);
    await click("#ai-accept");await p.locator("#ai-dialog[open]").waitFor({state:"detached"});await ready();
    assert.deepEqual(await p.locator(".result-card .tags .pill").allTextContents(),["篮中建议"]);
    assert.equal(await text(".picked .tags .pill"),"篮中建议");
    await click("#ai-open");await p.waitForSelector("#ai-review");
    assert.deepEqual(await proposals(),[["#1","旧草稿",true]]);
    await click("#ai-close");await p.locator(".picked .pick").click();

    // Same file and question number. Only an identical native stem merits a review.
    await p.reload();await ready();
    const revision=async (stem,answer)=>{
      await p.setInputFiles("#files",handout("revision",[stem,answer]));
      await pair(1,2);await click("#wsd-confirm");await load("新载入");
      await checkCards(["#1"],[[stem,"答案"+answer]]);
    };
    const review=p.getByRole("button",{name:"核对旧标记",exact:true});
    const tags=()=>p.locator(".result-card .tags .pill").allTextContents();
    const star=()=>p.getAttribute(".result-card .favorite","aria-pressed");
    await revision("原题干","原答案");
    await click(".favorite");await ready();await click(".edit-tags");
    await p.fill("#tag-text","随堂讲评");await click("#apply-tag");await ready();
    assert.deepEqual(await tags(),["随堂讲评"]);assert.equal(await star(),"true");
    p.once("dialog",d=>d.accept());
    await revision("原题干","订正答案");
    assert.deepEqual(await tags(),[]);assert.equal(await star(),"false");
    assert.equal(await review.count(),1);await review.click();
    assert(await p.isVisible("#prior-star"));assert.equal(await p.isChecked("#prior-star"),false);
    assert.equal(await text("#tag-options .previous"),"随堂讲评");
    await click("#tag-options .previous");assert.deepEqual(await tags(),[]);
    await click("#apply-tag");await ready();
    assert.deepEqual(await tags(),["随堂讲评"]);assert.equal(await star(),"false");
    assert.equal(await review.count(),0);
    p.once("dialog",d=>d.accept());
    await revision("另一道题","订正答案");
    assert.equal(await review.count(),0);assert.deepEqual(await tags(),[]);assert.equal(await star(),"false");
    assert.deepEqual(errors,[]);
    console.log("PASS • offline WSD recognition, skip warnings, cancel, manual ranges, answer key, printed numbers, manual retry, EE classes, batch previews, basket draft isolation, QDB round-trips and mark review");
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
