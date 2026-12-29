"use strict";
const assert=require("node:assert/strict"),{test}=require("node:test");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const {webcrypto:crypto}=require("node:crypto");
const code=["sources.js","library.js","lesson_prep.js"].map(n=>fs.readFileSync(path.join(__dirname,"..",n),"utf8")).join("\n");
const api=vm.runInNewContext(code+"\n({makeListHistory,makeReplacements,makeBackupReceipt,backup,parseLibrary,Sources})",{crypto,TextEncoder});
const row=n=>({revision:n.toString(16).padStart(64,"0"),origin:"o"+n,id:String(n),book:"练习"});
const questions=n=>Array.from({length:n},(_,i)=>row(i+1));
const basket=rows=>new Map(rows.map(r=>[r.revision,r]));
const numbers=selected=>Array.from(selected.values(),r=>+r.id);
const makeLists=()=>new Map([["周一",[row(1),row(3),row(5)]],["周五",[row(5),row(4),row(1)]]]);

test("a union of old lists matches full revisions, not the chapter or printed number",()=>{
  const history=api.makeListHistory(),lists=makeLists();
  history.sync(lists);assert.deepEqual([...history.names(row(1))],["周一","周五"]);
  history.select("周一",true);history.select("周五",true);
  assert.deepEqual(questions(6).filter(history.excludes).map(r=>r.id),["1","3","4","5"]);
  assert(history.excludes({...row(1),id:"99",book:"另册",origin:"source2"}));
  const changed={...row(2),origin:row(1).origin,id:"1"};
  assert(history.changed(changed));assert(!history.excludes(changed));
  assert(!history.changed({...changed,origin:""}));
  assert(!history.changed(row(1)));
  history.clear();assert(!history.changed(changed));assert(!history.excludes(row(3)));
  assert.equal(history.names(row(5)).length,2);
});
test("editing a checked list updates exclusions, deletion and switching libraries clear stale choices",()=>{
  const h=api.makeListHistory(),lists=makeLists();
  h.sync(lists);h.select("周一",true);
  lists.set("周一",[row(2)]);h.sync(lists,true);
  assert(!h.excludes(row(1)));assert(h.excludes(row(2)));
  lists.delete("周一");h.sync(lists,true);assert.equal(h.selected.size,0);
  h.select("周五",true);h.sync(new Map(lists),true);assert(h.excludes(row(1)));
  h.sync(new Map([["周五",[row(1)]]]));assert(!h.excludes(row(1)));
  assert.deepEqual([...h.names(row(5))],[]);
});
test("keep four positions and replace six, then undo each in reverse without editing the source list",()=>{
  const saved=questions(10),items=basket(saved),changes=api.makeReplacements(items);
  const version=new Map(items);
  for (const i of [1,3,4,6,8,10]) {
    assert(changes.begin(saved[i-1]));assert.equal(changes.position,i);
    assert(changes.replace(row(10+i)));assert.equal(items.size,10);assert(!changes.target);
  }
  assert.deepEqual(numbers(items),[11,2,13,14,5,16,7,18,9,20]);
  for (const i of [10,8,6,4,3,1]) {
    assert.equal(changes.last.before.id,String(i));assert(changes.undo());
    assert.equal([...items.values()][i-1],saved[i-1]);
  }
  assert(!changes.undo());assert.deepEqual(items,version);
});
test("replacing twice at the same position, cancelling, and trying a duplicate preserve order",()=>{
  const rows=questions(4),items=basket(rows),c=api.makeReplacements(items);
  assert(!c.begin(row(1)));assert(c.begin(rows[2]));
  assert(!c.replace({...rows[0],id:"99"}));assert.equal(c.position,3);
  c.cancel();assert(!c.replace(row(5)));assert.deepEqual(numbers(items),[1,2,3,4]);
  assert(c.begin(rows[2]));const next=row(5);assert(c.replace(next));
  assert(c.begin(next));assert(!c.undo());assert(c.replace(row(6)));
  assert(c.undo());assert.deepEqual(numbers(items),[1,2,5,4]);
  assert(c.undo());assert.deepEqual(numbers(items),[1,2,3,4]);
});
test("replacing one entry in a full basket does not require a free slot",()=>{
  const rows=questions(300),items=basket(rows),c=api.makeReplacements(items);
  assert(c.begin(rows.at(-1)));assert(c.replace(row(301)));
  assert.equal(items.size,300);assert.equal(numbers(items).at(-1),301);
  c.reset();assert(!c.undo());assert.equal(items.size,300);
});
test("opening a cold chapter keeps undo, replacing or removing a referenced chapter invalidates it",()=>{
  const rows=questions(5),items=basket(rows.slice(0,3)),c=api.makeReplacements(items);
  rows[1].indexOnly=true;c.begin(rows[1]);rows[1].indexOnly=false;c.reconcile(rows);
  assert.equal(c.position,2);c.replace(rows[3]);c.reconcile(rows);
  assert(c.undo());c.begin(rows[1]);c.replace(rows[3]);
  c.reconcile(rows.filter(r=>r!==rows[1]));assert(!c.undo());
  assert.deepEqual(numbers(items),[1,4,3]);
  c.begin(rows[3]);c.reconcile([row(4)]);assert(!c.target);
});

