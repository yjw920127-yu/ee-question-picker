"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const test=require("node:test"),{webcrypto:crypto,createHash}=require("node:crypto");
const library=fs.readFileSync(path.join(__dirname,"..","library.js"),"utf8");
const file=(name,byte)=>({name,size:1,arrayBuffer:async()=>Uint8Array.of(byte).buffer});
const handout=file("练习.wsd",1),copy=file("中转.qdb",2),extra=file("另册.qdb",3);
const row=(id,revision,origin="")=>({id:String(id),revision,origin,plain:"同一段检索文字",directory:""});
function indexed(byte,...rows) {
  const basename="索引"+byte,fileName=basename+".qdb";
  const hash=createHash("sha256").update(Uint8Array.of(byte)).digest("hex");
  return {hash,size:1,fileName,modified:0,parts:[],slot:fileName,label:basename,basename,rows};
}

// Run the real load/replace path. Only the worker and the two dialogs are simulated.
function fixture() {
  const state={rows:[],banks:new Map(),accept:true,prompts:[],dropped:[],calls:[]};
  const {shelf,inFolder}=vm.runInNewContext(library+"\n({shelf:makeShelf(),inFolder})",{
    crypto,practiceRows:[row(1,"demo")],chooseHandout:async(label,info,submit)=>submit({mode:"auto"}),
    confirm:message=>{state.prompts.push(message);return state.accept;},
    eeRuntime:{async run({kind,ids,bank},data) {
      state.calls.push([kind,bank,data?.[0]]);
      if (kind==="inspect-wsd") return {skipped:0,warnings:[]};
      if (kind==="load-wsd") return {rows:state.rows,size:1};
      if (kind==="catalogue") return state.banks.get(data[0]);
      if (kind==="attach") {if (state.failAttach) throw Error("写入失败");return;}
      if (kind==="questions") return Object.fromEntries(ids.map(id=>[id,{stem:"完整题干"+id,answer:"答案"}]));
      if (kind==="drop") {state.dropped.push(...ids);return;}
      throw Error(kind);
    }}
  });
  const load=(...files)=>shelf.load(files,()=>{});
  const remember=(...files)=>shelf.load(files,()=>{},{remember:true});
  const pick=(...rows)=>rows.forEach(r=>shelf.selected.set(r.revision,r));
  return {state,shelf,load,remember,pick,inFolder};
}

test("reopening identical handout keeps the selected occurrence of a repeated exercise",async()=>{
  const {state,shelf,load,pick}=fixture();
  state.rows=[row(1,"a","one"),row(2,"a","two")];
  await load(handout);
  for (const index of [0,1]) {
    const old=shelf.books[0];
    pick(old.rows[index]);
    const [fresh]=(await load(handout)).loaded;
    assert.equal(shelf.selected.get("a"),fresh.rows[index]);
    assert.equal(state.dropped[index],old.id);
    assert.doesNotMatch(state.prompts[index],/移出/);
  }
});

test("a question omitted on re-splitting survives in an open copy or an earlier file in the batch",async()=>{
  const {state,shelf,load,pick}=fixture();
  state.rows=[row(1,"a"),row(2,"b"),row(3,"c")];
  const [old]=(await load(handout)).loaded;
  pick(old.rows[2],old.rows[0],old.rows[1]);
  state.banks.set(2,[row(11,"a"),row(13,"unrelated")]);
  state.banks.set(3,[row(12,"c")]);
  const [saved]=(await load(copy)).loaded;
  pick(saved.rows[1]);
  state.rows=[row(1,"b")];
  const result=await load(extra,handout);
  const [added,fresh]=result.loaded;
  assert.equal(result.reports.length,0);
  assert.doesNotMatch(state.prompts[0],/移出/);
  assert.deepEqual([...shelf.selected.values()],[added.rows[0],saved.rows[0],fresh.rows[0],saved.rows[1]]);
});

test("prefer the original position, then origin, then the replacement file for exact revisions",async()=>{
  const {state,shelf,load,pick}=fixture();
  state.rows=[row(1,"a","a1"),row(2,"b","b1"),row(3,"c")];
  state.banks.set(2,[row(10,"a","a1"),row(11,"b","b1"),row(12,"c")]);
  const [old,saved]=(await load(handout,copy)).loaded;
  pick(...old.rows);
  state.rows=[row(1,"a","other"),row(4,"b","other"),row(5,"c")];
  const [fresh]=(await load(handout)).loaded;
  assert.deepEqual([...shelf.selected.values()],[fresh.rows[0],saved.rows[1],fresh.rows[2]]);
});

