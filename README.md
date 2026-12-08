# @xiaohaih/pi-ask-user

让 Pi 中的模型主动提问, 等待用户选择或输入后再继续任务。

- `select`: 单选, 可添加自定义文字入口
- `multiselect`: 多选, 逐项切换勾选后统一完成, 返回 `selections` 数组
- `confirm`: 明确同意或拒绝, 与取消分开记录
- `input`: 自由文字输入
- `askComment`: 回答后继续收集补充说明
- 支持单次调用多题, 标准 UI 导航、返回修改和整组统一提交
- 支持取消、中断、总超时和同会话并发保护
- 使用 Pi 标准 UI 接口, 无独立服务、额外运行时依赖或 Telegram Token 配置

## 安装

通过 Pi 安装 npm 包, 无需克隆源码或手动执行 `npm install`:

```sh
pi install npm:@xiaohaih/pi-ask-user
```

该命令要求包已发布到 npm; 本仓库中的发布配置不代表已完成发布。未发布时可使用下方开发章节的源码安装方式。

重新打开 Pi 或执行 `/reload` 后, 输入:

```text
/ask-user-demo
```

演示会测试选择、自定义回答和补充说明, 不调用模型、不执行文件操作, 也不会自动把测试答案加入模型对话。

向模型发送:

```text
请调用 ask_user 问我选择 A、B 还是自定义, 并让我补充说明
```

如有工具允许列表, 请加入 `ask_user`。是否提问仍由模型和任务决定。卸载时用 `pi list` 查看来源, 再执行 `pi remove <安装来源>`。

## 原理与兼容性

扩展注册模型可调用的 `ask_user`, 通过 `ctx.ui.select()` 和 `ctx.ui.input()` 等待回答, 不是将普通文字伪装成按钮。组合交互分步完成, 不是同一消息中的网页表单。

要求 Node.js 22.19+、`@earendil-works/pi-coding-agent` 1.4.0+ (1.x)。开发测试使用 Pi 1.7.0。旧包名 `@mariozechner/pi-coding-agent` 未验证。

| 环境 | 行为 |
| --- | --- |
| Pi 终端 | 原生选择列表、文字输入, 不一定支持鼠标点击 |
| Pi RPC | 由客户端响应标准扩展 UI 请求 |
| 兼容的 TelePi | Telegram 按钮和聊天输入框 |
| Print / JSON 或无 UI 宿主 | 返回 `unavailable`, 不自动选择 |

### TelePi / Telegram

1. 在 TelePi 使用的同一用户、同一 Pi 配置环境中执行 `pi install npm:@xiaohaih/pi-ask-user`（需先发布 npm 包）。
2. 确认宿主加载扩展, 未屏蔽 `ask_user`, 并接通 `uiContext.select` / `uiContext.input`。
3. 无任务运行时重新加载对应会话, 必要时重启 TelePi。
4. 在目标 Telegram 会话发送 `/ask-user-demo`, 按提示选择或输入。

如果演示命令被当成普通文字发给模型, 检查宿主是否转发扩展命令, 或直接让模型调用工具。返回 `unavailable` / `error` 时应修复宿主适配, 不让模型伪造回答。用户鉴权、话题归属、按钮回调和过期校验由宿主负责, 并非任意 Telegram 机器人安装后都兼容。

## 通知功能已独立

本包只负责问答, 不再包含 Windows 桌面完成通知、通知事件监听或 `/notify-demo`。

- Windows 桌面提醒: 独立包 **`@xiaohaih/pi-notify`**, 发布后可用 `pi install npm:@xiaohaih/pi-notify` 安装。
- TG 完成提醒、通知开关及会话按钮: 由 **TelePi 宿主**实现, 本包和桌面通知包均不发送 TG 完成提醒。

两个扩展可以分别安装, 也可以同时使用, 互不依赖。从旧版合并实现迁移后执行 `/reload` 或重启 Pi, 以清除旧通知监听逻辑。需要保留桌面提醒时另装通知包; 不要同时加载旧合并版和独立通知包, 以免重复提醒。

## 工具参数

| 参数 | 说明 |
| --- | --- |
| `question` | 单题必填, 完整问题, 最多 2000 字符 |
| `mode` | 单题必填, `select` / `multiselect` / `confirm` / `input` |
| `questions` | 多题数组, 1 到 20 题, 每题含唯一 `id` 和单题字段; 不与顶层单题字段混用 |
| `options` | `select` / `multiselect` 必填, 1 到 20 个不重复选项, 每项最多 200 字符 |
| `allowCustom` | `select` 模式添加自定义文字入口 |
| `askComment` | 回答后收集可选补充文字, Esc 跳过补充并提交已有答案 |
| `placeholder` | 文本输入提示, 不作为默认答案 |
| `timeoutMs` | 整个组合交互的总预算, 默认 300000, 范围 1–1800000 毫秒 |

```json
{
  "question": "接下来使用哪种方案?",
  "mode": "select",
  "options": ["方案 A", "方案 B"],
  "allowCustom": true,
  "askComment": true
}
```

示例结果:

```json
{"status":"answered","selection":"方案 A","comment":"请保留现有配置"}
```

自定义回答和自由输入返回 `text`, 确认返回 `confirmed: true` / `false`. 空字符串是用户提交的有效文字, 不当作取消

补充说明为可选步骤: 按回车提交已有答案和补充文字, 空回车返回 `comment: ""`; 按 Esc 跳过补充并提交已有答案, 不返回 `comment`. 原始自由输入和自定义回答正文按 Esc 仍取消整次问答

`timeoutMs` 是整次组合交互的总预算, 不因进入自定义回答或补充说明而重置; 每个后续界面收到实际剩余时长. 总预算到期或外部中断均不提交已有答案. 最后一题为选项题时, 若答完后剩余时间不足 3 秒且尚未超时, 自动跳过可选补充说明并提交已有答案