test("only an export records a timestamp and digest, never the personal JSON",async()=>{
  const stored=new Map(),states=[];
  const store={get:key=>stored.get(key),put:(key,value)=>stored.set(key,value)};
  const create=()=>api.makeBackupReceipt(store,s=>states.push(s));
  let receipt=create(),text="teacher text";
  await receipt.restore();await receipt.refresh(()=>text);assert(!states.at(-1).time);
  await receipt.issued(text,()=>text);assert.equal(states.at(-1).changed,false);
  const exported=stored.get("manual-backup");
  assert.deepEqual(Object.keys(exported).sort(),["digest","time"]);
  assert.equal(exported.digest.length,64);assert(!JSON.stringify(exported).includes(text));
  const when=exported.time;
  receipt=create();await receipt.restore();await receipt.refresh(()=>text+" added");
  assert.equal(states.at(-1).time,when);assert(states.at(-1).changed);
  await receipt.refresh(()=>text);assert.equal(states.at(-1).changed,false);
});
test("a failed receipt write is reported as session only and cannot disable marks",async()=>{
  const states=[],store={get:async()=>{throw Error("unavailable");},put:async()=>{throw Error("full");}};
  const receipt=api.makeBackupReceipt(store,s=>states.push(s));
  await receipt.restore();await receipt.refresh(()=>"not yet");assert(!states.at(-1).time);
  await receipt.issued("one",()=>"two");assert(states.at(-1).sessionOnly&&states.at(-1).changed);
});
test("the actual backup changes for a saved order, a favorite, or a source alone",async()=>{
  const states=[],receipt=api.makeBackupReceipt({put:async()=>{}},s=>states.push(s));
  const marks=new Map(),lists=new Map(),sources=new Map();
  const first=row(1).revision,second=row(2).revision;
  const list=[first,second].map((revision,i)=>({revision,number:String(i+1),origin:"",source:"练习"}));
  lists.set("周五",list);
  const content=()=>api.backup(marks,lists,sources);
  await receipt.issued(content(),content);
  for (const change of [()=>list.reverse(),()=>marks.set(first,{tags:[],star:true,origins:[]}),()=>sources.set(first,{period:"2026年",origins:[]})]) {
    change();await receipt.refresh(content);assert.equal(states.at(-1).changed,true);
    await receipt.issued(content(),content);assert.equal(states.at(-1).changed,false);
  }
  assert(!content().includes("digest"));assert(!content().includes("manual-backup"));
});


test("a source edited in two steps survives reload and duplicate import without a backup warning",async()=>{
  const states=[],receipt=api.makeBackupReceipt({put:async()=>{}},s=>states.push(s));
  const rev=row(1).revision;
  const original=new Map([[rev,{exam:"期中",origins:[row(2).revision],period:"2026年",place:""}]]);
  const content=edits=>api.backup(new Map(),new Map(),edits);
  const file=content(original);
  await receipt.issued(file,()=>content(original));
  const restored=api.parseLibrary(file).corrections;
  assert.equal(restored.get(rev).place,"");
  assert.equal(restored.get(rev).origins[0],row(2).revision);
  await receipt.refresh(()=>content(restored));assert.equal(states.at(-1).changed,false);
  const again=api.Sources.mergeEdits(original,restored);
  assert.equal(again.added,0);assert.equal(again.conflicts,0);
  await receipt.refresh(()=>content(again.map));assert.equal(states.at(-1).changed,false);
  restored.get(rev).exam="期末";
  await receipt.refresh(()=>content(restored));assert.equal(states.at(-1).changed,true);
});