test("cancel preserves the old book and basket, confirm drops only unavailable revisions",async()=>{
  const {state,shelf,load,pick}=fixture();
  state.rows=[row(1,"a","one"),row(2,"b","two")];
  const [old]=(await load(handout)).loaded;
  pick(...old.rows);
  state.rows=[row(1,"changed","one"),row(2,"b","two")];
  state.accept=false;
  const cancelled=await load(handout);
  assert.equal(cancelled.loaded.length,0);
  assert.equal(shelf.books[0],old);
  assert.deepEqual([...shelf.selected.values()],[...old.rows]);
  assert.equal(state.dropped.length,1);
  assert.notEqual(state.dropped[0],old.id);
  state.accept=true;
  const confirmed=await load(handout);
  assert.equal(state.prompts.length,2);
  for (const prompt of state.prompts) assert.match(prompt,/1 道题有变化或缺失（#1）/);
  assert.match(confirmed.reports.join(" "),/移出.*#1/);
  assert.deepEqual([...shelf.selected.values()],[confirmed.loaded[0].rows[1]]);
  assert.equal(state.dropped[1],old.id);
});

test("mount uses catalogue rows only, skips duplicate slots, and restores practice on unmount",async()=>{
  const {state,shelf,pick}=fixture();
  const demo=shelf.books[0],entry=indexed(4,{...row(1,"a"),plain:" 原题 ",directory:" 函数 "});
  pick(...demo.rows);await shelf.mount([]);
  assert(shelf.practice&&shelf.selected.has("demo"));
  const added=await shelf.mount([entry,entry,{...indexed(5,row(2,"b")),slot:entry.slot}]);
  assert.equal(added.length,1);assert(!shelf.practice);assert.equal(shelf.selected.size,0);
  const [book]=added,[r]=shelf.all();
  assert(book.indexOnly&&r.indexOnly);assert.equal(r.bank,book.id);
  assert.equal(r.plainKey,"原题");assert.equal(r.directory,"函数");
  assert.equal(entry.rows[0].bank,undefined);
  const preview=(await shelf.previews([r])).get(r.uid);
  assert.deepEqual(JSON.parse(JSON.stringify(preview)),{indexOnly:true,stem:"原题",answer:"",solution:"",notes:[],images:[]});
  await assert.rejects(shelf.transfer("未解锁",[r]),/打开.*原题库/);
  pick(r);shelf.unmount();
  assert(shelf.practice);assert.equal(shelf.books[0],demo);assert.equal(shelf.selected.size,0);
  await assert.rejects(shelf.attach(book,file(entry.fileName,4)),/已移除/);
  const [again]=await shelf.mount([entry]);assert(again.id>book.id);
  await shelf.reset();assert.deepEqual(state.calls,[]);
});

test("ordinary files retain original folder spelling and coexist with nonconflicting indexes",async()=>{
  const {state,shelf,load,pick,inFolder}=fixture();
  state.banks.set(10,[row(1,"a")]);state.banks.set(11,[row(2,"b")]);
  const name="Unit.QDB";
  const [a,b]=(await load({...file(name,10),webkitRelativePath:"Root/Math/Aa/"+name,lastModified:123},
                          inFolder(file(name,11),["Math","Bb"]))).loaded;
  assert.equal(a.fileName,name);assert.equal(a.modified,123);assert.equal(b.modified,0);
  assert.deepEqual([...a.parts],["Math","Aa"]);assert.deepEqual([...b.parts],["Math","Bb"]);
  assert.equal(a.slot,"math/aa/unit.qdb");assert.equal(b.slot,"math/bb/unit.qdb");
  pick(a.rows[0]);
  const c=indexed(12,row(3,"c"));
  const added=await shelf.mount([{...c,hash:a.hash},{...c,slot:b.slot},c]);
  assert.equal(added.length,1);assert.deepEqual([...shelf.books],[a,b,added[0]]);
  pick(added[0].rows[0]);shelf.unmount();
  assert.deepEqual([...shelf.books],[a,b]);assert.deepEqual([...shelf.selected.values()],[a.rows[0]]);
  assert.equal(state.calls.length,2);assert.deepEqual(state.prompts,[]);
});

test("attach verifies content and keeps selections in place even when a file moved",async()=>{
  const {state,shelf,pick}=fixture();
  const formula="求 $x^{2}$ 的值.";
  const [book,other]=await shelf.mount([indexed(4,{...row(1,"a"),indexStem:formula},row(2,"b")),indexed(5,row(1,"c"))]);
  const [a,b]=book.rows,c=other.rows[0],moved=file("搬走并改名.qdb",4);
  pick(b,c,a);
  const stub=(await shelf.previews([a,c])).get(a.uid);
  assert.equal(stub.stem,formula);assert(stub.indexOnly&&!stub.answer&&!stub.solution&&!stub.images.length);
  await assert.rejects(shelf.attach(book,file(book.fileName,6)),/内容.*不一致/);
  assert.deepEqual(state.calls,[]);
  state.failAttach=true;await assert.rejects(shelf.attach(book,moved),/写入失败/);
  assert(book.indexOnly&&a.indexOnly&&b.indexOnly);assert.deepEqual([...shelf.selected.values()],[b,c,a]);
  state.failAttach=false;assert.equal(await shelf.attach(book,moved),book);
  assert.equal(book.rows[0],a);assert.equal(book.rows[1],b);assert.equal(shelf.selected.get("a"),a);
  assert(!book.indexOnly&&!a.indexOnly&&!b.indexOnly&&other.indexOnly);
  assert.deepEqual([...shelf.selected.values()],[b,c,a]);
  await assert.rejects(shelf.attach(book,moved),/已打开/);
  const previews=await shelf.previews([a,c]);
  assert.equal(previews.get(a.uid).answer,"答案");assert(previews.get(c.uid).indexOnly);
  await shelf.previews([a]);
  assert.deepEqual(state.calls,[["attach",book.id,4],["attach",book.id,4],["questions",book.id,undefined]]);
  shelf.unmount();assert.deepEqual([...shelf.selected.values()],[b,a]);assert.equal(shelf.books[0],book);
});

test("ordinary loading unlocks by hash and prompts before replacing a changed indexed file",async()=>{
  const {state,shelf,pick,load}=fixture();
  const [a,b]=await shelf.mount([indexed(4,row(1,"a")),indexed(5,row(1,"b"),row(2,"c"))]);
  pick(b.rows[1],a.rows[0],b.rows[0]);
  const same=await load(file("新位置.qdb",4));
  assert.equal(same.loaded[0],a);assert(!a.indexOnly);assert.equal(shelf.books.length,2);
  assert.deepEqual(state.calls,[["attach",a.id,4]]);
  const changed=file(b.fileName,6);state.banks.set(6,[row(11,"b"),row(2,"changed")]);
  state.accept=false;assert.equal((await load(changed)).loaded.length,0);
  assert.equal(shelf.books[1],b);assert(b.indexOnly);
  assert.deepEqual([...shelf.selected.values()],[b.rows[1],a.rows[0],b.rows[0]]);
  state.accept=true;const [fresh]=(await load(changed)).loaded;
  assert.equal(shelf.books[1],fresh);assert(!fresh.indexOnly);
  assert.deepEqual([...shelf.selected.values()],[a.rows[0],fresh.rows[0]]);
  assert.equal(state.prompts.length,2);assert.match(state.prompts[0],/1 道题有变化或缺失（#2）/);
  assert.equal(state.dropped.length,1);assert.notEqual(state.dropped[0],b.id);
});

test("file limits count opened files, including other files in the same load, but not indexes",async()=>{
  const {state,shelf,load}=fixture(),MB=1024*1024;
  const [a,b]=await shelf.mount([4,5].map(n=>({...indexed(n,row(1,String(n))),size:120*MB})));
  const sized=(name,byte,mb)=>({...file(name,byte),size:mb*MB});
  await assert.rejects(shelf.attach(a,sized(a.fileName,4,129)),/上限/);
  state.banks.set(6,[row(1,"x")]);
  const result=await load(sized("新库.qdb",6,121),sized(b.fileName,5,120));
  assert.equal(result.loaded.length,1);assert.match(result.reports.join(" "),/上限/);
  await assert.rejects(shelf.attach(a,sized(a.fileName,4,120)),/上限/);
  assert(a.indexOnly&&b.indexOnly);assert.equal(state.calls.length,1);
  await shelf.reset();assert.deepEqual(state.dropped,[result.loaded[0].id]);
});

test("remembering a moved open file updates rows in place without opening a new batch",async()=>{
  const {state,shelf,load,remember,pick,inFolder}=fixture();
  state.banks.set(2,[row(1,"a"),{...row(2,"b"),directory:"函数"}]);
  const [book]=(await load(copy)).loaded,[a,b]=book.rows;pick(b,a);
  const moved=inFolder({...file("Unit.QDB",2),lastModified:456},["MyBank","Ab"]);
  const result=await remember(moved,file("后选的副本.qdb",2));
  assert.equal(result.loaded.length,0);assert.equal(result.reports.length,0);
  assert.equal(result.remembered.length,1);assert.equal(result.remembered[0],book);
  assert.deepEqual([book.fileName,book.basename,book.label,book.slot,book.modified],
    ["Unit.QDB","Unit","Unit · Ab","mybank/ab/unit.qdb",456]);
  assert.deepEqual([...book.parts],["MyBank","Ab"]);
  assert.equal(book.rows[1],b);assert.deepEqual([b.book,b.fileBase,b.pathKey],["Unit · Ab","Unit","unit · ab 函数"]);
  assert.deepEqual([...shelf.selected.values()],[b,a]);assert.equal(shelf.selected.get("a"),a);
  const temporary=await load(copy);
  assert.equal(temporary.remembered.length,0);assert.equal(book.fileName,"Unit.QDB");
  assert.equal(state.calls.length,1);assert.deepEqual(state.prompts,[]);
});

test("an explicitly reselected index moves only after its original opens successfully",async()=>{
  const {state,shelf,remember,pick}=fixture();
  const entry=indexed(3,row(1,"a")),[book]=await shelf.mount([entry]);pick(...book.rows);
  state.failAttach=true;
  const failed=await remember(extra);
  assert.equal(failed.remembered.length,0);assert.equal(failed.loaded.length,0);
  assert.equal(book.fileName,entry.fileName);assert(book.indexOnly);
  state.failAttach=false;
  const result=await remember(extra);
  assert.equal(result.remembered[0],book);assert.equal(result.loaded[0],book);
  assert.equal(book.fileName,extra.name);assert.equal(shelf.selected.get("a"),book.rows[0]);
  assert.deepEqual(state.calls.map(c=>c[0]),["attach","attach"]);
});

test("restoring A from a known copy C replaces A only after confirmation and preserves both locations",async()=>{
  for (const cold of [true,false]) {
    const {state,shelf,remember,load,pick}=fixture();
    state.banks.set(2,[row(1,"old")]);state.banks.set(3,[row(1,"restored")]);
    const [a]=(await load(copy)).loaded;pick(...a.rows);
    const entry=indexed(3,row(1,"restored"));
    const [c]=cold?await shelf.mount([entry]):(await load(file(entry.fileName,3))).loaded;
    const updated=file(copy.name,3);
    state.accept=false;const cancel=await remember(updated);
    assert.equal(cancel.loaded.length+cancel.remembered.length,0);
    assert.deepEqual([...shelf.books],[a,c]);assert.equal(shelf.selected.get("old"),a.rows[0]);
    state.accept=true;const result=await remember(updated),[fresh]=result.loaded;
    assert.equal(result.remembered.length,0);assert.equal(state.prompts.length,2);
    assert.equal(fresh.slot,a.slot);assert.equal(fresh.hash,c.hash);assert.equal(shelf.selected.size,0);
    assert.equal(shelf.books[1],c);assert.equal(c.indexOnly,cold);assert(!state.calls.some(c=>c[0]==="attach"));
    await shelf.reset();
    const restored=await shelf.mount([fresh,entry]);
    assert.equal(restored.length,2);assert.equal(restored[0].hash,restored[1].hash);
    const again=await remember(file(entry.fileName,3));
    assert.equal(again.loaded[0],restored[1]);assert(restored[0].indexOnly);
  }
});

test("remembering an existing book is possible at both the file count and byte limits",async()=>{
  const {state,shelf,remember,load}=fixture(),MB=1024*1024;
  const files=Array.from({length:80},(_,n)=>{
    state.banks.set(n,[row(1,String(n))]);
    return {...file("Unit"+n+".qdb",n),size:n<2?120*MB-39:1};
  });
  const live=(await load(...files)).loaded;assert.equal(live.length,80);
  const result=await remember({...files[0],name:"已移动.qdb"});
  assert.equal(result.remembered[0],live[0]);assert.equal(result.loaded.length,0);
  assert.equal(result.reports.length,0);assert.equal(shelf.books.length,80);
  const rejected=await remember(file("超额.qdb",100));
  assert.match(rejected.reports.join(" "),/上限/);assert.equal(state.calls.length,80);
});

test("a folder refresh still updates an existing slot when its restored bytes were seen first",async()=>{
  const {state,shelf,remember,load}=fixture();
  state.banks.set(2,[row(1,"old")]);state.banks.set(3,[row(1,"restored")]);
  const [a,c]=(await load(copy,extra)).loaded;
  const result=await remember(extra,file(copy.name,3),file("又一副本.qdb",3));
  assert.equal(state.prompts.length,1);
  assert.equal(result.loaded.length,1);assert.equal(result.loaded[0].slot,a.slot);
  assert.equal(result.remembered.length,1);assert.equal(result.remembered[0],c);
  assert.equal(shelf.books.length,2);assert.equal(shelf.books[0].hash,c.hash);
  assert.equal(c.fileName,extra.name);
});

// A directory picker supplies the relative path. Selecting the changed file alone does not.
async function ellipseFixture(cold) {
  const app=fixture(),{state,shelf,load,inFolder}=app,name="椭圆.qdb";
  const nested=inFolder(file(name,10),["高二"]),updated={...file(name,11),lastModified:77};
  state.banks.set(10,[row(1,"old"),row(2,"kept")]);
  state.banks.set(11,[row(1,"new"),{...row(9,"kept"),directory:"解析几何"}]);
  let [old]=(await load(nested)).loaded;
  if (cold) {await shelf.reset();[old]=await shelf.mount([old]);}
  const requests=[];
  const choose=(answer,...files)=>shelf.load(files,()=>{},{remember:true,resolveLocation:async (file,choices)=>{
    requests.push({file,choices:[...choices]});return answer;
  }});
  return {...app,old,nested,updated,requests,choose};
}

for (const cold of [true,false]) test("updating a standalone file can replace its "+(cold?"indexed":"open")+" folder version",async()=>{
  const {state,shelf,old,updated,requests,choose,pick}=await ellipseFixture(cold);
  pick(...old.rows);
  const result=await choose(old,updated);
  assert.equal(requests.length,1);assert.equal(requests[0].file,updated);
  assert.deepEqual(requests[0].choices,[old]);assert.equal(state.prompts.length,1);
  assert.match(state.prompts[0],/1 道题有变化或缺失（#1）/);
  assert.deepEqual([...result.retired],["高二/椭圆.qdb"]);
  const [fresh]=result.loaded;
  assert.deepEqual([...shelf.books],[fresh]);assert.equal(state.dropped.includes(old.id),!cold);
  assert.deepEqual([fresh.slot,fresh.fileName,fresh.label,fresh.modified,...fresh.parts],["椭圆.qdb","椭圆.qdb","椭圆",77]);
  const kept=fresh.rows[1];
  assert.deepEqual([kept.book,kept.fileBase,kept.pathKey],["椭圆","椭圆","椭圆 解析几何"]);
  assert.deepEqual([...shelf.selected.values()],[kept]);
});

test("cancelling location selection or declining replacement leaves the old folder and basket intact",async()=>{
  const {state,shelf,old,updated,requests,choose,pick}=await ellipseFixture(false);
  pick(...old.rows);state.accept=false;
  for (const answer of [false,old]) {
    const result=await choose(answer,updated);
    assert.equal(requests.length,answer?2:1);assert.equal(state.prompts.length,answer?1:0);
    assert.equal(result.loaded.length+result.remembered.length+result.retired.length,0);
    assert.equal(shelf.books.length,1);assert.equal(shelf.books[0],old);
    assert.deepEqual([...shelf.selected.values()],[...old.rows]);assert(!state.dropped.includes(old.id));
  }
});

test("choosing a separate copy keeps the indexed namesake at its original location",async()=>{
  const {state,shelf,old,updated,requests,choose}=await ellipseFixture(true);
  const result=await choose(null,updated);
  assert.equal(requests.length,1);assert.equal(state.prompts.length,0);assert.equal(result.retired.length,0);
  assert.deepEqual([...shelf.books],[old,result.loaded[0]]);
  assert(old.indexOnly);assert.equal(old.slot,"高二/椭圆.qdb");assert.equal(result.loaded[0].slot,"椭圆.qdb");
});

test("only the selected one of two same-name books is replaced",async()=>{
  const {state,shelf,old,updated,requests,choose,load,inFolder}=await ellipseFixture(true);
  state.banks.set(12,[row(1,"third")]);state.banks.set(3,[row(1,"other")]);
  const [other,unrelated]=(await load(inFolder(file(updated.name,12),["高三"]),extra)).loaded;
  const result=await choose(other,updated);
  assert.equal(requests.length,1);assert.deepEqual(new Set(requests[0].choices),new Set([old,other]));
  assert.deepEqual([...result.retired],["高三/椭圆.qdb"]);
  assert.deepEqual([...shelf.books],[old,result.loaded[0],unrelated]);assert(old.indexOnly);
});

test("a folder batch already containing the exact location needs no namesake prompt in either order",async()=>{
  for (const reverse of [true,false]) {
    const {state,shelf,nested,updated,requests,choose}=await ellipseFixture(false);
    const result=await choose(false,...(reverse?[updated,nested]:[nested,updated]));
    assert.equal(requests.length,0);assert.equal(state.prompts.length,0);
    assert.deepEqual(Array.from(shelf.books,b=>b.slot).sort(),["椭圆.qdb","高二/椭圆.qdb"].sort());
    assert.equal(result.retired.length,0);
  }
});

test("a matching copy in a different folder cannot choose the destination of a correction",async()=>{
  const {state,shelf,old,updated,requests,choose,load,inFolder}=await ellipseFixture(true);
  const [other]=(await load(inFolder({...updated},["高三"]))).loaded;
  const result=await choose(old,updated);
  assert.equal(requests.length,1);
  assert.deepEqual(new Set(requests[0].choices),new Set([old,other]));
  assert.equal(state.prompts.length,1);assert.deepEqual([...result.retired],["高二/椭圆.qdb"]);
  assert.equal(other.slot,"高三/椭圆.qdb");assert.equal(result.loaded[0].hash,other.hash);
  assert.deepEqual(Array.from(shelf.books,b=>b.rows[0].revision),["new","new"]);
});

test("updating two namesakes one at a time must still ask which book on the second update",async()=>{
  const {state,shelf,old,updated,requests,choose,load,inFolder}=await ellipseFixture(true);
  state.banks.set(12,[row(1,"other")]);state.banks.set(13,[row(1,"other-new")]);
  const [other]=(await load(inFolder(file(updated.name,12),["高三"]))).loaded;
  const first=(await choose(old,updated)).loaded[0];
  const second=(await choose(other,file(updated.name,13))).loaded[0];
  assert.equal(requests.length,2);
  assert.deepEqual(new Set(requests[1].choices),new Set([other,first]));
  assert.deepEqual([...shelf.books],[first,second]);
  assert.equal(first.rows[0].revision,"new");assert.equal(second.rows[0].revision,"other-new");
  assert.notEqual(first.slot,second.slot);assert.notEqual(first.label,second.label);
  const third=(await choose(null,file(updated.name,10))).loaded[0];
  assert.equal(requests.length,3);assert.equal(shelf.books.length,3);
  assert.equal(new Set(shelf.books.map(b=>b.slot)).size,3);assert.equal(new Set(shelf.books.map(b=>b.label)).size,3);
  assert.equal(third.rows[0].revision,"old");
});

test("temporary file selection still asks which folder to replace before looking for a copy",async()=>{
  const {shelf,state,old,load,updated,inFolder}=await ellipseFixture(true);
  const [copied]=(await load(inFolder({...updated},["高三"]))).loaded;
  let calls=0;
  const replace=()=>shelf.load([updated],()=>{},{resolveLocation:async(f,choices)=>{
    assert.equal(f,updated);assert.deepEqual(new Set(choices),new Set([old,copied]));
    calls++;return old;
  }});
  state.accept=false;
  assert.equal((await replace()).loaded.length,0);
  assert.equal(calls,1);assert.deepEqual([...shelf.books],[old,copied]);
  state.accept=true;
  const result=await replace();
  assert.equal(calls,2);assert.equal(result.remembered.length,0);
  assert.equal(result.loaded[0].hash,copied.hash);
  assert.deepEqual([...shelf.books],[result.loaded[0],copied]);
  assert.notEqual(result.loaded[0].slot,copied.slot);
});

test("a temporary namesake of a removed chapter must not claim the saved location silently",async()=>{
  const {state,shelf,load}=fixture(),name="椭圆.qdb";
  state.banks.set(10,[row(1,"old")]);state.banks.set(11,[row(1,"new")]);
  const [saved]=(await load(file(name,10))).loaded;
  await shelf.reset();
  const calls=[];
  const open=choice=>shelf.load([file(name,11)],()=>{},{saved:[saved],resolveLocation:async(f,choices,save)=>{
    calls.push(choices.length);assert.equal(choices[0],saved);assert.equal(save,false);return choice;
  }});
  assert.equal((await open(false)).loaded.length,0);
  assert(shelf.practice);
  const [other]=(await open(null)).loaded;
  assert.notEqual(other.slot,saved.slot);assert.notEqual(other.label,saved.label);
  assert.deepEqual([...shelf.books],[other]);assert.equal(saved.rows[0].revision,"old");
  await shelf.reset();
  const [confirmed]=(await open(saved)).loaded;
  assert.equal(confirmed.slot,saved.slot);assert.deepEqual([...shelf.books],[confirmed]);
  assert.equal(confirmed.rows[0].revision,"new");assert.deepEqual(calls,[1,1,1]);
  assert.equal(state.prompts.length,0);
});

test("after removing from the page, temporarily reopening the same chapter preserves its saved position",async()=>{
  const {state,shelf,old,updated,choose}=await ellipseFixture(true);
  await shelf.reset();
  const [active]=(await shelf.load([file(updated.name,10)],()=>{},{saved:[old],resolveLocation:async()=>{
    assert.fail("an unchanged temporary copy is unambiguous");
  }})).loaded;
  assert.equal(active.slot,old.slot);assert.equal(active.label,old.label);
  assert.equal((await shelf.mount([old])).length,0);
  const result=await choose(active,updated),fresh=result.loaded[0];
  assert.equal(state.prompts.length,1);assert.equal(fresh.rows[0].revision,"new");
  assert(fresh.slot===old.slot||result.retired.includes(old.slot));
  assert.deepEqual([...shelf.books],[fresh]);
});

test("saving a temporary replacement through the file picker also retires its former index slot",async()=>{
  const {shelf,state,old,updated,remember}=await ellipseFixture(true);
  const temporary=await shelf.load([updated],()=>{},{resolveLocation:async()=>old});
  const [shown]=temporary.loaded;
  assert.equal(shown.slot,old.slot);assert.equal(shown.rows[0].revision,"new");
  assert.equal(temporary.remembered.length,0);
  const result=await remember(updated);
  assert.deepEqual([...result.remembered],[shown]);
  assert.deepEqual([...result.retired],[old.slot]);
  assert.notEqual(shown.slot,old.slot);assert.equal(state.prompts.length,1);
  assert.equal((await remember(updated)).retired.length,0);
});

for (const persistHandle of [true,false]) test("a temporary folder never redirects the saved chapter's "+(persistHandle?"persisted":"session-only")+" handle",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  let saved;
  const store={
    async put(key,value) {
      if (!persistHandle&&value.books.some(b=>b.folder)) throw Error("cannot save a handle");
      saved=value;
    },
    async remove(){saved=undefined;}
  };
  const index=vm.runInNewContext(library+"\n"+source+"\nmakePersonalIndex(store)",{store});
  const old=indexed(1,row(1,"B")),temp={...old,hash:indexed(2).hash,rows:[row(1,"C")]};
  const first={kind:"directory",name:"甲"},second={kind:"directory",name:"乙"};
  const picked=new Map([[old,file(old.fileName,1)],[temp,file(temp.fileName,2)]]);
  index.rememberLocation([old],first,picked);
  await index.save([old],[old]);
  assert.equal(saved.books[0].folder,persistHandle?first:null);
  index.rememberLocation([temp],second,picked);
  const [remounted]=index.books();
  assert.equal(index.folderFor(remounted),first);
  assert.equal(index.folderFor(temp),second);
  index.rememberLocation([temp],null);
  assert.equal(index.folderFor(index.books()[0]),first);assert.equal(index.folderFor(temp),null);
  index.rememberLocation([temp],second,picked);await index.save([temp],[temp]);
  assert.equal(index.folderFor(index.books()[0]),second);assert.equal(index.folderFor(remounted),null);
  await index.clear();assert.equal(index.folderFor(temp),null);
});

test("reconnecting a grouped file keeps its root alias and relative directory",()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  const {bookInfo,atIndexedLocation,groupFile,inFolder}=vm.runInNewContext(
    library+"\n"+source+"\n({bookInfo,atIndexedLocation,groupFile,inFolder})");
  for (const parts of [[],["旧题"],["代数","旧题"]]) {
    const slots=new Set();
    for (const alias of ["高一","高二"]) {
      const book=bookInfo(groupFile(inFolder(file("函数.qdb",1),parts),alias));
      const next=bookInfo(atIndexedLocation(file("函数.qdb",2),book));
      assert.deepEqual(next,book);
      assert(next.label.includes(alias));slots.add(next.slot);
    }
    const plain=bookInfo(inFolder(file("函数.qdb",1),parts));
    assert.deepEqual(bookInfo(atIndexedLocation(file("函数.qdb",2),plain)),plain);
    slots.add(plain.slot);assert.equal(slots.size,3);
  }
});

test("a migration check and a saved list use the same verified occurrence",()=>{
  const migration=fs.readFileSync(path.join(__dirname,"..","migration.js"),"utf8");
  const {resolveList,migrationReport,readableCopy}=vm.runInNewContext(
    library+"\n"+migration+"\n({resolveList,migrationReport,readableCopy})");
  const cold={...row(5,"v1","key"),fileBase:"原库",indexOnly:true,compatible:true};
  const copy={...cold,fileBase:"中转",id:"1",indexOnly:false};
  const saved=[{revision:cold.revision,origin:cold.origin,number:cold.id,source:cold.fileBase}];
  const lists=new Map([["周三",saved]]);
  function check(options,expected,ready,indexed,missing) {
    const map=new Map([["v1",options],["v2",[{...copy,revision:"v2"}]]]);
    const [entry]=resolveList(saved,map,new Set(),new Set());
    assert.equal(entry.row,expected);
    const m=migrationReport(lists,map,false);
    assert.deepEqual([m.ready,m.indexed,m.missing],[ready,indexed,missing]);
    assert.equal(migrationReport(lists,map,true).missing,1);
    assert.equal(readableCopy(copy,map),copy);
  }
  const unverified={...copy,compatible:false};
  check([cold,copy],copy,1,0,0);
  check([copy,cold],copy,1,0,0);
  check([cold,unverified],cold,0,1,0);
  check([cold,{...copy,origin:"other"}],cold,0,1,0);
  check([unverified],unverified,0,0,1);
  check([cold],cold,0,1,0);
  check([],null,0,0,1);
  const live={...cold,indexOnly:false};
  check([copy,live],live,1,0,0);
});

test("a grouped chapter temporarily reopened and then remembered retains the right alias",async()=>{
  for (const savedOnly of [true,false]) {
    const {shelf,state}=fixture(),name="函数.qdb";
    const old={...indexed(1,row(1,"first")),fileName:name,slot:"group:高一/旧题/函数.qdb",
      label:"函数 · 高一 / 旧题",basename:"函数",parts:["高一","旧题"]};
    const other={...old,slot:"group:高二/旧题/函数.qdb",label:"函数 · 高二 / 旧题",
      parts:["高二","旧题"],hash:indexed(3).hash,rows:[row(1,"other")]};
    state.banks.set(2,[row(1,"updated")]);state.banks.set(1,old.rows);
    if (!savedOnly) await shelf.mount([old,other]);
    const temporary=await shelf.load([file(name,2)],()=>{},{saved:savedOnly?[old,other]:[],
      resolveLocation:async(f,choices,save)=>{
        assert.equal(save,false);assert.equal(choices.length,2);
        return choices.find(b=>b.slot===old.slot);
      }});
    const [shown]=temporary.loaded;
    assert.equal(shown.slot,old.slot);assert.deepEqual([...shown.parts],old.parts);
    assert.equal(temporary.picked.get(shown).name,name);
    assert.equal(shown.label,old.label);assert.equal(temporary.retired.length,0);
    if (!savedOnly) assert.equal(shelf.books[1].slot,other.slot);
    await shelf.reset();
    const same=await shelf.load([file(name,1)],()=>{},{saved:[old],resolveLocation:async()=>assert.fail()});
    assert.deepEqual([...same.loaded[0].parts],old.parts);
  }
});

test("read access follows the newly selected File, never a group alias or an unrelated handle",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  const {index,bookInfo,inFolder}=vm.compileFunction(library+"\n"+source+"\nreturn {index:makePersonalIndex(store),bookInfo,inFolder}",["store"])({put:async()=>{}});
  const name="函数.qdb",chosen=file(name,1),namesake=file(name,2);
  const item={...indexed(1,row(1,"a")),fileName:name,slot:"group:高一/函数.qdb",parts:["高一"]};
  const read={kind:"file",getFile:async()=>chosen},wrong={kind:"file",getFile:()=>assert.fail()};
  const dir={kind:"directory",getDirectoryHandle:()=>assert.fail("alias is not a real directory")};
  const mapping=new Map([[item,chosen]]);
  index.rememberLocation([item],dir,mapping);
  assert.equal(index.folderFor(item),null);
  index.rememberLocation([item],new Map([[namesake,wrong],[chosen,read]]),mapping);
  await index.save([item],[item]);
  const [saved]=index.books();
  assert.equal(index.folderFor(saved),read);
  assert.equal(bookInfo(await index.source(saved)).slot,item.slot);
  const physical=inFolder(file(name,3),["同步目录"]);
  const book={...bookInfo(physical),fileName:name,hash:indexed(3).hash};
  index.rememberLocation([book],dir,new Map([[book,physical]]));
  assert.equal(index.folderFor(book),dir);
  index.rememberLocation([book],dir,new Map([[book,namesake]]));
  assert.equal(index.folderFor(book),null);
});

test("a separate copy must keep its exact physical path before a directory grant can be saved",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  const {index,inFolder}=vm.compileFunction(library+"\n"+source+"\nreturn {index:makePersonalIndex(store),inFolder}",["store"])({put:async()=>{}});
  const dir={kind:"directory",getFileHandle:()=>assert.fail("do not read mismatched paths")};
  const book={...indexed(1,row(1,"saved")),parts:["Unit A"],fileName:"函数.qdb",slot:"unit a/函数.qdb#3"};
  for(const f of [undefined,file("函数.qdb",1),inFolder(file("函数.qdb",1),["Unit A","旧"]),
      inFolder(file("函数.qdb",1),["Unit Ａ"]),inFolder(file("函数.QDB",1),["Unit A"])]) {
    index.rememberLocation([book],dir,new Map([[book,f]]));
    assert.equal(index.folderFor(book),null);
    await assert.rejects(index.source(book),/重新选择/);
  }
  const target=inFolder(file("函数.qdb",1),["Unit A"]);
  index.rememberLocation([book],dir,new Map([[book,target]]));
  assert.equal(index.folderFor(book),dir);
  const group={...book,slot:"group:unit a/函数.qdb"};
  index.rememberLocation([group],dir,new Map([[group,target]]));
  assert.equal(index.folderFor(group),null);
});

