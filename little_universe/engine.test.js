import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { openStore, encodeSecret } from './db.js';
import { seedWorld, createSave, state, play, initializeSave, archaeology, exportSave, importSave, publicFacts } from './engine.js';
import { generate, configView } from './providers.js';

function fixture(){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'little-universe-'));const store=openStore(dir);seedWorld(store.db);return {store,cleanup:()=>{store.db.close();fs.rmSync(dir,{recursive:true,force:true})}};}
test('round trip persists story, hidden notes and independent saves',async()=>{
  const {store,cleanup}=fixture();try{
    const a=createSave(store.db,{world_id:'idol_family_001',name:'A'}),b=createSave(store.db,{world_id:'idol_family_001',name:'B'});
    const input={request_id:'req-12345678',revision:0,action:'星星拿起画笔',mode:'moment'};
    const updated=await play(store,a.save.id,input);
    assert.equal(updated.save.revision,1);assert.equal(updated.turns.length,1);assert.equal(updated.notes.length,1);
    assert.equal(state(store.db,b.save.id).turns.length,0);
    const again=await play(store,a.save.id,input);assert.equal(again.save.revision,1);assert.equal(again.events.length,2);
    const snapshot=exportSave(store.db,a.save.id);assert.equal(JSON.stringify(snapshot).includes('.masterkey'),false);
    const imported=importSave(store.db,snapshot);assert.equal(imported.save.revision,1);assert.equal(imported.notes.length,1);assert.notEqual(imported.save.id,a.save.id);
  }finally{cleanup()}
});
test('failed or conflicting turns never move the clock',async()=>{
  const {store,cleanup}=fixture();try{
    const a=createSave(store.db,{world_id:'idol_family_001'}),clock=a.save.clock;
    await assert.rejects(play(store,a.save.id,{request_id:'req-invalid1',revision:0,action:'',mode:'moment'}));
    await assert.rejects(play(store,a.save.id,{request_id:'req-invalid2',revision:3,action:'走走',mode:'moment'}));
    await assert.rejects(play(store,a.save.id,{request_id:'req-invalid3',revision:0,action:'走走',mode:'jump',target:'2020-01-01T00:00:00+09:00'}));
    assert.equal(state(store.db,a.save.id).save.clock,clock);
    assert.equal(state(store.db,a.save.id).turns.length,0);
  }finally{cleanup()}
});
test('long jumps commit once and forum only uses public facts available by date',async()=>{
  const {store,cleanup}=fixture();try{
    const a=createSave(store.db,{world_id:'idol_family_001'});
    assert.deepEqual(publicFacts(store.db,a.save.id,'2018-01-01T00:00:00Z'),[]);
    assert.equal((await archaeology(store,a.save.id,{q:'恋情',to:'2025-01-01T00:00:00Z'})).length,0);
    const posts=await archaeology(store,a.save.id,{q:'出道',to:'2020-01-01T00:00:00Z'});
    assert.equal(posts.length,5);assert(posts.every(x=>new Date(x.published_at)<new Date('2020-01-01')));
    const same=await archaeology(store,a.save.id,{q:'出道',to:'2020-01-01T00:00:00Z'});assert.equal(same.length,5);
    assert.equal(state(store.db,a.save.id).save.revision,0);
    const target=new Date(new Date(a.save.clock).getTime()+40*86400000).toISOString();
    const updated=await play(store,a.save.id,{request_id:'long-jump-1234',revision:0,action:'和家人过一段平静日子',mode:'jump',target});
    assert.equal(updated.save.revision,1);assert.equal(updated.save.clock,target);assert.equal(updated.events.length,4);
  }finally{cleanup()}
});
test('OpenAI compatible route calls local endpoint and keeps API key server side',async()=>{
  const {store,cleanup}=fixture();
  const server=http.createServer(async(req,res)=>{assert.equal(req.url,'/v1/chat/completions');assert.equal(req.headers.authorization,'Bearer test-secret');res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{message:{content:'{"ok":true}'}}],usage:{prompt_tokens:12,completion_tokens:4}}));});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const url=`http://127.0.0.1:${server.address().port}/v1`;
    store.db.prepare('INSERT INTO profiles(id,name,adapter,base_url,model,secret,allow_local,price_input,price_output) VALUES(?,?,?,?,?,?,?,?,?)').run('test','Test','openai',url,'local-model',encodeSecret(store.secretKey,'test-secret'),1,1,2);
    store.db.prepare('UPDATE routes SET profile_id=? WHERE task=?').run('test','schedule');
    assert.deepEqual(await generate(store,'schedule',{system:'test',payload:{hello:'world'}},null,'provider-test'),{ok:true});
    assert.equal(configView(store.db).profiles.find(x=>x.id==='test').has_key,1);
    assert.equal(JSON.stringify(configView(store.db)).includes('test-secret'),false);
    const usage=store.db.prepare('SELECT * FROM usage WHERE request_id=?').get('provider-test');
    assert.equal(usage.input_tokens,12);assert.equal(usage.output_tokens,4);assert(usage.estimated_cost>0);
  }finally{await new Promise(resolve=>server.close(resolve));cleanup()}
});
test('configured APIs seed one opening story, album entry and public forum batch',async()=>{
  const {store,cleanup}=fixture();const save=createSave(store.db,{world_id:'idol_family_001'}),saveId=save.save.id;let calls=0;
  const server=http.createServer(async(req,res)=>{calls++;const x=JSON.parse(await new Promise(resolve=>{let raw='';req.on('data',c=>raw+=c);req.on('end',()=>resolve(raw))})),payload=JSON.parse(x.messages[1].content);let value;
    if(payload.query)value={posts:[{title:'出道资料整理',body:'TXT于2019年3月4日出道。',author_id:'档案夹',published_at:'2019-03-05T10:00:00+09:00',cp_tags:[],disclosure_ids:[],comments:[]}]};
    else {const start=new Date(payload.clock).toISOString(),end=new Date(payload.target).toISOString();value={narrative:'星星在家里醒来，爸爸妈妈陪她吃早餐。',choices:['一起吃早餐'],end_time:end,events:[{id:'e1',start,end,actors:['star','yj','bg'],summary:'星星和爸爸妈妈吃早餐。',visibility:'player'}],notes:[],disclosures:[],patches:{items:[],promises:[],schedules:[],growth:[]},memory_candidates:[]}}
    res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(value)}}],usage:{prompt_tokens:12,completion_tokens:12}}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    assert.equal((await initializeSave(store,saveId)).status,'not_ready');assert.equal(calls,0);
    store.db.prepare('INSERT INTO profiles(id,name,adapter,base_url,model,secret,allow_local) VALUES(?,?,?,?,?,?,?)').run('ready','Ready','openai',`http://127.0.0.1:${server.address().port}/v1`,'test',encodeSecret(store.secretKey,'test-key'),1);
    for(const task of ['story','forum'])store.db.prepare('UPDATE routes SET profile_id=? WHERE task=?').run('ready',task);
    const first=await initializeSave(store,saveId);assert.equal(first.status,'created');assert.equal(first.state.turns.length,1);assert.equal(first.state.facts.filter(x=>x.kind==='album').length,1);assert.equal((await archaeology(store,saveId,{q:'出道'})).length,1);
    assert.equal((await initializeSave(store,saveId)).status,'already');assert.equal(calls,2);assert.equal(state(store.db,saveId).save.revision,1);
  }finally{await new Promise(resolve=>server.close(resolve));cleanup()}
});
