import fs from 'node:fs';
import path from 'node:path';
import { id, j, p } from './db.js';
import { generate } from './providers.js';

const root=path.dirname(new URL(import.meta.url).pathname);
export const cp=p(fs.readFileSync(path.join(root,'worlds/cp.json'),'utf8'));
const defaultWorld=p(fs.readFileSync(path.join(root,'worlds/001.json'),'utf8'));
const STORY_SYSTEM=fs.readFileSync(path.join(root,'PROMPTS.md'),'utf8').split('## 核心叙事 system')[1].split('## 论坛 system')[0];
const FORUM_SYSTEM=fs.readFileSync(path.join(root,'PROMPTS.md'),'utf8').split('## 论坛 system')[1].split('## 记忆整理 system')[0];
export function seedWorld(db) { db.prepare('INSERT OR IGNORE INTO worlds(id,version,data) VALUES(?,?,?)').run(defaultWorld.id,defaultWorld.version,j(defaultWorld)); }
export function worlds(db) { return db.prepare('SELECT id,version,data FROM worlds').all().map(x=>({id:x.id,version:x.version,data:p(x.data)})); }
export function addWorld(db,world) {
  if(!world || !/^[a-zA-Z0-9_-]{3,80}$/.test(world.id||'') || !Array.isArray(world.characters) || !world.timezone) throw new Error('世界模板格式无效');
  if(db.prepare('SELECT id FROM worlds WHERE id=?').get(world.id)) throw new Error('世界 ID 已存在；请使用新 ID 创建平行世界');
  db.prepare('INSERT INTO worlds(id,version,data) VALUES(?,?,?)').run(world.id,Number(world.version)||1,j(world)); return world;
}
export function createSave(db,{world_id,name,opening,roles}) {
  const worldRow=db.prepare('SELECT data FROM worlds WHERE id=?').get(world_id);
  if(!worldRow) throw new Error('世界不存在');
  const world=p(worldRow.data), clock=new Date(opening || world.opening_suggested);
  if(!Number.isFinite(clock.getTime())) throw new Error('开局日期无效');
  const save={id:id(),world_id,name:String(name||'星星的家').slice(0,60),clock:clock.toISOString(),revision:0,settings:j({roles:roles||{}})};
  db.prepare('INSERT INTO saves(id,world_id,name,clock,revision,created_at,settings) VALUES(?,?,?,?,?,?,?)').run(save.id,save.world_id,save.name,save.clock,0,new Date().toISOString(),save.settings);
  return state(db,save.id);
}
export function saveList(db) { return db.prepare('SELECT id,world_id,name,clock,revision,created_at FROM saves ORDER BY created_at DESC').all(); }
export function state(db,saveId) {
  const save=db.prepare('SELECT * FROM saves WHERE id=?').get(saveId); if(!save) throw new Error('存档不存在');
  const world=p(db.prepare('SELECT data FROM worlds WHERE id=?').get(save.world_id).data);
  const turns=db.prepare('SELECT * FROM turns WHERE save_id=? ORDER BY revision DESC LIMIT 20').all(saveId).reverse().map(t=>({...t,choices:p(t.choices)}));
  const notes=db.prepare('SELECT * FROM notes WHERE save_id=? ORDER BY rowid DESC LIMIT 100').all(saveId);
  const facts=db.prepare('SELECT * FROM facts WHERE save_id=? ORDER BY date DESC LIMIT 200').all(saveId).map(f=>({...f,data:p(f.data)}));
  const events=db.prepare('SELECT * FROM events WHERE save_id=? ORDER BY start DESC LIMIT 100').all(saveId).map(e=>({...e,actors:p(e.actors)}));
  return {save:{...save,settings:p(save.settings)},world,turns,notes,facts,events,cp};
}
function normalizeStory(value,start,target,world) {
  if(!value || typeof value.narrative!=='string' || !Array.isArray(value.choices) || !Array.isArray(value.events) || !Array.isArray(value.notes)) throw new Error('模型剧情结构不完整');
  const end=new Date(value.end_time); if(!Number.isFinite(end.getTime()) || end.getTime()!==target.getTime()) throw new Error('模型返回时间与请求目标不一致');
  const known=new Set(world.characters.map(c=>c.id)), temp=new Set();
  for(const e of value.events) {
    if(typeof e.id!=='string'||temp.has(e.id)||!['player','hidden','public'].includes(e.visibility)||!Array.isArray(e.actors)||e.actors.some(a=>!known.has(a))) throw new Error('模型事件无效');
    const a=new Date(e.start),b=new Date(e.end); if(!Number.isFinite(a.getTime())||a<start||b<a||b>target||typeof e.summary!=='string') throw new Error('模型事件时间无效'); temp.add(e.id);
  }
  for(const n of value.notes) if(!temp.has(n.event_id)||typeof n.text!=='string'||typeof n.category!=='string') throw new Error('模型隐藏笔记引用无效');
  for(const d of value.disclosures||[]) if(!temp.has(d.event_id)||!Number.isFinite(new Date(d.public_at).getTime())||typeof d.public_summary!=='string') throw new Error('模型披露无效');
  if(value.narrative.length>12000 || value.choices.length>12) throw new Error('模型输出过长');
  return value;
}
function targetTime(clock,mode,target) {
  const start=new Date(clock); let end;
  if(mode==='moment') end=new Date(start.getTime()+5*60000);
  else if(mode==='activity') end=new Date(start.getTime()+90*60000);
  else if(mode==='jump') { end=new Date(target); if(!Number.isFinite(end.getTime())) throw new Error('目标日期无效'); }
  else throw new Error('时间模式无效');
  if(end<=start) throw new Error('目标时间必须晚于当前时间');
  if(end-start>366*86400000) throw new Error('单次最多推进一年，请分次体验成长');
  return end;
}
function contextFor(db,save,world,action,end) {
  const mode=db.prepare('SELECT mode FROM routes WHERE task=?').get('story')?.mode||'balanced';
  const count=mode==='saving'?3:mode==='immersive'?8:5;
  const recent=db.prepare(`SELECT input,narrative,end FROM turns WHERE save_id=? ORDER BY revision DESC LIMIT ${count}`).all(save.id).reverse();
  const facts=db.prepare(`SELECT kind,owner,text,date FROM facts WHERE save_id=? ORDER BY date DESC LIMIT ${count*6}`).all(save.id);
  const recentTexts=new Set(facts.map(x=>x.text));
  const terms=[...new Set((action.match(/[\u3400-\u9fff]{2,4}/g)||[]).filter(x=>!['星星','爸爸','妈妈','今天','一起'].includes(x)))].slice(0,12);
  if(terms.length){
    const candidates=db.prepare('SELECT kind,owner,text,date FROM facts WHERE save_id=? ORDER BY date DESC LIMIT 2000').all(save.id);
    const relevant=candidates.map(f=>({...f,score:terms.reduce((n,term)=>n+(f.text.includes(term)?1:0),0)})).filter(f=>f.score>0&&!recentTexts.has(f.text)).sort((a,b)=>b.score-a.score||String(b.date).localeCompare(String(a.date))).slice(0,8);
    facts.push(...relevant.map(({score,...f})=>f));
  }
  const notes=db.prepare(`SELECT category,text FROM notes WHERE save_id=? ORDER BY rowid DESC LIMIT ${count*2}`).all(save.id);
  return {system:STORY_SYSTEM,payload:{world,clock:save.clock,target:end.toISOString(),action,recent,facts,notes,roles:p(save.settings).roles,player_knowledge:'星星只知道主视角已发生或明确告知的事；隐藏笔记只用于NPC状态，不得泄露给星星。'}};
}
export async function play(store,saveId,input) {
  const {db}=store, save=db.prepare('SELECT * FROM saves WHERE id=?').get(saveId); if(!save) throw new Error('存档不存在');
  const requestId=String(input.request_id||''); if(!/^[\w-]{8,100}$/.test(requestId)) throw new Error('request_id 无效');
  const existing=db.prepare('SELECT id FROM turns WHERE save_id=? AND request_id=?').get(saveId,requestId); if(existing) return state(db,saveId);
  if(Number(input.revision)!==save.revision) throw new Error('存档已更新，请刷新后再提交');
  const action=String(input.action||'').trim(); if(!action||action.length>500) throw new Error('请输入 1–500 字行动');
  const end=targetTime(save.clock,input.mode||'moment',input.target);
  const world=p(db.prepare('SELECT data FROM worlds WHERE id=?').get(save.world_id).data), start=new Date(save.clock);
  const segments=[];let cursor=start,part=0;
  while(cursor<end){
    const next=new Date(Math.min(end.getTime(),cursor.getTime()+31*86400000));
    const context=contextFor(db,{...save,clock:cursor.toISOString()},world,part===0?action:'时间继续自然流逝，保留重要节点和家庭日常。',next);
    context.payload.pending_segments=segments.slice(-2).map(x=>({narrative:x.narrative,events:x.events.map(e=>e.summary)}));
    const value=normalizeStory(await generate(store,'story',context,null,`${requestId}:${part}`),cursor,next,world);
    segments.push(value);cursor=next;part++;
  }
  const result={narrative:segments.map(x=>x.narrative).join('\n\n'),choices:segments.at(-1).choices,events:[],notes:[],disclosures:[],patches:{items:[],promises:[],schedules:[],growth:[]},memory_candidates:[]};
  segments.forEach((segment,index)=>{
    const prefix=`s${index}:`;
    result.events.push(...segment.events.map(e=>({...e,id:prefix+e.id})));
    result.notes.push(...segment.notes.map(n=>({...n,event_id:prefix+n.event_id})));
    result.disclosures.push(...(segment.disclosures||[]).map(d=>({...d,event_id:prefix+d.event_id})));
    for(const key of ['items','promises','schedules','growth'])result.patches[key].push(...(segment.patches?.[key]||[]).map(x=>({...x,event_id:x.event_id?prefix+x.event_id:null})));
    result.memory_candidates.push(...(segment.memory_candidates||[]).map(x=>({...x,event_id:x.event_id?prefix+x.event_id:null})));
  });
  db.exec('BEGIN IMMEDIATE');
  try {
    const current=db.prepare('SELECT revision FROM saves WHERE id=?').get(saveId);
    if(current.revision!==save.revision) throw new Error('并发修改，回合未保存');
    const turnId=id(), eventIds=new Map();
    db.prepare('INSERT INTO turns(id,save_id,request_id,revision,input,narrative,choices,start,end) VALUES(?,?,?,?,?,?,?,?,?)').run(turnId,saveId,requestId,save.revision+1,action,result.narrative,j(result.choices.map(String)),save.clock,end.toISOString());
    for(const e of result.events) { const eventId=id();eventIds.set(e.id,eventId);db.prepare('INSERT INTO events(id,save_id,turn_id,start,end,actors,summary,visibility) VALUES(?,?,?,?,?,?,?,?)').run(eventId,saveId,turnId,new Date(e.start).toISOString(),new Date(e.end).toISOString(),j(e.actors),e.summary,e.visibility);addFact(db,saveId,'memory',e.summary,new Date(e.end).toISOString(),eventId,null,{visibility:e.visibility,actors:e.actors}); }
    for(const n of result.notes) db.prepare('INSERT INTO notes(id,save_id,turn_id,event_id,category,text) VALUES(?,?,?,?,?,?)').run(id(),saveId,turnId,eventIds.get(n.event_id),n.category,n.text);
    for(const d of result.disclosures||[]) db.prepare('INSERT INTO disclosures(id,save_id,event_id,public_at,summary) VALUES(?,?,?,?,?)').run(id(),saveId,eventIds.get(d.event_id),new Date(d.public_at).toISOString(),d.public_summary);
    for(const key of ['items','promises','schedules','growth']) for(const x of result.patches?.[key]||[]) if(x && typeof x.description==='string') addFact(db,saveId,key,x.description,end.toISOString(),eventIds.get(x.event_id)||null,x.owner||null,x);
    for(const x of result.memory_candidates||[]) if(x && typeof x.summary==='string') addFact(db,saveId,'memory',x.summary,end.toISOString(),eventIds.get(x.event_id)||null,x.character_id||null,x);
    db.prepare('UPDATE saves SET clock=?,revision=revision+1 WHERE id=?').run(end.toISOString(),saveId);
    db.exec('COMMIT');
  } catch(e) {db.exec('ROLLBACK');throw e;}
  return state(db,saveId);
}
function addFact(db,saveId,kind,text,date,source,owner,data) {const factId=id();db.prepare('INSERT INTO facts(id,save_id,kind,owner,date,text,source_event,data) VALUES(?,?,?,?,?,?,?,?)').run(factId,saveId,kind,owner,date,text,source,j(data));db.prepare('INSERT INTO facts_fts(id,save_id,text) VALUES(?,?,?)').run(factId,saveId,text);}
export function publicFacts(db,saveId,until) {
  const basics=[{id:'debut',public_at:'2019-03-04T00:00:00+09:00',summary:'TXT于2019年3月4日出道。'}];
  return basics.concat(db.prepare('SELECT id,public_at,summary FROM disclosures WHERE save_id=? AND public_at<=? ORDER BY public_at').all(saveId,until)).filter(x=>new Date(x.public_at)<=new Date(until));
}
function normalizeQuery(q) {let s=String(q||'').trim().slice(0,150);for(const [alias,canonical] of Object.entries(cp.deprecated_search_aliases)) s=s.replaceAll(alias,canonical);for(const pair of cp.pairs)if(pair.reverse&&pair.reverse_status==='candidate')s=s.replaceAll(pair.reverse,pair.name);for(const [canonical,aliases] of Object.entries(cp.aliases)) for(const alias of aliases) s=s.replaceAll(alias,canonical);return s;}
export function searchPosts(db,saveId,query={}) {
  const save=db.prepare('SELECT clock FROM saves WHERE id=?').get(saveId);if(!save) throw new Error('存档不存在');
  const q=normalizeQuery(query.q),from=query.from?new Date(query.from).toISOString():'0000',to=query.to?new Date(query.to).toISOString():save.clock;
  const all=db.prepare('SELECT * FROM posts WHERE save_id=? AND published_at>=? AND published_at<=? ORDER BY published_at DESC LIMIT 400').all(saveId,from,to).filter(post=>!q||`${post.title} ${post.body} ${post.cp_tags}`.includes(q)||q.split(/\s+/).some(word=>word.length>1&&`${post.title} ${post.body} ${post.cp_tags}`.includes(word)));
  const filtered=query.bookmarks?all.filter(x=>db.prepare('SELECT 1 FROM bookmarks WHERE save_id=? AND post_id=?').get(saveId,x.id)):all;
  return filtered.slice(Number(query.offset)||0,(Number(query.offset)||0)+20).map(x=>({...x,cp_tags:p(x.cp_tags),disclosure_ids:p(x.disclosure_ids),bookmarked:!!db.prepare('SELECT 1 FROM bookmarks WHERE save_id=? AND post_id=?').get(saveId,x.id),comment_count:db.prepare('SELECT count(*) AS n FROM comments WHERE post_id=?').get(x.id).n}));
}
export async function archaeology(store,saveId,query) {
  const {db}=store,save=db.prepare('SELECT clock FROM saves WHERE id=?').get(saveId);if(!save) throw new Error('存档不存在');
  const q=normalizeQuery(query.q);if(!q) throw new Error('请输入考古关键词');
  const existing=searchPosts(db,saveId,{q,from:query.from,to:query.to});if(existing.length) return existing;
  const until=query.to && new Date(query.to)<new Date(save.clock)?new Date(query.to).toISOString():save.clock;
  const publicData=publicFacts(db,saveId,until), relevant=publicData.filter(x=>x.summary.includes(q)||(q.includes('出道')&&x.summary.includes('出道'))||(q.includes('TXT')&&x.summary.includes('TXT')));
  if(!relevant.length) return [];
  const route=db.prepare('SELECT p.adapter FROM routes r JOIN profiles p ON p.id=r.profile_id WHERE r.task=?').get('forum');
  let posts;
  if(route?.adapter==='mock') posts=mockPosts(q,until,relevant);
  else {const result=await generate(store,'forum',{system:FORUM_SYSTEM,payload:{query:q,from:query.from||null,to:until,public_facts:relevant,cp_dictionary:cp,rule:'只能引用 public_facts 内的公开事实。生成 5–8 帖，资料不足返回空。'}},null,id());posts=result.posts||[];}
  db.exec('BEGIN IMMEDIATE');try {
    for(const post of posts.slice(0,8)) {
      const at=new Date(post.published_at);if(!Number.isFinite(at.getTime())||at>new Date(until)||at<new Date(query.from||'1900-01-01')||typeof post.title!=='string'||typeof post.body!=='string'||post.title.length>200||post.body.length>4000) continue;
      const links=(post.disclosure_ids||[]).filter(x=>relevant.some(f=>f.id===x));if(post.disclosure_ids?.length && links.length!==post.disclosure_ids.length) continue;
      if(!relevant.some(f=>post.body.includes(f.summary))) continue;
      const postId=id();db.prepare('INSERT INTO posts(id,save_id,author_id,title,body,published_at,generated_at,cp_tags,disclosure_ids,query_key) VALUES(?,?,?,?,?,?,?,?,?,?)').run(postId,saveId,String(post.author_id||'宇宙观察员').slice(0,50),post.title,post.body,at.toISOString(),new Date().toISOString(),j((post.cp_tags||[]).filter(x=>cp.pairs.some(pair=>pair.name===x||(pair.reverse===x&&pair.reverse_status==='confirmed')))),j(links),q);
      db.prepare('INSERT INTO posts_fts(id,save_id,title,body) VALUES(?,?,?,?)').run(postId,saveId,post.title,post.body);
      for(const comment of (post.comments||[]).slice(0,5)) {const cat=new Date(comment.published_at);if(!Number.isFinite(cat.getTime())||cat<at||cat>new Date(until)||typeof comment.body!=='string') continue;db.prepare('INSERT INTO comments(id,post_id,author_id,body,published_at) VALUES(?,?,?,?,?)').run(id(),postId,String(comment.author_id||'路过的星').slice(0,50),comment.body.slice(0,1000),cat.toISOString());}
    }db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
  return searchPosts(db,saveId,{q,from:query.from,to:query.to});
}
export function initialRoutesReady(db) {
  const routes=db.prepare("SELECT r.task,p.adapter,p.enabled,p.secret FROM routes r JOIN profiles p ON p.id=r.profile_id WHERE r.task IN ('story','forum')").all();
  return routes.length===2 && routes.every(x=>x.adapter!=='mock' && x.enabled && x.secret);
}
function seedPublicForum(db,saveId) {
  if(searchPosts(db,saveId,{q:'出道'}).length)return;
  const save=db.prepare('SELECT clock FROM saves WHERE id=?').get(saveId),fact=publicFacts(db,saveId,save.clock).find(x=>x.id==='debut');
  if(!fact)return;
  const posts=mockPosts('出道',save.clock,[fact]);
  db.exec('BEGIN IMMEDIATE');
  try {
    for(const post of posts){const postId=id();db.prepare('INSERT INTO posts(id,save_id,author_id,title,body,published_at,generated_at,cp_tags,disclosure_ids,query_key) VALUES(?,?,?,?,?,?,?,?,?,?)').run(postId,saveId,post.author_id,post.title,post.body,post.published_at,new Date().toISOString(),j([]),j([]),'出道');db.prepare('INSERT INTO posts_fts(id,save_id,title,body) VALUES(?,?,?,?)').run(postId,saveId,post.title,post.body);}
    db.exec('COMMIT');
  } catch(e){db.exec('ROLLBACK');throw e;}
}
export async function initializeSave(store,saveId) {
  const {db}=store,save=db.prepare('SELECT * FROM saves WHERE id=?').get(saveId);if(!save)throw new Error('存档不存在');
  if(!initialRoutesReady(db))return {status:'not_ready',state:state(db,saveId)};
  if(db.prepare("SELECT 1 FROM facts WHERE save_id=? AND kind='initialization' LIMIT 1").get(saveId))return {status:'already',state:state(db,saveId)};
  if(!db.prepare('SELECT 1 FROM turns WHERE save_id=? LIMIT 1').get(saveId))await play(store,saveId,{request_id:`opening-${saveId}`,revision:save.revision,action:'星星醒来，看看家里这个平常的早晨',mode:'moment'});
  const event=db.prepare("SELECT * FROM events WHERE save_id=? AND visibility='player' ORDER BY start LIMIT 1").get(saveId);
  if(event && !db.prepare("SELECT 1 FROM facts WHERE save_id=? AND kind='album' AND source_event=?").get(saveId,event.id))addFact(db,saveId,'album',event.summary,event.start,event.id,null,{title:'家的第一页',format:'text'});
  if(!searchPosts(db,saveId,{q:'出道'}).length)await archaeology(store,saveId,{q:'出道'});
  if(!searchPosts(db,saveId,{q:'出道'}).length)seedPublicForum(db,saveId);
  addFact(db,saveId,'initialization','首批开局内容已生成',new Date().toISOString(),null,null,{version:1});
  return {status:'created',state:state(db,saveId)};
}
function mockPosts(q,until,facts) {const fact=facts[0],at=new Date(Math.min(new Date(until).getTime(),new Date(fact.public_at).getTime()+86400000));if(q.includes('恋情')||q.includes('婚')||q.includes('孩子')) return [];return [0,1,2,3,4].map((n)=>({title:[`翻到这段公开资料：${q}`,`关于${q}的小记录`,`存档一下那天的消息`,`有人记得这个日期吗？`,`整理公开时间线`][n],body:`公开资料显示：${fact.summary}${n===3?' 其他细节暂时没有公开依据，先不猜测。':''}`,author_id:['纸飞机','冬日茶杯','银河底片','小灯泡','档案夹'][n],published_at:new Date(at.getTime()+n*60000).toISOString(),cp_tags:[],disclosure_ids:fact.id==='debut'?[]:[fact.id],comments:[]}));}
export function comments(db,postId,offset=0) {return db.prepare('SELECT * FROM comments WHERE post_id=? ORDER BY published_at LIMIT 20 OFFSET ?').all(postId,Math.max(0,Number(offset)||0));}
export function bookmark(db,saveId,postId,on) {if(!db.prepare('SELECT 1 FROM posts WHERE id=? AND save_id=?').get(postId,saveId)) throw new Error('帖子不存在');if(on)db.prepare('INSERT OR IGNORE INTO bookmarks(save_id,post_id) VALUES(?,?)').run(saveId,postId);else db.prepare('DELETE FROM bookmarks WHERE save_id=? AND post_id=?').run(saveId,postId);}
export function exportSave(db,saveId) {const s=state(db,saveId);const tables=['turns','events','notes','disclosures','facts','posts','comments','bookmarks'];const out={schema_version:1,world:s.world,save:s.save,tables:{}};for(const t of tables)out.tables[t]=t==='comments'?db.prepare('SELECT c.* FROM comments c JOIN posts p ON p.id=c.post_id WHERE p.save_id=?').all(saveId):db.prepare(`SELECT * FROM ${t} WHERE save_id=?`).all(saveId);return out;}
export function importSave(db,data) {
  if(data?.schema_version!==1||!data.world?.id||!data.save?.id||!Array.isArray(data.tables?.turns)) throw new Error('存档文件格式无效');
  if(!db.prepare('SELECT 1 FROM worlds WHERE id=?').get(data.world.id))addWorld(db,data.world);
  const newSave=id(), tables=['turns','events','notes','disclosures','facts','posts','comments'];
  const maps=Object.fromEntries(tables.map(t=>[t,new Map((data.tables[t]||[]).map(row=>[row.id,id()]))]));
  const ref=(table,value)=>value==null?null:maps[table].get(value);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('INSERT INTO saves(id,world_id,name,clock,revision,created_at,settings) VALUES(?,?,?,?,?,?,?)').run(newSave,data.world.id,`${String(data.save.name||'星星的家').slice(0,50)}（导入）`,data.save.clock,data.save.revision,new Date().toISOString(),j(data.save.settings||{}));
    for(const t of tables) for(const row of data.tables[t]||[]) {
      const obj={...row,id:ref(t,row.id)};
      if('save_id'in obj)obj.save_id=newSave;
      if('turn_id'in obj)obj.turn_id=ref('turns',obj.turn_id);
      if('event_id'in obj)obj.event_id=ref('events',obj.event_id);
      if('source_event'in obj)obj.source_event=ref('events',obj.source_event);
      if('post_id'in obj)obj.post_id=ref('posts',obj.post_id);
      if(t==='posts'&&obj.disclosure_ids){const ids=typeof obj.disclosure_ids==='string'?p(obj.disclosure_ids):obj.disclosure_ids;obj.disclosure_ids=j(ids.map(x=>ref('disclosures',x)||x));}
      const keys=Object.keys(obj);db.prepare(`INSERT INTO ${t}(${keys.join(',')}) VALUES(${keys.map(()=>'?').join(',')})`).run(...keys.map(k=>typeof obj[k]==='object'?j(obj[k]):obj[k]));
      if(t==='facts')db.prepare('INSERT INTO facts_fts(id,save_id,text) VALUES(?,?,?)').run(obj.id,newSave,obj.text);
      if(t==='posts')db.prepare('INSERT INTO posts_fts(id,save_id,title,body) VALUES(?,?,?,?)').run(obj.id,newSave,obj.title,obj.body);
    }
    for(const mark of data.tables.bookmarks||[]) if(ref('posts',mark.post_id))db.prepare('INSERT INTO bookmarks(save_id,post_id) VALUES(?,?)').run(newSave,ref('posts',mark.post_id));
    db.exec('COMMIT');return state(db,newSave);
  } catch(e){db.exec('ROLLBACK');throw e;}
}
