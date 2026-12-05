# 测试与回归报告

## 2026-12-05 M12 宠物收尾（W48）

范围：补齐 M12 边界里不依赖真实环境的部分。新增 `src/pet/presence.mjs`（纯函数：盖满整块屏幕才算全屏、越界拉回工作区、可见性判定、轮询防抖与兜底）；`src/pet/desktop.mjs` 接入全局快捷键 `CommandOrControl+Alt+P`（注册失败明确为空）、显示器变化后 `keepInView()`、可选 `fullscreenProbe` 自动隐藏接缝与用户手动优先；`scripts/pet-smoke.mjs` 扩充断言。

命令与结果（Node v24.14.1 / Windows）：`npm test` **259/259 通过、无跳过**（`test/pet.test.mjs` 由 9 项增至 13 项，新增在场判定 4 项：只有盖满整块屏幕才算全屏、越界拉回且尺寸不动、用户手动隐藏优先、连续命中才隐藏/落空即恢复/探测抛错与非数组/拿不到屏幕范围一律不隐藏）；`npm run test:desktop` **9/9 阶段通过**，宠物阶段新增：快捷键已注册或明确为空、手动隐藏与恢复及 `state()`、窗口挪到屏幕外后拉回可见工作区且再次调用不移动、注入假探测后的自动隐藏 → 全屏期间手动显示优先且不再自动隐藏 → 全屏结束后再次命中重新隐藏 → 落空自动恢复；`npm run check` 通过（131 个文件）。全部合成数据，未连接外部站点、未调用真实模型。

说明：真实的全屏探测未接入——本机安全策略禁止 PowerShell 运行时加载 .NET 程序集（`Add-Type` 被拦），Electron 也没有“别的应用是否全屏”的 API，因此只交付经假探测验证的接缝与快捷键/托盘/点击穿透这三条可用手段。边界：形象仍为 SVG 占位；Live2D 未评估；点击穿透与拖动未做真人手感验证；真实站点上“宠物下任务 → 执行 → 气泡核对”仍未以真实模型验证。

## 2026-12-01 M8 项目级记忆范围（W47）

范围：接手并收尾一批未提交的在途改动（2026-11-30 02:39–02:41 写入，由 Gemini 起草）。内容：记忆条目与 agent 任务新增可选 `projectId`；检索按“全局 + 当前项目”过滤并加权；派生不得扩大范围；任务固化项目、所选记忆在请求间校验当前项目；候选记忆归属原任务项目；记忆表单“所属项目”选择器。本轮做了代码审查（错误码映射、身份切换时的存储重建顺序、删项目后的孤儿记忆处理、界面预览是否带项目），未发现需修改的缺陷；仅补冒烟通过文案与文档。

命令与结果（Node v24.14.1 / Windows）：`npm test` **255/255 通过、无跳过**，其中项目级记忆新增 2 项——`test/memory-store.test.mjs`“按项目隔离且兼容无 projectId 旧密文，派生不得扩大到全局或跨项目”（无项目 / 异项目只召回全局、精确选择范围外条目拒绝、全局可收窄派生到项目、手工植入旧密文读出 `projectId:null`）；`test/memory-consent-revocation.test.mjs`“项目级记忆端到端”（伪造 projectId 拒绝 `PROJECT_NOT_FOUND`、切项目后预览不含且启动任务不外发、任务固化 projectId 且模型实收项目记忆原文、确认前切项目候选仍归属原项目、删项目后保留在快照但不被检索、请求间当前项目被外部改动则任务以 `AGENT_CONTEXT_CHANGED` 失败）。`npm run test:desktop` **9/9 阶段通过**，界面阶段执行“创建项目 → 记忆页保存所属该项目的记忆 → 快照固化 projectId → 删除项目记录 → 记忆卡片标为已删除项目”。`npm run check` 通过。

说明：2026-11-30 一节记录的“未纳入提交的在途改动”即本节内容。边界：删项目后关联记忆需本人手动删除；无“按项目浏览”的独立视图；真实使用价值需用户反馈。

## 2026-11-30 M12 桌面宠物优先交互

范围：交互外壳改为桌面宠物（W44–W46），受控执行内核零改动。新增 `src/pet/reducer.mjs`（快照 → 心情 / 台词 / 动作 / 签名，纯函数）、`src/pet/channel.mjs`（`pet:invoke` 白名单与字段重建）、`src/pet/desktop.mjs`（透明置顶无边框窗、独立 preload、托盘、点击穿透）、`src/core/trusted-windows.mjs`（IPC 可信窗口表）；`src/main.mjs` 启动只显示宠物窗，原主界面改为按需召唤的详情面板，宠物窗关闭才退出。

命令与结果（Node v24.14.1 / Windows）：`npm test` **255/255 通过、无跳过**（新增 9 项：归约六项、通道两项、可信窗口表一项，含畸形输入不抛错、恶意动作名、盘符大小写与子框架拒绝）；`npm run test:desktop` **9/9 阶段通过**，新增 `pet-smoke`（独立数据目录）：真实透明置顶窗加载 → 气泡空闲 → 宠物窗无 `window.workbench`、`window.pet` 仅 `invoke/hit/onUpdate` → `site.register` 被拒 `PET_ACTION_DENIED` → 真实站点缺同意被拒 `PAGE_CONTENT_CONSENT_REQUIRED` 且不留任务 → 白名单动作触达控制器并返回其错误码 → 表单站点名单与两项同意随执行方式联动 → 空提交提示 → `panel.open` 召唤详情面板，面板经可信窗口表仍可用全量通道 → 面板关闭后从表内注销 → 同签名不重复开口、busy 转思考；`npm run check` 通过。全部合成数据，未连接外部站点、未调用真实模型。

说明：本轮验证在包含另一批未提交在途改动（项目级记忆范围，11-30 02:39 起）的工作区上完成，该批改动未纳入本次提交。边界：形象为 SVG 占位；全屏应用自动隐藏、Live2D、素材替换未做；真实站点上“宠物下任务 → 执行 → 气泡核对”的完整链路未以真实模型验证（本轮只验通道校验、窗口与面板召唤，执行链路由既有 agent 冒烟覆盖）。

## 2026-11-26 M8 产物按当前项目归档（本机部分）

范围：补齐唯一清单 M8 边界（PLAN.md 第 164 行）“任务产物固定输出目录、按项目归档产物”缺口。`src/controller.mjs` 在 `execute()` 读取当前项目 `currentId` 并把可选 `projectId` 固化进 run 记录，产物写入 `outputs/<company>/<user>/<projectId>/`（无项目走 `unassigned/`）；`src/core/workspace.mjs` 的 `beginRun` / `runView` / `validateState` 接受并校验 `projectId`，旧 run 无该字段仍兼容。归档始终在 `dataDir` 内，不写入项目 root 文件夹；产物校验与打开仍以输出根为 base，`within` 与相对路径判定天然覆盖子目录，越界/符号链接/跨用户边界不变。

命令与结果（Node v24.14.1 / Windows）：`npm test` **244/244 通过、无跳过**（新增 2 项：workspace 层 projectId 校验往返 + 子目录产物归属与跨用户拒绝、controller 层无项目/当前项目/跨身份的 run 归属；另修复 file-url 测试改为显式构造盘符大小写，摆脱 cwd 盘符依赖，连续六轮复跑全绿）；`npm run test:desktop` **8/8 阶段通过**，主进程阶段设当前项目后断言完成 run 的 `projectId` 与产物落在 `<dataDir>/outputs/mock-acme/alice/<projectId>/`、且不在项目文件夹内，UI 阶段项目列表断言改为针对“界面回归项目”本身（容忍归档项目共存）；`npm run check` 通过。全部合成数据，未连接外部站点、未调用真实模型。边界：项目级记忆范围仍未接入；真实使用价值（是否按项目组织）需用户反馈，不以本机回归替代。

