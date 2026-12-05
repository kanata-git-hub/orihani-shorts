const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const compiled = path.join(root, '.editor-test');
fs.mkdirSync(compiled, { recursive: true });
fs.writeFileSync(path.join(compiled, 'package.json'), '{"type":"commonjs"}');
for (const f of ['src/kling4.ts','src/thumbnail/settings.ts','src/videoPrompt.ts','src/productionContinuity.ts','src/utils/clipTiming.ts','src/workflow/productionPackage.ts','src/referencePlan.ts','src/shotDirection.ts','src/sceneReference.ts','src/characterReference.ts','src/nooni.ts','src/backgroundAssets.ts','server/workflow/weekly.ts','server/workflow/weeklyImages.ts','server/workflow/comics.ts','server/workflow/releases.ts','src/releases/model.ts','src/workflow/comicPackage.ts','src/workflow/importImage.ts','src/workflow/package.ts','src/workflow/progress.ts','src/workflow/weekly.ts','src/utils/db.ts','src/utils/extractors.ts','src/editor/text.ts','src/editor/draft.ts','src/editor/model.ts', 'src/editor/script.ts', 'src/editor/media.ts', 'src/editor/mediaLimits.ts', 'src/editor/storage.ts', 'server/editor/render.ts', 'server/editor/clinicCaptions.ts', 'server/editor/screenCaptions.ts', 'server/editor/koreanCaptions.ts', 'server/editor/typography.ts', 'serverSecurity.ts', 'server/editor/mediaInput.ts', 'server/editor/mediaProcess.ts', 'server/editor/routes.ts', 'server/editor/download.ts', 'src/editor/speech.ts', 'server/editor/transcribe.ts']) {
  const dest = path.join(compiled, f.replace(/\.ts$/, '.js'));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, ts.transpileModule(fs.readFileSync(path.join(root, f), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText);
}
const sessionSource = fs.readFileSync(path.join(root, 'src/accountSession.ts'), 'utf8');
const sessionPath = path.join(compiled, 'src/accountSession.js');
fs.writeFileSync(sessionPath, ts.transpileModule(sessionSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText);
const session = require(sessionPath);
session.bindAccount('qa-project', 'editor-user');
const { defaultPlan, validatePlan, importEpisode } = require(path.join(compiled, 'src/editor/model.js'));
const { cleanVideoText } = require(path.join(compiled, 'src/editor/text.js'));
const draftModel = require(path.join(compiled, 'src/editor/draft.js'));
const { recordProgress, recordDraftId } = require(path.join(compiled, 'src/workflow/progress.js'));
const makeDraft = (patch={}) => ({id:'independent-uuid',plan:defaultPlan(),original:'',voice:'Zubenelgenubi',style:'편안하게',videos:[],...patch});
test('safe text removes emoji clusters, decorations and invisible marks without losing ordinary text',()=>{
  assert.equal(cleanVideoText('치약 짰더니 로켓? 🚀'),'치약 짰더니 로켓?');
  assert.equal(cleanVideoText('가👨‍👩‍👧‍👦나 👍🏽 🇰🇷 ✨ ★ ■ \uFFFD'),'가 나');
  assert.equal(cleanVideoText('1️⃣ 2⃣ #️⃣ *️⃣'),'1 2 # *');
  const ordinary='한글 ABC xyz 123!? “인용” (29°C) 1,000₩ 3.5% + - / @ # & …';
  assert.equal(cleanVideoText(ordinary),ordinary);
  assert.equal(cleanVideoText('한글\r\nＡＢＣ　１２３\u200B\uFE0F'),'한글\nABC 123');
  assert.equal(cleanVideoText('앞→뒤\n10≤20'),'앞->뒤\n10<=20');
  assert.equal(cleanVideoText(cleanVideoText(ordinary+'🚀')),ordinary);
});
test('Spark import cleans narration, screen titles and captions while preserving speakers and times',()=>{
  const p=importEpisode({duration:5,title:'로켓 🚀',korean:'🎙️ 해설: 숫자 12개! 🚀\n[0~2초] 자막: 12개! ✨\n[2~4초] 덕이: "가자! 👍🏽"\n[4~5초] 화면 문구: 🚀',thumbnail:'ROCKET 123 🚀'});
  assert.equal(p.title,'로켓');assert.equal(p.narration,'숫자 12개!');assert.equal(p.thumbnail,'ROCKET 123');
  assert.equal(p.captions.length,2);assert.equal(p.captions[1].source,'dialogue');assert.equal(p.captions[1].start,2);assert.equal(p.captions[1].text,'가자!');validatePlan(p);
  const ass=subtitles({...p,thumbnail:'치약 짰더니 로켓? 🚀'});
  assert.ok(!ass.includes('🚀'));assert.ok(!ass.includes('치약 짰더니 로켓'));assert.ok(!ass.includes(',Title,'));assert.match(ass,/가자!/);assert.match(ass,/Kyobo Handwriting 2024/);
});
test('legacy drafts keep their media and text backup, reuse display-only timing and invalidate old results',()=>{
  const file=new File(['video'],'clip.mp4',{lastModified:1}),voice=new Blob(['voice']),result=new Blob(['result']);
  const old=makeDraft({plan:{...defaultPlan(),thumbnail:'로켓 🚀',captions:[{start:0,end:5,text:'가자! 🚀',source:'dialogue'}]},videos:[file],voiceBlob:voice,result,resultKey:'old-policy'});
  old.syncKey=draftModel.syncKey(old);
  const next=draftModel.restoreDraft(old);
  assert.equal(next.videos[0],file);assert.equal(next.voiceBlob,voice);assert.equal(next.result,result);assert.equal(next.textBackup.thumbnail,'로켓 🚀');
  assert.equal(next.plan.captions[0].start,0);assert.equal(next.plan.captions[0].text,'가자!');assert.equal(next.syncKey,draftModel.syncKey(next));assert.equal(draftModel.resultIsCurrent(next),false);
  assert.equal(draftModel.restoreDraft(next),next);
  next.resultKey=draftModel.resultKey(next);assert.equal(draftModel.resultIsCurrent(next),true);
  assert.equal(draftModel.resultIsCurrent({...next,plan:{...next.plan,thumbnail:'다른 제목'}}),false);
  assert.equal(old.plan.thumbnail,'로켓 🚀');
});
test('draft stages and summaries are honest, lightweight and do not store empty work',()=>{
  assert.equal(draftModel.hasDraftContent(makeDraft()),false);
  const d=makeDraft({videos:[new File(['video'],'clip.mp4')]});
  assert.equal(draftModel.draftStage(d),'voice');d.syncKey=draftModel.syncKey(d);assert.equal(draftModel.draftStage(d),'captions');
  d.result=new Blob(['result']);d.resultKey=draftModel.resultKey(d);assert.equal(draftModel.draftStage(d),'result');
  const summary=draftModel.summarizeDraft(d,5);assert.equal(summary.updatedAt,5);assert.ok(!('videos' in summary));assert.ok(!('result' in summary));assert.ok(JSON.stringify(summary).length<500);
  assert.match(draftModel.draftProgress({id:'legacy',title:'과거'}).label,/확인 필요/);
  assert.equal(draftModel.draftStage({...d,plan:{...d.plan,duration:15}}),'videos');
});
test('only exact history identities connect edits; one picture is not a complete image set',()=>{
  const item={id:'h1',duration:5,result:JSON.stringify({clips:[{imageTitle:'a'},{imageTitle:'b'}]})};
  assert.equal(recordProgress(item).action,'작업 확인하기');
  assert.equal(recordProgress(item,{imageTitles:['a','unrelated']}).action,'남은 사진 1장 만들기');
  assert.equal(recordProgress(item,{imageTitles:['a','b']}).action,'Kling 자료 확인');
  const d=draftModel.summarizeDraft(makeDraft({id:recordDraftId(item),videos:[new File(['v'],'a.mp4')]}));
  assert.equal(recordProgress(item,undefined,d).action,'음성·자막 준비');
  assert.equal(recordProgress(item,undefined,{...d,id:'independent-uuid'}).target,'history');
  assert.equal(recordDraftId({...item,editorKey:'explicit'}),'episode-explicit');
});
test('IndexedDB keeps legacy drafts and Blobs, commits summaries atomically and skips blank drafts',async()=>{
 const {IDBFactory}=require('fake-indexeddb');global.indexedDB=new IDBFactory();
 const {editorStore,persistDraft}=require(path.join(compiled,'src/editor/storage.js'));
 const old=makeDraft({id:'legacy',plan:{...defaultPlan(),title:'과거'},result:new Blob(['old'])});
 await editorStore('legacy',old);await editorStore('list',[{id:'legacy',title:'과거'}]);await editorStore('current','legacy');
 await persistDraft(makeDraft());assert.equal((await editorStore('list')).length,1);assert.equal(await editorStore('current'),'legacy');
 const a=makeDraft({id:'a',plan:{...defaultPlan(),title:'A'},videos:[new File(['video'],'a.mp4',{lastModified:1})]});
 const b=makeDraft({id:'b',plan:{...defaultPlan(),title:'B'}});
 await Promise.all([persistDraft(a,1),persistDraft(b,2)]);
 const list=await editorStore('list');assert.equal(list.length,3);assert.equal(list.find(s=>s.id==='legacy').version,undefined);
 assert.equal((await editorStore('a')).videos[0].size,5);assert.equal(await (await editorStore('legacy')).result.text(),'old');
 assert.ok(list.filter(s=>s.version===1).every(s=>!('videos'in s)&&!('result'in s)));
});
test('v1 picture store upgrades without losing images and indexes only an opened record',async()=>{
 const {IDBFactory,IDBObjectStore}=require('fake-indexeddb');global.indexedDB=new IDBFactory();global.window=new EventTarget();
 const original={images:{a:'data:image/png;base64,AQID',b:''}};
 await new Promise((resolve,reject)=>{const r=indexedDB.open(session.accountKey('pov_director_db'),1);r.onupgradeneeded=()=>r.result.createObjectStore('media');r.onerror=()=>reject(r.error);r.onsuccess=()=>{const database=r.result,tx=database.transaction('media','readwrite');tx.objectStore('media').put(original,'legacy-record');tx.oncomplete=()=>{database.close();resolve();};};});
 const {db}=require(path.join(compiled,'src/utils/db.js'));
 const calls=[],getAll=IDBObjectStore.prototype.getAll;
 IDBObjectStore.prototype.getAll=function(...args){calls.push(this.name);return getAll.apply(this,args);};
 try {
   assert.deepEqual(await db.summaries(),{});assert.deepEqual(await db.get('legacy-record'),original);
   assert.deepEqual(await db.summaries(),{'legacy-record':{imageTitles:['a']}});
   assert.ok(calls.every(name=>name==='summaries'),'must not scan image Blobs');
   await db.set('second',{images:{x:'data:image/png;base64,AQID'}});await db.delete('second');assert.equal((await db.summaries()).second,undefined);
   assert.deepEqual(await db.get('legacy-record'),original);
 } finally {IDBObjectStore.prototype.getAll=getAll;}
});
test('browser media, drafts and history stay with their project and UID across account switches',async()=>{
  global.indexedDB=new (require('fake-indexeddb').IDBFactory)();
  global.window=new EventTarget();
  const paths=[sessionPath,path.join(compiled,'src/editor/storage.js'),path.join(compiled,'src/utils/db.js')];
  const previous=paths.map(file=>require.cache[file]);
  const tab=()=>{
    for(const file of paths)delete require.cache[file];
    const [scope,editor,media]=paths.map(file=>require(file));
    return {scope,editor,db:media.db};
  };
  try {
    const a=tab();assert.throws(()=>a.scope.accountKey('pov_director_history'),/로그인/);
    assert.ok(a.scope.bindAccount('project-a','user-1'));
    const historyKey=a.scope.accountKey('pov_director_history');
    const recentKey=a.scope.accountKey('orihani-recent-work');
    assert.notEqual(historyKey,'pov_director_history');assert.notEqual(recentKey,'orihani-recent-work');
    await a.editor.editorStore('active',new Blob(['A']));
    await a.db.set('work',{images:{first:'image-A'}});
    assert.equal(a.scope.bindAccount('project-a',null),false);
    assert.equal(a.scope.bindAccount('project-a','user-2'),false);
    const b=tab();assert.ok(b.scope.bindAccount('project-a','user-2'));
    assert.notEqual(b.scope.accountKey('pov_director_history'),historyKey);
    assert.equal(await b.editor.editorStore('active'),undefined);assert.deepEqual(await b.db.summaries(),{});
    await a.db.setImages('work',{late:'finished for A'});
    await b.db.clear();await b.editor.editorStore('active','B');
    const c=tab();c.scope.bindAccount('project-b','user-1');
    assert.notEqual(c.scope.accountKey('orihani-recent-work'),recentKey);assert.equal(await c.editor.editorStore('active'),undefined);
    const restored=tab();restored.scope.bindAccount('project-a','user-1');
    assert.equal(await (await restored.editor.editorStore('active')).text(),'A');
    assert.deepEqual((await restored.db.get('work')).images,{first:'image-A',late:'finished for A'});
  } finally {paths.forEach((file,i)=>{if(previous[i])require.cache[file]=previous[i];else delete require.cache[file];});}
});
const { subtitles, render, command, inspect } = require(path.join(compiled, 'server/editor/render.js'));
const { audioResponse } = require(path.join(compiled, 'server/editor/routes.js'));
const workPackage=require(path.join(compiled,'src/workflow/package.js'));
const {parseWeekly}=require(path.join(compiled,'src/workflow/weekly.js'));
const {newestWeekly,createWeeklyReader}=require(path.join(compiled,'server/workflow/weekly.js'));
const weeklyFile=(date,id='a'.repeat(25))=>({id,name:`[${date}] 3D 오리 삼총사 릴스 개그 시리즈 주간 패키지.md`,mimeType:'application/vnd.google-apps.document'});
const weeklyText='[에피소드 1: 5초 테스트]\n1. 시나리오\n오원장 등장\n2. 한글 나레이션 및 자막\n나레이션: 아침이다.\n3. 제목 및 해시태그\n아침 #밈\n4. 썸네일 추천 문구\n아침';
test('latest weekly uses valid filename dates, not a recently edited old document',()=>{
 assert.equal(newestWeekly([{...weeklyFile('2026-08-30'),modifiedTime:'2026-09-11'},weeklyFile('2026-09-06','b'.repeat(25)),weeklyFile('2026-02-30'),{...weeklyFile('2027-01-01'),mimeType:'application/pdf'}]).id,'b'.repeat(25));
 assert.throws(()=>newestWeekly([weeklyFile('2026-02-30')]));
});
test('weekly reader paginates, coalesces requests, caches and refreshes without AI',async()=>{
 let calls=0,time=100000;const urls=[];
 const read=createWeeklyReader({key:()=> 'test-only',now:()=>time,fetch:async(url,options)=>{
  calls++;urls.push(String(url));assert.equal(options.headers['x-goog-api-key'],'test-only');
  if(String(url).includes('/export'))return new Response(weeklyText);
  return Response.json(String(url).includes('pageToken=next')?{files:[weeklyFile('2026-09-06','b'.repeat(25))]}:{files:[weeklyFile('2026-08-30')],nextPageToken:'next'});
 }});
 const [a,b]=await Promise.all([read(),read()]);assert.equal(a,b);assert.equal(a.date,'2026-09-06');assert.equal(a.episodeCount,1);assert.equal(calls,3);
 await read();assert.equal(calls,3);time+=6000;await read(true);assert.equal(calls,6);assert.ok(urls.every(url=>!url.includes('test-only')));
});
test('public Docs export never forwards credentials and rejects foreign redirects',async()=>{
 const read=createWeeklyReader({key:()=> 'test-only',fetch:async(url,options)=>{
  if(String(url).includes('/drive/v3/files?'))return Response.json({files:[weeklyFile('2026-09-06')]});
  if(String(url).includes('googleapis.com'))return new Response('',{status:403});
  assert.equal(options.headers,undefined);assert.equal(options.credentials,'omit');
  if(String(url).includes('docs.google.com'))return new Response('',{status:302,headers:{location:'https://doc-test.googleusercontent.com/export'}});
  return new Response(weeklyText);
 }});assert.equal((await read()).episodeCount,1);
 const bad=createWeeklyReader({key:()=> 'test-only',fetch:async(url)=>String(url).includes('/drive/v3/files?')?Response.json({files:[weeklyFile('2026-09-06')]}):String(url).includes('googleapis.com')?new Response('',{status:403}):new Response('',{status:302,headers:{location:'https://evil.example/export'}})});
 await assert.rejects(bad(),/지원하지 않는/);
});
test('invalid latest text does not select an older document and failed imports remain retryable',async()=>{
 let valid=false;const downloaded=[];
 const read=createWeeklyReader({key:()=> 'test-only',fetch:async(url)=>{
  if(String(url).includes('/drive/v3/files?'))return Response.json({files:[weeklyFile('2026-08-30'),weeklyFile('2026-09-06','b'.repeat(25))]});
  downloaded.push(String(url));return new Response(valid?weeklyText:'<html>sign in</html>');
 }});
 await assert.rejects(read(),/텍스트로/);assert.equal(downloaded.length,1);assert.ok(downloaded[0].includes('b'.repeat(25)));
 valid=true;assert.equal((await read()).date,'2026-09-06');
 const huge=createWeeklyReader({key:()=> 'test-only',fetch:async(url)=>String(url).includes('/drive/v3/files?')?Response.json({files:[weeklyFile('2026-09-06')]}):new Response('x'.repeat(1000001))});
 await assert.rejects(huge(),/너무 큽니다/);
});
test('portable work preserves source and pictures; invalid data and wrong duration are rejected',()=>{
 const item={id:'record-1',timestamp:1,characterId:'owonjang',duration:5,result:JSON.stringify({title:'제목',clips:[2,3].map((n,i)=>({title:'장면',imageTitle:'사진'+i,imagePrompt:'image',videoPrompt:`OUTPUT SPECS: ${n}s`}))}),episode:{duration:5,title:'원본 제목',scenario:'오원장: "일어나!"',korean:'나레이션: 아침이다.',thumbnail:'아침',caption:'아침 #밈'}};
 const images={'사진0':'data:image/png;base64,AQID'};
 const raw=workPackage.makePackage(item,images),data=workPackage.readPackage(raw);
 assert.equal(data.item.episode.korean,item.episode.korean);assert.deepEqual(data.images,images);
 assert.equal(workPackage.editorEpisode(item).korean,'나레이션: 아침이다.');
 assert.equal(workPackage.editorEpisode({...item,episode:undefined}).korean,'');
 assert.notEqual(workPackage.importIdentity(item,[item]).id,item.id);
 assert.equal(workPackage.importIdentity(item,[]).id,item.id);
 assert.throws(()=>workPackage.makePackage({...item,duration:99},images));
 assert.throws(()=>workPackage.makePackage({...item,duration:15},images));
 assert.throws(()=>workPackage.makePackage(item,{'사진0':'https://example.com/image.png'}));
 assert.throws(()=>workPackage.makePackage(item,{'다른 기록 사진':'data:image/png;base64,AQID'}));
 assert.throws(()=>workPackage.makePackage(item,{'사진0':'data:image/svg+xml;base64,AQID'}));
 for(const patch of [{title:{wrong:true}},{hashtags:'not a list'}])assert.throws(()=>workPackage.makePackage({...item,result:JSON.stringify({...JSON.parse(item.result),...patch})},images));
 const duplicated=JSON.parse(item.result);duplicated.clips[1].imageTitle=duplicated.clips[0].imageTitle;
 assert.throws(()=>workPackage.makePackage({...item,result:JSON.stringify(duplicated)},images));
});
test('mobile weekly import keeps explicit narration and derives two episode durations',()=>{
 const make=(id,n)=>`[에피소드 ${id}: ${n}초 테스트]\n1. 시나리오\n오원장: "일어나!"\n2. 한글 나레이션 및 자막\n나레이션: 아침이다.\n자막: 아침\n3. 제목 및 해시태그\n아침 #밈\n4. 썸네일 추천 문구\n아침이다`;
 const episodes=parseWeekly(make(1,5)+'\n'+make(2,15));
 assert.equal(episodes.length,2);assert.deepEqual(episodes.map(e=>e.duration),[5,15]);
 assert.equal(episodes[0].characters[0],'owonjang');
 assert.equal(importEpisode(episodes[0]).narration,'아침이다.');
 assert.throws(()=>parseWeekly('부족한 문서'));
});
// Same Google Docs table structure as serial packages; these are synthetic lines.
const serialRows=[
 ['장면 1 (0~4초)','오원장 대사','같이 출발하자.'],['장면 1 (0~4초)','화면 자막','같이 출발하자.'],
 ['장면 2 (4~8초)','덕이 대사','잠깐만요!'],['장면 2 (4~8초)','화면 자막','잠깐만요!'],
 ['장면 3 (8~11초)','(무대사)','우산이 뒤집혔다!'],
 ['장면 4 (11~15초)','소미 대사','다음에는 날씨부터 보죠.'],['장면 4 (11~15초)','화면 자막','다음에는 날씨부터 보죠.']
];
const tableText=rows=>['시점','캐릭터','내용',...rows.flat()].join('\r\n\t');
const serialWeekly=[1,2,3].map(n=>`🐥 [에피소드 ${n}] ${n}화 작은 산책 (이어지는 일상)\n1. 시나리오\n${[4,4,3,4].map((s,i)=>`[장면 ${i+1} (${s}초)]: 오원장, 덕이, 소미의 산책 장면 ${i+1}.`).join('\n')}\n2. 한글 대사 및 자막\n${tableText(serialRows)}\n3. 영어 자막\nEnglish screen text only.\n4. 제목 및 해시태그\n${n}화 작은 산책 #일상\n5. 썸네일 추천 문구\n${n}화 작은 산책`).join('\n');
const scenarioTableRows=[['순서','시간','장면 설명 및 발화 상태'],...[4,4,3,4].map((seconds,i)=>[`장면 ${i+1}`,`${seconds}초`,'오원장과 덕이가 산책한다. (덕이 발화)'])];
const scenarioTableForms=rows=>[
 rows.flat().join('\r\n\t'),
 rows.map(r=>r.join('\t')).join('\n'),
 [rows[0],['---','---','---'],...rows.slice(1)].map(r=>'| '+r.join(' | ')+' |').join('\n')
];
const withScenarioTable=table=>serialWeekly.replace(/(1\. 시나리오\n)[\s\S]*?(\n2\. 한글)/g,(_,start,end)=>start+table+end);
test('Docs, TSV and Markdown scenario tables infer every episode duration without changing source content',()=>{
 for(const table of scenarioTableForms(scenarioTableRows)){
  const episodes=parseWeekly(withScenarioTable(table));
  assert.deepEqual(episodes.map(e=>e.duration),[15,15,15]);
  assert.equal(episodes[0].scenario,table.replace(/\r\n?/g,'\n').trim());
  assert.ok(episodes.every(e=>e.characters.includes('owonjang')&&e.characters.includes('deoki')));
  const plan=importEpisode(episodes[0]);validatePlan(plan);
  assert.equal(plan.narration,'');assert.equal(plan.captions[0].text,'같이 출발하자.');
 }
 const ranges=scenarioTableRows.map((r,i)=>i?[r[0],`${[0,4,8,11][i-1]}~${[4,8,11,15][i-1]}초`,r[2]]:r);
 assert.deepEqual(parseWeekly(withScenarioTable(scenarioTableForms(ranges)[0])).map(e=>e.duration),[15,15,15]);
 const short=[scenarioTableRows[0],['장면 1','2초','덕이가 걷는다.'],['장면 2','3초','오원장이 손을 흔든다.']];
 assert.deepEqual(parseWeekly(withScenarioTable(scenarioTableForms(short)[0])).map(e=>e.duration),[5,5,5]);
});
test('scenario timing tables reject incomplete rows, wrong totals and duplicate or missing scenes',()=>{
 const invalid=[
  scenarioTableRows.map((r,i)=>i===3?[r[0],'2초',r[2]]:r),
  scenarioTableRows.filter((_,i)=>i!==2),
  scenarioTableRows.map((r,i)=>i===2?['장면 1',r[1],r[2]]:r),
  scenarioTableRows.map((r,i)=>i===2?[r[0],'',r[2]]:r),
  scenarioTableRows.map((r,i)=>i===4?[r[0],r[1],'']:r),
  scenarioTableRows.map((r,i)=>i===2?[r[0],'나중에',r[2]]:r)
 ];
 for(const rows of invalid)for(const table of scenarioTableForms(rows))assert.throws(()=>parseWeekly(withScenarioTable(table)),/영상 길이/);
});
test('latest weekly Drive read accepts exported scenario tables and returns all three episodes',async()=>{
 const raw=withScenarioTable(scenarioTableForms(scenarioTableRows)[0]);
 const read=createWeeklyReader({key:()=> 'test-only',fetch:async url=>String(url).includes('/export')?new Response(raw):Response.json({files:[weeklyFile('2026-09-14')]})});
 const latest=await read();assert.equal(latest.episodeCount,3);assert.equal(latest.text,raw);
 assert.deepEqual(parseWeekly(latest.text).map(e=>e.duration),[15,15,15]);
});
test('three serial episodes infer 15 seconds from scenes and preserve source dialogue for planning',()=>{
 const {episodePrompt}=require(path.join(compiled,'src/workflow/weekly.js'));
 const episodes=parseWeekly(serialWeekly);
 assert.deepEqual(episodes.map(e=>e.duration),[15,15,15]);
 for(const [i,e]of episodes.entries()){
  assert.match(e.title,new RegExp(`${i+1}화 작은 산책`));assert.equal(e.thumbnail,`${i+1}화 작은 산책`);
  assert.ok(e.characters.includes('nurse'));assert.ok(e.korean.includes('오원장 대사'));assert.ok(!e.korean.includes('English screen'));
  const input=episodePrompt(e);assert.ok(input.includes(e.title));assert.ok(input.includes(e.scenario));assert.ok(input.includes(e.korean));
  const p=importEpisode(e);validatePlan(p);
  assert.equal(p.narration,'');assert.equal(p.captions.length,4);
  assert.deepEqual(p.captions.map(c=>[c.start,c.end,c.source]),[[0,4,'dialogue'],[4,8,'dialogue'],[8,11,'screen'],[11,15,'dialogue']]);
  assert.deepEqual(p.captions.map(c=>c.text),['같이 출발하자.','잠깐만요!','우산이 뒤집혔다!','다음에는 날씨부터 보죠.']);
 }
});
test('Docs export, TSV and Markdown dialogue tables produce the same captions without duplicate rows',()=>{
 const forms=[tableText(serialRows),[['시점','캐릭터','내용'],...serialRows].map(r=>r.join('\t')).join('\n'),['| 시점 | 캐릭터 | 내용 |','| --- | --- | --- |',...serialRows.map(r=>'| '+r.join(' | ')+' |')].join('\n')];
 const plans=forms.map(korean=>importEpisode({duration:15,korean}));
 plans.forEach(p=>{validatePlan(p);assert.equal(p.narration,'');assert.deepEqual(p.captions,plans[0].captions);});
 const reversed=importEpisode({duration:15,korean:tableText([serialRows[1],serialRows[0],...serialRows.slice(2)])});
 assert.deepEqual(reversed.captions,plans[0].captions);
});
test('table narration is explicit; screen-only and repeated dialogue text keep their own times',()=>{
 const p=importEpisode({duration:15,korean:tableText([
  ['장면 1 (0~4초)','해설','비가 왔다.'],['장면 1 (0~4초)','화면 자막','비가 왔다.'],
  ['장면 2 (4~8초)','덕이 대사','네!'],['장면 3 (8~11초)','덕이 대사','네!'],
  ['장면 4 (11~15초)','(무대사)','집으로 돌아갔다.']
 ])});
 validatePlan(p);assert.equal(p.narration,'비가 왔다.');assert.equal(p.captions.filter(c=>c.text==='네!').length,2);
 assert.equal(p.captions.at(-1).source,'screen');
 assert.throws(()=>importEpisode({duration:15,korean:tableText([['장면 1 (0~4초)','덕이 대사']])}),/대사 표/);
 assert.throws(()=>importEpisode({duration:15,korean:tableText([['장면 1 (4~0초)','덕이 대사','말']])}),/대사 표/);
});
test('duration-free headings require usable scene durations and never silently omit a broken episode',()=>{
 assert.throws(()=>parseWeekly(serialWeekly.replace('[장면 3 (3초)]','[장면 3 (2초)]')),/영상 길이/);
 assert.throws(()=>parseWeekly(serialWeekly.replace('[장면 1 (4초)]','[장면 2 (4초)]')),/영상 길이/);
 assert.throws(()=>parseWeekly(serialWeekly.replace('[에피소드 2]','[에피소드 2: 30초]')),/5초 또는 15초/);
 assert.deepEqual(parseWeekly(weeklyText+'\n'+serialWeekly).map(e=>e.duration),[5,15,15,15]);
 const ranges=serialWeekly.replace(/\[장면 ([1-4]) \(\d초\)\]/g,(_,n)=>`[장면 ${n} (${[0,4,8,11][n-1]}~${[4,8,11,15][n-1]}초)]`);
 assert.deepEqual(parseWeekly(ranges).map(e=>e.duration),[15,15,15]);
});
test('latest Drive package reports three serial episodes and retains their raw table text',async()=>{
 const read=createWeeklyReader({key:()=> 'test-only',fetch:async url=>String(url).includes('/export')?new Response(serialWeekly):Response.json({files:[weeklyFile('2026-09-06'),weeklyFile('2026-09-13','b'.repeat(25))]})});
 const latest=await read();assert.equal(latest.date,'2026-09-13');assert.equal(latest.episodeCount,3);assert.equal(latest.text,serialWeekly);
 assert.deepEqual(parseWeekly(latest.text).map(e=>e.duration),[15,15,15]);
});

test('REST model_output audio is joined into a playable 24kHz WAV', () => {
  const first = Buffer.from([1, 0, 2, 0]), second = Buffer.from([3, 0]);
  const result = audioResponse({ steps: [
    { type: 'user_input', content: [{ type: 'audio', data: 'ignored' }] },
    { type: 'model_output', content: [{ type: 'text', text: 'ignored' }, ...[first, second].map(p => ({type:'audio', mime_type:'audio/pcm;rate=24000', data:p.toString('base64')}))] }
  ] });
  assert.equal(result.toString('ascii',0,4),'RIFF'); assert.equal(result.readUInt32LE(24),24000);
  assert.deepEqual(result.subarray(44),Buffer.concat([first,second]));
  assert.throws(() => audioResponse({steps:[]}), /오디오가/);
  assert.throws(() => audioResponse({steps:[{type:'model_output',content:[{type:'audio',mime_type:'audio/mp3',data:'AQACAA=='}]}]}), /음성 형식/);
});
test('invalid, overlapping and overlong caption times are rejected', () => {
  for (const captions of [[{start:0,end:6,text:'가'}], [{start:0,end:3,text:'가'},{start:2,end:5,text:'나'}], [{start:NaN,end:2,text:'가'}]]) assert.throws(() => validatePlan({...defaultPlan(), captions}));
});
test('5 second source preserves narration and original caption times', () => {
  const p = importEpisode({ duration:5, title:'테스트', korean:'나레이션: 월요일 아침입니다.\n[0~2초] 일어나!\n[2~4초] 벽이 날아갔다.', thumbnail:'월요일 아침\nMonday morning' });
  assert.equal(p.narration, '월요일 아침입니다.'); assert.equal(p.captions.length,2); assert.equal(p.captions[1].end,4); assert.equal(p.thumbnail,'월요일 아침\nMonday morning'); validatePlan(p);
});
test('weekly scene paragraphs preserve dialogue windows, remove silence and merge subtitle mirrors',()=>{
 const korean='[장면 1 (0~4초)]\n(무대사)\n화면 자막: (무대사)\n\n[장면 2 (4~8초)]\n오원장 대사: 나도 집 생겼다.\n화면 자막: 나도 집 생겼다.\n\n[장면 3 (8~11초)]\n소미 대사: 냉방은 제가 맡을게요.\n화면 자막: 냉방은 제가 맡을게요.\n\n[장면 4 (11~15초)]\n화면 자막: 마당까지 생겼네요.\n덕이 대사: 마당까지 생겼네요.';
 const p=importEpisode({duration:15,title:'비밀 기지',korean,thumbnail:'10화 비밀 기지'});
 validatePlan(p);assert.equal(p.narration,'');
 assert.deepEqual(p.captions.map(c=>[c.start,c.end,c.text,c.source]),[[4,8,'나도 집 생겼다.','dialogue'],[8,11,'냉방은 제가 맡을게요.','dialogue'],[11,15,'마당까지 생겼네요.','dialogue']]);
 const ass=subtitles(p);assert.ok(!ass.includes('무대사'));assert.ok(!ass.includes('비밀 기지'));
 assert.match(ass,/0:00:04.00,0:00:08.00,Caption/);
 assert.match(ass,/0:00:11.00,0:00:15.00,Caption/);
});
test('ASS excludes title overlays while preserving caption timing and escaping', () => {
  const text = subtitles({...defaultPlan(),thumbnail:'첫 화면',captions:[{start:0,end:5,text:'{\\pos(0,0)} 자막'}]});
  assert.ok(!text.includes('첫 화면'));assert.ok(!text.includes(',Title,'));assert.match(text,/0:00:00.00,0:00:05.00,Caption/); assert.match(text,/pos\(540,1440\)/); assert.ok(!text.includes('{\\pos(0,0)}'));
});
test('title-free rendering invalidates only finished output, including legacy summaries', () => {
  const d=makeDraft({plan:{...defaultPlan(),narration:'아침이다.'},videos:[new File(['video'],'clip.mp4',{lastModified:1})],voiceBlob:new Blob(['voice']),result:new Blob(['previous result'])});
  d.voiceKey=draftModel.voiceKey(d);d.syncKey=draftModel.syncKey(d);
  d.resultKey=JSON.stringify([5,1,d.plan,d.voiceKey,[[d.videos[0].name,d.videos[0].size,d.videos[0].lastModified]]]);
  const restored=draftModel.restoreDraft(d);
  assert.equal(restored,d);assert.equal(draftModel.voiceIsCurrent(restored),true);
  assert.equal(restored.syncKey,draftModel.syncKey(restored));assert.equal(draftModel.draftStage(restored),'captions');
  assert.equal(draftModel.resultIsCurrent(restored),false);assert.equal(restored.result,d.result);
  const oldSummary={...draftModel.summarizeDraft(d),state:'result',renderVersion:undefined};
  assert.match(draftModel.draftProgress(oldSummary).label,/이전 완성본/);
  d.resultKey=draftModel.resultKey(d);
  assert.equal(draftModel.draftProgress(draftModel.summarizeDraft(d)).label,'완성됨');
});
test('caption sizes are independent and wrapping preserves words and explicit line breaks', () => {
  const {fitVideoText}=require(path.join(compiled,'server/editor/typography.js'));
  const short={start:0,end:2,text:'월요일 아침 알람 끄려다'};
  const first=ass=>ass.split('\n').find(line=>line.startsWith('Dialogue:')&&line.includes(',Caption,'));
  assert.equal(first(subtitles({...defaultPlan(),captions:[short]})),first(subtitles({...defaultPlan(),captions:[short,{start:2,end:5,text:'긴 자막이 들어와도 다른 자막의 크기는 줄어들지 않고 그대로 유지되어야 합니다.'}]})));
  const phrase='Trying to turn off Monday alarm';
  const wrapped=fitVideoText(phrase,400);
  assert.equal(wrapped.text.split('\\N').join(' '),phrase);assert.ok(wrapped.text.includes('\\N'));
  assert.equal(fitVideoText('첫 줄\n둘째 줄',400).text,'첫 줄\\N둘째 줄');
  assert.ok(fitVideoText('안녕!',400).size<=150);
});
test('actual font renders captions in the safe area with no title pixels', {skip:!process.env.FFMPEG_PATH}, () => {
  const {execFileSync}=require('node:child_process');
  const examples=[
    ['치약 짰더니 로켓?','월요일 아침 알람 끄려다'],
    ['알람 껐더니...?\nTurned off alarm...?','월요일 아침 알람 끄려다\nTrying to turn off\nMonday alarm'],
    ['WWWWW iiiii 123!?','아주긴한글문장과VeryLongEnglishWord12345가있어도화면을벗어나지않습니다.']
  ];
  for(const [index,[thumbnail,text]] of examples.entries()) {
    fs.writeFileSync(path.join(compiled,'text-size.ass'),subtitles({...defaultPlan(),thumbnail,captions:[{start:0,end:5,text}]}));
    const pixels=execFileSync(process.env.FFMPEG_PATH,['-v','error','-f','lavfi','-i','color=black:s=1080x1920','-vf','ass=text-size.ass','-frames:v','1','-threads','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{cwd:compiled,maxBuffer:8e6});
    assert.equal(pixels.length,1080*1920*3);
    for(const [from,to,center] of [[0,960,480],[960,1920,1440]]) {
      let left=1080,right=-1,top=1920,bottom=-1;
      for(let y=from;y<to;y++)for(let x=0;x<1080;x++) {
        const i=(y*1080+x)*3;
        if(Math.max(pixels[i],pixels[i+1],pixels[i+2])>60) {left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}
      }
      if(from===0){assert.equal(right,-1,'no title pixels above captions');continue;}
      assert.ok(right>left,'text must be visible');
      assert.ok(left>=132&&right<=948,`example ${index}: horizontal bounds ${left}..${right}`);
      if(index<2)assert.ok(right-left>=740,`example ${index}: text remains too small (${right-left}px)`);
      assert.ok(Math.abs((top+bottom)/2-center)<45,'vertical position must stay fixed');
    }
  }
});

test('real render: silent source, audio source, narration mixing and 15s concat', { skip: !process.env.FFMPEG_PATH, timeout:240000 }, async () => {
  const dir = path.join(compiled, 'media'); fs.mkdirSync(dir,{recursive:true}); const ff = process.env.FFMPEG_PATH;
  await command(ff,['-y','-f','lavfi','-i','color=c=0x67514a:s=360x640:r=30','-f','lavfi','-i','sine=frequency=220:sample_rate=48000','-t','5','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','source.mp4'],dir);
  await command(ff,['-y','-f','lavfi','-i','sine=frequency=880:sample_rate=24000','-t','4.5','voice.wav'],dir);
  const p = {...defaultPlan(),thumbnail:'치약 짰더니 로켓? 🚀',captions:[{start:0,end:2,text:'첫 번째 자막입니다. 👨‍👩‍👧‍👦'},{start:2,end:5,text:'마지막 음성과 자막을 확인합니다. ✨'}]};
  await render(p,[path.join(dir,'source.mp4')],path.join(dir,'voice.wav'),dir);
  const meta = await inspect('finished.mp4',dir); assert.equal(meta.audio,true); assert.ok(Math.abs(meta.duration-5)<0.1);
  const stats = await command(ff,['-i','finished.mp4','-vn','-af','astats','-f','null','-'],dir); assert.ok(/RMS level dB: -(?!inf)\d/.test(stats));
  await command(ff,['-y','-ss','0.5','-i','finished.mp4','-frames:v','1','preview.png'],dir);
  fs.copyFileSync(path.join(dir,'finished.mp4'),path.join(dir,'verified-5s.mp4'));
  await assert.rejects(render({...p,voiceSpeed:0.8},[path.join(dir,'source.mp4')],path.join(dir,'voice.wav'),dir), /나레이션이 영상보다/);
  await render({...p,originalVolume:0,dialogueRanges:[{start:1.5,end:2}],voiceSegments:[{sourceStart:0,sourceEnd:1.5,start:0},{sourceStart:1.5,sourceEnd:4.5,start:2}]},[path.join(dir,'source.mp4')],path.join(dir,'voice.wav'),dir);
  const preserved = await command(ff,['-ss','1.6','-t','0.2','-i','finished.mp4','-vn','-af','astats','-f','null','-'],dir); assert.ok(/RMS level dB: -(?!inf)\d/.test(preserved));
  await render({...p,narration:'',originalVolume:1},[path.join(dir,'source.mp4')],undefined,dir);
  assert.equal((await inspect('finished.mp4',dir)).audio,true);
  const files=[];
  for(const [i,n] of [4,4,3,4].entries()) { const name=`source${i}.mp4`; await command(ff,['-y','-i','source.mp4','-t',String(n),'-an','-c:v','copy',name],dir); files.push(path.join(dir,name)); }
  await render({...p,duration:15,originalVolume:0},files,path.join(dir,'voice.wav'),dir);
  const long=await inspect('finished.mp4',dir); assert.equal(long.audio,true); assert.ok(Math.abs(long.duration-15)<0.1);
  fs.copyFileSync(path.join(dir,'finished.mp4'),path.join(dir,'verified-15s.mp4'));
});

test('real Kling 4.0 render accepts one 15s or 30s video, including late captions and original audio', { skip: !process.env.FFMPEG_PATH, timeout:180000 }, async () => {
  const dir=path.join(compiled,'kling4-media');fs.mkdirSync(dir,{recursive:true});const ff=process.env.FFMPEG_PATH;
  for(const duration of [15,30]){
    await command(ff,['-y','-f','lavfi','-i','color=c=0x67514a:s=180x320:r=24','-f','lavfi','-i','sine=frequency=330:sample_rate=48000','-t',String(duration),'-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','source.mp4'],dir);
    const p={...defaultPlan(),duration,videoLayout:'single',originalVolume:1,captions:[{start:duration-2,end:duration,text:'마지막 장면'}]};
    await render(p,[path.join(dir,'source.mp4')],undefined,dir);
    const meta=await inspect('finished.mp4',dir);assert.equal(meta.audio,true);assert.ok(Math.abs(meta.duration-duration)<0.1);
    fs.copyFileSync(path.join(dir,'finished.mp4'),path.join(dir,`verified-${duration}s.mp4`));
    if(duration===30)await assert.rejects(()=>render({...p,videoLayout:'legacy-clips'},[path.join(dir,'source.mp4')],undefined,dir),/30초/);
  }
});

const { spokenNumbers, parseWords, alignCaptions, scheduleNarration, placedWords } = require(path.join(compiled,'src/editor/speech.js'));
const {readSpeechAnalysis,sourceSpeechTimeline,alignSourceCaptions}=require(path.join(compiled,'src/editor/speech.js'));
const transcriptResult=annotations=>({status:'completed',steps:[{type:'model_output',content:[{type:'text',text:'안녕 친구야',annotations}]}]});
const annotation=(text,start_offset,end_offset)=>({type:'word_info',text,start_offset,end_offset});
test('explicit timestamp units and duration objects normalize without guessing numeric units',()=>{
 const result=transcriptResult([
  annotation('안녕',' 100ms ','0.800s'),
  annotation('친구야',{seconds:'1',nanos:100000000},{seconds:1,nanos:500000000}),
  annotation('.', '1.5s', '1.5s')
 ]);
 assert.deepEqual(readSpeechAnalysis(result,4),{words:[{text:'안녕',start:.1,end:.8},{text:'친구야',start:1.1,end:1.5}]});
 assert.deepEqual(parseWords(transcriptResult([annotation('안녕',{nanos:100000000},.8)])),[{text:'안녕',start:.1,end:.8}]);
 assert.ok(readSpeechAnalysis(transcriptResult([annotation('안녕',100,800)]),4).timingWarning);
});
test('unusable spoken timings require review and never become invented timings or silence',()=>{
 for(const [start,end] of [[null,.8],[undefined,.8],['00:00:01',2],[.8,.8],[1,.8],[-.1,.8],[0,Infinity],[0,61],[0,4.3],[{},.8],[{seconds:true},.8],[0,{seconds:0,nanos:1e9}]]) {
  const result=readSpeechAnalysis(transcriptResult([annotation('안녕',.1,.5),annotation('친구야',start,end)]),4);
  assert.ok(result.timingWarning,JSON.stringify([start,end]));assert.deepEqual(result.words,[]);
 }
 assert.ok(readSpeechAnalysis(transcriptResult([]),4).timingWarning);
 assert.ok(readSpeechAnalysis({status:'in_progress',steps:[]},4).timingWarning);
 assert.ok(readSpeechAnalysis({steps:[{type:'model_output',content:[null]}]},4).timingWarning);
 assert.ok(readSpeechAnalysis(transcriptResult([null]),4).timingWarning);
 assert.deepEqual(readSpeechAnalysis({status:'completed',steps:[{type:'model_output',content:[{text:'',annotations:[]}]}]},4),{words:[]});
});
test('one uncertain clip retains its captions and source audio while other clips still align',()=>{
 const failed=readSpeechAnalysis(transcriptResult([annotation('안녕',0,0)]),4);
 const timeline=sourceSpeechTimeline([
  {words:[{text:'출발',start:.2,end:1}]},failed,{words:[]},{words:[{text:'도착',start:.5,end:2}]}
 ],[4,4,3,4]);
 assert.deepEqual(timeline.uncertain,[{start:4,end:8,clip:2}]);
 assert.deepEqual(timeline.words,[{text:'출발',start:.2,end:1},{text:'도착',start:11.5,end:13}]);
 assert.ok(timeline.dialogueRanges.some(r=>r.start<=4&&r.end>=8));
 const captions=alignSourceCaptions([
  {text:'출발',start:0,end:4,source:'dialogue'},
  {text:'안녕 친구야',start:4,end:8,source:'dialogue'},
  {text:'도착',start:11,end:15,source:'dialogue'}
 ],timeline.words,timeline.uncertain);
 assert.deepEqual(captions.map(c=>[c.start,c.end]),[[.2,1],[4,8],[11.5,13]]);
 assert.match(captions[1].review,/2번 영상/);assert.equal(captions[0].review,undefined);assert.equal(captions[2].review,undefined);
 const original=makeDraft({plan:{...defaultPlan(),duration:15,captions,dialogueRanges:timeline.dialogueRanges},result:new Blob(['old result']),videos:[1,2,3,4].map(i=>new File(['video'],`clip${i}.mp4`,{lastModified:i}))});
 original.syncKey=draftModel.syncKey(original);original.resultKey=draftModel.resultKey(original);
 assert.equal(draftModel.resultIsCurrent(original),false);
 const reviewed={...original,plan:{...original.plan,captions:captions.map(c=>({...c,review:undefined}))}};
 assert.equal(draftModel.syncKey(reviewed),original.syncKey);assert.notEqual(draftModel.resultKey(reviewed),original.resultKey);
 validatePlan(reviewed.plan);
 const allUncertain=sourceSpeechTimeline([failed,failed,failed,failed],[4,4,3,4]);
 assert.deepEqual(allUncertain.dialogueRanges,[{start:0,end:15}]);
 assert.throws(()=>scheduleNarration([{text:'해설',start:0,end:.5}],15,allUncertain.dialogueRanges,1),/부족/);
 assert.throws(()=>sourceSpeechTimeline([failed],[4,4,3,4]),/모든 영상/);
});
test('transcription timing failure returns reviewable metadata after exactly one request',async t=>{
 const renderer=require(path.join(compiled,'server/editor/render.js'));
 const {transcribe}=require(path.join(compiled,'server/editor/transcribe.js'));
 const dir=fs.mkdtempSync(path.join(compiled,'transcribe-'));
 const previousKey=process.env.GEMINI_API_KEY;process.env.GEMINI_API_KEY='unit-test-only';
 let requests=0,meta={duration:4.04,audio:true,video:true},httpStatus=200;
 t.mock.method(renderer,'inspect',async()=>meta);
 t.mock.method(renderer,'command',async()=>{fs.writeFileSync(path.join(dir,'analysis.wav'),Buffer.from('test wav'));return '';});
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  requests++;assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/interactions');
  const body=JSON.parse(options.body);assert.deepEqual(body.generation_config.transcription_config.mode,{type:'verbatim',timestamp_granularities:['word']});
  return Response.json(transcriptResult([annotation('안녕',0,0)]),{status:httpStatus});
 });
 try {
  const analysis=await transcribe('test.mp4',dir,new AbortController().signal,4);
  assert.equal(requests,1);assert.ok(analysis.timingWarning);assert.deepEqual(analysis.words,[]);
  httpStatus=429;await assert.rejects(()=>transcribe('test.mp4',dir,new AbortController().signal,4),/429/);assert.equal(requests,2);
  meta={...meta,audio:false};assert.deepEqual(await transcribe('test.mp4',dir,new AbortController().signal,4),{words:[],model:'no-audio'});assert.equal(requests,2);
  for(const duration of [12,15,30]){meta={duration:duration+0.04,audio:false,video:true};assert.deepEqual(await transcribe('test.mp4',dir,new AbortController().signal,duration),{words:[],model:'no-audio'});}
  meta={duration:31,audio:false,video:true};await assert.rejects(()=>transcribe('test.mp4',dir,new AbortController().signal,30),/30초/);
 } finally {if(previousKey===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=previousKey;fs.rmSync(dir,{recursive:true,force:true});}
});
test('Korean readings preserve units and native counters',()=>{
  assert.equal(spokenNumbers('3명이 15초 동안 1%를 20개로'), '세 명이 십오 초 동안 일 퍼센트를 스무 개로');
  assert.equal(spokenNumbers('07:00에 1,000원'), '일곱 시에 천 원');
  assert.equal(spokenNumbers('3개월에 3개'), '삼 개월에 세 개');
});
test('character dialogue is not placed in TTS narration',()=>{
  const p=importEpisode({duration:5,korean:'나레이션: 오늘도 출근이다.\n오원장: "퇴근합시다!"',scenario:'Dialog:오원장:"퇴근합시다!"'});
  assert.equal(p.narration,'오늘도 출근이다.');assert.ok(p.captions.some(c=>c.source==='dialogue'));
});
test('word timestamps align without rewriting captions; uncertain matches require review',()=>{
  const words=parseWords({steps:[{type:'model_output',content:[{annotations:[{type:'word_info',text:'안녕',start_offset:'0.100s',end_offset:'0.800s'},{type:'word_info',text:'친구야',start_offset:'0.900s',end_offset:'1.400s'}]}]}]});
  const captions=alignCaptions([{text:'안녕 친구야',start:0,end:5}],words);
  assert.equal(captions[0].start,.1);assert.equal(captions[0].end,1.4);assert.equal(captions[0].review,undefined);
  assert.ok(alignCaptions([{text:'완전히 다른 내용',start:0,end:5}],words)[0].review);
});
test('narration is moved around original dialogue without dropping words',()=>{
  const words=[{text:'안녕',start:0,end:.7},{text:'친구',start:.8,end:1.5}];
  const segments=scheduleNarration(words,5,[{start:0,end:2}],1);
  assert.ok(segments[0].start>=2);assert.equal(placedWords(words,segments,1).length,2);
  assert.throws(()=>scheduleNarration(words,5,[{start:0,end:4.8}],1),/부족/);
});

const {validateMediaSizes,validateMediaDuration}=require(path.join(compiled,'src/editor/media.js'));
const {speechRanges}=require(path.join(compiled,'src/editor/speech.js'));
const {draftWriter}=require(path.join(compiled,'src/editor/storage.js'));
test('multiline narration and varied caption time markers preserve speaker separation',()=>{
 const p=importEpisode({duration:5,korean:'**나레이션:**\n오늘은 1.5개를 샀다.\n\n자막:\n[0초~2초] 오늘은 1.5개\n[2-3s] 샀다.\n오원장: "하나 반이네!"',scenario:'Dialog:오원장:"하나 반이네!"'});
 assert.equal(p.narration,'오늘은 1.5개를 샀다.');assert.equal(p.captions.length,3);
 assert.deepEqual(p.captions.slice(0,2).map(c=>[c.start,c.end,c.text]),[[0,2,'오늘은 1.5개'],[2,3,'샀다.']]);
 assert.equal(p.captions[2].source,'dialogue');assert.ok(!p.narration.includes('하나 반'));
 assert.equal(importEpisode({duration:5,korean:'나레이션:\n좋은 아침.\n의사: "안녕"'}).narration,'좋은 아침.');
 assert.ok(importEpisode({duration:5,korean:'나레이션:\n좋은 아침.\n의사: "안녕"'}).importWarning);
});
test('decimal counters and grouped large numbers have readable Korean pronunciation',()=>{
 assert.equal(spokenNumbers('1.5개와 2.5% 그리고 0.3kg'),'일 점 오 개와 이 점 오 퍼센트 그리고 영 점 삼 킬로그램');
 assert.equal(spokenNumbers('1,234,567,890원'),'십이억 삼천사백오십육만 칠천팔백구십 원');
});
test('all input clips must pass size and duration checks before speech analysis',()=>{
 const {MAX_MEDIA_FILE_BYTES}=require(path.join(compiled,'src/editor/mediaLimits.js'));
 assert.throws(()=>validateMediaSizes([{size:MAX_MEDIA_FILE_BYTES+1}],5),/33\.4MB/);
 assert.throws(()=>validateMediaSizes([{size:1},null,{size:1},{size:1}],15),/각 칸/);
 assert.throws(()=>validateMediaSizes([1,2,3,4].map(()=>({size:8*1024*1024})),15),/합계/);
 assert.throws(()=>validateMediaDuration(5,4,1),/2번 영상/);assert.throws(()=>validateMediaDuration(Infinity,5,0));
 validateMediaDuration(5.03,5,0);validateMediaSizes([{size:100}],5);
});
test('dialogue phrases retain their short pauses and full narration audio is preserved without dialogue',()=>{
 assert.deepEqual(speechRanges([{text:'안녕',start:.2,end:.8},{text:'친구',start:1,end:1.5},{text:'또 봐',start:3,end:4}],5),[{start:.16,end:1.54},{start:2.96,end:4.04}]);
 const w=[{text:'안녕',start:.25,end:1}];assert.deepEqual(scheduleNarration(w,5,[],1,1.4),[{sourceStart:0,sourceEnd:1.4,start:0}]);
 assert.throws(()=>scheduleNarration(w,5,[],1,6),/영상보다/);
 assert.throws(()=>validatePlan({...defaultPlan(),voiceSegments:[{sourceStart:0,sourceEnd:2,start:0},{sourceStart:2,sourceEnd:3,start:1}]}),/겹칩니다/);
 assert.throws(()=>validatePlan({...defaultPlan(),voiceSegments:[{sourceStart:0,sourceEnd:2,start:0}],dialogueRanges:[{start:1,end:3}]}),/겹칩니다/);
});
test('saving coalesces rapid edits and preserves both episodes when switching',async()=>{
 let release;const gate=new Promise(r=>release=r);const saved=[];
 const writer=draftWriter(async value=>{if(!saved.length)await gate;saved.push(value);});
 const pending=writer.write('a','a1');writer.write('a','a2');writer.write('a','a3');writer.write('b','b1');release();await pending;await writer.flush();
 assert.deepEqual(saved,['a1','a3','b1']);await writer.write('b','b2');assert.equal(saved.at(-1),'b2');
});
test('a failed save remains queued and must succeed before switching drafts',async()=>{
 let fail=true;const saved=[];const writer=draftWriter(async value=>{if(fail)throw Error('quota');saved.push(value);});
 await assert.rejects(writer.write('a','a1'),/quota/);fail=false;await writer.flush();assert.deepEqual(saved,['a1']);
 await writer.write('b','b1');assert.deepEqual(saved,['a1','b1']);
});
test('cleaned text uses glyphs from the actual bundled caption font', {skip:!process.env.FFMPEG_PATH||process.platform==='win32'},()=>{
 const {execFileSync}=require('node:child_process');
 const ranges=execFileSync('fc-query',['--format=%{charset}',path.join(root,'src/KyoboHandwriting2024psw.ttf')],{encoding:'utf8'}).trim().split(/\s+/).map(s=>s.split('-').map(n=>parseInt(n,16)));
 const text=cleanVideoText('치약 짰더니 로켓? 🚀👨‍👩‍👧‍👦 1️⃣ ABC 123 “인용” — … ° ℃ ℉ ₩ € ¥ £ ¢ ± × ÷ ‰ 「」『』【】〈〉《》 ㄱㅎぁんァヶΑΩαωЁАяё ★ ■');
 for(const c of text){const n=c.codePointAt(0);assert.ok(ranges.some(([a,b=a])=>a<=n&&n<=b),`font missing ${c} U+${n.toString(16)}`);}
});

test('explicit absence of narration never produces spoken placeholder text',()=>{
 const p=importEpisode({duration:5,korean:'나레이션: 없음 (캐릭터 대사만)\nDialog: O-wong: "안녕!"'});
 assert.equal(p.narration,'');assert.equal(p.importWarning,undefined);assert.equal(p.captions[0].text,'안녕!');assert.equal(p.captions[0].source,'dialogue');
});

test('Nooni spoken lines stay dialogue in plain and tabular authored scripts',()=>{
 for(const name of ['눈이','Nooni','nooni']){
  const plan=importEpisode({duration:5,korean:'해설: 오늘은 덥다.\n'+name+': "아이스크림 드세요."',scenario:''});
  assert.equal(plan.narration,'오늘은 덥다.');
  assert.ok(plan.captions.some(c=>c.source==='dialogue'&&c.text==='아이스크림 드세요.'));
 }
});

const clinicPlan = (patch = {}) => ({...defaultPlan(), duration:15, videoLayout:'single', captionStyle:'clinic', originalVolume:1,
  captions:[{start:0,end:3,text:'드디어 내 시간',source:'screen'},{start:3,end:5,text:'잠깐만 쉬고…',source:'screen'},
  {start:5,end:9.166667,text:'어… 벌써 끝났어?',source:'screen'},{start:12.5,end:15,text:'오늘도 회사만 다녀왔네',source:'screen'}],
  clinicBrandStart:9.166667, ...patch});

test('render and caption subprocesses do not inherit server configuration', async t => {
  const childProcess = require('node:child_process');
  const { generateClinicOverlays } = require(path.join(compiled, 'server/editor/clinicCaptions.js'));
  const excluded = ['GEMINI_API_KEY', 'WEEKLY_DRIVE_API_KEY', 'GOOGLE_APPLICATION_CREDENTIALS', 'FUTURE_SERVICE_TOKEN', 'PYTHONPATH', 'HTTPS_PROXY'];
  const saved = excluded.map(key => process.env[key]);
  const probe = `
    if (${JSON.stringify(excluded)}.some(key => key in process.env) ||
        process.env.PYTHONUTF8 !== '1' || !process.env.PATH) process.exit(1);
    process.stdout.write(JSON.stringify({captions: []}));
  `;
  const realSpawn = childProcess.spawn;
  const calls = [];
  t.mock.method(childProcess, 'spawn', (binary, _args, options) => {
    calls.push(binary);
    return realSpawn(process.execPath, ['-e', probe], options);
  });
  const dir = fs.mkdtempSync(path.join(compiled, 'media-env-'));
  try {
    for (const key of excluded) process.env[key] = 'synthetic-media-test';
    await command('ffmpeg-probe', [], dir);
    await generateClinicOverlays(clinicPlan({captions: [], clinicBrandStart: undefined}), dir);
    assert.deepEqual(calls, ['ffmpeg-probe', process.env.EDITOR_PYTHON_PATH || 'python3']);
  } finally {
    excluded.forEach((key, i) => {
      if (saved[i] === undefined) delete process.env[key];
      else process.env[key] = saved[i];
    });
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('cancelled media jobs shut down before their callers can release the editor slot', {timeout: 20000}, async t => {
  const childProcess = require('node:child_process');
  const { generateClinicOverlays } = require(path.join(compiled, 'server/editor/clinicCaptions.js'));
  const dir = fs.mkdtempSync(path.join(compiled, 'media-abort-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const jobs = [
    signal => command('ffmpeg-probe', [], dir, signal),
    signal => generateClinicOverlays(clinicPlan({captions: [], clinicBrandStart: undefined}), dir, signal),
  ];
  for (const start of jobs) {
    const controller = new AbortController();
    let child, closed = false, ready, finish;
    const started = new Promise(resolve => { ready = resolve; });
    const stopped = new Promise(resolve => { finish = resolve; });
    const realSpawn = childProcess.spawn;
    const mock = t.mock.method(childProcess, 'spawn', (_binary, _args, options) => {
      const program = "process.on('SIGTERM', () => {}); process.stdout.write('ready'); setInterval(() => {}, 1000)";
      child = realSpawn(process.execPath, ['-e', program], options);
      child.stdout.once('data', ready);
      child.once('close', () => { closed = true; finish(); });
      return child;
    });
    try {
      const rejected = assert.rejects(start(controller.signal), {name: 'AbortError'});
      await started;
      controller.abort();
      await rejected;
      assert.ok(closed, 'job rejected before its child closed');
      assert.equal(child.signalCode, 'SIGKILL');
    } finally {
      if (child && !closed) child.kill('SIGKILL');
      if (child) await stopped;
      mock.mock.restore();
    }
  }
  await assert.rejects(command(path.join(dir, 'missing-binary'), [], dir), {code: 'ENOENT'});
});

test('clinic editing keeps the no-API path separate from legacy speech and saved results', () => {
  const plan=clinicPlan(); validatePlan(plan);
  const video=new File(['video'],'source.mp4',{lastModified:1});
  const draft=makeDraft({plan,videos:[video]});
  assert.equal(draftModel.draftStage(draft),'captions');
  const done={...draft,result:new Blob(['finished'])}; done.resultKey=draftModel.resultKey(done);
  assert.equal(draftModel.resultIsCurrent(done),true);
  assert.equal(draftModel.resultIsCurrent({...done,plan:{...plan,clinicBrandStart:10}}),false);
  assert.equal(draftModel.resultIsCurrent({...done,plan:{...plan,captionStyle:'legacy',clinicBrandStart:undefined}}),false);
  assert.equal(defaultPlan().captionStyle,undefined);
  assert.throws(()=>validatePlan(clinicPlan({narration:'추가 해설'})),/해설/);
  assert.throws(()=>validatePlan(clinicPlan({videoLayout:'legacy-clips'})),/한의원/);
  assert.throws(()=>validatePlan(clinicPlan({clinicBrandStart:16})),/시간/);
  validatePlan(clinicPlan({captions:[{start:12.5,end:15.041667,text:'오늘도 회사만 다녀왔네'}]}));
});

test('clinic caption metadata survives authored package and portable work handoff without changing old defaults', () => {
  const {sourceEpisode}=require(path.join(compiled,'src/workflow/package.js'));
  const episode={duration:15,title:'퇴근 후',korean:'해설: 없음\n화면 자막: 0~3초 드디어 내 시간\n화면 자막: 12.5~15초 오늘도 회사만 다녀왔네',scenario:'생활 이야기',thumbnail:'내 시간은 어디에',caption:'공감',videoLayout:'single',captionStyle:'clinic',clinicBrandStart:9.166667};
  const kept=sourceEpisode(JSON.parse(JSON.stringify(episode)));
  assert.equal(kept.captionStyle,'clinic');assert.equal(kept.clinicBrandStart,9.166667);
  const imported=importEpisode(kept);validatePlan(imported);
  assert.equal(imported.originalVolume,1);assert.equal(imported.narration,'');
  assert.ok(imported.captions.every(c=>c.source==='screen'));
  const old={...episode};delete old.captionStyle;delete old.clinicBrandStart;
  assert.equal(importEpisode(sourceEpisode(old)).captionStyle,undefined);
  assert.throws(()=>sourceEpisode({...episode,captionStyle:'unknown'}),/스타일/);
});

test('clinic export preserves 361 source frames, 24fps, AAC packets and provenance without model requests',
 {skip:!process.env.FFMPEG_PATH,timeout:180000},async t=>{
  const {execFileSync}=require('node:child_process');
  const dir=path.join(compiled,'clinic-media');fs.mkdirSync(dir,{recursive:true});
  const ff=process.env.FFMPEG_PATH;
  const input=path.join(dir,'source.mp4');
  await command(ff,['-y','-f','lavfi','-i','color=c=0x67514a:s=360x640:r=24','-f','lavfi','-i','sine=frequency=220:sample_rate=48000',
    '-t','15.041666667','-metadata','AIGC=clinic-test-provenance','-movflags','use_metadata_tags','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',input],dir);
  t.mock.method(globalThis,'fetch',()=>{throw Error('Clinic export must not call a network service');});
  const p=clinicPlan();
  await render(p,[input],undefined,dir);
  const finished=path.join(dir,'finished.mp4');
  const audioHash=file=>execFileSync(ff,['-v','error','-i',file,'-map','0:a:0','-c:a','copy','-f','hash','-hash','sha256','-'],{encoding:'utf8'}).trim();
  assert.equal(audioHash(input),audioHash(finished));
  const frames=file=>execFileSync(ff,['-v','error','-i',file,'-map','0:v:0','-an','-f','framemd5','-'],{encoding:'utf8',maxBuffer:2000000});
  const before=frames(input),after=frames(finished);
  const lines=value=>value.split(/\r?\n/).filter(s=>s&&!s.startsWith('#'));
  assert.equal(lines(before).length,361);assert.equal(lines(after).length,361);
  assert.match(after,/#tb 0: 1\/24/);
  const metadata=execFileSync(ff,['-v','error','-i',finished,'-f','ffmetadata','-'],{encoding:'utf8'});
  assert.match(metadata,/AIGC=clinic-test-provenance/);
  const original=await inspect(input,dir),output=await inspect(finished,dir);
  assert.ok(Math.abs(original.duration-output.duration)<.02);
  await assert.rejects(()=>render(clinicPlan({originalVolume:.2}),[input],undefined,dir),/100%/);
  await assert.rejects(()=>render(p,[input],'unexpected-voice.wav',dir),/추가 음성/);
  await assert.rejects(()=>render(clinicPlan({captions:[{start:15.2,end:15.3,text:'늦은 자막'}]}),[input],undefined,dir),/원본 영상 길이/);
  const silent=path.join(dir,'silent.mp4');
  await command(ff,['-y','-i',input,'-an','-c:v','copy',silent],dir);
  await render(clinicPlan({captions:[],clinicBrandStart:undefined}),[silent],undefined,dir);
  assert.equal((await inspect(finished,dir)).audio,false);
});

test('clinic font is the approved original and overlays reject clipping', {skip:!process.env.EDITOR_PYTHON_PATH}, async()=>{
  const crypto=require('node:crypto');
  const font=fs.readFileSync(path.join(root,'public/fonts/Cafe24Ssurround.ttf'));
  assert.equal(crypto.createHash('sha256').update(font).digest('hex'),'cd1dbc5bc696aa0375888696f572fc69853a276084182574f93e582474d9cc63');
  const {generateClinicOverlays}=require(path.join(compiled,'server/editor/clinicCaptions.js'));
  const dir=path.join(compiled,'clinic-overlays');fs.mkdirSync(dir,{recursive:true});
  const layers=await generateClinicOverlays(clinicPlan(),dir);
  assert.deepEqual(layers.captions.map(c=>c.fontSize),[149,150,121,94]);
  assert.ok(fs.statSync(layers.brand.path).size>0);
  await assert.rejects(()=>generateClinicOverlays(clinicPlan({captions:[{start:0,end:1,text:'가'.repeat(160)}]}),dir),/한 줄/);
});

test('editor API verifies eligibility and parses small requests before admitting media work', {timeout:15000}, async t => {
  const express = require('express');
  const { editorRouter } = require(path.join(compiled, 'server/editor/routes.js'));
  const client = global.fetch;
  const project = process.env.EDITOR_FIREBASE_PROJECT_ID;
  const allowed = process.env.EDITOR_ALLOWED_EMAILS;
  delete process.env.EDITOR_FIREBASE_PROJECT_ID;
  process.env.EDITOR_ALLOWED_EMAILS = 'member@example.test';
  let account = { localId: 'editor-user', email: 'member@example.test', emailVerified: false };
  let approved = true;
  t.mock.method(global, 'fetch', async url => {
    const host = new URL(url).hostname;
    if (host === 'identitytoolkit.googleapis.com') return Response.json({ users: [account] });
    assert.equal(host, 'firestore.googleapis.com', 'never call a paid provider');
    return approved ? Response.json({ fields: { level: { stringValue: 'user' } } }) : Response.json({}, { status: 404 });
  });
  let bodyStarted;
  const app = express();
  app.use((req, res, next) => {
    if (req.headers['x-test-partial']) req.on('newListener', event => {
      if (event === 'data') bodyStarted();
    });
    next();
  });
  app.use('/api/editor', editorRouter);
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise(resolve => server.once('listening', resolve));
    const request = () => client('http://127.0.0.1:' + server.address().port + '/api/editor/voice', { method: 'POST',
      headers: { authorization: 'Bearer synthetic-verified-provider-token', 'content-type': 'application/json' }, body: '{}' });
    assert.equal((await request()).status, 401);
    account = { ...account, emailVerified: true, disabled: true };
    assert.equal((await request()).status, 401);
    account = { ...account, disabled: false, email: 'outsider@example.test' };
    assert.equal((await request()).status, 403);
    account = { ...account, email: 'member@example.test' };
    const response = await request();
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /나레이션/); // Reached normal input validation without a model call.
    approved = false;
    for (const endpoint of ['voice', 'caption-preview', 'render', 'transcribe', 'weekly', 'comics']) {
      const result = await client('http://127.0.0.1:' + server.address().port + '/api/editor/' + endpoint, {
        method: ['weekly', 'comics'].includes(endpoint) ? 'GET' : 'POST', headers: { authorization: 'Bearer synthetic-verified-provider-token' }
      });
      assert.equal(result.status, 403, endpoint + ' must recheck revoked approval');
    }
    approved = true;
    for (const endpoint of ['voice', 'caption-preview']) {
      const reading = new Promise(resolve => { bodyStarted = resolve; });
      const partial = require('node:http').request('http://127.0.0.1:' + server.address().port + '/api/editor/' + endpoint, {
        method: 'POST', headers: { authorization: 'Bearer synthetic-verified-provider-token', 'content-type': 'application/json', 'x-test-partial': '1' }
      });
      partial.on('error', () => {}); // Intentionally abort this unfinished request below.
      partial.write('{');
      try {
        await reading;
        const other = await request();
        assert.equal(other.status, 400);
        assert.match((await other.json()).error, /나레이션/);
      } finally { partial.destroy(); }
    }

  } finally {
    if (allowed === undefined) delete process.env.EDITOR_ALLOWED_EMAILS; else process.env.EDITOR_ALLOWED_EMAILS = allowed;
    if (project === undefined) delete process.env.EDITOR_FIREBASE_PROJECT_ID; else process.env.EDITOR_FIREBASE_PROJECT_ID = project;
    await new Promise(resolve => server.close(resolve));
  }
});

test('authenticated multipart upload accepts the reported MP4 and inclusive limits while enforcing combined voice and request budgets', {timeout:30000}, async t => {
  const express = require('express');
  const { editorRouter } = require(path.join(compiled, 'server/editor/routes.js'));
  const { MAX_MEDIA_FILE_BYTES, MAX_MEDIA_PAYLOAD_BYTES, MAX_MEDIA_REQUEST_BYTES } = require(path.join(compiled, 'src/editor/mediaLimits.js'));
  const renderModule = require(path.join(compiled, 'server/editor/render.js'));
  const transcribeModule = require(path.join(compiled, 'server/editor/transcribe.js'));
  const client = global.fetch, project = process.env.EDITOR_FIREBASE_PROJECT_ID, allowed = process.env.EDITOR_ALLOWED_EMAILS;
  delete process.env.EDITOR_FIREBASE_PROJECT_ID;
  process.env.EDITOR_ALLOWED_EMAILS = 'member@example.test';
  let verified = true;
  t.mock.method(global, 'fetch', async url => {
    const host = new URL(url).hostname;
    if (host === 'identitytoolkit.googleapis.com') return Response.json({users:[{localId:'editor-user',email:'member@example.test',emailVerified:verified}]});
    assert.equal(host, 'firestore.googleapis.com', 'never call a paid provider');
    return Response.json({ fields: { level: { stringValue: 'user' } } });
  });
  const accepted = [], files = [];
  t.mock.method(renderModule, 'render', async (_plan, videos, voice, dir) => {
    accepted.push([...videos, ...(voice ? [voice] : [])].map(file => fs.statSync(file).size));
    files.push(...videos, ...(voice ? [voice] : []));
    const output = path.join(dir, 'finished.mp4');
    fs.writeFileSync(output, 'test-export');
    return output;
  });
  t.mock.method(transcribeModule, 'transcribe', async file => {
    accepted.push([fs.statSync(file).size]); files.push(file);
    return {words:[],model:'no-audio'};
  });
  const app = express(); app.use('/api/editor', editorRouter);
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port + '/api/editor/';
    async function upload(videoSize, voiceSize = 0, endpoint = 'render') {
      const form = new FormData();
      const plan = {...defaultPlan(),duration:30,videoLayout:'single',captionStyle:'screen',originalVolume:1};
      // A near-limit metadata field exercises the reserved framing/plan budget.
      form.append(endpoint === 'render' ? 'plan' : 'expectedDuration', endpoint === 'render' ? ' '.repeat(31000) + JSON.stringify(plan) : '30');
      form.append('videos', new Blob([Buffer.alloc(videoSize)]), 'source.mp4');
      if (voiceSize) form.append('voice', new Blob([Buffer.alloc(voiceSize)]), 'narration.wav');
      const serialized = new Request(base + endpoint, {method:'POST',body:form});
      const body = Buffer.from(await serialized.arrayBuffer());
      assert.ok(body.length > videoSize + voiceSize, 'include real multipart framing and metadata');
      assert.ok(body.length <= MAX_MEDIA_REQUEST_BYTES, 'near-boundary files still fit the wire request cap below the hosting ceiling');
      const response = await client(base + endpoint, {method:'POST',headers:{authorization:'Bearer synthetic-verified-provider-token','content-type':serialized.headers.get('content-type')},body});
      const text = await response.text();
      return {status:response.status,text,bytes:body.length};
    }
    const actualSize = 31_751_578;
    assert.equal((await upload(actualSize)).status, 200);
    assert.deepEqual(accepted.at(-1), [actualSize]);
    assert.equal((await upload(MAX_MEDIA_FILE_BYTES)).status, 200);
    assert.deepEqual(accepted.at(-1), [MAX_MEDIA_FILE_BYTES]);
    const voiceSize = MAX_MEDIA_PAYLOAD_BYTES - actualSize;
    assert.equal((await upload(actualSize, voiceSize)).status, 200);
    assert.deepEqual(accepted.at(-1), [actualSize, voiceSize]);
    const count = accepted.length;
    for (const sizes of [[MAX_MEDIA_FILE_BYTES + 1], [actualSize, voiceSize + 1]]) {
      const rejected = await upload(...sizes);
      assert.equal(rejected.status, 400); assert.match(JSON.parse(rejected.text).error, /33\.4MB/);
      assert.equal(accepted.length, count, 'reject before render or speech processing');
    }
    assert.equal((await upload(actualSize, 0, 'transcribe')).status, 200);
    assert.deepEqual(accepted.at(-1), [actualSize]);
    const tooLarge = await client(base + 'render', {method:'POST',headers:{authorization:'Bearer synthetic-verified-provider-token','content-type':'application/octet-stream'},body:Buffer.alloc(MAX_MEDIA_REQUEST_BYTES + 1)});
    assert.equal(tooLarge.status, 413); assert.match((await tooLarge.json()).error, /33\.4MB/);
    verified = false;
    assert.equal((await upload(1)).status, 401, 'larger upload capacity never bypasses account verification');
    assert.equal(accepted.length, count + 1);
  } finally {
    if (allowed === undefined) delete process.env.EDITOR_ALLOWED_EMAILS; else process.env.EDITOR_ALLOWED_EMAILS = allowed;
    if (project === undefined) delete process.env.EDITOR_FIREBASE_PROJECT_ID; else process.env.EDITOR_FIREBASE_PROJECT_ID = project;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  // Closing the HTTP server does not await each handler's asynchronous finally.
  // Keep the eventual cleanup assertion, allowing the pending rm calls to settle.
  const cleanupDeadline = performance.now() + 5000;
  while (files.some(file => fs.existsSync(file)) && performance.now() < cleanupDeadline) {
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.ok(files.every(file => !fs.existsSync(file)), 'uploaded files are cleaned after each request');
});
