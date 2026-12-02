# 星光里的小小家 / Our Little Universe

这是一个可在本地独立运行的虚构 AU 家庭人生模拟器。项目代码与原始世界设定位于 [`little_universe/`](little_universe/)。

## 本地运行

需要 Node.js 24 或更新版本。

```bash
cd little_universe
cp .env.example .env
npm start
```

在浏览器打开 `http://127.0.0.1:3000`。默认使用不收费的本地模拟模式；真实 AI 接口可在网页的“API 设置”中分别配置。

运行测试：

```bash
cd little_universe
npm test
```

完整功能说明见 [项目 README](little_universe/README.md)。GitHub 仅托管源码；此应用需要 Node.js 与 SQLite 服务端，不能直接作为 GitHub Pages 静态网站运行。
