const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript');

function watcher() {
  let next, error, reads=0, stopped=false;
  const module={exports:{}};
  const source=fs.readFileSync(path.join(__dirname,'../src/approval.ts'),'utf8');
  const code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  new Function('require','module','exports',code)(name=>name==='firebase/firestore'?{
    doc:(_db,collection,id)=>{assert.equal(collection,'approved_users');return id;},
    onSnapshot:(id,options,receive,fail)=>{reads++;assert.equal(id,'member@example.test');assert.equal(options.includeMetadataChanges,true);next=receive;error=fail;return()=>{stopped=true;};},
  }:{db:{}},module,module.exports);
  return {watch:module.exports.watchApproval,emit:(exists,level,fromCache=false)=>next({exists:()=>exists,data:()=>({level}),metadata:{fromCache}}),fail:()=>error(Error('permission denied')),get reads(){return reads;},get stopped(){return stopped;}};
}

test('frontend rejects unverified accounts and preserves verified owner access without a lookup',()=>{
  const state=watcher(),seen=[];
  for(const user of [null,{email:'member@example.test',emailVerified:false},{email:'kanata840@gmail.com',emailVerified:false}])state.watch(user,value=>seen.push(value));
  state.watch({email:'kanata840@gmail.com',emailVerified:true},value=>seen.push(value));
  assert.deepEqual(seen,[false,false,false,true]);assert.equal(state.reads,0);
});

test('frontend only opens for live approval and closes for removal, invalid levels or read failures',()=>{
  const state=watcher(),seen=[];
  const stop=state.watch({email:'Member@Example.test',emailVerified:true},value=>seen.push(value));
  state.emit(true,'user',true); // An old cached approval cannot restore access.
  state.emit(true,'user');
  state.emit(false,undefined);
  state.emit(true,'owner');
  state.emit(true,'admin');
  state.fail();
  assert.deepEqual(seen,[false,true,false,false,true,false]);
  stop();assert.equal(state.stopped,true);
});

test('unapproved signed-in accounts see the approval screen instead of the workspace or a redirect loop',()=>{
  const state={user:{email:'member@example.test',emailVerified:true},isApproved:false,isAdmin:false,loading:false};
  const router={Navigate:()=>{},Outlet:()=>{}};
  const load=filename=>{
    const module={exports:{}};
    const code=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src',filename),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
    new Function('require','module','exports',code)(name=>name.endsWith('/useAuth')?{useAuth:()=>state}:name==='react-router-dom'?router:require(name),module,module.exports);
    return module.exports;
  };
  const {ProtectedRoute,AdminRoute}=load('components/AuthRoutes.tsx'),{Login}=load('pages/Login.tsx');
  assert.equal(ProtectedRoute().type,router.Navigate);assert.equal(ProtectedRoute().props.to,'/login');
  assert.equal(Login().type,'div');assert.equal(AdminRoute().type,router.Navigate);
  state.isApproved=true;
  assert.equal(ProtectedRoute().type,router.Outlet);assert.equal(Login().type,router.Navigate);
  state.loading=true;
  assert.equal(ProtectedRoute(),null);assert.equal(Login().type,'div');
});
