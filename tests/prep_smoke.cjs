"use strict";
// Open the bundled example as an ordinary file in a fresh, offline browser.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {execFileSync}=require("node:child_process"),{pathToFileURL}=require("node:url");
const {chromium}=require("playwright");
async function run() {
  if (!process.argv[2]) throw Error("Pass the built HTML");
  const managed=path.join(os.homedir(),".local","ops","chrome-test","chrome.cjs");
  const executablePath=fs.existsSync(managed)?execFileSync("node",[managed],{encoding:"utf8"}).trim():process.env.CHROME_FOR_TESTING;
  if (!executablePath||!fs.existsSync(executablePath)) throw Error("Chrome for Testing is required");
  const sample=path.resolve(__dirname,"../examples/practice.qdb"),original=fs.readFileSync(sample);
  const browser=await chromium.launch({executablePath,headless:true});
  try {
    const ctx=await browser.newContext({offline:true,serviceWorkers:"block",acceptDownloads:true,viewport:{width:1400,height:900}});
    const p=await ctx.newPage(),issues=[],q=s=>p.locator(s);
    p.setDefaultTimeout(25000);
    p.on("request",r=>{if (/^https?:/.test(r.url())) issues.push("network");});
    p.on("pageerror",e=>issues.push(e.message));
    p.on("dialog",d=>d.accept());
    const click=s=>q(s).first().click(),close=id=>click("#"+id+"-dialog [data-close]");
    const wait=(s,text)=>q(s).filter({hasText:text}).first().waitFor();
    const expectOrder=async ids=>{
      const actual=await q("#basket-items .basket-line small").allTextContents();
      assert.deepEqual(actual.map(n=>Number(n.split("#").at(-1))),ids);
    };
    const visible=async ids=>{
      await p.waitForFunction(nums=>{
        const el=document.getElementById("results");
        const found=Array.from(el.querySelectorAll(".result-card .source small"),n=>Number(n.textContent.slice(1)));
        return el.getAttribute("aria-busy")==="false"&&JSON.stringify(nums)===JSON.stringify(found);
      },ids);
    };
    const card=id=>q(".result-card").filter({has:p.getByText("#"+id,{exact:true})});
    const choose=id=>card(id).locator(".pick").click();
    const all=[1,2,3,4,5,6],old=[4,1,5],next=[3,1,6];
    await p.goto(pathToFileURL(path.resolve(process.argv[2])).href);await visible(all);
    await p.setInputFiles("#files",sample);await wait("#load-box","新载入");await visible(all);
    for (const n of old) await choose(n);
    await click("#save-list");await p.fill("#list-name","上周");await click("#keep-list");
    await wait("#list-notice","已保存");await close("lists");await visible(all);
    await card(1).locator(".list-membership").click();
    await wait("#membership-lists","第 2 题");await close("membership");
    await click("#lists");await click(".list-fork");await visible([2,3,6]);await expectOrder(old);
    assert.equal(await q(".basket-row.from-prior-list").count(),3);
    await q(".basket-title").nth(1).click();await wait("#held-title","第 2 题");
    await wait("#held-body .hint","#1");await close("held");await visible([2,3,6]);
    const replace=async(index,id)=>{
      await q(".replace-pick").nth(index).click();
      assert.equal(await card(id).locator(".pick").innerText(),"换到第 "+(index+1)+" 题");
      await choose(id);
    };
    await replace(0,3);await replace(2,6);await expectOrder(next);
    await click("#replace-undo");await expectOrder([3,1,5]);
    await click("#replace-undo");await expectOrder(old);
    await replace(0,3);await replace(2,6);
    await click("#save-list");assert.notEqual(await p.inputValue("#list-name"),"上周");
    await p.fill("#list-name","上周");await click("#keep-list");await wait("#list-notice","原题单会保留");
    await p.fill("#list-name","这周");await click("#keep-list");await wait("#list-notice","已保存");
    await close("lists");await click("#history-toggle");
    await q("#history-choices label").filter({hasText:"这周"}).locator("input").check();
    await visible([2]);await wait("#history-summary","已避开 5 道同版题");await expectOrder(next);
    await p.fill("#search","#3");await visible([]);await click(".no-result button");
    await visible([3]);assert.equal(await p.inputValue("#search"),"#3");await expectOrder(next);
    await click("#manage");await wait("#backup-status","建议导出");
    const [download]=await Promise.all([p.waitForEvent("download"),click("#save-tags")]);
    const data=JSON.parse(fs.readFileSync(await download.path(),"utf8"));
    assert.deepEqual(data.lists.map(l=>[l.name,l.items.map(r=>+r.number)]),[["上周",old],["这周",next]]);
    await wait("#backup-status","内容未变");await close("manage");
    // Merging a backup keeps active filters in the same personal library.
    await click("#clear-filters");await visible(all);
    await click("#history-toggle");
    await q("#history-choices label").filter({hasText:"上周"}).locator("input").check();
    await visible([2,3,6]);await click("#manage");
    await p.setInputFiles("#tags-file",await download.path());
    await wait("#restore-summary","新增 0 份题单");await click("#confirm-restore");
    await wait("#marks-state","已合并备份");await close("manage");
    assert(await q("#history-active").isVisible(),"reimport cleared the active exclusion");
    await visible([2,3,6]);await expectOrder(next);
    await p.reload();await wait("#resume-lists","2 份个人题单");
    await click("#manage");await wait("#backup-status","内容未变");
    assert.deepEqual(fs.readFileSync(sample),original);assert.deepEqual(issues,[]);
    console.log("PASS • list reuse, exclusions, preview, in-place changes, undo, original protection and backup");
  } finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
