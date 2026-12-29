"use strict";
const assert=require("node:assert/strict"),{test}=require("node:test");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const code=["library.js","list_recovery.js"].map(n=>fs.readFileSync(path.join(__dirname,"..",n),"utf8")).join("\n");
const {rowFrom,resolveList,makeRecoveryPlan,recoveryMatches}=vm.compileFunction(
  code+"\nreturn {rowFrom,resolveList,makeRecoveryPlan,recoveryMatches};")();
const row=(id,revision,plain="",label="代数",indexOnly=false)=>rowFrom(
  {id:String(id),revision,plain,directory:"春季",origin:"题位"+id},{id:1,label,indexOnly});

test("same file, number and origin never fill a gap when the answer changed",()=>{
  const items=[1,2,3,4].map(n=>Object.freeze({source:"代数",number:String(n),revision:"旧"+n,origin:"题位"+n}));
  const first=row(1,"旧1"),changed=row(2,"新版"),third=row(3,"旧3");
  const current=[first,changed,third];
  const entries=resolveList(items,new Map(current.map(r=>[r.revision,[r]])),new Set(current.map(r=>r.origin)),new Set(["代数"]));
  entries.forEach(Object.freeze);
  const plan=makeRecoveryPlan(Object.freeze(entries));
  assert.deepEqual(plan.ordered,[first,null,third,null]);assert.deepEqual(plan.gaps,[1,3]);
  assert(!plan.choose(0,changed));assert(!plan.choose(2,null));
  assert(plan.choose(3,row(9,"替补")));assert.equal(plan.next(3),1);
  assert(plan.choose(1,changed));assert.equal(plan.next(1),-1);
  assert.deepEqual(plan.ordered.map(r=>r.revision),["旧1","新版","旧3","替补"]);
  assert.equal(plan.ordered[1],changed);
  assert.deepEqual(makeRecoveryPlan(entries).ordered,[first,null,third,null]);
  assert.equal(items[1].revision,"旧2");
});
test("a copy in another book cannot reuse a matched or manually filled position",()=>{
  const plan=makeRecoveryPlan([{row:row(1,"a")},{row:null},{row:null}]);
  assert.equal(plan.occupied(1,row(6,"a","","另册")),0);
  assert(!plan.choose(1,row(6,"a","","另册")));
  assert(plan.choose(1,row(2,"b")));
  assert(!plan.choose(2,row(7,"b","","另册")));
  assert(plan.choose(1,row(5,"c")));assert(plan.choose(2,row(7,"b","","另册")));
  assert(plan.choose(1,null));assert.equal(plan.next(2),1);
  assert.deepEqual(plan.ordered.map(r=>r?.revision),["a",undefined,"b"]);
});
test("an index hit stays pending through cancellation and needs explicit selection after unlock",()=>{
  const locked=row(1,"甲","求值","练习.wsd",true),plan=makeRecoveryPlan([{row:null}]);
  assert(!plan.choose(0,locked));assert.equal(plan.next(-1),0);
  locked.indexOnly=false;
  assert.equal(plan.next(-1),0);assert(plan.choose(0,locked));
  assert.equal(plan.next(0),-1);
});
test("search distinguishes question numbers from digits in a stem and keeps multiple sources visible",()=>{
  const a=row(2,"a","数列的前 12 项"),b=row(12,"b","等差数列"),c=row(12,"c","判定椭圆","几何");
  const rows=[a,b,c];
  assert.deepEqual(recoveryMatches(rows,"１２"),[b,c]);
  assert.deepEqual(recoveryMatches(rows,"几何 ＃１２"),[c]);
  assert.deepEqual(recoveryMatches(rows," 春季 数列 "),[a,b]);
  assert.deepEqual(recoveryMatches(rows,"#1"),[]);
  assert.deepEqual(recoveryMatches(rows,""),rows);
});
