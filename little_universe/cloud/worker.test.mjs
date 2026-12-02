import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from './dist/worker.js';

function adapter(){
  const sql=new DatabaseSync(':memory:');sql.exec(fs.readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
  const db={prepare(query){return {bind(...params){return {async all(){return {results:sql.prepare(query).all(...params)}},async first(){return sql.prepare(query).get(...params)},async run(){const r=sql.prepare(query).run(...params);return {meta:{changes:Number(r.changes)}}},_run(){const r=sql.prepare(query).run(...params);return {meta:{changes:Number(r.changes)}}}}}}},async batch(ops){sql.exec('BEGIN');try{const r=ops.map(x=>x._run());sql.exec('COMMIT');return r}catch(e){sql.exec('ROLLBACK');throw e}},close(){sql.close()}};return db;
}
async function call(db,path,method='GET',data,cookie){const req=new Request('https://test.example'+path,{method,headers:{...(data?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},body:data?JSON.stringify(data):undefined}),res=await worker.fetch(req,{DB:db});return {status:res.status,data:await res.json(),cookie:res.headers.get('set-cookie')?.split(';')[0]||cookie}}
test('hosted API persists a turn, notes and forum in an isolated session',async()=>{const db=adapter();try{
  const boot=await call(db,'/api/bootstrap');assert.equal(boot.status,200);assert(boot.cookie);assert.equal(boot.data.worlds.length,1);
  const save=await call(db,'/api/saves','POST',{world_id:'idol_family_001',name:'手机存档'},boot.cookie);assert.equal(save.status,201);const id=save.data.save.id;
  const played=await call(db,`/api/saves/${id}/turn`,'POST',{request_id:'mobile-test-123',revision:0,action:'星星和妈妈画画',mode:'moment'},boot.cookie);assert.equal(played.status,200,JSON.stringify(played.data));assert.equal(played.data.save.revision,1);assert.equal(played.data.notes.length,1);
  const again=await call(db,`/api/saves/${id}/turn`,'POST',{request_id:'mobile-test-123',revision:0,action:'星星和妈妈画画',mode:'moment'},boot.cookie);assert.equal(again.data.save.revision,1);
  const forum=await call(db,`/api/saves/${id}/archaeology`,'POST',{q:'出道'},boot.cookie);assert.equal(forum.status,200,JSON.stringify(forum.data));assert.equal(forum.data.length,5);
  const noLeak=await call(db,`/api/saves/${id}/archaeology`,'POST',{q:'恋情',to:'2025-01-01T00:00:00Z'},boot.cookie);assert.equal(noLeak.data.length,0);
  const other=await call(db,`/api/saves/${id}`);assert.equal(other.status,404);
}finally{db.close()}});
test('hosted initializer waits for routes and creates starter content once',async()=>{const db=adapter(),originalFetch=globalThis.fetch;let calls=0;try{
  const boot=await call(db,'/api/bootstrap'),cookie=boot.cookie,save=await call(db,'/api/saves','POST',{world_id:'idol_family_001'},cookie),id=save.data.save.id;
  const waiting=await call(db,`/api/saves/${id}/initialize`,'POST',undefined,cookie);assert.equal(waiting.data.status,'not_ready');
  globalThis.fetch=async (url,options)=>{assert.equal(new URL(url).hostname,'api.example.com');calls++;const req=JSON.parse(options.body),payload=JSON.parse(req.messages[1].content);let value;
    if(payload.query)value={posts:[{title:'出道资料整理',body:'TXT于2019年3月4日出道。',author_id:'档案夹',published_at:'2019-03-05T10:00:00+09:00',cp_tags:[],disclosure_ids:[],comments:[]}]};
    else {const start=new Date(payload.clock).toISOString(),end=new Date(payload.target).toISOString();value={narrative:'星星醒来，和爸爸妈妈一起吃早餐。',choices:['继续聊天'],end_time:end,events:[{id:'e1',start,end,actors:['star','yj','bg'],summary:'星星和爸爸妈妈吃早餐。',visibility:'player'}],notes:[],disclosures:[],patches:{items:[],promises:[],schedules:[],growth:[]},memory_candidates:[]}}
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(value)}}],usage:{prompt_tokens:12,completion_tokens:12}}),{status:200,headers:{'content-type':'application/json'}})};
  const profile=await call(db,'/api/profiles','POST',{name:'Test',adapter:'openai',base_url:'https://api.example.com/v1',model:'test-model',key:'test-key'},cookie);assert.equal(profile.status,200);const pid=profile.data.profiles.find(x=>x.name==='Test').id;
  for(const task of ['story','forum'])assert.equal((await call(db,'/api/routes','POST',{task,profile_id:pid},cookie)).status,200);
  const first=await call(db,`/api/saves/${id}/initialize`,'POST',undefined,cookie);assert.equal(first.status,200,JSON.stringify(first.data));assert.equal(first.data.status,'created');assert.equal(first.data.state.turns.length,1);assert.equal(first.data.state.facts.filter(x=>x.kind==='album').length,1);
  const posts=await call(db,`/api/saves/${id}/posts?q=出道`,'GET',undefined,cookie);assert.equal(posts.data.length,1);
  assert.equal((await call(db,`/api/saves/${id}/initialize`,'POST',undefined,cookie)).data.status,'already');assert.equal(calls,2);
}finally{globalThis.fetch=originalFetch;db.close()}});
