'use strict';
// Run against the actual standalone package with the network disabled.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process'),{pathToFileURL}=require('node:url'),{chromium}=require('playwright');
async function run(){
 const runner=path.join(os.homedir(),'.local','ops','chrome-test','chrome.cjs');
 const executablePath=fs.existsSync(runner)?execFileSync('node',[runner],{encoding:'utf8'}).trim():process.env.CHROME_FOR_TESTING;
 if(!executablePath||!fs.existsSync(executablePath))throw Error('Chrome for Testing is required');
 const browser=await chromium.launch({headless:true,executablePath});
 try{
  const ctx=await browser.newContext({offline:true,acceptDownloads:true,viewport:{width:1366,height:768}});
  const p=await ctx.newPage(),errors=[];p.setDefaultTimeout(20000);
  p.on('request',r=>{if(/^https?:/i.test(r.url()))errors.push('unexpected request')});
  p.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,120))});p.on('pageerror',e=>errors.push(e.message));
  await p.goto(pathToFileURL(path.resolve(process.argv[2])).href);await p.locator('.pick').first().click();
  await p.click('#figure-open');const f=p.locator('#figure-host'),el=id=>f.locator('#'+id);
  const click=id=>el(id).click();
  const download=async id=>{
    const [dl]=await Promise.all([p.waitForEvent('download'),click(id)]);
    return {name:dl.suggestedFilename(),buffer:fs.readFileSync(await dl.path())};
  };
  await el('request').fill('画三角形 ABC，AB=6，AC=5，BC=7，作高.');
  for(const id of ['wsd','png','save-draft'])assert(await el(id).isDisabled());
  await click('manual');const prompt=await el('prompt').inputValue();
  assert(!prompt.includes('.qdb'));const ticket=JSON.parse(prompt.split('\n').at(-1)).ticket;
  const drawing={kind:'triangle',ab:5,ac:5,bc:7,altitude:true,incircle:false};
  await el('reply').fill(JSON.stringify({ticket:'other',drawing}));await click('read');
  assert.match(await el('ai-error').innerText(),/不属于/);
  await el('reply').fill(JSON.stringify({ticket,drawing}));await click('read');
  assert(await el('adopt').isDisabled());await click('repair');await click('adopt');
  assert.equal(await el('field-ab').inputValue(),'6');
  const tri=await download('wsd');assert.match(tri.name,/6_5_7.*\.wsd$/);
  assert.equal(tri.buffer.subarray(0,8).toString(),'\x00WSTUDIO');
  const draft=await download('save-draft');assert.deepEqual(JSON.parse(draft.buffer),{format:'ee-figure',version:1,drawing:{...drawing,ab:6}});
  await el('field-bc').fill('11');assert(await el('wsd').isDisabled());
  await click('quad');const curve=await download('wsd');assert(!curve.buffer.equals(tri.buffer));
  const png=await download('png');assert.deepEqual([png.buffer.readUInt32BE(16),png.buffer.readUInt32BE(20)],[1800,1200]);
  await el('file').setInputFiles({...draft,mimeType:'application/json'});await el('status').filter({hasText:'图稿已打开'}).waitFor();
  assert((await download('wsd')).buffer.equals(tri.buffer));
  await click('direct');await el('key').fill('placeholder');await p.keyboard.press('Escape');
  assert(await p.locator('#figure-dialog').isVisible());assert.equal(await el('key').inputValue(),'');
  await p.setViewportSize({width:375,height:810});assert(await p.locator('#figure-dialog').evaluate(x=>x.scrollWidth<=x.clientWidth));
  await click('return-picker');assert.equal(await p.textContent('#basket-num'),'1');
  await p.reload();await p.setInputFiles('#files',{...curve,mimeType:'application/octet-stream'});
  await p.click('#wsd-paragraphs [data-number="1"]');await p.click('#wsd-add');await p.click('#wsd-confirm');
  await p.locator('.result-card img').first().waitFor();
  const src=await p.locator('.result-card img').first().getAttribute('src');assert.match(src,/^data:image\/svg\+xml;base64,/);
  assert.match(Buffer.from(src.split(',')[1],'base64').toString(),/ C[0-9]+ /);assert.deepEqual(errors,[]);
  console.log('PASS figure inputs, local reply, native WSD, PNG, draft, narrow view and manual re-import');
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
