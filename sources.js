"use strict";
// Optional, local-only source fields. No filenames, directory names or answer
// text enter the classifier. A teacher's changes are separate from free tags.
const Sources=(()=>{
  const fields=["period","place","exam"];
  const labels={period:"年份或届别",place:"学校或地区",exam:"考试"};
  const blank=()=>({period:"",place:"",exam:""});
  const has=fieldsOf=>fields.some(k=>fieldsOf[k]);
  const key=v=>v.normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase();
  const exams=/(?:第?([一二三四1234])次模拟考(?:试)?|新高考|高考|春考|秋考|中考|联考|统考|会考|学考|[一二三四]模(?!拟)|月考|期中|期末|开学考|摸底考|模拟考(?:试)?|模拟卷|模拟预测|竞赛|周测|单元测验|单元测试|调研考|调研卷)/;
  // Only a known paper region may follow 高考. For instance, 押题卷 is
  // neither a region nor evidence that the question is from the real exam.
  const paperRegion=/^(全国|北京|上海|天津|重庆|河北|山西|内蒙古|辽宁|吉林|黑龙江|江苏|浙江|安徽|福建|江西|山东|河南|湖北|湖南|广东|广西|海南|四川|贵州|云南|西藏|陕西|甘肃|青海|宁夏|新疆)(?:新课标)?[甲乙丙一二三IAB]{0,3}卷/;
  const school=/(?:中学|学校|中学部|校区|分校|校本部|分部|附中|附高|附小|高中|初中|小学|[一二三四五六七八九十百\d]中|高级中学|[省市县区州旗盟校])$/;
  const placeName=/^(?!\d+$)[\p{Script=Han}A-Za-z\d·]{2,32}$/u;
  const reject=/(?:^在|[图表][一二三四五六七八九十\d]*中$|阴影|区域|[上下]半年|参加|本题|本小题|本大题|满分|示例|解答|选择题|填空题|单选|多选|不定项|多项|必答|判断题|答案|解析|改编自|假设|已知|如图|如表|证明|定义|设有|阅读|求证|若有|不计|不含|本卷|例题|说明|思考题|注意|提示|解法|以下|其中|共有|小题|难度|加分题|基础题|选做|判断|得分|选填|单位|填空|第[一二三四五六七八九十\d]+[问题]|\d(?:人|个|次|项|页|分|题|张|元|千克|米|秒|小时)|^选[ABCD]$)/;
  function parse(header,known) {
    const out=blank();
    if (!header) return out;
    // Sticky matching stops at the first character outside the leading labels.
    const pieces=header.normalize("NFKC").matchAll(/\s*[(【\[〔〖]([^）)】\]〕〗\n]{1,42})[)】\]〕〗]/guy);
    let bareYear="";
    for (const [,piece] of pieces) {
      let text=piece.trim().replace(/([春秋])季高考/g,"$1考").replace(/^((?:19|20)\d{2}年?)[春秋](?:季|(?=[\s·•・,:、|]))/,"$1")
        .replace(/^((?:19|20)\d{2}年?)[上下](?=[\s·•・,:、|])/,"$1")
        .replace(/[\s·•・,:、|]/g,"").replace(/(?:第\d+题|\d+分)$/,"")
        .replace(/新?高考(?=[一二三四]模(?!拟)|模拟(?:考|卷|预测))/,"")
        .replace(/第[一二三四五六七八九十\d]+次(?=月考|联考|统考|周测)/,"");
      if (!text||/^\d{1,3}$/.test(text)) continue;
      const match=text.match(exams);
      let exam=match?.[0]||"",paperPlace="";
      if (match) {
        // A number after the exam can be a question number, never a year.
        let after=text.slice(match.index+exam.length);
        if (exam.endsWith("高考")) {
          after=after.replace(/^(?:[文理]科|数学|物理|化学)+/,"");
          const paper=after.match(paperRegion);
          if (paper) {
            paperPlace=paper[1];
            after=after.slice(paper[0].length);
          }
        }
        if (after&&!/^(?:考试|试题|试卷|卷|真题|题|数学|改编|[甲乙丙一二三]|全国|新课标|[a-zA-Z\d]){1,12}$/.test(after)) continue;
        text=text.slice(0,match.index);
        if (match[1]) exam=("一二三四"[+match[1]-1]||match[1])+"模";
        else if (exam==="模拟考试") exam="模拟考";
      }
      // Read the date before testing the place: “2024·人大附中” is not a head count.
      const year=text.match(/((?:19|20)\d{2})(?:[\-—–~至/]((?:19|20)\d{2}))?(学年度?|年度|年|届)?/);
      if (year) {
        if (year[2] && +year[2]!== +year[1]+1) continue;
        const prefix=text.slice(0,year.index);
        if (prefix&&!exam&&!school.test(prefix)) continue;
        const rest=text.slice(year.index+year[0].length)
          .replace(/^(?:1[0-2]|0?[1-9])月/,"").replace(/^第?[一二12]学期/,"");
        if (/\d$/.test(prefix)||/^(?:19|20)\d{2}/.test(rest)) continue;
        text=prefix+rest;
      } else if (/^\d{2}(?!\d|中)/.test(text)) {
        if (!exam) continue;
        text=text.replace(/^\d{2}(?:届|年)?/,"");
      }
      if (reject.test(text)) continue;
      // Grade and term may precede a district. Preserve names like 上中 and 高一中.
      text=text.replace(/^(?:[高初][一二三123](?!中)(?:年级)?|[一二三四五六七八九十]年级|[上下]学期|校考)+/,"")
        .replace(/(?:校考|第?[一二三四五六七八九十\d]学期|[高初][一二三123](?:年级)?|[一二三四五六七八九十]年级|上学期|下学期|[上下]册|[上下]|数学|物理|化学)+$/g,"")
        .replace(/^全国[甲乙丙I一二三]*卷$/,"全国");
      if (!text) text=paperPlace;
      if (text&&!placeName.test(text)) continue;
      const clearName=text&&(school.test(text)||known?.has(text));
      if (!year&&!exam&&!clearName) continue;
      if (year&&!exam&&!text&&!year[3]&&!year[2]) {
        bareYear=year[1]+"年";
        continue;
      }
      if (year&&!exam&&text&&!clearName&&(!/^[\p{Script=Han}]{2,6}$/u.test(text)||/^(?:年的?|届的?|共有|数据|条件|学校|练习|试题|考题|样本|人数|数字|前后|之前|之后|学期|计划|开始|以上|以内|以下|年前|年后)$/.test(text))) continue;
      if (year&&!out.period) out.period=year[2]?year[1]+"–"+year[2]+"学年":year[1]+(year[3]==="届"?"届":year[3]?.startsWith("学年")?"学年":"年");
      if (text&&!out.place) out.place=text;
      if (exam&&!out.exam) out.exam=exam;
    }
    if (!out.period&&(out.place||out.exam)) out.period=bareYear;
    return out;
  }
  function identify(rows) {
    // Short names like （青禾） need corroboration from an explicit heading
    // in the open books. No built-in school roster or regional assumptions.
    const known=new Set();
    for (const r of rows) {
      r.inferred=parse(r.heading);
      if (r.inferred.place) known.add(r.inferred.place);
    }
    for (const r of rows) if (r.heading&&!r.inferred.place) r.inferred=parse(r.heading,known);
  }
  function update(row,edits) {
    const {origins,...manual}=edits.get(row.revision)||{};
    row.manual=manual;
    row.fields={...row.inferred,...row.manual};
    const parts=fields.map(k=>row.fields[k]);
    row.sourceKey=key([parts.join(" "),parts.join(""),parts.join("").replace(/^((?:19|20)\d{2})年/,"$1")].join(" "));
  }
  function clean(value,field) {
    if (typeof value!=="string"||value.length>40||/[\x00-\x1f\x7f]/.test(value)) throw Error("每个来源栏最多 40 个字，请去掉控制符.");
    const s=value.trim().replace(/\s+/g," ");
    return field==="period"&&/^(?:19|20)\d{2}$/.test(s)?s+"年":s;
  }
  function changes(row,input,fillOnly,restore=false) {
    // A newly opened book can corroborate a previously ambiguous short name.
    // Keep an unrelated manual correction even when it now agrees with that hint.
    const next=restore?{}:{...row.manual};
    let changed=restore&&Object.keys(row.manual||{}).length>0;
    for (const k of fields) {
      const v=fillOnly?(row.fields[k]||input[k]):input[k];
      if (v===row.fields[k]&&!restore) continue;
      if (v!==row.fields[k]) changed=true;
      if (v===row.inferred[k]) delete next[k];
      else next[k]=v;
    }
    return {next,changed};
  }
  function parseEdits(list=[]) {
    if (!Array.isArray(list)||list.length>100000) throw Error("备份中的来源记录有误.");
    const map=new Map();
    for (const entry of list) {
      if (!entry||!validId(entry.revision)||map.has(entry.revision)) throw Error("备份中的来源标识有误.");
      const obj={};
      for (const k of fields) if (Object.hasOwn(entry,k)) obj[k]=clean(entry[k],k);
      if (!Object.keys(obj).length) throw Error("备份中的来源字段为空.");
      if (entry.origins!==undefined) {
        if (!Array.isArray(entry.origins)||!entry.origins.every(validId)) throw Error("备份中的来源关联有误.");
        obj.origins=unique(entry.origins);
      }
      map.set(entry.revision,obj);
    }
    return map;
  }
  // Keep the backup stable regardless of which field the teacher edited first.
  const listEdits=map=>Array.from(map,([revision,values])=>{
    const out={revision};
    for (const k of fields) if (Object.hasOwn(values,k)) out[k]=values[k];
    if (values.origins) out.origins=values.origins;
    return out;
  });
  function mergeEdits(local,incoming) {
    const map=new Map(local);let added=0,conflicts=0;
    for (const [id,data] of incoming) {
      const here=local.get(id)||{};
      if (fields.some(k=>Object.hasOwn(data,k)&&!Object.hasOwn(here,k))) added++;
      if (fields.some(k=>Object.hasOwn(data,k)&&Object.hasOwn(here,k)&&here[k]!==data[k])) conflicts++;
      const merged={...data,...here};
      if (here.origins||data.origins) merged.origins=unique([...(here.origins||[]),...(data.origins||[])]);
      map.set(id,merged);
    }
    return {map,added,conflicts};
  }
  return {fields,labels,blank,has,key,parse,identify,update,clean,changes,parseEdits,listEdits,mergeEdits};
})();
