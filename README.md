# 星光里的小小家 / Our Little Universe

**[在手机上打开网页版](https://little-universe-mobile.k13407175177.workers.dev/)**

网页由 Cloudflare Workers 和 D1 托管，GitHub 保存源码。手机上可以直接体验剧情、笔记、论坛和存档；默认是免费的模拟模式。每个浏览器有独立存档，换设备前请导出 JSON。

## 本地运行

需要 Node.js 24 或更新版本。

```bash
git clone https://github.com/liuyk13407175177/13play.git
cd 13play/little_universe
cp .env.example .env
npm start
```

打开 `http://127.0.0.1:3000`。运行 `npm test` 验证本地和线上接口。完整说明见 [项目 README](little_universe/README.md)，线上版源码见 [`cloud/`](little_universe/cloud/)。

GitHub Pages 只能托管静态文件，不能直接运行原项目的 Node.js + SQLite 服务；此仓库目前不自动发布，线上地址由 Cloudflare 提供。
