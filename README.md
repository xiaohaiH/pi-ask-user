# @xiaohaih/pi-ask-user

让 Pi 中的模型主动提问, 等待用户选择或输入后再继续任务。

- `select`: 单选, 可添加自定义文字入口
- `confirm`: 明确同意或拒绝, 与取消分开记录
- `input`: 自由文字输入
- `askComment`: 回答后继续收集补充说明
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
| `question` | 必填, 完整问题, 最多 2000 字符 |
| `mode` | 必填, `select` / `confirm` / `input` |
| `options` | `select` 必填, 1–20 个不重复选项, 每项最多 200 字符 |
| `allowCustom` | `select` 模式添加自定义文字入口 |
| `askComment` | 回答后继续收集补充文字 |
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

自定义回答和自由输入返回 `text`, 确认返回 `confirmed: true` / `false`。空字符串是用户提交的有效文字, 不当作取消。

只有 `status=answered` 表示完整回答。其他状态为 `cancelled`、`timed_out`、`aborted`、`unavailable`、`busy`、`invalid`、`error`, 不携带部分答案, 不代表授权。宿主先超时并返回 `undefined` 时记录为 `cancelled`; 扩展自身总预算到期记录为 `timed_out`。

## 安全边界

- 提问不执行命令、不修改文件、不访问网络、不保存独立答案文件。
- 问题和回答可能进入会话历史、模型上下文和 Telegram 消息, 不用于密码、Token 或私钥。
- 同一扩展实例内, 同一 Pi 会话 ID 同时只允许一个问题; 不同实例不共享状态。
- 超时、取消、关闭会话不会代替用户选择; 迟到回答不会开启后续问题。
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
