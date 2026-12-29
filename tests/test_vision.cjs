"use strict";
// Protocol-only checks. The VM has a mock fetch and no browser or network.
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),assert=require("node:assert/strict");
const read=name=>fs.readFileSync(path.join(__dirname,"..",name),"utf8");
const requests=[],reply='{"items":[{"id":2,"tags":["圆"]},{"id":1,"tags":["方程"]}]}';
const fetch=async (address,options)=>{
  requests.push({address,...options});
  return requests.length===1?{ok:true,json:async()=>({choices:[{message:{content:reply}}]})}:{ok:false,status:400};
};
const ai=vm.runInNewContext(read("library.js")+"\n"+read("assistant.js")+"\nAssistant",{URL,fetch});
const plain=obj=>JSON.parse(JSON.stringify(obj));
// Three self-made 1 by 1 pixel PNGs.
const [blue,red,green]=[
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgaPgPAAIDAYAkYfWXAAAAAElFTkSuQmCC",
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGO4w88FAALAAPaDUpiHAAAAAElFTkSuQmCC",
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQ2xsNAAIzATfkADl3AAAAAElFTkSuQmCC"
].map(bytes=>"data:image/png;base64,"+bytes);
const picture={field:"stem",data:blue,path:"private.png",id:123};
const source={stem:"如图，哪个点在圆内？",notes:[],answer:"private-answer",solution:"private-solution",
  book:"private-book",directory:"private-dir",revision:"private-revision",id:"9702",
  images:[{field:"answer",data:green},picture,{field:"solution",data:green},{...picture,data:red,option:"B"}]};
assert.ok(ai.sample(source).skip);
const item=ai.sample(source,true);
assert.deepEqual(plain(item),{stem:source.stem,pictures:[{data:blue,option:""},{data:red,option:"B"}]});
const text={stem:"解方程.",notes:[],images:[{field:"answer",data:green}]};
assert.deepEqual(plain(ai.sample(text)),{stem:text.stem,pictures:[]});
for (const stem of ["如图，求面积.","见图.","如表.","[obj12]","<U+FFFF>","\ue111","\\objef","x".repeat(1401)]) {
  for (const on of [false,true]) assert.ok(ai.sample({...text,stem},on).skip);
}
for (const data of ["https://example.invalid/x.png","file:/abc","data:image/svg+xml;base64,PHN2Zz4=",
  "data:image/png;base64,PHN2Zz4=",blue+"!",blue+"A".repeat(1400000)]) {
  assert.ok(ai.sample({...source,images:[picture,{...picture,data}]},true).skip);
}
assert.ok(ai.sample({...source,images:[{...picture,preview:"EMF"}]},true).skip);
assert.ok(ai.sample({...source,notes:["图形无法预览"]},true).skip);
assert.ok(ai.sample({...source,images:[{...picture,option:"private-option"}]},true).skip);
assert.ok(ai.sample({...source,images:[{...picture,option:["A"]}]},true).skip);
assert.ok(ai.sample({...source,images:Array(7).fill(picture)},true).skip);
// Test the size gate independently of the browser's actual image decoder.
const jpeg=length=>{
  const bytes=Buffer.alloc(length);
  bytes.set([0xff,0xd8,0xff]);
  return "data:image/jpeg;base64,"+bytes.toString("base64");
};
assert.ok(ai.raster(jpeg(1024*1024)));
assert.ok(!ai.raster(jpeg(1024*1024+1)));
const row={...source,figures:item.pictures};
const selected=[{...text,revision:"local-only"},row];
assert.throws(()=>ai.prepare("tag","方法",[],selected));
assert.throws(()=>ai.prepare("tag","方法",[],[{...row,figures:[{data:"https://example.invalid"}]}],true));
assert.throws(()=>ai.prepare("tag","方法",[],[{...row,figures:[{data:jpeg(100)}]}],true));
assert.equal(typeof ai.prepare("tag","方法",[],[text],true)[1].content,"string");
assert.deepEqual(JSON.parse(ai.prepare("find","圆",[],selected,true)[1].content),{request:"圆"});
const messages=ai.prepare("tag","方法",["圆"],selected,true);
assert.deepEqual(plain(messages[1]),{role:"user",content:[
  {type:"text",text:JSON.stringify({instruction:"方法",vocabulary:["圆"],items:[{id:1,stem:text.stem},{id:2,stem:source.stem}]})},
  {type:"text",text:'{"id":2,"figure":1}'},{type:"image_url",image_url:{url:blue}},
  {type:"text",text:'{"id":2,"figure":2,"option":"B"}'},{type:"image_url",image_url:{url:red}}
]});
assert.deepEqual(plain(ai.batches(Array(21).fill(text)).map(g=>g.length)),[10,10,1]);
const groups=ai.batches([row,text,row,row,row]);
assert.deepEqual(plain(groups.map(g=>g.length)),[4,1]);
assert.throws(()=>ai.prepare("tag","方法",[],groups.flat(),true));
const next=ai.prepare("tag","方法",[],groups[1],true)[1].content;
assert.deepEqual(JSON.parse(next[0].text).items,[{id:1,stem:source.stem}]);
assert.deepEqual(JSON.parse(next[1].text),{id:1,figure:1});
assert.deepEqual(plain(ai.suggestions(reply,selected).map(r=>[r.revision,r.tags[0]])),[["local-only","方程"],["private-revision","圆"]]);

async function run() {
  const settings={address:"https://example.invalid/chat/completions",model:"mock",key:"fake-key-for-test"};
  const hy={address:ai.services.zen.address,model:"tencent/hy4.1-flash"};
  assert.equal(ai.outputLimit(hy),4096);
  assert.equal(ai.outputLimit({...hy,address:settings.address}),1536);
  assert.equal(ai.outputLimit(ai.services.zen),1536);
  assert.equal(requests.length,0);
  const result=await ai.ask(settings,messages,{aborted:false});
  assert.equal(result.text,reply);
  const req=requests[0];
  assert.equal(req.address,settings.address);
  assert.equal(req.redirect,"error");assert.equal(req.credentials,"omit");assert.equal(req.referrerPolicy,"no-referrer");
  assert.deepEqual(JSON.parse(req.body),{model:"mock",messages:plain(messages),max_tokens:1536});
  for (const secret of [green,"private-","private.png","local-only","9702",settings.key]) assert.ok(!req.body.includes(secret));
  await assert.rejects(ai.ask(settings,messages,{aborted:false}),/支持看图.*未自动重试/);
  assert.equal(requests.length,2);
  console.log("PASS • vision opt-in, stem-only image selection, batch limits, image association and mock requests");
}
run().catch(e=>{console.error(e);process.exitCode=1;});