## 2026-11-18 W13 自定义站点安全 GET 按钮规则配置（本机部分）

范围：补齐唯一清单 §9 W13“安全GET按钮规则配置/自定义站点按钮授权入口”缺口。`src/sites/registry.mjs` 在字段白名单与持久化中新增 `queryKeys`/`readOnlyActions`，与 `src/browser/interactive-policy.mjs` 共用导出的校验函数；`src/controller.mjs` 构造受控浏览器时把规则随自定义站点透传；`src/ui/index.html` 与 `src/ui/app.js` 增加规则填写、回填、解析与列表展示。旧站点缺少字段时默认为空，不放大任何权限：按钮未命中规则仍返回 `WRITE_CONFIRM_REQUIRED`，命中后仍须同源、已允许路径、非敏感查询参数、GET 表单/链接与人工登录边界。

命令与结果（Node v24.14.1 / Windows）：`npm test` **242/242 通过、无跳过**（`test/sites.test.mjs` 由 3 项增至 6 项：规则持久化并进入 `validateInteractiveSite`、旧站点数据兼容默认空规则、越界路径/敏感参数/非法 kind/过量配置拒绝且 revision 更新保留规则）；`npm run test:desktop` **8/8 阶段通过**，UI 阶段从真实表单填写 `/login: state` 与两条按钮规则，断言 `snapshot.sites` 的 `queryKeys`/`readOnlyActions` 及列表“2 条只读按钮规则”；`npm run check` 通过，检查 114 个文件。全部合成配置，未连接外部网站、未调用真实模型。

证据边界：本次只验证规则从 UI→本机存储→浏览器策略的链路；真实站点的控件选择器、SSO/CDN/iframe/API 兼容与精确业务步骤恢复仍需用户提供目标系统后验收，不因本机配置入口完成而勾选 W13 父项。

## 2026-11-18 M-D7 W15 归纳管线与 Windows 文件 URL 来源校验修复

范围：按[架构设计 v1](../designs/yuanyu-workbench-harness-design-v1.md) §4.7 落地人工示范→数据配方归纳：新增 `src/agent/induct.mjs`（安全 trace 输入、单个 `propose_recipe` 闭集 tool call、按示范站点/控件/值做确定性校验、系统派生 open 步骤、`replayRecipe`+`verifyTaskResult` 确定性试运行、一次失败回喂、用户确认），`src/model/gateway.mjs` 新增只允许 `propose_recipe` 的 `createInductionRequester`，`src/controller.mjs` 新增 `agent.induct` / `agent.induct.confirm` / `agent.induct.discard`，`src/agent/store.mjs` 新增 `saveInducedSkill`，`src/ui/app.js` 新增候选确认视图。产物是可核对的数据步骤，不是代码；重放仍走四工具 schema、站点白名单、角色/名称唯一匹配与 consent 全链。

命令与结果（Node v24.14.1 / Windows）：`npm test` **239/239 通过、无跳过**（M-D7 新增 `test/induct.test.mjs` 五项：五步管线与 usage 透传、闭集 schema 拒绝散文/多调用/错名/额外字段、站点/角色/名称/值确定性校验与 ≤3 参数槽、试运行失败回喂一次后成功与二次失败终止、凭据文本/非法示范/非 induction 预算档拒绝；`test/induct-controller.test.mjs` 两项：示范→归纳→确认→保存→本机重放全程零真实模型，身份切换后候选不跨身份泄露；另有 `test/file-url.test.mjs` 两项）；`npm run check` 通过，检查 **114 个文件**；`npm run test:desktop` **8/8 阶段连续两轮通过**，含真实 UI 人工示范录制→保存→参数化重放→旧 ref 拒绝→仅当前步骤重新观察一次。全部合成数据，未调用真实模型、未执行业务写入。

桌面验证期间定位并修复两个既有问题（均非 M-D7 回归）：① Windows 上 `pathToFileURL` 由 `import.meta.url` 推导时保留小写盘符（`file:///d:/...`），Electron 加载后帧 URL 规范化为大写（`file:///D:/...`），主进程与 desktop/demonstration/agent 三个冒烟脚本的来源校验因此误拒自己的渲染器，表现为 `IPC_DENIED`、`boot-status` 显示"请求来源不受信任"；新增 `src/core/file-url.mjs` 的 `isSameFileUrl`，仅在两端均为 `file://` 时按平台规范化路径（Windows 盘符/路径大小写不敏感），远程 URL 与非字符串一律拒绝，主进程 IPC 与 `will-navigate` 及三个冒烟脚本统一使用。② 示范冒烟在快照重绘期间读取 `.demonstration-act` 等控件会命中 `null`，改为同一渲染回合内原子提交并在就绪判定中容忍元素暂时消失，未放宽任何产品侧权限。修复前同一套代码在 HEAD 基线与修改版均可复现失败；修复后连续两轮全部阶段通过。

证据边界：归纳请求只有用户明确同意任务文本、且本人已配置 Chat Completions 兼容模型时才发生；usage 随候选进入 `snapshot.induction` 供核对，不参与评分。真人评估、真实模型归纳质量、任意手势录制与任意业务学习仍未验收，不因本机零模型回归而勾选 W14/W15 父项。

## 2026-11-18 M-D6 W14 盲测成本口径与人工纠正统计接线（Harness 第五步）

范围：按[架构设计 v1](../designs/yuanyu-workbench-harness-design-v1.md) §4.6 接线两件事，不改变确定性评分。（1）`src/model/evaluation.mjs` 的 `model:eval` live 报告新增 `costTokens:{promptTokens,completionTokens}`——每题结果（`results[].costTokens`）与汇总（`summary.costTokens`）均携带提供方报告的 token 用量；`proposeModelPlan` 通过可选 `onUsage` 观察回调透传网关已解析的 usage，纯观测、不进入计划或评分。离线模式零模型调用，`costTokens` 一律为 `null`；未报告或非法用量（负数/非整数/非数字）诚实置 `null`，绝不伪造成本。评分仍为确定性代码，只看规划答案、不看生成过程。（2）人工纠正统计口径按附录口径文档落盘。

命令与结果（Node v24.14.1 / Windows）：`test/model-evaluation.test.mjs` 由 17 项增至 20 项，新增三项 M-D6 回归：逐题/汇总成本累计且分数不变、未报告/非法用量保持 null 且离线为 null、网关真实接线把提供方 `prompt_tokens`/`completion_tokens` 透传且不外泄密钥与原文。全部合成数据，未调用真实模型。

### 附录：人工纠正与修正次数的统计口径（M6/W14 真实对照验收的数据定义）

以下口径供真实模型/业务的成功率、费用、人工纠正次数对照评测使用；本机合成回归不产出这些实测数据，接线完成不代表真实模型质量通过。

- **人工纠正次数** = `awaiting_review` 终态被用户拒绝的次数 + `handoff` 次数。数据来自运行记录 `task`/`steps` 的终态与步骤 status（`src/agent/store.mjs`），由评测脚本离线聚合，不在模型上下文内统计。
- **修正次数** = `budget.used.corrections`（跨 attempt 累计的单轮修正计数，见 budget v2）；与「人工纠正次数」分列，二者不可相加或互相替代。
- **盲测 token 成本** = `model:eval` live 报告的 `summary.costTokens`（`promptTokens`/`completionTokens` 之和）；离线 `not_run` 报告成本为 `null`，不等于零成本或已通过。
- **复现口径** = 每任务重复运行 ≥2 次后取统计，单次结果不作为稳定结论；同一任务的多次运行须明确各自终态与纠正/交接计数，避免把偶发成功记为稳定能力。

