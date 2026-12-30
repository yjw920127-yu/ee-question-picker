"use strict";
// A folder picked through webkitdirectory includes its root. Give each root a
// local alias, even for two different directories both named "QBank".
function setupFolderBatch(load) {
  const dialog=$("folder-batch"),input=$("batch-directory"),list=$("folder-queue"),status=$("queue-status");
  let folders=[];
  function validate(){
    const names=new Set();
    let count=0,bytes=0,error="";
    for(const {name,files} of folders){
      count+=files.length;
      bytes+=files.reduce((n,file)=>n+file.size,0);
      const key=normalize(name.value.trim());
      if(!key||/[\\/:*?"<>|]/.test(key)||key==="."||key==="..")error="请为每个文件夹填写一个不含路径符号的简称.";
      if(names.has(key))error="两个文件夹的简称重复，请改成不同的名字.";
      names.add(key);
    }
    if(count>80||bytes>240*1024*1024)error="每次最多 80 份、合计 240 MB，请分批添加.";
    status.textContent=error||(count?folders.length+" 个文件夹，共 "+count+" 份题库.":"先选择第一个题库文件夹.");
    status.classList.toggle("error",!!error);
    $("apply-folders").disabled=!!error||!count;
    return !error&&count>0;
  }
  $("batch-folder-open").onclick=()=>{
    $("batch-hint").textContent=$("index-check").checked?
      "将加入「我的题库」，在本机保留简称、相对目录和检索文字. 本方式不保存读取授权.":
      "本次临时打开，不保存索引. 要记住题库，请返回勾选「加入我的题库」.";
    validate();dialog.showModal();
  };
  dialog.onclose=()=>{folders=[];list.replaceChildren();input.value="";};
  $("add-folder").onclick=()=>input.click();
  input.onchange=()=>{
    const files=Array.from(input.files).filter(f=>/\.qdb$/i.test(f.name)&&!/^\$local\.qdb$/i.test(f.name)&&
      !f.webkitRelativePath.split("/").slice(1).some(part=>part.startsWith(".")));
    input.value="";
    if(!files.length){
      const ready=validate();
      status.textContent="已跳过没有章节 .qdb 的文件夹. "+status.textContent;
      if(ready)status.classList.remove("error");
      return;
    }
    const folder=files[0].webkitRelativePath.split("/")[0];
    const base=(folder||"题库").slice(0,30);
    let value=base;
    for(let i=2;folders.some(item=>normalize(item.name.value.trim())===normalize(value));i++)value=base+"（"+i+"）";
    const row=node("div",null,"folder-row"),name=node("input"),entry={name,files};
    name.type="text";name.className="text";name.value=value;name.maxLength=40;
    name.setAttribute("aria-label",folder+" 的检索简称");name.oninput=validate;
    const remove=node("button","移除","link");
    remove.onclick=()=>{folders=folders.filter(f=>f!==entry);row.remove();validate();};
    row.append(node("span",folder+" · "+files.length+" 份"),name,remove);
    list.append(row);folders.push(entry);validate();
  };
  $("apply-folders").onclick=()=>{
    if(!validate())return;
    const files=folders.flatMap(({name,files})=>files.map(file=>groupFile(file,name.value.trim())));
    dialog.close();
    load(files,{save:$("index-check").checked});
  };
}
