const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript'),{createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..');
function compile(rel,mocks={}){const m={exports:{}};const code=ts.transpileModule(fs.readFileSync(path.join(root,rel),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;new Function('require','module','exports',code)(n=>Object.hasOwn(mocks,n)?mocks[n]:n.endsWith('.css')?{}:n.startsWith('.')?compile(['.ts','.tsx'].map(ext=>path.join(path.dirname(rel),n)+ext).find(p=>fs.existsSync(path.join(root,p))),mocks):require(n),m,m.exports);return m.exports;}
const {readComicPackage}=compile('src/workflow/comicPackage.ts');
const {createComicReader}=compile('server/workflow/comics.ts');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF9sAAAAASUVORK5CYII=','base64');png.writeUInt32BE(1080,16);png.writeUInt32BE(1350,20);
const hash=createHash('sha256').update(png).digest('hex');
function pack(numbers=[1],count=4,revision='test-r1'){return {format:'orihani-comic',version:1,series:'하찮은 오리 일상',revision,episodes:numbers.map(number=>({number,title:`제목 ${number}`,slides:Array.from({length:count},(_,i)=>({order:i+1,fileId:`image_${number}_${i}_abcdefghijklmnopqrst`,sha256:hash,width:1080,height:1350}))}))};}
function setup(packs,mutate={}){
  const calls=[];const manifests=packs.map((p,i)=>({id:`manifest_${i}_abcdefghijklmnopqrst`,name:`[2026-12-0${i+1}] 하찮은 오리 일상 만화 ${p.episodes[0].number}${p.episodes.length>1?'-'+p.episodes.at(-1).number:''}화.json`,mimeType:'application/json'}));
  const assets=[...new Map(packs.flatMap(p=>p.episodes.flatMap(e=>e.slides.map(s=>[s.fileId,{id:s.fileId,mimeType:'image/png',size:String(png.length)}])))).values()];
  const reader=createComicReader({key:()=> 'server-key',fetch:async(url,init)=>{
    const u=new URL(url);calls.push(u);assert.equal(u.origin,'https://www.googleapis.com');assert.equal(init.redirect,'error');assert.equal(init.headers['x-goog-api-key'],'server-key');
    if(u.pathname==='/drive/v3/files') {assert.match(u.searchParams.get('q'),/1O2wOWOLyAXmq96aXOExX0fecwK7jZbq-/);return Response.json({files:[...manifests,...assets.filter(a=>a.id!==mutate.missing)]});}
    const index=manifests.findIndex(m=>u.pathname.endsWith('/'+m.id));
    if(index>=0)return Response.json(mutate.badLatest&&index===packs.length-1?{}:packs[index]);
    return new Response(mutate.bytes||png);
  }});return {reader,calls};
}
test('four/five-panel comics preserve exact order; malformed manifests cannot load',()=>{
  for(const count of [4,5])assert.deepEqual(readComicPackage(JSON.stringify(pack([6],count))),pack([6],count));
  for(const mutate of [p=>p.episodes[0].slides[1].order=3,p=>p.episodes[0].slides[0].fileId='https://evil.example',p=>p.episodes[0].slides[1].fileId=p.episodes[0].slides[0].fileId,p=>p.episodes[0].slides[0].width=1920,p=>p.episodes[0].slides.pop()&&p.episodes[0].slides.pop(),p=>p.episodes.push(p.episodes[0])]){const p=pack();mutate(p);assert.throws(()=>readComicPackage(JSON.stringify(p)));}
});
test('new single-episode revision preserves remaining episodes in earlier bundle',async()=>{
  const r=setup([pack([1,2,3]),pack([2],5,'new-r2')]);
  const catalog=await r.reader.catalog();assert.deepEqual(catalog.episodes.map(e=>[e.number,e.slides.length,e.revision]),[[1,4,'test-r1'],[2,5,'new-r2'],[3,4,'test-r1']]);
  const images=await r.reader.images(2,'new-r2');assert.deepEqual(Object.keys(images.images),['1','2','3','4','5']);assert.ok(Object.values(images.images).every(v=>v===`data:image/png;base64,${png.toString('base64')}`));
  assert.ok(r.calls.filter(u=>u.pathname.includes('/image_')).every(u=>u.pathname.includes('/image_2_')));
  const before=r.calls.length;await assert.rejects(r.reader.images(2,'stale'),/갱신/);assert.equal(before,r.calls.length);
});

test('9:16 originals load without resizing while legacy 4:5 manifests remain readable',async()=>{
  const bytes=Buffer.from(png);bytes.writeUInt32BE(1920,20);
  for(const count of [4,5]) {
    const p=pack([6],count,'portrait-r2');
    p.episodes[0].slides.forEach(s=>{s.height=1920;s.sha256=createHash('sha256').update(bytes).digest('hex');});
    assert.deepEqual(readComicPackage(JSON.stringify(p)),p);
    const result=await setup([p],{bytes}).reader.images(6,p.revision);
    assert.equal(Object.keys(result.images).length,count);
    assert.ok(Object.values(result.images).every(v=>v===`data:image/png;base64,${bytes.toString('base64')}`));
  }
  assert.deepEqual(readComicPackage(JSON.stringify(pack())),pack());
});

test('mixed page sizes, unsupported dimensions and mismatched actual PNG height fail',async()=>{
  for(const height of [1920,1921]) {
    const p=pack();p.episodes[0].slides[0].height=height;
    assert.throws(()=>readComicPackage(JSON.stringify(p)));
  }
  const p=pack();p.episodes[0].slides.forEach(s=>s.height=1920);
  await assert.rejects(setup([p]).reader.images(1,p.revision),/1080×1920/);
});
test('invalid newest manifest fails visibly rather than falling back to old content',async()=>{
  await assert.rejects(setup([pack([1]),pack([1],5,'new')],{badLatest:true}).reader.catalog());
});
test('outside-folder image and changed original bytes block complete download',async()=>{
  const p=pack(),missing=setup([p],{missing:p.episodes[0].slides[0].fileId});
  await assert.rejects(missing.reader.images(1,p.revision),/폴더/);assert.ok(missing.calls.every(u=>!u.pathname.includes('/image_')));
  const bytes=Buffer.from(png);bytes[24]^=1;
  await assert.rejects(setup([p],{bytes}).reader.images(1,p.revision),/원본/);
});
test('real pixel dimensions must match comic delivery, not just declared metadata',async()=>{
  const bytes=Buffer.from(png);bytes.writeUInt32BE(1,16);const p=pack();p.episodes[0].slides.forEach(s=>s.sha256=createHash('sha256').update(bytes).digest('hex'));
  await assert.rejects(setup([p],{bytes}).reader.images(1,p.revision),/1080/);
});
test('comic endpoints remain behind existing authenticated router and before POST-only middleware',()=>{
  const source=fs.readFileSync(path.join(root,'server/editor/routes.ts'),'utf8');
  assert.ok(source.indexOf('editorRouter.use(authenticatedApi')<source.indexOf("editorRouter.get('/comics'"));
  assert.ok(source.indexOf("editorRouter.get('/comics/:number/images'")<source.indexOf("req.method !== 'POST'"));
  assert.match(fs.readFileSync(path.join(root,'src/pages/Home.tsx'),'utf8'),/<ComicLibrary disabled=\{locked\}/);
});