日期：2026-11-16。状态：M7个人开源版范围调整已实施并验证——桌面版移除登录注册/推广额度/公司流程界面，自定义模型连接为唯一模型入口；工作区锁PID复用缺陷修复（曾导致启动白屏）。`npm test` 260/260通过（含4项锁映像复用回归），`npm run check` 123文件通过，`npm run test:desktop` 8/8阶段通过（desktop-smoke公司UI流程改为元素不存在断言+IPC层校验，product-ui-smoke重写为个人开源版断言，product-integration-smoke保留真实HTTP账号安全回归）。此前记录的M5/M6组件验证仍真实有效，仅桌面产品不再接入展示。真实模型/业务效果对照、生产与尚未开发部分按唯一清单保留。

## 2026-11-18 完全独立个人向收敛验证（M11）

范围：按产品决定整体取消账号服务、推广额度、公网部署与企业入口方向，收敛为完全独立本机 Agent。删除 `src/service/` 全部模块、账号客户端与推广规划、`src/ui/demo-account.mjs`、`deploy/` 部署样例、`docs/OPERATIONS.md` 及 `package.json` 的 `service`/`service:admin`/`readiness` 脚本；身份函数 `accountIdentity`/`isAccountIdentity` 迁至 `src/core/identity.mjs`（agent/core/memory/project 四处 import 改指本地模块）；controller 移除全部 productClient/sponsored/model.source/developer.contact 分支与账号动作，snapshot 不再暴露 product/企业公开示例。

命令与结果（Node v24.14.1 / Windows）：`npm test` **227/227 通过**（较上轮 285 减少的 58 项为随账号服务移除的 8 个运营测试；保留的撤权测试改写为本机身份切换隔离：demonstration-security 切 bob 后示范不可见、切回 alice 旧示范已取消；memory-consent-revocation 切 bob 后记忆为空、切回 alice 原记忆完整恢复；demonstration-smoke 去掉账号脚手架、保留示范录制→重放恢复并断言零模型用量）；`npm run test:desktop` 8/8 阶段通过；`npm run check` 通过。`model:eval` 盲测入口与全部确定性/安全回归保留。

证据边界：全部合成数据，未调用真实模型或企业系统；M5/W23 路线整体取消，不再列为待办。账号/额度相关测试删除后，"额度耗尽不重试""账号撤权隐藏"等历史验证仅为归档记录，不再属于现行产品断言；现行等价安全语义为身份切换隔离。M10 的 M-D5/M-D6/M-D7 与 W13/W14/W15/W17/W18 的真实环境项边界不变。后续文档链接检查不应再引用已删除的运维文档。

## 2026-11-17 Harness 升级 M-D1–M-D4 验证（架构设计落地前四步）

范围：按 `designs/yuanyu-workbench-harness-design-v1.md` 迁移顺序实施前四步——M-D1 前缀稳定契约成文（registry 披露顺序契约注释 + `PROMPT_VERSION=2`）；M-D2 错误回喂三分类（`recovery-policy.mjs` 数据化 A/B/C 分类与 `TRANSIENT_READ_CODES`，executor 纯读工具瞬时错误推导 `not_started`，A 类以工具消息观察回喂且不消耗修正额度，打转指纹 `AGENT_LOOPS_DETECTED`）；M-D3 收紧式并行（executor 全局 busy 锁改站点粒度锁：open/observe 按站点并发、act/handoff 全局互斥；tool-loop 仅异站纯读批量并发、部分失败合并、降级串行）；M-D4 成本观测（网关 `usage` 解析透传 `{message,usage}`、循环累计并把 `usage/promptVersion/compactions` 落入任务终态白名单、budget schema v1→v2 原子迁移新增 `compactions` 键与 standard/induction 分档 caps 与 zeroable 清单）。

命令与结果（Node v24.14.1 / Windows）：`npm test` 285/285 通过（新增 `test/harness-upgrades.test.mjs` 九项：前缀稳定契约跨轮字节相同；A 类瞬时读取错误回喂为观察且修正额度为 0、act 失败保持 may_have_occurred 直接停止、同一失败调用重复触发打转检测；异站纯读并发执行且工具消息按调用序对应 tool_call_id、同站批量与非纯读批量降级串行；usage 跨轮累计/未报告保持 null/非法用量拒绝；budget v2 分档 caps、v1 迁移、compaction 记账；任务终态 usage/promptVersion/compactions 白名单落盘与非法值拒绝）；`npm test` 连续 12+ 轮复跑中仅 2 轮出现 `product-client` 偶发 503（本机 SQLite 临时目录环境抖动，product 模块本轮未改动，HEAD 同环境复跑未复现该路径），其余轮次全部 285/285；`npm run check` 133 文件通过。既有 276 项回归中三处断言随网关返回形状演进同步更新（`model-gateway`/`model-profiles`/`attachments` 的 requester 断言改为 `{message,usage}`）。全部合成数据，未调用真实模型或企业系统；M-D5 压缩（条件触发默认不实施）、M-D6 W14 盲测接线与 M-D7 W15 归纳管线未在本轮范围。

## 2026-11-17 M9 多模态任务附件验证

范围：通用浏览器任务可携带图片/文档/文本/音频附件（不支持视频），`src/agent/attachments.mjs` 校验与 parts 构建、任务存储落盘（`attachments/<taskId>/`）、仅首个用户消息的多模态数组网关校验、tool-loop 14MB 上下文上限、输入区附件 UI（chips/移除/视频拒绝）。

命令与结果（Node v24.14.1 / Windows）：`npm test` 276/276 通过（新增 `test/attachments.test.mjs` 五项：类型白名单与视频显式拒绝/大小数量上限/data URL 逐字节核验；parts 构建（图片 image_url、文本摘录、PDF 仅登记）；网关仅首条用户消息接受 parts 且原样发送；存储白名单/落盘往返/篡改拒绝；控制器端到端——图片附件任务经 awaiting_review→确认完成、附件按任务落盘、模型首请求实收 image_url part）；`npm run check` 131 文件通过；`npm run test:desktop` 8/8 阶段通过，UI 阶段新增"DataTransfer 注入图片+文本+视频→视频被拒、chips=2→移除→清空"断言。全部合成数据，未调用真实模型或企业系统；附件仅在用户确认同意任务文本外发时随首条消息发送。

## 2026-11-16 M8 项目化工作验证

范围：项目以新建空目录或本地已有文件夹登记开始（`src/project/store.mjs`、控制器 `project.*` 动作、`workbench:pickDirectory` 目录选择 IPC、`src/ui/project-ui.js` 项目视图）。项目仅为目录登记：导入不移动/复制/修改文件，删除只移除登记记录；路径须为仓库外真实目录且无符号链接，按身份隔离。

命令与结果（Node v24.14.1 / Windows）：`npm test` 271/271 通过（新增 `test/project-store.test.mjs` 十项：创建/非空拒绝/仓库与相对路径拒绝/导入/重复真实路径拒绝/重命名与当前切换修订裁决/删除不删文件/跨身份隔离/符号链接拒绝/状态篡改拒绝；`test/controller.test.mjs` 新增控制器动作通道集成：导入+新建+快照+打开位置回调+删除+跨身份隔离）；`npm run check` 126 文件通过；`npm run test:desktop` 8/8 阶段通过，UI 阶段新增"界面创建空项目（真实建目录并标记当前）→删除记录→用户目录仍在"断言。全部合成数据，未调用真实模型或企业系统。

本报告只记录独立新项目，旧项目测试结果不迁移为本项目证据。输入均为隔离合成数据，无真实企业系统、OA身份、生产数据或收费模型调用。

## 个人开源版范围调整与白屏修复（2026-11-16）

