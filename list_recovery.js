"use strict";

// Only empty positions in the old list can be edited. Use full revisions for
// duplicate checks, including positions already resolved by the library.
function makeRecoveryPlan(entries) {
  const ordered=entries.map(e=>e.row),gaps=[];
  ordered.forEach((row,i)=>{if (!row) gaps.push(i);});
  function occupied(i,row) {
    return ordered.findIndex((r,k)=>k!==i&&r?.revision===row.revision);
  }
  function choose(i,row) {
    if (!gaps.includes(i)||row?.indexOnly||row&&occupied(i,row)>=0) return false;
    ordered[i]=row;return true;
  }
  function next(i) {
    const pending=gaps.filter(k=>!ordered[k]);
    return pending.find(k=>k>i)??pending[0]??-1;
  }
  return {ordered,gaps,occupied,choose,next};
}

function recoveryMatches(rows,query) {
  const words=normalize(query).split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  const number=words.find(t=>t.startsWith("#"))||(words.length===1&&/^\d+$/.test(words[0])?words[0]:"");
  const id=number.replace(/^#/,""),terms=words.filter(t=>t!==number);
  return rows.filter(row=>(!number||row.numberKey===id)&&(!terms.length||matchTerms(row,[],terms)));
}

function openListRecovery({name,items,entries,rows,preview,requireOriginal,showPart,currentReply,finish}) {
  const plan=makeRecoveryPlan(entries),{ordered,gaps}=plan;
  const dialog=$("recovery-dialog"),slots=$("recovery-slots"),step=$("recovery-step");
  const find=$("recovery-find"),search=$("recovery-search"),results=$("recovery-results");
  const detail=$("recovery-preview"),question=$("recovery-question"),apply=$("recovery-apply");
  const submit=$("recovery-finish"),keep=$("recovery-keep"),clear=$("recovery-clear");
  let current;
  function place(row) {
    const folder=row.book.startsWith(row.fileBase+" · ")?row.book.slice(row.fileBase.length):"";
    return sourceName(row.fileBase)+folder+" · #"+row.id;
  }
  function select(i) {
    current=i;
    const done=gaps.filter(k=>ordered[k]).length;
    $("recovery-progress").textContent="已补 "+done+" / "+gaps.length+" 处";
    slots.replaceChildren();
    let active;
    for (const k of gaps) {
      const {source,number}=items[k],row=ordered[k];
      const b=node("button","第 "+(k+1)+" 题 · "+sourceName(source)+" #"+number);
      if(items[k].drawing)b.append(node("small","　有旧图，换题后需重新确认配图"));
      b.append(node("span",row?"改用 "+place(row):"待补",row?"":"recovery-empty"));
      b.setAttribute("aria-pressed",String(k===i));
      b.onclick=()=>select(k);slots.append(b);
      if (k===i) active=b;
    }
    step.hidden=i<0;$("recovery-ready").hidden=i>=0;
    submit.disabled=i>=0||done!==gaps.length;
    back();search.value="";
    if (i<0) {results.replaceChildren();submit.focus();return;}
    $("recovery-position").textContent=(ordered[i]?"改选":"补")+"第 "+(i+1)+" 题";
    const picture=items[i].drawing;
    $("recovery-drawing").hidden=!picture;
    $("recovery-drawing").onclick=picture?()=>download(
      JSON.stringify({format:"ee-figure",version:1,drawing:picture}),"原第"+(i+1)+"题图稿.json","application/json"):null;
    keep.hidden=clear.hidden=!ordered[i];
    lookup();active.scrollIntoView({block:"nearest"});
  }
  function lookup() {
    const matches=recoveryMatches(rows,search.value);
    $("recovery-count").textContent=matches.length?"本页题库中找到 "+matches.length+" 题，点开核对.":
      "未找到候选题. 请换个关键词，或返回题单补开原件.";
    results.hidden=!matches.length;results.replaceChildren();results.scrollTop=0;
    let shown=0;
    const more=node("button","查看更多","link sequence-more");
    function append() {
      more.remove();
      for (const row of matches.slice(shown,shown+10)) {
        const used=plan.occupied(current,row),b=node("button",null,"recovery-hit");
        b.append(node("b",place(row)),node("small",row.plain.slice(0,130)||"查看题面"));
        if (used>=0) {
          b.disabled=true;b.append(node("span","已在第 "+(used+1)+" 题使用"));
        } else if (row.indexOnly) b.append(node("span","仅有索引，选用前须核对原件"));
        b.onclick=()=>inspect(row);results.append(b);shown++;
      }
      if (shown<matches.length) results.append(more);
    }
    more.onclick=append;append();
  }
  function back() {
    detail.hidden=true;find.hidden=false;question.replaceChildren();apply.onclick=null;
    $("recovery-original")?.remove();
  }
  async function inspect(row) {
    find.hidden=true;detail.hidden=false;apply.hidden=apply.disabled=true;apply.onclick=null;
    const heading=node("b",place(row)),live=()=>dialog.open&&heading.isConnected;
    $("recovery-original")?.remove();
    question.replaceChildren(heading);question.scrollTop=0;
    if (row.indexOnly) {
      const read=node("button","读取并核对原件","muted");
      read.id="recovery-original";
      question.append(showPart(row.indexStem||row.plain,[],"stem"),
        node("p","目前只有题干索引，需读取原件核对题目和答案.","hint"));
      detail.append(read);read.scrollIntoView({block:"nearest"});
      read.onclick=async()=>{
        read.disabled=true;
        try {await requireOriginal(row,()=>{if (live()&&!row.indexOnly) return inspect(row);});}
        catch {if (live()) read.textContent="未能读取，重新核对原件";}
        finally {read.disabled=false;}
      };
      return;
    }
    const state=node("p","正在读取原题…","hint");question.append(state);
    try {
      const q=await preview(row);
      if (!live()) return;
      if (q.indexOnly||row.indexOnly) throw Error();
      const reply=currentReply(q);reply.open=true;
      state.remove();question.append(showPart(q.stem||row.plain,q.images,"stem"),reply);
      const notes=[...(q.notes||[]),row.handoutNote].filter(Boolean);
      if (question.querySelector(".formula-error")) notes.push("公式预览不完整，请在 EE 核对.");
      if (notes.length) question.append(node("p",notes.join(" "),"warning-text"));
      apply.hidden=apply.disabled=false;
      apply.textContent="选作第 "+(current+1)+" 题";
      apply.scrollIntoView({block:"nearest"});
      apply.onclick=()=>{if (plan.choose(current,row)) select(plan.next(current));};
    } catch {
      if (live()) question.replaceChildren(heading,node("p","未能读取原题，请返回查找或重新打开原件.","warning-text"));
    }
  }
  $("recovery-name").textContent=name+" · 共 "+items.length+" 题";
  search.oninput=lookup;
  $("recovery-number").onclick=()=>{search.value="#"+items[current].number;lookup();};
  $("recovery-back").onclick=back;
  keep.onclick=()=>select(plan.next(current));
  clear.onclick=()=>{plan.choose(current,null);select(current);};
  submit.onclick=()=>{if (!submit.disabled&&finish([...ordered])) dialog.close();};
  dialog.onclose=()=>{
    slots.replaceChildren();results.replaceChildren();question.replaceChildren();
    for (const b of dialog.querySelectorAll("button[id]")) b.onclick=null;
    search.oninput=dialog.onclose=null;search.value="";$("recovery-name").textContent="";
  };
  dialog.showModal();select(plan.next(-1));
}
