import dns from 'node:dns/promises';
import net from 'node:net';
import { decodeSecret, id, j } from './db.js';

const PRIVATE = /^(127\.|10\.|192\.168\.|169\.254\.|0\.|::1$|fc|fd|fe80)/i;
function isPrivate(ip) { return PRIVATE.test(ip) || (ip.startsWith('172.') && Number(ip.split('.')[1]) >= 16 && Number(ip.split('.')[1]) <= 31); }
export async function checkUrl(raw, allowLocal=false) {
  let url; try { url=new URL(raw); } catch { throw new Error('API 地址无效'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('API 地址必须是无凭据的 HTTP(S) URL');
  const local = url.hostname === 'localhost' || url.hostname.endsWith('.localhost');
  const ips = local ? ['127.0.0.1'] : net.isIP(url.hostname) ? [url.hostname] : (await dns.lookup(url.hostname,{all:true})).map(x=>x.address);
  if (ips.some(isPrivate) && !(allowLocal && (local || ips.every(x=>x==='127.0.0.1'||x==='::1')))) throw new Error('私有网络地址未获授权；本地模型需开启“允许本地端点”');
  return url;
}
const trim = (s,n) => String(s).slice(0,n);
function estimate(tokens, profile) { return profile.price_input == null || profile.price_output == null ? null : (tokens.input * profile.price_input + tokens.output * profile.price_output)/1e6; }
function usageTotal(db, task, since) { return db.prepare("SELECT COALESCE(SUM(estimated_cost),0) AS n FROM usage WHERE task=? AND created_at>=? AND status='ok'").get(task,since).n; }
export function configView(db) {
  return { profiles:db.prepare('SELECT id,name,adapter,base_url,model,enabled,allow_local,timeout_ms,max_output,price_input,price_output,backup_profile_id,secret IS NOT NULL AS has_key FROM profiles').all(), routes:db.prepare('SELECT * FROM routes').all(), usage:db.prepare('SELECT task,profile_id,model,input_tokens,output_tokens,cached_tokens,estimated_cost,status,created_at FROM usage ORDER BY created_at DESC LIMIT 80').all() };
}
export async function generate(store, task, context, schema, requestId, overrideProfileId) {
  const {db,secretKey}=store;
  const route=db.prepare('SELECT * FROM routes WHERE task=?').get(task);
  const profile=db.prepare('SELECT * FROM profiles WHERE id=?').get(overrideProfileId || route?.profile_id);
  if (!route || !profile || !profile.enabled) throw new Error(`${task} 模型未启用`);
  const inputTokens=Math.ceil(JSON.stringify(context).length/2.5), outputTokens=profile.max_output;
  const predicted=estimate({input:inputTokens,output:outputTokens},profile);
  if (predicted==null && profile.adapter!=='mock' && [route.call_budget,route.daily_budget,route.monthly_budget].some(x=>x!=null)) throw new Error('已设置预算但未配置模型单价，无法估算调用费用');
  const now=new Date(), day=now.toISOString().slice(0,10), month=day.slice(0,7);
  if (route.call_budget != null && predicted != null && predicted>route.call_budget) throw new Error('预计超过单次预算');
  if (route.daily_budget != null && predicted != null && usageTotal(db,task,day)+predicted>route.daily_budget) throw new Error('预计超过每日预算');
  if (route.monthly_budget != null && predicted != null && usageTotal(db,task,month)+predicted>route.monthly_budget) throw new Error('预计超过每月预算');
  if (inputTokens>route.context_budget) throw new Error('上下文超过本任务预算，请提高预算或减少历史');
  let data, used={input:inputTokens,output:0,cached:0}, status='ok';
  try {
    if (profile.adapter==='mock') data=mock(task,context);
    else {
      if (!profile.secret) throw new Error('此模型还没有 API 密钥');
      data=await remote(profile,decodeSecret(secretKey,profile.secret),context,schema);
      used=data.usage; data=data.value;
    }
    used.output=used.output || Math.ceil(JSON.stringify(data).length/2.5);
    return data;
  } catch(e) { status='error'; throw e; }
  finally {
    db.prepare('INSERT INTO usage(id,task,profile_id,model,input_tokens,output_tokens,cached_tokens,estimated_cost,status,created_at,request_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id(),task,profile.id,profile.model,used.input,used.output,used.cached, status==='ok'?estimate(used,profile):null,status,new Date().toISOString(),requestId || null);
  }
}
async function remote(profile,key,context,schema) {
  const base=await checkUrl(profile.base_url,!!profile.allow_local);
  const controller=new AbortController(), timeout=setTimeout(()=>controller.abort(),profile.timeout_ms);
  let url,headers={'content-type':'application/json'},body;
  const system=context.system || '', user=JSON.stringify(context.payload || context);
  if (profile.adapter==='openai') {
    url=new URL(base.toString().replace(/\/$/,'')+'/chat/completions'); headers.authorization=`Bearer ${key}`;
    body={model:profile.model,messages:[{role:'system',content:system+'\n仅返回有效 JSON。'},{role:'user',content:user}],temperature:0.8,max_tokens:profile.max_output,response_format:{type:'json_object'}};
  } else if (profile.adapter==='anthropic') {
    url=new URL(base.toString().replace(/\/$/,'')+'/messages'); headers['x-api-key']=key;headers['anthropic-version']='2023-06-01';
    body={model:profile.model,system:system+'\n仅返回有效 JSON。',messages:[{role:'user',content:user}],max_tokens:profile.max_output};
  } else if (profile.adapter==='gemini') {
    url=new URL(base.toString().replace(/\/$/,'')+`/models/${encodeURIComponent(profile.model)}:generateContent`);headers['x-goog-api-key']=key;
    body={systemInstruction:{parts:[{text:system+'\n仅返回有效 JSON。'}]},contents:[{parts:[{text:user}]}],generationConfig:{maxOutputTokens:profile.max_output,responseMimeType:'application/json'}};
  } else throw new Error('不支持的适配器');
  try {
    const response=await fetch(url,{method:'POST',headers,body:JSON.stringify(body),signal:controller.signal,redirect:'error'});
    if (!response.ok) throw new Error(`模型请求失败 (${response.status})`);
    const raw=await response.json();
    const text=profile.adapter==='openai'?raw.choices?.[0]?.message?.content:profile.adapter==='anthropic'?raw.content?.map(x=>x.text||'').join(''):raw.candidates?.[0]?.content?.parts?.map(x=>x.text||'').join('');
    if (!text) throw new Error('模型没有返回内容');
    let value; try { value=JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g,'')); } catch { throw new Error('模型返回的 JSON 无法解析'); }
    return {value,usage:{input:raw.usage?.prompt_tokens ?? raw.usage?.input_tokens ?? raw.usageMetadata?.promptTokenCount ?? 0,output:raw.usage?.completion_tokens ?? raw.usage?.output_tokens ?? raw.usageMetadata?.candidatesTokenCount ?? 0,cached:raw.usage?.prompt_tokens_details?.cached_tokens ?? raw.usage?.cache_read_input_tokens ?? raw.usageMetadata?.cachedContentTokenCount ?? 0}};
  } finally { clearTimeout(timeout); }
}
function mock(task,context) {
  if(task==='forum') return {posts:[]};
  if(task!=='story') return {};
  const x=context.payload, action=trim(x.action||'静静看看',200), start=new Date(x.clock), end=new Date(x.target), names=x.world.characters;
  const father=names.find(c=>c.id==='yj')?.name||'爸爸',mother=names.find(c=>c.id==='bg')?.name||'妈妈';
  const seed=(action.length+start.getUTCDate()+start.getUTCHours())%4;
  const details=[`厨房里传来轻轻的碗碟声，${father}正在准备吃的。`,`窗边的光落在地毯上，${mother}抱着吉他坐了一会儿。`,`家里有人聊起今天的安排，声音不大，气氛很松弛。`,`从窗外回到屋里时，熟悉的曲奇饼干和薄荷气息混在一起。`];
  const travel=(end-start)>86400000;
  const acted=(action.startsWith('星星')?action:'星星'+action).replace(/[。！!]$/,'');
  const narrative=`${details[seed]}${acted}。${travel?'日子慢慢往前走，家里的人各自忙碌，也总会留出一起吃饭和说话的时间。':'爸爸妈妈留意着她的反应，等她自己决定接下来做什么。'}`;
  return {narrative,choices:['去找爸爸说话','和妈妈一起玩','看看窗外'],end_time:end.toISOString(),events:[{id:'e1',start:start.toISOString(),end:end.toISOString(),actors:['star','yj','bg'],summary:trim(`${acted}。${travel?'这段时间一家人保持日常生活与照护。':''}`,300),visibility:'player'},{id:'e2',start:start.toISOString(),end:end.toISOString(),actors:['yj','bg'],summary:'爸爸妈妈在星星休息时讨论了接下来的家庭安排。',visibility:'hidden'}],notes:[{event_id:'e2',category:'父母日记',text:`${father}和${mother}商量了近期的日程，决定尽量留出陪伴星星的时间。`}],disclosures:[],patches:{characters:[],items:[],promises:[],schedules:[],growth:[],knowledge:[]},memory_candidates:[]};
}