- **白屏根因**：11-13遗留的工作区锁记录pid 2232，该PID已被`svchost`复用，`process.kill(pid,0)`误判"实例存活"，主进程初始化被`WORKSPACE_LOCKED`拒绝，渲染层无数据白屏。手动清除陈旧锁后恢复。
- **锁修复**：`src/core/workspace.mjs`、`src/agent/store.mjs`、`src/model/profiles.mjs`、`src/memory/store.mjs`四处锁文件新增`image`（持有进程映像名）；Windows上pid存活时用`tasklist`比对映像名——被其他映像复用视为陈旧锁自动清除，同映像存活进程仍拒绝，无法核验时保守拒绝。新增四项回归测试（复用恢复/遗留锁恢复/同映像拒绝，win32专用缺ping跳过）：`test/core-workspace.test.mjs`、`test/agent-store.test.mjs`、`test/model-profiles.test.mjs`、`test/memory-store.test.mjs`。
- **范围调整**（M7，详见PLAN）：`src/main.mjs`不再启动15334账号服务、不创建productClient；`src/ui/index.html`删除入口选择/注册/登录/邮箱验证/企业联系面板、公司导航与视图、账号与额度设置节、模型来源切换与推广模型行、开发者联系弹窗；`src/ui/app.js`同步清理全部对应代码路径（renderCompany、authenticate、renderProduct精简为锁定态处理、发布到公司按钮、推广文案），保留productLocked空安全以兼容账号宿主挂载与撤权锁定。
- **桌面冒烟更新**：`scripts/desktop-smoke.mjs`公司UI流程改为"登录注册与公司流程元素不存在"断言+受控IPC层Mock发布校验+跨身份隔离断言；`scripts/product-ui-smoke.mjs`重写为无账号快照的个人流程断言（模型连接费用确认、合成写入、参数化、受控示范、无模型HTTPS重放恢复、撤权清理兼容、6档布局）；`scripts/product-integration-smoke.mjs`保留真实HTTP注册/验证/额度/撤权IPC安全回归。
- **验证**：`npm test` 260/260（Node v24.14.1，无跳过）；`npm run check` 123文件；`npm run test:desktop` 8/8阶段退出码0。账号服务端、Mock公司共享IPC层、记忆撤权等既有安全回归全部保持通过。未触发任何真实模型或企业请求；本条不新增真实环境验收结论。

## 记忆撤权与选定记忆外发授权回归（2026-11-13）

本轮只补回归证据、不改功能代码。先用隔离合成账号诊断撤权链路：确认`invoke()`入口的全局授权复验已使撤权后所有记忆IPC返回`AUTH_REQUIRED`、`snapshot.memory`整体隐藏，因此**未发现需要修复的安全缺口**，不为此改动控制器。

- 新增`test/memory-consent-revocation.test.mjs`（4项）：
  - 账号撤权后`snapshot.memory`为`{revision:0,available:false,entries:[],settings:...}`且`identity:null`；`memory.preview/diff/save/enabled/confirm/settings/forget`全部被拒；重新登录恢复本人同一条记忆、没有撤权期间的写入；切换到另一账号后记忆为空，写回本人后仍只见本人记忆。
  - 选定记忆外发必须逐次明确同意：缺`consent.memory`、重复或不存在的`memoryIds`均被拒，且拒绝发生在模型请求之前（请求数组为空）。
  - 正常选择时，记忆仅作为`Task-scoped reference DATA`出现在本次工作上下文；首次模型请求含所选记忆文本，不含页面正文或合成密码。
  - 请求间用第二个记忆库实例修订所选记忆后，`memory.check()`失效，任务以`AGENT_CONTEXT_CHANGED`停止且不标为完成。
- 验证：Node **v24.14.1** 下`npm test` **256/256通过、无跳过**；`npm run check`通过，检查122个文件；`npm run test:desktop`复跑8/8阶段通过（详见下文全量验证节）。
- 证据边界：以上均为本机合成回归，补上W27清单中「账号撤权的端到端回归」子项，真实模型/业务的成功率、费用与人工纠正次数对照仍保持未勾选；M6父项按A→B→C整体验收不关闭，W23及W13—W18父项仍按[唯一清单](PLAN.md)保留。工作区仍未提交、未推送。

## 全量验证：单测、UI、功能与用户交互（2026-11-13）

本轮只做验证、不改代码。输入全部为隔离合成数据；没有真实模型、企业系统、OA身份或付费调用。环境为仓库外Node **v24.14.1**（`D:/wsl/workspace/node/node.exe`，Windows）；默认PATH的v22.22.2不满足项目≥24要求，宿主环境另注入了`ELECTRON_RUN_AS_NODE=1`。

- 单测与静态检查：`npm test`连续两次均 **252/252通过、无跳过、无失败**；`npm run check`通过，检查121个文件的JavaScript语法与Markdown本地链接。
- 真实Electron UI／功能／交互闭环：`npm run test:desktop`连续两次均 **8/8阶段通过、0失败**，覆盖系统加密与持久重开、双网页真实读取与10月/9月核对、个人Skill、同公司独立凭据、跨公司拒绝、撤回与取消、错误登录；隔离备份/新目录恢复；真实页面计划确认→执行→产物→保存→发布→同事导入→换月复用（1440/1024无水平溢出）；UI增强（v2—v5修订、停用/启用、撤旧发布、站点注册、模型未配置禁用、深浅主题、1920/1366布局）；交互浏览器可信填充、人工登录/MFA接管、只读筛选、页面变化与过期引用、敏感内容过滤、业务写入拒绝；参数化浏览器Skill；通用浏览器UI的计划确认→登录接管→网页核对→保存置顶→首页重跑；受控示范录制与一次性恢复。链路使用真实BrowserWindow、主进程IPC、preload隔离、OS账号加密与独立Chromium网页。
- 离线模型规划评估：`npm run model:eval -- --offline`返回`mode:offline`、`status:not_run`、14道固定配方题、`requestsAttempted:0`、`networkRequests:0`、`scorePercent:null`。这验证题库与评分链路可用，**不代表真实模型质量或生产业务验收**；live入口需另行提供付费许可、仓库外配置与请求上限。
- 只读部署就绪预检：用仓库外临时占位配置运行`npm run readiness`，结果`ready:false` / `noticeCode:CONFIGURATION_ONLY_NOT_LIVE_VERIFIED`。`NODE24_RUNTIME`、`SQLITE_RUNTIME`、`CONFIG_FILE_SAFE`、`CONFIG_SCHEMA`、`PRODUCTION_MODE`、`LOOPBACK_BINDING`、`PRIVATE_DATA_DIRECTORY`、`PERSONAL_QUOTA`、`PROMOTION_BUDGET`、`DEVELOPER_CONTACT`均OK；占位HTTPS域名`PUBLIC_HTTPS_ORIGIN`与未配置提供方`PROVIDER_CONFIGURATION`为NO。预检不联网、不读取密钥内容，并保留DNS/TLS、服务账号与ACL、账号核实流程、备份恢复演练、真实模型连接与预算5项人工检查。W23公网部署仍未验收。
- 便携开发包：`npm run pack`生成未签名目录，校验 **76个应用文件** 的SHA256清单（`signature:unsigned-development`），不含账号、密钥或运行数据；`verifyPackage`复核通过。包内独立`electron.exe`完整闭环 **退出码0、8/8阶段通过**。调用注意：宿主注入的`ELECTRON_RUN_AS_NODE=1`会让Electron以纯Node模式启动（报`bad option: --smoke`或`BrowserWindow`导出错误），需清除该变量并显式传`resources/app`路径；`scripts/launch.mjs`本来就会删除该变量，`npm start`/`npm run test:desktop`不受影响，这是调用环境差异而非应用缺陷。
- UI截图目视检查：本轮生成20张截图（写入忽略的`output/screenshots`），目视核对浅色1440、深色1920、窄屏1024、个人/企业入口、合成写入确认对话、已完成任务卡、Skill重放确认、示范录制等9张；未见水平溢出、控件重叠、文字截断或不可读对比度，深浅主题与多分辨率布局正常。截图是合成状态，不等于真实业务页面验收。
- 证据边界：本轮无代码改动，全部结论为本机合成/开发验证。离线评估`not_run`不等于模型通过；`ready:false`不等于上线就绪；未签名便携包不等于生产安装包。真实模型/业务的成功率、费用与人工纠正对照、当时尚未补齐的账号撤权端到端回归（已由同日后续节补齐）、W13—W18与W23父项仍按[唯一清单](PLAN.md)保留。所有改动仍在工作区未提交、未推送。

