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
  if (file?.format!=="ee-picker.tags"||![1,2].includes(file.version)||!Array.isArray(file.entries)||file.entries.length>100000)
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
  if (file.version===2) {
    if (!Array.isArray(file.lists)||file.lists.length>3000) throw Error("无法识别备份中的题单.");
    for (const l of file.lists) {
      if (typeof l?.name!=="string"||!l.name.trim()||l.name.length>70||lists.has(l.name)||
          !Array.isArray(l.items)||!l.items.length||l.items.length>300||
          l.items.some(i=>!i||!validId(i.revision)||i.origin!==""&&!validId(i.origin)||
            typeof i.source!=="string"||i.source.length>256||/[\\/\x00-\x1f]/.test(i.source)||
            typeof i.number!=="string"||!/^[-0-9]{1,24}$/.test(i.number))||
          new Set(l.items.map(i=>i.revision)).size!==l.items.length) throw Error("题单格式不完整，未合并.");
      lists.set(l.name,l.items.map(({revision,origin,source,number})=>({revision,origin,source,number})));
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
function resolveList(items,byRevision,origins,opened) {
  return items.map(({source,number,revision,origin})=>{
    const options=byRevision.get(revision)||[];
    const row=options.find(r=>r.fileBase===source&&r.id===number)||
      options.find(r=>origin&&r.origin===origin)||options[0];
    if (row) return {row,source,number};
    const missing=origin&&origins.has(origin)?"原题或答案有变化，请核对旧版.":
      opened.has(source)?"已打开同名题库，未找到原题.":"请打开 "+source+".qdb";
    return {row:null,source,number,missing};
  });
}
function backup(map,lists=new Map(),corrections=new Map()) {
  return JSON.stringify({format:"ee-picker.tags",version:2,...(corrections.size?{sourceEdits:Sources.listEdits(corrections)}:{}),lists:[...lists].map(([name,items])=>({name,items})),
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
    put(key,data,edits) {
      const next=writes.then(()=>request("readwrite",s=>{
        if (edits!==undefined) s.put(edits,"source-edits");
        return s.put(data,key);
      }));
      writes=next.catch(()=>{});return next;
    },
    remove:key=>request("readwrite",s=>s.delete(key)),
  };
}
// Directory information disambiguates sibling files for this session only.
const sourceFolders=new WeakMap();
function inFolder(file,parts) {sourceFolders.set(file,parts);return file;}
function bookInfo(file) {
  const parts=sourceFolders.get(file)??(file.webkitRelativePath||"").split("/").slice(1,-1);
  const basename=file.name.replace(/\.qdb$/i,"");
  const label=parts.length?basename+" · "+parts.at(-1):basename;
  return {basename,label,slot:normalize([...parts,file.name].join("/"))};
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
    plainKey:normalize(full),pathKey:normalize(book.label+" "+path),numberKey:normalize(r.id)};
}
function makeShelf() {
  const books=[],selected=new Map(),cache=new Map();
  let serial=0,practice=true,demoReady=false;
  const example={id:1,label:"自编示例",size:0,rows:[]};
  example.rows=practiceRows.map(r=>rowFrom(r,example));
  books.push(example);serial=1;
  const all=()=>books.flatMap(b=>b.rows);
  async function forget(ids) {
    if (ids.length) await eeRuntime.run({kind:"drop",ids});
  }
  async function load(files,onprogress) {
    const loaded=[],reports=[],refreshed=[];
    let bytes=books.reduce((n,b)=>n+b.size,0);
    for (const [k,f] of files.entries()) {
      if (!/\.qdb$/i.test(f.name)||/^\$local\.qdb$/i.test(f.name)) {
        if (!/^\$local\.qdb$/i.test(f.name)) reports.push(f.name+" 不是章节题库.");
        continue;
      }
      const {label,basename,slot}=bookInfo(f);
      const old=practice?null:books.find(b=>b.slot===slot);
      if (f.size>128*1024*1024||bytes+f.size-(old?.size||0)>240*1024*1024) {reports.push(f.name+" 超过本次内存上限，请分批选库.");continue;}
      if (!old&&loaded.length+(practice?0:books.length)>=80) {reports.push(f.name+" 超出 80 份上限.");continue;}
      const id=++serial;
      onprogress("在本机读取 "+(k+1)+" / "+files.length+"　"+f.name);
      try {
        const data=new Uint8Array(await f.arrayBuffer());
        const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",data)),v=>v.toString(16).padStart(2,"0")).join("");
        if ([...books,...loaded].some(b=>b.hash===hash)) {reports.push(f.name+" 已打开，跳过相同的文件.");continue;}
        if ([...loaded,...refreshed].some(b=>b.slot===slot)) {
          reports.push(f.name+" 本批有多个同名题库，请按文件夹打开，或先重命名副本.");continue;
        }
        const info={id,label,slot,basename,hash,size:f.size};
        const rows=await eeRuntime.run({kind:"catalogue",bank:id},data);
        if (!rows.length) {reports.push(f.name+" 没有题目.");await forget([id]);continue;}
        info.rows=rows.map(r=>rowFrom(r,info));
        if (old) {
          const incoming=new Map(info.rows.map(r=>[r.revision,r]));
          const prior=[...selected.values()].filter(r=>r.bank===old.id);
          const missing=prior.filter(r=>!incoming.has(r.revision));
          const numbers=missing.map(r=>"#"+r.id).join("、");
          const msg="已打开同名题库「"+label+"」，本次文件内容不同. 换用新文件？"+
            (missing.length?"选题篮中 "+missing.length+" 道题有变化或缺失（"+numbers+"），将移出篮子，其他题保留. 可以取消并先存为题单.":"未变的选题会保留.")+
            " 若为两个不同题库，请取消并重命名其中一份副本.";
          if (!confirm(msg)) {await forget([id]);reports.push(f.name+" 保留原先打开的版本.");continue;}
          await forget([old.id]);books[books.indexOf(old)]=info;
          for (const r of prior) {
            if (incoming.has(r.revision)) selected.set(r.revision,incoming.get(r.revision));
            else selected.delete(r.revision);
          }
          if (missing.length) reports.push("已从选题篮移出「"+label+"」的 "+numbers+"，请核对新版后重新选入.");
          bytes+=f.size-old.size;cache.clear();refreshed.push(info);
        } else {bytes+=f.size;loaded.push(info);}
      } catch(e) {reports.push(f.name+"　"+e.message);}
    }
    if (!loaded.length&&!refreshed.length)
      return {loaded,reports:reports.length?reports:["未找到章节题库. 请选 .qdb 文件，略过 $local.qdb."]};
    if (practice) {
      if (demoReady) await forget([example.id]);
      books.length=0;selected.clear();cache.clear();practice=false;demoReady=false;
    }
    books.push(...loaded);
    return {loaded:[...loaded,...refreshed],reports};
  }
  async function reset() {
    if (!practice) await forget(books.map(b=>b.id));
    books.length=0;books.push(example);practice=true;selected.clear();cache.clear();
  }
  async function previews(rows) {
    const result=new Map(),pending=new Map();
    for (const row of rows) {
      if (row.demo) result.set(row.uid,{...row.demo,images:[],notes:[]});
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
  return {all,books,selected,load,reset,previews,transfer,get practice(){return practice;}};
}