test("reconnect updates the selected index even if its new bytes equal the other namesake",async()=>{
  for (const parts of [[],["专题"],["高一","专题"]]) {
    const {shelf,state,inFolder,pick}=fixture(),name="函数.qdb";
    const slot=[...parts,name].join("/");
    const a={...indexed(1,row(1,"a")),fileName:name,slot,parts,basename:"函数",label:"函数"};
    const b={...indexed(2,row(2,"b")),fileName:name,slot:slot+"#2",parts,basename:"函数",label:"函数（另存 2）"};
    const [first,copy]=await shelf.mount([a,b]);
    pick(first.rows[0],copy.rows[0]);
    state.banks.set(1,a.rows);
    const f=inFolder(file(name,1),parts);
    const result=await shelf.load([f],()=>{},{remember:true,updateBook:copy,resolveLocation:async()=>assert.fail("already selected")});
    const [updated]=result.loaded;
    assert.deepEqual([...shelf.books],[first,updated]);
    assert(first.indexOnly);assert.equal(updated.slot,b.slot);assert.equal(updated.label,b.label);
    assert.equal(updated.hash,a.hash);assert.equal(result.retired.length,0);
    assert.equal(result.picked.get(updated),f);
    assert.deepEqual([...shelf.selected.values()],[first.rows[0]]);
    assert.match(state.prompts[0],/另存 2.*#2/);assert.match(result.reports[0],/另存 2.*#2/);
  }
});

test("an invalid reconnect cannot fall back to a namesake or open any replacement",async()=>{
  const {shelf,state,inFolder}=fixture(),name="函数.qdb";
  const a={...indexed(1,row(1,"first")),fileName:name,slot:name};
  const b={...indexed(2,row(1,"copy")),fileName:name,slot:name+"#2"};
  const [first,copy]=await shelf.mount([a,b]);
  const changed=file(name,3);
  const update=(book,files)=>shelf.load(files,()=>{},{remember:true,updateBook:book});
  await assert.rejects(update(copy,[changed,changed]),/单个/);
  await assert.rejects(update(copy,[handout]),/单个/);
  await assert.rejects(update(copy,[file("其他.qdb",3)]),/单个/);
  await assert.rejects(update(copy,[inFolder(file(name,3),["专题"])]),/位置/);
  await assert.rejects(update({...copy},[changed]),/索引已移除/);
  assert.equal(state.calls.length,0);
  await shelf.attach(copy,file(name,2));
  await assert.rejects(update(copy,[changed]),/已打开/);
  assert.equal(shelf.books[0],first);assert.equal(shelf.books[1],copy);
  await shelf.reset();await shelf.mount([a,b]);
  await assert.rejects(update(first,[changed]),/索引已移除/);
  assert.equal(state.prompts.length,0);
  assert.deepEqual(Array.from(shelf.books,b=>b.hash),[a.hash,b.hash]);
});

test("updating a copy does not retire an unmounted saved edition with matching bytes",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  const store={put:async()=>{}};
  const index=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"])(store);
  const first={...indexed(1,row(1,"A")),fileName:"函数.qdb",slot:"专题/函数.qdb",parts:["专题"]};
  const copy={...indexed(2,row(1,"B")),fileName:first.fileName,slot:first.slot+"#2",parts:first.parts};
  await index.save([first,copy],[first,copy]);
  const temporary={...first,hash:indexed(3).hash};
  const updated={...copy,hash:first.hash,rows:first.rows};
  await assert.rejects(index.save([temporary],[temporary,copy],[],copy),/更新目标/);
  await assert.rejects(index.save([updated],[temporary,updated],[first.slot],copy),/更新目标/);
  await index.save([updated],[temporary,updated],[],copy);
  assert.deepEqual(index.books().map(b=>[b.slot,b.hash]),[[first.slot,first.hash],[copy.slot,first.hash]]);
});

