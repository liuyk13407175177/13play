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
