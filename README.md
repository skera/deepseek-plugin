# deepseek-plugin

DSH（DeepSeek Harness）插件集合。每个插件都是一个可独立安装的 bundle 包，放在 `plugins/<name>/` 下，彼此不共享代码。

| 插件 | 说明 |
|---|---|
| [`dsh-think-graph`](plugins/dsh-think-graph) | **会话视图**：在 Chat / Trajectory 旁新增「思考图谱」，含 **图谱 / 大纲 / 上下文 / 概念** 四个页签——把每一次模型请求（Step）的思考、工具属性、请求输入（含 harness 的 system prompt、注入上下文、请求参数）逐步展开，可点开看正文 |

## 目录约定

```
plugins/<plugin-name>/
  package.json        # bundle 清单：dsh.bundle.patch + dsh.client（含 platform / inject）
  cordis.patch.yml    # Loader 插入行（bundle 被启用时应用到 profile）
  index.js            # Host half；纯 UI 插件这里是空的 apply()
  client.js           # 浏览器 half：window.__ModuleLoader__.load({ id, factory })
  locale/en.json      # Plugin Manager 展示文案（meta.title / meta.description）
  locale/zh.json
  icon.svg            # 插件图标（≤256KiB）
  README.md           # 插件说明，Plugin Manager 详情页无 meta.detail 时兜底
```

约定：

- 包名用 `@local/<name>`，避免和官方 `@deepseek-ai/*` 冲突；
- `client.js` 是手写的浏览器模块（无构建步骤），只用 `require('react')`，不引 Harness 内部包；
- 所有样式走主题 token（`--dsw-alias-*`），不覆盖 app 全局样式；
- 版本号写在各自 `package.json`，仓库根目录不打 tag 也够用；要发版再打 tag。

## 安装

在 DSH 里：**设置 → Plugins → Add plugin**，选择某个插件目录（例如 `plugins/dsh-think-graph`），启用即可。

安装是 **目录链接**（profile 里记的是 `link:` 路径），所以之后改插件目录里的文件就是改已安装的插件。

## 生效方式

浏览器 half 由 Host 按 `dsh.client` 组合并下发，Host 会缓存 bundle 字节。改完 `client.js` 后需要让 Host 重新组合：

- 最省事：在 Plugins 里把该插件 **关掉再打开**（或让我用 plugin_manager 触发一次）；
- 或彻底退出 DSH（⌘Q）后重启；
- 单按 ⌘R / ⌘⇧R 通常无效——bundle 带 `immutable` 缓存，且 ETag 是请求路径而非内容。

## 这个仓库也是一个插件市场（market）

仓库里同时维护 **plugin market index format 1** 的索引文件 `market/index.json`，DSH 的 Discover 页可以直接读取它，让使用者"挑插件、挑版本、一键安装"。

索引 URL（push 之后）：

```
https://raw.githubusercontent.com/skera/deepseek-plugin/main/market/index.json
```

在 DSH 里添加：**Settings / Discover → 添加索引**，粘贴上面的 URL。Discover 由 `@deepseek-ai/dsh-experimental-plugin-market-bundle` 提供；profile 里没有这一行时先启用它。

> ⚠️ **私有仓库的限制**：market 抓取索引**不带任何凭证**，所以索引 URL 必须能被匿名 GET。三种做法：
> 1. 仓库设为 public（插件源码一般不敏感）；
> 2. 用 GitHub Pages 发布 `market/index.json`（Pages 站点也需要公开）；
> 3. 或者把 `market/index.json` 放到内网无鉴权的静态服务上，索引里仍指向私有 git 仓库——**但安装时的 git 拉取仍需要成员本机有仓库权限**（SSH key / token）。
>
> 索引可以公开、插件仓库保持私有，这是最常见的组合。

### 发布流程（每次发版）

```bash
# 1. 改插件并 bump 版本
vim plugins/dsh-think-graph/package.json

# 2. 提交插件本体
git add -A && git commit -m "feat(think-graph): 1.6.9" && git push

# 3. 生成索引（脚本会把 HEAD 的 40 位 commit 钉进 git source）
npm run market

# 4. 提交索引并推送
git add market/index.json && git commit -m "chore(market): index 1.6.9" && git push

# 5. 端到端验证（会真的用 pnpm 装一遍，确认 commit 里确实有该包）
node scripts/verify-market.mjs --install
```

`verify-market.mjs` 用的是 PATH 上的 `pnpm`；如果像 DSH 自带运行时那样没有全局 pnpm，用 `DSH_PNPM` 指定：

```bash
export DSH_PNPM="$DSH_NODE_EXECUTABLE $DSH_RUNTIME/pnpm/bin/pnpm.mjs"
node scripts/verify-market.mjs --install
```

`npm run market` 会拒绝"插件还没进 commit"的情况（否则索引指向一个不含插件的 commit）。

## 用户侧：四种安装模式

| 模式 | install spec | 适用 |
|---|---|---|
| **① Market（推荐）** | Discover 里选插件 + 版本，自动得到下面的 spec | 所有人；有版本清单、可升级 |
| **② Git 直装** | `git+https://github.com/skera/deepseek-plugin.git#<40位commit>&path:/plugins/dsh-think-graph` | 想钉死某个 commit；成员本机需有仓库读权限 |
| **③ Tarball** | `npm pack` 产物挂到 Release，spec 用 `https://github.com/.../releases/download/vX/dsh-think-graph-X.tgz` | 产物不可变、不依赖 git 权限 |
| **④ npm registry** | `@scope/dsh-think-graph@1.6.9`（GitHub Packages 或公司 registry） | 团队规模大、要权限与审计 |

Market 与 ②实际上用的是同一个 spec：`marketInstallTarget()` 生成的正是 `git+https://…git#<commit>&path:/plugins/<name>`。

## 开发调试（方案 A：工作区开发 + 人工同步）

**唯一真源是工作区**，本仓库只做分发：

| 位置 | 角色 |
|---|---|
| `~/deepseek/开发/dsh-think-graph` | 开发目录；profile 里 `link:` 到它，改完在 Plugins 里关/开条目即可生效 |
| `~/github/deepseek-plugin/plugins/dsh-think-graph` | 分发副本；market 索引钉的就是这里的提交 |

同步一条命令，先看差异再复制：

```bash
npm run sync:check     # 只报告差异，不一致时 exit 1
npm run sync           # 把工作区那份复制进 plugins/<name>/
```

### 发版流程

```bash
# 1. 工作区里改插件并验证（关/开插件条目看效果）
# 2. 升版本
vim ~/deepseek/开发/dsh-think-graph/package.json     # 1.6.8 → 1.6.9

# 3. 同步并提交
npm run sync:check && npm run sync
npm run check
git add -A && git commit -m "feat(think-graph): 1.6.9" && git push

# 4. 生成索引（钉当前 HEAD 的 40 位 commit）并推送
npm run market
git add market/index.json && git commit -m "chore(market): index 1.6.9" && git push

# 5. 端到端验证（真装一遍）
npm run verify
```

`npm run check` 会做：JS 语法、清单字段、双语 meta 键一致性、图标存在、market 索引校验（有 DSH 运行时则用官方校验器，普通 node 下退化为格式自检）。

### 已知限制

- 索引钉死 commit，所以**必须先 push 插件、再生成索引**（`npm run market` 会拒绝"插件不在 HEAD"的情况）；
- 浏览器 half 由 Host 缓存字节，改完要关/开插件条目（⌘R 无效）；
- 工具 schema 不在插件可见的数据里（需要 Host half 读 `request/header`）。