test("folder updates offer only editions with the same complete relative path",async()=>{
  for(const onlyCopy of [false,true]){
    const {shelf,state,inFolder,pick}=fixture(),name="函数.qdb",slot="专题/"+name;
    const first={...indexed(1,row(1,"A")),slot,fileName:name,parts:["专题"],label:"函数 · 专题"};
    const copy={...first,hash:indexed(2).hash,rows:[row(2,"B")],slot:slot+"#2",label:"函数 · 专题（另存 2）"};
    const other={...first,hash:indexed(3).hash,rows:[row(3,"C")],slot:"他册/"+name,parts:["他册"]};
    const entries=await shelf.mount(onlyCopy?[copy,other]:[first,copy,other]);
    const target=entries[onlyCopy?0:1],unrelated=entries.at(-1);
    pick(unrelated.rows[0],target.rows[0]);
    const update=(choice,byte)=>shelf.load([inFolder(file(name,byte),["专题"])],()=>{},
      {remember:true,resolveLocation:async(f,choices)=>{
        assert.deepEqual([...choices],[...entries].slice(0,-1));return choice;
      }});
    state.banks.set(4,[row(4,"B")]);
    assert.equal((await update(false,4)).loaded.length,0);
    assert.deepEqual([...shelf.books],[...entries]);assert.equal(state.prompts.length,0);
    const updated=await update(target,4);
    assert.equal(updated.retired.length,0);assert.equal(updated.loaded[0].slot,copy.slot);
    assert.deepEqual([...shelf.selected.values()],[unrelated.rows[0],updated.loaded[0].rows[0]]);
    assert(shelf.books.includes(unrelated));assert.match(state.prompts[0],/另存 2/);
    if(!onlyCopy){
      assert.equal(shelf.books[0],entries[0]);
      state.banks.set(5,[row(5,"D")]);
      const result=await shelf.load([inFolder(file(name,5),["专题"])],()=>{},{remember:true,resolveLocation:async()=>null});
      assert.equal(result.loaded[0].slot,slot+"#3");
      assert.deepEqual(Array.from(shelf.books,b=>b.slot),[slot,slot+"#2",other.slot,slot+"#3"]);
    }
  }
});

