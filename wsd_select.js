"use strict";
// A range is inclusive and uses the document's own one-based paragraph numbers.
function chooseHandout(label,info,submit) {
  const dialog=$("wsd-dialog"),list=$("wsd-paragraphs"),confirm=$("wsd-confirm");
  if (dialog.open) return Promise.resolve(null);
  const rows=info.paragraphs||[],visible=rows.filter(p=>!p.empty),byNumber=new Map(rows.map(p=>[p.number,p]));
  const strip=$("wsd-strip-numbers"),canStrip=visible.some(p=>p.printedNumber&&p.role!==9&&p.role!==10);
  const names={stem:"题干",answer:"答案",solution:"解析"},roles=Object.keys(names);
  const nativeRole={8:"stem",9:"answer",10:"solution"};
  const blank=()=>({stem:null,answer:null,solution:null});
  const rangeText=([a,b])=>a===b?String(a):a+"–"+b;
  const buttons=new Map(),history=[];
  const long=rows.length>300,unformatted=new Set();
  const resize=long?new ResizeObserver(()=>typeset()):null;
  let previousSelection=new Set();
  let manual=!info.count,groups=[],draft=blank(),editing=-1,role="stem",anchor=null,tabStop=null;
  const pending=()=>editing>=0||roles.some(key=>draft[key]);
  const current=()=>editing<0?groups.length:editing;
  const selected=()=>{
    const result=groups.slice();
    if (pending()) result[current()]=draft;
    return result;
  };
  function remember(includeStrip=false) {
    planMessage("");
    history.push({groups,draft,editing,role,anchor,stripNumbers:includeStrip?strip.checked:undefined});
    if (history.length>60) history.shift();
  }
  function excerpt(value) {
    const text=String(value||"");
    try {return localMath(text,true);}
    catch {return node("span",text,"parts");}
  }
  function focusRow(row) {
    if (!row) return;
    if (tabStop) tabStop.tabIndex=-1;
    tabStop=row;row.tabIndex=0;
  }
  // A long handout can contain thousands of equations. Keep all paragraph
  // buttons and their full text, then typeset each nearby paragraph once.
  function typeset(target) {
    if (!manual||!unformatted.size||!list.clientHeight) return;
    const children=list.children,top=list.scrollTop;
    let i=target?Number(target.dataset.number)-1:0;
    if (!target) {
      let hi=children.length;
      while (hi-i>1) {
        const mid=(hi+i)>>1;
        if (children[mid].offsetTop<=top) i=mid;else hi=mid;
      }
    }
    const anchor=children[i],before=anchor.offsetTop;
    // Even a blank row is 36 px high. Allow a few more rows for scrolling.
    const count=Math.ceil(list.clientHeight/36);
    const first=target?Math.max(0,Math.min(rows.length-count,i-Math.floor(count/2))):i;
    for (let j=Math.max(0,first-3);j<Math.min(rows.length,first+count+3);j++) {
      const p=rows[j];
      if (!unformatted.delete(p.number)) continue;
      const b=children[j];
      b.lastElementChild.replaceWith(excerpt(b.hasAttribute("data-stripped")?p.withoutNumber:p.plain));
    }
    // Changing the height above the viewport must not move the line being read.
    // A direct jump is centred below, using the final dimensions.
    if (!target && anchor.offsetTop!==before) list.scrollTop=top+anchor.offsetTop-before;
  }
  function jump(number) {
    const row=buttons.get(number);
    if (!row) return;
    typeset(row);
    list.scrollTop=row.offsetTop-Math.max(0,(list.clientHeight-row.offsetHeight)/2);
    if (!row.disabled) {focusRow(row);row.focus({preventScroll:true});}
  }
  function buildRows() {
    const content=document.createDocumentFragment();
    list.classList.toggle("wsd-long",long);
    for (const p of rows) {
      const b=node("button"),index=node("span",null,"wsd-index");
      b.type="button";b.dataset.number=p.number;b.tabIndex=-1;b.disabled=p.empty;
      b.setAttribute("aria-pressed","false");
      index.append(node("span",p.number),node("small",p.marked?"题首":names[nativeRole[p.role]]||""));
      const text=p.plain||"［图形或公式］";
      if (long&&!p.empty&&text.includes("$")) unformatted.add(p.number);
      b.append(index,p.empty?node("span","空段","hint"):long?node("span",text,"parts"):excerpt(text));
      content.append(b);buttons.set(p.number,b);
    }
    list.replaceChildren(content);
    if (long) {
      list.onscroll=()=>typeset();
      resize.observe(list);
    }
    focusRow(buttons.get(visible[0]?.number));
  }
  function validate(taken,group,ordinal) {
    if (!group.stem) return "请先划出这道题的题干.";
    if (ordinal>=300) return "每次最多载入 300 题，请撤回本题或分批载入.";
    let last=0,reply=0;
    for (const key of roles) {
      if (!group[key]) continue;
      const [a,b]=group[key];
      if (a<=last) return "题干、答案、解析要依次排列，段落不能重叠.";
      // A separate answer key may be far away, but never cross an EE question marker.
      if (last) for (let n=last+1;n<a;n++) {
        if (byNumber.get(n)?.marked) return "第 "+n+" 段是另一题的开头，不能跨题配答案或解析.";
      }
      last=b;
      if (key!=="stem") reply+=b-a+1;
      if (b-a+1>2500||reply>2500) return "每题的题干最多 2500 段，答案和解析合计最多 2500 段.";
      let hasContent=false;
      for (let n=a;n<=b;n++) {
        const p=byNumber.get(n);
        if (!p) return "所选范围缺少第 "+n+" 段，请重新选择.";
        if (p.owner&&group.stem[0]!==p.owner) return "第 "+n+" 段是第 "+p.owner+" 段那道题的"+names[nativeRole[p.role]]+"，请核对题干.";
        if (taken.has(n)) return "第 "+n+" 段已划给第 "+taken.get(n)+" 题，请重新选择.";
        if (p.marked&&(key!=="stem"||n!==a)) return "第 "+n+" 段是另一题的开头，请分开划题.";
        const original=nativeRole[p.role];
        if (original&&original!==key) return "第 "+n+" 段在 EE 中标为"+names[original]+"，不能划为"+names[key]+".";
        if (!p.empty) hasContent=true;
      }
      if (!hasContent) return names[key]+"不能只选空段.";
    }
    return "";
  }
  function paint() {
    const taken=new Map(),marked=new Map(),saved=$("wsd-groups");
    saved.replaceChildren();
    groups.forEach((group,i)=>{
      if (i===editing) return;
      const summary=[];
      for (const key of roles) if (group[key]) {
        const [a,b]=group[key];
        for (let n=a;n<=b;n++) taken.set(n,i+1);
        summary.push(names[key]+" "+rangeText(group[key]));
      }
      const line=node("div",null,"wsd-line"),desc=node("div");
      desc.append(node("b","第 "+(i+1)+" 题"),node("small",summary.join(" · ")));
      const edit=node("button","修改","link"),remove=node("button","移除","link");
      edit.dataset.edit=i;remove.dataset.remove=i;
      edit.disabled=pending();
      edit.setAttribute("aria-label","修改第 "+(i+1)+" 题");
      remove.setAttribute("aria-label","移除第 "+(i+1)+" 题");
      line.append(desc,edit,remove);saved.append(line);
    });
    for (const key of roles) {
      const b=$("wsd-"+key),range=draft[key];
      b.setAttribute("aria-pressed",key===role);
      b.disabled=!visible.length;
      b.querySelector("small").textContent=range?"第 "+rangeText(range)+" 段":key==="stem"?"必选":"可不选";
      if (range) for (let n=range[0];n<=range[1];n++) marked.set(n,key);
    }
    // Only the first paragraph of each stem and its matching answer change.
    // Keep the source text intact so undo and reassignment restore it exactly.
    const stripped=new Set();
    if (strip.checked) for (const group of selected()) {
      const stem=byNumber.get(group.stem?.[0]),answer=byNumber.get(group.answer?.[0]);
      if (!stem?.printedNumber) continue;
      stripped.add(stem.number);
      if (answer?.printedNumber===stem.printedNumber) stripped.add(answer.number);
    }
    const currentSelection=new Set([...taken.keys(),...marked.keys()]);
    for (const n of new Set([...previousSelection,...currentSelection])) {
      const b=buttons.get(n),p=byNumber.get(n),key=marked.get(n),used=taken.get(n);
      if (!b) continue;
      if (p.printedNumber&&stripped.has(n)!==b.hasAttribute("data-stripped")) {
        b.toggleAttribute("data-stripped",stripped.has(n));
        const text=stripped.has(n)?p.withoutNumber:p.plain;
        b.lastElementChild.replaceWith(unformatted.has(n)?node("span",text,"parts"):excerpt(text));
      }
      const tag=key?names[key]:used?"第"+used+"题":p.marked?"题首":names[nativeRole[p.role]]||"";
      const badge=b.firstChild.lastChild;
      if (badge.textContent!==tag) badge.textContent=tag;
      b.toggleAttribute("data-assigned",!!used);
      if (key) b.dataset.current=key;
      else delete b.dataset.current;
      b.setAttribute("aria-pressed",!!(key||used));
    }
    previousSelection=currentSelection;
    const error=pending()?validate(taken,draft,current()):"",state=$("wsd-state"),total=groups.length+Number(editing<0&&pending());
    // An invalid first click must not become the start of the next attempt.
    if (error) anchor=null;
    const full=!pending()&&groups.length===300;
    $("wsd-current").textContent=full?"已划 300 题":(editing<0?"正在划":"正在改")+"第 "+(current()+1)+" 题";
    $("wsd-undo").disabled=!history.length;
    $("wsd-clear").disabled=!draft[role];
    $("wsd-clear").textContent="清除"+names[role];
    $("wsd-add").disabled=!!error||!draft.stem;
    $("wsd-add").textContent=editing<0?"记下这题，继续下一题":"保存修改";
    state.classList.toggle("error",!!error);
    state.textContent=error||(!visible.length?"没有可分题的正文段落，请换一份讲义.":
      full?"已到单次上限. 请先载入这 300 题.":
      anchor!==null?"已选第 "+anchor+" 段. 再点末段可选连续多段，单段可直接保留.":
      !pending()&&groups.length?"继续划下一题，或点「修改」补上讲义末尾的答案.":
      "点选"+names[role]+"所在段落. 连续多段只需点首段和末段，答案、解析可不选.");
    confirm.disabled=!!error||!total;
    $("wsd-save-plan").disabled=confirm.disabled;
    confirm.textContent=total?"载入 "+total+" 题":"载入本页";
  }
  const find=$("wsd-find"),kind=$("wsd-kind"),matches=$("wsd-matches"),planFile=$("wsd-plan-file");
  let hits=[],hit=-1;
  function search(){
    buttons.get(hits[hit])?.classList.remove("wsd-match");
    const query=normalize(find.value.trim());
    hit=-1;
    hits=visible.filter(p=>{
      if(query&&!normalize(p.plain||"").includes(query))return false;
      if(kind.value==="stem")return p.marked||p.printedNumber&&p.role!==9&&p.role!==10;
      if(kind.value==="answer")return p.role===9||p.role===10||/^(参考)?(答案|解析|解答)/.test((p.plain||"").trim());
      if(kind.value==="body")return !p.marked&&!nativeRole[p.role];
      return true;
    }).map(p=>p.number);
    $("wsd-next").disabled=!hits.length;
    matches.textContent=hits.length+" 处";
  }
  function nextHit(){
    if(!hits.length)return;
    buttons.get(hits[hit])?.classList.remove("wsd-match");
    hit=(hit+1)%hits.length;
    const number=hits[hit];
    jump(number);buttons.get(number).classList.add("wsd-match");
    matches.textContent=(hit+1)+" / "+hits.length;
    find.focus({preventScroll:true});
  }
  find.value="";kind.value="all";find.oninput=kind.onchange=search;search();
  function planMessage(text){
    const el=$("wsd-plan-state");el.textContent=text;el.hidden=!text;
  }
  planMessage("");
  function decodePlan(raw){
    const file=JSON.parse(raw.replace(/^\uFEFF/,""));
    if(file?.format!=="ee-picker.split"||file.version!==1||!Array.isArray(file.groups)||
      !file.groups.length||file.groups.length>300||typeof file.stripNumbers!=="boolean")
      throw Error("请选择本助手下载的分题记录.");
    if(file.hash!==info.hash)throw Error("讲义内容与记录不一致，请打开原版讲义.");
    const used=new Map();
    const next=file.groups.map((item,i)=>{
      const group=blank();
      for(const key of roles){
        const r=item?.[key];
        if(r===null)continue;
        if(!Array.isArray(r)||r.length!==2||!r.every(Number.isInteger)||r[0]<1||r[1]<r[0]||r[1]>rows.length)
          throw Error("第 "+(i+1)+" 题段号无效.");
        group[key]=r;
      }
      const error=validate(used,group,i);
      if(error)throw Error(error);
      for(const range of Object.values(group))if(range)
        for(let n=range[0];n<=range[1];n++)used.set(n,i+1);
      return group;
    });
    return {next,stripNumbers:file.stripNumbers};
  }
  function mode(on) {
    manual=on;
    dialog.classList.toggle("wsd-editing",on);
    $("wsd-title").textContent=on?"手动分题":"从讲义选题";
    $("wsd-recognized").hidden=on;
    $("wsd-manual").hidden=on||!visible.length;
    $("wsd-auto").hidden=!on||!info.count;
    $("wsd-number-option").hidden=!on||!canStrip;
    $("wsd-editor").hidden=$("wsd-save-tip").hidden=!on;
    const notes=(on?info.documentWarnings:info.warnings)||[];
    warnings.replaceChildren(...notes.map(text=>node("p",text)));
    warnings.hidden=!warnings.childElementCount;
    $("wsd-body").scrollTop=0;
    if (on) {
      if (!buttons.size) buildRows();
      paint();typeset();
    } else {
      confirm.disabled=false;
      confirm.textContent="载入 "+info.count+" 题";
    }
  }
  function choose(n) {
    remember();
    const start=anchor??n;
    draft={...draft,[role]:[Math.min(start,n),Math.max(start,n)]};
    anchor=anchor===null?n:null;
    focusRow(buttons.get(n));
    paint();
  }
  function reset() {
    draft=blank();editing=-1;role="stem";anchor=null;
  }
  function go() {
    const input=$("wsd-jump"),n=input.valueAsNumber;
    input.setCustomValidity(byNumber.has(n)?"":"请输入讲义中已有的段号.");
    if (input.reportValidity()) jump(n);
  }
  $("wsd-label").textContent=$("wsd-label").title=label;
  $("wsd-summary").textContent="识别到 "+info.count+" 题"+(info.skipped?"，另有 "+info.skipped+" 题已跳过":"");
  $("wsd-save-action").textContent=(info.ignoredBody?"另有 "+info.ignoredBody+" 段非空正文未作为试题载入，标题、讲解等留在原讲义. ":"")+(info.count>300?
    "载入后逐题核对，分批选入选题篮，点「送回 EE」下载 .qdb，每次最多 300 题.":
    "载入后逐题核对，点「另存整份」下载全部已载入的题. 只要部分题时，选入篮中再点「送回 EE」.");
  const warnings=$("wsd-warnings"),samples=$("wsd-samples");
  samples.replaceChildren();
  for (const sample of info.samples||[]) {
    const line=node("div",null,"wsd-sample");
    line.append(node("small","#"+sample.number),excerpt(sample.plain||"［图形或公式］"),
      node("small",sample.hasAnswer?"含答案或解析":"仅题干"));
    samples.append(line);
  }
  $("wsd-jump").value="";$("wsd-jump").setCustomValidity("");
  strip.checked=false;
  strip.onchange=()=>{planMessage("");paint();};
  $("wsd-count").textContent="共 "+rows.length+" 段";
  for (const id of ["wsd-jump","wsd-go","wsd-first","wsd-last"]) $(id).disabled=!visible.length;
  mode(manual);
  return new Promise(resolve=>{
    let result=null,loading=false;
    function lock(on) {
      loading=on;
      $("wsd-body").inert=$("wsd-number-option").inert=on;
      for (const id of ["wsd-close","wsd-manual","wsd-auto","wsd-cancel","wsd-confirm"]) $(id).disabled=on;
    }
    planFile.onchange=async()=>{
      const file=planFile.files[0];planFile.value="";
      if(!file||loading)return;
      let restored=false;
      lock(true);
      try{
        if(file.size>128*1024)throw Error("文件过大，请核对分题记录.");
        const {next,stripNumbers}=decodePlan(await file.text());
        if((pending()||groups.length)&&!window.confirm("按记录恢复 "+next.length+" 题，替换当前分段和去号选项？可撤回."))return;
        remember(true);groups=next;reset();strip.checked=stripNumbers;restored=true;
        planMessage("已恢复 "+groups.length+" 题，请核对题干和答案再载入.");
      }catch(e){planMessage((e instanceof SyntaxError?"分题记录无法读取.":e.message)+" 当前分题未改变.");}
      finally{lock(false);paint();if(restored)jump(groups[0].stem[0]);}
    };
    async function load() {
      const plan=manual?{mode:"manual",groups:selected()}:{mode:"auto"};
      if (manual&&strip.checked) plan.stripNumbers=true;
      const title=confirm.textContent;
      lock(true);confirm.textContent="正在载入…";
      try {
        result=await submit(plan);
      } catch (e) {
        if (manual) {
          // Save even a last, uncommitted draft so any earlier group can be fixed.
          if (pending()) {remember();groups=plan.groups;reset();paint();}
          const state=$("wsd-state");
          state.textContent=e.message+" 已保留分题，请修改或移除有问题的题后重试.";
          state.classList.add("error");state.scrollIntoView({block:"nearest"});
        } else {
          warnings.replaceChildren(node("p",e.message),...(info.warnings||[]).map(text=>node("p",text)));
          warnings.hidden=false;$("wsd-body").scrollTop=warnings.scrollTop=0;
        }
        return;
      } finally {lock(false);confirm.textContent=title;}
      dialog.close();
    }
    dialog.oncancel=e=>{if (loading) e.preventDefault();};
    dialog.onclose=()=>{
      dialog.onclick=dialog.onkeydown=dialog.onclose=dialog.oncancel=null;
      list.onscroll=null;
      resize?.disconnect();
      find.oninput=kind.onchange=planFile.onchange=null;find.value="";
      strip.onchange=null;strip.checked=false;
      for (const el of [list,samples,warnings,$("wsd-groups"),$("wsd-summary"),$("wsd-count"),
        $("wsd-state"),$("wsd-current"),$("wsd-save-action"),confirm]) el.replaceChildren();
      for (const tag of $("wsd-roles").querySelectorAll("small")) tag.textContent="";
      $("wsd-jump").value="";
      $("wsd-label").textContent=$("wsd-label").title="";
      resolve(result);
    };
    dialog.onclick=e=>{
      const b=e.target.closest("button");
      if (loading||!b||b.disabled) return;
      if (b.id==="wsd-close"||b.id==="wsd-cancel") return dialog.close();
      if (b.id==="wsd-confirm") return load();
      if (b.id==="wsd-manual"||b.id==="wsd-auto") {
        mode(b.id==="wsd-manual");
        (manual?$("wsd-stem"):confirm).focus();
        return;
      }
      if (b.id==="wsd-next")return nextHit();
      if (b.id==="wsd-open-plan")return planFile.click();
      if (b.id==="wsd-save-plan"){
        const data={format:"ee-picker.split",version:1,hash:info.hash,groups:selected(),stripNumbers:strip.checked};
        download(JSON.stringify(data),"分题记录-"+info.hash.slice(0,10)+".json","application/json");
        planMessage("已请求下载，请检查文件. 保留原讲义，下次可按段号继续编辑.");
        return;
      }
      if (b.id==="wsd-go") return go();
      if (b.id==="wsd-first") return jump(visible[0]?.number);
      if (b.id==="wsd-last") return jump(visible.at(-1)?.number);
      if (b.dataset.number) return choose(Number(b.dataset.number));
      if (b.dataset.role) {
        role=b.dataset.role;anchor=null;
      } else if (b.id==="wsd-undo") {
        planMessage("");
        if(history.at(-1).stripNumbers!==undefined)strip.checked=history.at(-1).stripNumbers;
        ({groups,draft,editing,role,anchor}=history.pop());
      } else if (b.id==="wsd-clear") {
        remember();draft={...draft,[role]:null};anchor=null;
      } else if (b.id==="wsd-add") {
        remember();
        const next=editing<0?draft.stem[1]+1:null;
        groups=selected();reset();paint();
        if (next) jump(visible.find(p=>p.number>=next)?.number);
        return;
      } else if (b.dataset.edit!==undefined) {
        remember();editing=Number(b.dataset.edit);draft=groups[editing];role="stem";anchor=null;
      } else if (b.dataset.remove!==undefined) {
        remember();
        const i=Number(b.dataset.remove);
        groups=groups.filter((_,index)=>index!==i);
        if (editing>i) editing--;
      } else return;
      paint();
    };
    dialog.onkeydown=e=>{
      if (e.isComposing) return;
      if(e.key==="Enter"&&e.target===find){e.preventDefault();nextHit();return;}
      if (e.key==="Enter"&&e.target.id==="wsd-jump") {e.preventDefault();go();return;}
      const n=Number(e.target.dataset.number);
      if (!n||!["ArrowUp","ArrowDown","Home","End"].includes(e.key)) return;
      e.preventDefault();
      const index=visible.findIndex(p=>p.number===n);
      const next=e.key==="Home"?0:e.key==="End"?visible.length-1:index+(e.key==="ArrowUp"?-1:1);
      jump(visible[next]?.number);
    };
    dialog.showModal();
    list.scrollTop=$("wsd-body").scrollTop=warnings.scrollTop=0;
    typeset();
    (manual?$(visible.length?"wsd-stem":"wsd-cancel"):confirm).focus({preventScroll:true});
  });
}
