"use strict";
// A single download avoids browser throttling. Store the already compressed
// PNGs and the original SQLite bytes directly. All paths are generated here.
const FigurePacket=(()=>{
  const encoder=new TextEncoder();
  const table=Uint32Array.from({length:256},(_,n)=>{
    for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);
    return n;
  });
  function archive(entries){
    const body=[],directory=[];
    let size=0,indexSize=0;
    for(const [name,data] of entries){
      const key=encoder.encode(name),bytes=typeof data==="string"?encoder.encode(data):data;
      const n=bytes.length;
      if(size+n>300*1024*1024)throw Error("配图包超过 300 MB，请分批下载.");
      let crc=-1;
      for(let i=0;i<n;i++)crc=table[(crc^bytes[i])&255]^(crc>>>8);
      const header=new DataView(new ArrayBuffer(30));
      header.setUint32(0,0x04034b50,true);header.setUint16(4,20,true);
      header.setUint16(6,0x800,true);header.setUint16(12,33,true);
      header.setUint32(14,~crc,true);header.setUint32(18,n,true);header.setUint32(22,n,true);
      header.setUint16(26,key.length,true);
      const index=new DataView(new ArrayBuffer(46));
      index.setUint32(0,0x02014b50,true);index.setUint16(4,20,true);
      new Uint8Array(index.buffer,6,26).set(new Uint8Array(header.buffer,4));
      index.setUint32(42,size,true);
      body.push(header,key,bytes);directory.push(index,key);
      size+=30+key.length+n;indexSize+=46+key.length;
    }
    const end=new DataView(new ArrayBuffer(22));
    end.setUint32(0,0x06054b50,true);end.setUint16(8,entries.length,true);
    end.setUint16(10,entries.length,true);end.setUint32(12,indexSize,true);end.setUint32(16,size,true);
    return new Blob([...body,...directory,end],{type:"application/zip"});
  }
  async function png(r){
    const url=URL.createObjectURL(new Blob([r.svg],{type:"image/svg+xml;charset=utf-8"}));
    try{
      const im=new Image();im.src=url;await im.decode();
      const canvas=document.createElement("canvas");canvas.width=2*r.width;canvas.height=2*r.height;
      const ctx=canvas.getContext("2d");ctx.fillStyle="white";ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(im,0,0,canvas.width,canvas.height);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
      if(!blob)throw Error("PNG 生成失败，请减少配图数量后再试.");
      return blob;
    }finally{URL.revokeObjectURL(url)}
  }
  async function build(qdb,pictures,progress){
    const files=[["本次选题.qdb",qdb]],fallback=[];
    const notes=["教师用文件，含原答案和解析，请勿发给学生.",
      "先解压，附加「本次选题.qdb」，按原顺序拖入 EE. 新配图独立存放，请在重新排版前按下表复制到对应题目.",
      "WSD 可改图元，PNG 为整图，JSON 可在配图台打开. 核对原题、图和答案后另存.",
      "","题号按本次选题篮顺序编号，与原库编号无关."];
    for(const [i,{position,drawing}] of pictures.entries()){
      progress(i+1);
      const p=EEDraw.validate(drawing),r=EEDraw.render(p);
      const stem="配图/第"+String(position).padStart(3,"0")+"题";
      files.push([stem+".json",JSON.stringify({format:"ee-figure",version:1,drawing:p})],
        [stem+".png",new Uint8Array(await (await png(r)).arrayBuffer())]);
      let editable=true;
      try{
        const result=await eeRuntime.run({kind:"figure",objects:r.objects});
        if(result.count!==r.objects.length||!result.file)throw Error();
        files.push([stem+".wsd",decodeBytes(result.file)]);
      }catch{editable=false;fallback.push(position)}
      notes.push("第 "+position+" 题　"+(p.kind==="triangle"?"三角形":"二次函数")+
        (editable?"　WSD、PNG、图稿":"　WSD 未通过生成或回读，改用 PNG，保留图稿"));
    }
    files.push(["配图清单.txt","\ufeff"+notes.join("\r\n")]);
    // A fresh directory prevents an old WSD lingering beside a PNG-only export.
    const folder="EE-"+Date.now()+"/";
    return {blob:archive(files.map(([name,data])=>[folder+name,data])),fallback};
  }
  return {build,png,archive};
})();
