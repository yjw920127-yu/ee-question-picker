"use strict";
// Offline browser regression with the public fixture only. No live API.
const assert=require("node:assert/strict"),path=require("node:path"),fs=require("node:fs"),os=require("node:os");
const {execFileSync}=require("node:child_process"),{pathToFileURL}=require("node:url");
const {chromium}=require("playwright");
async function run() {
  if (!process.argv[2]) throw Error("Pass the built HTML");
  const managed=path.join(os.homedir(),".local","ops","chrome-test","chrome.cjs");
  const executablePath=fs.existsSync(managed)?execFileSync("node",[managed],{encoding:"utf8"}).trim():process.env.CHROME_FOR_TESTING;
  if (!executablePath||!fs.existsSync(executablePath)) throw Error("Chrome for Testing is required");
  const b=await chromium.launch({executablePath,headless:true});
  try {
    const ctx=await b.newContext({offline:true,acceptDownloads:true,viewport:{width:1280,height:860}});
    const p=await ctx.newPage(),errors=[],external=[];
    p.setDefaultTimeout(25000);
    p.on("pageerror",e=>errors.push(e.message));
    p.on("console",m=>{if(m.type()==="error")errors.push(m.text().slice(0,120));});
    p.on("request",r=>{if(/^https?:/.test(r.url()))external.push(r.url());});
    p.on("dialog",d=>d.accept());
    const click=s=>p.locator(s).first().click(),txt=async s=>p.locator(s).first().innerText();
    const wait=(sel,part)=>p.waitForFunction(([s,t])=>document.querySelector(s)?.innerText.includes(t),[sel,part]);
    const ready=()=>p.waitForSelector("#results[aria-busy=false] .result-card");
    const close=dialog=>click(dialog+" [data-close]");
    const download=async sel=>{
      const [d]=await Promise.all([p.waitForEvent("download"),click(sel)]);
      const bytes=fs.readFileSync(await d.path());return {bytes,name:d.suggestedFilename()};
    };
    await p.goto(pathToFileURL(path.resolve(process.argv[2])).href);await ready();
    assert.equal(await p.locator(".result-card").count(),6);
    assert.equal(await p.locator(".formula-error").count(),0);
    // Fail the initial transfer, then the runtime unpack. A third attempt
    // must still start the real local worker without a page reload.
    const retry=await p.evaluate(async()=>{
      const errors=[],request={kind:"drop",ids:[]};
      try {await eeRuntime.run({...request,uncloneable:()=>0});} catch {errors.push("post");}
      const archive=document.getElementById("ee-runtime"),original=archive.textContent;
      archive.textContent="AA==";
      try {await eeRuntime.run(request);} catch(e) {errors.push(e.message);}
      finally {archive.textContent=original;}
      await eeRuntime.run(request);
      return errors;
    });
    assert.equal(retry[0],"post");assert.match(retry[1],/未能启动/);
    const numbers=()=>p.locator(".result-card .source small").allTextContents();
    await p.fill("#search","点积");await wait("#formula-tab","相关公式 1");await ready();
    assert.equal(await txt("#text-tab"),"文字命中 0");
    assert.equal(await p.getAttribute("#formula-tab","aria-pressed"),"true");
    assert.deepEqual(await numbers(),["#5"]);
    await click(".edit-tags");await p.waitForSelector("#tag-stem .katex");
    assert.equal(await p.locator("#tag-stem .formula-error").count(),0);
    assert.equal(await txt("#tag-stem .parts"),await txt(".result-card .question"));
    await close("#tags-dialog");await click("#clear-filters");await ready();
    assert.equal(await p.locator(".result-card").count(),6);
    await click("#ai-open");await click("#ai-tag");await p.waitForSelector("#ai-samples input");
    await click("#ai-manual summary");await click("#ai-copy");
    const prompt=await p.inputValue("#ai-prompt"),batch=prompt.match(/EE-[0-9a-f-]+/)[0];
    const items=[6,5,4,3,2,1].map(id=>({id,tags:["建议"+id]}));
    await p.fill("#ai-paste",JSON.stringify({batch:"EE-other",items}));await click("#ai-parse");
    await wait("#ai-state","不符");
    await p.fill("#ai-paste",JSON.stringify({batch,items}));await click("#ai-parse");await wait("#ai-pending","6");
    await click("#ai-none");await click("#ai-proposals input[type=checkbox]");
    await p.locator("#ai-proposals .text").nth(1).fill("手动修订");
    await click("#ai-accept");await wait("#ai-pending","5");
    assert.equal(await p.locator("#ai-proposals input:checked").count(),0);
    assert.equal(await p.locator("#ai-proposals .text").first().inputValue(),"手动修订");
    await click("#ai-close");await ready();assert((await txt(".result-card .tags")).includes("建议1"));
    for (const i of [4,2,0]) await p.locator(".pick").nth(i).click();
    await click("#export");const {bytes,name}=await download("#save-bank");
    assert(name.endsWith("3题.qdb"));assert.equal(bytes.subarray(0,15).toString(),"SQLite format 3");
    await close("#send-dialog");
    const sample={name:"sample.qdb",buffer:bytes,mimeType:"application/octet-stream"};
    const open=async()=>{await p.setInputFiles("#files",sample);await wait("#load-box","新载入");await ready();};
    await open();assert.equal(await p.locator(".result-card").count(),3);
    assert((await txt(".source")).includes("sample"));
    const stems=await p.locator(".result-card .question").allTextContents();
    await click(".edit-tags");await p.fill("#tag-text","数量积，基础，随堂测");await click("#apply-tag");await ready();
    for (const i of [2,0]) await p.locator(".pick").nth(i).click();
    await click("#batch");await p.fill("#tag-text","周五");await click("#apply-tag");await ready();
    const cardTags=()=>p.locator(".result-card").evaluateAll(cards=>cards.map(card=>
      Array.from(card.querySelectorAll(".tags .pill"),el=>el.textContent)));
    const previous=await cardTags();
    assert.deepEqual(previous,[["数量积","基础","随堂测","周五"],[],["周五"]]);
    await click("#batch");await click("#batch-none");
    await p.locator("#batch-rows input").nth(1).check();
    assert.equal(await txt("#batch-total"),"已勾选 1 / 2 题");
    await p.fill("#tag-text","复习");await click("#apply-tag");await ready();
    const tagged=[[...previous[0],"复习"],previous[1],previous[2]];
    assert.deepEqual(await cardTags(),tagged);

    // No single field uniquely identifies the first question.
    const sources=[
      {period:"2027届",place:"青禾中学",exam:"期末"},
      {period:"2027届",place:"青禾中学",exam:"期中"},
      {period:"2028届",place:"南禾中学",exam:"期末"}
    ];
    for (const [i,fields] of sources.entries()) {
      await p.locator(".edit-source").nth(i).click();await wait("#source-original","没有识别到题头来源");
      for (const [key,value] of Object.entries(fields)) await p.fill("#source-"+key,value);
      await click("#apply-tag");await ready();
    }
    assert.deepEqual(await cardTags(),tagged);
    assert.deepEqual((await p.locator(".tag-filter span").allTextContents()).sort(),tagged[0].slice().sort());
    await click("#source-toggle");
    const filterSource=async (field,value)=>{
      await click('[data-field="'+field+'"] .source-chip:has-text("'+value+'")');await ready();
    };
    await filterSource("period","2027届");
    assert.deepEqual(await numbers(),["#1","#2"]);
    await filterSource("exam","期末");assert.deepEqual(await numbers(),["#1"]);
    await filterSource("period","2027届");assert.deepEqual(await numbers(),["#1","#3"]);
    await filterSource("place","青禾中学");assert.deepEqual(await numbers(),["#1"]);
    await click("#clear-source");await ready();await click("#source-toggle");
    assert.deepEqual(await numbers(),["#1","#2","#3"]);
    await click('.tag-filter:has-text("基础")');await click('.tag-filter:has-text("周五")');await wait("#count","找到 1 题");
    assert.equal(await txt("#basket-num"),"2");
    await click("#save-list");await p.fill("#list-name","示例题单");await click("#keep-list");await wait("#list-notice","已保存");
    const checkOrder=async()=>{
      const heads=p.locator("#list-recent .sequence-head > span:first-child");
      await heads.nth(1).waitFor();
      assert.deepEqual(await heads.allTextContents(),["sample · #3","sample · #1"]);
    };
    const checkPreview=async()=>{
      assert.equal(await txt("#list-recent h3"),"示例题单");await checkOrder();
      const parts=p.locator("#list-recent .sequence-stem .parts");
      await parts.nth(1).waitFor();assert.deepEqual(await parts.allTextContents(),[stems[2],stems[0]]);
    };
    await checkPreview();
    await close("#lists-dialog");await click("#manage");
    const result=JSON.parse((await download("#save-tags")).bytes.toString());
    assert.equal(result.lists.length,1);assert.equal(result.entries.length,2);
    assert.deepEqual(result.lists[0].items.map(item=>item.number),["3","1"]);
    assert.deepEqual(result.sourceEdits.map(({revision,origins,...fields})=>fields),sources);
    for (const {number,revision,origin} of result.lists[0].items) {
      assert.deepEqual(result.sourceEdits[number-1].origins,[origin]);
      assert.equal(result.sourceEdits[number-1].revision,revision);
      assert.deepEqual(result.entries.find(entry=>entry.revision===revision).tags,tagged[number-1]);
    }
    assert(!JSON.stringify(result).includes("已知函数"));
    await close("#manage-dialog");await click("#clear-picks");
    await p.reload();await ready();await click("#resume-lists");await click(".list-details summary");
    await checkOrder();
    assert.equal(await p.locator("#list-recent .unavailable").count(),2);
    assert.equal(await p.locator("#list-recent .sequence-stem").count(),0);
    await click(".list-reopen");await wait("#required-books","sample.qdb");await open();
    await wait("#list-load-state","新载入");await checkPreview();
    await close("#lists-dialog");
    assert.deepEqual(await cardTags(),tagged);
    assert.deepEqual(await p.locator(".edit-source").allTextContents(),sources.map(s=>Object.values(s).join(" · ")));
    await p.reload();await ready();await open();await click("#lists");await click(".list-tools .muted");
    assert((await txt(".basket-line small")).includes("#3"));assert.equal(await txt("#basket-num"),"2");
    await p.setViewportSize({width:375,height:790});await click("#view-basket");await click("#export");
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),375);
    await close("#send-dialog");await close("#drawer");
    assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
    console.log("PASS • offline browser, formula search, prompt round-trip, preview, export, partial tags, source filters, backup, list recovery and narrow view");
  } finally {await b.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