test("refreshing other nested paths does not ask about unrelated namesakes",async()=>{
  const {shelf,state,inFolder}=fixture(),name="函数.qdb";
  const entries=["高一","高二"].map((part,i)=>({...indexed(i+1,row(1,"A"+i)),slot:part+"/"+name,parts:[part],fileName:name}));
  await shelf.mount(entries);
  state.banks.set(4,[row(4,"D")]);state.banks.set(5,[row(5,"E")]);
  const result=await shelf.load(entries.map((b,i)=>inFolder(file(name,i+4),b.parts)),()=>{},
    {remember:true,resolveLocation:async()=>assert.fail("no copies in either folder")});
  assert.equal(result.loaded.length,2);assert.equal(state.prompts.length,2);
  assert.deepEqual(Array.from(shelf.books,b=>b.slot),entries.map(b=>b.slot));
});

test("a temporarily open edition cannot hide its identical saved namesake",async()=>{
  const {shelf,state,inFolder}=fixture(),name="函数.qdb",slot="专题/"+name;
  const first={...indexed(1,row(1,"A")),slot,fileName:name,parts:["专题"],label:"函数 · 专题"};
  const copy={...first,slot:slot+"#2",label:"函数 · 专题（另存 2）"};
  state.banks.set(1,first.rows);
  const [live]=(await shelf.load([inFolder(file(name,1),first.parts)],()=>{},
    {saved:[first,copy],resolveLocation:async()=>first})).loaded;
  const added=await shelf.mount([first,copy]);
  assert.deepEqual(Array.from(added,b=>b.slot),[copy.slot]);
  assert.equal(shelf.books[0],live);assert.equal((await shelf.mount([first,copy])).length,0);
});

test("refresh after a temporary replacement preserves saved siblings in both directions",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  for(const reverse of [false,true]){
    const index=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"])({put:async()=>{}});
    const first={...indexed(1,row(1,"A")),slot:"专题/函数.qdb",fileName:"函数.qdb",parts:["专题"]};
    const copy={...first,hash:indexed(2).hash,slot:first.slot+"#2",rows:[row(1,"B")]};
    const [untouched,target]=reverse?[copy,first]:[first,copy];
    await index.save([first,copy],[first,copy]);
    const temporary={...untouched,hash:indexed(3).hash};
    const updated={...target,hash:untouched.hash,rows:untouched.rows};
    await index.save([updated],[temporary,updated]);
    assert.deepEqual(index.books().map(b=>[b.slot,b.hash]),[[first.slot,untouched.hash],[copy.slot,untouched.hash]]);
  }
});

test("remembering just one numbered copy keeps its sibling, without blocking ordinary moves",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  const index=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"])({put:async()=>{}});
  const first={...indexed(1,row(1,"A")),slot:"专题/函数.qdb",fileName:"函数.qdb",parts:["专题"]};
  const copy={...first,slot:first.slot+"#2",label:"函数 · 专题（另存 2）"};
  await index.save([first],[first]);await index.save([copy],[copy]);
  assert.deepEqual(index.books().map(b=>b.slot),[first.slot,copy.slot]);
  const old=indexed(4,row(1,"x")),moved={...old,slot:"章节/迁移.qdb"};
  await index.save([old],[old]);await index.save([moved],[moved]);
  assert.deepEqual(index.books().map(b=>b.slot),[first.slot,copy.slot,moved.slot]);
});

test("a single file update retains the chosen nested copy even if both versions match",async()=>{
  for (const equal of [false,true]){
    const {state,shelf}=fixture(),name="函数.qdb";
    const a={...indexed(1,row(1,"saved")),slot:"专题/"+name,parts:["专题"],fileName:name};
    const b={...a,slot:a.slot+"#2",label:"函数 · 专题（另存 2）",hash:equal?a.hash:indexed(2).hash};
    const [first,second]=await shelf.mount([a,b]);
    state.banks.set(1,a.rows);
    let asked=0;
    const result=await shelf.load([file(name,1)],()=>{},{remember:true,resolveLocation:async(f,choices)=>{
      asked++;assert.deepEqual([...choices],[first,second]);return second;
    }});
    assert.equal(asked,1);assert.equal(shelf.books[0],first);assert(first.indexOnly);
    assert.equal(result.loaded[0].slot,b.slot);assert.deepEqual([...result.loaded[0].parts],b.parts);
    assert.equal(result.retired.length,0);
  }
});

test("an earlier backup in the same folder must not move the pending chapter or its copy",async()=>{
  for(const cancel of [true,false]){
    const {shelf,state,inFolder}=fixture(),name="函数.qdb";
    const a={...indexed(1,row(1,"a")),slot:"专题/"+name,parts:["专题"],fileName:name};
    const b={...a,slot:a.slot+"#2",label:"函数 · 专题（另存 2）",hash:indexed(2).hash,rows:[row(1,"b")]};
    const [first,second]=await shelf.mount([a,b]);
    state.banks.set(2,b.rows);state.banks.set(3,[row(3,"c")]);
    let asked=0;
    const files=[inFolder(file("01备份.qdb",2),a.parts),inFolder(file(name,3),a.parts)];
    const result=await shelf.load(files,()=>{},{remember:true,resolveLocation:async(f,choices)=>{
      asked++;assert.equal(f,files[1]);assert.deepEqual([...choices],[first,second]);
      return cancel?false:second;
    }});
    assert.equal(asked,1);assert.equal(result.retired.length,0);
    assert.equal(shelf.books[0],first);assert.equal(shelf.books[1].slot,b.slot);
    assert.equal(shelf.books[1].rows[0].revision,cancel?"b":"c");
    assert.equal(shelf.books[2].slot,"专题/01备份.qdb");
  }
});

test("same contents reached under a different root do not retire previously numbered copies",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  const index=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"])({put:async()=>{}});
  const a={...indexed(1,row(1,"A")),slot:"专题/函数.qdb",fileName:"函数.qdb",parts:["专题"]};
  const b={...a,slot:a.slot+"#2"},other={...a,slot:"高一/"+a.slot,parts:["高一","专题"]};
  await index.save([a,b],[a,b]);
  await index.save([other],[other]);
  assert.deepEqual(index.books().map(book=>book.slot),[a.slot,b.slot,other.slot]);
});

test("a pending ordinary chapter is not relocated by a backup; transient duplicates still collapse",async()=>{
  const {shelf,state,load,remember}=fixture(),name="函数.qdb";
  state.banks.set(1,[row(1,"A")]);state.banks.set(2,[row(1,"B")]);
  const [first]=await shelf.mount([{...indexed(1,row(1,"A")),slot:name,fileName:name}]);
  const result=await remember(file("01备份.qdb",1),file(name,2));
  assert.equal(result.retired.length,0);assert.equal(state.prompts.length,1);
  assert.equal(first.slot,name);
  assert.deepEqual(Array.from(shelf.books,b=>[b.slot,b.rows[0].revision]),[[name,"B"],["01备份.qdb","A"]]);
  await shelf.reset();
  const ordinary=await load(file("甲.qdb",1),file("乙.qdb",1));
  assert.equal(ordinary.loaded.length,1);
});

test("explicitly adding a third physical path keeps all unmounted same-content indexes",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  const index=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"])({put:async()=>{}});
  const {shelf,state,inFolder}=fixture(),name="函数.qdb";
  const a={...indexed(1,row(1,"A")),fileName:name,slot:"专题/函数.qdb",parts:["专题"]};
  const entries=[a,{...a,slot:a.slot+"#2"},{...a,slot:"高一/专题/函数.qdb",parts:["高一","专题"]}];
  await index.save(entries,entries);
  state.banks.set(1,a.rows);
  let choices=0;
  const result=await shelf.load([inFolder(file(name,1),["高二","专题"])],()=>{},
    {saved:index.books(),resolveLocation:async()=>{choices++;return null}});
  assert.equal(choices,1);
  await index.save(result.loaded,shelf.books);
  assert.deepEqual(index.books().map(b=>b.slot),[...entries.map(b=>b.slot),"高二/专题/函数.qdb"]);
});

test("one file matching two non-numbered chapters must not claim the first by its hash",async()=>{
  const {shelf}=fixture(),name="函数.qdb";
  const items=["高一","高二"].map(part=>({...indexed(1,row(1,"A")),fileName:name,slot:part+"/"+name,parts:[part]}));
  const [a,b]=await shelf.mount(items);
  let calls=0;
  const result=await shelf.load([file(name,1)],()=>{},{remember:true,resolveLocation:async(f,choices)=>{
    calls++;assert.deepEqual([...choices],[a,b]);return b;
  }});
  assert.equal(calls,1);
  assert.equal(result.loaded[0],b);assert.equal(b.slot,items[1].slot);
  assert(a.indexOnly);assert.equal(a.slot,items[0].slot);assert.equal(result.retired.length,0);
});

test("saving a temporary backup after cancel never removes the chapter declined in that batch",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  const index=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"])({put:async()=>{}});
  const {shelf,state}=fixture(),name="函数.qdb";
  const original={...indexed(1,row(1,"A")),slot:name,fileName:name};
  await index.save([original],[original]);
  state.banks.set(1,original.rows);state.banks.set(2,[row(2,"B")]);
  const result=await shelf.load([file("01备份.qdb",1),file(name,2)],()=>{},
    {saved:index.books(),resolveLocation:async()=>false});
  assert.equal(result.loaded.length,1);assert.match(result.reports[0],/已取消更新/);
  await index.save(result.loaded,shelf.books);
  assert.deepEqual(index.books().map(b=>b.slot),[name,"01备份.qdb"]);
});

test("a third filename with two matching sources is never a proven move",async()=>{
  const {shelf,state,remember}=fixture();
  const a=indexed(1,row(1,"a")),b={...a,fileName:"乙.qdb",slot:"乙.qdb"};
  const [first,second]=await shelf.mount([a,b]);
  state.banks.set(1,a.rows);
  const result=await remember(file("丙.qdb",1));
  assert.deepEqual(Array.from(shelf.books,x=>x.slot),[a.slot,b.slot,"丙.qdb"]);
  assert(first.indexOnly&&second.indexOnly);assert.equal(result.retired.length,0);
});

