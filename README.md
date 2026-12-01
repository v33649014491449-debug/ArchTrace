# ArchTrace 建迹

**A version-aware handoff for design and construction teams.** 一份工程图纸从设计、监理、施工交到建设单位手上时，建迹让每一步都能核对同一份原件。重新上传修改过的文件，可以看到旧确认在哪一步失效。

[打开海外访客演示](https://archtrace-visitor-xpjbrlq5.edgeone.cool/) · [访客版源码与离线入口](docs/index.html)

[63 秒演示视频](media/archtrace-demo.mp4) · [路演 PDF](media/pitch/ArchTrace-Pitch.pdf) · [可编辑 PPT](media/pitch/ArchTrace-Pitch.pptx) · [三分钟讲稿](media/pitch/ArchTrace-SpeakerScript.md) · [桌面实拍](media/desktop-workspace.png) · [手机实拍](media/mobile-workspace.png) · [演示用 PDF 与 DXF](media/samples/)

## 评委可以怎样体验

1. 打开网页，点击「体验版本接力」，查看 TREE-17 的责任人和文件版本。
2. 在步骤里选择一个样例原件，查看其 SHA-256 指纹，并打开核对面板。
3. 修改同一文件中的一个字节，再做比对，观察摘要与后续确认如何变化。公开访客演示在你的浏览器内运行。

## 代码地图

| 目录 | 用途 |
| --- | --- |
| [docs](docs/) | 已部署的单文件访客演示，离线可双击打开，也可直接作为 GitHub Pages 的发布目录。 |
| [collaboration-v5](collaboration-v5/) | 完整工作室，含注册登录、钱包控钥证明、讨论、文件保存、版本接力与原件校验。Node 服务默认监听 127.0.0.1:8877。 |
| [collaboration-v4/hosted](collaboration-v4/hosted/) | 经典工作区，通过 V5 的同源登录与消息服务访问。 |
| [monad-kit](monad-kit/) | Solidity 合约、四个项目角色、测试、部署脚本和独立钱包前端，包含 TREE-17 样例。 |
| [cloud](cloud/) | 已发布云端工作室对应的浏览器静态文件、Worker 源码、数据库迁移与附件对象存储适配。 |
| [scripts/build-visitor.mjs](scripts/build-visitor.mjs) | 从公开工作室前端重建可独立分发的访客页面。 |

## 启动完整工作室

安装 Node.js 24 和 npm。在 Windows 可双击 [启动信任工作室.cmd](collaboration-v5/启动信任工作室.cmd)。也可在仓库根目录依次运行以下命令，然后打开 http://127.0.0.1:8877/?view=journal 。

```sh
npm --prefix monad-kit ci
npm --prefix monad-kit run build
npm --prefix collaboration-v5 ci
npm --prefix collaboration-v5 run build
npm --prefix collaboration-v5 start
```

## 本地验收

```sh
npm --prefix collaboration-v5 test
npm --prefix monad-kit run compile
npm --prefix monad-kit test
```

合约将四种项目角色映射到四个独立 EVM 地址。完整工作室可以连接钱包，查询给定的测试网合约。访客网页版展示版本与原件机制。仓库未登记 ArchTrace 的 Monad 公网部署地址。

## 部署与维护

- 静态托管直接使用 `docs/index.html`。GitHub Pages 可在仓库 Settings → Pages 选择由默认分支的 `/docs` 目录发布。腾讯云海外访客地址可直接使用，持续可用性取决于项目、域名和服务继续运行。[腾讯云域名说明](https://cloud.tencent.com/document/product/1552/127403) · [GitHub Pages 文档](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site)
- 云端工作室构建：`npm --prefix cloud ci`，然后 `npm --prefix cloud run build`。构建结果包括 `cloud/dist/client` 和 `cloud/dist/server/index.js`。使用兼容运行时提供静态文件、名为 `DB` 的 D1 数据库和 `BUCKET` 对象存储，按 `cloud/drizzle` 里的迁移建表。使用 Sites 时可在构建前设置自己的 `ARCHTRACE_SITES_PROJECT_ID` 生成相应的绑定声明。
- 开发访客版：修改 `cloud/client` 里的界面或生成脚本，在系统安装 FFmpeg 并运行 `npm --prefix cloud ci`、`node scripts/build-visitor.mjs`。访客版没有服务端账号或钱包交易功能。
- 自行试部署测试网前，先查看 [测试网样例配置](monad-kit/.env.example) 和 [部署产物说明](monad-kit/deployments/README.md)，由对应钱包持有人完成签名。

第三方依赖与许可见 [THIRD_PARTY_NOTICES](monad-kit/THIRD_PARTY_NOTICES.md)、[工作室前端依赖](collaboration-v5/vendor/) 和 [Manrope 字体许可](collaboration-v5/assets/fonts/OFL-Manrope.txt)。
