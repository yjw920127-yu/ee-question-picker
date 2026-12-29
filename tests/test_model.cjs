"use strict";
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),assert=require("node:assert/strict");
const read=f=>fs.readFileSync(path.join(__dirname,"..",f),"utf8");
const a=vm.runInNewContext(read("sources.js")+"\n"+read("library.js")+"\n"+read("assistant.js")+
 "\n({Assistant,parseLibrary,splitTags,mergeMark,blankMark,backup,renameTag,combineLists,resolveList,rowFrom,Sources,matchTerms,formulaReason});",{URL},{timeout:1200});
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

// Use a sparse, self-authored index like one with missing equation text.
const question=(plain,signals=[],heading="")=>a.rowFrom(
  {id:"10",revision:id,origin:other,plain,signals,heading,directory:"单元练习"},
  {label:"例题",id:1});
const pair=question("求下式的值.",["vector","dot"],"（2027届青禾中学期末）");
const arrow=question("求长度.",["vector"]);
const explicit=question("求这两个向量的数量积.",["vector","dot"]);
const query=(r,...terms)=>a.matchTerms(r,[],terms);
assert.equal(query(arrow,"向量").kind,"formula");
assert.equal(query(arrow,"数量积"),null);
assert.equal(query(question("求 3·4 的值."),"点积"),null);
assert.equal(query(pair,"数量积","点积").symbols.length,1);
assert.equal(query(pair,"向量","数量积").symbols.length,2);
assert.equal(query(pair,"向量","焦点"),null);
assert.equal(query(explicit,"向量","数量积").kind,"plain");
assert.equal(query(explicit,"向量","数量积").symbols.length,0);
assert.equal(a.matchTerms(pair,["数量积"],["数量积"]).kind,"tag");
assert.equal(a.matchTerms(pair,["压轴"],["单元","压轴","求","数量积"]).kind,"formula");
for (const [plain,term] of [["a⊥b","垂直"],["a∥b","平行"],["A∩B","交集"],["A∪B","并集"],
  ["A⊆B","子集"],["A=∅","空集"],["sin x","正弦"],["cos x","三角函数"],["ln x","对数"],["sqrt{2}","根式"]])
  assert.equal(query(question(plain),term).kind,"formula",term);

// Source recognition has no dependency on a particular district or school roster.
const s=a.Sources;
for (const [header,period,place,exam] of [
  ["（2024届高三上学期徐汇区一模）","2024届","徐汇区","一模"],
  ["（2023·上海·模拟预测）","2023年","上海","模拟预测"],
  ["（2023上·上海浦东新·高一校考期中）","2023年","上海浦东新","期中"],
  ["（2023下·南京市第一中学·高一上学期期中）","2023年","南京市第一中学","期中"],
  ["（2024上海高考）","2024年","上海","高考"],
  ["（2024年上中期末）","2024年","上中","期末"],
  ["（2024年高一中期中）","2024年","高一中","期中"],
  ["（2024年高考北京卷）","2024年","北京","高考"],
  ["（2024年高考上海卷）","2024年","上海","高考"],
  ["（2023年高考理科数学全国甲卷）","2023年","全国","高考"],
  ["（2024年新高考全国Ⅰ卷）","2024年","全国","新高考"],
  ["（2024·海岚中学·高考一模）","2024年","海岚中学","一模"],
  ["（2024·海岚中学·第1次月考）","2024年","海岚中学","月考"],
  ["（2024年高考全国甲卷）","2024年","全国","高考"],
  ["（2024年新高考Ⅰ卷）","2024年","","新高考"],
  ["（2024年高考数学试卷）","2024年","","高考"],
  ["（2024年高考浙江卷）","2024年","浙江","高考"],
  ["（2024年上海高考模拟卷）","2024年","上海","模拟卷"],
  ["（2024·上海·高考模拟）","","",""],
  ["（2024·高考模拟题）","","",""],
  ["（2024年高考押题卷）","","",""],
  ["（2024年上海高考押题卷）","","",""],
  ["（2024年新高考冲刺卷）","","",""],
  ["（2024年高考调研卷）","","",""],
]) assert.deepEqual(toNative(s.parse(header)),{period,place,exam},header);
const noHeading=question("枫溪区一模的参赛人数为多少？");
noHeading.directory="2027届青禾中学期末";
const region=question("求参数的值.",[],"【2026年枫溪区一模】");
s.identify([noHeading,pair,region]);
assert.deepEqual(toNative(noHeading.inferred),{period:"",place:"",exam:""});
assert.deepEqual(toNative(pair.inferred),{period:"2027届",place:"青禾中学",exam:"期末"});
assert.deepEqual(toNative(region.inferred),{period:"2026年",place:"枫溪区",exam:"一模"});
s.update(pair,new Map());
assert.equal(query(pair,"青禾","2027届","期末").kind,"source");
assert.equal(query(pair,"青禾","期中"),null);
assert.equal(query(pair,"期末","求").kind,"mix");
assert.equal(query(pair,"青禾","数量积").kind,"formula");
const vectorPlan=ai.plan('{"groups":[["数量积","点积"]]}');
const hint=ai.score(vectorPlan,pair,[]),literal=ai.score(vectorPlan,explicit,[]);
assert.equal(hint.matched.length,0);
assert.equal(hint.symbols.length,1);
assert.ok(literal.points>hint.points);
assert.deepEqual(toNative(literal.matched),["数量积"]);
const schoolPlan=ai.plan('{"groups":[["青禾"],["期末"]]}');
assert.deepEqual(toNative(ai.score(schoolPlan,pair,[]).matched),["青禾","期末"]);
assert.equal(ai.score({...schoolPlan,exclude:["2027届"]},pair,[]),null);
assert.deepEqual(JSON.parse(ai.prepare("find","找数量积",[],[pair])[1].content),{request:"找数量积"});

