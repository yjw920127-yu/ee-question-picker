"use strict";
let exportReviewVersion=0;

function clearExportReview() {
  exportReviewVersion++;
  const host=$("export-review");
  host.hidden=true;
  host.removeAttribute("aria-busy");
  host.replaceChildren();
}

async function reviewExport(items,{previews,showPart}) {
  clearExportReview();
  const version=exportReviewVersion,active=()=>version===exportReviewVersion;
  const host=$("export-review"),status=node("p"),list=node("div");
  const fields=[["stem","题面"],["answer","答案"],["solution","解析"]];
  status.id="export-review-status";status.setAttribute("role","status");
  list.id="export-review-list";
  const hint=node("p","点开查看题面、答案和解析，请在 EE 中对照原稿.","hint");
  hint.hidden=true;
  host.append(node("h3","导出前核对"),status,hint,list);
  host.hidden=false;
  host.setAttribute("aria-busy",String(!!items.length));
  if (!items.length) {status.textContent="暂无待导出的题目.";return;}

  // Retain only the location and reasons. Re-read one question on demand.
  function add(row,order,reasons) {
    const entry=node("details",null,"review-item"),head=node("summary");
    entry.name="export-review-question";
    entry.dataset.order=order;
    const file=sourceName(row.fileBase)+(row.book?.startsWith(row.fileBase+" · ")?row.book.slice(row.fileBase.length):"");
    const label=/\.wsd$/i.test(row.fileBase)?"本次分题编号":"原库编号";
    const warnings=node("span",null,"review-reasons");
    for (const reason of reasons) warnings.append(node("span",reason));
    head.append(node("b","第 "+order+" 题"),node("span",file+" · "+label+" #"+row.id,"review-source"),warnings);
    entry.append(head);
    entry.ontoggle=async()=>{
      entry.querySelector(".review-preview")?.remove();
      if (!entry.open||!active()) return;
      const body=node("div","正在读取题目…","review-preview");
      entry.append(body);
      try {
        const q=(await previews([row])).get(row.uid);
        if (!active()||!entry.open||!body.isConnected) return;
        const parts=[];
        for (const [key,title] of fields) {
          const value=key==="stem"?q.stem||row.plain:q[key];
          if (!value&&!q.images.some(pic=>pic.field===key)) continue;
          const part=node("div",null,"solution");
          part.append(node("b",title),showPart(value,q.images,key));parts.push(part);
        }
        if (!parts.length) throw Error();
        body.replaceChildren(...parts);
      } catch {
        if (!active()||!body.isConnected) return;
        body.textContent="暂时无法读取预览，请按编号在 EE 中查看原题.";
        if (row.plain) body.append(node("p","检索文字　"+row.plain,"hint"));
      }
      if (entry.open&&document.activeElement===head) entry.scrollIntoView({block:"nearest"});
    };
    list.append(entry);
    hint.hidden=false;
  }

  // A labelled choice image can have a verified position. Keep the reader's
  // actual warnings. Only the browser can tell if a PNG/JPEG really loads.
  async function inspect(row,q) {
    const reasons=new Set(q.notes);
    if (row.handoutNote) reasons.add(row.handoutNote);
    for (const pic of q.images) {
      if (pic.preview&&!q.notes.some(note=>note.includes(pic.preview)))
        reasons.add(pic.preview+" 为近似预览，请在 EE 核对");
      if (/^data:image\/(png|jpeg);base64,/i.test(pic.data)) {
        const loaded=await new Promise(resolve=>{
          const img=new Image();
          img.onload=()=>resolve(true);img.onerror=()=>resolve(false);img.src=pic.data;
        });
        if (!active()) return;
        if (!loaded) reasons.add("有配图无法预览，请在 EE 看原图");
      }
    }
    for (const [key,title] of fields) {
      const text=key==="stem"?q.stem||row.plain:q[key];
      if (text&&localMath(text).querySelector(".formula-error"))
        reasons.add(title+"中的公式预览不完整，请在 EE 核对");
    }
    return reasons;
  }

  let unread=0;
  const progress=n=>{status.textContent="正在查看预览 "+n+" / "+items.length+" 题…";};
  progress(0);
  for (let start=0;start<items.length;start+=8) {
    // Yield even when all questions are cached. The download stays available.
    await new Promise(resolve=>setTimeout(resolve,0));
    if (!active()) return;
    const rows=items.slice(start,start+8);
    let batch;
    try {batch=await previews(rows);} catch { /* Isolate failures below. */ }
    for (const [i,row] of rows.entries()) {
      if (!active()) return;
      const order=start+i+1;
      let reasons;
      try {
        const result=!batch&&rows.length>1?await previews([row]):batch;
        if (!active()) return;
        reasons=await inspect(row,result.get(row.uid));
        if (!active()) return;
      } catch {
        if (!active()) return;
        unread++;
        reasons=new Set(["暂时无法读取预览，请按编号在 EE 中查看原题"]);
      }
      if (reasons.size) add(row,order,reasons);
    }
    progress(start+rows.length);
  }
  const count=list.childElementCount;
  status.textContent=count?items.length+" 题中有 "+count+" 题需核对"+(unread?"，其中 "+unread+" 题暂时无法读取.":"."):
    items.length+" 题暂未发现预览异常，请在 EE 核对最终效果.";
  host.setAttribute("aria-busy","false");
}
