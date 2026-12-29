"use strict";
const assert=require("node:assert/strict"),{test}=require("node:test");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const code=["library.js","tag_batch.js"].map(n=>fs.readFileSync(path.join(__dirname,"..",n),"utf8")).join("\n");
const {resultTagScope,tagBatchUndo}=vm.compileFunction(code+"\nreturn {resultTagScope,tagBatchUndo};")();
const row=(revision,book="上册")=>({revision,book});
const mark=(...tags)=>({tags,star:false,origins:["来源"],reviewed:[]});

test("the first occurrence on the current page wins, then other results keep their order",()=>{
  const results=[row("a"),row("b"),row("c"),row("b","下册"),row("d"),row("b","合订本"),row("e"),row("d","下册")];
  const {rows,pageIds,pages}=resultTagScope(Object.freeze(results),1,3);
  assert.equal(pages,3);
  assert.deepEqual([...pageIds],["b","d"]);
  assert.deepEqual([...rows],[results[3],results[4],results[0],results[2],results[6]]);
  assert.equal(rows[0],results[3]);
});
test("a short last page can consist entirely of copies, and empty results have no pages",()=>{
  const results=[row("a"),row("b"),row("c"),row("d"),row("a","下册")];
  const last=resultTagScope(results,2,2);
  assert.equal(last.pages,3);
  assert.deepEqual([...last.pageIds],["a"]);
  assert.deepEqual([...last.rows],[results[4],...results.slice(1,4)]);
  const empty=resultTagScope([],0,8);
  assert.equal(empty.pages,0);assert.equal(empty.pageIds.size,0);assert.equal(empty.rows.length,0);
});
test("only additions count, and undo preserves existing tags, newer edits and review history",()=>{
  const map=new Map([["a",mark("A类","基础")],["b",mark("B类")]]);
  const changes=[[row("a"),mark("A类","基础","周测","导数")],[row("b"),mark("ｂ类")],[row("c"),mark("导数")]];
  const batch=tagBatchUndo(map,changes);
  assert.equal(batch.size,2);assert.deepEqual(map.get("a").tags,["A类","基础"]);
  const later={...mark("A类","基础","周测","导数","讲评"),star:true,origins:["来源","新线索"]};
  map.set("a",later);map.set("c",{...mark("导数"),reviewed:["旧版"]});
  batch.prune(map);
  assert.equal(batch.undo(map),2);
  assert.deepEqual(map.get("a"),{...later,tags:["A类","基础","讲评"]});
  assert.deepEqual(map.get("b"),mark("B类"));
  assert.deepEqual(map.get("c"),{...mark(),reviewed:["旧版"]});
  assert.equal(batch.size,0);assert.equal(batch.undo(map),0);
});
test("pruning one deleted tag or a whole mark protects later manual re-additions",()=>{
  const map=new Map(),batch=tagBatchUndo(map,[[row("a"),mark("A","B")],[row("b"),mark("A")]]);
  map.set("a",mark("A","B"));map.set("b",mark("A"));
  map.set("a",mark("B"));batch.prune(map);assert.equal(batch.size,2);
  map.delete("b");batch.prune(map);
  assert.equal(batch.size,1);
  map.set("a",mark("B","a"));map.set("b",mark("A"));batch.prune(map);
  assert.equal(batch.undo(map),1);
  assert.deepEqual(map.get("a"),mark("a"));assert.deepEqual(map.get("b"),mark("A"));
});
test("a no-op batch cannot remove an older tag with a different spelling",()=>{
  const map=new Map([["a",mark("Ａ组","周测")]]);
  const batch=tagBatchUndo(map,[[row("a"),mark("a组","周测")]]);
  assert.equal(batch.size,0);assert.equal(batch.undo(map),0);
  assert.deepEqual(map.get("a"),mark("Ａ组","周测"));
});
test("undo removes empty entries, keeps later stars and never crosses revisions",()=>{
  const map=new Map(),batch=tagBatchUndo(map,["a","b","c","d"].map(id=>[row(id),mark("试卷A")]));
  map.set("a",mark("试卷A"));map.set("b",{...mark("试卷A"),star:true});
  map.set("c",mark("别的标签"));map.set("d新版",mark("试卷A"));
  assert.equal(batch.undo(map),2);
  assert(!map.has("a"));assert.deepEqual(map.get("b"),{...mark(),star:true});
  assert.deepEqual(map.get("c"),mark("别的标签"));assert.deepEqual(map.get("d新版"),mark("试卷A"));
});
