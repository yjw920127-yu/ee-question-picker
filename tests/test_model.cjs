"use strict";
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),assert=require("node:assert/strict");
const read=f=>fs.readFileSync(path.join(__dirname,"..",f),"utf8");
const a=vm.runInNewContext(read("library.js")+"\n"+read("assistant.js")+
 "\n({Assistant,parseLibrary,splitTags,mergeMark,blankMark,backup,renameTag,combineLists,rowFrom});",{URL},{timeout:1200});
const ai=a.Assistant;
const toNative=v=>JSON.parse(JSON.stringify(v));
const id="a".repeat(64),other="b".repeat(64);
const words=a.splitTags("椭圆，  较难 , 焦点、单元复习， A，Ａ，a");
assert.deepEqual(toNative(words),["椭圆","较难","焦点","单元复习","A"]);
const marks=new Map([[id,{...a.blankMark(),tags:words,star:true,reviewed:[other]}]]);
const changed=a.renameTag(marks,"单元复习","较难");assert.equal(changed.changed,1);assert.equal(changed.next.get(id).tags.length,4);
const lists=new Map([["第一节",[{revision:id,origin:other,source:"例题",number:"10"}]]]);
const restored=a.parseLibrary(a.backup(marks,lists));assert.deepEqual(toNative(restored.marks.get(id)),toNative(marks.get(id)));
assert.equal(a.combineLists(lists,restored.lists).size,1);
assert.equal(a.combineLists(new Map([["第一节",[]]]),restored.lists).size,2);
assert.throws(()=>a.parseLibrary('{"format":"ee-picker.tags","version":2,"entries":[],"lists":[{}]}'));
const find=ai.prepare("find","椭圆焦点弦",[],[{stem:"do not send"}]);assert.deepEqual(JSON.parse(find[1].content),{request:"椭圆焦点弦"});
const raw=[{revision:id,stem:"题干1",book:"private",answer:"secret",solution:"also-private"},{revision:other,stem:"题干2"}];
const data=JSON.parse(ai.prepare("tag","核心词",["函数"],raw)[1].content);
assert.deepEqual(data.items,[{id:1,stem:"题干1"},{id:2,stem:"题干2"}]);
const good=ai.suggestions('{"items":[{"id":2,"tags":["第二题"]},{"id":1,"tags":["第一题"]}]}',raw);
assert.equal(good[0].tags[0],"第一题");assert.equal(good[0].revision,id);
for (const txt of ['{}','{"items":[{"id":1,"tags":[]}]}','{"items":[{"id":1,"tags":[]},{"id":1,"tags":[]}]}',
 '{"items":[{"id":0,"tags":[]},{"id":2,"tags":[]}]}','{"items":[{"id":1,"tags":["<b>"]},{"id":2,"tags":[]}]}'])
 assert.throws(()=>ai.suggestions(txt,raw));
for (const t of ["http://test.invalid/v1/chat/completions","https://john@example.invalid/chat/completions","https://test.invalid/v1/chat/completions?secret=1","not a url"])
 assert.throws(()=>ai.endpoint(t));
const row=a.rowFrom({id:"1",plain:"过椭圆焦点的弦",directory:"椭圆与双曲线"},{label:"几何",id:1});
const plan=ai.plan('{"groups":[["椭圆"],["弦长","弦"]],"exclude":["双曲线"]}');
assert.equal(ai.score(plan,row,[]).matched.length,2);
assert.equal(ai.score(plan,row,["双曲线"]),null);
console.log("PASS • free tags, lists, strict AI payloads, identifiers, query matching and privacy");