// Back up only changes, including explicit erasure of an inferred field.
const correction=s.changes(pair,{...pair.fields,place:"新禾中学",exam:""},false);
assert.equal(correction.changed,true);
assert.deepEqual(toNative(correction.next),{place:"新禾中学",exam:""});
const edits=new Map([[id,correction.next]]);
const saved=a.backup(marks,lists,edits);
assert.deepEqual(JSON.parse(saved).sourceEdits,[{revision:id,place:"新禾中学",exam:""}]);
const imported=a.parseLibrary(saved);
s.update(pair,imported.corrections);
assert.equal(query(pair,"青禾"),null);
assert.equal(query(pair,"期末"),null);
assert.equal(query(pair,"新禾","2027届").kind,"source");
assert.equal(ai.score(schoolPlan,pair,[]),null);
assert.deepEqual(toNative(s.changes(pair,pair.inferred,false).next),{});
// Origin hashes allow review of an earlier correction, never automatic copying.
const grouped=s.parseEdits([{revision:id,place:"旧校",origins:[other,other]}]);
assert.deepEqual(toNative(s.listEdits(grouped)),[{revision:id,place:"旧校",origins:[other]}]);
assert.throws(()=>s.parseEdits([{revision:id,place:"旧校",origins:["题库名"]}]));
assert.throws(()=>s.parseEdits([{revision:id,origins:[other]}]));
const united=s.mergeEdits(grouped,s.parseEdits([{revision:id,place:"旧校",origins:[id]}]));
assert.equal(united.added,0);assert.equal(united.conflicts,0);
assert.deepEqual(toNative(united.map.get(id)),{place:"旧校",origins:[other,id]});
const shorthand=question("题面",[],"（青禾）");
const evidence=question("题面",[],"（2026届青禾期中）");
const userEdit=new Map([[id,{place:"青禾",origins:[other]}]]);
s.identify([shorthand]);s.update(shorthand,userEdit);
assert.equal(shorthand.inferred.place,"");assert.equal(shorthand.fields.place,"青禾");
s.identify([shorthand,evidence]);s.update(shorthand,userEdit);
assert.equal(shorthand.inferred.place,"青禾");
assert.deepEqual(toNative(shorthand.manual),{place:"青禾"});
assert.deepEqual(toNative(s.changes(shorthand,{...s.blank(),exam:"一模"},true).next),{place:"青禾",exam:"一模"});
assert.deepEqual(toNative(s.changes(shorthand,shorthand.inferred,false,true)),{next:{},changed:true});
const merged=s.mergeEdits(imported.corrections,new Map([[id,{period:"2028届",place:"南禾中学",exam:"期中"}]]));
assert.equal(merged.conflicts,1);
assert.deepEqual(toNative(merged.map.get(id)),{period:"2028届",place:"新禾中学",exam:""});
assert.equal(Object.hasOwn(JSON.parse(a.backup(marks,lists)),"sourceEdits"),false);
assert.equal(restored.corrections.size,0);
const legacy=a.parseLibrary(JSON.stringify({format:"ee-picker.tags",version:1,
  entries:[{revision:id,star:true,tags:["例题"],origins:[other]}]}));
assert.equal(legacy.corrections.size,0);
assert.equal(legacy.lists.size,0);
assert.deepEqual(toNative(legacy.marks.get(id)),{tags:["例题"],star:true,origins:[other],reviewed:[]});

// Neither the file name and number nor an unchanged origin can replace a revision.
const items=imported.lists.get("第一节");
const changedAnswer={...pair,revision:"c".repeat(64)};
const [missing]=a.resolveList(items,new Map([[changedAnswer.revision,[changedAnswer]]]),new Set([other]),new Set(["例题"]));
assert.equal(missing.row,null);
assert.ok(missing.missing);
assert.equal(missing.source,"例题");
assert.equal(missing.number,"10");
const moved={...pair,fileBase:"另册",id:"32"};
const [found]=a.resolveList(items,new Map([[id,[moved]]]),new Set([other]),new Set(["另册"]));
assert.equal(found.row,moved);
assert.equal(found.source,"例题");
assert.equal(found.number,"10");
const [original]=a.resolveList(items,new Map([[id,[moved,pair]]]),new Set([other]),new Set(["另册","例题"]));
assert.equal(original.row,pair);
console.log("PASS • tags, saved lists, source corrections, formula search, local AI scoring and privacy");