只有 `status=answered` 表示完整回答. 其他状态为 `cancelled`、`timed_out`、`aborted`、`unavailable`、`busy`、`invalid`、`error`, 不携带部分答案, 不代表授权. 扩展自身总预算到期记录为 `timed_out`. 标准 UI 的 `undefined` 不区分 Esc 和宿主提前结束: 总预算到期前, 正文阶段按取消处理, 补充阶段按跳过并提交处理

### 多选题

模型通过 `mode: "multiselect"` 明确请求多选, 单题和 `questions[]` 内均可使用:

```json
{
  "question": "需要哪些功能?",
  "mode": "multiselect",
  "options": ["自动测试", "桌面通知", "日志记录"],
  "askComment": true
}
```

界面使用标准选择框显示 `[ ]` / `[✓]`, 每次选择切换勾选状态, 至少勾选一项后才出现 "完成选择". 单次点击选项不会提交, 选择 "完成选择" 后才进入下一题或补充说明. 暂不支持多选自定义输入

返回 `{"status":"answered","selections":["自动测试","桌面通知"]}`, 多题时对应字段放在 `answers` 的该题条目内. 数组按原始选项顺序返回. "上一题" 保留勾选草稿, 返回后可继续修改; Esc 取消整次问答, 不提交草稿. 勾选、返回修改和补充说明共用总预算, 不为每次点击重新计时. 最后为多选题且完成时不足 3 秒, 同样跳过可选补充说明并提交

### 一次调用多个问题

```json
{
  "questions": [
    { "id": "language", "question": "使用哪种语言?", "mode": "select", "options": ["TypeScript", "JavaScript"] },
    { "id": "tests", "question": "是否添加测试?", "mode": "confirm" },
    { "id": "note", "question": "其他要求?", "mode": "input" }
  ],
  "askComment": true,
  "timeoutMs": 300000
}
```

- TUI、RPC、TelePi 均使用标准选择和输入接口, 不监听左右箭头
- 选择题选中答案后自动进入下一题, 第二题起提供 "上一题"; 返回已答选择题时展示旧答案, 可重新选择或通过 "下一题" / "完成答题" 沿用
- 文本题提交正文后直接进入下一题, 最后一题直接进入补充说明或提交, 不再显示额外导航菜单; 从后续选择题返回文本题时需要重新填写
- 自定义选项需先填写正文再进入下一题; 标准输入接口不支持预填旧文字, 修改时需要重新填写. 未完成正文时按 Esc 取消整组, 不用于返回上一题
- 全部题答完后只出现一次可选补充说明; 返回修改不重置总超时. 若最后一题为选项题 (含确认题和自定义选项), 剩余时间大于 0 且不足 3000 毫秒时跳过补充说明并直接提交; 恰好 3000 毫秒仍显示补充说明, 已超时或中断不提交
- 题目 `id` 非空、唯一且最多 100 字符; 多题选项不得与 "上一题"、"下一题"、"修改本题"、"完成答题" 重名
- 正文或导航按 Esc、超时、外部中断均不提交整组答案; 最终补充说明按 Esc 则提交已有完整答案

多题结果通过 `answers` 数组按输入顺序返回, 不使用顶层 `selection` / `confirmed` / `text`:

```json
{
  "status": "answered",
  "answers": [
    { "id": "language", "selection": "TypeScript" },
    { "id": "tests", "confirmed": true },
    { "id": "note", "text": "保留现有配置" }
  ],
  "comment": "统一补充"
}
```

## 安全边界

- 提问不执行命令、不修改文件、不访问网络、不保存独立答案文件。
- 问题和回答可能进入会话历史、模型上下文和 Telegram 消息, 不用于密码、Token 或私钥。
- 同一扩展实例内, 同一 Pi 会话 ID 同时只允许一个问题; 不同实例不共享状态。
- 总预算超时、正文取消、关闭会话不会代替用户选择; 补充说明按 Esc 会提交用户已经给出的答案, 迟到回答不会开启后续问题
- 宿主不响应取消信号时, 扩展能停止等待, 但无法保证宿主清理旧界面。
- 模型仍可能误解答案, 工具不是付款、文件覆盖等高风险操作的强制权限边界。

## 开发与验证

以下命令仅用于本地源码开发, 请先进入克隆后的项目目录。

源码安装:

```sh
pi install .
```

仅临时隔离测试（不安装, 不加载其他自动发现的扩展）:

```sh
pi -ne -e ./src/index.ts
```

开发检查:

```sh
npm ci --ignore-scripts
npm run check
npm pack --dry-run
npm audit
```

默认测试覆盖核心逻辑和 Pi 真实扩展加载器。可选 TelePi 离线适配器测试:

```powershell
$env:TELEPI_SOURCE_DIR = 'C:\path\to\TelePi'
npm run check
```

使用该目录 `dist` 内真实适配器和模拟传输, 不联网、不发送消息。未设置路径时跳过, 不代表已验证真实手机显示或任意第三方 TelePi 版本。开发依赖不打进发布包, Pi 和 typebox 由宿主提供。

GitHub Actions 配置覆盖 Windows / Linux、Node.js 22 / 24, 云端结果以实际运行记录为准。

## 发布

包名: `@xiaohaih/pi-ask-user`, 配置为公开发布。确认拥有 `@xiaohaih` 作用域发布权限后执行:

```sh
npm run check
npm pack --dry-run
npm publish --access public
```

此文档不表示包已发布。后续更新需先递增 `package.json` 版本并同步锁文件。不要上传凭据、`node_modules`、本地会话或机器人配置。

## License

MIT
