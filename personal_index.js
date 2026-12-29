"use strict";
// Search without reopening a whole folder. Never persist a File, a worker
// preview, teacher-only content, a credential, or a copy of the database.
function makePersonalIndex(store) {
  const storageKey="personal-index";
  // A temporary book can have the same relative path as a saved one.
  // Keep its read permission with that book, never with the path alone.
  let locations=new WeakMap(),entries=new Map(),available=true;
  const fields=["id","plain","indexStem","directory","heading","eeClass","signals","revision","origin","stemKey","reviewKey","compatible","hasAnswer","size"];
  const record=book=>({
    fileName:book.fileName,parts:[...book.parts],label:book.label,basename:book.basename,
    hash:book.hash,slot:book.slot,size:book.size,modified:book.modified,
    rows:book.rows.map(r=>Object.fromEntries(fields.map(k=>[k,r[k]]))),
  });
  function books() {return [...entries.values()].map(({folder,...book})=>book);}
  async function restore() {
    try {
      const value=await store.get(storageKey);
      if (value===undefined) return [];
      if (value?.version!==1||!Array.isArray(value.books)) throw Error();
      entries=new Map(value.books.map(b=>[b.slot,b]));
      return books();
    } catch {
      available=false;
      throw Error("无法读出「我的题库」，没有更改旧索引. 仍可单独打开原文件.");
    }
  }
  function rememberLocation(loaded,folder) {
    for (const book of loaded) {
      if (book.handout) continue;
      const handle=folder instanceof Map?folder.get(normalize([...book.parts,book.fileName].join("/"))):folder;
      if (handle) locations.set(book,handle);
      else locations.delete(book);
    }
  }
  async function save(loaded,active,retired=[]) {
    if (!available) throw Error("未能读出旧索引，已停止更新「我的题库」.");
    const next=new Map(entries);
    for (const slot of retired) next.delete(slot);
    let count=0;
    for (const book of loaded) {
      if (book.handout||book.indexOnly||!book.fileName) continue;
      const folder=folderFor(book);
      // A renamed copy replaces only its previous location. Two explicitly
      // opened files can temporarily have the same contents after a restore.
      for (const [slot,item] of next) if (slot!==book.slot&&item.hash===book.hash&&
          !active.some(b=>b.slot===slot&&b.hash===item.hash)) next.delete(slot);
      next.set(book.slot,{...record(book),folder});count++;
    }
    if (!count) return {count:0};
    const write=()=>store.put(storageKey,{version:1,books:[...next.values()]});
    let lostPermission=false;
    try {await write();}
    catch {
      // Some browsers support IndexedDB on file: but cannot clone a handle.
      // Do not lose previously saved handles if the new folder is unsupported.
      for (const [slot,item] of next) if (item!==entries.get(slot)&&item.folder) {
        locations.set(item,item.folder);item.folder=null;lostPermission=true;
      }
      if (!lostPermission) throw Error("没有保存搜索索引，请检查浏览器的本机存储空间. 原文件不变.");
      try {await write();}
      catch {throw Error("没有保存搜索索引，请检查浏览器的本机存储空间. 原文件不变.");}
    }
    entries=next;
    return {count,lostPermission};
  }
  function folderFor(book) {
    const ref=entries.get(book.slot);
    return locations.get(book)||(ref?.hash===book.hash&&(ref.folder||locations.get(ref)))||null;
  }
  async function source(book) {
    let folder=folderFor(book);
    if (!folder) throw Error("请重新选择原文件.");
    if (typeof folder.requestPermission==="function"&&await folder.requestPermission({mode:"read"})!=="granted")
      throw Error("未获读取授权. 仍可检索，也可以重选原文件.");
    if (folder.kind==="file") return inFolder(await folder.getFile(),book.parts);
    for (const part of book.parts) folder=await folder.getDirectoryHandle(part);
    const handle=await folder.getFileHandle(book.fileName);
    return inFolder(await handle.getFile(),book.parts);
  }
  async function clear() {
    await store.remove(storageKey);
    entries.clear();locations=new WeakMap();available=true;
  }
  return {books,restore,rememberLocation,save,folderFor,source,clear,
    contains:book=>entries.get(book.slot)?.hash===book.hash,
    get count(){return entries.size;},get available(){return available;}};
}

