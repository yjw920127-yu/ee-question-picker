"use strict";
const picker=(()=>{
  const shelf=makeShelf(),basket=shelf.selected,store=makeStore(),pageSize=8;
  const demoMarks=new Map(practiceRows.map((r,i)=>[r.revision,{
    ...blankMark(),tags:i>=4?[]:[r.demo.label,...[["基础","周测"],["周测"],["基础"],["例题"]][i]],star:false,
  }]));
  let lists=new Map(),practiceLists=new Map();
  let personal=new Map(),directoryHandle=null,stored=true,canWrite=true,persisting=0;
  let scope="all",bookId=0,page=0,rows=[],results=[],current=new Map();
  let assistant,planFilter=null;
  let version=0,readBusy=false,exporting=false,timer,noticeTimer;
  let editing=[],locks=new Set(),waiting=null,proposed=null,drawer=null,tagPool=[];
  const activeTags=new Set(),oldById=new Map(),byRevision=new Map();
  const marked=()=>shelf.practice?demoMarks:personal;
  const mark=r=>marked().get(r.revision)||blankMark();
  const isSaved=r=>mark(r).star;
  const has=r=>basket.has(r.revision);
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
  function status(t="",error=false,reports=[]) {
    const el=$("load-box");el.replaceChildren();el.hidden=!t;el.classList.toggle("failure",error);
    if (t) {
      const body=node("div");body.append(node("span",t));
      if (reports.length) {
        const detail=node("details");detail.open=reports.length<=3;
        detail.append(node("summary","查看 "+reports.length+" 条载入提示"));
        for (const report of reports) detail.append(node("p",report));
        body.append(detail);
      }
      el.append(body);if (!readBusy) el.append(tool("cross","关闭提示",()=>status()));
    }
  }
  function tagList() {
    return [...new Set(rows.flatMap(r=>mark(r).tags))].sort((a,b)=>a.localeCompare(b,"zh-Hans-CN"));
  }
  function index() {
    rows=shelf.all();oldById.clear();byRevision.clear();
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
    if (!row.origin) return [];
    const seen=mark(row).reviewed||[];
    return (oldById.get(row.origin)||[]).filter(k=>{
      const prior=marked().get(k);
      return k!==row.revision&&prior&&(prior.star||prior.tags.length)&&!seen.includes(k)&&!prior.reviewed?.includes(row.revision);
    });
  }
  function setMark(row,m) {
    if (!m.tags.length&&!m.star&&!m.reviewed?.length) marked().delete(row.revision);
    else marked().set(row.revision,{...m,origins:unique([...m.origins,...(byRevision.get(row.revision)||[row]).map(r=>r.origin).filter(Boolean)])});
  }
  async function persist() {
    if (shelf.practice) return;
    return persistReal();
  }
  async function persistReal() {
    if (!canWrite) {stored=false;status("未能读出旧标记，本页已暂停写入本机存储. 请导出个人备份.",true);return;}
    persisting++;
    try {await store.put("marks",backup(personal,lists));stored=true;}
    catch {stored=false;status("浏览器未能保存标记. 请在「标签与备份」里导出备份，关闭前保留文件.",true);}
    finally {persisting--;privacy();}
  }
  function privacy() {
    $("private-tip").textContent=shelf.practice?"示例可自由试用，原库只读.":!stored?"标签暂未保存，请导出备份.":
      persisting?"正在保存个人标记…":"原库只读，标记已存本机.";
  }
  function refreshMarks() {
    index();
    const known=new Set(tagList());
    for (const tag of activeTags) if (!known.has(tag)) activeTags.delete(tag);
    const saved=persist();renderNav();filter(false);renderBasket();return saved;
  }
  function facet(name,amount,selected,callback,svg="",cls="") {
    const b=button("",callback,"facet "+cls,svg);
    b.append(node("span",name),node("small",String(amount)));
    b.setAttribute("aria-pressed",String(selected));b.title=name;return b;
  }
  function setScope(val) {
    scope=val;bookId=0;if (val==="untagged") activeTags.clear();syncDirectories();renderNav();filter();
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
    $("example").hidden=!shelf.practice;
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
  function filter(reset=true) {
    clearTimeout(timer);
    if (reset) page=0;
    const terms=normalize($("search").value).split(/\s+/).filter(Boolean);
    const dir=$("directory").value;
    const direct={plain:0,folder:0,tag:0,mix:0};
    results=[];
    for (const row of rows) {
      if (bookId&&row.bank!==bookId||dir&&row.directory!==dir) continue;
      const tags=mark(row).tags;
      if (scope==="star"&&!isSaved(row)||scope==="untagged"&&tags.length||scope==="changed"&&!earlier(row).length) continue;
      if (![...activeTags].every(t=>tags.includes(t))) continue;
      let reason="";
      if (terms.length) {
        const keys=normalize(tags.join(" "));
        const inBody=t=>row.plainKey.includes(t),inPath=t=>row.pathKey.includes(t),inTags=t=>keys.includes(t);
        if (!terms.every(t=>inBody(t)||inPath(t)||inTags(t)||row.numberKey===t||"#"+row.numberKey===t)) continue;
        if (terms.every(inBody)) {direct.plain++;reason="题面";}
        else if (terms.every(inPath)) {direct.folder++;reason="目录或库名";}
        else if (terms.every(inTags)) {direct.tag++;reason="标签";}
        else {direct.mix++;reason="组合";}
      }
      if (planFilter) {
        const rank=Assistant.score(planFilter,row,tags);
        if (!rank) continue;
        row.score=rank.points;reason=rank.matched.join("、");
      }
      row.reason=reason;results.push(row);
    }
    if (planFilter) results.sort((a,b)=>b.score-a.score);
    const total=Math.max(1,Math.ceil(results.length/pageSize));
    page=Math.max(0,Math.min(page,total-1));
    const filtered=!!(terms.length||scope!=="all"||bookId||dir||activeTags.size||planFilter);
    $("count").textContent=(filtered?"找到 ":"共 ")+results.length+" 题";
    $("prev").disabled=page===0;$("next").disabled=page+1>=total;
    $("pages").hidden=total<=1;$("number").textContent=(page+1)+" / "+total;
    $("clear-filters").hidden=!filtered;$("shortcut").hidden=!!terms.length;
    const reasons=[];
    if (terms.length) for (const [k,label] of [["plain","题面"],["folder","目录或库名"],["tag","标签"],["mix","题号或组合"]])
      if (direct[k]) reasons.push(label+" "+direct[k]);
    $("match").replaceChildren();
    if (planFilter) {
      const text=planFilter.groups.map(g=>g.join(" / ")).join("、")+(planFilter.exclude.length?"，排除 "+planFilter.exclude.join("、"):"");
      $("match").append(button("AI 找题 · "+text+" ×",()=>{planFilter=null;filter();},"pill on"),node("span","按关键词命中排序"));
    }
    if (reasons.length&&!planFilter) $("match").append(node("span",reasons.join("　·　")));
    renderFacets(scope==="untagged"?rows:results);
    if (activeTags.size) $("match").append(node("span","同时含有"));
    for (const t of activeTags) $("match").append(button(t+" ×",()=>{activeTags.delete(t);renderNav();filter();},"pill on"));
    $("match").hidden=!$("match").childElementCount;
    renderPage();
  }
  function resetFilters() {
    activeTags.clear();planFilter=null;$("tag-search").value="";bookId=0;scope="all";$("search").value="";syncDirectories();renderNav();filter();
  }
  function showPart(value,images,field) {
    const body=localMath(value||"");
    const grid=node("div",null,"picture-grid");
    for (const pic of images.filter(i=>i.field===field)) {
      const img=node("img",null,"pic");img.src=pic.data;img.alt=pic.option?pic.option+" 项配图":"原题配图";
      img.onerror=()=>img.replaceWith(node("span","配图请到 EE 核对.","warning-text"));
      if (pic.option) {
        const pair=node("div");pair.append(node("b",pic.option+"."),img);grid.append(pair);
      } else body.append(img);
    }
    if (grid.childElementCount) body.append(grid);
    return body;
  }
  function pickDisplay(btn,row) {
    const selected=has(row);
    btn.classList.toggle("is-added",selected);btn.setAttribute("aria-pressed",String(selected));
    btn.replaceChildren();
    if (selected) btn.append(icon("check"),"已选");
    else btn.append(node("span","＋"),"选入");
    btn.title=selected?"从选题篮移除":"加入选题篮";
    btn.closest(".result-card")?.classList.toggle("picked",selected);
  }
  function matchCard(row,q) {
    const card=node("article",null,"result-card");card.id="item-"+row.bank+"-"+row.id;
    const top=node("div",null,"result-head"),source=node("div",null,"source");
    const place=[row.book,row.directory].filter(Boolean).join("　/　");
    source.append(node("span",place),node("small","#"+row.id));source.title=place;
    const select=button("",()=>toggle(row),"pick"),star=tool("star",isSaved(row)?"取消收藏":"收藏这道题",()=>{
      const m=mark(row);setMark(row,{...m,star:!m.star});refreshMarks();
    },"favorite");
    star.setAttribute("aria-pressed",String(isSaved(row)));
    top.append(source,star,select);card.append(top);
    row.caption=q.stem?.split("\n",1)[0]||"";
    const stem=showPart(q.stem||row.plain,q.images,"stem");stem.classList.add("question");
    card.append(stem);
    const notes=[...q.notes];
    if (!row.compatible) notes.push("该题只支持定位，不能直接中转");
    if (q.notes.length) notes.push("中转保留原题，请在 EE 核对");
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
    const change=button("标签",()=>openTags([row]),"edit-tags","mark");
    change.title="添加或编辑个人标签";chips.append(change);
    if (earlier(row).length) chips.append(button("核对旧标记",()=>openTags([row],true),"link warning-text"));
    if (row.reason&&row.reason!=="题面") chips.append(node("small","匹配"+row.reason,"why"));
    const dup=byRevision.get(row.revision)?.length;
    if (dup>1) chips.append(node("small",dup+" 处原题相同，共用标记","why"));
    const reveal=button("答案与解析",()=>{explanation.open=!explanation.open;},"reveal");
    reveal.append(icon("down"));reveal.setAttribute("aria-expanded",String($("answers").checked));
    explanation.ontoggle=()=>reveal.setAttribute("aria-expanded",String(explanation.open));
    explanation.open=$("answers").checked;
    foot.append(chips,reveal);card.append(foot,explanation);
    pickDisplay(select,row);current.set(row.uid,{select,row});
    return card;
  }
  async function renderPage() {
    const run=++version,host=$("results"),visible=results.slice(page*pageSize,(page+1)*pageSize);
    current.clear();
    if (!visible.length) {
      const empty=node("div",null,"no-result");
      empty.append(icon("search"),node("h3","没有找到匹配的题目"),
        node("p","换个关键词，或减少一些筛选条件."),button("查看全部题目",resetFilters,"quiet"));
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
    if (has(row)) basket.delete(row.revision);
    else {
      if (basket.size>=300) return note("每次最多选 300 题，请分批回送.",true);
      basket.set(row.revision,row);
    }
    basketChange();
  }
  function move(revision,to) {
    const entries=[...basket],from=entries.findIndex(([id])=>id===revision);
    if (from<0||to<0||to>=entries.length||from===to) return;
    const [item]=entries.splice(from,1);entries.splice(to,0,item);
    basket.clear();for (const [id,row] of entries) basket.set(id,row);
    renderBasket();$("basket-items").children[to]?.scrollIntoView({block:"nearest"});
  }
  function renderBasket() {
    const count=basket.size,host=$("basket-items"),oldScroll=host.scrollTop;
    host.replaceChildren();
    $("basket-num").textContent=count;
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
      lead.title="回到这道题";
      body.append(lead);
      const foot=node("div",null,"basket-line");
      const up=tool("up","第 "+(i+1)+" 题上移",()=>move(r.revision,i-1));
      const down=tool("down","第 "+(i+1)+" 题下移",()=>move(r.revision,i+1));
      up.disabled=i===0;down.disabled=i+1===count;
      foot.append(node("small",r.book+" · #"+r.id),up,down);
      body.append(foot);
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
  async function locate(row) {
    if ($("drawer").open) $("drawer").close();
    const id="item-"+row.bank+"-"+row.id;
    let idx=results.indexOf(row);
    if (idx<0) {
      resetFilters();idx=results.indexOf(row);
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
  function openTags(list,previous=false) {
    if (!list.length) return;
    editing=list;waiting=null;
    const r=list[0],one=list.length===1;
    locks=new Set(one?mark(r).tags:[]);
    tagPool=labelsFor(marked());
    if (previous) {
      waiting=earlier(r).map(k=>marked().get(k));
      if (!waiting.length) return;
    }
    $("tags-title").textContent=previous?"原题有变化，核对旧标记":one?"编辑个人标签":"给 "+list.length+" 道题加标签";
    $("tag-stem").textContent=one?r.plain.slice(0,115):"给选题篮中的题统一添加，保留每道题原有的标签.";
    $("tag-text").value="";
    $("tag-tip").textContent=previous?"原记录标识相同，但题面或答案有变化. 请挑选要沿用的标记，再点保存.":
      "回车添加，也可以用逗号分隔多个标签. 点 × 移除，保存后生效.";
    $("tag-prior-star").hidden=!waiting?.some(m=>m.star);$("prior-star").checked=false;
    $("tag-error").hidden=true;showChoices();$("tags-dialog").showModal();$("tag-text").focus();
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
    try {
      const labels=familiar([...locks,...splitTags($("tag-text").value)],tagPool);
      const changes=editing.map(row=>{
        const before=mark(row);
        const tags=editing.length===1?labels:uniqueTags([...before.tags,...labels]);
        if (tags.length>80) throw Error("每题最多 80 个标签，请减少数量.");
        return [row,{...before,tags,reviewed:waiting?unique([...(before.reviewed||[]),...earlier(row)]):before.reviewed,
          star:before.star||(!!waiting&&$("prior-star").checked)}];
      });
      if (editing.length>1&&!labels.length) throw Error("请填写或点选标签.");
      for (const [row,m] of changes) setMark(row,m);
      $("tags-dialog").close();refreshMarks();
      note("已更新 "+changes.length+" 道题的个人标记."+(shelf.practice?" 示例标记只在本页试用.":""));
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
    download(backup(personal,lists),"EE标签修改前-"+shortDate()+".json","application/json");
    personal=change.next;
    if (!shelf.practice&&activeTags.delete(change.from)) activeTags.add(change.to);
    if (shelf.practice) persistReal();else refreshMarks();
    manage();$("marks-state").textContent="已更新 "+change.changed+" 道题的标签，其他标签和收藏已保留.";
  }
  const myLists=()=>shelf.practice?practiceLists:lists;
  function showLists(edit=false) {
    const modal=$("lists-dialog");
    if (!modal.open) {
      $("list-name").value="";$("list-notice").textContent="";
      modal.showModal();
    }
    const host=$("list-recent"),saved=myLists();
    host.replaceChildren();
    $("list-compose").hidden=!basket.size;
    $("keep-list").disabled=false;
    $("list-label").textContent="按当前选题篮的顺序保存 "+basket.size+" 题";
    $("lists-title").textContent=shelf.practice?"示例题单":"我的题单";
    $("lists-info").textContent=shelf.practice?"示例题单只在本页试用. 打开自己的题库后，就能保存和恢复个人题单.":
      "题单记住选题顺序，不复制题目. 下次先打开对应题库，再把题单放进选题篮. 换电脑时请一并带上原题库和个人备份.";
    $("list-empty").hidden=!!saved.size||shelf.practice&&!!lists.size;
    if (shelf.practice&&lists.size) {
      const savedBox=node("div",null,"soft-box");
      savedBox.append(node("h3","已保存 "+lists.size+" 份个人题单"));
      for (const [name,items] of [...lists].reverse()) savedBox.append(node("p",name+"（"+items.length+" 题）　需要 "+unique(items.map(r=>r.source+".qdb")).join("、"),"hint"));
      savedBox.append(button("打开题库来使用",()=>{modal.close();openFileWindow();},"link"));
      host.append(savedBox);$("lists-title").textContent="我的题单";
    }
    const visibleOrigins=new Set(rows.map(r=>r.origin).filter(Boolean));
    for (const [name,items] of [...saved].reverse()) {
      const box=node("section",null,"list-block"),head=node("div",null,"list-line"),tools=node("div",null,"list-tools");
      const matches=[],missing=[];
      items.forEach((item,i)=>{
        const possible=byRevision.get(item.revision)||[];
        const same=possible.find(r=>r.fileBase===item.source&&r.id===item.number)||possible[0];
        if (same) matches.push(same);
        else missing.push("第 "+(i+1)+" 题　"+item.source+" #"+item.number+"　"+(visibleOrigins.has(item.origin)?"原题有变化":"未找到原题"));
      });
      head.append(node("h3",name),node("small",missing.length?"已找到 "+matches.length+" / "+items.length+" 题":items.length+" 题"));
      box.append(head);
      if (missing.length) {
        const detail=node("details"),list=node("ol");detail.open=true;
        detail.append(node("summary",missing.length+" 题未匹配，点开查看来源"));
        for (const line of missing) list.append(node("li",line));
        detail.append(list);box.append(detail);
      }
      const load=button(missing.length?"只放入已找到的 "+matches.length+" 题":"放入选题篮",()=>{
        if (basket.size&&!confirm("用「"+name+"」的 "+matches.length+" 题替换当前选题篮？未保存的选择和顺序会丢失.")) return;
        basket.clear();for (const r of matches) basket.set(r.revision,r);
        basketChange();modal.close();note("已按「"+name+"」的顺序放入 "+matches.length+" 道题.");
      },"muted");
      load.disabled=!matches.length;tools.append(load);
      if (basket.size) tools.append(button("更新为当前选题",()=>keepList(name),"link"));
      tools.append(button("删除",()=>{
        if (!confirm("删除题单「"+name+"」？原题、其他题单和个人标记都会保留.")) return;
        saved.delete(name);persist();showLists();$("list-notice").textContent="";
      },"link remove-list"));
      box.append(tools);host.append(box);
    }
    if (edit&&basket.size) $("list-name").focus();
  }
  function keepList(update) {
    const name=(update||$("list-name").value).trim(),saved=myLists();
    const info=$("list-notice");info.className="error";
    if (!name||!basket.size) {info.textContent="请填入题单名称.";return;}
    if (saved.size>=3000&&!saved.has(name)) {info.textContent="最多保留 3000 份题单，请先整理.";return;}
    if (saved.has(name)&&!confirm("题单「"+name+"」已有 "+saved.get(name).length+" 题. 确认用选题篮中的 "+basket.size+" 题和当前顺序更新？")) return;
    saved.delete(name);saved.set(name,[...basket.values()].map(r=>({
      revision:r.revision,origin:r.origin,source:r.fileBase.replace(/[\\/\x00-\x1f]/g," ").slice(0,256),number:r.id,
    })));
    info.className="";info.textContent="已保存「"+name+"」. "+(shelf.practice?"示例只在本次打开时保留.":"");
    $("list-name").value="";showLists();
    persist().then(()=>{if (!shelf.practice&&!stored) {info.className="error";info.textContent="本机写入失败，请立刻导出个人备份."; }});
  }
  function manage() {
    const values=[...personal.values()];
    $("marks-summary").textContent=values.filter(m=>m.star||m.tags.length).length+" 道已标记　·　"+new Set(values.flatMap(m=>m.tags)).size+" 个标签　·　"+
      values.filter(m=>m.star).length+" 道收藏　·　"+lists.size+" 份题单";
    $("marks-state").textContent=shelf.practice?"这里管理的是个人资料. 示例的修改只在本页试用，不写入备份.":
      stored?"本机保存开启，建议定期备份.":"浏览器存储不可用，请导出以保留修改.";
    const names=labelsFor(personal);
    $("rename-tool").hidden=!names.length;$("rename-tool").open=false;
    $("rename-old").replaceChildren(...names.map(t=>new Option(t,t)));
    $("rename-new").value="";previewRename();
    $("save-tags").disabled=!personal.size&&!lists.size;
    $("restore-preview").hidden=true;proposed=null;
    if (!$("manage-dialog").open) $("manage-dialog").showModal();
  }
  async function restore(file) {
    if (!file) return;
    const el=$("restore-summary");
    $("restore-preview").hidden=false;$("rename-tool").hidden=true;
    try {
      if (file.size>24*1024*1024) throw Error("备份超过 24 MB，请核对所选文件.");
      const {marks:incoming,lists:others}=parseLibrary(await file.text());
      if (!incoming.size&&!others.size) throw Error("备份里没有个人标记或题单.");
      const next=new Map(personal);
      let match=0;
      for (const [id,m] of incoming) {
        if (!shelf.practice&&byRevision.has(id)) match++;
        next.set(id,mergeMark(next.get(id)||blankMark(),m));
      }
      proposed={marks:next,lists:combineLists(lists,others)};
      el.textContent="备份有 "+incoming.size+" 道标记，当前题库匹配 "+match+" 道. 其余标记保留到打开对应题库时使用. 已有标签与收藏不会被删除. 将新增 "+(proposed.lists.size-lists.size)+" 份题单，内容不同的同名题单会另存.";
      el.classList.remove("error");$("confirm-restore").disabled=false;
    } catch(e) {proposed=null;el.classList.add("error");el.textContent=e.message;$("confirm-restore").disabled=true;}
  }
  function shortDate() {
    const p=Object.fromEntries(new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",
      hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(new Date()).map(r=>[r.type,r.value]));
    return p.year+p.month+p.day+"-"+p.hour+p.minute+p.second;
  }
  function sendDialog() {
    if (!basket.size||readBusy) return;
    const items=[...basket.values()],conflicts=[],seen=new Map();
    for (const [i,r] of items.entries()) {
      if (!r.compatible) conflicts.push("第 "+(i+1)+" 题格式未验证");
      else if (seen.has(r.origin)) conflicts.push("第 "+seen.get(r.origin)+"、"+(i+1)+" 题的原库标识相同，请分开回送");
      else seen.set(r.origin,i+1);
    }
    const n=conflicts.length;
    const sources=new Set(items.map(r=>r.bank)).size;
    $("send-total").textContent=items.length+" 道题，来自 "+sources+" 个题库";
    $("transfer-name").value=(shelf.practice?"示例选题":"EE选题篮")+"-"+shortDate();
    $("raw-tip").textContent=n?conflicts.join("；")+" . 可移除相关题后重新生成，或下载位置清单.":
      "按篮中顺序生成独立的 .qdb，直接复制原题和答案数据，网页预览不参与转换.";
    $("raw-tip").classList.toggle("error",!!n);
    $("export-state").textContent="";$("save-bank").disabled=!!n;$("send-dialog").showModal();
  }
  async function saveBank() {
    if (exporting) return;
    const list=[...basket.values()],title=$("transfer-name").value.trim();
    const tip=$("export-state");
    if (!title||title.length>28||/[<>:"/\\|?*\x00-\x1f]/.test(title)||/[. ]$/.test(title)) {
      tip.className="error";tip.textContent="请填写不超过 28 字的名称，不含特殊文件名符号.";return;
    }
    exporting=true;tip.className="";tip.textContent="正在本机生成题库并核对原始数据…";
    const buttons=[...$("send-dialog").querySelectorAll("button,input")];buttons.forEach(b=>b.disabled=true);
    try {
      const buf=await shelf.transfer(title,list);
      const file=title+"·"+list.length+"题.qdb";
      download(buf,file);
      tip.textContent="已核对 "+list.length+" 道原题与答案，已请求下载「"+file+"」. 请在下载列表确认.";
    } catch(e) {tip.className="error";tip.textContent=e.message;}
    finally {buttons.forEach(b=>b.disabled=false);exporting=false;}
  }
  function listDownload() {
    const lines=["EE 选题位置清单（教师用）","按当前选题篮顺序"];
    for (const [i,row] of [...basket.values()].entries())
      lines.push("",(i+1)+". "+row.fileBase+".qdb · 原库编号 "+row.id,row.directory,row.plain.replace(/\s+/g," ").slice(0,145));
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
  async function loadFiles(files) {
    if (readBusy||!files.length) return;
    if (shelf.practice&&basket.size&&!confirm("打开自己的题库将清空示例选题篮. 继续？")) return;
    $("load-dialog").close();
    if ($("drawer").open) $("drawer").close();
    readBusy=true;version++;$("open").disabled=$("ai-open").disabled=$("lists").disabled=true;
    $("select-files").disabled=true;$("results").inert=$("sidebar").inert=true;
    let line,failed=false,skips=[];
    try {
      const summary=await shelf.load(files,status);
      if (summary.loaded.length) {
        index();resetFilters();renderBasket();
        line="新载入 "+summary.loaded.length+" 份，共 "+shelf.books.length+" 个题库、"+rows.length+" 道题.";
      } else {line="本次没有新载入题库，当前选择已保留.";filter(false);}
      skips=summary.reports;failed=!!skips.length;
      window.scrollTo(0,0);
    } catch(e) {line=e.message;failed=true;filter(false);}
    finally {
      readBusy=false;$("open").disabled=$("ai-open").disabled=$("lists").disabled=false;$("select-files").disabled=false;$("results").inert=$("sidebar").inert=false;
      renderBasket();status(line,failed,skips);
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
      if (!existing&&$("remember").checked) {
        try {await store.put("directory",handle);directoryHandle=handle;}
        catch {note("浏览器没有记住目录. 下次可手动打开.",true);}
      }
      await loadFiles(set.sort((a,b)=>a.name.localeCompare(b.name,"zh-CN",{numeric:true})));
    } catch(e) {
      if (e.name==="AbortError") return;
      $("open-note").textContent=e.name==="Error"?e.message:"这个浏览器不能直接打开目录，请改用上方「选择题库文件」.";
      $("open-note").classList.add("error");
    }
  }
  function openFileWindow() {
    $("remember-label").hidden=!window.showDirectoryPicker;
    $("reopen-box").hidden=!directoryHandle;
    if (directoryHandle) $("reopen").textContent="重新打开「"+directoryHandle.name+"」";
    $("remember").checked=false;$("open-note").classList.remove("error");
    $("open-note").textContent="只在本机读取题目，不写回原库，不上传. 重新选择同名新版本时会先请你确认.";
    $("load-dialog").showModal();
  }
  async function start() {
    for (const id of ["guide-block","guide-help"]) $(id).append($("guide-steps").content.cloneNode(true));
    for (const b of document.querySelectorAll("[data-close]")) b.onclick=()=>b.closest("dialog").close();
    $("drawer").onclose=closeDrawer;
    $("mobile-filter").onclick=()=>openDrawer("sidebar","筛选题目");
    $("view-basket").onclick=()=>openDrawer("basket","选题篮");
    const narrow=matchMedia("(max-width: 640px)"),fullHint=$("search").placeholder;
    const adjustHint=()=>{$("search").placeholder=narrow.matches?"搜题面、目录或标签":fullHint;};
    adjustHint();narrow.addEventListener("change",adjustHint);
    $("open").onclick=openFileWindow;
    $("select-files").onclick=$("files-path").onclick=()=>$("files").click();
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
      loadFiles(accepted);
    };
    $("unload").onclick=async()=>{
      if (readBusy) return;
      if (!confirm("移除本页的题库和选题篮？原文件、个人标签和收藏都会保留.")) return;
      try {await shelf.reset();index();resetFilters();renderBasket();status();}
      catch(e) {note(e.message,true);}
    };
    $("clear-picks").onclick=()=>{
      if (!confirm("清空当前选题篮？个人标签和收藏都会保留.")) return;
      basket.clear();basketChange();
    };
    $("directory").onchange=()=>{$("directory").title=$("directory").selectedOptions[0].text;filter();};
    $("clear-filters").onclick=resetFilters;
    $("clear-tags").onclick=()=>{activeTags.clear();renderNav();filter();};
    $("search").oninput=e=>{clearTimeout(timer);if (!e.isComposing) timer=setTimeout(()=>filter(),140);};
    $("search").oncompositionend=()=>{clearTimeout(timer);timer=setTimeout(()=>filter(),100);};
    $("answers").onchange=()=>{for (const d of document.querySelectorAll("#results details")) d.open=$("answers").checked;};
    for (const [id,delta] of [["prev",-1],["next",1]]) $(id).onclick=()=>{page+=delta;filter(false);window.scrollTo(0,0);};
    $("batch").onclick=()=>openTags([...basket.values()]);
    $("apply-tag").onclick=applyTags;
    $("tag-text").onkeydown=enterTags;
    $("tag-text").oninput=showChoices;
    $("tag-search").oninput=()=>renderFacets(scope==="untagged"?rows:results);
    $("rename-go").onclick=applyRename;
    $("rename-old").onchange=$("rename-new").oninput=previewRename;
    $("manage").onclick=manage;
    $("save-list").onclick=()=>showLists(true);
    $("lists").onclick=()=>showLists();
    $("keep-list").onclick=()=>keepList();
    $("list-name").onkeydown=e=>{if (e.key==="Enter"&&!e.isComposing) keepList();};
    $("list-backup").onclick=()=>{$("lists-dialog").close();manage();};
    $("import-tags").onclick=()=>$("tags-file").click();
    $("tags-file").onchange=e=>{const f=e.target.files[0];e.target.value="";restore(f);};
    $("save-tags").onclick=()=>download(backup(personal,lists),"EE个人备份-"+shortDate()+".json","application/json");
    $("confirm-restore").onclick=()=>{
      if (!proposed) return;
      personal=proposed.marks;lists=proposed.lists;manage();index();
      if (shelf.practice) persistReal();else refreshMarks();
      $("marks-state").textContent="已合并备份. 加载对应题库后可查看标记.";
    };
    $("reject-restore").onclick=manage;
    $("send-dialog").oncancel=e=>{if (exporting) e.preventDefault();};
    $("export").onclick=sendDialog;$("save-bank").onclick=saveBank;$("locate").onclick=listDownload;
    $("help").onclick=$("guide").onclick=()=>$("help-dialog").showModal();
    $("license-info").ontoggle=()=>{$("license-text").textContent=$("license-info").open?$("notices").content.textContent:"";};
    document.addEventListener("keydown",e=>{
      if (e.isComposing||e.altKey||e.ctrlKey||e.metaKey||document.querySelector("dialog[open]")) return;
      if (e.key==="/"&&!/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
        e.preventDefault();$("search").focus();$("search").select();
      }
    });
    window.addEventListener("beforeunload",e=>{
      if (assistant?.busy()||persisting||!stored&&(personal.size||lists.size)||exporting||basket.size&&!shelf.practice) {e.preventDefault();e.returnValue="";}
    });
    window.addEventListener("dragover",e=>{if (e.dataTransfer.types.includes("Files")) e.preventDefault();});
    window.addEventListener("drop",e=>{
      if (!e.dataTransfer.types.includes("Files")) return;e.preventDefault();
      if (document.querySelector("dialog[open]")) return;
      if (e.dataTransfer.files.length) loadFiles([...e.dataTransfer.files]);
    });
    assistant=makeAssistant({
      shelf,store,mark,earlier,known:()=>labelsFor(marked()),dataRows:()=>rows,filtered:()=>results,note,button,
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
    } catch {canWrite=false;stored=false;}
    try {directoryHandle=await store.get("directory");} catch {directoryHandle=null;}
    index();resetFilters();renderBasket();await assistant.restore();
  }
  return {start};
})();
picker.start();
