# 云端手机版本

线上地址：[星光里的小小家](https://little-universe-mobile.k13407175177.workers.dev/)。

`worker.src.js` 实现与本地 Node 服务相同的网页 API，使用 Cloudflare D1 存储存档、事件、笔记、论坛与配置。`build.mjs` 将前端、世界模板和提示词嵌入 Worker，生成 `dist/worker.js`。`schema.sql` 是 D1 建表语句。运行 `npm test` 会构建并验证云端 API 的开局、剧情回合、笔记、论坛与会话隔离。

每个浏览器使用独立的安全 Cookie。API 密钥只以 AES-GCM 密文保存在 D1，解密材料不写入仓库或前端脚本。清除 Cookie 后无法找回该会话，请定期导出存档；导出不含 API 密钥。

GitHub Pages 无法运行本地 Node.js + SQLite 服务。本目录用于 Workers 部署，GitHub 当前只保存源码，不自动发布。部署新版本需要在 Cloudflare 更新 Worker 脚本及 D1 绑定。