for (const root of [true,false]) test("an explicit file choice "+(root?"never overwrites another saved root":"updates an unmounted folder without adding a root copy"),async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  const index=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"])({put:async()=>{}});
  const {shelf,state,inFolder}=fixture(),name="函数.qdb";
  const a={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
  const b={...a,slot:root?name:"高二/"+name,parts:root?[]:["高二"]};
  const oldFolder={kind:"directory",name:"旧册"},newFile={kind:"file",name};
  index.rememberLocation([b],oldFolder,new Map([[b,inFolder(file(name,1),b.parts)]]));
  await index.save([a,b],[a,b]);
  state.banks.set(1,a.rows);state.banks.set(2,[row(1,"B")]);
  await shelf.load([inFolder(file(name,1),a.parts)],()=>{},{saved:index.books(),resolveLocation:async(f,choices)=>choices[0]});
  assert.equal((await shelf.mount(index.books())).length,0);
  const target=root?a:b;
  const result=await shelf.load([file(name,2)],()=>{},{remember:true,saved:index.books(),resolveLocation:async(f,choices)=>{
    assert.equal(choices.length,2);return choices.find(book=>book.slot===target.slot);
  }});
  index.rememberLocation(result.loaded,newFile,result.picked);
  await index.save(result.loaded,shelf.books,result.retired);
  assert.deepEqual(index.books().map(book=>book.slot),[a.slot,b.slot]);
  assert.equal(index.books().find(book=>book.slot===target.slot).rows[0].revision,"B");
  assert.equal(index.folderFor(result.loaded[0]),newFile);
  if (root) assert.equal(index.folderFor(b),oldFolder);
});

