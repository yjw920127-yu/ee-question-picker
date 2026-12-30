"use strict";
function makeAssistant({shelf,store,mark,earlier,viewPictures,showPart,known,dataRows,filtered,applyPlan,applyTags,note,button,readOriginals}) {
  const modal=$("ai-dialog"),typed=$("ai-query-text"),services=Assistant.services;
  // Exporting a demo question preserves its revision. Keep all review state separate.
  const inbox=()=>({pending:new Map(),drafts:new Map(),skipped:new Set()});
  const demo=inbox(),personal=inbox();
  const unchecked=new Set(),sessionDrafts=new Set();
  let recent=null;
  let saving=false,draftReady=true,editTimer;
  let settings=null,mode="find",plan=null,busy=false,request=null,sequence=0,prepared=null,manual=null;
  let candidates=[],edits=[],recoverable=true,scanCursor=new Map(),tally=0,batch=null;
  const currentInbox=()=>shelf.practice?demo:personal;
  const imagesOn=()=>mode==="tag"&&$("ai-images").checked;
  const imageCount=rows=>rows.reduce((n,r)=>n+(r.figures?.length||0),0);
  const manualHint="手动复制仅支持文字. 请关闭「允许 AI 看题干图」，再从无图题中选择.";
  const copyHint=$("ai-copy-hint").textContent;
  const inBatch=()=>batch&&$("ai-scope").value==="batch";
  const unmarked=r=>!mark(r).tags.length&&!earlier(r).length;
  // Prefer an available original over an identical search-only copy, in
  // both the outgoing preview and the teacher's pending review.
  function preferred(rows) {
    const found=new Map();
    for (const r of rows) if (!found.has(r.revision)||found.get(r.revision).indexOnly) found.set(r.revision,r);
    return found;
  }
  const openItems=()=>{
    const seen=preferred(inBatch()?batch.rows:dataRows());
    return [...currentInbox().pending].filter(([id])=>seen.has(id)&&(!recent||sessionDrafts.has(id)))
      .map(([id,tags])=>({row:seen.get(id),tags}));
  };
  function state(msg="",problem=false,scroll=false) {
    const el=$("ai-state");el.textContent=msg;el.hidden=!msg;el.classList.toggle("error",problem);
    if (msg&&scroll) el.scrollIntoView({block:"nearest"});
  }
  function counts() {
    const n=openItems().length;
    $("ai-number").textContent=String(n);$("ai-number").hidden=!n;
    $("ai-pending").textContent=(inBatch()||recent?"本批待确认":"待确认")+(n?"（"+n+"）":"");
    $("ai-label").hidden=!dataRows().some(r=>!mark(r).tags.length);
  }
  function connection() {
    $("ai-channel").textContent=settings?"本页已启用　"+new URL(settings.address).host+"　·　"+settings.model+"　·　每次最多 "+Assistant.outputLimit(settings)+" 个输出 token，按平台计费":
      imagesOn()?"看图需启用支持图像的兼容接口并填写自己的 Key. "+manualHint:"未启用接口. 找题和建议标签都可以手动复制，无需 Key.";
    $("ai-settings").textContent=settings?"接口设置":"设置接口";
    $("ai-disconnect").disabled=!settings;
  }
  function addressInfo() {
    const config=services[$("ai-service").value];
    $("ai-address-line").hidden=!!config.address;
    $("ai-address").value=config.address;
    $("ai-model").value=config.model;
    updateTarget();
  }
  function updateTarget() {
    let address="";
    try {address=Assistant.endpoint($("ai-address").value);} catch {}
    $("ai-destination").textContent=address?"只有你点发送时，Key 和预览的内容才会发往 "+address+" . 请确认这是你信任的服务.":
      "支持允许浏览器跨域访问的 OpenAI 兼容 Chat Completions 接口，仅限 HTTPS.";
  }
  function configure(on) {
    $("ai-config").hidden=!on;
    $("ai-key").value="";
    if (on) {
      $("ai-body").scrollTop=0;$("ai-key").focus();
    }
  }
  function disconnect() {
    settings=null;$("ai-key").value="";connection();meter();
  }
  function activate() {
    try {
      const model=$("ai-model").value.trim(),key=$("ai-key").value.trim();
      const address=Assistant.endpoint($("ai-address").value);
      if (!model||!key||!/^[\x21-\x7e]+$/.test(key)||key.length<6||model.includes(key))
        throw Error("请核对模型名称和 Key，不需要填写 Bearer 前缀.");
      if ($("ai-service").value==="custom"&&!confirm("确认将本次 Key 用于 "+address+" ？请只使用你信任的接口，服务方会收到 Key 与发出的内容.")) return;
      settings={address,model,key};configure(false);connection();state();meter();
    } catch(e) {state(e.message,true,true);}
  }
  function resetCopy() {
    manual=null;$("ai-prompt").value="";$("ai-paste").value="";$("ai-paste-area").hidden=true;
  }
  function invalidate() {
    resetCopy();state();plan=null;$("ai-plan").hidden=true;meter();
  }
  function disable(on) {
    busy=on;
    for (const id of ["ai-config","ai-choose","ai-manual","ai-query","ai-review"]) $(id).inert=on;
    for (const id of ["ai-settings","ai-find","ai-tag","ai-pending"]) $(id).disabled=on;
    $("ai-cancel").hidden=!request;
    meter();
  }
  function chosen() {return candidates.filter(r=>r.check.checked);}
  function meter() {
    const find=mode==="find",review=mode==="pending";
    const entries=review?edits.filter(o=>o.check.checked):chosen();
    const count=entries.length,batches=mode==="tag"?Assistant.batches(entries).length:0;
    const size=count+" 题"+(imagesOn()?" · "+imageCount(entries)+" 张图":"");
    $("ai-send").hidden=review||!!plan||!!request;
    $("ai-send").textContent=!settings?"设置接口":find?"发送找题需求":"确认发送 "+size;
    $("ai-send").disabled=busy||!find&&!count;
    $("ai-use").hidden=!plan;$("ai-accept").hidden=!review;
    $("ai-accept").disabled=busy||!count;$("ai-accept").textContent="确认加到 "+count+" 题";
    $("ai-decline").disabled=!count;
    $("ai-meter").textContent=review?"只加到个人标记，原库只读.":find?plan?"关键词由 AI 建议，结果由本机筛选.":"1 次请求　·　不发题目":
      size+"　·　"+entries.reduce((n,q)=>n+q.stem.length,0)+" 字符　·　最多 "+batches+" 次请求";
  }
  function entry(parent,heading,text,checked=true,math=null) {
    const box=node("div",null,"ai-entry"),body=node("div"),check=node("input");
    check.type="checkbox";check.checked=checked;check.setAttribute("aria-label",heading);
    const label=node("label");label.append(node("strong",heading));
    if (math) {
      label.append(math);
      const source=node("details");source.append(node("summary","查看要发送的题干原文"),node("span",text,"stem"));
      body.append(source);
    } else label.append(node("span",text,"stem"));
    label.onclick=e=>{if (!window.getSelection()?.toString()) check.click();};
    body.prepend(label);box.append(check,body);parent.append(box);
    return {body,check};
  }
  function review() {
    const items=openItems(),host=$("ai-proposals");
    host.replaceChildren();edits=[];$("ai-review-tools").hidden=!items.length;
    if (!items.length) host.append(node("p",inBatch()?"本批暂无待确认建议.":"当前题库没有待确认建议. 可以先到「建议标签」试一批.","hint"));
    for (const {row,tags} of items) {
      const heading=row.book+" · #"+row.id;
      const saved=currentInbox().drafts.get(row.revision);
      const checked=(!recent||recent.has(row.revision))&&(saved?.checked??true);
      const {body,check}=entry(host,heading,row.plain.slice(0,170),checked);
      const input=node("input",null,"text");input.type="text";input.value=saved?.text??tags.join("，");input.maxLength=300;
      input.setAttribute("aria-label","修改 "+heading+" 的建议标签");
      if (mark(row).tags.length) body.append(node("p","已有　"+mark(row).tags.join("、"),"hint"));
      body.append(input);
      const update=()=>{
        currentInbox().drafts.set(row.revision,{text:input.value,checked:check.checked});meter();
        clearTimeout(editTimer);editTimer=setTimeout(remember,230);
      };
      check.onchange=input.oninput=update;edits.push({row,check,input,body});
    }
    // The exact displayed question is read locally; no answer is appended to the review.
    for (let first=0;first<edits.length;first+=10) {
      const slice=edits.slice(first,first+10);
      shelf.previews(slice.map(item=>item.row)).then(map=>{
        for (const item of slice) {
          const q=map.get(item.row.uid),old=item.body.querySelector(".stem");
          if (!old?.isConnected||!q) continue;
          const label=old.closest("label");
          old.remove();
          // The picture buttons must not toggle the surrounding selection.
          label.after(showPart(q.stem||item.row.plain,q.images,"stem"));
        }
      }).catch(()=>{});
    }
    meter();
  }
  function localPool() {
    const scope=$("ai-scope").value;
    const rows=inBatch()?batch.rows:scope==="basket"?[...shelf.selected.values()]:filtered();
    return [...preferred(rows.filter(r=>!currentInbox().pending.has(r.revision)&&(scope==="basket"||!currentInbox().skipped.has(r.revision))&&
      (scope!=="unmarked"&&scope!=="batch"||unmarked(r)))).values()];
  }
  function imageMode() {
    const on=imagesOn();
    $("ai-text-hint").hidden=on;$("ai-image-hint").hidden=!on;
    $("ai-copy").disabled=on;$("ai-copy-hint").textContent=on?manualHint:copyHint;
    connection();
  }
  async function illustrate(pictures) {
    const grid=node("div",null,"ai-figures"),figures=[];
    for (const [index,picture] of pictures.entries()) {
      // sample() accepts only embedded PNG/JPEG. Re-encode pixels locally so
      // the displayed and transmitted PNGs have no original file metadata.
      const img=node("img",null,"pic"),canvas=node("canvas");
      img.src=picture.data;await img.decode();
      const {naturalWidth:w,naturalHeight:h}=img;
      if (!w||!h||Math.max(w,h)>2048) throw Error();
      canvas.width=w;canvas.height=h;
      const ctx=canvas.getContext("2d");
      // Flatten on the same white background teachers see in the preview.
      ctx.fillStyle="#fff";ctx.fillRect(0,0,w,h);ctx.drawImage(img,0,0);
      const data=canvas.toDataURL("image/png");
      canvas.width=canvas.height=0;
      if (!Assistant.raster(data)) throw Error();
      const option=picture.option,caption="题干图 "+(index+1)+(option?" · "+option+" 项":"");
      img.alt=caption;img.src=data;await img.decode();
      const thumb=button("",()=>viewPictures(figures,index),"picture-thumb");
      thumb.append(img);thumb.title="放大核对"+caption;thumb.setAttribute("aria-label",thumb.title);
      const pair=node("div");pair.append(node("div",caption,"hint"),thumb);grid.append(pair);
      figures.push({data,option});
    }
    return {grid,figures};
  }
  async function preview(receipt) {
    const stamp=++sequence,host=$("ai-samples"),tip=$("ai-sample-tip");
    candidates=[];host.replaceChildren();tip.textContent="正在本机读取题面…";invalidate();disable(true);
    const limit=Number($("ai-limit").value),pool=localPool(),images=imagesOn();
    $("ai-retry").hidden=!(inBatch()?batch.rows:dataRows()).some(r=>currentInbox().skipped.has(r.revision));
    const reasons=new Map(),cold=[];
    const skip=reason=>reasons.set(reason,(reasons.get(reason)||0)+1);
    let shownImages=0;
    try {
      // Bound work before yielding to the teacher, even in an all-image chapter.
      const key=[$("ai-scope").value,images,pool.length,pool[0]?.revision,pool.at(-1)?.revision].join("/");
      const start=scanCursor.get(key)||0;
      let inspected=start;
      scan: while (inspected<pool.length&&inspected<start+Math.max(50,limit*3)&&candidates.length<limit) {
        const chunk=pool.slice(inspected,inspected+Math.min(10,limit-candidates.length));
        const parts=await shelf.previews(chunk);
        if (stamp!==sequence) return;
        for (const r of chunk) {
          if (r.indexOnly&&cold.length<limit) cold.push(r);
          const item=Assistant.sample(parts.get(r.uid),images);
          if (item.skip) {inspected++;skip(item.skip);continue;}
          const {stem,pictures}=item;
          // Leave the entire next question for the next page.
          if (shownImages+pictures.length>12) break scan;
          inspected++;
          const math=localMath(stem);
          if (math.querySelector(".formula-error")) {skip("公式预览不完整");continue;}
          let preview=null;
          if (pictures.length) {
            try {preview=await illustrate(pictures);}
            catch {if (stamp!==sequence) return;skip("题干图无法读取或过大");continue;}
            if (stamp!==sequence) return;
          }
          const {body,check}=entry(host,r.book+" · #"+r.id,stem,!unchecked.has(r.revision),math);
          if (preview) {body.append(preview.grid);shownImages+=pictures.length;}
          check.onchange=()=>{
            if (check.checked) unchecked.delete(r.revision);else unchecked.add(r.revision);
            invalidate();
          };
          candidates.push({revision:r.revision,stem,check,figures:preview?.figures||[]});
        }
      }
      if (receipt) {
        if (inspected===pool.length&&!chosen().length&&!cold.length) {
          const omitted=[...reasons.values()].reduce((n,count)=>n+count,0);
          dismiss();note(receipt+(omitted?" 另有 "+omitted+" 题已跳过，请人工核对.":""));return;
        }
        $("ai-channel").prepend(node("strong",receipt+" "));
      }
      tip.textContent=(pool.length?"可选范围共 "+pool.length+" 题，":"没有待发送的题. ")+
        (reasons.size?"已跳过 "+[...reasons].map(([reason,n])=>n+" 题"+reason).join("，")+". ":"")+
        (shelf.practice?"示例标记只在本次页面保留.":"每组至多 10 题. 只给核对后采纳的题添加标签.");
      if (cold.length&&readOriginals) {
        const reload=()=>{if (stamp===sequence&&modal.open&&mode==="tag") preview();};
        tip.append(button("读取 "+cold.length+" 道原题预览",
          ()=>readOriginals(cold,reload,{partial:reload,leave:dismiss}),"link ai-read-originals"));
      }
      if (inspected<pool.length||start) {
        const next=inspected<pool.length?inspected:0;
        tip.append(button(next?"换下一组":"回到第一组",()=>{scanCursor.set(key,next);preview();},"link"));
      }
    } catch(e) {if (stamp===sequence) state(e.message,true);}
    finally {if (stamp===sequence) disable(false);}
  }
  function chooseTab(tab,receipt,submitted=null) {
    if (busy) return;
    // A reply opens only this session's proposals and selects only its own rows.
    // Opening the inbox explicitly still shows saved drafts.
    recent=submitted?new Set(submitted.map(r=>r.revision)):null;
    counts();
    mode=tab;imageMode();invalidate();$("ai-body").scrollTop=0;
    $("ai-manual").open=false;$("ai-manual").hidden=mode==="pending";
    for (const name of ["find","tag","pending"]) $("ai-"+name).setAttribute("aria-pressed",String(name===mode));
    $("ai-query").hidden=mode!=="find";$("ai-choose").hidden=mode!=="tag";$("ai-review").hidden=mode!=="pending";
    if (mode==="tag") preview(receipt);
    if (mode==="pending") review();
    if (mode==="find") typed.focus();
    meter();
  }
  function clearBatch() {
    recent=null;sessionDrafts.clear();
    if (batch) {
      batch.option.remove();$("ai-limit").value=batch.limit;
      scanCursor=batch.cursor;batch=null;$("ai-sample-tip").replaceChildren();
    }
    counts();
  }
  function open(tab,rows,label) {
    if (modal.open) return;
    clearBatch();
    unchecked.clear();$("ai-images").checked=false;
    if (rows) {
      // Snapshot the requested occurrences before preview. Older drafts stay in the normal inbox.
      const option=new Option(label+" · 未打标签","batch");
      batch={rows:rows.filter(r=>!currentInbox().pending.has(r.revision)&&unmarked(r)),option,limit:$("ai-limit").value,cursor:scanCursor};
      $("ai-scope").prepend(option);$("ai-limit").value="10";scanCursor=new Map();
    }
    $("ai-scope").value=batch?"batch":shelf.practice?"visible":"unmarked";
    configure(false);connection();counts();modal.showModal();
    if (shelf.practice!==prepared) {$("ai-vocab").value="";$("ai-instruction").value="";prepared=shelf.practice;}
    chooseTab(tab|| (openItems().length?"pending":"find"));
  }
  function dismiss() {
    if (saving) return;
    if (request) return state("发送进行中，先点「停止」再关闭.",true,true);
    if (mode==="pending") {clearTimeout(editTimer);remember();}
    ++sequence;$("ai-images").checked=false;disable(false);resetCopy();configure(false);
    candidates=[];edits=[];$("ai-samples").replaceChildren();$("ai-proposals").replaceChildren();clearBatch();modal.close();
  }
  function messagesFor(rows) {
    if (mode==="find") {
      const text=typed.value.trim();if (!text) throw Error("请先写下想找的题目.");
      return Assistant.prepare("find",text,[]);
    }
    if (!rows.length) throw Error("请选择要送给 AI 的题目.");
    return Assistant.prepare("tag",$("ai-instruction").value.trim()||"标注核心知识点和解题方法.",splitTags($("ai-vocab").value),rows,imagesOn());
  }
  async function remember() {
    counts();
    if (shelf.practice||!draftReady) return;
    const data=[...personal.pending].map(([id,tags])=>[id,tags,personal.drafts.get(id)]);
    try {await store.put("ai-drafts",JSON.stringify(data));recoverable=true;}
    catch {recoverable=false;}
  }
  async function restore() {
    try {
      const data=JSON.parse(await store.get("ai-drafts")||"[]");
      for (const [id,tags,edit] of data) if (validId(id)&&Array.isArray(tags)&&tags.every(t=>typeof t==="string")) {
        personal.pending.set(id,splitTags(tags.join(",")));
        if (typeof edit?.text==="string"&&edit.text.length<=300&&typeof edit.checked==="boolean") personal.drafts.set(id,edit);
      }
    } catch {recoverable=false;draftReady=false;}
    counts();
  }
  function showPlan(text) {
    plan=Assistant.plan(text);
    const box=$("ai-plan");box.replaceChildren();box.hidden=false;
    box.append(node("b","本机按命中的词组数排序"));
    for (const words of plan.groups) box.append(node("div",words.join(" / ")));
    if (plan.exclude.length) box.append(node("div","排除　"+plan.exclude.join("、")));
    meter();
  }
  async function digest(text,rows) {
    if (mode==="find") {showPlan(text);return 0;}
    const proposals=Assistant.suggestions(text,rows);
    const accepted=proposals.filter(p=>p.tags.length);
    const lookup=new Map(known().map(t=>[normalize(t),t]));
    for (const {revision,tags} of accepted) {
      currentInbox().pending.set(revision,uniqueTags(tags.map(t=>lookup.get(normalize(t))||t)));
      sessionDrafts.add(revision);
    }
    for (const p of proposals) if (!p.tags.length) currentInbox().skipped.add(p.revision);
    await remember();return accepted.length;
  }

  async function send() {
    if (busy) return;
    if (!settings) {configure(true);return;}
    const find=mode==="find",rows=find?[]:chosen();
    let completed=0,added=0,failed=false,reason="";
    try {
      if (!find&&!rows.length) throw Error("请勾选题目.");
      const batches=find?[[]]:Assistant.batches(rows),max=batches.length;
      const prepared=batches.map(batch=>messagesFor(batch));
      if (prepared.some(messages=>JSON.stringify(messages,(k,v)=>k==="image_url"?undefined:v).includes(settings.key)))
        throw Error("发送内容中疑似含 Key，请先清除.");
      const photos=imagesOn()?"、"+imageCount(rows)+" 张题干图":"";
      if (!find&&!confirm("确认发给 "+new URL(settings.address).host+" 的 "+settings.model+"？本次 "+rows.length+" 道题干"+photos+"，最多 "+max+" 次调用，可能计费. 只生成建议，不改原库.")) return;
      state();resetCopy();request=new AbortController();tally=0;disable(true);
      for (const [i,batch] of batches.entries()) {
        if (request.signal.aborted) throw Error("已停止.");
        state("正在请求第 "+(i+1)+" / "+max+" 组…",false,true);
        const timer=setTimeout(()=>request?.abort(),65000);
        let answer;
        try {answer=await Assistant.ask(settings,prepared[i],request.signal);}
        finally {clearTimeout(timer);}
        if (request.signal.aborted) throw Error("请求停止，服务方仍可能计费.");
        tally+=answer.total;
        added+=await digest(answer.text,batch);
        completed+=find?1:batch.length;
        for (const r of batch) r.check.checked=false;
      }
    } catch(e) {reason=e.message;failed=true;}
    finally {request=null;disable(false);}
    const usage=tally?" 平台报告共 "+tally+" tokens.":"";
    if (!find&&completed) {
      if (added) chooseTab("pending",null,rows);
      reason="已处理 "+completed+" 题，生成 "+added+" 道建议"+(completed>added?"，另有 "+(completed-added)+" 道信息不足":"")+". "+
        (failed?"后续未完成，已保留返回成功的结果. ":"")+reason;
    }
    if (find&&plan) $("ai-plan").scrollIntoView({block:"nearest"});
    state(reason+usage+(!find&&!recoverable?" 暂存失败，建议关闭前处理.":""),failed,true);
  }
  async function copyPrompt() {
    if (busy) return;
    if (imagesOn()) return state(manualHint,true,true);
    try {
      const rows=chosen().slice(0,10),messages=messagesFor(rows);
      const id="EE-"+crypto.randomUUID().slice(0,10);
      const prompt=messages[0].content+"\n请在返回的 JSON 最外层另加字段 batch，值为 "+JSON.stringify(id)+". 只返回 JSON.\n"+messages[1].content;
      if (settings&&prompt.includes(settings.key)) throw Error("内容中疑似含 Key，未复制.");
      manual={id,rows};
      $("ai-prompt").value=prompt;$("ai-paste").value="";$("ai-paste-area").hidden=false;
      try {await navigator.clipboard.writeText(prompt);
        state("提示词已复制"+(mode==="find"?"，不含题目.":"，本组 "+rows.length+" 道题干.")+" 等回复时请勿再次生成，每次生成都会更换批号.",false,true);}
      catch {$("ai-prompt").focus();$("ai-prompt").select();state("请手动复制选中的提示词. 等回复时请勿再次生成，每次生成都会更换批号.",false,true);}
    } catch(e) {state(e.message,true,true);}
  }
  async function readPaste() {
    if (!manual||busy) return;
    try {
      const reply=$("ai-paste").value.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,"").replace(/\s*\x60\x60\x60$/,"");
      let parsed;try {parsed=JSON.parse(reply);} catch {throw Error("回复不是完整 JSON，请重新粘贴.");}
      if (parsed?.batch!==manual.id) throw Error("回复与本次复制的题组不符. 每次生成都会更换批次标记，请粘回最后一次生成的任务回复.");
      if (settings&&reply.includes(settings.key)) throw Error("回复中疑似含 Key，未采用.");
      const rows=manual.rows;
      const n=await digest(reply,rows);
      for (const r of rows) r.check.checked=false;
      resetCopy();$("ai-manual").open=false;
      if (mode==="tag"&&n) chooseTab("pending",null,rows);else meter();
      const failed=mode!=="find"&&!recoverable;
      state(mode==="find"?"已生成找题词，点下方按钮在本机筛选.":"收到 "+n+" 道建议，请核对后采纳."+
        (failed?" 本机暂存失败，请在关闭页面前处理.":""),failed,true);
    } catch(e) {state(e.message,true,true);}
  }
  async function resolve(accept) {
    if (busy) return;
    const chosenEdits=edits.filter(item=>item.check.checked);
    if (!chosenEdits.length) return;
    let receipt="";
    saving=true;disable(true);clearTimeout(editTimer);
    try {
      if (accept) {
        const changes=chosenEdits.map(o=>({row:o.row,tags:splitTags(o.input.value)}));
        if (changes.some(c=>!c.tags.length)) throw Error("请填写标签，或取消勾选不想采纳的题.");
        const ok=await applyTags(changes);
        if (!ok) throw Error("新标签只保留在页面中，请导出个人备份. 建议暂未清除.");
      } else if (!confirm("放弃这 "+chosenEdits.length+" 题的建议？原有标签会保留.")) return;
      for (const {row} of chosenEdits) {
        currentInbox().pending.delete(row.revision);currentInbox().drafts.delete(row.revision);
        if (!accept) currentInbox().skipped.add(row.revision);
      }
      for (const item of edits) if (!item.check.checked) currentInbox().drafts.set(item.row.revision,{text:item.input.value,checked:false});
      await remember();review();
      const message=(accept?"已追加标签到 ":"已放弃建议 ")+chosenEdits.length+" 道题."+
        (shelf.practice?" 示例只在本页试用.":accept?" 标签存本机，不随 .qdb 导出.":"");
      if (openItems().length) state(message,false,true);
      else if (accept&&inBatch()) receipt=message;
      else {saving=false;dismiss();note(message);}
    } catch(e) {state(e.message,true,true);}
    finally {saving=false;disable(false);}
    if (receipt) {scanCursor.clear();chooseTab("tag",receipt);}
  }
  for (const tab of ["find","tag","pending"]) $("ai-"+tab).onclick=()=>{
    if (tab!==mode||tab!=="pending") chooseTab(tab);
  };
  $("ai-open").onclick=()=>open();
  $("ai-label").onclick=()=>{
    if ($("drawer").open) $("drawer").close();
    open("tag");if (shelf.practice) {$("ai-scope").value="unmarked";preview();}
  };
  $("ai-settings").onclick=()=>configure($("ai-config").hidden);
  $("ai-service").onchange=()=>{disconnect();addressInfo();};
  $("ai-address").oninput=()=>{disconnect();updateTarget();};
  $("ai-model").oninput=()=>{if (settings) disconnect();};
  $("ai-disconnect").onclick=()=>{disconnect();state("已清除本页 Key.");};
  $("ai-enable").onclick=activate;$("ai-config-close").onclick=()=>configure(false);
  $("ai-images").onchange=()=>{imageMode();scanCursor.clear();preview();};
  $("ai-scope").onchange=$("ai-limit").onchange=e=>{
    if (e.target.id==="ai-scope") sessionDrafts.clear();
    scanCursor.clear();if (batch) counts();preview();
  };
  for (const id of ["ai-instruction","ai-vocab","ai-query-text"]) $(id).oninput=invalidate;
  $("ai-reuse").onclick=()=>{$("ai-vocab").value=known().slice(0,15).join("，");invalidate();};
  $("ai-retry").onclick=()=>{
    if (inBatch()) for (const r of batch.rows) currentInbox().skipped.delete(r.revision);
    else currentInbox().skipped.clear();
    scanCursor.clear();preview();
  };
  function selectAll(value) {for (const o of edits) {o.check.checked=value;o.check.onchange();}meter();}
  $("ai-all").onclick=()=>selectAll(true);
  $("ai-none").onclick=()=>selectAll(false);
  $("ai-close").onclick=dismiss;modal.oncancel=e=>{e.preventDefault();dismiss();};
  $("ai-send").onclick=send;$("ai-cancel").onclick=()=>request?.abort();
  $("ai-use").onclick=()=>{if (plan) {applyPlan(plan);dismiss();}};
  $("ai-accept").onclick=()=>resolve(true);$("ai-decline").onclick=()=>resolve(false);
  $("ai-copy").onclick=copyPrompt;$("ai-parse").onclick=readPaste;
  addressInfo();connection();
  return {restore,counts,openBatch:(rows,label)=>open("tag",rows,label),busy:()=>!!request};
}
