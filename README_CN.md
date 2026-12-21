# OpenB300 环球算力

[English](README.md) | 简体中文

面向国内用户的全球 GPU 算力租赁平台（开源 MVP）。聚合美国、日本、新加坡、欧洲、香港等地的 GPU 节点，提供**中文黑白极简界面 + 人民币计价 + 支付宝/微信充值 + 按秒计费 + 秒级开通**的完整租赁闭环，帮助国内开发者与团队绕过海外信用卡、外汇、跨境网络与账号门槛，按需租到全球算力。

> 本地运行零第三方依赖：Node.js >= 24，使用内置 `node:http` 与 `node:sqlite`，中文前端无构建步骤。部署到 Vercel 时只需 `@vercel/blob` 用于 SQLite 快照持久化。

## 一、开源项目调研

| 项目 | 定位 | 技术栈 | 活跃度 / 协议 | 与本需求匹配度 |
| --- | --- | --- | --- | --- |
| [DiWuJi-Club/GPUBay](https://github.com/DiWuJi-Club/GPUBay) | 自托管 GPU 租赁云**控制平面**：SSH 实例、按 token 的 OpenAI 兼容 API（vLLM）、一键 AI 应用、钱包（支付宝/微信）、管理后台、节点 agent（mTLS gRPC）、SNMP PDU | Go + PostgreSQL + Vue 3 | Apache-2.0，pre-1.0，约 660 commits，星标很少 | **最贴近**。适合自建/代管海外机房阶段直接复用；限制是当前主要面向 DGX Spark / GB10（arm64），不是「聚合全球算力」的前台 |
| [TD-ding/gpu-rental-platform](https://github.com/TD-ding/gpu-rental-platform) | GPU 租赁演示平台：资源浏览、下单、订单状态机、管理面板 | React + Express + SQLite | 学习/演示级 | 可参考订单模型，但没有真实实例开通、SSH、计费引擎 |
| [beam-cloud/beta9](https://github.com/beam-cloud/beta9) | 开源自托管 serverless GPU 推理引擎 | Go + Python | 活跃，开源 | 适合做「Serverless 推理」产品形态，不是租赁前台 |
| [gpustack/gpustack](https://github.com/gpustack/gpustack) | GPU 集群管理 + 模型推理 + 按需 SSH GPU 实例 | Python | 活跃，开源 | 适合纳管自有/代管节点和模型服务 |
| [nestrilabs/nestri](https://github.com/nestrilabs/nestri) | 多会话 GPU 串流（云桌面/互动会话） | Rust / Go 等 | 活跃，开源 | 可做浏览器远程桌面体验 |

**结论**：现成开源项目里没有直接覆盖「面向国内用户、聚合全球算力分销」的完整方案。GPUBay 是自建机房阶段最强的控制平面；本仓库走**聚合分销模式**（上游供应商 API + 自营节点），先解决国内用户「人民币付款、按秒租全球卡」的核心体验。

**建议演进路径**：MVP（本仓库，聚合 + 本地化前台）→ 接入 RunPod / Vast.ai / Lambda 真实 API → 有规模后自建/代管海外节点，底层控制平面接入 GPUBay 或 GPUStack，前台与计费保持不变。

## 二、架构

```
国内用户（浏览器）                         运营人员（管理后台）
 算力市场 / 控制台 / 钱包                     概览 / 定价库存 / 用户 / 实例
        │                                             │
        └─────────────── HTTPS / HTTP ────────────────┘
                            │
              ┌─────────────▼──────────────┐
              │  平台服务 (Node.js, 零依赖)  │
              │  认证 · 钱包账本 · 计费引擎  │
              │  实例生命周期 · 供应商路由   │
              └──────┬───────────────┬─────┘
                     │ SQLite        │ 供应商适配器（当前为模拟器）
                     ▼               ▼
               data/openb300.db   RunPod / Vast.ai / Lambda / 自营节点
```

- `server.js`：唯一入口。本地运行时调用 `listen` 启动 HTTP 服务；在 Vercel 上默认导出 Node 请求处理器，由 Vercel Functions 调用。
- `src/services/billing.service.js`：按秒计费。本地每隔 5 秒结算一次；Serverless 环境通过请求触发的惰性 tick（30 秒节流）结算，扣费金额始终按真实经过时长计算。
- `src/providers/`：统一 `provision / start / stop / terminate` 适配器接口，按 `provider.code` 注册；自带模拟节点适配器，开通延迟可配置。
- `public/`：中文单页前端（Hash 路由，黑白极简配色），无构建依赖。

## 三、已实现功能

- **算力市场（B300 出海主力）**：6 个全球地区、10 种显卡（含 **B300 288GB HBM3e / B200 192GB HBM3e** 与 **8 卡 NVLink 整机集群**）、23 款算力商品；按场景胶囊（B300/B200 旗舰、8 卡整机、亚太低延迟、欧美合规出海、高性价比）、地区/显卡/来源筛选与关键字搜索；支持**最多 3 款横向规格对比**；展示国内直连延迟、线路、合规资质与人民币/美元双参考价；镜像含 PyTorch 2.6 Blackwell (CUDA 12.8)、SGLang FP4、PyTorch 2.5、vLLM、ComfyUI、Ubuntu 22.04。
- **出海方案页（`#/overseas`）**：4 套 B300 / 出海业务一键部署模板（DeepSeek-R1 671B FP4、单卡 B300 API、Blackwell 8 卡训练、海外 ComfyUI）、旗舰卡型对比表、全球 6 区域**实时测速探测**、交互式出海算力成本估算器、**企业出海 / B300 集群定制预约**（落库 + 后台跟进通知）、直连海外原厂对比、典型出海案例与 FAQ。
- **账号与开发者体系**：手机号 + 密码注册/登录（scrypt）、短信验证码登录（演示固定 `000000`）、HMAC-SHA256 会话令牌；支持 **SSH 公钥管理**（租用自动注入）与 **开发者 API 密钥（`ob3_...`）** 鉴权自动化扩缩容；认证接口按 IP 限流。
- **钱包与国内财务合规**：人民币余额；支持**支付宝 / 微信支付 / 企业对公银行转账（单笔最高 ¥500,000，含收款专户与附言识别码）**；**国内增值税专用 / 普通发票在线申请**与可开票额度校验；**自定义低余额预警阈值**；兑换码兑换；交易流水与 CSV 导出。
- **控制台与实例风控**：按秒计费、停机停止计费、开机继续、销毁释放库存；实时显示**当前燃尽率**与余额可撑时长；支持**一键全部停机**、定时关机、余额不足自动停机；实例详情支持一键复制 SSH、跨境端口转发、**VS Code / Cursor `~/.ssh/config` 片段**、海外 10Gbps 模型拉取脚本与单机账单 CSV 导出。
- **消息通知**：充值到账、兑换码到账、余额预警、出海咨询状态更新、发票审核结果、自动停机等事件统一写入通知中心。
- **管理后台**：营收与用户/实例/出海咨询/待开票概览、**上游供应商与自营节点状态面板**、新增/调价/上下架商品、用户余额调整与详情、运营页（充值单与兑换码）、**「企业与出海」页（出海集群咨询跟进 + 增值税发票审核）**。
- **自动化测试**：`npm test`，21 组测试覆盖全站核心与企业出海全链路。

## 四、快速开始

环境要求：Node.js >= 24（本地运行不需要安装任何依赖）。

```bash
# 可选：复制环境变量模板
cp .env.example .env

# 启动（默认 http://localhost:3000，首次启动自动建库并写入种子数据）
npm start

# 开发模式（文件变更自动重启）
npm run dev

# 运行测试
npm test
```

默认账号：

| 角色 | 手机号 | 密码 | 初始余额 |
| --- | --- | --- | --- |
| 普通用户（演示） | 13900000000 | demo1234 | ¥500 |
| 管理员 | 13800000000 | admin123 | ¥0 |

> 验证码登录：演示环境验证码固定为 `000000`，任意符合格式的新手机号会自动注册。

环境变量（`.env.example`）：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 本地监听端口 |
| `HOST` | `0.0.0.0` | 本地监听地址 |
| `DB_PATH` | `./data/openb300.db` | 本地 SQLite 数据文件（Vercel 上固定使用 `/tmp/openb300.db`） |
| `SESSION_SECRET` | 开发默认值 | 会话签名密钥，**生产必须修改** |
| `PAYMENT_MOCK` | `1` | `1` 开启模拟支付；生产将其设为 `0` |
| `TICK_INTERVAL_MS` | `5000` | 本地计费结算间隔 |
| `PROVISION_DELAY_MS` | `1800` | 模拟节点开通耗时（Vercel 上为 `0`） |
| `BLOB_STORE_ID` / `BLOB_READ_WRITE_TOKEN` | 无 | 可选，连接 Vercel Blob 后自动注入，用于数据快照持久化 |

目录结构：

```
openb300/
├── server.js           # 唯一入口：本地 HTTP 服务 + Vercel 函数处理器 + Blob 持久化
├── src/
│   ├── app.js / config.js / db.js
│   ├── lib/            # http 错误、金额换算、密码哈希、令牌、路由
│   ├── routes/index.js # API 路由与权限
│   ├── services/       # 认证、钱包、算力目录、计费、实例、后台
│   └── providers/      # 供应商适配器接口 + 模拟节点
├── public/             # 中文黑白前端（index.html / app.js / styles.css）
├── test/platform.test.js
├── vercel.json / .vercelignore
└── package.json
```

## 五、计费规则

- 金额统一用**微元**整数存储（1 元 = 1,000,000 微元），避免浮点误差。
- 每秒费用 = 每小时单价 ÷ 3600；运行中定期结算，流水按实例每分钟合并为一条。
- 停机不计费（保留磁盘与数据）；开机需余额覆盖至少 1 分钟费用。
- 余额不足以支付下一段费用时：按剩余余额尽量结算后**自动停机**，原因记录在实例上，数据保留。
- 销毁实例：结算已运行费用、释放商品库存、允许重新调度。

## 六、API 概览

所有接口返回 `{ "ok": true, "data": ... }` 或 `{ "ok": false, "error": { "code", "message" } }`；需要登录的接口使用 `Authorization: Bearer <token>`。

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | 公开 | 手机号 + 密码注册 |
| POST | `/api/auth/login` | 公开 | 密码登录 |
| POST | `/api/auth/sms-code` | 公开 | 获取短信验证码（演示固定 `000000`） |
| POST | `/api/auth/login-sms` | 公开 | 验证码登录，新手机号自动注册 |
| GET | `/api/auth/me` | 用户 | 当前用户 |
| GET | `/api/catalog` | 公开 | 地区、显卡、供应商、在架商品 |
| GET | `/api/instances` | 用户 | 我的实例与余额 |
| POST | `/api/instances` | 用户 | 租用实例 `{ offeringId, name?, image?, autoStopHours? }` |
| GET | `/api/instances/:id` | 用户 | 实例详情（含消费明细与操作记录） |
| PATCH | `/api/instances/:id` | 用户 | 重命名实例 `{ name }` |
| POST | `/api/instances/:id/stop` | 用户 | 停机（停止计费） |
| POST | `/api/instances/:id/start` | 用户 | 开机（重置定时关机） |
| POST | `/api/instances/:id/auto-stop` | 用户 | 设置 / 取消定时关机 `{ hours }` |
| POST | `/api/instances/:id/reimage` | 用户 | 重装镜像 `{ image }`（仅已停机实例） |
| POST | `/api/instances/:id/terminate` | 用户 | 销毁实例并释放库存 |
| GET | `/api/notifications` | 用户 | 消息列表与未读数 |
| POST | `/api/notifications/:id/read` | 用户 | 单条标为已读 |
| POST | `/api/notifications/read-all` | 用户 | 全部标为已读 |
| GET | `/api/wallet` | 用户 | 余额与流水 |
| POST | `/api/wallet/payments` | 用户 | 发起充值 `{ amountYuan, channel: alipay\|wechat }` |
| POST | `/api/wallet/payments/:id/pay` | 用户 | 模拟支付成功（仅 `PAYMENT_MOCK=1`） |
| POST | `/api/wallet/payments/:id/cancel` | 用户 | 取消待支付充值单 |
| POST | `/api/wallet/redeem` | 用户 | 兑换码兑换到账 `{ code }` |
| GET | `/api/wallet/payments` | 用户 | 充值单列表 |
| GET | `/api/admin/overview` | 管理员 | 概览（含近 7 日收入）与最近交易 |
| GET | `/api/admin/payments` | 管理员 | 全部充值订单 |
| GET | `/api/admin/coupons` | 管理员 | 兑换码列表 |
| POST | `/api/admin/coupons` | 管理员 | 新增兑换码 `{ code?, amountYuan, maxUses?, expiresAt? }` |
| PATCH | `/api/admin/coupons/:id` | 管理员 | 启用 / 停用兑换码 |
| GET | `/api/admin/offerings` | 管理员 | 全部商品与可选项（地区/显卡/供应商） |
| POST | `/api/admin/offerings` | 管理员 | 新增算力商品 |
| PATCH | `/api/admin/offerings/:id` | 管理员 | 调价、调库存、上下架 |
| GET | `/api/admin/users` | 管理员 | 用户列表 |
| GET | `/api/admin/users/:id` | 管理员 | 用户详情（实例列表 + 交易流水） |
| POST | `/api/admin/users/:id/balance` | 管理员 | 调整用户余额 |
| GET | `/api/admin/instances` | 管理员 | 全部实例 |

## 七、部署到 Vercel

已部署地址：<https://openb300.vercel.app>（项目 `openb300`，Vercel Blob 存储 `openb300-state`）。

Vercel 新版架构把整个 Node 应用作为一个 Function，`public/` 里的静态文件由 CDN 直接提供：

- `server.js` 是构建器识别到的根入口（默认导出 Node 请求处理器），同时包含 `@vercel/blob` 快照逻辑。
- `public/` 作为静态资源自动输出，不需要重写规则。
- Serverless 环境下 SQLite 放在 `/tmp/openb300.db`，进程是临时的：冷启动时从私有 Blob `openb300/db.sqlite` 恢复整个数据库；每次有数据变更的请求结束后（通过 `total_changes()` 检测）写回快照。
- 计费 tick 通过请求触发（30 秒节流），扣费金额仍按 `last_billed_at` 真实间隔计算。
- 数据库快照方案适合演示/低并发场景；如果线上并发写入变高，建议将存储层迁移到 Turso 或 Postgres 等托管数据库。

重新部署：

```bash
# 首次需要关联项目、创建 Blob 存储并配置环境变量
npx vercel link --yes --project openb300
npx vercel storage create openb300-state --type blob --access private
npx vercel storage connect openb300-state --yes
printf '%s' "$(openssl rand -hex 32)" | npx vercel env add SESSION_SECRET production

# 部署生产环境
npx vercel deploy --prod --yes
```

> 注意：`vercel.json` 中不要设置 `outputDirectory: public`，否则 Vercel 会把 `public/app.js` 误判为服务端入口；项目设置里的 Output Directory 需保持自动检测。

## 八、接入真实能力

1. **上游算力（RunPod / Vast.ai / Lambda 等）**：在 `src/providers/` 实现同名适配器（`provision` 返回 SSH/Jupyter 连接信息；`start/stop/terminate`），在 `createProviders()` 中通过 `register(code, adapter)` 替换对应 `provider.code` 的模拟器；API Key 走环境变量。
2. **自有机房 / 代管节点**：用 GPUBay 的节点 agent（mTLS gRPC）或 GPUStack 纳管节点，再实现一个「自营」适配器对接其控制平面。
3. **真实支付**：对接支付宝/微信商户接口，支付回调验签后调用 `wallet.applyTransaction(userId, amountMicro, { type: 'recharge', ... })` 入账；将 `PAYMENT_MOCK` 设为 `0` 关闭模拟支付。
4. **短信验证码 / 实名**：可在注册登录流程加入，GPUBay 已内置国内服务商对接可参考。
5. **定价与汇率**：当前所有商品价格为人民币售价；可增加上游成本字段与汇率配置，按实时汇率计算毛利。

## 九、上线前合规提示

本仓库的支付与节点均为演示实现，真实运营前至少需要评估：跨境支付与外汇结算资质（建议通过持牌支付机构/跨境结算通道）、ICP/EDI 等电信业务许可、实名与数据安全合规、上游供应商转售条款、以及海外节点所在地法规。生产环境建议迁移至托管数据库并做好备份与审计。

## 十、后续路线图

- 接入真实上游 API，实现价格/库存同步与多供应商调度（最低成本 / 最低延迟）
- 镜像与模板（PyTorch、ComfyUI、vLLM）、浏览器 Jupyter / VS Code 入口
- 多卡整机、包月/预留实例、竞价实例
- 团队子账号、发票、优惠券、邀请返佣
- 供应商健康检查、故障自动迁移与告警
- 网络加速专线作为增值服务
- 将 SQLite 快照持久化替换为 Turso / Postgres，以支持更高并发

## 参考资料

- GPUBay：<https://github.com/DiWuJi-Club/GPUBay>
- gpu-rental-platform：<https://github.com/TD-ding/gpu-rental-platform>
- Beta9：<https://github.com/beam-cloud/beta9>
- GPUStack：<https://github.com/gpustack/gpustack>
- Nestri：<https://github.com/nestrilabs/nestri>
- Vercel Node Backends：<https://github.com/vercel/vercel/blob/main/skills/vercel-cli/references/node-backends.md>
