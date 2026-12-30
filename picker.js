"use strict";
const picker=(()=>{
  const shelf=makeShelf(),basket=shelf.selected,store=makeStore(),pageSize=8;
  const pictures=new Map(),swapPictures=new WeakMap();
  function restorePictures(items){
    pictures.clear();
    for(const item of items)if(item.drawing&&basket.has(item.revision))
      pictures.set(item.revision,item.drawing);
  }
  function editPicture(row,position){
    const id=row.revision;
    itemFigureDesk.edit({position,drawing:pictures.get(id),question:row.plain||row.book+" · #"+row.id,
      save(drawing){
        if(!basket.has(id))return note("这道题已不在选题篮，未添加配图.",true);
        pictures.set(id,drawing);renderBasket();
        note("已给第 "+position+" 题配图. 需要下次继续用，请存为题单.");
      }});
  }
  const catalogue=makePersonalIndex(store);
  let lastBatch=null;
  const personalView=makeIndexView({
    index:catalogue,shelf,button,note,openFiles:openFileWindow,loadFiles,
    isBusy:()=>readBusy||exporting,
    refresh(reset) {
      index();renderBasket();renderNav();
      if (reset) {lastBatch=null;$("index-undo").hidden=true;resetFilters();status();}
      else return renderPage();
    },
    ready(book) {bookId=book.id;scope="all";$("search").value="";syncDirectories();renderNav();filter();},
  });
  const demoMarks=new Map(practiceRows.map((r,i)=>[r.revision,{
    ...blankMark(),tags:i>=4?[]:[r.demo.label,...[["基础","周测"],["周测"],["基础"],["例题"]][i]],star:false,
  }]));
  let lists=new Map(),practiceLists=new Map(),corrections=new Map();
  const demoSources=new Map(),sourceEdits=()=>shelf.practice?demoSources:corrections;
  let sourceMode=false,restoreSource=false;
  let personal=new Map(),directoryHandle=null,stored=true,canWrite=true,persisting=0;
  let scope="all",bookId=0,page=0,rows=[],results=[],otherResults=[],current=new Map();
  let assistant,planFilter=null,relatedTab=false,lastQuery="";
  let version=0,readBusy=false,exporting=false,timer,noticeTimer;
  let batch=null,editing=[],locks=new Set(),waiting=null,proposed=null,drawer=null,tagPool=[];
  const activeTags=new Set(),oldById=new Map(),oldSources=new Map(),byRevision=new Map();
  const marked=()=>shelf.practice?demoMarks:personal;
  const mark=r=>marked().get(r.revision)||blankMark();
  const isSaved=r=>mark(r).star;
  const has=r=>basket.has(r.revision);
  const listHistory=makeListHistory(),swaps=makeReplacements(basket);
  let forkName="",hiddenCount=0;
  let previousMerge=null,readToken=0;
  const serializePersonal=()=>backup(personal,lists,corrections);
  const receipt=makeBackupReceipt(store,({time,changed,sessionOnly})=>{
    const hasData=!!(personal.size||corrections.size||lists.size);
    const stamp=time?new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",
      hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(time):"";
    const message=time?"上次发起导出　"+stamp+"（北京时间）. "+
      (!hasData?"当前没有可导出的个人资料.":changed===null?"暂时无法比较改动.":changed?"此后有改动，建议重新导出.":"个人资料内容未变."):
      "暂无手动导出记录."+(hasData?" 建议导出一份个人备份.":"");
    const reminder=hasData&&(!time||changed!==false);
    $("backup-status").textContent=message+(time?" 请确认下载的文件已保留.":"")+(sessionOnly?" 本次导出记录只在本页显示.":"");
    $("backup-status").classList.toggle("backup-changed",reminder);
    $("manage").classList.toggle("needs-backup",reminder);
    $("manage").title=hasData||time?message:"管理标签、收藏、题单及个人备份";
  });
  function refreshHistory(edited=false) {
    if (!listHistory.sync(myLists(),edited)) return;
    const empty=!myLists().size;
    $("history-toggle").hidden=empty;
    if (empty) setHistoryPanel(false);
    $("history-search").value="";
    $("history-search").hidden=myLists().size<7;
    renderHistoryChoices();
  }
  function setHistoryPanel(open) {
    $("history-panel").hidden=!open;
    $("history-toggle").setAttribute("aria-expanded",String(open));
    if (open) renderHistoryChoices();
  }
  function renderHistoryChoices() {
    const host=$("history-choices");
    host.replaceChildren();
    if ($("history-panel").hidden) return;
    const term=normalize($("history-search").value);
    for (const [name,items] of [...myLists()].reverse()) {
      if (term&&!normalize(name).includes(term)&&!listHistory.selected.has(name)) continue;
      const label=node("label"),box=node("input");
      box.type="checkbox";box.checked=listHistory.selected.has(name);
      box.onchange=()=>{
        listHistory.select(name,box.checked);
        filter();renderBasket();
      };
      label.append(box,node("span",name),node("small",items.length+" 题"));host.append(label);
    }
    if (!host.childElementCount) host.append(node("p","没有找到这个题单.","hint"));
  }
  function refreshHistorySummary() {
    const count=listHistory.selected.size;
    $("history-active").hidden=!count;
    $("history-toggle").textContent=count?"避开题单 · "+count:"避开题单";
    $("history-toggle").classList.toggle("history-on",!!count);
    if (!count) return;
    const name=[...listHistory.selected][0];
    const label=count===1?"「"+name+"」":count+" 份题单";
    const kept=[...basket.values()].filter(listHistory.excludes).length;
    $("history-summary").textContent="已避开 "+hiddenCount+" 道同版题 · "+label+
      (kept?"　篮中保留 "+kept+" 道":"");
  }
  function clearHistory() {
    listHistory.clear();renderHistoryChoices();filter();renderBasket();
  }
  function showMembership(row) {
    const host=$("membership-lists");host.replaceChildren();
    for (const name of listHistory.names(row).slice().reverse()) {
      const number=myLists().get(name).findIndex(item=>item.revision===row.revision)+1;
      const line=node("div");
      line.append(node("span",name),node("small","第 "+number+" 题"));
      host.append(line);
    }
    $("membership-dialog").showModal();
    $("membership-dialog").querySelector(".dbody").scrollTop=0;
  }
  function appendHistory(chips,row) {
    const names=listHistory.names(row);
    if (names.length) {
      const text=names.length===1?"收录于「"+names[0]+"」":"收录于 "+names.length+" 份题单";
      const b=button(text,()=>showMembership(row),"link list-membership","stack");
      b.title="查看题单和题号";chips.append(b);
    }
    if (listHistory.changed(row)) chips.append(node("small","与所选题单中的旧题版本不同，请核对","list-revision-hint"));
  }
  function updateLists() {
    refreshHistory(true);filter(false);renderBasket();
  }
  function replaceAt(row) {
    if (readBusy||!swaps.begin(row)) return;
    note();
    if ($("drawer").open) $("drawer").close();
    basketChange();
    window.scrollTo(0,0);
    $("search").focus({preventScroll:true});
  }
  function refreshReplacement() {
    const target=swaps.target,last=swaps.last;
    const pos=target?swaps.position:last?[...basket.values()].indexOf(last.after)+1:0;
    $("replace-bar").hidden=!pos&&!forkName;
    $("replace-bar").classList.toggle("from-list",!pos&&!!forkName);
    $("replace-bar").classList.toggle("choosing",!!target);
    $("replace-cancel").hidden=!target;$("replace-undo").hidden=!!target||!last;
    $("replace-desc").textContent=target?"正在换第 "+pos+" 题　请从下方选择新题":
      last?"已替换第 "+pos+" 题，其他题顺序不变.":forkName?"原题单已保留. 在选题篮点「换题」，完成后存为新题单.":"";
  }
  function applyChoice(row) {
    if (!swaps.target) return toggle(row);
    const oldPicture=pictures.get(swaps.target.revision);
    if (!swaps.replace(row)) return note("这道题已在选题篮，请另选一道.");
    if(oldPicture)swapPictures.set(swaps.last,oldPicture);
    basketChange();
  }
  function cancelReplacement() {
    swaps.cancel();basketChange();
  }
  function suggestListName(name) {
    const base=name.slice(0,48);
    let next=base+"（新）";
    for (let i=2;myLists().has(next);i++) next=base+"（新 "+i+"）";
    return next;
  }
  function startFromList(name,matches) {
    if (basket.size&&!confirm("用「"+name+"」开始换题？将替换当前选题篮和未存的配图，原题单会保留.")) return;
    swaps.reset();basket.clear();
    for (const row of matches) basket.set(row.revision,row);
    restorePictures(myLists().get(name));
    forkName=name;
    $("lists-dialog").close();
    if ($("drawer").open) $("drawer").close();
    listHistory.clear();listHistory.select(name,true);setHistoryPanel(false);
    resetFilters(true);renderBasket();window.scrollTo(0,0);
    note();
  }
  function icon(id) {
    const ns="http://www.w3.org/2000/svg";
    const svg=document.createElementNS(ns,"svg"),use=document.createElementNS(ns,"use");
    svg.classList.add("ico");svg.setAttribute("aria-hidden","true");use.setAttribute("href","#i-"+id);svg.append(use);return svg;
  }
  function button(label,fn,cls="",image="") {
    const b=node("button",null,cls);b.type="button";
    if (image) b.append(icon(image));
    if (label) b.append(document.createTextNode(label));
    b.onclick=fn;return b;
  }
  function tool(symbol,name,fn,cls="") {
    const b=button("",fn,"tool "+cls,symbol);b.title=name;b.setAttribute("aria-label",name);return b;
  }
  function note(t="",error=false) {
    const box=$("toast");clearTimeout(noticeTimer);box.textContent=t;box.hidden=!t;
    box.classList.toggle("failure",error);
    if (t) noticeTimer=setTimeout(()=>{box.hidden=true;},error?9500:4800);
  }
  function tagBatch(rows,label,id) {
    const action=button("给这批题建议标签",()=>{
      if ($("send-dialog").open) $("send-dialog").close();
      assistant.openBatch(rows,label);
    },"link","spark");
    action.id=id;
    return action;
  }
  function status(t="",error=false,reports=[],loaded=[]) {
    const el=$("load-box");el.replaceChildren();el.hidden=!t;el.classList.toggle("failure",error);
    if (t) {
      const body=node("div");body.append(node("span",t));
      if (reports.length) {
        const detail=node("details");detail.open=reports.length<=3;
        detail.append(node("summary","查看 "+reports.length+" 条载入提示"));
        for (const report of reports) detail.append(node("p",report));
        body.append(detail);
      }
      if (loaded.length) {
        const payload=loaded.flatMap(b=>b.rows);
        const label="刚载入的 "+loaded.length+" 份文件";
        body.append(tagBatch(payload,label,"tag-loaded"));
      }
      el.append(body);if (!readBusy) el.append(tool("cross","关闭提示",()=>status()));
    }
  }
  function tagList() {
    return [...new Set(rows.flatMap(r=>mark(r).tags))].sort((a,b)=>a.localeCompare(b,"zh-Hans-CN"));
  }
  function index() {
    rows=shelf.all();oldById.clear();oldSources.clear();byRevision.clear();
    swaps.reconcile(rows);refreshHistory();
    if (!basket.size||!myLists().has(forkName)) forkName="";
    Sources.identify(rows);
    for (const r of rows) Sources.update(r,sourceEdits());
    for (const [revision,correction] of sourceEdits()) for (const id of correction.origins||[]) {
      if (!oldSources.has(id)) oldSources.set(id,[]);
      oldSources.get(id).push(revision);
    }
    for (const [revision,m] of marked()) for (const id of m.origins) {
      if (!oldById.has(id)) oldById.set(id,[]);
      oldById.get(id).push(revision);
    }
    for (const r of rows) {
      if (!byRevision.has(r.revision)) byRevision.set(r.revision,[]);
      byRevision.get(r.revision).push(r);
    }
  }
  function earlier(row) {
    const seen=mark(row).reviewed||[];
    const candidates=unique([row.origin,row.stemKey,row.reviewKey].filter(Boolean).flatMap(id=>oldById.get(id)||[]));
    return candidates.filter(k=>{
      const prior=marked().get(k);
      return k!==row.revision&&prior&&(prior.star||prior.tags.length)&&!seen.includes(k)&&!prior.reviewed?.includes(row.revision);
    });
  }
  function earlierSources(row) {
    if (!row.origin||sourceEdits().has(row.revision)) return [];
    return (oldSources.get(row.origin)||[]).map(id=>sourceEdits().get(id)).filter(edit=>
      Sources.fields.some(k=>Object.hasOwn(edit,k)&&edit[k]!==row.fields[k]));
  }
  function setMark(row,m) {
    if (!m.tags.length&&!m.star&&!m.reviewed?.length) marked().delete(row.revision);
    else {
      const clues=(byRevision.get(row.revision)||[row]).flatMap(r=>[r.origin,r.stemKey,r.reviewKey]).filter(Boolean);
      marked().set(row.revision,{...m,origins:unique([...m.origins,...clues])});
    }
  }
  async function persist(beforeMerge) {
    if (shelf.practice) return;
    return persistReal(beforeMerge);
  }
  async function persistReal(beforeMerge) {
    if (!canWrite) {stored=false;status("未能读出旧标记，本页已暂停写入本机存储. 请导出个人备份.",true);return;}
    persisting++;receipt.refresh(serializePersonal);
    try {
      await store.put("marks",backup(personal,lists),Sources.listEdits(corrections),beforeMerge);
      stored=true;
      if(beforeMerge)beforeMerge.saved=true;
    }
    catch {stored=false;status("浏览器未能保存标记. 请在「标签与备份」里导出备份，关闭前保留文件.",true);}
    finally {persisting--;privacy();}
  }
  function privacy() {
    $("private-tip").textContent=shelf.practice?"示例可自由试用，原库只读.":!stored?"本机未保存，请先导出备份.":
      persisting?"正在保存个人标记…":personal.size||lists.size||corrections.size?"原库只读. 标记仅存本机，换浏览器或升级前请先导出个人备份.":"原库只读，标记保存在本机.";
  }
  function refreshBatchUndo() {
    if (lastBatch?.map!==marked()) lastBatch=null;
    if (lastBatch) {
      lastBatch.delta.prune(marked());
      if (!lastBatch.delta.size) lastBatch=null;
    }
    $("index-undo").hidden=!lastBatch;
    if (lastBatch) $("undo-desc").textContent="可撤销上次为 "+lastBatch.delta.size+" 道题追加的标签.";
  }
  function refreshMarks(beforeMerge) {
    refreshBatchUndo();index();
    const known=new Set(tagList());
    for (const tag of activeTags) if (!known.has(tag)) activeTags.delete(tag);
    const saved=persist(beforeMerge);renderNav();filter(false);renderBasket();return saved;
  }
  function facet(name,amount,selected,callback,svg="",cls="") {
    const b=button("",callback,"facet "+cls,svg);
    b.append(node("span",name),node("small",String(amount)));
    b.setAttribute("aria-pressed",String(selected));b.title=name;return b;
  }
  function setScope(val) {
    scope=val;bookId=0;if (val==="untagged") activeTags.clear();syncDirectories();renderNav();filter();
  }
  function activeHandout() {
    if (bookId) return shelf.books.find(b=>b.handout&&b.id===bookId);
    return shelf.books.length===1&&shelf.books[0].handout?shelf.books[0]:null;
  }
  function renderHandout() {
    const book=activeHandout();
    const books=shelf.books.filter(b=>b.handout),selector=$("handout-select");
    $("handout-bar").hidden=!books.length;
    if (!books.length) return;
    selector.hidden=shelf.books.length===1;
    selector.replaceChildren(new Option("选择要另存的讲义…",""),
      ...books.map(b=>new Option(b.label+" · "+b.rows.length+" 题",String(b.id))));
    selector.value=book?String(book.id):"";
    $("handout-name").textContent=selector.hidden&&book?book.label+"　":"";
    if (!book) {
      $("handout-tip").textContent="先选一份讲义可整份另存. 只要几题，请选入篮中送回 EE.";
      $("save-whole").disabled=true;$("save-whole").textContent="另存整份";return;
    }
    const manual=book.manual?"请另存题库. 如要继续改分段，需保留原讲义和单独下载的分题记录. "+
      (book.rows.some(r=>!r.eeClass)?"普通正文分出的题暂为未分类，另存后按 EE 默认的一类题编号. ":""):"";
    const caution=book.warnings.length?" 有需核对的内容，请对照原稿.":"";
    $("handout-tip").textContent="已载入 "+book.rows.length+" 题. "+manual+
      (book.ignoredBody?book.ignoredBody+" 段非空正文留在原讲义. ":"")+
      (book.skipped?"已跳过 "+book.skipped+" 题. ":"")+caution;
    $("save-whole").textContent="另存整份 · "+book.rows.length+" 题";
    $("save-whole").disabled=book.rows.length>300;
    if (book.rows.length>300) $("handout-tip").textContent+=" 每次最多 300 题，请分批选入后送回 EE.";
  }
  // Only offer a shortcut for a filtered handout. It appends new items and
  // preserves the teacher's existing order, just like selecting them one by one.
  function remainingHits() {
    const book=activeHandout();
    if (!book||swaps.target||!results.length||results.length>=book.rows.length) return [];
    const extra=new Map();
    for (const r of results) if (r.bank===book.id&&!has(r)&&!extra.has(r.revision)) extra.set(r.revision,r);
    return [...extra.values()];
  }
  function renderPickHits() {
    const b=$("pick-hits"),n=remainingHits().length;
    b.hidden=!n||basket.size+n>300;
    if (b.hidden) return;
    b.textContent=(basket.size?"再选入 ":"选入筛出的 ")+n+" 题"+(results.length>pageSize?"（跨页）":"");
    b.title="将本组筛选结果中还没选过的题按顺序追加到选题篮，同版题只选一次";
  }
  function renderNav() {
    const slices=$("slices"),books=$("books"),facets=$("facets");
    slices.replaceChildren();books.replaceChildren();facets.replaceChildren();
    const counts=[["全部题目","all",rows.length,"stack"],["我的收藏","star",rows.filter(isSaved).length,"star"],
      ["未打标签","untagged",rows.filter(r=>!mark(r).tags.length).length,"mark"]];
    const need=rows.filter(r=>earlier(r).length).length;
    if (need) counts.push(["旧标记待核对","changed",need,"mark"]);
    for (const [label,key,n,symbol] of counts)
      slices.append(facet(label,n,scope===key&&!bookId,()=>setScope(key),symbol));
    for (const b of shelf.books) books.append(facet(b.label,b.rows.length,bookId===b.id,()=>{
      bookId=bookId===b.id?0:b.id;scope="all";syncDirectories();renderNav();filter();
    },"book","sourcebook"));
    $("example").hidden=!shelf.practice;showResume();renderHandout();personalView.caption();
    $("book-heading").textContent=shelf.books.some(b=>b.indexOnly)?"本次可搜的文件":"已打开的文件";
    $("unload").hidden=shelf.practice;
    privacy();assistant?.counts();
  }
  function renderFacets(pool=rows) {
    const facets=$("facets"),input=$("tag-search"),labels=tagList();
    facets.replaceChildren();input.hidden=labels.length<=9;
    if (input.hidden) input.value="";
    const query=normalize(input.value);
    const tally=new Map();
    for (const r of pool) for (const t of mark(r).tags) tally.set(t,(tally.get(t)||0)+1);
    if (!labels.length) facets.append(node("p","给题目加标签后，就能在这里筛选.","empty-label"));
    labels.sort((a,b)=>Number(activeTags.has(b))-Number(activeTags.has(a))||(tally.get(b)||0)-(tally.get(a)||0));
    for (const t of labels) {
      if (query&&!normalize(t).includes(query)&&!activeTags.has(t)) continue;
      const b=facet(t,tally.get(t)||0,activeTags.has(t),()=>{
        if (activeTags.has(t)) activeTags.delete(t);
        else {activeTags.add(t);if (scope==="untagged") scope="all";}
        renderNav();filter();
      },"","tag-filter");
      b.prepend(node("i"));facets.append(b);
    }
    if (!facets.childElementCount) facets.append(node("p","没有符合的标签.","empty-label"));
    $("clear-tags").hidden=!activeTags.size;
  }
  function syncDirectories() {
    const names=[...new Set(rows.filter(r=>!bookId||r.bank===bookId).map(r=>r.directory).filter(Boolean))];
    $("directory").replaceChildren(new Option("全部目录",""),...names.map(n=>new Option(n,n)));
    $("directory").title="全部目录";
  }
  // Each row of the source chooser is a union. Counts respect every
  // other field, the current books, tags and search, across both tabs.
  const selectedSource=Object.fromEntries(Sources.fields.map(k=>[k,new Set()]));
  const moreSources=new Set(),sourceTerms=new Map();
  const sourceCount=()=>Sources.fields.reduce((n,k)=>n+selectedSource[k].size,0);
  function clearSources() {
    for (const set of Object.values(selectedSource)) set.clear();
    moreSources.clear();sourceTerms.clear();
  }
  function selectSource(field,value) {
    const set=selectedSource[field];
    if (value===null) set.clear();
    else if (set.has(value)) set.delete(value);
    else set.add(value);
    filter();
  }
  let sourcePool=[],selectableTags=[];
  function sourceHit(r,omit="") {
    return Sources.fields.every(k=>k===omit||!selectedSource[k].size||selectedSource[k].has(r.fields[k]));
  }
  const eeClasses=new Set(),classNames=["未分类","一类题","二类题","三类题"];
  function renderClasses(tally) {
    const bar=$("ee-classes"),kinds=new Set(rows.map(r=>r.eeClass||0));
    bar.replaceChildren();
    bar.hidden=shelf.practice||kinds.size<2;
    if (bar.hidden) return;
    bar.append(node("span","EE 题类"));
    for (const code of ["all",1,2,3,0]) {
      if (code!=="all"&&!kinds.has(code)) continue;
      const chip=button(code==="all"?"不限":classNames[code],()=>{
        if (code==="all") eeClasses.clear();
        else if (eeClasses.has(code)) eeClasses.delete(code);
        else eeClasses.add(code);
        filter();
      },"source-chip");
      chip.dataset.eeClass=code;
      chip.setAttribute("aria-pressed",code==="all"?!eeClasses.size:eeClasses.has(code));
      if (code!=="all") chip.append(node("small",tally[code]));
      bar.append(chip);
    }
  }
  function sourceChoices(k,area,count) {
    const set=selectedSource[k];
    const compare=k==="period"?(a,b)=>b.localeCompare(a,"zh-CN",{numeric:true}):
      (a,b)=>count.get(b)-count.get(a)||a.localeCompare(b,"zh-CN");
    const values=[...count.keys()].filter(Boolean).sort(compare);
    if (count.has("")) values.push("");
    const expanded=moreSources.has(k),query=normalize(sourceTerms.get(k));
    const active=values.filter(v=>set.has(v));
    const options=values.filter(v=>!set.has(v)&&(!query||normalize(v||"未填").includes(query)));
    const host=area.querySelector(".source-choice-list");
    function chip(v,total) {
      const b=button(v===null?"不限":v||"未填",()=>selectSource(k,v),"source-chip");
      b.setAttribute("aria-pressed",String(v===null?!set.size:set.has(v)));
      if (v!==null) b.append(node("small",String(total)));
      return b;
    }
    const visible=expanded?options:options.slice(0,Math.max(0,5-active.length));
    host.replaceChildren(chip(null),...[...active,...visible].map(v=>chip(v,count.get(v))));
    if (query&&!options.length&&!active.length) host.append(node("span","没有找到","hint"));
    if (expanded||options.length>visible.length) {
      const more=button(expanded?"收起":"更多",()=>{
        sourceTerms.delete(k);
        if (expanded) moreSources.delete(k);else moreSources.add(k);
        renderSourcePanel();
        const input=$("source-groups").querySelector('[data-field="'+k+'"] input');
        if (input) input.focus({preventScroll:true});
      },"link more-source");
      more.setAttribute("aria-expanded",String(expanded));host.append(more);
    }
  }
  function renderSourcePanel() {
    const n=sourceCount(),toggle=$("source-toggle"),panel=$("source-panel");
    const described=rows.filter(r=>Sources.has(r.fields)).length;
    toggle.hidden=!described&&!n;
    if (toggle.hidden) panel.hidden=true;
    toggle.setAttribute("aria-expanded",String(!panel.hidden));
    toggle.querySelector("span").textContent="来源筛选"+(n?" · "+n:"");
    $("clear-source").hidden=!n;
    if (panel.hidden) return;
    $("source-summary").textContent="已打开的题中有 "+described+" 题注明了来源."+
      (!$("formula-bar").hidden?" 下列计数合并文字和公式结果.":"");
    const host=$("source-groups");host.replaceChildren();
    for (const k of Sources.fields) {
      const tally=new Map();
      for (const row of sourcePool) {
        if (!sourceHit(row,k)) continue;
        const v=row.fields[k];tally.set(v,(tally.get(v)||0)+1);
      }
      for (const v of selectedSource[k]) if (!tally.has(v)) tally.set(v,0);
      const area=node("div",null,"source-group");area.dataset.field=k;
      const name=Sources.labels[k];
      const title=node("h3",name),items=node("div",null,"source-group-items");
      if (moreSources.has(k)&&tally.size>8) {
        const search=node("input",null,"text");search.type="search";search.autocomplete="off";
        search.placeholder="查找"+name;search.setAttribute("aria-label",search.placeholder);
        search.value=sourceTerms.get(k)||"";
        search.oninput=()=>{sourceTerms.set(k,search.value);sourceChoices(k,area,tally);};
        items.append(search);
      } else sourceTerms.delete(k);
      items.append(node("div",null,"source-choice-list"));area.append(title,items);host.append(area);
      sourceChoices(k,area,tally);
    }
  }
  function filter(reset=true) {
    clearTimeout(timer);timer=null;
    if (reset) page=0;
    const terms=normalize($("search").value).split(/\s+/).filter(Boolean);
    const dir=$("directory").value;
    const direct={plain:0,folder:0,tag:0,source:0,mix:0};sourcePool=[];selectableTags=[];
    const exact=[],related=[],required=[...activeTags],classCounts=[0,0,0,0],excluded=new Set();
    const query=JSON.stringify([terms,planFilter]);
    if (query!==lastQuery) {lastQuery=query;relatedTab=false;}
    for (const row of rows) {
      if (bookId&&row.bank!==bookId||dir&&row.directory!==dir) continue;
      const tags=mark(row).tags;
      if (scope==="star"&&!isSaved(row)||scope==="changed"&&!earlier(row).length) continue;
      if (!required.every(t=>tags.includes(t))) continue;
      const hit=terms.length?matchTerms(row,tags,terms):{kind:"",symbols:[]};
      if (!hit) continue;
      const ai=planFilter?Assistant.score(planFilter,row,tags):null;
      if (planFilter&&!ai) continue;
      // Selecting a tag exits “untagged”, but leaves the other filters in place.
      const kind=row.eeClass||0,classHit=!eeClasses.size||eeClasses.has(kind);
      if (listHistory.excludes(row)) {
        if ((scope!=="untagged"||!tags.length)&&classHit&&sourceHit(row)) excluded.add(row.revision);
        continue;
      }
      if (scope==="untagged"&&tags.length) {
        if (classHit&&sourceHit(row)) selectableTags.push(row);
        continue;
      }
      if (sourceHit(row)) classCounts[kind]++;
      if (!classHit) continue;
      sourcePool.push(row);
      if (!sourceHit(row)) continue;
      row.score=ai?.points||0;
      const evidence=unique([...hit.symbols,...(ai?.symbols||[])]);
      if (evidence.length) {
        row.reason="相关公式 · "+evidence.join("、");related.push(row);
      } else {
        if (hit.kind) direct[hit.kind]++;
        row.reason=ai?ai.matched.join("、"):({plain:"题面",folder:"目录或库名",source:"来源",tag:"标签",mix:"组合"}[hit.kind]||"");
        exact.push(row);
      }
    }
    hiddenCount=excluded.size;refreshHistorySummary();
    if (!related.length) relatedTab=false;
    else if (!exact.length) relatedTab=true;
    const showRelated=relatedTab;
    $("formula-bar").hidden=!related.length;
    $("text-tab").disabled=!exact.length;
    $("text-tab").textContent="文字命中 "+exact.length;
    $("formula-tab").textContent="相关公式 "+related.length;
    $("text-tab").setAttribute("aria-pressed",String(!showRelated));
    $("formula-tab").setAttribute("aria-pressed",String(showRelated));
    $("formula-tip").textContent=!exact.length?"没有文字命中，已列出题干符号相关的题.":showRelated?
      "仅列题干符号命中，未重复列入文字结果.":"另有 "+related.length+" 道题含相关符号.";
    results=showRelated?related:exact;
    otherResults=showRelated?exact:related;
    if (planFilter) results.sort((a,b)=>b.score-a.score);
    const total=Math.max(1,Math.ceil(results.length/pageSize));
    page=Math.max(0,Math.min(page,total-1));
    const filtered=!!(terms.length||scope!=="all"||bookId||dir||activeTags.size||sourceCount()||eeClasses.size||planFilter||listHistory.selected.size);
    $("tag-matches").hidden=!filtered||!results.length;
    $("tag-matches").textContent="给结果加标签";renderPickHits();
    $("count").textContent=(filtered?"找到 ":"共 ")+results.length+" 题";
    $("prev").disabled=page===0;$("next").disabled=page+1>=total;
    $("pages").hidden=total<=1;$("number").textContent=(page+1)+" / "+total;
    $("clear-filters").hidden=!filtered;$("shortcut").hidden=!!terms.length;
    const reasons=[];
    if (terms.length) for (const [k,label] of [["plain","题面"],["source","来源"],["folder","目录或库名"],["tag","标签"],["mix","题号或组合"]])
      if (direct[k]) reasons.push(label+" "+direct[k]);
    $("match").replaceChildren();
    if (planFilter) {
      const text=planFilter.groups.map(g=>g.join(" / ")).join("、")+(planFilter.exclude.length?"，排除 "+planFilter.exclude.join("、"):"");
      $("match").append(button("AI 找题 · "+text+" ×",()=>{planFilter=null;filter();},"pill on"),node("span","按关键词命中排序"));
    }
    if (reasons.length&&!planFilter&&!showRelated) $("match").append(node("span",reasons.join("　·　")));
    renderClasses(classCounts);
    renderSourcePanel();
    for (const k of Sources.fields) for (const v of selectedSource[k]) {
      const chip=button((v||Sources.labels[k]+"未填")+" ×",()=>selectSource(k,v),"pill source-on");
      chip.title="移除"+Sources.labels[k]+"筛选";$("match").append(chip);
    }
    renderFacets(scope==="untagged"?selectableTags:results);
    if (activeTags.size) $("match").append(node("span","同时含有"));
    for (const t of activeTags) $("match").append(button(t+" ×",()=>{activeTags.delete(t);renderNav();filter();},"pill on"));
    $("match").hidden=!$("match").childElementCount;
    renderPage();
  }
  function resetFilters(keepHistory=false) {
    if (keepHistory!==true) {
      const redraw=!!listHistory.selected.size;
      listHistory.clear();setHistoryPanel(false);$("history-search").value="";
      if (redraw) renderBasket();
    }
    activeTags.clear();eeClasses.clear();clearSources();planFilter=null;$("tag-search").value="";bookId=0;scope="all";$("search").value="";syncDirectories();renderNav();filter();
  }
  // Only navigate pictures of this one field. Opening a stem image must
  // never reveal answer or solution figures from the same record.
  const pictureName=(pic,field)=>pic.option?pic.option+" 项配图":({stem:"题干配图",answer:"答案配图",solution:"解析配图"})[field];
  let gallery=null;
  function scalePicture(scale=1) {
    if (!gallery) return;
    const stage=$("picture-stage"),img=$("picture-host").firstElementChild;
    if (!img||!img.naturalWidth||!img.naturalHeight) return;
    const fit=Math.min((stage.clientWidth-40)/img.naturalWidth,(stage.clientHeight-40)/img.naturalHeight);
    const unit=gallery.pictures[gallery.index].preview?fit:Math.min(fit,2.5);
    gallery.scale=scale;
    img.width=Math.max(1,Math.round(img.naturalWidth*unit*scale));
    img.height=Math.max(1,Math.round(img.naturalHeight*unit*scale));
    $("picture-minus").disabled=scale<=1;$("picture-plus").disabled=scale>=4;
    $("picture-fit").textContent=scale===1?"适应窗口":"重置 · "+Math.round(scale*100)+"%";
    stage.scrollLeft=(stage.scrollWidth-stage.clientWidth)/2;
    stage.scrollTop=(stage.scrollHeight-stage.clientHeight)/2;
  }
  function browsePicture(delta) {
    if (!gallery) return;
    const {pictures,index,field}=gallery;
    const i=Math.max(0,Math.min(pictures.length-1,index+delta));
    gallery.index=i;gallery.scale=1;
    const pic=pictures[i],img=node("img");
    img.alt=pictureName(pic,field);
    $("picture-title").textContent=img.alt+(pic.preview?" · "+pic.preview+" 近似预览，请在 EE 核对":"");
    $("picture-index").textContent=(i+1)+" / "+pictures.length;
    $("picture-prev").disabled=i===0;$("picture-next").disabled=i+1===pictures.length;
    $("picture-index").parentElement.hidden=pictures.length<2;
    $("picture-host").replaceChildren(img);
    img.onload=()=>{if (img.isConnected) scalePicture();};
    img.onerror=()=>img.replaceWith(node("span","本图无法预览，请在原库核对.","warning-text"));
    img.src=pic.data;
  }
  function bindPictures() {
    const dialog=$("picture-dialog");
    dialog.onclose=()=>{gallery=null;$("picture-host").replaceChildren();};
    const zoom=delta=>{if (gallery) scalePicture(Math.min(4,Math.max(1,gallery.scale+delta)));};
    $("picture-plus").onclick=()=>zoom(.5);$("picture-minus").onclick=()=>zoom(-.5);
    $("picture-fit").onclick=()=>scalePicture();
    $("picture-prev").onclick=()=>browsePicture(-1);$("picture-next").onclick=()=>browsePicture(1);
    dialog.onkeydown=e=>{
      if (e.ctrlKey||e.metaKey||e.altKey) return;
      if (["ArrowLeft","ArrowRight"].includes(e.key)&&gallery.pictures.length>1)
        browsePicture(e.key==="ArrowLeft"?-1:1);
      else if (["=","+","-"].includes(e.key)) zoom(e.key==="-"?-.5:.5);
      else return;
      e.preventDefault();
    };
    window.addEventListener("resize",()=>{if (gallery) scalePicture(gallery.scale);});
  }
  function viewPictures(pictures,index,field="stem") {
    gallery={pictures,index,field,scale:1};
    $("picture-dialog").showModal();browsePicture(0);
  }
  function showPart(value,images,field) {
    const body=localMath(value||""),pictures=images.filter(i=>i.field===field);
    let grid;
    pictures.forEach((pic,index)=>{
      const img=node("img",null,"pic");img.alt=pictureName(pic,field);
      const thumb=button("",()=>viewPictures(pictures,index,field),"picture-thumb");
      thumb.title="放大查看"+img.alt;thumb.setAttribute("aria-label",thumb.title);
      img.onerror=()=>thumb.replaceWith(node("span","配图请到 EE 核对.","warning-text"));
      img.src=pic.data;thumb.append(img);
      if (pic.option) {
        if (!grid) {grid=node("div",null,"picture-grid");body.append(grid);}
        const pair=node("div");pair.append(node("b",pic.option+"."),thumb);grid.append(pair);
      } else {
        grid=null;body.append(thumb);
      }
    });
    return body;
  }
  function pickDisplay(btn,row) {
    const selected=has(row);
    btn.classList.toggle("is-added",selected);btn.setAttribute("aria-pressed",String(selected));
    btn.replaceChildren();
    if (selected) btn.append(icon("check"),"已选");
    else btn.append(node("span","＋"),"选入");
    btn.title=selected?"从选题篮移除":"加入选题篮";
    btn.disabled=!!swaps.target&&selected;
    if (swaps.target) {
      btn.textContent=selected?"已在篮中":"换到第 "+swaps.position+" 题";
      btn.title=selected?"请挑选篮外的题":"替换第 "+swaps.position+" 题，保留其他题的顺序";
    }
    btn.closest(".result-card")?.classList.toggle("picked",selected);
  }
  function matchCard(row,q) {
    const card=node("article",null,"result-card");card.id="item-"+row.bank+"-"+row.id;
    const top=node("div",null,"result-head"),source=node("div",null,"source");
    const place=[row.book,row.directory].filter(Boolean).join("　/　");
    source.append(node("span",place),node("small","#"+row.id));source.title=place;
    if (row.eeClass&&!shelf.practice) source.append(node("span",classNames[row.eeClass],"ee-class"));
    const select=button("",()=>applyChoice(row),"pick"),star=tool("star",isSaved(row)?"取消收藏":"收藏这道题",()=>{
      const m=mark(row);setMark(row,{...m,star:!m.star});refreshMarks();
    },"favorite");
    star.setAttribute("aria-pressed",String(isSaved(row)));
    top.append(source,star,select);card.append(top);
    row.caption=q.stem?.split("\n",1)[0]||"";
    const stem=showPart(q.stem||row.plain,q.images,"stem");stem.classList.add("question");
    card.append(stem);
    const notes=[...q.notes];
    if (row.handoutNote) notes.push(row.handoutNote);
    if (!row.compatible) notes.push("该题只支持定位，不能直接中转");
    if (q.notes.length&&!q.notes.some(t=>t.includes("EE"))) notes.push("中转保留原题，请在 EE 核对");
    const explanation=node("details",null,"explanation");
    const sum=node("summary");sum.append(node("span","答案与解析"),icon("down"));
    explanation.append(sum);
    for (const [key,label] of [["answer","答案"],["solution","解析"]]) {
      if (!q[key]&&!q.images.some(i=>i.field===key)) continue;
      const part=node("div",null,"solution");
      part.append(node("b",label),showPart(q[key],q.images,key));explanation.append(part);
    }
    if (explanation.childElementCount===1)
      explanation.append(node("p",row.hasAnswer?"本页未能显示答案，请在 EE 查看.":"原库没有单独的答案记录.","hint"));
    if (stem.querySelector(".formula-error")||explanation.querySelector(".formula-error")) notes.push("公式预览不完整，请在 EE 中核对");
    if (notes.length) card.append(node("p",unique(notes).join("，")+".","warning-text"));
    const foot=node("div",null,"result-foot"),chips=node("div",null,"tags");
    for (const label of mark(row).tags) chips.append(button(label,()=>{
      if (activeTags.has(label)) activeTags.delete(label);else activeTags.add(label);
      renderNav();filter();window.scrollTo(0,0);
    },"pill"+(activeTags.has(label)?" on":"")));
    const change=button("标签",()=>openTags([row],false,q),"edit-tags","mark");
    change.title="添加或编辑个人标签";chips.append(change);
    const cue=Sources.fields.map(k=>row.fields[k]).filter(Boolean).join(" · ");
    const manual=sourceEdits().has(row.revision);
    const from=button(cue||"来源",()=>openTags([row],false,q,true),"edit-source"+(cue?" with-value":""));
    from.title=(manual?"手动修改":cue?"题头识别":"补充来源")+"，点击编辑"+(row.heading?"　"+row.heading:"");
    from.setAttribute("aria-label","编辑来源"+(cue?"，"+cue:""));chips.append(from);
    function reviewPrevious(source) {
      const show=question=>openTags([row],!source,question,source);
      if (!q.indexOnly) return show(q);
      personalView.originals([row],async()=>{
        try {show((await shelf.previews([row])).get(row.uid));}
        catch {note("未能读取当前原题，请重新选择题库.",true);}
      });
    }
    if (earlierSources(row).length) chips.append(button("核对旧来源",()=>reviewPrevious(true),"link prior-source"));
    if (earlier(row).length) chips.append(button("核对旧标记",()=>reviewPrevious(false),"link warning-text"));
    if (row.reason&&row.reason!=="题面") {
      const symbol=row.reason.startsWith("相关公式");
      chips.append(node("small",(symbol?"":"匹配")+row.reason,symbol?"why math-hit":"why"));
    }
    appendHistory(chips,row);
    const dup=byRevision.get(row.revision)?.length;
    if (dup>1) chips.append(node("small",dup+" 处原题相同，共用标记","why"));
    const reveal=button("答案与解析",()=>{explanation.open=!explanation.open;},"reveal");
    reveal.append(icon("down"));reveal.setAttribute("aria-expanded",String($("answers").checked));
    explanation.ontoggle=()=>reveal.setAttribute("aria-expanded",String(explanation.open));
    explanation.open=$("answers").checked;
    if (q.indexOnly) {
      card.classList.add("index-only");
      if (!q.stem) stem.textContent="未提取到题干文字，可查看原题.";
      const open=button("查看原题",()=>personalView.originals([row],()=>{
        const elem=$(card.id);
        if (elem) {elem.querySelector("details").open=true;elem.scrollIntoView({block:"nearest"});}
      }),"reveal load-original");
      open.title="只读取这道题所在的题库，查看完整公式、题图和答案";
      foot.append(chips,open);card.append(foot);
    } else {
      foot.append(chips,reveal);card.append(foot,explanation);
    }
    pickDisplay(select,row);current.set(row.uid,{select,row});
    return card;
  }
  async function renderPage() {
    const run=++version,host=$("results"),visible=results.slice(page*pageSize,(page+1)*pageSize);
    current.clear();
    if (!visible.length) {
      const empty=node("div",null,"no-result");
      empty.append(icon("search"),node("h3","没有找到匹配的题目"),
        node("p",hiddenCount?"符合条件的题都在你避开的题单中. 可以保留其他筛选，只取消避重.":"换个关键词，或减少一些筛选条件."),
        hiddenCount?button("只取消避重",clearHistory,"quiet"):button("查看全部题目",resetFilters,"quiet"));
      host.replaceChildren(empty);host.setAttribute("aria-busy","false");return;
    }
    host.setAttribute("aria-busy","true");
    try {
      const items=await shelf.previews(visible);
      if (run!==version) return;
      host.replaceChildren(...visible.map(r=>matchCard(r,items.get(r.uid))));
    } catch(e) {
      if (run===version) host.replaceChildren(node("p",e.message,"warning"));
    } finally {if (run===version) host.setAttribute("aria-busy","false");}
  }
  function basketChange() {
    for (const {select,row} of current.values()) pickDisplay(select,row);
    renderBasket();
  }
  function toggle(row) {
    if (has(row)) {
      if(pictures.has(row.revision)&&!confirm("同时移除篮中这张配图？已保存的题单不变."))return;
      basket.delete(row.revision);
    }
    else {
      if (basket.size>=300) return note("每次最多选 300 题，请分批回送.",true);
      basket.set(row.revision,row);
    }
    swaps.reset();if (!basket.size) forkName="";basketChange();
  }
  function move(revision,to) {
    const entries=[...basket],from=entries.findIndex(([id])=>id===revision);
    if (from<0||to<0||to>=entries.length||from===to) return;
    swaps.reset();
    const [item]=entries.splice(from,1);entries.splice(to,0,item);
    basket.clear();for (const [id,row] of entries) basket.set(id,row);
    basketChange();$("basket-items").children[to]?.scrollIntoView({block:"nearest"});
  }
  function renderBasket() {
    for(const id of pictures.keys())if(!basket.has(id))pictures.delete(id);
    const count=basket.size,host=$("basket-items"),oldScroll=host.scrollTop;
    refreshReplacement();refreshHistorySummary();
    host.replaceChildren();
    $("basket-num").textContent=count;
    $("export-label").textContent=count?"送回 EE · 篮中 "+count+" 题":"送回 EE";
    renderPickHits();
    $("clear-picks").hidden=$("multi-actions").hidden=!count;
    $("view-basket").textContent=count?"查看选题篮（"+count+"）":"选题篮（0）";
    $("export").disabled=!count||readBusy||exporting;
    if (!count) {
      const empty=node("div",null,"empty-basket");
      empty.append($("basket-drawing").content.cloneNode(true),node("strong","还没选题"),node("p","点题目右上角的「选入」\n在这里排好带回 EE 的顺序."));
      host.append(empty);return;
    }
    [...basket.values()].forEach((r,i)=>{
      const box=node("div",null,"basket-row");box.draggable=true;box.dataset.uid=r.uid;
      const order=node("div",String(i+1).padStart(2,"0"),"ordinal");
      const body=node("div",null,"basket-body");
      const lead=button(r.plain.replace(/[\n\r\t]+/g," ").slice(0,85)||"原题 #"+r.id,()=>locate(r),"basket-title");
      const caption=r.caption||r.demo?.stem.split("\n",1)[0];
      if (caption&&caption.length<=230) {
        const math=localMath(caption);
        if (!math.querySelector(".formula-error")) lead.replaceChildren(...math.childNodes);
      }
      lead.title=listHistory.excludes(r)?"查看篮中保留的题，不改变筛选":"回到这道题";
      body.append(lead);
      const foot=node("div",null,"basket-line");
      const up=tool("up","第 "+(i+1)+" 题上移",()=>move(r.revision,i-1));
      const down=tool("down","第 "+(i+1)+" 题下移",()=>move(r.revision,i+1));
      up.disabled=i===0;down.disabled=i+1===count;
      const changing=swaps.target===r;
      const change=button(changing?"取消":"换题",()=>changing?cancelReplacement():replaceAt(r),"link replace-pick");
      change.setAttribute("aria-label",changing?"取消换题":"替换第 "+(i+1)+" 题");
      change.disabled=readBusy;
      box.classList.toggle("changing",changing);
      if (listHistory.excludes(r)) box.classList.add("from-prior-list");
      const location=node("small",r.book+" · #"+r.id);
      location.title=location.textContent;
      foot.append(location,change,up,down);
      body.append(foot);
      const drawing=pictures.get(r.revision);
      const edit=button(drawing?(drawing.kind==="triangle"?"三角形 · 改图":"二次函数 · 改图"):"＋ 配图",()=>editPicture(r,i+1),"link edit-picture");
      edit.disabled=readBusy;
      edit.setAttribute("aria-label","第 "+(i+1)+" 题"+(drawing?"修改配图":"配图"));
      const art=node("div",null,"picture-line");art.append(edit);
      if(drawing)art.append(button("移除图",()=>{
        if(confirm("移除第 "+(i+1)+" 题的配图？已保存的题单不变.")){pictures.delete(r.revision);renderBasket();}
      },"link remove-picture"));
      body.append(art);
      box.append(order,body,tool("cross","移除第 "+(i+1)+" 题",()=>toggle(r),"remove"));
      box.ondragstart=e=>{e.dataTransfer.setData("text/x-ee-index",r.revision);e.dataTransfer.effectAllowed="move";};
      box.ondragover=e=>{if (e.dataTransfer.types.includes("text/x-ee-index")) {e.preventDefault();box.classList.add("over");}};
      box.ondragleave=()=>box.classList.remove("over");
      box.ondrop=e=>{
        e.preventDefault();box.classList.remove("over");
        const id=e.dataTransfer.getData("text/x-ee-index");
        if (basket.has(id)) move(id,i);
      };
      host.append(box);
    });
    host.scrollTop=oldScroll;
  }
  function currentReply(question) {
    const reply=node("details",null,"current-answer");
    reply.append(node("summary","核对当前答案与解析"));
    for (const key of ["answer","solution"]) {
      if (question[key]||question.images.some(p=>p.field===key))
        reply.append(showPart(question[key],question.images,key));
    }
    if (reply.childElementCount===1) reply.append(node("p","未能显示答案，请在 EE 核对.","hint"));
    return reply;
  }
  async function previewHeld(row) {
    // A look at a retained exercise should not reset the chosen exclusions.
    const modal=$("held-dialog"),body=$("held-body");
    const pos=[...basket.values()].indexOf(row)+1;
    if (!pos) return;
    $("held-title").textContent="选题篮 · 第 "+pos+" 题";
    $("held-replace").onclick=()=>{modal.close();replaceAt(row);};
    const place=node("p",row.book+" · #"+row.id,"hint");
    body.replaceChildren(place);modal.showModal();body.scrollTop=0;
    try {
      const q=(await shelf.previews([row])).get(row.uid);
      if (!modal.open||!place.isConnected) return;
      body.append(showPart(q.stem||row.plain,q.images,"stem"));
      if (q.indexOnly) {
        body.append(button("查看原题",()=>{
          modal.close();personalView.originals([row],()=>previewHeld(row));
        },"link"));
      } else if (row.hasAnswer) body.append(currentReply(q));
      if (q.notes.length||body.querySelector(".formula-error"))
        body.append(node("p","预览中有需核对的内容，请对照 EE 原题.","warning-text"));
    } catch {
      if (place.isConnected) body.append(node("p","未能读取题面，请核对原文件.","warning-text"));
    }
  }
  async function locate(row) {
    if ($("drawer").open) $("drawer").close();
    if (listHistory.excludes(row)) return previewHeld(row);
    const id="item-"+row.bank+"-"+row.id;
    if (otherResults.includes(row)) {relatedTab=!relatedTab;filter();}
    let idx=results.indexOf(row);
    if (idx<0) {
      resetFilters(true);idx=results.indexOf(row);
    }
    if (idx<0) return;
    const next=Math.floor(idx/pageSize);
    if (page!==next||!$(id)) {page=next;filter(false);}
    const stamp=version;
    for (let i=0;i<75&&!$(id)&&stamp===version;i++) await new Promise(r=>setTimeout(r,40));
    const el=$(id);
    if (!el||stamp!==version) return;
    el.scrollIntoView({block:"center"});el.classList.add("found");
    setTimeout(()=>el.classList.remove("found"),1700);
  }
  function labelsFor(map) {
    const counts=new Map();
    for (const m of map.values()) for (const t of m.tags) counts.set(t,(counts.get(t)||0)+1);
    return [...counts.keys()].sort((a,b)=>counts.get(b)-counts.get(a)||a.localeCompare(b,"zh-CN"));
  }
  function familiar(names,all=labelsFor(marked())) {
    const spelling=new Map(all.map(t=>[normalize(t),t]));
    return uniqueTags(names.map(t=>spelling.get(normalize(t))||t));
  }
  function showChoices() {
    const typed=$("tag-text").value.split(/[，,、\n]/).pop();
    const query=normalize(typed);
    const selected=$("tag-selected"),options=$("tag-options");
    selected.replaceChildren();options.replaceChildren();
    const prior=waiting?.flatMap(m=>m.tags)||[];
    const available=uniqueTags([...prior,...tagPool]).filter(t=>!locks.has(t)&&normalize(t).includes(query));
    for (const t of locks) {
      const remove=button(t+" ×",()=>{locks.delete(t);showChoices();$("tag-text").focus();},"pill on");
      remove.title="移除「"+t+"」";selected.append(remove);
    }
    $("tag-offer").textContent=query?(available.length?"匹配的已有标签":"回车添加新标签"):(prior.length?"旧标签带金色边框，点击沿用":available.length?"点选常用标签":"");
    $("tag-offer").hidden=!$("tag-offer").textContent;
    for (const t of available.slice(0,query?24:Math.max(12,prior.length))) {
      const b=button(t,()=>{
        const field=$("tag-text");
        if (query) field.value=field.value.slice(0,-typed.length);
        locks.add(t);showChoices();field.focus();
      },"pill");
      if (prior.includes(t)) {b.classList.add("previous");b.title="原来的标签";}
      options.append(b);
    }
  }
  // The same ordered preview is used for checking a saved list and a batch.
  // Read only the first screenful, then more at the teacher's request.
  function showSequence(host,entries,selection=null) {
    host.replaceChildren();
    let next=0;
    const more=button("",append,"link sequence-more");
    host.append(more);
    function append() {
      const start=next;
      const firstPage=selection?.scope?.pageIds.size;
      next=Math.min(entries.length,next+(start===0&&firstPage?firstPage:10));
      const previews=[];
      for (let index=start;index<next;index++) {
        const {row,source,number,missing}=entries[index],n=index+1;
        const slot=node("div",null,"sequence-item"),body=node("div",null,"sequence-body");
        const heading=node("div",null,"sequence-head");
        const location=source+" · #"+number;
        if (selection) {
          const box=node("input");box.type="checkbox";box.checked=selection.picked.has(row.revision);
          box.value=row.revision;box.setAttribute("aria-label","第 "+n+" 题，"+location);
          box.onchange=()=>{
            if (box.checked) selection.picked.add(row.revision);else selection.picked.delete(row.revision);
            updateBatch();
          };
          slot.append(box);slot.onclick=e=>{
            if (e.target!==box&&!e.target.closest("button")&&!window.getSelection()?.toString()) box.click();
          };
        }
        const idx=node("span",String(n).padStart(2,"0"),"sequence-no");idx.setAttribute("aria-label","第 "+n+" 题");
        slot.append(idx,body);body.append(heading);host.insertBefore(slot,more);
        heading.append(node("span",location));
        if (missing) {
          slot.classList.add("unavailable");
          body.append(node("span",missing,"missing-message"));continue;
        }
        if (selection?.hits.has(row.revision)&&selection.hits.size<entries.length)
          heading.append(node("span","筛选命中","sequence-hit"));
        if (!selection&&(row.fileBase!==source||row.id!==number))
          heading.append(node("span","当前来自 "+row.book+" #"+row.id,"sequence-alt"));
        const stem=node("div","读取题面…","sequence-stem");
        body.append(stem);
        previews.push({row,stem,heading});
      }
      more.hidden=next===entries.length;
      more.textContent="再看 "+Math.min(10,entries.length-next)+" 题（余 "+(entries.length-next)+" 题）";
      if (start===0&&firstPage&&next<entries.length)
        more.textContent="查看其他页的题（余 "+(entries.length-next)+" 题）";
      if (!previews.length) return;
      shelf.previews(previews.map(x=>x.row)).then(questions=>{
        for (const {row,stem,heading} of previews) {
          if (!stem.isConnected) continue;
          const q=questions.get(row.uid);
          const text=q.stem||row.plain;
          row.caption=text.split("\n",1)[0];
          const images=q.images.filter(im=>im.field==="stem");
          stem.replaceChildren(localMath(text));
          if (q.notes.length||stem.querySelector(".formula-error")) heading.append(node("small","请核对原题","warning-text"));
          const parts=stem.firstElementChild;
          const tall=parts.scrollHeight>parseFloat(getComputedStyle(parts).fontSize)*5.2;
          if (images.length||tall) {
            stem.classList.add("foldable");
            const show=button(images.length?"看题图与全文":"展开全文",()=>{
              const open=stem.classList.toggle("expanded");
              show.textContent=open?"收起":images.length?"看题图与全文":"展开全文";
              show.setAttribute("aria-expanded",String(open));
              if (images.length) stem.replaceChildren(open?showPart(text,images,"stem"):localMath(text));
            },"link sequence-open");
            show.setAttribute("aria-expanded","false");heading.append(show);
          }
        }
      }).catch(()=>{
        for (const {stem} of previews) stem.textContent="暂时无法预览，请按原库编号核对.";
      });
    }
    if (selection) selection.revealFirst=()=>{
      const i=entries.findIndex(e=>selection.picked.has(e.row.revision));
      if (i<0) return;
      while (i>=next) append();
      host.children[i].scrollIntoView({block:"nearest"});
    };
    append();
  }
  function updateBatch() {
    const count=batch.picked.size,total=editing.length;
    const hitOnly=count>0&&count===batch.hits.size&&[...batch.picked].every(id=>batch.hits.has(id));
    const scope=batch.scope,multiple=scope?.pages>1;
    const onlyPage=multiple&&[...batch.picked].every(id=>scope.pageIds.has(id));
    const pageFull=onlyPage&&count===scope.pageIds.size;
    $("batch-page").setAttribute("aria-pressed",String(!!pageFull));
    $("batch-all").setAttribute("aria-pressed",String(count===total));
    $("batch-range").hidden=!multiple;
    if (multiple) {
      const outside=[...batch.picked].filter(id=>!scope.pageIds.has(id)).length;
      const copies=results.length-total;
      $("batch-range").textContent="当前第 "+(page+1)+" / "+scope.pages+" 页，"+
        (outside?"还选了其他页的 "+outside+" 题.":"其他页未选.")+
        (copies?" 同版副本合并计数，标记共用.":"");
      $("batch-range").classList.toggle("all-pages",outside>0);
    }
    $("batch-hit").setAttribute("aria-pressed",String(hitOnly));
    $("batch-total").textContent="已勾选 "+count+" / "+total+" 题";
    $("apply-tag").disabled=!count;
    const range=multiple&&count?(pageFull?"本页":count===total?"全部":"选中"):"";
    $("apply-tag").textContent="追加到"+range+" "+count+" 题";
    if (sourceMode) sourcePreview();
    $("tag-error").hidden=true;
  }
  function chooseBatch(which) {
    if (!batch) return;
    batch.picked=new Set(which==="all"?editing.map(row=>row.revision):
      which==="page"?batch.scope.pageIds:which==="hit"?batch.hits:[]);
    if (which==="page") $("batch-rows").scrollTop=0;
    for (const el of $("batch-rows").querySelectorAll("input")) el.checked=batch.picked.has(el.value);
    updateBatch();
    if (which==="hit") batch.revealFirst();
  }
  function setSourceForm(values,restore=false) {
    restoreSource=restore;
    for (const k of Sources.fields) $("source-"+k).value=values[k];
    sourcePreview();
  }
  function prepareSource() {
    const row=editing[0];
    $("tags-title").textContent=batch?"批量补来源":"编辑来源";
    $("source-edit-tools").hidden=!!batch;
    $("source-original").textContent=batch?"只补勾选题的空栏，保留已有来源. 不确定的栏可以留空.":
      (row.heading?"原题头　"+row.heading:"没有识别到题头来源.")+(sourceEdits().has(row.revision)?"　已按你的修改显示.":"");
    const history=$("source-history"),prior=batch?[]:earlierSources(row);
    history.replaceChildren();history.hidden=!prior.length;
    if (prior.length) history.append(node("p",row.indexOnly?
      "可以直接填写来源. 要沿用旧值，请先从题卡点「核对旧来源」查看原题.":
      "题面或答案有变化，下面是旧版的手动修改. 请核对，点保存后才会沿用."));
    for (const edit of row.indexOnly?[]:prior) {
      const keys=Sources.fields.filter(k=>Object.hasOwn(edit,k));
      const text=keys.map(k=>Sources.labels[k]+" "+(edit[k]||"（清空）")).join(" · ");
      const line=node("div",text);
      line.append(button("填入旧值",()=>{
        for (const k of keys) $("source-"+k).value=edit[k];
        restoreSource=false;sourcePreview();
      },"link"));
      history.append(line);
    }
    for (const k of Sources.fields) {
      const known=unique(rows.map(r=>r.fields[k]).filter(Boolean));
      $("known-"+k).replaceChildren(...known.sort((a,b)=>a.localeCompare(b,"zh-CN")).map(s=>new Option(s,s)));
    }
    setSourceForm(batch?Sources.blank():row.fields);
  }
  function sourcePreview() {
    const apply=$("apply-tag"),preview=$("source-preview");
    try {
      const fields=Object.fromEntries(Sources.fields.map(k=>[k,Sources.clean($("source-"+k).value,k)]));
      const target=batch?editing.filter(r=>batch.picked.has(r.revision)):editing;
      const changes=[];
      for (const row of target) {
        const {next,changed}=Sources.changes(row,fields,!!batch,restoreSource);
        if (changed) changes.push([row.revision,next]);
      }
      const n=changes.length;
      apply.disabled=!n;
      apply.textContent=batch?"补到 "+n+" 题":"保存来源";
      preview.classList.remove("error");
      preview.textContent=batch?(!Sources.has(fields)?"填写一栏就可以. 只在本机保存，不添加个人标签.":
        "将补充 "+n+" 题，另有 "+(target.length-n)+" 题无需更改."):
        "只更改本机记录，不改原题库，也不占用个人标签.";
      return changes;
    } catch(e) {apply.disabled=true;preview.textContent=e.message;preview.classList.add("error");return [];}
  }
  function saveSources() {
    const changes=sourcePreview();
    if (!changes.length) return;
    for (const [id,fields] of changes) {
      if (Object.keys(fields).length) {
        const before=sourceEdits().get(id)?.origins||[];
        const origins=unique([...before,...(byRevision.get(id)||[]).map(r=>r.origin).filter(Boolean)]);
        sourceEdits().set(id,origins.length?{...fields,origins}:fields);
      } else sourceEdits().delete(id);
    }
    $("tags-dialog").close();refreshMarks();
    note("已更新 "+changes.length+" 道题的来源."+(shelf.practice?" 示例修改只在本页保留.":""));
  }
  function openTags(list,previous=false,question=null,editSource=false,scope=null) {
    if (!list.length||readBusy) return;
    editing=list;waiting=null;
    sourceMode=editSource;
    $("source-form").hidden=!sourceMode;$("tag-fields").hidden=sourceMode;
    const r=list[0],one=!!question,stem=$("tag-stem");
    batch=null;locks=new Set(one?mark(r).tags:[]);
    tagPool=labelsFor(marked());
    if (previous) {
      waiting=earlier(r).map(k=>marked().get(k));
      if (!waiting.length) return;
    }
    $("tags-title").textContent=previous?"核对可能相关的旧标记":one?"编辑个人标签":"批量加标签";
    $("tags-dialog").classList.toggle("batch-mode",!one);
    $("batch-scope").hidden=one;stem.hidden=!one;stem.replaceChildren();
    $("apply-tag").disabled=false;$("apply-tag").textContent="保存标签";
    $("batch-rows").replaceChildren();
    if (one) {
      stem.append(node("div",r.book+" · #"+r.id,"hint"),showPart(question.stem||r.plain,question.images,"stem"));
      if (r.hasAnswer&&(previous||sourceMode&&!question.indexOnly&&earlierSources(r).length)) {
        stem.append(currentReply(question));
      }
      if (question.notes.length||stem.querySelector(".formula-error"))
        stem.append(node("p","预览中有需核对的内容，请对照 EE 原题.","warning-text"));
    } else {
      const matching=new Set(results.map(row=>row.revision));
      const ids=list.map(row=>row.revision);
      batch={scope,picked:new Set(scope?scope.pageIds:ids),hits:new Set(ids.filter(id=>matching.has(id)))};
      $("batch-page").hidden=!scope||scope.pages<=1||scope.pageIds.size===ids.length;
      if (scope) {
        $("tags-title").textContent="给筛选结果加标签";
        $("batch-page").textContent="仅本页 · "+scope.pageIds.size+" 题";
      }
      $("batch-all").textContent=(scope?scope.pages>1?"全部结果 · "+scope.pages+" 页":"本页全部":"整个选题篮")+" · "+list.length+" 题";
      $("batch-rows").scrollTop=0;
      const which=$("formula-bar").hidden?"当前命中":relatedTab?"相关公式":"文字命中";
      $("batch-hit").textContent="仅"+which+" · "+batch.hits.size+" 题";
      $("batch-hit").disabled=!batch.hits.size||batch.hits.size===list.length;
      $("batch-hit").hidden=batch.hits.size===list.length;
      showSequence($("batch-rows"),list.map(row=>({row,source:row.book,number:row.id})),batch);updateBatch();
    }
    $("tag-text").value="";
    $("tag-tip").textContent=previous?"原记录或题干与旧题相符，答案和配图可能有变化. 请核对后点选要沿用的标签，再点保存.":
      one?"回车添加，也可以用逗号分隔多个标签. 点 × 移除，保存后生效.":"只给勾选的题追加，保留已有标签和选题篮顺序. 多个词用逗号分隔.";
    $("tag-prior-star").hidden=!waiting?.some(m=>m.star);$("prior-star").checked=false;
    $("tag-error").hidden=true;
    if (sourceMode) prepareSource();else showChoices();
    $("tags-dialog").showModal();
    $("tags-dialog").querySelector(".dbody").scrollTop=0;
    if (one||!matchMedia("(max-width: 640px)").matches) $(sourceMode?"source-period":"tag-text").focus({preventScroll:true});
  }
  function enterTags(e) {
    if (e.key!=="Enter"||e.isComposing||e.keyCode===229) return;
    e.preventDefault();
    if (!$("tag-text").value.trim()) {applyTags();return;}
    try {
      const names=familiar(splitTags($("tag-text").value),tagPool);
      for (const name of names) locks.add(name);
      $("tag-text").value="";$("tag-error").hidden=true;showChoices();
    } catch(e) {$("tag-error").hidden=false;$("tag-error").textContent=e.message;}
  }
  function applyTags() {
    if (sourceMode) return saveSources();
    try {
      const labels=familiar([...locks,...splitTags($("tag-text").value)],tagPool);
      const target=batch?editing.filter(row=>batch.picked.has(row.revision)):editing;
      if (!target.length) throw Error("请勾选要加标签的题.");
      const changes=target.map(row=>{
        const before=mark(row);
        const tags=batch?uniqueTags([...before.tags,...labels]):labels;
        if (tags.length>80) throw Error("每题最多 80 个标签，请减少数量.");
        return [row,{...before,tags,reviewed:waiting?unique([...(before.reviewed||[]),...earlier(row)]):before.reviewed,
          star:before.star||(!!waiting&&$("prior-star").checked)}];
      });
      if (batch&&!labels.length) throw Error("请填写或点选标签.");
      const delta=batch?tagBatchUndo(marked(),changes):null;
      if (delta&&!delta.size) {
        $("tags-dialog").close();note("勾选的题已含这些标签，没有重复添加.");return;
      }
      if (delta) lastBatch={map:marked(),delta};
      for (const [row,m] of changes) setMark(row,m);
      $("tags-dialog").close();refreshMarks();
      note("已更新 "+(delta?delta.size:changes.length)+" 道题的个人标记."+(shelf.practice?" 示例标记只在本页试用.":""));
    } catch(e) {$("tag-error").hidden=false;$("tag-error").textContent=e.message;}
  }
  function previewRename() {
    const from=$("rename-old").value,info=$("rename-info");
    $("rename-go").disabled=true;
    try {
      const tags=splitTags($("rename-new").value);
      if (tags.length!==1||from===tags[0]) throw Error("填写一个不同的新名称，其他标签与收藏保留.");
      const same=labelsFor(personal).find(t=>t!==from&&normalize(t)===normalize(tags[0]));
      const to=same||tags[0],{changed,next}=renameTag(personal,from,to);
      if (!changed) throw Error("没有需要修改的标签.");
      info.textContent="将"+(same?"合并到":"改为")+"「"+to+"」，影响全部个人标记中的 "+changed+" 道题，含当前未打开的题库. 确认后先下载一份修改前备份.";
      $("rename-go").disabled=false;
      return {next,changed,from,to};
    } catch(e) {info.textContent=e.message;}
  }
  function applyRename() {
    const change=previewRename();
    if (!change) return;
    download(backup(personal,lists,corrections),"EE标签修改前-"+shortDate()+".json","application/json");
    personal=change.next;
    if (!shelf.practice&&activeTags.delete(change.from)) activeTags.add(change.to);
    if (shelf.practice) persistReal();else refreshMarks();
    manage();$("marks-state").textContent="已更新 "+change.changed+" 道题的标签，其他标签和收藏已保留.";
  }
  const myLists=()=>shelf.practice?practiceLists:lists;
  let resume=null;
  function showResume() {
    const canResume=shelf.practice&&lists.size>0;
    $("resume-lists").hidden=!canResume;
    $("example-text").hidden=canResume;
    $("resume-lists").textContent="继续备课 · "+lists.size+" 份个人题单";
  }
  function resumeList(name,files) {
    resume={name,files,draft:$("list-name").value,practice:shelf.practice};
    $("lists-dialog").close();openFileWindow();
  }
  function backToList(target,line="",failed=false) {
    showLists(false,target.name);
    if (target.practice===shelf.practice) $("list-name").value=target.draft;
    const state=$("list-load-state");
    state.textContent=line;state.hidden=!line;state.classList.toggle("error",failed);
  }
  function showLists(edit=false,focusName="") {
    const modal=$("lists-dialog"),firstOpen=!modal.open;
    if (firstOpen) {
      $("list-name").value=forkName&&basket.size?suggestListName(forkName):"";$("list-notice").textContent="";
      $("list-load-state").hidden=true;
    }
    const host=$("list-recent"),saved=myLists();
    host.replaceChildren();
    $("list-compose").hidden=!basket.size;
    $("list-label").textContent="按当前"+(shelf.practice?"示例":"")+"选题篮的顺序保存 "+basket.size+" 题";
    const showPersonal=shelf.practice&&lists.size>0;
    $("lists-title").textContent=shelf.practice&&!showPersonal?"示例题单":"我的题单";
    $("lists-info").textContent=showPersonal?"当前显示示例题. 打开对应的题库或讲义后，就能预览个人题目.":
      shelf.practice?"示例题单只在本次打开时保留. 打开自己的题库后，就能保存个人题单.":
      "题单保存顺序、来源和配图参数，题目从原库读取. 换电脑或浏览器时，请带上原题库和个人备份.";
    $("list-empty").hidden=!!saved.size||showPersonal;
    $("list-empty").textContent=basket.size?"还没有题单. 在上面填写名称就能保存.":"还没有题单. 先选几道题，排好顺序，再点「存为题单」.";
    const origins=new Set(rows.map(r=>r.origin).filter(Boolean));
    const opened=new Set(rows.map(r=>r.fileBase));
    function render(name,items,offline) {
      const entries=offline?resolveList(items,new Map(),new Set(),new Set()):resolveList(items,byRevision,origins,opened);
      const missing=[],matches=[];
      entries.forEach(({row},i)=>row?matches.push(row):missing.push(i+1));
      const needed=unique(missing.map(n=>sourceName(items[n-1].source)));
      const box=node("section",null,"list-block"),head=node("div",null,"list-line"),tools=node("div",null,"list-tools");
      const label=missing.length&&!offline?"已找到 "+matches.length+" / "+items.length+" 题":items.length+" 题";
      const drawings=items.filter(item=>item.drawing).length;
      head.append(node("h3",name),node("small",label+(drawings?" · "+drawings+" 张配图":"")));box.append(head);
      if (missing.length) {
        const positions=missing.length===items.length?"全部 "+items.length+" 题":"第 "+missing.slice(0,8).join("、")+(missing.length>8?" 等":"")+" 题";
        if (!offline) box.append(node("p",positions+"尚未匹配，保留原顺序.","list-warning"));
        box.append(node("p",(offline?"对应题库":"需要核对")+"　"+needed.join("、"),"list-files"));
      }
      const detail=node("details",null,"list-details"),seq=node("div",null,"sequence");
      detail.append(node("summary",offline?"查看顺序和原库编号":"查看题面和顺序"),seq);
      detail.ontoggle=()=>{if (detail.open&&!seq.childElementCount) showSequence(seq,entries);};
      detail.open=focusName?focusName===name&&(!showPersonal||offline):!offline&&saved.size===1;
      box.append(detail);
      if (missing.length) {
        tools.append(button(offline?"打开对应题库":"补开题库",()=>resumeList(name,needed),"list-reopen quiet","folder"));
        if (!offline&&rows.length) {
          box.append(node("p","请先补开原版文件. EE 重新另存或分题时漏配答案，可能认不回旧题. 也可手动补题，另存一份.","list-files"));
          tools.append(button("手动补题",()=>recoverList(name,items,entries),"list-recover quiet"));
        }
      }
      if (!offline) {
        if (!missing.length) tools.append(button("按此换题",()=>startFromList(name,matches),"list-fork quiet"));
        if (matches.length) tools.append(button(missing.length?"只放入已找到的 "+matches.length+" 题":"放入选题篮",()=>{
          if (basket.size&&!confirm("用「"+name+"」的 "+matches.length+" 题替换当前选题篮？未保存的选择、配图和顺序会丢失.")) return;
          swaps.reset();forkName="";
          basket.clear();for (const r of matches) basket.set(r.revision,r);
          restorePictures(items);
          basketChange();modal.close();note("已按「"+name+"」的顺序放入 "+matches.length+" 道题.");
        },"muted"));
        if (basket.size&&forkName!==name) tools.append(button("更新为当前选题",()=>keepList(name),"link"));
        tools.append(button("删除",()=>{
          if (!confirm("删除题单「"+name+"」？原题、其他题单和个人标记都会保留.")) return;
          saved.delete(name);if (forkName===name) forkName="";
          updateLists();persist();showLists();$("list-notice").textContent="";
        },"link remove-list"));
      }
      box.append(tools);host.append(box);
    }
    function renderGroup(group,offline) {
      if (focusName&&group.has(focusName)) render(focusName,group.get(focusName),offline);
      for (const [name,items] of [...group].reverse()) if (name!==focusName) render(name,items,offline);
    }
    if (showPersonal) renderGroup(lists,true);
    if (showPersonal&&saved.size) host.append(node("h3","以下为本次示例题单","hint"));
    renderGroup(saved,false);
    if (firstOpen) modal.showModal();
    modal.querySelector(".dbody").scrollTop=0;
    if (edit&&basket.size) $("list-name").focus();
  }
  function recoverList(name,items,entries) {
    const leave=()=>{
      $("recovery-dialog").close();$("lists-dialog").close();
      note("题库正在更新. 请更新后重新打开题单核对.");
    };
    openListRecovery({name,items,entries,rows,showPart,currentReply,
      preview:async row=>(await shelf.previews([row])).get(row.uid),
      requireOriginal:(row,done)=>personalView.originals([row],done,{leave}),
      finish(ordered) {
        const present=new Set(rows);
        if (ordered.some(row=>!present.has(row))) {leave();return false;}
        if (basket.size&&!confirm("将按原序放入 "+ordered.length+" 道题，替换当前选题篮和未存的配图. 旧单仍会保留，换成不同版本的题需重新配图. 继续？")) return false;
        swaps.reset();forkName=name;basket.clear();
        for (const row of ordered) basket.set(row.revision,row);
        restorePictures(items);
        $("lists-dialog").close();if ($("drawer").open) $("drawer").close();
        basketChange();window.scrollTo(0,0);
        const changed=items.flatMap((item,i)=>item.drawing&&!basket.has(item.revision)?[i+1]:[]);
        $("replace-desc").textContent="已按原序补齐 "+ordered.length+" 题，原题单没有改动. "+
          (changed.length?"第 "+changed.join("、")+" 题已换版，旧配图未带入，请核对后重新配图. ":"")+"请存为新题单.";
        return true;
      },
    });
  }
  function keepList(update) {
    const name=(update||$("list-name").value).trim(),saved=myLists();
    const info=$("list-notice");info.className="error";
    if (!name||!basket.size) {info.textContent="请填入题单名称.";return;}
    if (forkName&&name===forkName) {info.textContent="原题单会保留，请给新题单换个名称.";return;}
    if (saved.size>=3000&&!saved.has(name)) {info.textContent="最多保留 3000 份题单，请先整理.";return;}
    if (saved.has(name)) {
      const prior=saved.get(name),missing=prior.filter(r=>!byRevision.has(r.revision)).length;
      const warning=missing?" 其中 "+missing+" 道尚未匹配的题将从题单移除.":"";
      if (!confirm("题单「"+name+"」已有 "+prior.length+" 题."+warning+" 确认用选题篮中的 "+basket.size+" 题、配图和当前顺序更新？")) return;
    }
    saved.delete(name);saved.set(name,[...basket.values()].map(r=>({
      revision:r.revision,origin:r.origin,source:r.fileBase.replace(/[\\/\x00-\x1f]/g," ").slice(0,256),number:r.id,
      ...(pictures.has(r.revision)?{drawing:pictures.get(r.revision)}:{}),
    })));
    info.className="";info.textContent="已保存「"+name+"」. "+(shelf.practice?"示例只在本次打开时保留.":"");
    forkName="";updateLists();$("list-name").value="";showLists(false,name);
    persist().then(()=>{if (!shelf.practice&&!stored) {info.className="error";info.textContent="本机写入失败，请立刻导出个人备份."; }});
  }
  function safetyStatus(){
    $("safety-copy").hidden=!previousMerge;
    if(previousMerge)$("safety-state").textContent=previousMerge.time+
      (previousMerge.saved?" · 仅保留最近一次.":" · 本页可取，请及时下载.");
  }
  function moveReport(){return migrationReport(lists,byRevision,shelf.practice)}
  function manage() {
    readToken++;
    safetyStatus();
    $("migration").open=false;
    $("move-lists").replaceChildren();
    $("move-help").textContent="ZIP 内有个人备份 JSON 和原库清单，不含原题和答案. 换电脑请另带原件，解压后导入 JSON.";
    const values=[...personal.values()];
    receipt.refresh(serializePersonal);$("restore-files").hidden=true;
    $("marks-summary").textContent=values.filter(m=>m.star||m.tags.length).length+" 道已标记　·　"+new Set(values.flatMap(m=>m.tags)).size+" 个标签　·　"+
      values.filter(m=>m.star).length+" 道收藏　·　"+lists.size+" 份题单"+(corrections.size?"　·　"+corrections.size+" 道手动来源":"");
    $("marks-state").textContent=shelf.practice?"这里管理的是个人资料. 示例的修改只在本页试用，不写入备份.":
      stored?"本机保存开启，建议定期备份.":"浏览器存储不可用，请导出以保留修改.";
    const names=labelsFor(personal);
    $("rename-tool").hidden=!names.length;$("rename-tool").open=false;
    $("rename-old").replaceChildren(...names.map(t=>new Option(t,t)));
    $("rename-new").value="";previewRename();
    $("pack-move").disabled=$("save-tags").disabled=!personal.size&&!lists.size&&!corrections.size;
    $("restore-preview").hidden=true;proposed=null;
    if (!$("manage-dialog").open) $("manage-dialog").showModal();
  }
  async function restore(file) {
    if (!file) return;
    const el=$("restore-summary"),token=++readToken;
    proposed=null;$("confirm-restore").disabled=true;
    el.textContent="正在读取备份…";
    $("restore-preview").hidden=false;$("rename-tool").hidden=true;
    try {
      if (file.size>24*1024*1024) throw Error("备份超过 24 MB，请核对所选文件.");
      const raw=await file.text();
      if(token!==readToken)return;
      const {marks:incoming,lists:others,corrections:imported}=parseLibrary(raw);
      if (!incoming.size&&!others.size&&!imported.size) throw Error("备份里没有标记、题单或来源修改.");
      const next=new Map(personal);
      let match=0;
      for (const [id,m] of incoming) {
        if (!shelf.practice&&byRevision.has(id)) match++;
        next.set(id,mergeMark(next.get(id)||blankMark(),m));
      }
      const edits=Sources.mergeEdits(corrections,imported);
      proposed={marks:next,lists:combineLists(lists,others),corrections:edits.map};
      el.textContent="备份有 "+incoming.size+" 道标记，当前题库匹配 "+match+" 道. 其余标记保留到打开对应题库时使用. 已有标签与收藏不会被删除. 将新增 "+(proposed.lists.size-lists.size)+" 份题单，内容不同的同名题单会另存.";
      if (imported.size) el.textContent+=" 将合并 "+edits.added+" 道题的来源."+(edits.conflicts?" "+edits.conflicts+" 道题存在不同的手动来源，同栏保留本机值.":"");
      const pictures=[...others.values()].reduce((n,items)=>n+items.filter(item=>item.drawing).length,0);
      if(pictures)el.textContent+=" 来件含 "+pictures+" 张配图的参数.";
      if(personal.size||lists.size||corrections.size)el.textContent+=" 内容有变化时，本机保留最近一次合并前的个人备份.";
      el.classList.remove("error");$("confirm-restore").disabled=false;
    } catch(e) {if(token!==readToken)return;proposed=null;el.classList.add("error");el.textContent=e.message;$("confirm-restore").disabled=true;}
  }
  function shortDate() {
    const p=Object.fromEntries(new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",
      hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(new Date()).map(r=>[r.type,r.value]));
    return p.year+p.month+p.day+"-"+p.hour+p.minute+p.second;
  }
  let pendingExport=[],pendingPictures=[],exportingWhole=false;
  function updatePacket(){
    const withPics=pendingPictures.length&&$("include-pictures").checked;
    $("packet-choice").hidden=$("packet-note").hidden=!pendingPictures.length;
    $("packet-count").textContent="同时带走 "+pendingPictures.length+" 张配图（ZIP）";
    $("packet-note").textContent=withPics?
      "第 "+pendingPictures.map(p=>p.position).join("、")+" 题有图. 解压后先附加 QDB，再按清单复制 WSD 画布或插入 PNG. 修改参数可打开 JSON.":
      "只下载原题和答案. 新配图不会写进 QDB.";
    $("save-bank").textContent=(withPics?"下载题库和配图":exportingWhole?"下载新题库":"下载中转题库")+" · "+pendingExport.length+" 题";
    $("export-state").textContent="";
  }
  function sendDialog(whole=null) {
    if (readBusy||personalView.busy) return;
    // Resolve only for this download, leaving the basket, pictures and swap history untouched.
    const chosen=whole?whole.rows:[...basket.values()];
    const items=whole?chosen:chosen.map(r=>readableCopy(r,byRevision));
    if (!whole&&items.some(r=>r.indexOnly)) {
      personalView.originals(items,()=>sendDialog());return;
    }
    const conflicts=[],seen=new Map();
    if (!items.length||items.length>300) return;
    pendingExport=items;exportingWhole=!!whole;
    $("send-title").textContent=whole?"另存本讲义题库":"送回 EduEditer";
    $("transfer-name").labels[0].textContent=whole?"新题库名称":"中转题库名称";
    for (const [i,r] of items.entries()) {
      if (!r.compatible) conflicts.push("第 "+(i+1)+" 题格式未验证");
      else if (seen.has(r.origin)) conflicts.push("第 "+seen.get(r.origin)+"、"+(i+1)+" 题的原库标识相同，请分开回送");
      else seen.set(r.origin,i+1);
    }
    const n=conflicts.length;
    const sources=new Set(items.map(r=>r.bank)).size;
    const includesHandout=items.some(r=>/\.wsd$/i.test(r.fileBase));
    $("send-total").textContent=whole?"另存「"+whole.label+"」已载入的全部 "+items.length+" 题":
      items.length+" 道题，来自 "+sources+(includesHandout?" 份文件":" 个题库");
    $("transfer-name").value=whole?(whole.basename.replace(/\.wsd$/i,"").replace(/[<>:"/\\|?*]/g," ").trim().slice(0,22)||"讲义")+"选题":
      (shelf.practice?"示例选题":"EE选题篮")+"-"+shortDate();
    pendingPictures=whole?[]:items.flatMap((row,i)=>pictures.has(row.revision)?
      [{position:i+1,drawing:pictures.get(row.revision)}]:[]);
    $("include-pictures").checked=!!pendingPictures.length;
    $("include-pictures").onchange=updatePacket;updatePacket();
    $("raw-tip").textContent=n?conflicts.join("、")+". 可移除相关题后重新生成，或下载位置清单.":
      whole?"按本次载入顺序另存独立的 .qdb，不受搜索筛选影响，不改变选题篮."+
        (whole.skipped?" 不含跳过的 "+whole.skipped+" 题.":"")+" 请在 EE 核对题图和答案.":
      includesHandout?"按篮中顺序生成独立的 .qdb，讲义题按已确认的分段保存，请在 EE 核对题图和答案.":
      "按篮中顺序生成独立的 .qdb，直接复制原题和答案数据，网页预览不参与转换.";
    const copies=$("send-copies");
    copies.replaceChildren();
    for (const [i,r] of items.entries()) if (r!==chosen[i]) {
      const old=chosen[i];
      copies.append(node("p","第 "+(i+1)+" 题　"+old.book+" #"+old.id+" → "+r.book+" #"+r.id));
    }
    copies.hidden=!copies.childElementCount;
    if (!copies.hidden) copies.prepend(node("summary","有 "+copies.childElementCount+" 题使用已打开的同版副本，查看来源"));
    $("raw-tip").classList.toggle("error",!!n);
    $("export-state").textContent="";$("save-bank").disabled=!!n;$("send-dialog").showModal();
    $("send-dialog").querySelector(".dbody").scrollTop=0;
    reviewExport(items,{previews:shelf.previews,showPart});
  }
  async function saveBank() {
    if (exporting) return;
    const list=pendingExport,title=$("transfer-name").value.trim();
    const tip=$("export-state");
    if (!title||title.length>28||/[<>:"/\\|?*\x00-\x1f]/.test(title)||/[. ]$/.test(title)) {
      tip.className="error";tip.textContent="请填写不超过 28 字的名称，不含特殊文件名符号.";return;
    }
    exporting=true;tip.className="";tip.textContent="正在本机生成题库并核对原始数据…";
    const buttons=[...$("send-dialog").querySelectorAll("button,input")];buttons.forEach(b=>b.disabled=true);
    try {
      const buf=await shelf.transfer(title,list);
      const file=title+"·"+list.length+"题.qdb";
      if(pendingPictures.length&&$("include-pictures").checked){
        const total=pendingPictures.length;
        const packet=await FigurePacket.build(buf,pendingPictures,i=>{
          tip.textContent="本机正在生成第 "+i+" 张配图，共 "+total+" 张…";
        });
        const name=title+"·"+list.length+"题及配图.zip";
        download(packet.blob,name,"application/zip");
        tip.textContent="已核对 "+list.length+" 道原题与答案，已请求下载「"+name+"」. 请检查下载，解压后按清单使用 "+total+" 张图.";
        if(packet.fallback.length){
          tip.className="error";tip.textContent+=" 第 "+packet.fallback.join("、")+" 题无法生成 WSD，请用包内 PNG 和图稿.";
        }
      }else{
        download(buf,file);
        tip.textContent=exportingWhole?
        "已核对 "+list.length+" 道题，已请求下载. 下次要直接搜，请到「我的题库」→「添加或更新题库」选刚下载的 .qdb.":
        "已核对 "+list.length+" 道原题与答案，已请求下载「"+file+"」. 请在下载列表确认.";
      }
      if (!shelf.practice) {
        tip.append(node("span","个人标签只存本机，换电脑请另带备份.","export-storage"),
          tagBatch(list,"刚导出的 "+list.length+" 题","tag-exported"));
      }
    } catch(e) {tip.className="error";tip.textContent=e.message;}
    finally {buttons.forEach(b=>b.disabled=false);exporting=false;}
  }
  function listDownload() {
    const lines=["EE 选题位置清单（教师用）","按本次导出顺序"];
    for (const [i,row] of pendingExport.entries())
      lines.push("",(i+1)+". "+sourceName(row.fileBase)+(/\.wsd$/i.test(row.fileBase)?" · 本次分题编号 ":" · 原库编号 ")+row.id,row.directory,row.plain.replace(/\s+/g," ").slice(0,145));
    download("\ufeff"+lines.join("\r\n"),"EE原题位置-"+shortDate()+".txt","text/plain;charset=utf-8");
  }
  function closeDrawer() {
    if (!drawer) return;
    const {part,parent}=drawer;parent.append(part);drawer=null;
  }
  function openDrawer(id,label) {
    const part=$(id);
    drawer={part,parent:part.parentElement};
    $("drawer-content").append(part);$("drawer-title").textContent=label;
    $("drawer").showModal();
  }
  async function loadFiles(files,{save=false,folder=null,updateBook=null}={}) {
    if (readBusy||personalView.busy||!files.length) return;
    if (shelf.practice&&basket.size&&!confirm("打开自己的题库将清空示例选题篮和未存的配图. 继续？")) return;
    const target=resume;resume=null;
    lastBatch=null;$("index-undo").hidden=true;
    $("load-dialog").close();
    if ($("drawer").open) $("drawer").close();
    readBusy=true;version++;$("open").disabled=$("ai-open").disabled=$("lists").disabled=true;
    $("select-files").disabled=true;$("results").inert=$("sidebar").inert=true;
    let line,failed=false,skips=[],loaded=[];
    try {
      if (updateBook&&!catalogue.contains(updateBook)) throw Error("这份索引已变更，请从「我的题库」重新选择.");
      if (save&&catalogue.count&&!updateBook) {
        // Removing books from this page leaves the teacher's saved index intact.
        // Include those locations in the version check, without reading a file.
        const mounted=await shelf.mount(catalogue.books());
        if (mounted.length) {index();resetFilters(true);renderBasket();}
      }
      const summary=await shelf.load(files,status,{
        remember:save,updateBook,resolveLocation:personalView.resolveLocation,saved:catalogue.books(),
        parentPath:folder?.kind==="directory"||files.some(f=>f.webkitRelativePath)?
          book=>catalogue.parentPath(book,folder):null
      });
      loaded=summary.loaded;
      const forIndex=unique([...loaded,...(summary.remembered||[])]);
      catalogue.rememberLocation(forIndex,folder,summary.picked);
      let receipt="";
      if (save) {
        try {
          const {count,missingAccess}=await catalogue.save(forIndex,shelf.books,summary.retired,updateBook);
          if (count) receipt=" 已记住 "+count+" 份题库，下次打开可直接搜."+accessNotice(missingAccess);
          if (loaded.some(b=>b.handout)) receipt+=" 讲义未加入索引，请先另存 .qdb.";
        } catch(e) {summary.reports.push(e.message);}
      }
      if (summary.loaded.length) {
        index();resetFilters(true);renderBasket();
        const hasHandout=shelf.books.some(b=>b.handout);
        line="新载入 "+summary.loaded.length+" 份，共 "+shelf.books.length+(hasHandout?" 份文件、":" 个题库、")+rows.length+" 道题.";
        if (hasHandout&&shelf.books.length===1) line="新载入的题暂存本页，下载 .qdb 后可在 EE 打开.";
        if (hasHandout&&shelf.books.length>1)
          line+=" 在上方选择一份讲义即可另存整份，选题篮可跨文件选题.";
        line+=receipt;
        if (summary.cancelled) line+=" 另有 "+summary.cancelled+" 份讲义取消载入.";
      } else if (summary.remembered?.length) {
        line=receipt.trim()||"本次没有新载入题库，当前选择已保留.";
        index();renderNav();filter(false);
      } else {
        line=summary.cancelled?"已取消载入讲义，当前选择已保留.":"本次没有新载入题库，当前选择已保留.";
        filter(false);
      }
      skips=[...summary.reports,...summary.loaded.flatMap(b=>(b.warnings||[]).map(t=>b.label+"　"+t))];
      failed=!!skips.length;
      window.scrollTo(0,0);
    } catch(e) {line=e.message;failed=true;filter(false);}
    finally {
      readBusy=false;$("open").disabled=$("ai-open").disabled=$("lists").disabled=false;$("select-files").disabled=false;$("results").inert=$("sidebar").inert=false;
      renderBasket();status(line,failed,skips,loaded);
      if (target) backToList(target,skips.length?line+" "+skips[0]:line,failed);
    }
  }
  let filePickerUnavailable=false;
  async function chooseFiles() {
    if (!$("index-check").checked||filePickerUnavailable||!window.showOpenFilePicker) {
      $("files").click();return;
    }
    try {
      const handles=await window.showOpenFilePicker({multiple:true,
        types:[{description:"EE 章节题库或讲义",accept:{"application/octet-stream":[".qdb",".wsd"]}}]});
      const files=[],locations=new Map();
      for (const handle of handles) {
        const file=await handle.getFile();
        files.push(file);
        if (/\.qdb$/i.test(file.name)) locations.set(file,handle);
      }
      await loadFiles(files,{save:true,folder:locations});
    } catch(e) {
      if (e.name==="AbortError") return;
      filePickerUnavailable=true;
      $("open-note").textContent="浏览器无法保存文件位置，请再点「选择题库或讲义」改用普通选择. 搜索索引仍可保存.";
      $("open-note").classList.add("error");
    }
  }
  async function readFolder(existing=false) {
    if (!window.showDirectoryPicker&&!existing) {$("folder").click();return;}
    try {
      const handle=existing?directoryHandle:await window.showDirectoryPicker({mode:"read"});
      if (!handle) throw Error("请重新选取题库文件夹.");
      if (existing&&await handle.requestPermission({mode:"read"})!=="granted") throw Error("没有读取授权，请手动选择 .qdb 文件.");
      const set=[];
      async function children(dir,parts=[]) {
        if (parts.length>8) throw Error("子目录超过 8 层，请选择更具体的题库文件夹.");
        for await (const entry of dir.values()) {
          if (entry.name.startsWith(".")) continue;
          if (entry.kind==="directory") await children(entry,[...parts,entry.name]);
          else if (/\.qdb$/i.test(entry.name)&&!/^\$local\.qdb$/i.test(entry.name)) set.push(inFolder(await entry.getFile(),parts));

        }
      }
      await children(handle);
      if (!set.length) throw Error("未发现章节 .qdb，请选择 EE 的 QBank 目录.");
      if (!existing&&$("remember").checked&&!$("index-check").checked) {
        try {await store.put("directory",handle);directoryHandle=handle;}
        catch {note("浏览器没有记住目录. 下次可手动打开.",true);}
      }
      await loadFiles(set.sort((a,b)=>a.name.localeCompare(b.name,"zh-CN",{numeric:true})),{save:$("index-check").checked,folder:handle});
    } catch(e) {
      if (e.name==="AbortError") return;
      $("open-note").textContent=e.name==="Error"?e.message:"这个浏览器不能直接打开目录，请改用上方「选择题库或讲义」.";
      $("open-note").classList.add("error");
    }
  }
  function openFileWindow(add=false) {
    if (readBusy||personalView.busy) return;
    $("index-check").checked=add===true;
    $("required-books").hidden=!resume;
    $("required-books").textContent=resume?"「"+resume.name+"」需要核对 "+resume.files.join("、"):"";
    $("remember-label").hidden=!window.showDirectoryPicker||$("index-check").checked;
    $("reopen-box").hidden=!directoryHandle;
    if (directoryHandle) $("reopen").textContent="重新打开「"+directoryHandle.name+"」";
    $("remember").checked=false;$("open-note").classList.remove("error");
    $("open-note").textContent="只在本机读取题目，不写回原库，不上传. 重新选择同名新版本时会先请你确认.";
    $("load-dialog").showModal();
  }
  async function start() {
    for (const id of ["guide-block","guide-help"]) $(id).append($("guide-steps").content.cloneNode(true));
    for (const b of document.querySelectorAll("[data-close]")) b.onclick=()=>b.closest("dialog").close();
    bindPictures();personalView.bind();$("drawer").onclose=closeDrawer;
    const header=document.querySelector("header");
    new ResizeObserver(()=>{ $("replace-bar").style.setProperty("--app-header-height",header.offsetHeight+"px"); }).observe(header);
    $("history-toggle").onclick=()=>setHistoryPanel($("history-panel").hidden);
    $("history-done").onclick=()=>setHistoryPanel(false);
    $("history-search").oninput=renderHistoryChoices;
    $("history-clear").onclick=clearHistory;
    $("held-dialog").onclose=()=>{
      if (!$("held-dialog").open) {$("held-body").replaceChildren();$("held-replace").onclick=null;}
    };
    $("replace-cancel").onclick=cancelReplacement;
    $("replace-undo").onclick=()=>{
      const last=swaps.last;
      if(last&&pictures.has(last.after.revision)&&!confirm("撤销换题会移除新题的配图，恢复原先那道题. 继续？"))return;
      if (!swaps.undo()) return;
      if(swapPictures.has(last))pictures.set(last.before.revision,swapPictures.get(last));
      basketChange();note();
    };
    $("quick-restore").onclick=()=>{manage();$("tags-file").click();};
    $("restore-files").onclick=()=>{$("manage-dialog").close();openFileWindow();};
    $("index-check").onchange=()=>$("remember-label").hidden=!window.showDirectoryPicker||$("index-check").checked;
    $("handout-select").onchange=()=>{
      if (readBusy) return;
      bookId=Number($("handout-select").value);scope="all";syncDirectories();renderNav();filter();
    };
    $("pick-hits").onclick=()=>{
      if (readBusy||swaps.target) return;
      if (timer) {filter();return;}
      const extra=remainingHits();
      if (!extra.length||basket.size+extra.length>300) return;
      swaps.reset();
      for (const row of extra) basket.set(row.revision,row);
      basketChange();note("已追加 "+extra.length+" 道筛选结果，篮中共 "+basket.size+" 道题.");
    };
    $("tag-matches").onclick=()=>{
      if (timer) filter();
      const view=resultTagScope(results,page,pageSize);
      openTags(view.rows,false,null,false,view);
    };
    $("undo-tags").onclick=()=>{
      if (!lastBatch||lastBatch.map!==marked()||readBusy) return;
      const changed=lastBatch.delta.undo(marked());
      lastBatch=null;refreshMarks();note("已撤销 "+changed+" 道题本批新增的标签，其他标记保留.");
    };
    $("mobile-filter").onclick=()=>openDrawer("sidebar","筛选题目");
    $("view-basket").onclick=()=>openDrawer("basket","选题篮");
    const narrow=matchMedia("(max-width: 640px)"),fullHint=$("search").placeholder;
    const adjustHint=()=>{$("search").placeholder=narrow.matches?"搜题面、目录或标签":fullHint;};
    adjustHint();narrow.addEventListener("change",adjustHint);
    $("open").onclick=openFileWindow;
    $("load-dialog").onclose=()=>{
      if (!resume||readBusy) return;
      const target=resume;resume=null;backToList(target);
    };
    $("select-files").onclick=()=>$("files").click();
    $("files-path").onclick=chooseFiles;
    setupFolderBatch(loadFiles);setupSelfCheck();
    $("folder-path").onclick=()=>readFolder();
    $("reopen").onclick=()=>readFolder(true);
    $("forget-folder").onclick=async()=>{
      try {await store.remove("directory");directoryHandle=null;$("reopen-box").hidden=true;}
      catch {$("open-note").textContent="未能移除浏览器记住的文件夹，请检查浏览器存储.";}
    };
    for (const id of ["files","folder"]) $(id).onchange=e=>{
      const files=[...e.target.files];e.target.value="";
      const accepted=id==="folder"?files.filter(f=>/\.qdb$/i.test(f.name)):files;
      if (id==="folder"&&!accepted.length) {$("open-note").textContent="这个文件夹里没有章节 .qdb 文件.";return;}
      loadFiles(accepted,{save:$("load-dialog").open&&$("index-check").checked});
    };
    $("unload").onclick=async()=>{
      if (readBusy) return;
      if (!confirm("移除本页的题库、选题篮和未存的配图？原文件、个人标记和已保存的索引都会保留.")) return;
      try {await shelf.reset();lastBatch=null;$("index-undo").hidden=true;index();resetFilters();renderBasket();status();}
      catch(e) {note(e.message,true);}
    };
    $("clear-picks").onclick=()=>{
      if (!confirm("清空当前选题篮和篮中配图？个人标签和收藏都会保留.")) return;
      swaps.reset();forkName="";basket.clear();basketChange();
    };
    $("directory").onchange=()=>{$("directory").title=$("directory").selectedOptions[0].text;filter();};
    $("text-tab").onclick=()=>{relatedTab=false;filter();};
    $("formula-tab").onclick=()=>{relatedTab=true;filter();};
    $("clear-filters").onclick=resetFilters;
    $("source-toggle").onclick=()=>{$("source-panel").hidden=!$("source-panel").hidden;renderSourcePanel();};
    $("clear-source").onclick=()=>{clearSources();filter();};
    $("clear-tags").onclick=()=>{activeTags.clear();renderNav();filter();};
    $("search").oninput=e=>{clearTimeout(timer);if (!e.isComposing) timer=setTimeout(()=>filter(),140);};
    $("search").oncompositionend=()=>{clearTimeout(timer);timer=setTimeout(()=>filter(),100);};
    $("answers").onchange=()=>{
      const show=() => {for (const d of document.querySelectorAll("#results details")) d.open=$("answers").checked;};
      if ($("answers").checked) personalView.originals(results.slice(page*pageSize,(page+1)*pageSize),show);
      else show();
    };
    for (const [id,delta] of [["prev",-1],["next",1]]) $(id).onclick=()=>{page+=delta;filter(false);window.scrollTo(0,0);};
    for (const id of ["batch","batch-source"]) $(id).onclick=()=>{
      if (timer) filter(false);
      openTags([...basket.values()],false,null,id==="batch-source");
    };
    for (const k of Sources.fields) $("source-"+k).oninput=sourcePreview;
    $("source-auto").onclick=()=>setSourceForm(editing[0].inferred,true);
    $("source-empty").onclick=()=>setSourceForm(Sources.blank());
    $("batch-page").onclick=()=>chooseBatch("page");
    $("batch-none").onclick=()=>chooseBatch("none");
    $("batch-all").onclick=()=>chooseBatch("all");
    $("batch-hit").onclick=()=>chooseBatch("hit");
    $("apply-tag").onclick=applyTags;
    $("tag-text").onkeydown=enterTags;
    $("tag-text").oninput=showChoices;
    $("tag-search").oninput=()=>renderFacets(scope==="untagged"?selectableTags:results);
    $("rename-go").onclick=applyRename;
    $("rename-old").onchange=$("rename-new").oninput=previewRename;
    $("manage").onclick=manage;
    $("save-list").onclick=()=>showLists(true);
    $("resume-lists").onclick=$("lists").onclick=()=>showLists();
    $("keep-list").onclick=()=>keepList();
    $("list-name").onkeydown=e=>{if (e.key==="Enter"&&!e.isComposing) keepList();};
    $("list-backup").onclick=()=>{$("lists-dialog").close();manage();};
    $("import-tags").onclick=()=>$("tags-file").click();
    $("tags-file").onchange=e=>{const f=e.target.files[0];e.target.value="";restore(f);};
    $("migration").ontoggle=()=>{
      if($("migration").open)renderMigration(moveReport(),name=>{
        $("manage-dialog").close();showLists(false,name);
      });
    };
    $("save-previous").onclick=()=>{
      if(previousMerge)download(previousMerge.content,"EE合并前-"+previousMerge.time+".json","application/json");
    };
    $("pack-move").onclick=async()=>{
      const content=serializePersonal(),tip=$("move-help");
      try{
        const stamp=shortDate(),packet=packForMove(content,moveReport(),stamp);
        download(packet,"EE换机-"+stamp+".zip","application/zip");
        tip.textContent="已请求下载. 解压后进入以 EE- 开头的日期文件夹，检查个人备份和换机清单. 原库和原讲义请另行复制.";
      }catch(e){tip.textContent="换机包生成失败，请直接导出个人备份. "+e.message;return;}
      try{await receipt.issued(content,serializePersonal)}
      catch{$("backup-status").textContent="请核对下载，未记录导出状态."}
    };
    $("save-tags").onclick=async()=>{
      const content=serializePersonal();
      try {download(content,"EE个人备份-"+shortDate()+".json","application/json");}
      catch {$("marks-state").textContent="未能发起下载，请检查浏览器的下载设置.";return;}
      try {await receipt.issued(content,serializePersonal);}
      catch {$("backup-status").textContent="已请求下载，但无法记录导出状态. 请检查下载文件.";}
    };
    $("confirm-restore").onclick=async()=>{
      if (!proposed) return;
      const current=serializePersonal();
      const changed=(personal.size||lists.size||corrections.size)&&
        current!==backup(proposed.marks,proposed.lists,proposed.corrections);
      const before=changed?{time:shortDate(),content:current}:undefined;
      if(before)previousMerge=before;
      personal=proposed.marks;lists=proposed.lists;corrections=proposed.corrections;manage();showResume();
      const token=readToken;
      if(!shelf.practice)refreshHistory(true);
      $("marks-state").textContent="正在合并备份…";
      await (shelf.practice?persistReal(before):refreshMarks(before));
      if(token!==readToken)return;
      safetyStatus();
      $("marks-state").textContent=stored?"已合并备份. 选择原题库后，可展开「换机核对」检查缺题和配图.":
        "已合并到本页，但未写入本机. 请立即导出个人备份，并下载需要的合并前备份.";
      $("restore-files").hidden=false;
    };
    $("reject-restore").onclick=manage;
    $("send-dialog").oncancel=e=>{if (exporting) e.preventDefault();};
    $("send-dialog").onclose=()=>{
      if ($("send-dialog").open) return;
      clearExportReview();pendingExport=[];pendingPictures=[];exportingWhole=false;
    };
    $("save-whole").onclick=()=>{const book=activeHandout();if (book) sendDialog(book);};
    $("export").onclick=()=>sendDialog();$("save-bank").onclick=saveBank;$("locate").onclick=listDownload;
    $("help").onclick=$("guide").onclick=()=>$("help-dialog").showModal();
    $("license-info").ontoggle=()=>{$("license-text").textContent=$("license-info").open?$("notices").content.textContent:"";};
    document.addEventListener("keydown",e=>{
      if (e.isComposing||e.altKey||e.ctrlKey||e.metaKey||document.querySelector("dialog[open]")) return;
      if (e.key==="Escape"&&swaps.target) {e.preventDefault();cancelReplacement();return;}
      if (e.key==="/"&&!/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
        e.preventDefault();$("search").focus();$("search").select();
      }
    });
    window.addEventListener("beforeunload",e=>{
      if (assistant?.busy()||persisting||!stored&&(personal.size||lists.size||corrections.size)||exporting||basket.size&&!shelf.practice) {e.preventDefault();e.returnValue="";}
    });
    window.addEventListener("dragover",e=>{if (e.dataTransfer.types.includes("Files")) e.preventDefault();});
    window.addEventListener("drop",e=>{
      if (!e.dataTransfer.types.includes("Files")) return;e.preventDefault();
      if (document.querySelector("dialog[open]")) return;
      if (e.dataTransfer.files.length) loadFiles([...e.dataTransfer.files]);
    });
    assistant=makeAssistant({
      shelf,store,mark,earlier,viewPictures,showPart,known:()=>labelsFor(marked()),dataRows:()=>rows,filtered:()=>results,note,button,
      readOriginals:personalView.originals,
      applyPlan(plan) {
        planFilter=plan;$("search").value="";filter();window.scrollTo(0,0);
      },
      async applyTags(changes) {
        const names=labelsFor(marked());
        const ready=changes.map(({row,tags})=>[row,mergeMark(mark(row),{...blankMark(),tags:familiar(tags,names)})]);
        for (const [row,m] of ready) setMark(row,m);
        await refreshMarks();return shelf.practice||stored;
      },
    });
    try {
      const last=await store.get("marks");
      if (last) {const saved=parseLibrary(last);personal=saved.marks;lists=saved.lists;}
      corrections=Sources.parseEdits(await store.get("source-edits"));
    } catch {canWrite=false;stored=false;}
    try{
      const value=await store.get("before-merge");
      if(value?.content)previousMerge={...value,saved:true};
    }catch{/* A missing safety copy does not prevent reading the active library. */}
    await receipt.restore();receipt.refresh(serializePersonal);
    try {directoryHandle=await store.get("directory");} catch {directoryHandle=null;}
    try {await shelf.mount(await catalogue.restore());}
    catch(e) {status(e.message,true);}
    index();resetFilters();renderBasket();await assistant.restore();
  }
  return {start};
})();
picker.start();
