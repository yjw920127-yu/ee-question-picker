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
  const index=vm.runInNewContext(source+"\nmakePersonalIndex(store)",{store});
  const old=indexed(1,row(1,"B")),temp={...old,hash:indexed(2).hash,rows:[row(1,"C")]};
  const first={kind:"directory",name:"甲"},second={kind:"directory",name:"乙"};
  index.rememberLocation([old],first);
  await index.save([old],[old]);
  assert.equal(saved.books[0].folder,persistHandle?first:null);
  index.rememberLocation([temp],second);
  const [remounted]=index.books();
  assert.equal(index.folderFor(remounted),first);
  assert.equal(index.folderFor(temp),second);
  index.rememberLocation([temp],null);
  assert.equal(index.folderFor(index.books()[0]),first);assert.equal(index.folderFor(temp),null);
  index.rememberLocation([temp],second);await index.save([temp],[temp]);
  assert.equal(index.folderFor(index.books()[0]),second);assert.equal(index.folderFor(remounted),null);
  await index.clear();assert.equal(index.folderFor(temp),null);
});
