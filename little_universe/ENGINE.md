# 世界引擎与数据结构
所有表以 world_id/save_id 隔离，稳定 UUID，时间采用 Asia/Seoul，存 UTC + 时区。SQLite 外键、事务、迁移。世界模板与存档分离，模板升级不覆盖历史。
## 数据实体
WorldTemplate(id,version,rules,cast,history); Save(id,world_id,clock,revision,settings); Character(id,profile,traits,knowledge,relationships); Event(id,save_id,start,end,actors,location,summary,visibility,source_turn); Disclosure(id,event_id,public_at,public_summary,source); Turn(id,request_id,revision,input,narrative,choices,start,end); Note(id,turn_id,event_id,category,text); Memory(id,character_id,event_id,summary,importance); Item(id,owner,location,description); Promise(id,actors,due,status,event_id); Schedule(id,actors,start,end,status); Growth(id,date,description); Post(id,author_id,published_at,body,title,cp_tags,disclosure_ids,generated_at); Comment(id,post_id,author_id,published_at,body); ForumUser(id,handle,history); Bookmark; Usage(task,provider,model,input_tokens,output_tokens,cost_estimate,status); ProviderProfile(secret_ref,base_url,adapter,model); Route(task,profile_id,budget).
## 回合协议
1. 校验玩家输入、当前revision、时间目标、预算；检索相关设定、近期回合、人物记忆、约定、日程。2. 本地计算年龄、节日、周期和时间约束。3. 调用叙事模型一次生成主剧情、隐藏事件、状态差量、公开披露和记忆候选。4. 校验结构、时间单调、人物知识、ID引用、权限、玩家行动权；失败可有限修复，不提交半成品。5. 原子事务写入所有变化和新时间；request_id幂等，revision乐观锁，重复请求不重复提交。6. 展示结果，低成本摘要可后续执行，失败不影响已提交事件。外部调用可能已经收费，重试不保证免费。
长跳跃分段模拟，保留重要节点；大跨度提示预算并允许取消。隐藏笔记不是打开时编造。论坛历史内容允许延迟生成，但不能反向修改真实事件；历史帖子日期和实际生成日期分离。公开信息检索只传允许披露的文本，不把私人事件传给论坛模型。星星知识与玩家知识隔离。
## 记忆
固定设定、近期原文、重要事件、人物记忆、生活摘要分层。SQLite FTS 优先，可选向量；摘要不覆盖原始事件。承诺、礼物、物品、偏好变化可检索；事实冲突以已提交事件和明确设定为准。用户主动修改设定须确认并记录版本。导出 JSON 含 schema_version，导入校验，不含密钥。
