"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const compare=vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../figures/compare.js"),"utf8")+"\nfigureComparison");
const t={kind:"triangle",ab:5,ac:5,bc:6,altitude:true,incircle:false},q={kind:"quadratic",a:1,b:-2,c:-3,xmin:-2,xmax:4,vertex:true,roots:true};
const cases=[
  ["BC=7. 作高.",t,{bc:7}],
  ["BC=7.5. 作高.",t,{bc:7.5}],
  ["x 从 -2 到 4，y 的范围为 [-4,5].",q,{}],
  ["x 从 -2 到 4，y 的 取值区间是 [-4,5].",q,{}],
  ["在三角形 ABC 中，AB=6，BC=7，AB 比 AC 长 1.",{...t,ab:6,bc:7},{}],
  ["底边 BC 长 6，两条腰 AB 和 AC 都长 5. 把 BC 加长到 8.",{...t,bc:8},{}],
  ["在区间 [-2,4] 画二次函数，把右端点延长到 6.",{...q,xmax:6},{}],
  ["画三角形 ABC，AB=13，AC=15，BC=14，作高与内切圆.",t,{ab:13,ac:15,bc:14}],
  ["在三角形 ABC，AB 与 AC 都为 4，BC 为 5.",t,{ab:4,ac:4,bc:5}],
  ["画三角形 ABC，AB、AC 为 5、6，BC=7.",{...t,ac:6,bc:7},{}],
  ["画三角形 ABC，AB、AC 为 5，6，BC=7.",{...t,ac:6,bc:7},{}],
  ["AB、AC、BC 依次为 4、5、6.",t,{}],
  ["AB 和 AC 分别是 6 和 7.",t,{}],
  ["AB 和 AC 都长 6，BC 长 7，画高.",t,{ab:6,ac:6,bc:7}],
  ["AB=AC=4，BC=7.",t,{ab:4,ac:4,bc:7}],
  ["BC 长 6，AB 和 AC 均长 5. 把 BC 改为 8.",{...t,bc:8},{}],
  ["把 AB=7 改成 6.",{...t,ab:6},{}],
  ["AB=5，AC=5，BC=6. 底边调整到 7.",{...t,bc:7},{}],
  ["画 y=x^2-2x-3，-2≤x≤4，值域为 [-4,5].",q,{}],
  ["画 y=x²，x 在 -2 到 4，y∈[0,16].",q,{}],
  ["在 Y 轴只显示 [-5,5]，横坐标从 -2 至 4.",q,{}],
  ["将区间 [-1,7] 换成 −2 至 4.",q,{}],
  ["用 x∈[−3,5]，顶点标明.",q,{xmin:-3,xmax:5}],
  ["AB=2²，AC=4√2，BC=7/3.",t,{}],
  ["ＡＢ＝３，ＡＣ＝４，ＢＣ＝５.",t,{ab:3,ac:4,bc:5}],
  ["画二次函数，闭区间 [-2, 4].",q,{}],
  ["画出y=x²，闭区间[−2,6].",q,{xmin:-2,xmax:6}],
  ["只画［−１，+５］这一段.",q,{xmin:-1,xmax:5}],
  ["请画下列两个区间 [-3,4] 和 [2,7].",q,{}],
  ["标出顶点 (1,−4).",q,{}],
  ["画出区间 [-.2, 3.5] 这段.",q,{xmin:-0.2,xmax:3.5}],
  ["画出函数在 [-3,3] 内的部分.",q,{xmin:-3,xmax:3}],
  ["两端是 -2 和 4.",q,{}],
  ["画三角形，AB=5，AC=5，BC=6.",t,{}],
  ["AB = 13, AC = 15, BC = 14，作高.",t,{ab:13,ac:15,bc:14}],
  ["ab 的长度是 3，AC长4，CB长为5.",t,{ab:3,ac:4,bc:5}],
  ["两条腰 AB 和 AC 都长 4，BC 长 6.",t,{ab:4,ac:4}],
  ["若 BA=CA=4.5，底边 BC 为 7.",t,{ab:4.5,ac:4.5,bc:7}],
  ["AB=3/2，AC=4π，BC=2√3.",t,{}],
  ["把 AB=7 改成 AB=6.",t,{}],
  ["AB=3×2，AC=7-2，BC=3+3.",t,{}],
  ["AB=2.5，BC=5.25；AC 长 4.",t,{ab:2.5,ac:4,bc:5.25}],
  ["AB = 0，AC = 5，BC = 6.",t,{ab:0}],
  ["BC=-2，暂时不画圆.",t,{bc:-2}],
  ["AB 和 AC 均为 5，BC=6，画出内切圆.",t,{}],
  ["AB=4 cm，AC=5 cm，BC=6 cm.",t,{}],
  ["给定 AB=3.2x，BC=3^2.",t,{}]
];
for(const [request,p,expected] of cases){
 const result=compare(request,p);
 assert.deepEqual({...result.patch},expected,request);
 assert.equal(result.notes.length>0,Object.keys(expected).length>0,request);
}
console.log("PASS",cases.length,"literal comparisons; ambiguous and compound values not inferred.");