- 同日 07:26 独立复核（用户再次要求全量测试，期间无代码改动）：`npm test`连续两次252/252无跳过，`npm run check`121个文件，`npm run model:eval -- --offline`14题/0次请求/0次网络，`npm run readiness`仍为`ready:false`（10/12项OK，占位域名与未提供方被拒），`npm run test:desktop`连续两次8/8阶段0失败，`npm run pack`再次生成76个文件且SHA256清单校验通过、包内闭环退出码0/8阶段。截图重新生成26张，任务卡目视正常，深色1920与窄屏1024截图与首次验证内容一致、未见布局回归。两次全量结果一致，未发现新问题；本条只记录复核证据，不新增验收结论。

## 界面体验与本机演示测试账号（2026-11-13）

- 需求：隐藏默认滚动条；为本机合成演示提供默认填写的测试登录账号，便于上线前测试。输入均为隔离合成数据，无真实模型、企业系统或付费调用。
- 滚动条：`src/ui/styles.css`新增`*{scrollbar-width:none}`与`::-webkit-scrollbar{display:none}`，隐藏主窗口右侧及内部区域的默认滚动条，保留滚轮、触控板与键盘滚动；未使用`overflow:hidden`禁用滚动。
- 测试账号：新增`src/ui/demo-account.mjs`（冻结常量＋纯函数）。仅当可信主进程`snapshot.product.deployment==='local_demo'`时，个人账号注册/登录表单默认填入固定合成账号，两个内建合成站点的凭据弹窗默认填入公开的`demo / demo123`；界面提供“重新填入测试账号”按钮与明确提示。`configured`/`unconfigured`等部署一律不预填；预填值来自前端合成常量，不从凭据库解密或回传真实密码；提交、退出或切换账号后立即清空，不缓存localStorage。
- 桌面验证发现并修复的回归：`npm run test:desktop`最初连续3次在`desktop-smoke.mjs`“运行启动后取消”用例失败（实际`running`、期望`cancelled`）。根因是A阶段把取消标记提前后，运行在`cancel()`等待其他子系统期间自行结束并清空`active`，`cancel()`提前返回、没有写回终态。改为标记时记住在途token，`await`之后无论`active`是否已清空都对该token写入`cancelled`；修复后连续3次桌面闭环全部阶段通过，`controller.test.mjs`“启动即取消”回归仍全绿。
- 验证：Node **v24.14.1** 下`npm test` **252/252通过、无跳过**（新增`test/demo-account.test.mjs` 2项：部署判断与合成值/冻结边界）；`npm run test:desktop`通过8个阶段（Electron加密与重开、备份恢复、UI与UI增强、交互浏览器、参数化Skill、通用浏览器UI、受控示范）；`npm run check`通过，检查121个文件。
- 证据边界：本机合成演示便利功能，不构成真实账号体系、生产服务或上线验收；M6父项、W23及真实模型/业务对照仍按[唯一清单](PLAN.md)保留。桌面闭环属于开发验证记录。

## M6 C 阶段：跨任务复用与生命周期（2026-11-13）

本轮在B阶段已推送的基线上继续，只做本机合成数据与最小增量接线，不生成第二份并行清单；无真实模型、企业系统或付费调用。

- 运行环境：Node **v24.14.1**（`D:/wsl/workspace/node/node.exe`，Windows）；默认PATH的v22.22.2不满足项目≥24要求。
- 命令与结果：`npm test` **250/250通过、无跳过**（新增`test/memory-lifecycle.test.mjs` 8项）；`npm run check`通过，检查119个文件。
- 现状核对：C阶段底座（本机检索、派生失效、级联遗忘、恢复后停用、Skill推荐、备份白名单与来源凭证）在A阶段已实现，本轮不重写，只补缺口与证据，不把"有代码"改写成"新完成"。
- 修复1（摘要选择留存）：任务摘要由自动active改为proposed候选，7天未确认清理、需`memory.confirm`后才生效（确认后30天）、同一任务去重；修复`awaiting_review`任务在`agent.confirmResult`后只补经验候选、不补摘要的缺陷，两条完成路径统一调用`offerEpisode`。未确认候选不进入`memory.preview`与上下文外发。
- 修复2（失效/冲突差异）：新增`memory.diff{id,expectedRevision}`只读接口，历史密文解密后按本人/记录/revision绑定校验，只返回标题、内容、核实/有效期、revision与状态等白名单字段；界面对"需重新核实/已被新版本替代"条目提供"查看差异"，记忆revision变化即清空。拒绝篡改密文、跨身份、过期CAS与伪造字段。
- 新增回归（8项）：备份精确白名单与恢复后全部停用、逐条启用；历史清理保留Skill最小来源凭证；diff白名单/跨身份/篡改/CAS；污染过滤与检索5条/约1500字节预算不因差异接口放宽、过期事实不再召回；摘要候选确认链与到期清理；控制器闭环（开关关闭不生成、打开时在结果确认后生成proposed、核实后才可召回、不自动保存Skill、diff严格校验）。
- 证据边界（C阶段完成时）：W27前两个子项与本机合成回归子项为本机验证；当时账号撤权的端到端回归尚未补齐（已由同日后续节完成），真实模型/业务的成功率、费用与人工纠正次数对照至今仍未开始。W24—W27父项按A→B→C整体验收保持未关闭；真实网站、真实模型与生产业务没有通过本轮验证；W13—W18、W23父项保持未关闭。详见[模块契约](CONTRACTS.md)与[唯一清单](PLAN.md)。

## 分支改名与推送前复核（2026-11-13）

按用户要求把本地`codex/personal`改名为`personal`、`codex/enterprise`改名为`enterprise`；只改分支名，不改提交历史，两分支仍为独立根提交。远程原有的`codex/personal`保留为改名前的历史别名，不再更新；企业分支不上传公开仓库。

- 推送前复核：Node **v24.14.1** 下`npm test` **242/242通过、无跳过**，`npm run check`通过（117个文件）；输入仍为隔离合成数据，无真实模型、企业系统或付费调用。
- 同步维护：[AGENTS.md](../AGENTS.md)、[版本说明](EDITIONS.md)、[唯一清单](PLAN.md)、[模块契约](CONTRACTS.md)、[使用指南](GUIDE.md)、[README](../README.md)中的当前分支名与推送约定；历史验证记录保留原分支名并加注现名。`.gitignore`新增`.workbuddy/`，本机工作记录不进入公开仓库。
- 证据边界：本轮是分支命名与文档同步，不新增功能验收；M6父项、W27及真实环境验收仍按[唯一清单](PLAN.md)保留。

## M6 B 阶段：有限反思与自我修正（2026-11-13）

本轮继续在既有未提交的M6改动上做最小增量接线，不生成第二份并行清单。输入均为隔离合成数据；无真实模型、企业系统或付费调用。

