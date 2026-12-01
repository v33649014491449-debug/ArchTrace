# V5 本地协作后端

日期：2026-11-07。实现入口为 `../server.mjs`，Node.js 24，依赖 ethers 6.17.0。这是同一台电脑上的单个共享演示工作组，不是已经上线的企业协作服务。

## 运行与保存

在 V5 根目录运行 `npm.cmd start`，默认只监听 `http://127.0.0.1:8877/`。可通过环境变量 `PORT` 更换端口。服务不开放局域网；真实手机跨设备测试需要单独规划 HTTPS 与访问控制，不能把电脑上的 127.0.0.1 填到手机。

账号、消息、文件元数据保存为 `data/workgroup.json`，附件字节保存在 `data/files/`。JSON 更新先写临时文件再替换，失败不会公布半完成修改；文件柜每账号 250 MB、全组 1 GB，单文件 25 MB。会话只在服务内存中保存，重启后重新登录，账号与聊天附件不丢失。不要把 data 目录提交 GitHub、打进源码包或上传公共托管。

## 可调用接口

同源的 `/classic/` 和 `/` 使用同一会话和工作组。两个界面在已登录的请求中附带 `X-Expected-User`。若标签页显示的用户与 cookie 的当前用户不同，服务返回 `409 SESSION_CHANGED`。身份始终由服务端会话决定。发送消息支持可选的 `clientMessageId`（UUID），同一账号用同一编号重试同一内容时返回原记录；同号改发其他内容返回 409。

所有接口同源，错误统一为 `{error:{code,message}}`。写入接口要求 Origin 与当前 Host 完全一致；除原始附件上传外，带内容的写入使用 `Content-Type: application/json`。

| 路径 | 输入 / 输出 |
| --- | --- |
| GET /api/health | `{ok,mode,network,chainId}`；不代表链已连接或已部署 |
| GET /api/session | `{user,providers,mode}`；未登录 user 为 null |
| POST /api/register | `{name,email,password}` → `{user}`，密码至少10字符 |
| POST /api/login | `{email,password}` → `{user}` |
| POST /api/logout | 清除当前会话，关闭该会话实时流 |
| POST /api/profile | `{name,organization,roleRequested}` → `{user}`；单位岗位始终为自述 |
| POST /api/wallet/challenge | `{address,chainId:10143}` → `{message,nonce,expiresAt}` |
| POST /api/wallet/verify | `{message,signature}` → `{user,wallet}` |
| DELETE /api/wallet | 清除本地账号绑定，不能撤回历史链上交易或合约角色 |
| GET /api/messages | 最近300条 `{messages,scope:'shared-local-workgroup'}` |
| POST /api/messages | `{text,attachmentIds,replyTo?}` → `{message}`；最多5000字和10附件 |
| GET /api/events | SSE；ready 与 message 事件，message data 为 `{message}` |
| POST /api/files | body 为原始文件字节；X-File-Name 为 encodeURIComponent 文件名 → `{file}` |
| GET /api/files/:id | 登录后获取原件；`?download=1` 强制下载 |
| GET /api/files/:id/analyze | `{analysis}`，包含实际摘要、保存摘要、integrity、类型、大小；文本附有限预览 |

文件对象含 `{id,name,size,mime,sha256,createdAt,url}`。sha256 为不带 0x 的64位十六进制；前端用于链上 bytes32 时可补 0x。服务器根据原始字节重新计算，不接受客户端提交的摘要。文件下载前再次核对摘要，不匹配返回409并停止交付。

附件上传后只对上传账号可见；由上传者发布到聊天后，整个本地工作组的所有注册账号都能读取。其他人不能冒用尚未分享的附件，也不能把别人的附件 ID 当作自己上传的文件发送。这种“单工作组共享”必须展示给使用者；没有实现租户、项目邀请、组织隔离或逐项目成员授权。

## 身份证明的准确含义

- 本地注册验证密码；没有邮件验证码，`emailVerified` 始终为 false，不能称邮箱归属已认证。
- 密码使用独立随机 salt 与 scrypt；会话为随机令牌，HttpOnly、SameSite=Strict、8小时过期。服务仅回环 HTTP，所以没有 Secure cookie；正式 HTTPS 必须另行部署并加固。
- 钱包挑战采用 SIWE 文本字段，绑定来源域、URI、账号 ID、10143、随机 nonce、签发和5分钟过期时间；服务器只接受本会话保存的完整原文，一次验证尝试即消耗挑战。
- 签名恢复地址必须与挑战地址一致；同一钱包不能同时绑到两个本地账号。钱包证明字段为 `proof:'control-only'`，不证明实名、在职、工程资质或项目授权。
- `organizationVerified:false`、`roleStatus:'self-declared'` 不会因为改资料或签名而变为通过。真正合约角色仍需从合约读取，并由项目治理流程配置。
- GitHub、Google、LinkedIn 尚未接 OAuth/OIDC，providers 全为 false；`/api/auth/*` 明确返回未配置。没有伪造第三方成功回调，也不收集第三方密码。

## 文件分析与消息范围

本轮“分析”是本地确定性结构检查：字节数、文件类型、摘要、文本预览、文本行数，JSON 可进一步检查语法和元素数量。图片支持原件预览；PDF目前核对字节与类型，不提取全文。没有调用大模型、OCR、杀毒或工程判断服务；DOCX/XLSX/DWG/IFC只作为原件传送，不能称已语义分析。

聊天通过真实 HTTP 保存和 SSE 推送，可在同一服务的多个浏览器会话中收发；未实现微信完整功能、端到端加密、离线推送、音视频通话、消息撤回、无限历史分页和公网多人部署。

## 静态内容与独立合约入口

公开资源包括前端页面、资源目录与 abi.json。钱包入口 `/wallet/` 和旧书签 `/legacy-wallet/` 共用 `../monad-kit/dist`。钱包入口缺少构建时返回 503 和本机修复指引。钱包页的 CSP 放行固定本机 RPC 端口 8545。工作室内的 Monad 身份与单独钱包页各自使用自己的上下文。

## 本轮实际验证

通过 `node --test tests/server.test.mjs` 运行5组 HTTP 集成场景，2026-11-07实际通过：

1. 本地账号、cookie 属性、错误链拒绝、控钥签名绑定、nonce 重放拒绝。
2. 超时挑战、另一钱包冒签、跨账号重放、钱包重复绑定拒绝。
3. 草稿附件隔离、冒用附件拒绝、跨来源写入拒绝、服务私有文件不公开；分享后组内可读，岗位自述不变为授权。
4. 已知 abc 字节的 SHA-256、附件讨论、结构分析，重启服务后重新登录仍能取回同一消息和原件。
5. 已连接实时视图收到新消息事件。

前三条功能主线采用先失败再实现的纵向开发；后续边界场景是在已实现接口上的回归。首次沙盒回环连接曾报 EACCES，改在获准本机执行环境运行成功，不能把该环境错误称为接口失败。测试钱包由测试程序临时生成并仅作离线签名，没有测试 MON、私钥文件、部署或公链交易。

未做生产安全审计、真实钱包扩展端到端验收、手机真机验收、性能压测或外部身份服务验收。后续公开部署需补真实组织授权、OAuth回调校验、HTTPS、持久会话、备份恢复、内容安全处理、文件保留策略、项目隔离及运维监控。