for (const remember of [true,false]) test("cancel after switching folder depth protects the source on "+(remember?"immediate save":"remember this page"),async()=>{
  for (const reverse of [false,true]) {
    const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
    const index=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"])({put:async()=>{}});
    const {shelf,state}=fixture(),name="函数.qdb";
    const a={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
    await index.save([a],[a]);if(remember) await shelf.mount(index.books());
    state.banks.set(1,a.rows);state.banks.set(2,[row(1,"B")]);
    const files=[file("01备份.qdb",1),file(name,2)];
    let choices=0;
    const result=await shelf.load(reverse?files.reverse():files,()=>{},{remember,saved:index.books(),
      resolveLocation:async(f,books)=>{choices++;assert.equal(books[0].slot,a.slot);return false;}});
    await index.save(result.loaded,shelf.books,result.retired);
    assert.deepEqual(index.books().map(book=>book.slot),[a.slot,"01备份.qdb"]);
    assert.equal(choices,1);assert.equal(result.retired.length,0);
    assert.equal(index.books()[0].hash,a.hash);
  }
});

test("a temporary renamed copy does not divert an update away from the selected saved folder",async()=>{
  const {shelf,state}=fixture(),name="函数.qdb";
  const a={...indexed(1,row(1,"A")),slot:"高二/"+name,fileName:name,parts:["高二"]};
  state.banks.set(1,a.rows);state.banks.set(2,[row(1,"B")]);
  await shelf.load([file("改名.qdb",1)],()=>{},{saved:[a]});
  assert.equal((await shelf.mount([a])).length,0);
  const result=await shelf.load([file(name,2)],()=>{},{remember:true,saved:[a],resolveLocation:async()=>a});
  assert.equal(result.loaded[0].slot,a.slot);assert.equal(result.loaded[0].rows[0].revision,"B");
  assert.deepEqual(Array.from(shelf.books,b=>b.slot),["改名.qdb",a.slot]);
});

test("a single chapter can still move without changing its name",async()=>{
  const {shelf,state,inFolder}=fixture(),name="函数.qdb";
  const a={...indexed(1,row(1,"A")),slot:"高二/"+name,fileName:name,parts:["高二"]};
  const [old]=await shelf.mount([a]);state.banks.set(1,a.rows);
  const result=await shelf.load([inFolder(file(name,1),["新册"])],()=>{},{remember:true,saved:[a],
    resolveLocation:async()=>assert.fail("only one source")});
  assert.equal(result.remembered[0],old);assert.equal(old.slot,"新册/"+name);
  assert.deepEqual([...result.retired],[a.slot]);assert.equal(shelf.books.length,1);
});

for(const remember of [true,false]) test("a backup already on the page cannot replace a cancelled chapter on "+(remember?"direct":"deferred")+" save",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  const index=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"])({put:async()=>{}});
  const {shelf,state}=fixture(),name="函数.qdb",backup="01备份.qdb";
  const a={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
  await index.save([a],[a]);state.banks.set(1,a.rows);state.banks.set(2,[row(1,"B")]);
  const [opened]=(await shelf.load([file(backup,1)],()=>{},{saved:index.books()})).loaded;
  if(remember) assert.equal((await shelf.mount(index.books())).length,0);
  const result=await shelf.load([file(backup,1),file(name,2)],()=>{},
    {remember,saved:index.books(),resolveLocation:async()=>false});
  assert(result.reports.some(msg=>msg.includes("取消更新")));
  assert.equal(result.retired.length,0);
  await index.save(remember?[...result.loaded,...result.remembered]:[opened],shelf.books,result.retired);
  assert.deepEqual(index.books().map(b=>b.slot),[a.slot,backup]);
  assert.equal(index.books()[0].hash,a.hash);
});

test("an incompatible new selection cannot fall back to the saved directory even with identical contents",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  const make=vm.compileFunction(library+"\n"+source+"\nreturn {index:makePersonalIndex(store),inFolder}",["store"]);
  const name="函数.qdb",dir={kind:"directory",getDirectoryHandle:()=>assert.fail("must not read the old folder")};
  for (const replacement of [{kind:"directory"},null,new Map()]) {
    let data;
    const store={get:async()=>data,put:async(k,v)=>{data=v}};
    const {index,inFolder}=make(store);
    const a={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
    index.rememberLocation([a],dir,new Map([[a,inFolder(file(name,1),a.parts)]]));
    await index.save([a],[a]);
    const [book]=index.books();assert.equal(index.folderFor(book),dir);
    index.rememberLocation([book],replacement,new Map([[book,file(name,1)]]));
    assert.equal(index.folderFor(book),null);
    assert.equal(index.folderFor(index.books()[0]),dir);
    await index.save([book],[book]);
    const reopened=make(store).index;
    const [saved]=await reopened.restore();assert.equal(reopened.folderFor(saved),null);
    await assert.rejects(reopened.source(saved),/重新选择/);
  }
});

test("a later namesake in one folder cannot reclaim a chapter already moved by this batch",async()=>{
  for (const other of [1,3]) {
    const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
    const index=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"])({put:async()=>{}});
    const {shelf,state}=fixture(),name="函数.qdb";
    const a={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
    await index.save([a],[a]);await shelf.mount(index.books());
    for (const n of [1,2,3]) state.banks.set(n,[row(1,["","A","B","C"][n])]);
    const files=[{...file(name,2),webkitRelativePath:"同批/新版/"+name},
      {...file(name,other),webkitRelativePath:"同批/备份/"+name}];
    let prompts=0;
    const result=await shelf.load(files,()=>{},{remember:true,saved:index.books(),
      resolveLocation:async(f,choices)=>{prompts++;return choices[0];}});
    const dir={kind:"directory"};
    index.rememberLocation(result.loaded,dir,result.picked);
    await index.save(result.loaded,shelf.books,result.retired);
    assert.equal(prompts,1);assert.deepEqual([...result.retired],[a.slot]);
    assert.deepEqual(index.books().map(b=>b.slot).sort(),["新版/"+name,"备份/"+name].sort());
    assert(index.books().every(book=>index.folderFor(book)===dir));
  }
});

test("cancelling just the chapter protects an earlier temporary backup on remember this page",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  const index=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"])({put:async()=>{}});
  const {shelf,state}=fixture(),name="函数.qdb";
  const a={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
  await index.save([a],[a]);state.banks.set(1,a.rows);
  const result=await shelf.load([file("只有备份.qdb",1)],()=>{},{saved:index.books()});
  const update=await shelf.load([file(name,2)],()=>{},{saved:index.books(),resolveLocation:async()=>false});
  assert.equal(update.loaded.length,0);assert.match(update.reports[0],/已取消更新/);
  await index.save(result.loaded,shelf.books);
  assert.deepEqual(index.books().map(b=>b.slot),[a.slot,"只有备份.qdb"]);
});

test("remembering a temporary backup and an explicitly separate namesake keeps all three locations",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  for(const together of [false,true]){
    let saved;
    const store={get:async()=>saved,put:async(k,v)=>{saved=v}};
    const make=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"]);
    const index=make(store),{shelf,state}=fixture(),name="函数.qdb";
    const a={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
    const dir={kind:"directory",name:"旧册"},input={...file(name,1),webkitRelativePath:"旧册/高一/"+name};
    index.rememberLocation([a],dir,new Map([[a,input]]));await index.save([a],[a]);
    state.banks.set(1,a.rows);state.banks.set(2,[row(1,"B")]);
    const backup=file("01备份.qdb",1),updated=file(name,2);
    const load=files=>shelf.load(files,()=>{},{saved:index.books(),resolveLocation:async()=>null});
    if(together)await load([updated,backup]);
    else{await load([backup]);await load([updated]);}
    await index.save(shelf.books,shelf.books);
    const next=make(store),books=await next.restore();
    assert.deepEqual(books.map(b=>b.slot).sort(),[a.slot,name,backup.name].sort());
    assert.equal(next.folderFor(books.find(b=>b.slot===a.slot)),dir);
  }
});

test("an unchanged known chapter has priority over an unindexed backup in either order",async()=>{
  for(const reverse of [false,true]) for(const part of ["高一","新册"]){
    const {state,shelf,inFolder}=fixture(),name="函数.qdb";
    const a={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
    const [chapter]=await shelf.mount([a]);state.banks.set(1,a.rows);
    const selected=inFolder(file(name,1),[part]),backup=file("01备份.qdb",1);
    const result=await shelf.load(reverse?[selected,backup]:[backup,selected],()=>{},
      {remember:true,saved:[a],resolveLocation:async()=>assert.fail("only one known chapter")});
    assert(!chapter.indexOnly);assert.equal(chapter.slot,part+"/"+name);
    assert.equal(result.picked.get(chapter),selected);assert.equal(shelf.books.length,1);
    assert.deepEqual([...result.retired],part==="高一"?[]:[a.slot]);
  }
});

test("a mixed index save reports only the chapters that have no reusable grant",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  const index=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"])({put:async()=>{}});
  const a=indexed(1,row(1,"A")),b=indexed(2,row(2,"B")),dir={kind:"directory"};
  index.rememberLocation([a,b],dir,new Map([[a,file(a.fileName,1)],[b,file("其他.qdb",2)]]));
  const result=await index.save([a,b],[a,b]);
  assert.equal(result.count,2);assert.equal(result.missingAccess,1);
  assert.equal(index.folderFor(index.books()[0]),dir);assert.equal(index.folderFor(index.books()[1]),null);
});

test("selecting a parent matches only the saved directory's real relative path",async()=>{
  for(const same of [true,false,"unavailable"])for(const reverse of [true,false]){
    const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
    const index=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"])({put:async()=>{}});
    const {state,shelf}=fixture(),name="函数.qdb";
    const a={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
    const child={kind:"directory",requestPermission:()=>assert.fail("no extra permission"),getFileHandle:()=>assert.fail("no extra reads")};
    const parent={kind:"directory",resolve:async handle=>{
      assert.equal(handle,child);
      if(same==="unavailable")throw Error("unavailable");
      return same?["上海"]:null;
    }};
    index.rememberLocation([a],child,new Map([[a,{...file(name,1),webkitRelativePath:"上海/高一/"+name}]]));
    await index.save([a],[a]);await shelf.mount(index.books());
    state.banks.set(1,a.rows);state.banks.set(2,[row(1,"B")]);
    const files=[{...file(name,1),webkitRelativePath:"上级/上海/高一/"+name},{...file(name,2),webkitRelativePath:"上级/上海/高二/"+name}];
    let asks=0;
    const result=await shelf.load(reverse?files.reverse():files,()=>{},{remember:true,saved:index.books(),
      parentPath:b=>index.parentPath(b,parent),resolveLocation:async()=>{asks++;return null;}});
    const selected=[...new Set([...result.loaded,...result.remembered])];
    index.rememberLocation(selected,parent,result.picked);await index.save(selected,shelf.books,result.retired);
    const items=index.books(),prior=items.find(b=>b.slot===a.slot);
    assert.equal(items.length,same===true?2:3);assert.equal(asks===0,same===true);
    if(same!==true)assert.equal(index.folderFor(prior),child);
    for(const part of ["高一","高二"])assert.equal(index.folderFor(items.find(b=>b.slot==="上海/"+part+"/"+name)),parent);
  }
});

test("a previously indexed backup does not prevent re-opening a matching chapter",async()=>{
  const {state,shelf,inFolder}=fixture(),name="函数.qdb";
  const a={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
  const b={...a,fileName:"01备份.qdb",slot:"01备份.qdb",parts:[]};
  state.banks.set(1,a.rows);
  const [chapter,backup]=await shelf.mount([a,b]);
  const selected=inFolder(file(name,1),["新册"]),other=file(b.fileName,1);
  const result=await shelf.load([other,selected],()=>{},
    {remember:true,saved:[a,b],resolveLocation:async()=>assert.fail("unique known chapter")});
  assert.equal(result.picked.get(chapter),selected);assert.equal(result.picked.get(backup),other);
  assert.equal(chapter.slot,"新册/"+name);assert.equal(backup.slot,b.slot);assert.equal(shelf.books.length,2);
});

test("declining final confirmation keeps active backups, basket and both original positions",async()=>{
  const {shelf,state}=fixture(),name="函数.qdb";
  const a={...indexed(1,row(1,"old")),slot:"高一/"+name,fileName:name,parts:["高一"]};
  const other={...a,slot:a.slot+"#2",hash:indexed(3).hash,rows:[row(3,"other")]};
  state.banks.set(1,a.rows);state.banks.set(2,[row(2,"updated")]);
  const [backup]=(await shelf.load([file("01备份.qdb",1)],()=>{},{saved:[a,other]})).loaded;
  assert.equal(backup.keepOtherLocations,undefined);
  const [chosen,sibling]=await shelf.mount([a,other]);assert.equal(chosen.slot,a.slot);
  shelf.selected.set("old",chosen.rows[0]);
  state.accept=false;
  const result=await shelf.load([file(name,2)],()=>{},{remember:true,saved:[a,other],resolveLocation:async(f,choices)=>{
    assert.deepEqual([...choices],[chosen,sibling]);return chosen;
  }});
  assert.equal(state.prompts.length,1);assert.match(state.prompts[0],/换用新文件/);
  assert.equal(backup.keepOtherLocations,true);
  assert.equal(shelf.selected.get("old"),chosen.rows[0]);assert.equal(state.dropped.length,1);
  assert(![backup.id,chosen.id,sibling.id].includes(state.dropped[0]));
  assert.deepEqual([...shelf.books],[backup,chosen,sibling]);
  assert.equal(chosen.rows[0].revision,"old");assert.equal(sibling.rows[0].revision,"other");
  assert.equal(result.retired.length+result.loaded.length+result.remembered.length,0);
  assert.match(result.reports[0],/保留原先打开的版本/);
});

test("a verified parent path wins over a copy occupying the former relative path",async()=>{
  const {shelf,state,inFolder}=fixture(),name="函数.qdb";
  const a={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
  const [chapter]=await shelf.mount([a]);state.banks.set(1,a.rows);
  const original=inFolder(file(name,1),["上海","高一"]),other=inFolder(file(name,1),a.parts);
  const result=await shelf.load([other,original],()=>{},{remember:true,saved:[a],
    parentPath:async()=>"上海/"+a.slot,resolveLocation:async()=>assert.fail("verified source should go first")});
  assert.equal(chapter.slot,"上海/"+a.slot);assert.equal(result.picked.get(chapter),original);
  assert.deepEqual([...result.retired],[a.slot]);assert.equal(shelf.books.length,1);
});

test("an earlier decision to cancel or add separately protects a later backup until page removal",async()=>{
  for(const choice of [false,null]) {
    const {shelf,state}=fixture(),name="函数.qdb";
    const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
    const index=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"])({put:async()=>{},remove:async()=>{}});
    const a={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
    await index.save([a],[a]);state.banks.set(1,a.rows);state.banks.set(2,[row(2,"B")]);
    const open=f=>shelf.load([f],()=>{},{saved:index.books(),resolveLocation:async()=>choice});
    await open(file(name,2));await open(file("01备份.qdb",1));
    await index.save(shelf.books,shelf.books);
    assert(index.books().some(b=>b.slot===a.slot&&b.hash===a.hash));
    assert.equal(index.count,choice===null?3:2);
    await shelf.reset();await index.clear();await index.save([a],[a]);
    await open(file("改名.qdb",1));await index.save(shelf.books,shelf.books);
    assert.deepEqual(index.books().map(b=>b.slot),["改名.qdb"]);
  }
});

test("a mixed handout selection does not change which of two equal chapters is kept",async()=>{
  for (const reverse of [false,true]) {
    const {shelf,state,inFolder}=fixture(),name="函数.qdb";
    const a={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
    const [chapter]=await shelf.mount([a]);state.banks.set(1,a.rows);state.rows=[row(3,"lesson")];
    const selected=inFolder(file(name,1),["新册"]),backup=file("01备份.qdb",1),lesson=file("讲义.wsd",4);
    const files=[backup,lesson,selected];
    const result=await shelf.load(reverse?files.reverse():files,()=>{},
      {remember:true,saved:[a],resolveLocation:async()=>assert.fail("only one chapter")});
    assert.equal(result.picked.get(chapter),selected);
    assert.deepEqual(Array.from(shelf.books,b=>b.slot),["新册/"+name,lesson.name]);
    assert.equal(state.calls.filter(r=>r[0]==="inspect-wsd").length,1);
  }
});

test("a copy at the old slot cannot silently claim it after declining or separating the real chapter",async()=>{
  for(const answer of [null,false])for(const taken of [false,true]){
    const {shelf,state,inFolder}=fixture(),name="函数.qdb";
    const a={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
    const other={...a,slot:"上海/"+a.slot,parts:["上海","高一"],hash:indexed(2).hash,rows:[row(2,"B")]};
    const entries=taken?[a,other]:[a];
    const [chapter]=await shelf.mount(entries);state.banks.set(1,a.rows);state.banks.set(2,other.rows);
    const original=inFolder(file(name,2),other.parts),copy=inFolder(file(name,1),a.parts);
    let asked=false;
    const result=await shelf.load([copy,original],()=>{},{remember:true,saved:entries,
      parentPath:async b=>b.slot===a.slot?other.slot:null,resolveLocation:async(f,choices)=>{
        if(f===copy){asked=true;assert(choices.includes(chapter));return false;}
        return answer;
      }});
    assert(asked);assert(chapter.indexOnly);assert.equal(chapter.slot,a.slot);
    assert(!result.picked?.has(chapter));assert.equal(result.retired.length,0);
  }
});

test("immediate saving of a later backup also respects an earlier cancellation",async()=>{
  const {shelf,state}=fixture(),name="函数.qdb";
  const a={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
  state.banks.set(1,a.rows);
  await shelf.load([file(name,2)],()=>{},{saved:[a],resolveLocation:async()=>false});
  const [old]=await shelf.mount([a]);
  const result=await shelf.load([file("01备份.qdb",1)],()=>{},{saved:[a],remember:true});
  assert(old.indexOnly);assert.equal(old.slot,a.slot);assert.equal(result.retired.length,0);
  assert.equal(result.loaded[0].slot,"01备份.qdb");
});

test("an unresolved or renamed parent path is a candidate, not proof of an automatic replacement",async()=>{
  for(const conflict of [true,false]){
    const {state,shelf,inFolder}=fixture(),name="函数.qdb";
    const first={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
    const second={...first,slot:name,parts:[]};
    const files=conflict?[first,second]:[first],prior=await shelf.mount(files);
    const parts=["上海",conflict?"高一":"高一上"],selected=inFolder(file(name,2),parts);
    state.banks.set(2,[row(1,"B")]);
    let prompts=0;
    const result=await shelf.load([selected],()=>{},{remember:true,saved:files,
      parentPath:async()=>"上海/高一/"+name,resolveLocation:async(f,choices)=>{
        prompts++;assert.deepEqual([...choices],[...prior]);return false;
      }});
    assert.equal(prompts,1);assert.equal(result.loaded.length,0);assert.equal(result.retired.length,0);
    assert.deepEqual([...shelf.books],[...prior]);
  }
});

test("matching the relative path in a different root cannot silently redirect the original",async()=>{
  for(const reverse of [false,true]){
    const {shelf,state,inFolder}=fixture(),name="函数.qdb";
    const a={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
    const [chapter]=await shelf.mount([a]);state.banks.set(1,a.rows);
    const original=inFolder(file(name,1),["上海","高一"]),other=inFolder(file(name,1),a.parts);
    const asked=[];
    const result=await shelf.load(reverse?[other,original]:[original,other],()=>{},{remember:true,saved:[a],
      parentPath:async()=>null,resolveLocation:async(f,choices)=>{asked.push(f);assert(choices.includes(chapter));return false;}});
    assert(asked.includes(other));assert(chapter.indexOnly);assert.equal(chapter.slot,a.slot);
    assert.equal(result.loaded.length+result.remembered.length+result.retired.length,0);
  }
});

test("ordinary input can update a group by choice but never implicitly move its slot",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  for (const mode of ["choose","decline","separate","renamed"]) {
    const index=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"])({put:async()=>{}});
    const {shelf,state}=fixture(),name="函数.qdb";
    const a={...indexed(1,row(1,"A")),slot:"group:春季/高一/"+name,fileName:name,parts:["春季","高一"]};
    await index.save([a],[a]);const [group]=await shelf.mount(index.books());
    state.banks.set(1,a.rows);state.rows=[row(3,"WSD")];
    const files=[file(mode==="renamed"?"其他.qdb":name,1),file("讲义.wsd",4)];
    let asked=0;
    const result=await shelf.load(files,()=>{},{remember:true,saved:index.books(),resolveLocation:async(f,choices)=>{
      asked++;assert.deepEqual([...choices],[group]);
      return mode==="choose"?group:mode==="decline"?false:null;
    }});
    await index.save([...result.loaded,...result.remembered],shelf.books,result.retired);
    assert.equal(asked,mode==="renamed"?0:1);assert.equal(result.retired.length,0);
    assert.equal(group.slot,a.slot);assert(index.books().some(b=>b.slot===a.slot));
    assert.equal(index.count,["separate","renamed"].includes(mode)?2:1);
  }
});

test("only a proven same-root refresh can use exact paths without another choice",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  const index=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"])({put:async()=>{}});
  const {shelf,state}=fixture(),name="函数.qdb";
  const entries=["高一","高二"].map((part,i)=>({...indexed(i+1,row(1,part)),slot:part+"/"+name,parts:[part],fileName:name}));
  const files=entries.map((b,i)=>({...file(name,i+1),webkitRelativePath:"上海/"+b.slot}));
  const root={kind:"directory",resolve:async dir=>{assert.equal(dir,root);return [];}};
  index.rememberLocation(entries,root,new Map(entries.map((b,i)=>[b,files[i]])));
  await index.save(entries,entries);
  const books=await shelf.mount(index.books());
  assert.equal(await index.parentPath(books[0],root),"");
  assert.equal(await index.parentPath(books[0],{kind:"directory",resolve:async()=>null}),null);
  assert.equal(await index.parentPath(books[0],{kind:"directory",resolve:async()=>{throw Error("unsupported");}}),null);
  const result=await shelf.load(files,()=>{},{remember:true,saved:index.books(),
    parentPath:b=>index.parentPath(b,root),resolveLocation:async()=>assert.fail("verified exact refresh")});
  assert.equal(result.loaded.length,2);assert.equal(result.retired.length,0);assert.equal(state.prompts.length,0);
});

test("neither a grouped import nor an ordinary import can retire an inactive index in another collection",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  const make=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"]);
  const ordinary=indexed(1,row(1,"same"));
  const grouped=alias=>({...ordinary,parts:[alias],slot:"group:"+alias+"/"+ordinary.slot});
  for(const [a,b] of [[ordinary,grouped("高一")],[grouped("高一"),ordinary],[grouped("高一"),grouped("高二")]]){
    const index=make({put:async()=>{}});
    await index.save([a],[a]);await index.save([b],[b]);
    assert.deepEqual(index.books().map(x=>x.slot),[a.slot,b.slot]);
  }
});

test("a missing original never makes a same-content backup a proven match",async()=>{
  for(const mounted of [false,true]){
    const {shelf,inFolder}=fixture(),name="函数.qdb";
    const a={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
    if(mounted)await shelf.mount([a]);
    let asked=0;
    const result=await shelf.load([inFolder(file(name,1),["上海","备份"])],()=>{},{remember:true,saved:[a],
      parentPath:async()=>"上海/"+a.slot,resolveLocation:async(f,choices)=>{
        asked++;assert.equal(choices.length,1);assert.equal(choices[0].slot,a.slot);return false;
      }});
    assert.equal(asked,1);assert.equal(result.loaded.length+result.retired.length+result.remembered.length,0);
  }
});

test("the physical chapter and a different saved root at the new path are both offered",async()=>{
  for(const action of ["cancel","chapter","separate"]){
    const {shelf,state,inFolder}=fixture(),name="函数.qdb";
    const a={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
    const b={...indexed(2,row(1,"B")),slot:"上海/"+a.slot,fileName:name,parts:["上海","高一"]};
    const [chapter,copy]=await shelf.mount([a,b]);state.banks.set(2,b.rows);
    let asked=0;
    const f=inFolder(file(name,2),b.parts);
    const result=await shelf.load([f],()=>{},{remember:true,saved:[a,b],parentPath:async book=>book.slot===a.slot?b.slot:null,
      resolveLocation:async(f,choices)=>{
        asked++;assert.deepEqual(new Set(choices),new Set([chapter,copy]));
        return action==="cancel"?false:action==="chapter"?chapter:null;
      }});
    assert.equal(asked,1);assert.equal(shelf.books[1],copy);assert(copy.indexOnly);
    assert.equal(result.retired.length,0);assert(!result.picked?.has(copy));
    if(action==="cancel")assert.equal(result.loaded.length,0);
    else assert.equal(result.loaded[0].slot,action==="chapter"?a.slot:b.slot+"#2");
  }
});

test("opening the same chapter temporarily unlocks a unique matching group without moving it",async()=>{
  const {shelf}=fixture(),name="函数.qdb";
  const a={...indexed(1,row(1,"A")),slot:"group:春季/高一/"+name,fileName:name,parts:["春季","高一"]};
  const [group]=await shelf.mount([a]);
  const result=await shelf.load([file(name,1)],()=>{},{saved:[a],resolveLocation:async()=>assert.fail("one exact revision")});
  assert.equal(shelf.books.length,1);assert.equal(result.loaded[0],group);assert(!group.indexOnly);
  assert.equal(group.slot,a.slot);assert.equal(result.retired.length,0);
});

test("temporary folder loading does not offer a different pending chapter as a namesake",async()=>{
  const {shelf,state,inFolder}=fixture(),name="函数.qdb";
  const a={...indexed(1,row(1,"A")),slot:"高一/"+name,fileName:name,parts:["高一"]};
  await shelf.mount([a]);state.banks.set(1,a.rows);state.banks.set(2,[row(2,"B")]);
  const files=[inFolder(file(name,2),["高二"]),inFolder(file(name,1),a.parts)];
  let prompts=0;
  const result=await shelf.load(files,()=>{},{saved:[a],parentPath:async()=>assert.fail("temporary selection"),
    resolveLocation:async()=>{prompts++;return false;}});
  assert.equal(prompts,0);assert.equal(result.retired.length,0);
  assert.deepEqual(Array.from(shelf.books,b=>b.slot),[a.slot,"高二/"+name]);
});

test("a second matching source prevents automatic cross-group unlock",async()=>{
  const {shelf,state}=fixture(),name="函数.qdb";
  const a={...indexed(1,row(1,"A")),slot:"group:春季/高一/"+name,fileName:name,parts:["春季","高一"]};
  const b={...a,slot:"group:秋季/备份.qdb",fileName:"备份.qdb",parts:["秋季"]};
  const [spring,fall]=await shelf.mount([a,b]);state.banks.set(1,a.rows);
  await shelf.load([file(name,1)],()=>{},{saved:[a,b],resolveLocation:async()=>false});
  assert(spring.indexOnly&&fall.indexOnly);
  assert.equal(spring.slot,a.slot);assert.equal(fall.slot,b.slot);
});

test("a temporary selection cannot hide the saved source during directory comparison or restore its read grant",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  const make=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"]);
  for (const canClone of [true,false]) for (const changed of [true,false]) {
    const name="函数.qdb",a={...indexed(1,row(1,"A")),fileName:name,slot:"高一/"+name,parts:["高一"]};
    const old={kind:"directory",name:"上海",getDirectoryHandle:()=>assert.fail("do not read the old directory"),
      requestPermission:()=>assert.fail("do not request permission")};
    const index=make({put:async(k,v)=>{if(!canClone&&v.books.some(b=>b.folder))throw Error("session only");}});
    index.rememberLocation([a],old,new Map([[a,{...file(name,1),webkitRelativePath:"上海/高一/"+name}]]));
    await index.save([a],[a]);
    const temporary={...a,hash:changed?indexed(2).hash:a.hash};
    index.rememberLocation([temporary],null,new Map([[temporary,file(name,changed?2:1)]]));
    let calls=0;
    const root={kind:"directory",resolve:async dir=>{assert.equal(dir,old);calls++;return ["上海"];}};
    assert.equal(await index.parentPath(temporary,root),"上海/"+a.slot);assert.equal(calls,1);
    assert.equal(index.folderFor(temporary),null);await assert.rejects(index.source(temporary),/重新选择/);
    const result=await index.save([temporary],[temporary]);assert.equal(result.missingAccess,1);
    assert.equal(await index.parentPath(temporary,root),null);
    assert.equal(index.folderFor(index.books()[0]),null);
  }
});

test("a temporary handle for the same slot is not evidence about the saved root",async()=>{
  const source=fs.readFileSync(path.join(__dirname,"..","personal_index.js"),"utf8");
  const index=vm.compileFunction(library+"\n"+source+"\nreturn makePersonalIndex(store)",["store"])({put:async()=>{}});
  const a=indexed(1,row(1,"A")),temp={...a},old={kind:"directory"},other={kind:"directory"};
  const fileA=file(a.fileName,1);
  index.rememberLocation([a],old,new Map([[a,fileA]]));await index.save([a],[a]);
  index.rememberLocation([temp],other,new Map([[temp,fileA]]));
  const root={kind:"directory",resolve:async dir=>dir===old?["上海"]:[]};
  assert.equal(await index.parentPath(temp,root),"上海/"+a.fileName);
  assert.equal(index.folderFor(temp),other);assert.equal(index.folderFor(index.books()[0]),old);
  await index.save([temp],[temp]);assert.equal(await index.parentPath(temp,root),"");
});