- 运行环境：仓库外Node **v24.14.1**（`D:/wsl/workspace/node/node.exe`，Windows）。默认PATH为Node v22.22.2，不满足≥24要求；`readiness`/`product-client`在Node 22下的失败属于环境差异，不通过放宽预检消除。
- 命令与结果：`npm test` **242/242通过、无跳过**（新增12项B阶段用例，连续复跑一致）；`npm run check`通过，检查117个文件的语法与Markdown本地链接。接线过程中曾出现`account-admin.test.mjs`两条`fetch failed / bad port`的本机端口偶发错误，随后连续全量复跑未再出现，未计入代码回归。
- 接线1（错误分类与共享额度）：`src/agent/recovery-policy.mjs`的`classifyRecovery`从孤立模块接入`runBrowserToolLoop.reflect`与`replayRecipe`的失败分支；`onBudget`返回主进程`claimBudget`的累计`used`，`used.corrections`成为跨attempt唯一修正裁决。越权、撤权、写入确认、提供方/额度/费用/限流/超时、未知回执、页面结构与模型配置变化一律停止；登录/MFA交人工接管。修正后重复同一调用以`AGENT_CORRECTION_NO_CHANGE`停止。
- 接线2（修正与复验可见）：新增`task.reflections`严格白名单记录（problemCode / evidenceIds / proposedCorrection / checkResult / nextAction），store按字段与枚举校验；`onReflection`在修正开始与独立Verifier复验结束后各写一次，任务卡展示问题、动作、复验结论与下一步。修正后的动作仍走原工具策略、授权复验与Verifier；不自动改Skill、权限或记忆。
- 接线3（脱敏经验候选）：记忆设置新增独立`rememberLessons`（默认关闭），仅本人已完成且有复验记录的任务生成`kind:'lesson'`的`proposed`候选，7天未确认清理、需`memory.confirm`才生效；内容只含安全错误码与复验结论，同一运行ID不重复生成。控制器在`agent.confirmResult`后补生成，候选保存失败不影响任务完成。
- 新增回归（`test/reflection-recovery.test.mjs`，12项）：分类边界与停止码；开启/关闭额外复核；一次修正后独立Verifier复验与预算占用；共享预算拒绝第二次修正；无变化调用停止；越权/费用/超时/未知结果不重试；Skill重放与模型复核共用额度、登录错误交人工；修正记录白名单与继续保留；候选开关、默认待确认与到期清理；控制器闭环验证开关关闭/打开两种情况下候选生成、记录脱敏及不自动保存Skill。
- 证据边界（B阶段完成时）：W26两个子项为本机合成验证；W24/W25/W26父项仍不关闭，当时W27（C阶段）尚未开始；真实模型/业务的成功率、费用、人工纠正次数对照至今仍未开始。真实网站、真实模型和生产业务没有通过本轮验证；W13—W18、W23父项保持未关闭。C阶段可本机验证部分见本轮最新一节。详细边界见[模块契约](CONTRACTS.md)与[唯一清单](PLAN.md)。

## M6 A 阶段回归收敛（2026-11-13）

本轮在既有未提交的M6改动上做最小增量修复并回写工作清单与模块契约，未生成第二份并行清单。输入均为隔离合成数据；无真实模型、企业系统或付费调用。

- 运行环境：使用仓库外的Node **v24.14.1**（`D:/wsl/workspace/node/node.exe`，Windows）。默认PATH上的Node v22.22.2不满足项目≥24要求，会让3条`readiness`预检（`NODE24_RUNTIME`）与1条`product-client`用例失败；这是环境差异，不是代码回归，也不能通过放宽预检来消除。
- 命令与结果：`npm test` **230/230通过，无跳过**（连续3次）；`npm run check`通过，检查115个文件的语法与Markdown本地链接。有效证据均取自Node 24；Node 22下的失败数不与本轮代码结论混记。
- 修复1（任务/步骤状态混用）：`runBrowserToolLoop`把任务级`awaiting_review`写进checkpoint，runtime原样落到步骤状态，触发`AGENT_INPUT_INVALID`，兼容网关任务被标为failed。现把该状态映射为已完成步骤状态，任务状态仍为`awaiting_review`；任务与步骤状态边界已写入[模块契约](CONTRACTS.md)。
- 修复2（启动取消竞态）：`cancel()`原先在`await demonstration.cancel`/`agentRuntime.cancel`之后才设置启动标记，采购运行在等待期间因缺少合成凭据写成`failed`。12次循环复现中7次复现；现在任何await之前先标记`startPending`与在途`active`，同脚本12次全部为`cancelled`且未创建浏览器。
- 修复3（记忆输入过滤）：`memoryText`缺少URL内嵌凭据规则，`https://user:password@example.test`未被拒绝。SECRET规则补充`scheme://user:pass@`形态；原有密码、Bearer、JWT、HTML标签与提示注入检查不变，新增`memory-store`严格输入用例通过。
- 回归语义更新：开放网页任务现在为`awaiting_review`→`agent.confirmResult`明确核对→`completed`，之后才可保存Skill。`controller.test.mjs`新增"未核对不能保存Skill"断言；`demonstration-controller.test.mjs`的HTTPS只读Skill重放仍为0次模型调用、无需模型配置或页面外发同意，仅增加结果确认步骤。两处是M6验证语义的适配，不是放宽原有权限或来源校验。
- 证据边界（A阶段完成时）：W24/W25子项为本机合成验证；当时`src/agent/recovery-policy.mjs`的`classifyRecovery`仍是独立分类模块、未接入执行链，W26/W27及真实模型/业务的成功率、费用与人工纠正对照未验收。该状态已由同日B阶段接线取代（见上文），W27的本机可验证部分再由C阶段节取代；真实效果对照仍未开始。W13—W18、W23父项保持未关闭，原因见[PLAN](PLAN.md)第9节。本轮没有把准备就绪当作真实环境通过。

## 清单核对与推广运维准备（2026-11-07）

本轮`npm test`为**219/219通过，无跳过**，`npm run check`通过。所有账号、密码、模型提供方与数据库为仓库外临时合成数据；不读取日常账号库，不调用真实模型或企业系统。

- 运营账号库：活跃WAL和处理中上游请求下的VACUUM INTO一致性备份；SHA256/完整性/严格schema/128MiB上限；仅新目录恢复，撤旧会话/清验证挑战，pending转uncertain保留原reserved。同请求重发返回不确定，不再次调用提供方；原服务和配置不受影响。
- 人工找回：运营者本机CLI从stdin双次输入新密码，不入argv/环境变量/输出，scrypt新盐与CAS更新；旧会话失效，未验证/停用状态和额度保持；旧会话的处理中响应不能迟到成功。此工具不代替人工核实身份或自助邮件流程。
- 部署预检：Node24/SQLite、仓库外配置和密钥文件元数据、HTTPS格式、个人/全局预算检查；无fetch、无密钥内容读取、无mkdir。对活跃库连续两次预检后，文件字节和used/reserved/budget均未变。Windows ACL/DNS/TLS/提供方连接仍需真实环境确认。
- 默认零总预算、占位域名/模型的service/Caddy/systemd样例随源码提供，不能未经修改视为可上线配置。便携包仅带3个固定部署样例，deploy中若误放实际service.json会在复制前拒绝。
- 模型验收准备：14道固定配方规划题，独立预期与评分；实际运行`npm run model:eval -- --offline`结果not_run、scorePercent:null、networkRequests:0。live入口需明确允许付费、仓库外模型配置与请求上限；每题一次，失败计入预算、止损错误停止。不执行浏览器、不证明实际模型质量。
- 新安全回归：admin不能通过提前realpath丢失父目录junction/symlink信息，配置链接也在读取前拒绝；打包不带误放的实际部署配置。`package.json`/lock运行要求统一Node>=24，符合本项目实际验证环境。

需要用户准备的资源、后续仍需工程实现的内容和真实验收分别列于PLAN第9节。本段为 2026-11-07 历史记录：当时的运维文档与部署样例已于 2026-11-18 整体移除（见本文档 M11 节）。W23 已取消，不再列为父项。

## 只读工作流引用恢复增量（2026-11-06）

本轮个人分支`npm test`为**184/184通过，无跳过**；`npm run check`及完整`npm run test:desktop`通过。输入均为隔离合成数据，无真实模型或企业请求。