// Only an explicit request for originals may ask for folder access.
// A new page starts with search text alone, even if a grant is still valid.
function makeIndexView({index,shelf,button,note,openFiles,refresh,loadFiles,isBusy,ready}) {
  let locating=null,busy=false;
  const current=()=>shelf.practice?[]:shelf.books.filter(b=>!b.handout&&!b.indexOnly&&!index.contains(b));
  const itemName=b=>!b.parts.length&&b.label!==b.basename?b.label+" · "+b.fileName:[...b.parts,b.fileName].join(" / ");
  const explain=e=>e.name==="NotFoundError"?"文件可能已移动，请重新选择.":["NotAllowedError","SecurityError"].includes(e.name)?"未获读取授权，索引仍可搜索.":e.message;
  function caption() {
    const cold=shelf.books.filter(b=>b.indexOnly);
    $("index-note").hidden=!cold.length;
    $("index-caption").textContent=cold.length+" 份题库可直接搜. 查看原题或送回 EE 时才读取对应文件.";
    $("mine-open").title=index.count?"已记住 "+index.count+" 份题库":"在本机记住题库，下次直接搜";
  }
  function show() {
    if (busy||isBusy()) return;
    const books=index.books(),total=books.reduce((sum,b)=>sum+b.rows.length,0);
    $("mine-summary").textContent=books.length?"已记住 "+books.length+" 份题库，共 "+total+" 题":"下次打开，直接搜题";
    $("mine-books").replaceChildren();
    for (const b of books) {
      const line=node("div",null,"index-book");
      const live=shelf.books.find(a=>a.hash===b.hash&&a.slot===b.slot);
      const name=node("span",itemName(b));name.title=name.textContent;
      line.append(name,node("small",b.rows.length+" 题"));
      if (live?.indexOnly) line.append(button("查看原题",()=>{
        $("mine-dialog").close();originals(live.rows,()=>ready(live));
      },"link"));
      else line.append(node("small",live?"已打开":"未载入"));
      $("mine-books").append(line);
    }
    const extra=current().length;
    $("mine-current").hidden=!extra;
    $("mine-current").textContent="记住本页打开的 "+extra+" 份题库";
    $("mine-clear").hidden=!books.length&&index.available;
    $("mine-use").hidden=!books.length;
    $("mine-status").textContent=index.available?(books.length?"原文件有变化时，点「添加或更新题库」重新选择. 个人标记请另行备份.":"共用电脑请勿开启. 可以随时清除索引，个人标签和题单会保留."):"旧索引读取失败，未覆盖. 仍可临时打开文件.";
    if (!$("mine-dialog").open) $("mine-dialog").showModal();
  }
  function listNeeded() {
    $("locate-names").replaceChildren(...locating.books.map(b=>node("div",itemName(b))));
    $("locate-update").textContent=locating.update?"核对并更新这份题库":"更新索引";
  }
  function resolveLocation(file,choices,save) {
    const dialog=$("same-name-dialog"),list=$("same-name-items");
    $("same-name-note").textContent=save?"更新只影响本页和本机索引，不会覆盖硬盘上的文件.":
      "本次只更新当前页面，不改已保存的索引. 想下次直接搜到新版，请在「我的题库」记住本页的题库.";
    $("same-name-file").textContent="「"+file.name+"」与已打开或记住的题库同名，内容有变化. 请选择对应的旧版，或把它单独加入.";
    return new Promise(resolve=>{
      let action=false;
      const choose=value=>{action=value;dialog.close();};
      list.replaceChildren(...choices.map(book=>button(itemName(book)+"（"+book.rows.length+" 题）",()=>choose(book),"action-card")));
      $("same-name-new").onclick=()=>choose(null);
      dialog.onclose=()=>{
        list.replaceChildren();$("same-name-file").textContent="";
        $("same-name-new").onclick=dialog.onclose=null;resolve(action);
      };
      dialog.showModal();
    });
  }
  async function originals(rows,done,{partial,leave}={}) {
    if (busy||isBusy()) return;
    const pending=new Set(rows.filter(r=>r.indexOnly).map(r=>r.bank));
    if (!pending.size) return done();
    const books=shelf.books.filter(b=>pending.has(b.id)),missing=[];
    let reason="",update=null;
    busy=true;note("正在核对 "+books.length+" 份原题库…");
    try {
      // Ask for permission while the user's click is still recent. Starting
      // the offline worker can take seconds, so defer it until after access.
      const sources=[];
      for (const book of books) {
        try {sources.push([book,await index.source(book)]);}
        catch(e) {missing.push(book);reason=explain(e);}
      }
      for (const [book,file] of sources) {
        try {await shelf.attach(book,file);}
        catch(e) {
          if (books.length===1&&e.message.includes("内容与索引不一致")) update={file,folder:index.folderFor(book)};
          missing.push(book);reason=explain(e);
        }
      }
    } finally {busy=false;note();caption();}
    if (missing.length) {
      if (missing.length<books.length) refresh(false);
      locating={books:missing,done,update,initial:books.length,partial,leave};
      $("locate-reason").textContent=update?"原文件已经变更. 旧标记和选题篮保持原样，请核对新版后再用.":reason;
      $("locate-status").textContent="";listNeeded();
      $("locate-dialog").showModal();
      return;
    }
    await refresh(false);return done();
  }
  async function reconnect(files) {
    if (!locating||busy||!files.length) return;
    const status=$("locate-status"),target=locating;
    const controls=[...$("locate-dialog").querySelectorAll("button")];
    busy=true;status.textContent="正在核对文件…";for (const el of controls) el.disabled=true;
    let reason="";
    try {
      for (const file of files) {
        if (!/\.qdb$/i.test(file.name)||/^\$local\.qdb$/i.test(file.name)) continue;
        let match=target.books.find(b=>b.fileName===file.name);
        if (target.books.length>1||!match) {
          const sameSize=target.books.filter(b=>b.size===file.size);
          if (sameSize.length===1) match=sameSize[0];
          else if (sameSize.length) {
            const buf=await file.arrayBuffer();
            const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",buf)),v=>v.toString(16).padStart(2,"0")).join("");
            match=sameSize.find(b=>b.hash===hash);
          }
        }
        if (!match) continue;
        try {
          await shelf.attach(match,file);target.books=target.books.filter(b=>b!==match);
        } catch(e) {
          if (target.books.length===1&&file.name===match.fileName&&e.message.includes("内容与索引不一致"))
            target.update={file:inFolder(file,match.parts),folder:null};
          reason=explain(e);
        }
      }
    } catch(e) {reason=explain(e);}
    finally {busy=false;for (const el of controls) el.disabled=false;}
    await refresh(false);
    if (target.books.length) {
      listNeeded();status.textContent=reason||"还有 "+target.books.length+" 份原文件未匹配，请继续选择.";return;
    }
    $("locate-dialog").close();return target.done();
  }
  function bind() {
    $("mine-open").onclick=$("mine-settings").onclick=show;
    $("mine-add").onclick=()=>{$("mine-dialog").close();openFiles(true);};
    $("mine-current").onclick=async()=>{
      if (busy) return;
      busy=true;
      try {await index.save(current(),shelf.books);busy=false;show();caption();$("mine-status").textContent="已加入「我的题库」，下次直接搜索.";}
      catch(e) {$("mine-status").textContent=e.message;}
      finally {busy=false;}
    };
    $("mine-use").onclick=async()=>{
      if (shelf.practice&&shelf.selected.size&&!confirm("回到我的题库会清空示例选题篮，继续？")) return;
      await shelf.mount(index.books());$("mine-dialog").close();await refresh(true);$("search").focus();
    };
    $("mine-clear").onclick=async()=>{
      if (busy||!confirm("清除本机记住的题干文字、目录和文件位置？未打开的索引题会从本页和选题篮移除. 原文件、个人标记和题单都保留.")) return;
      try {await index.clear();shelf.unmount();$("mine-dialog").close();await refresh(true);note("本机索引已清除，个人标记和题单已保留.");}
      catch { $("mine-status").textContent="未能清除本机索引，请稍后重试."; }
    };
    $("locate-dialog").oncancel=e=>{if (busy) e.preventDefault();};
    $("locate-dialog").onclose=()=>{
      const job=locating;
      locating=null;$("locate-names").replaceChildren();
      if (job?.books.length&&job.books.length<job.initial) job.partial?.();
    };
    $("locate-select").onclick=()=>$("locate-files").click();
    $("locate-files").onchange=e=>{const files=[...e.target.files];e.target.value="";reconnect(files);};
    $("locate-update").onclick=()=>{
      const {update,leave}=locating;
      locating=null;$("locate-dialog").close();leave?.();
      if (update) loadFiles([update.file],{save:true,folder:update.folder});
      else openFiles(true);
    };
  }
  return {bind,show,caption,originals,resolveLocation,get busy(){return busy;}};
}
