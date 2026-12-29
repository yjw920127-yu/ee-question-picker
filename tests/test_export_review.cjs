"use strict";
// Synthetic data only. Exercise the local renderer without a project build or a worker.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {execFileSync}=require("node:child_process"),{chromium}=require("playwright");

async function test() {
  const root=path.join(__dirname,".."),managed=path.join(os.homedir(),".local","ops","chrome-test","chrome.cjs");
  const executablePath=fs.existsSync(managed)?execFileSync("node",[managed],{encoding:"utf8"}).trim():process.env.CHROME_FOR_TESTING;
  if (!executablePath||!fs.existsSync(executablePath)) throw Error("Chrome for Testing is required");
  const browser=await chromium.launch({executablePath,headless:true});
  try {
    const ctx=await browser.newContext({offline:true}),p=await ctx.newPage(),errors=[];
    p.setDefaultTimeout(5000);
    p.on("pageerror",e=>errors.push(e.message));
    p.on("request",r=>{if (/^https?:/i.test(r.url())) errors.push(r.url());});
    await p.setContent(`<dialog id="send-dialog"><div class="dbody"><section id="export-review" hidden></section></div>
      <div class="dfoot"><button id="save-bank">下载中转题库</button></div></dialog>`);
    for (const file of ["picker.css","export_review.css"]) await p.addStyleTag({path:path.join(root,file)});
    for (const file of ["vendor/katex/katex.min.js","library.js","render.js","export_review.js"])
      await p.addScriptTag({path:path.join(root,file)});
    await p.evaluate(()=>{
      $("send-dialog").showModal();
      window.rows=Array.from({length:300},(_,i)=>({uid:"row"+i,id:String(350-i),plain:"检索文字"+i,
        fileBase:i===1?"练习.wsd":"代数",book:i===1?"练习.wsd":"代数 · 春季"}));
      window.clean={stem:"题面 $x$",answer:"",solution:"",notes:[],images:[]};
      const pic={data:'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="32" height="12"/>',field:"stem",option:"A"};
      window.sample=[
        {...clean,images:[pic]},
        {...clean,notes:["表格已展开为文字，请核对列序","含特殊符号，请对照原题"],answer:"答案",
          solution:"解析 $\\badcommand$",images:[pic,{...pic,field:"answer"},{...pic,field:"solution"}]},
        {...clean,notes:["有配图无法预览，请在 EE 看原图"]},
        {...clean,images:[{...pic,preview:"EMF"}]},
        {...clean,notes:["原生绘图为近似预览，请在 EE 核对"],images:[{...pic,preview:"原生绘图"}]},
        {...clean,notes:["选项附近有配图，请核对图与选项的对应关系","行内图移到了文字下方，请在 EE 核对位置"]},
        {...clean,answer:"$x"},
        {...clean,stem:"\\(\\badcommand\\)"},
      ];
      window.showPart=(value,images,field)=>{
        const box=localMath(value);
        for (const im of images.filter(im=>im.field===field)) {
          const button=node("button",null,"picture-thumb"),img=node("img");
          img.src=im.data;button.append(img);box.append(button);
        }
        return box;
      };
      window.previews=async batch=>new Map(batch.map(r=>[r.uid,sample[rows.indexOf(r)]||clean]));
    });
    const state=()=>p.locator("#export-review-status").innerText();
    const details=p.locator(".review-item"),preview=p.locator(".review-preview");
    await p.evaluate(()=>reviewExport([],{previews,showPart}));assert.match(await state(),/暂无/);
    await p.evaluate(()=>reviewExport([rows[0]],{previews,showPart}));assert.match(await state(),/未发现/);
    await p.evaluate(()=>reviewExport(rows.slice(0,8),{previews,showPart}));
    assert.deepEqual(await details.evaluateAll(els=>els.map(e=>e.dataset.order)),["2","3","4","5","6","7","8"]);
    assert.equal(await preview.count(),0);assert.equal(await p.locator("#export-review img").count(),0);
    const text=await details.allTextContents();
    assert.match(text[0],/练习.wsd.*分题编号 #349.*表格.*特殊符号.*解析中的公式/);
    assert.match(text[1],/代数.qdb · 春季.*原库编号 #348.*无法预览/);
    assert.match(text[2],/EMF/);assert.equal(text[3].match(/原生绘图/g).length,1);
    assert.match(text[4],/选项.*行内图/);assert.match(text[5],/答案中的公式/);assert.match(text[6],/题面中的公式/);
    await details.first().locator("summary").click();
    await preview.locator(".formula-error").waitFor();
    assert.equal(await preview.locator(".parts").count(),3);assert.equal(await preview.locator("img").count(),3);
    await details.nth(1).locator("summary").click();
    await p.waitForFunction(()=>document.querySelectorAll(".review-preview").length===1&&
      !!document.querySelector('[data-order="3"] .review-preview .parts'));
    assert.equal(await p.locator("#export-review img").count(),0);
    await p.setViewportSize({width:320,height:640});
    await details.last().locator("summary").click();
    await details.last().locator(".review-preview .parts").waitFor();
    assert(await details.last().locator(".review-preview").evaluate(el=>
      el.getBoundingClientRect().top<document.getElementById("export-review-list").getBoundingClientRect().bottom));
    assert(await p.evaluate(()=>["send-dialog","export-review-list"].every(id=>$(id).scrollWidth<=$(id).clientWidth+1)));

    // A valid PNG signature alone does not make a displayable image.
    await p.evaluate(()=>reviewExport(rows.slice(0,2),{showPart,previews:async batch=>
      new Map(batch.map((row,i)=>[row.uid,{...clean,images:[{field:"stem",data:i?
        "data:image/png;base64,iVBORw0KGgo=":document.createElement("canvas").toDataURL()}]}]))}));
    assert.equal(await details.count(),1);assert.equal(await details.getAttribute("data-order"),"2");
    assert.match(await details.innerText(),/配图无法预览/);

    // A rejected batch must not turn its readable neighbours into false positives.
    await p.evaluate(()=>reviewExport(rows.slice(8,16),{showPart,previews:async batch=>{
      if (batch.includes(rows[9])) throw Error();
      return previews(batch);
    }}));
    assert.equal(await details.count(),1);assert.equal(await details.getAttribute("data-order"),"2");
    await details.locator("summary").click();await preview.getByText(/暂时无法读取/).waitFor();
    await p.evaluate(()=>reviewExport([rows[0]],{showPart,previews:async()=>new Map()}));
    assert.match(await state(),/无法读取/);

    // Close while waiting, reopen with a different list, then finish the old job.
    await p.evaluate(()=>{
      window.oldJob=reviewExport(rows,{showPart,previews:batch=>new Promise(resolve=>{
        window.release=()=>resolve(previews(batch));
      })});
    });
    await p.waitForFunction(()=>!!window.release);
    assert.equal(await p.getAttribute("#export-review","aria-busy"),"true");
    assert(await p.isEnabled("#save-bank"));
    await p.evaluate(async()=>{
      clearExportReview();await reviewExport([rows[0]],{previews,showPart});
      release();await oldJob;
    });
    assert.match(await state(),/未发现/);assert.equal(await details.count(),0);

    const sizes=await p.evaluate(async()=>{
      const sizes=[];
      await reviewExport(rows,{showPart,previews:async batch=>{
        sizes.push(batch.length);
        return new Map(batch.map(r=>[r.uid,sample[1]]));
      }});
      return sizes;
    });
    assert.equal(sizes.reduce((n,v)=>n+v,0),300);assert(Math.max(...sizes)<=8);
    assert.equal(await details.count(),300);assert.equal(await preview.count(),0);
    assert.equal(await p.locator("#export-review .katex,#export-review img").count(),0);
    await p.evaluate(()=>clearExportReview());assert(await p.locator("#export-review").isHidden());
    assert.deepEqual(errors,[]);
    console.log("Offline export review passed");
  } finally {await browser.close();}
}
test().catch(e=>{console.error(e);process.exitCode=1;});