- 保存的只读Skill当前动作遇到STALE_REFERENCE时，仅重新观察/唯一定位后重试一次，此前成功动作不重复；第二次失效即停止。缺失或歧义控件、网络/超时/未知回执/业务写入策略错误不重试。最后动作后必须重新读取结果。
- 真实Electron回归在已成功录制的Skill重放前，修改合成网页DOM属性，使生产浏览器真实拒绝旧ref。随后实际使用新观察引用恢复一次，并独立断言10月SYN-101/12345分；恢复steps有完成记录、task.replay有recovering事件，账号模型请求和用量均为0。
- 新增本人HTTPS站点示范→保存→无模型配置/无页面外发同意重放的控制器回归。纯运行器与合成UI也覆盖HTTPS Skill登录后继续，无模型requester构造；新建模型任务的配置和双同意测试仍通过。
- task.replay严格限制为Skill任务绑定站点内的步骤/工具/重试/状态元数据，禁止page/ref/额外字段；跨用户、旧attempt、终态、重开/备份恢复均验证。页面原文与ref不进入磁盘，显式继续或重建attempt清除旧进度。
- 安全专项验证STALE之后账号撤权、站点修订变化、进度通知期间撤权、挂起observe取消及迟到结果不能继续动作或写入。UI展示当前步骤与一次恢复历史，控件缺失时只提供重新查看参数和确认计划，不直接自动重跑。

截图`output/screenshots/product-replay-recovery.png`为合成IPC进度交互，已目视检查；真实DOM变更通过独立浏览器链路断言。下文152/135/141项为先前迭代证据。

本轮没有实现跨登录/进程的精确事务断点，也不自动迁移或猜测新网页结构；这些与SSO/CDN/iframe等真实企业页面依赖仍按PLAN保留。

## 工作台受控人工示范增量（2026-11-06）

本轮个人分支`npm test`：**152/152通过，无跳过**；`npm run check`通过；完整`npm run test:desktop`返回0。新受控示范链路使用真实Electron UI、主进程IPC、OS账号会话加密、本机HTTP账号服务与独立Chromium网页；没有调用真实模型或企业系统。

- 从“教我做一次”确认目标/站点，登录和合成MFA在独立窗口完成，不入trace；从工作台选择当前允许的月份与筛选控件，动作后重新观察；核对最新9月结果后完成并保存个人Skill。
- 同一已学Skill声明month参数，传入10月重放；真实页面独立断言SYN-101/12345分。服务端dailyRequestsUsed与usedTokens均为0，任务文件没有页面记录SYN-091/SYN-101、密码或动态ref。
- 控件角色/名称唯一匹配、敏感值/凭据页/提交控件过滤、旧ref拒绝、只读动作预算、页面变化后二次确认；合成UI回归覆盖6档布局、取消、中断及身份失效清空。
- 新回归修复：启动时取消遗漏窗口、错误id取消误伤新任务、授权/目录/浏览器IO挂起导致无法取消、账号撤权后旧示范锁住重新登录、完成写盘期间撤权留下假成功、重启接管任务残留awaitingSiteId导致状态无效。
- 重启后的示范标为interrupted，不能由普通模型任务继续；可直接重新示范，原记录保留。完成后的Skill仍沿用已验证的参数化和安全重放规则。

截图（已目视检查，合成数据，不提交运行目录）：`output/screenshots/demonstration-recording.png`为真实UI/浏览器链路；`product-demonstration-recording.png`、`product-demonstration-completed.png`为合成可信IPC交互回归。下文135/141项为早先迭代证据。

原生网页任意点击/手势录制、自然语言任意业务归纳、复杂企业站点、真实模型质量和推广部署仍按PLAN保留。当前实现不对自定义站点自动授予点击权限，不把人工工作台示范称为原生网页全量录制。

## 个人开源分支验证（2026-11-06）

`codex/personal`（2026-11-13改名为`personal`）已排除企业OIDC/HTTP共享适配器及6项对应专项测试，使用MIT许可证。分支拆分后`npm test`为**135/135通过**，`npm run check`通过，`npm run test:desktop`完整个人任务、Mock兼容、注册/额度及产品UI回归通过。下文141项及企业适配验证为拆分前完整基线证据，不表示个人包包含企业源码。便携包构建器现在会携带本分支LICENSE；专项测试验证许可证入包。

## 2026-11-05 基础验证（保留历史证据）

| 层级 | 状态 | 证据 |
| --- | --- | --- |
| 核心状态/凭据/模板隔离 | 通过 | 19项核心测试；另含编辑/恢复/停用、修订CAS、旧schema迁移、旧运行不能补验新版 |
| 网页与报告规则 | 通过 | 原7项及3项交互策略；来源/路径/静态资源例外、字段、整数分、CSV注入、文件hash与路径边界 |
| 计划与主进程竞态 | 通过 | 2项计划＋8项控制器测试；含通用/采购互斥、启动取消、站点变更与启动互斥、身份切换期间snapshot一致性、兼容网关接线 |
| Electron端到端/系统加密 | 通过 | 本机Electron43.7.9；OS真实加密、重建工作区后读取磁盘密文、实际网页登录筛选/读表、正反向权限及取消 |
| 产品界面与不同尺寸 | 通过（限定范围） | Codex式灰色对话布局；真实界面执行/保存/发布/导入/换月/编辑v2/停用v3/启用v4/恢复v5/站点注册；1920/1440/1366/1024无水平溢出，深浅截图已检查 |
| 模型端口与有限工具循环 | 合成验证通过 | 9项网关＋4项循环：双同意/selected_pages、请求前后配置指纹、工具白名单、步骤/总时间预算、MFA交接、无实际付费调用 |
| 通用任务与个人浏览器Skill | 本机/合成验证通过 | 6项AgentStore＋7项runtime：暂停/显式恢复、终态与attempt、重开中断、来源版本、可记录动作预校验、逐步checkpoint、只读新引用重放；20个目录I/O撤权时点回归 |
| 企业身份和共享端口 | 合成验证通过 | 4项OIDC＋2项HTTP传输：签名/nonce/受众/目录失效、双客户端模板传输、无离线授权缓存；未开启正式OA身份 |
| 写入与恢复端口 | 合成/本机验证通过 | 5项确认/幂等/未知回执/迟到撤权；5项备份校验/路径/密钥排除/通用任务与技能新目录恢复；实际Electron同OS密文恢复后重新执行 |
| 便携开发包 | 限定验证通过 | 应用白名单/完整性检测单测、实际生成包及独立exe运行完整桌面smoke；未做产品签名和自动升级 |
| 真实模型理解及真实OA | 未验收 | 不属于预设Mock通过范围 |

## 2026-11-06 增量交付与验证

本轮重新运行`npm test`：**141/141通过，无跳过**；`npm run test:desktop`返回0；`npm run check`通过。`npm run pack`生成51个应用文件的便携开发版，独立`electron.exe --smoke`完整闭环返回0（以Start-Process -Wait等待实际进程退出，不将GUI启动器立即返回当测试完成）。新增输入均为隔离合成账号、密钥和业务数据，未读取真实企业数据或发起真实模型调用。

- 个人/企业入口、微信wsltest复制、注册/验证/登录/退出、账号撤权、跨账号本机数据隔离；个人版公司流程公开示例可看，导入/发布/执行在主进程拒绝。
- 推广服务真实本机HTTP链路，服务端scrypt密码散列及OS加密客户端会话；每账号20次/天、10万Token/月可配置；北京时间午夜与跨月/年边界；每人及全局预算跨实例原子预留/结算、幂等缓存、未知用量保留预留、崩溃不重发。
- 仓库外服务端provider适配构造不读密钥、不联网，实际授权请求才读密钥；公开目录不带key/path。真实模式默认总预算关闭；本机运营CLI验证/停用/撤权/调额度不读密钥、不启动HTTP、不清空活请求预留。
- 多模型配置按身份/来源/模型绑定密文；保存/选择不联网；连接测试逐次确认；删除活动配置不能偷偷使用旧提供方。支持null工具列表、短期思考上下文、元数据投影，客户端输入仍严格。思考不写磁盘，缓存过期/重启返回REQUEST_CONTEXT_EXPIRED不重复收费调用。
- 浏览器Skill参数化：成功fill/select步骤声明参数、编辑CAS、旧计划版本拒绝、暂停恢复沿用原参数。新增真实Chromium验证：原09月模板修订v2，传10月后实际页面为SYN-101/12345分。
- 合成业务备注草稿：预览内容/期限→指纹确认→实际源文件写入→幂等回执；未知回执重建后只核对，备份恢复带源与账本；跨账号拒绝查看。普通浏览器业务提交继续拒绝。
- 新产品UI交互采用合成可信IPC验证；另外`product-integration-smoke`用真实HTTP服务、真实Electron IPC和OS加密验证注册/验证、调用记账、次数耗尽拒绝、企业权限、合成写入与撤权隐藏状态。两种证据分开记录。

