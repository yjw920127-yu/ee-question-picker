"use strict";
// Report the teacher's saved list positions. An index hit and a verified,
// readable question are distinct. A name alone is never a match.
function migrationReport(lists,byRevision,practice){
  const records=[],files=new Set();
  let ready=0,indexed=0,missing=0,pictures=0;
  for(const [name,items] of lists){
    const row={name,total:items.length,ready:0,indexed:[],missing:[],pictures:0};
    for(const [i,item] of items.entries()){
      const source=sourceName(item.source);
      files.add(source);
      if(item.drawing){pictures++;row.pictures++}
      const match=practice?null:listOccurrence(item,byRevision);
      const ref="第 "+(i+1)+" 题　"+source+" #"+item.number;
      if(!match||!match.compatible){missing++;row.missing.push(ref+(match?"（格式未验证，无法回送）":""))}
      else if(match.indexOnly){indexed++;row.indexed.push(ref)}
      else{ready++;row.ready++}
    }
    records.push(row);
  }
  return {records,files:[...files],ready,indexed,missing,pictures,total:ready+indexed+missing};
}
function packForMove(content,report,stamp){
  const lines=["EE 选题助手 · 换机清单（教师用）",
    "请保管好本包，内含你的标签和题单资料. 包内没有原题、答案、原图、接口密钥或文件授权.",
    "1. 在旧电脑上另行复制原库、讲义、另存的题库和单独的分题记录. 还没有存入题单的配图请先存题单.",
    "2. 在新电脑解压本包，打开新版助手，在「标签与备份」中导入包内的「个人备份.json」，核对后确认合并.",
    "3. 打开对应的原题库或讲义，再到「标签与备份」展开「换机核对」，查看各单缺题和配图.",
    "4. 文件改名后只要题干与答案版本仍然匹配即可. 同名不同内容不能代替原件. 索引需要重新建立.",
    "",report.records.length+" 份题单，合计 "+report.total+" 个位置，含 "+report.pictures+" 张配图.",
    "下面只列已存题单对应的文件显示名，不能据此找齐所有打过标签的原题. 同名文件也可能来自不同目录.",
    ...report.files.map(name=>"  "+name),"","各单的原编号（按题单顺序）"];
  for(const {name,items} of JSON.parse(content).lists){
    lines.push("",name.replace(/[\r\n]/g," "));
    for(const [i,item] of items.entries())lines.push((i+1)+". "+sourceName(item.source)+" #"+item.number+(item.drawing?"　有配图":""));
  }
  const dir="EE-"+stamp+"-"+Date.now()%1000+"/";
  return FigurePacket.archive([[dir+"个人备份.json",content],[dir+"换机清单.txt","\ufeff"+lines.join("\r\n")]]);
}
function renderMigration(report,openList){
  const {records,ready,indexed,missing,total,pictures}=report;
  $("move-status").textContent=records.length?"共 "+records.length+" 份题单，"+total+" 个位置，"+pictures+" 张配图. 已打开 "+ready+" 题，仅索引 "+indexed+" 题，待补 "+missing+" 题.":
    "暂未保存个人题单. 请同时带上标过题的原库.";
  const host=$("move-lists");
  host.replaceChildren();
  for(const record of records){
    const d=node("details"),summary=node("summary");
    summary.append(node("strong",record.name),node("span","已打开 "+record.ready+" / "+record.total+"　配图 "+record.pictures));
    d.append(summary);
    d.ontoggle=()=>{
      if(!d.open||d.childElementCount>1)return;
      for(const [title,positions] of [["待补原件",record.missing],["仅有索引，回送前需读取原件",record.indexed]]){
        if(!positions.length)continue;
        d.append(node("b",title));
        for(const ref of positions)d.append(node("p",ref));
      }
      const go=node("button","打开这份题单","link");
      go.onclick=()=>openList(record.name);d.append(go);
    };
    host.append(d);
  }
}
