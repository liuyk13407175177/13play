import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore, encodeSecret, TASKS, id, j } from './db.js';
import { configView, checkUrl } from './providers.js';
import { seedWorld, worlds, addWorld, createSave, saveList, state, play, initializeSave, searchPosts, archaeology, comments, bookmark, exportSave, importSave, cp } from './engine.js';

const root=path.dirname(fileURLToPath(import.meta.url));
const store=openStore(path.resolve(root,process.env.DATA_DIR||'data'));
seedWorld(store.db);
const db=store.db;
const json=(res,status,data)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(data));};
const body=async req=>{let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>2_000_000)throw new Error('请求过大');}return raw?JSON.parse(raw):{};};
function profileInput(x){if(!['mock','openai','anthropic','gemini'].includes(x.adapter))throw new Error('适配器无效');if(x.adapter!=='mock'&&!x.base_url)throw new Error('请输入 API 地址');if(!x.model)throw new Error('请输入模型 ID');return x;}
async function api(req,res,url){
  const route=url.pathname,method=req.method;
  if(method==='GET'&&route==='/api/bootstrap')return json(res,200,{worlds:worlds(db),saves:saveList(db),cp});
  if(method==='POST'&&route==='/api/worlds')return json(res,201,addWorld(db,await body(req)));
  if(method==='POST'&&route==='/api/saves')return json(res,201,createSave(db,await body(req)));
  if(method==='POST'&&route==='/api/import')return json(res,201,importSave(db,await body(req)));
  if(method==='GET'&&route==='/api/config')return json(res,200,configView(db));
  if(method==='POST'&&route==='/api/profiles'){
    const x=profileInput(await body(req)),profileId=x.id&&db.prepare('SELECT id FROM profiles WHERE id=?').get(x.id)?x.id:id();
    if(x.adapter!=='mock')await checkUrl(x.base_url,!!x.allow_local);
    if(profileId==='mock')throw new Error('内置模拟配置不可修改');
    const old=db.prepare('SELECT secret FROM profiles WHERE id=?').get(profileId);
    const secret=x.key?encodeSecret(store.secretKey,String(x.key)):old?.secret||null;
    db.prepare('INSERT INTO profiles(id,name,adapter,base_url,model,secret,enabled,allow_local,timeout_ms,max_output,price_input,price_output,backup_profile_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,adapter=excluded.adapter,base_url=excluded.base_url,model=excluded.model,secret=excluded.secret,enabled=excluded.enabled,allow_local=excluded.allow_local,timeout_ms=excluded.timeout_ms,max_output=excluded.max_output,price_input=excluded.price_input,price_output=excluded.price_output,backup_profile_id=excluded.backup_profile_id').run(profileId,String(x.name||x.model).slice(0,80),x.adapter,x.base_url||'',x.model,secret,x.enabled===false?0:1,x.allow_local?1:0,Math.max(1000,Math.min(120000,Number(x.timeout_ms)||30000)),Math.max(100,Math.min(8000,Number(x.max_output)||1200)),x.price_input==null||x.price_input===''?null:Number(x.price_input),x.price_output==null||x.price_output===''?null:Number(x.price_output),x.backup_profile_id||null);
    return json(res,200,configView(db));
  }
  if(method==='POST'&&route==='/api/routes'){
    const x=await body(req);if(!TASKS.includes(x.task)||!db.prepare('SELECT id FROM profiles WHERE id=?').get(x.profile_id))throw new Error('路由配置无效');
    const n=v=>v===null||v===''||v===undefined?null:Number(v);
    db.prepare('UPDATE routes SET profile_id=?,daily_budget=?,monthly_budget=?,call_budget=?,context_budget=?,mode=? WHERE task=?').run(x.profile_id,n(x.daily_budget),n(x.monthly_budget),n(x.call_budget),Math.max(500,Math.min(50000,Number(x.context_budget)||5000)),['saving','balanced','immersive'].includes(x.mode)?x.mode:'balanced',x.task);
    return json(res,200,configView(db));
  }
  if(method==='POST'&&route==='/api/test-connection'){
    const x=await body(req),profile=db.prepare('SELECT * FROM profiles WHERE id=?').get(x.profile_id);if(!profile)throw new Error('模型配置不存在');
    if(profile.adapter==='mock')return json(res,200,{ok:true,message:'本地模拟，无网络请求或费用'});
    if(!profile.secret)throw new Error('请先保存 API 密钥');
    const {generate}=await import('./providers.js');await generate(store,'schedule',{system:'只返回 JSON 对象。',payload:{ping:'请返回 {"ok":true}'}},null,id(),profile.id);
    return json(res,200,{ok:true,message:'连接成功；测试可能产生费用'});
  }
  const m=route.match(/^\/api\/saves\/([^/]+)(?:\/(.*))?$/);if(!m)throw new Error('接口不存在');const saveId=m[1],op=m[2]||'';
  if(method==='GET'&&!op)return json(res,200,state(db,saveId));
  if(method==='GET'&&op==='export')return json(res,200,exportSave(db,saveId));
  if(method==='POST'&&op==='turn')return json(res,200,await play(store,saveId,await body(req)));
  if(method==='POST'&&op==='initialize')return json(res,200,await initializeSave(store,saveId));
  if(method==='GET'&&op==='posts')return json(res,200,searchPosts(db,saveId,Object.fromEntries(url.searchParams)));
  if(method==='POST'&&op==='archaeology')return json(res,200,await archaeology(store,saveId,await body(req)));
  if(method==='GET'&&op.startsWith('posts/')&&op.endsWith('/comments'))return json(res,200,comments(db,op.split('/')[1],url.searchParams.get('offset')));
  if(method==='POST'&&op.startsWith('posts/')&&op.endsWith('/bookmark')){const x=await body(req);bookmark(db,saveId,op.split('/')[1],!!x.on);return json(res,200,{ok:true});}
  if(method==='POST'&&op.startsWith('posts/')&&op.endsWith('/comments')){const postId=op.split('/')[1],x=await body(req),post=db.prepare('SELECT * FROM posts WHERE id=? AND save_id=?').get(postId,saveId);if(!post)throw new Error('帖子不存在');const text=String(x.body||'').trim();if(!text||text.length>1000)throw new Error('回复限 1–1000 字');const publishedAt=db.prepare('SELECT clock FROM saves WHERE id=?').get(saveId).clock;db.prepare('INSERT INTO comments(id,post_id,author_id,body,published_at) VALUES(?,?,?,?,?)').run(id(),postId,'星光观察员',text,publishedAt);return json(res,201,comments(db,postId));}
  throw new Error('接口不存在');
}
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml'};
const server=http.createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');if(url.pathname.startsWith('/api/'))return await api(req,res,url);if(req.method!=='GET')return json(res,405,{error:'方法不允许'});const relative=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname).replace(/^\/+/,''),file=path.resolve(root,'public',relative);if(!file.startsWith(path.resolve(root,'public')+path.sep))return json(res,404,{error:'不存在'});fs.readFile(file,(err,data)=>{if(err)return json(res,404,{error:'不存在'});res.writeHead(200,{'content-type':mime[path.extname(file)]||'application/octet-stream','cache-control':'no-store'});res.end(data);});}catch(e){console.error('[request error]',e.message);json(res,/不存在/.test(e.message)?404:/已更新|并发/.test(e.message)?409:400,{error:e.message});}});
const port=Number(process.env.PORT)||3000,host=process.env.HOST||'127.0.0.1';
if(process.env.NODE_ENV!=='test')server.listen(port,host,()=>console.log(`Our Little Universe: http://${host}:${port}`));
export {server,store};