本轮发现并修复：撤权后模型/站点元数据残留、采购读取期间撤权仍继续第二站、Mock切换沿用另一身份模型、旧/me响应在换号后可能扣新账号额度、切换身份时状态汇总误循环、多模型删除后旧配置隐式回退、筛选后未重新读取却声称完成、提供方正常null/思考字段误拒绝。

产品截图在`output/screenshots`（忽略、不提交）：`product-entry-enabled.png`、`product-enterprise-wechat.png`、`product-company-readonly.png`、`product-models.png`、`product-write-preview.png`、`product-skill-edit.png`、`product-skill-parameters.png`。已目视检查首页、模型、确认与参数布局；交互回归验证1920/1440/1366/1024/780/390宽度的限定页面无水平溢出。

真实付费模型连接/质量、生产注册服务部署、邮件验证/账号找回与运营隐私、真实OA/共享服务、完整人工示范录制与任意业务学习、复杂页面与事务恢复、真实业务写入及产品签名升级仍未完成；详见唯一PLAN清单。推广服务和管理员CLI是可部署实现，不代表已上线公共服务。

## 实际运行命令

- 首轮`npm test`为25/25，上一轮60/60；2026-11-05轮`npm test`：85/85通过，无跳过（Node.js v24.14.1，Windows本机）。
- `npm run test:desktop`：原生加密/采购资料、恢复后重跑、真实UI版本管理、交互登录/MFA/变化页面及通用浏览器任务/技能完整闭环通过，返回0。测试由可信工具模拟用户完成合成验证码，不对真实MFA自动化。始终新建临时工作区，不改日常目录。
- `npm run check`：JavaScript语法与Markdown本地链接通过。
- `npm run pack`生成未签名便携开发版；独立`electron.exe --smoke`返回0，原生/恢复/UI/交互链路通过。最新目录见忽略的`output/portable-latest.json`，不是已签名的公开发布。

## 独立预期与证据

2026-10已审核采购3单，采购530000分，入库250000分；1单未入库、1单部分入库。2026-09采购342222分。以上值由测试独立断言，执行器经网页读取后计算，未从Mock内存直接取结果。两个月份产物为不同文件；CSV及来源说明实际写入，SHA256和归属路径核对通过。

桌面集成验证：alice完成任务、保存置顶Skill；切换到另一公司不能导入；bob同公司可导入但缺少本人凭据会失败，录入自己凭据后可完成；撤回后目录不可导入，已有个人副本独立保留。运行取消后不能被迟到结果改为完成。UI通过实际按钮完成保存/公司发布/同事导入/换月复用，不使用桩返回的“成功”代替真实业务执行。

通用任务新增真实UI证据：选择合成浏览器模式→确认计划→独立窗口登录/MFA→用户继续→实际页面筛选2026-09，独立断言`SYN-091`/`9087`分→保存并置顶浏览器Skill→首页快捷重放并再次核对当前网页。Bob没有Alice的任务/技能、使用另一内存浏览器分区且处于未登录态；暂停任务取消后不允许继续，合成业务写入次数为0。更新事件不带合成密码、验证码或页面令牌。它验证接线及工具执行，不作为LLM智能验收。

主进程API从未向UI返回账号明文或密码，运行数据文件和更新事件检查不含合成密码；Electron缓存目录未作为完整磁盘取证审计范围。核心专项测试验证账号与密码整包加密。浏览器独立内存会话、固定来源规则、无Node/preload/IPC；公司身份目前均为显式Mock，不构成真实企业身份安全验收。

截图路径：`output/screenshots/workbench-1440.png`、`workbench-1024.png`、`workbench-1920-dark.png`、`workbench-1366-light.png`（已忽略，不提交）。这只验证四个桌面尺寸，不声明所有设备适配。

通用任务截图：`output/screenshots/agent-task-awaiting-login.png`、`agent-task-completed.png`、`agent-task-skill-replayed.png`、`agent-task-bob-cancelled.png`。已目视核对中性灰布局、底部输入、完成结果与7/7步骤展示。

## 本轮发现并修复

1. Electron主模块顶层等待ready阻塞初始化：改为注册ready回调。
2. Mock的no-referrer策略使真实Chromium表单POST缺少正确Origin，登录被403：改为same-origin，继续严格拒绝跨源。
3. 启动记录写入时active尚未建立，取消可能漏接：增加启动取消标记与等待，并补取消/关闭回归。
4. 身份字典原型键通过非空判断：改为自有键验证，先验证新工作区再切换，补回归。
5. 固定系统标识不足以绑定凭据：密文与元数据绑定本人、公司、系统和origin，来源变化需重绑。
6. 计划误接未支持月份或泛财务月报：明确拒绝，不能套用采购配方冒充完成。
7. 取消恰逢产物写入时可能遗留无归属文件：失败路径仅清理本次受控输出目录中的精确产物。
8. 模型未读取页面也可直接宣称完成：要求先有非登录页面读取证据；未核对结果保持失败，不套用“当然可以”。
9. 通用任务与采购任务混存会误归纳成采购配方：新增独立AgentStore及浏览器Skill接口，任务恢复必须显式进行，终态和旧attempt拒绝迟到写回。
10. 身份在异步站点检查期间失效仍可能放行旧浏览器动作：目录I/O前后复验身份/取消/活动token，加入20时点竞态回归；上下文失效向原任务写中断，避免永久running。
11. 站点增删改并发启动任务可能覆盖runtime并失去取消控制：站点变更全程占用互斥，身份切换及任务启动拒绝交错；snapshot捕获同一身份上下文后一次汇总，避免跨身份混合。
12. 重放迟至结束才保存、跨attempt累积重复步骤、先执行后校验记录长度：改为本轮重新观察、每个成功动作落checkpoint、执行前校验可复用输入；普通业务写入仍拒绝。取消只关闭本任务会话。
13. 工具checkpoint状态与UI计数不一致：映射planning/executing/step_completed为pending/running/completed，真实UI完成步骤显示7/7。

## 未验收与交付状态

W13—W18父项仍保留，已完成子项逐项勾选。通用任务已接正式UI和兼容模型网关，持久化中断恢复/只读重放已验证；尚未完成精确业务断点恢复、真实模型质量、任意新工作流归纳/完整人工示范录制、正式OA登录与共享服务端/工作台、具体业务写动作接入、产品签名升级及岗位价值评估。不能把这些全部称为“只缺权限”；其中仍有可继续开发的集成工作。本轮未触发任何真实模型或企业请求。

额外修复：模型调用前固定原身份配置路径、取消身份变化期间的迟到结果；浏览器创建/凭据回调前后固定工作区，站点变更关闭旧会话；备份恢复对Windows短路径别名规范化后验证边界，防止目录包含关系判断失效。备份仅带模型配置、不带同目录的密钥文本；错误的内联密钥配置拒绝导出。

首次实现时使用`codex/personal-workbench`，未提交或推送；后续按用户授权建立个人/企业分支并进行本地提交，版本边界见[版本说明](EDITIONS.md)。本轮所有编辑限定在新项目，未修改旧项目。后续清单唯一维护在[计划](PLAN.md)。
