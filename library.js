"use strict";
const $=id=>document.getElementById(id);
function node(tag,text,cls) {
  const el=document.createElement(tag);
  if (text!=null) el.textContent=text;
  if (cls) el.className=cls;
  return el;
}
function decodeBytes(encoded) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(encoded);
  return Uint8Array.from(atob(encoded),ch=>ch.charCodeAt(0));
}
function download(data,name,type="application/octet-stream") {
  const blob=new Blob([data],{type}),url=URL.createObjectURL(blob),link=node("a");
  link.href=url;link.download=name;document.body.append(link);
  link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function normalize(value) {
  return String(value??"").normalize("NFKC").toLocaleLowerCase().trim();
}
function uniqueTags(items) {
  const keys=new Map();
  for (const v of items) if (!keys.has(normalize(v))) keys.set(normalize(v),v);
  return [...keys.values()];
}
function splitTags(text) {
  const items=text.split(/[，,、\n]+/).map(v=>v.trim().replace(/^#+/,"").trim().replace(/[ \u3000]+/g," ")).filter(Boolean);
  if (items.some(v=>v.length>32||/[\x00-\x1f\x7f]/.test(v))) throw Error("每个标签限 32 个字符，请去掉特殊控制符.");
  return uniqueTags(items);
}
const validId=x=>typeof x==="string"&&/^[0-9a-f]{64}$/.test(x);
const blankMark=()=>({star:false,tags:[],origins:[],reviewed:[]});
const unique=items=>[...new Set(items)];
function mergeMark(a,b) {
  const out={star:a.star||b.star,tags:uniqueTags([...a.tags,...b.tags]),origins:unique([...a.origins,...b.origins]),reviewed:unique([...(a.reviewed||[]),...(b.reviewed||[])])};
  if (out.tags.length>80) throw Error("单题最多 80 个标签，请先整理标签.");
  return out;
}
function renameTag(map,from,to) {
  const next=new Map(map);let changed=0;
  for (const [key,mark] of map) {
    if (!mark.tags.includes(from)) continue;
    next.set(key,{...mark,tags:uniqueTags(mark.tags.map(t=>t===from?to:t))});changed++;
  }
  return {next,changed};
}
function parseLibrary(txt) {
  let file;
  try {file=JSON.parse(txt.replace(/^\ufeff/,""));}
  catch {throw Error("标签备份无法读取，请选择本助手导出的 JSON 文件.");}
  if (file?.format!=="ee-picker.tags"||![1,2,3].includes(file.version)||!Array.isArray(file.entries)||file.entries.length>100000)
    throw Error("这不是支持的标签备份文件.");
  const map=new Map();
  for (const m of file.entries) {
    if (!m||!validId(m.revision)||!Array.isArray(m.origins)||!m.origins.every(validId)||
        m.reviewed!==undefined&&(!Array.isArray(m.reviewed)||!m.reviewed.every(validId))||
        !Array.isArray(m.tags)||!m.tags.every(v=>typeof v==="string"&&v.length<=32)||typeof m.star!=="boolean")
      throw Error("有无法识别的标签记录，未合并.");
    const valid={star:m.star,tags:splitTags(m.tags.join(",")),origins:unique(m.origins),reviewed:unique(m.reviewed||[])};
    if (valid.star||valid.tags.length||valid.reviewed.length) map.set(m.revision,mergeMark(map.get(m.revision)||blankMark(),valid));
  }
  const lists=new Map();
  if (file.version>=2) {
    if (!Array.isArray(file.lists)||file.lists.length>3000) throw Error("无法识别备份中的题单.");
    for (const l of file.lists) {
      if (typeof l?.name!=="string"||!l.name.trim()||l.name.length>70||lists.has(l.name)||
          !Array.isArray(l.items)||!l.items.length||l.items.length>300||
          l.items.some(i=>!i||!validId(i.revision)||i.origin!==""&&!validId(i.origin)||
            typeof i.source!=="string"||i.source.length>256||/[\\/\x00-\x1f]/.test(i.source)||
            typeof i.number!=="string"||!/^[-0-9]{1,24}$/.test(i.number))||
          new Set(l.items.map(i=>i.revision)).size!==l.items.length) throw Error("题单格式不完整，未合并.");
      lists.set(l.name,l.items.map(({revision,origin,source,number,drawing})=>{
        const item={revision,origin,source,number};
        if (drawing!==undefined) {
          if (file.version!==3) throw Error("题单版本与配图不符，未合并.");
          try {item.drawing=EEDraw.validate(drawing);}
          catch {throw Error("题单配图参数无效，未合并.");}
        }
        return item;
      }));
    }
  }
  return {marks:map,lists,corrections:Sources.parseEdits(file.sourceEdits)};
}
function combineLists(local,additional) {
  const next=new Map(local);
  for (const [name,items] of additional) {
    let title=name;
    for (let j=2;next.has(title);j++) {
      if (JSON.stringify(next.get(title))===JSON.stringify(items)) break;
      title=name.slice(0,55)+"（"+j+"）";
    }
    if (!next.has(title)) next.set(title,items);
  }
  if (next.size>3000) throw Error("合并后超过 3000 份题单，建议先整理.");
  return next;
}
// A source and a number help locate a missing item. They never prove identity.
const sourceName=name=>/\.wsd$/i.test(name)?name:name+".qdb";
function preferOccurrence(options,origin,atPosition) {
  return options.find(atPosition)||options.find(r=>origin&&r.origin===origin)||options[0];
}
// Keep an explicit live choice. A cold occurrence may borrow the original
// streams from a verified copy with the same EE key, never by title or stem.
function readableCopy(row,byRevision) {
  if (!row?.indexOnly||!row.compatible||!row.origin) return row;
  return byRevision.get(row.revision)?.find(r=>!r.indexOnly&&r.compatible&&r.origin===row.origin)||row;
}
function listOccurrence({source,number,revision,origin},byRevision) {
  const options=byRevision.get(revision)||[];
  const row=preferOccurrence(options,origin,r=>r.fileBase===source&&r.id===number);
  return readableCopy(row,byRevision);
}
function resolveList(items,byRevision,origins,opened) {
  return items.map(item=>{
    const {source,number,origin}=item;
    const row=listOccurrence(item,byRevision);
    if (row) return {row,source,number};
    const missing=origin&&origins.has(origin)?"原题或答案有变化，请核对旧版.":
      opened.has(source)?"已打开同名题库，未找到原题.":"请打开 "+sourceName(source);
    return {row:null,source,number,missing};
  });
}
function backup(map,lists=new Map(),corrections=new Map()) {
  const version=[...lists.values()].some(items=>items.some(item=>item.drawing))?3:2;
  return JSON.stringify({format:"ee-picker.tags",version,...(corrections.size?{sourceEdits:Sources.listEdits(corrections)}:{}),lists:[...lists].map(([name,items])=>({name,items})),
    entries:[...map].map(([revision,m])=>({revision,star:m.star,tags:m.tags,origins:m.origins,reviewed:m.reviewed||[]}))},null,2);
}
// Keep teacher corrections separate on disk so that opening an older
// picker cannot accidentally discard them while updating a tag.
function makeStore() {
  let db, writes=Promise.resolve();
  function open() {
    if (!db) db=new Promise((resolve,reject)=>{
      const req=indexedDB.open("ee-picker.library.v1",1);
      req.onupgradeneeded=()=>req.result.createObjectStore("index");
      req.onsuccess=()=>resolve(req.result);
      req.onerror=req.onblocked=()=>reject(Error("本机存储暂不可用."));
    });
    return db;
  }
  async function request(mode,op) {
    const d=await open();
    return new Promise((resolve,reject)=>{
      const tx=d.transaction("index",mode),r=op(tx.objectStore("index"));
      tx.oncomplete=()=>resolve(r.result);
      tx.onerror=tx.onabort=()=>reject(Error("浏览器没有保存这次修改."));
    });
  }
  return {
    get:key=>request("readonly",s=>s.get(key)),
    put(key,data,edits,beforeMerge) {
      const next=writes.then(()=>request("readwrite",s=>{
        if (beforeMerge!==undefined) s.put(beforeMerge,"before-merge");
        if (edits!==undefined) s.put(edits,"source-edits");
        return s.put(data,key);
      }));
      writes=next.catch(()=>{});return next;
    },
    remove:key=>request("readwrite",s=>s.delete(key)),
  };
}
// Preserve the original relative path as well as the normalized comparison key.
const sourceFolders=new WeakMap();
function inFolder(file,parts) {sourceFolders.set(file,parts);return file;}
const groupLabels=new WeakMap();
function groupFile(file,label){groupLabels.set(file,label);return file;}
function bookInfo(file) {
  const parts=sourceFolders.get(file)??(file.webkitRelativePath||"").split("/").slice(1,-1);
  const basename=file.name.replace(/\.qdb$/i,"");
  const root=groupLabels.get(file);
  if(root){
    const folders=[root,...parts];
    return {basename,parts:folders,label:basename+" · "+folders.join(" / "),
      slot:"group:"+normalize([...folders,file.name].join("/"))};
  }
  const label=parts.length?basename+" · "+parts.at(-1):basename;
  return {basename,label,parts:[...parts],slot:normalize([...parts,file.name].join("/"))};
}
// Formula evidence is for discovery only. It never becomes a personal tag.
const formulaTerms=new Map();
for (const [code,caption,terms] of [
  ["vector","向量箭头",["向量","平面向量","空间向量","向量箭头","矢量","\\vec","\\overrightarrow"]],
  ["dot","向量点乘",["数量积","点积","内积","向量点乘","向量数量积","向量的数量积"]],
  ["perp","垂直符号 ⊥",["垂直","垂直关系","正交","⊥","\\perp"]],
  ["parallel","平行符号 ∥",["平行","平行关系","∥","\\parallel"]],
  ["intersect","交集符号 ∩",["交集","交运算","∩","\\cap"]],
  ["union","并集符号 ∪",["并集","并运算","∪","\\cup"]],
  ["subset","包含关系",["子集","包含关系","\\subset","\\subseteq"]],
  ["empty","空集符号 ∅",["空集","∅","\\emptyset","\\varnothing"]],
  ["sin","正弦 sin",["正弦","正弦函数","\\sin"]],
  ["cos","余弦 cos",["余弦","余弦函数","\\cos"]],
  ["tan","正切 tan",["正切","正切函数","\\tan"]],
  ["log","对数记号",["对数","对数函数","\\log","\\ln","\\lg"]],
  ["root","根号",["根式","根号","\\sqrt","√"]],
]) {
  for (const term of terms) formulaTerms.set(term,{code,caption});
}
function notation(row) {
  const hints=new Set(row.signals||[]);
  const plain=normalize(row.plain);
  for (const [symbol,id] of [["⊥","perp"],["∥","parallel"],["∩","intersect"],["∪","union"],["∅","empty"]])
    if (plain.includes(symbol)) hints.add(id);
  // Some plain indexes drop the backslash but keep the TeX command.
  for (const [word,id] of [["perp","perp"],["parallel","parallel"],["cap","intersect"],["cup","union"],
      ["subset(?:eq)?","subset"],["(?:varnothing|emptyset)","empty"]])
    if (new RegExp("(?:^|[^a-z])"+word+"(?![a-z])").test(row.plain)) hints.add(id);
  if (/[⊂⊃⊆⊇⊊⊋]/.test(plain)) hints.add("subset");
  for (const name of ["sin","cos","tan"]) if (plain.includes(name)) hints.add(name);
  if (/(?:log|lg|ln)/.test(plain)) hints.add("log");
  if (/√|sqrt/.test(plain)) hints.add("root");
  return hints;
}
function formulaReason(term,row) {
  const hint=formulaTerms.get(term);
  if (hint&&row.notation?.has(hint.code)) return hint.caption;
  if (term==="三角函数"&&row.notation) {
    const names=["sin","cos","tan"].filter(code=>row.notation.has(code));
    if (names.length) return "三角函数 "+names.join("、");
  }
  return "";
}
function matchTerms(row,tags,terms) {
  const own=normalize(tags.join(" "));
  const inBody=t=>row.plainKey.includes(t),inPath=t=>row.pathKey.includes(t),inTags=t=>own.includes(t);
  const inSource=t=>row.sourceKey?.includes(t);
  const symbols=[];
  for (const t of terms) {
    if (inBody(t)||inPath(t)||inTags(t)||inSource(t)||row.numberKey===t||"#"+row.numberKey===t) continue;
    const reason=formulaReason(t,row);
    if (!reason) return null;
    symbols.push(reason);
  }
  const kind=symbols.length?"formula":terms.every(inBody)?"plain":terms.every(inSource)?"source":terms.every(inPath)?"folder":terms.every(inTags)?"tag":"mix";
  return {kind,symbols:unique(symbols)};
}

function rowFrom(r,book) {
  const path=r.directory.replace(/\0/g,"").trim();
  const full=r.plain.replace(/\0/g,"").trim();
  return {...r,notation:notation(r),book:book.label,fileBase:book.basename||book.label,bank:book.id,uid:book.id+"/"+r.id,directory:path,plain:full,
    plainKey:normalize(full),pathKey:normalize(book.label+" "+path),numberKey:normalize(r.id),indexOnly:!!book.indexOnly};
}
// A numbered copy and its original have independent saved locations even
// when the teacher has restored identical content to both folders.
function copyBase(slot) {
  return typeof slot==="string"&&!slot.startsWith("group:")?slot.replace(/#[0-9]+$/,""):"";
}
// Group aliases describe independent search collections. A matching digest
// must never move a grouped chapter to an ordinary path or another alias.
function chapterGroup(slot) {
  return slot?.startsWith("group:")?slot.split("/",1)[0]:"";
}
function numberedPaths(books) {
  const paths=new Set();
  for (const {slot} of books) {
    const base=copyBase(slot);
    if (base&&base!==slot) paths.add(base);
  }
  return paths;
}
function makeShelf() {
  const books=[],selected=new Map(),cache=new Map();
  // A decision can precede the backup by several opens on this page.
  const protectedHashes=new Set();
  let serial=0,practice=true,demoReady=false;
  const example={id:1,label:"自编示例",size:0,rows:[]};
  example.rows=practiceRows.map(r=>rowFrom(r,example));
  books.push(example);serial=1;
  const all=()=>books.flatMap(b=>b.rows);
  async function forget(ids) {
    if (ids.length) await eeRuntime.run({kind:"drop",ids});
  }
  function leavePractice() {
    books.length=0;selected.clear();cache.clear();practice=false;
  }
  async function mount(entries) {
    // Two saved locations may temporarily contain identical copies after a restore.
    const added=[],opened=new Set(books.filter(b=>!b.indexOnly).map(b=>b.hash)),slots=new Set(books.map(b=>b.slot));
    const numbered=numberedPaths([...books,...entries]);
    for (const entry of entries) {
      if (!entry.rows.length||slots.has(entry.slot)) continue;
      if (opened.has(entry.hash)&&!numbered.has(copyBase(entry.slot))) continue;
      const book={...entry,id:++serial,handout:false,indexOnly:true};
      book.rows=entry.rows.map(r=>rowFrom(r,book));
      added.push(book);slots.add(book.slot);
    }
    if (added.length&&practice) leavePractice();
    books.push(...added);
    return added;
  }
  function unmount() {
    protectedHashes.clear();
    for (let i=books.length-1;i>=0;i--) if (books[i].indexOnly) books.splice(i,1);
    for (const [revision,row] of selected) if (row.indexOnly) selected.delete(revision);
    if (!books.length) {books.push(example);practice=true;}
  }
  // Only files present in the worker count towards the open-file limits.
  const fileLimit=128*1024*1024,sizeError="超过本次内存上限，请分批选库.";
  function capacity(file,old,added=[]) {
    const active=[...books,...added].filter(b=>b!==example&&b!==old&&!b.indexOnly);
    const bytes=active.reduce((n,b)=>n+b.size,0);
    const available=Math.min(fileLimit,240*1024*1024-bytes);
    if (file.size>available) throw Error(sizeError);
    if (active.length>=80) throw Error("超出 80 份上限.");
    return available;
  }
  async function contents(file) {
    if (file.size>fileLimit) throw Error(sizeError);
    const data=new Uint8Array(await file.arrayBuffer());
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",data)),v=>v.toString(16).padStart(2,"0")).join("");
    return {data,hash};
  }
  function requireIndex(book) {
    if (!books.includes(book)||!book.indexOnly) throw Error("该索引已移除或题库已打开，请重新选择.");
  }
  async function unlock(book,data) {
    requireIndex(book);
    await eeRuntime.run({kind:"attach",bank:book.id},data);
    book.indexOnly=false;
    for (const row of book.rows) row.indexOnly=false;
    return book;
  }
  async function attach(book,file) {
    requireIndex(book);
    capacity(file);
    const {data,hash}=await contents(file);
    if (hash!==book.hash) throw Error("文件内容与索引不一致，请选择原题库文件.");
    return unlock(book,data);
  }
  async function unpackHandout(file,id,data,maxBytes,hash) {
    const meta=await eeRuntime.run({kind:"inspect-wsd",bank:id},data);
    let loaded;
    try {
      loaded=await chooseHandout(file.name,{...meta,hash},async plan=>{
        const result=await eeRuntime.run({kind:"load-wsd",bank:id,plan,maxBytes});
        const manual=plan.mode==="manual";
        return {...result,manual,skipped:manual?0:meta.skipped,ignoredBody:manual?0:meta.ignoredBody,
          warnings:(manual?meta.documentWarnings:meta.warnings)||[]};
      });
      return loaded;
    } finally {if (!loaded) await eeRuntime.run({kind:"cancel-wsd",bank:id});}
  }
  function relocate(book,location) {
    Object.assign(book,location);
    for (const row of book.rows) {
      row.book=book.label;row.fileBase=book.basename;
      row.pathKey=normalize(book.label+" "+row.directory);
    }
  }
  function keepLocation(location,previous) {
    location.slot=previous.slot;
    location.label=previous.label;
    location.parts=[...previous.parts];
  }
  async function load(files,onprogress,{remember=false,resolveLocation,saved=[],updateBook=null,parentPath=null}={}) {
    // A confirmed reconnect belongs to one specific mounted index. Resolving
    // by filename again would turn a separate copy into its first namesake.
    if (updateBook) {
      requireIndex(updateBook);
      if (!remember||files.length!==1||!/\.qdb$/i.test(files[0].name)||files[0].name!==updateBook.fileName)
        throw Error("请为这份索引选择对应的单个题库文件.");
    }
    const loaded=[],reports=[],refreshed=[],remembered=[],retired=[];
    // Only the caller of this load needs the picked File to bind its read grant.
    const picked=new Map();
    const supplied=new Set(files.map(f=>bookInfo(f).slot));
    // Choosing a parent or a child folder changes the relative paths. A
    // second file with this name can still be the chapter being updated.
    const nameCounts=new Map();
    for (const file of files) {
      if (!/\.qdb$/i.test(file.name)||/^\$local\.qdb$/i.test(file.name)) continue;
      const name=normalize(file.name);
      nameCounts.set(name,(nameCounts.get(name)||0)+1);
    }
    function alsoSupplied(book,file) {
      const name=normalize(book.fileName);
      return supplied.has(book.slot)||(nameCounts.get(name)||0)>(name===normalize(file.name)?1:0);
    }
    const numbered=numberedPaths([...books,...saved]);
    const independent=b=>numbered.has(copyBase(b.slot));
    const inherited=new Map(),reserved=new Set(),shifted=new Set(),sameRoot=new Set();
    const liveSlots=new Set(books.map(b=>b.slot));
    const knownBooks=[...books,...saved.filter(b=>!liveSlots.has(b.slot))].filter(b=>b.fileName&&!b.handout);
    const knownNames=new Set(knownBooks.map(b=>normalize(b.fileName)));
    const ordinary=f=>/\.qdb$/i.test(f.name)&&!/^\$local\.qdb$/i.test(f.name)&&!groupLabels.has(f);
    if (remember&&!updateBook&&knownBooks.length) {
      const chapters=files.filter(ordinary);
      // A matching chapter must be processed before an unindexed backup.
      // Keep the original order within each priority, including all new files.
      const slots=new Set(knownBooks.map(b=>copyBase(b.slot)));
      if (parentPath&&chapters.length) {
        const paths=new Set(chapters.map(f=>[...bookInfo(f).parts,f.name].join("/")));
        for (const book of knownBooks) {
          if (chapterGroup(book.slot)||!nameCounts.has(normalize(book.fileName))) continue;
          const actual=await parentPath(book);
          if (actual==="") {sameRoot.add(book);continue;}
          if (!actual) continue;
          // A known ancestor makes the former slot unsafe to reuse. It
          // does not prove the chapter still exists at its former path.
          shifted.add(book);
          const path=normalize(actual);
          if (!paths.has(actual)||slots.has(path)) continue;
          // Two records pointing at one file must still be resolved by hand.
          const unique=!inherited.has(path)&&!independent(book)&&liveSlots.has(book.slot);
          inherited.set(path,unique?book:null);
        }
        // A missing file or multiple claims must remain available as choices.
        for (const b of inherited.values()) if (b) reserved.add(b);
      }
      const rank=f=>{
        const slot=bookInfo(f).slot;
        if (inherited.get(slot)) return 0;
        return slots.has(slot)?1:knownNames.has(normalize(f.name))?2:3;
      };
      if (chapters.length>1) {
        chapters.sort((a,b)=>rank(a)-rank(b));
        let i=0;
        files=files.map(f=>ordinary(f)?chapters[i++]:f);
      }
    }
    let cancelled=0;
    for (const [k,f] of files.entries()) {
      if (!/\.(?:qdb|wsd)$/i.test(f.name)||/^\$local\.qdb$/i.test(f.name)) {
        if (!/^\$local\.qdb$/i.test(f.name)) reports.push(f.name+" 不是 .qdb 章节题库或 .wsd 讲义.");
        continue;
      }
      const location=bookInfo(f),handout=/\.wsd$/i.test(f.name);
      if (updateBook) {
        if (location.parts.length!==updateBook.parts.length||location.parts.some((part,i)=>part!==updateBook.parts[i]))
          throw Error("题库位置与所选索引不一致，请重新核对.");
        keepLocation(location,updateBook);
      }
      const {label,slot}=location;
      if (!handout) Object.assign(location,{fileName:f.name,modified:f.lastModified||0});
      const save=remember&&!handout;
      let old=updateBook||(practice?null:books.find(b=>b.slot===slot));
      try {
        onprogress("在本机读取 "+(k+1)+" / "+files.length+"　"+f.name);
        const {data,hash}=await contents(f);
        const batch=[...loaded,...refreshed,...remembered];
        // A backup may already be open when the chapter replacement is
        // declined. A later save of that backup must respect the cancellation.
        const protectBackups=declined=>{
          for (const b of declined) protectedHashes.add(b.hash);
          for (const book of [...books,...batch]) if (!book.indexOnly&&!book.handout&&
              declined.some(b=>b.slot!==book.slot&&b.hash===book.hash)) book.keepOtherLocations=true;
        };
        let separate=false;
        if (!updateBook&&!handout&&!groupLabels.has(f)&&resolveLocation) {
          // A single-file picker does not supply the chapter's old directory.
          // A matching name is a reason to ask, never proof of a replacement.
          // After “remove from this page”, the saved locations still exist. Match
          // them without mounting unrelated chapters or changing the saved index.
          const taken=new Set([...books,...batch].map(b=>b.slot));
          // The saved snapshot predates any moves in this batch.
          for (const previous of retired) taken.add(previous);
          const known=[...books,...saved.filter(b=>!taken.has(b.slot))];
          const parentBook=inherited.get(slot);
          const displaced=old&&shifted.has(old)?old:null;
          if (!old&&parentBook&&parentBook.hash===hash) old=parentBook;
          const namesakes=known.filter(b=>{
            const path=copyBase(b.slot)||b.slot;
            return b.fileName&&!b.handout&&!batch.includes(b)&&(!reserved.has(b)||b===parentBook||b===displaced)&&
              (path===slot||!supplied.has(path)||(save&&parentPath&&!sameRoot.has(b)))&&
              normalize(b.fileName)===normalize(f.name);
          });
          // The folder picker supplies a relative path, not the root's identity.
          // Identical contents are not enough to choose which grant to refresh.
          // Only a verified one-to-one match can narrow a changed root.
          // Otherwise include competing physical and relative locations, even
          // for equal bytes, missing originals or saved-only chapters.
          const unresolved=namesakes.some(b=>shifted.has(b)&&!reserved.has(b));
          const exact=location.parts.length&&(old||numbered.has(slot));
          const choices=parentBook?[parentBook]:exact&&!unresolved?
            namesakes.filter(b=>copyBase(b.slot)===slot):namesakes;
          // A matching suffix and equal contents cannot identify the root.
          const ambiguous=save&&choices.length&&nameCounts.get(normalize(f.name))>1&&
            (!old||(!parentBook&&parentPath&&!sameRoot.has(old)));
          const crossesGroup=save&&choices.some(b=>chapterGroup(b.slot));
          const needsChoice=!!displaced||(!parentBook&&unresolved)||ambiguous||crossesGroup||
            choices.length>1||choices.some(independent);
          if (!needsChoice&&!old&&choices.length===1&&choices[0].hash===hash) {
            const previous=choices[0];
            if (!books.includes(previous)) keepLocation(location,previous);
            else if (save&&!alsoSupplied(previous,f)) old=previous;
            // Opening a unique, unchanged group chapter temporarily only
            // unlocks it. Do not change its alias or its saved grant.
            else if (!save&&chapterGroup(previous.slot)&&
                ![...known,...batch].some(b=>b.slot!==previous.slot&&b.hash===hash)) old=previous;
          } else if (needsChoice||(!old&&choices.some(b=>b.hash!==hash))) {
            const chosen=await resolveLocation(f,choices,save);
            if (chosen===false) {
              protectBackups(choices);
              reports.push(f.name+" 已取消更新，原有题库保留.");continue;
            }
            protectBackups(choices.filter(b=>b!==chosen));
            if (chosen&&choices.includes(chosen)) {
              // An unqualified name can already belong to the other edition.
              // Preserve the teacher's choice, but read from the newly picked file.
              const mounted=books.includes(chosen);
              const occupied=[...known,...batch].some(b=>b!==chosen&&b.slot===slot);
              if (!mounted||occupied||!save||independent(chosen)||chapterGroup(chosen.slot)||
                  (choices.length>1&&chosen.hash===hash)) {
                keepLocation(location,chosen);
              }
              old=mounted?chosen:null;
              if (!old) separate=true; // Saved only. Never drop a different open copy.
            } else {
              separate=true;
              if (known.some(b=>b.slot===slot)) {
                let n=2;
                while ([...known,...batch].some(b=>b.slot===slot+"#"+n)) n++;
                numbered.add(slot);
                location.slot=slot+"#"+n;
                location.label=label+"（另存 "+n+"）";
                old=null;
              }
            }
          }
        }
        // Preserve the first copy in a batch, but still refresh each known location.
        const group=chapterGroup(location.slot);
        if (save&&!separate&&batch.some(b=>b.hash===hash&&chapterGroup(b.slot)===group&&(!old||b===old))) {
          if (batch.some(b=>b.hash===hash&&knownNames.has(normalize(b.fileName))))
            reports.push(f.name+" 与本批已载入的题库内容相同，已跳过重复文件.");
          continue;
        }
        if (batch.some(b=>b.slot===location.slot)) {
          reports.push(f.name+" 本批有多个同名题库，请按文件夹打开，或先重命名副本.");continue;
        }
        // When updating an occupied location, a matching copy elsewhere
        // cannot stand in for the version that the user chose to replace.
        let same;
        if (!handout&&old?.hash===hash) same=old;
        // A backup read first must never move a later chapter or an
        // independent copy merely because their bytes currently match.
        else if (!separate&&!old) {
          const matches=[...books,...loaded].filter(b=>b.hash===hash&&chapterGroup(b.slot)===group);
          const [candidate]=matches;
          if (handout) same=candidate;
          else if (!save) same=matches.find(b=>batch.includes(b));
          if (!same&&matches.length===1&&!shifted.has(candidate)&&!protectedHashes.has(hash)&&
              !independent(candidate)&&!alsoSupplied(candidate,f)&&
              !saved.some(b=>b.hash===hash&&b.slot!==candidate.slot)) same=candidate;
        }
        const protectLocation=!handout&&(protectedHashes.has(hash)||saved.some(b=>b.hash===hash&&alsoSupplied(b,f)));
        if (same) {
          if (protectLocation) same.keepOtherLocations=true;
          if (!handout&&same.indexOnly) {
            capacity(f,null,loaded);
            refreshed.push(await unlock(same,data));
            picked.set(same,f);
          } else if (!save) reports.push(f.name+" 已打开，跳过相同的文件.");
          if (save) {
            // The page may already have the new revision while the saved
            // location still points to the edition the teacher replaced.
            if (same.slot!==location.slot) retired.push(same.slot);
            relocate(same,location);remembered.push(same);picked.set(same,f);
          }
          continue;
        }
        const available=capacity(f,old,loaded);
        const id=++serial,info={id,...location,hash,size:f.size,handout,indexOnly:false};
        // This intent is page-local. A later “remember this page” must not
        // turn a separate import or a backup into a move of a sibling file.
        if (!handout&&(separate||old||protectLocation))
          info.keepOtherLocations=true;
        let rows;
        if (handout) {
          const imported=await unpackHandout(f,id,data,available,hash);
          if (!imported) {cancelled++;continue;}
          rows=imported.rows;
          Object.assign(info,{size:imported.size,manual:imported.manual,
            skipped:imported.skipped,ignoredBody:imported.ignoredBody,warnings:imported.warnings});
        } else rows=await eeRuntime.run({kind:"catalogue",bank:id},data);
        if (!rows.length) {reports.push(f.name+" 没有题目.");await forget([id]);continue;}
        info.rows=rows.map(r=>rowFrom(r,info));
        if (old) {
          const prior=[...selected.values()].filter(r=>r.bank===old.id);
          const choices=new Map(prior.map(r=>[r.revision,[]]));
          // Keep only exact revisions. Put the replacement first for ties, and exclude the retiring book.
          if (prior.length) for (const book of [info,...books,...loaded]) {
            if (book===old) continue;
            for (const row of book.rows) choices.get(row.revision)?.push(row);
          }
          const incoming=new Map();
          for (const r of prior) {
            const match=preferOccurrence(choices.get(r.revision),r.origin,c=>c.bank===info.id&&c.id===r.id);
            if (match) incoming.set(r.revision,match);
          }
          const missing=prior.filter(r=>!incoming.has(r.revision));
          const numbers=missing.map(r=>"#"+r.id).join("、");
          const msg=(handout?"已载入同名讲义「"+label+"」，换用本次分题结果？":"已打开同名题库「"+old.label+"」，本次文件内容不同. 换用新文件？")+
            (missing.length?"选题篮中 "+missing.length+" 道题有变化或缺失（"+numbers+"），将连同未存的配图移出篮子，其他题保留. 可以取消并先存为题单.":"未变的选题会保留.")+
            " 若为两个不同题库，请取消并重命名其中一份副本.";
          if (!confirm(msg)) {
            if (!handout) protectBackups([old]);
            await forget([id]);reports.push(f.name+" 保留原先打开的版本.");continue;
          }
          if (!old.indexOnly) await forget([old.id]);
          if (old.slot!==info.slot) retired.push(old.slot);
          books[books.indexOf(old)]=info;
          for (const r of prior) {
            if (incoming.has(r.revision)) selected.set(r.revision,incoming.get(r.revision));
            else selected.delete(r.revision);
          }
          if (missing.length) reports.push("已从选题篮移出「"+info.label+"」的 "+numbers+"，请核对新版后重新选入.");
          cache.clear();refreshed.push(info);
        } else loaded.push(info);
        if (!handout) picked.set(info,f);
      } catch(e) {reports.push(f.name+"　"+e.message);}
    }
    if (!loaded.length&&!refreshed.length&&!remembered.length)
      return {loaded,remembered,retired,cancelled,reports:reports.length||cancelled?reports:["请选择 .qdb 章节题库或 .wsd 讲义，略过 $local.qdb."]};
    if (practice) {
      if (demoReady) await forget([example.id]);
      leavePractice();demoReady=false;
    }
    books.push(...loaded);
    return {loaded:[...loaded,...refreshed],remembered,retired,reports,cancelled,picked};
  }
  async function reset() {
    if (!practice) await forget(books.filter(b=>!b.indexOnly).map(b=>b.id));
    books.length=0;books.push(example);practice=true;selected.clear();cache.clear();protectedHashes.clear();
  }
  async function previews(rows) {
    const result=new Map(),pending=new Map();
    for (const row of rows) {
      if (row.indexOnly) result.set(row.uid,{indexOnly:true,stem:row.indexStem||row.plain,answer:"",solution:"",notes:[],images:[]});
      else if (row.demo) result.set(row.uid,{...row.demo,images:[],notes:[]});
      else if (cache.has(row.uid)) result.set(row.uid,cache.get(row.uid));
      else {
        if (!pending.has(row.bank)) pending.set(row.bank,[]);
        pending.get(row.bank).push(row);
      }
    }
    for (const [bank,batch] of pending) {
      const replies=await eeRuntime.run({kind:"questions",bank,ids:batch.map(r=>r.id)});
      for (const row of batch) {
        const q=replies[row.id],id=row.uid;
        if (!q) throw Error("这道题的预览与题号不符，请重新打开题库.");
        result.set(id,q);
        cache.set(id,q);
        if (cache.size>60) cache.delete(cache.keys().next().value);
      }
    }
    return result;
  }
  async function transfer(title,entries) {
    const locked=entries.find(r=>r.indexOnly);
    if (locked) throw Error("请先打开「"+locked.book+"」的原题库文件，再导出所选题目.");
    if (practice&&!demoReady) {
      const rows=await eeRuntime.run({kind:"catalogue",bank:example.id},decodeBytes(practiceData));
      if (rows.length!==example.rows.length||rows.some((r,i)=>r.revision!==example.rows[i].revision))
        throw Error("示例数据未通过核对.");
      demoReady=true;
    }
    const send=entries.map(({bank,id,revision})=>({bank,id,revision}));
    const result=await eeRuntime.run({kind:"transfer",rows:send,title});
    const buf=decodeBytes(result.file);
    if (result.count!==send.length||buf.length!==result.size||new TextDecoder().decode(buf.slice(0,15))!=="SQLite format 3")
      throw Error("导出文件没有通过回读检查.");
    return buf;
  }
  return {all,books,selected,load,mount,attach,unmount,reset,previews,transfer,get practice(){return practice;}};
}
