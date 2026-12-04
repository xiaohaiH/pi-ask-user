import { Type } from "typebox";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createAskService, type AskRequest } from "./dialog.ts";

/** 只调用宿主标准交互接口, 不依赖终端专用组件或 Telegram 凭据 */
export default function askUserExtension(pi: ExtensionAPI) {
  const service = createAskService();
  const keyFor = (ctx: ExtensionContext) => ctx.sessionManager.getSessionId();

  pi.registerTool({
    name: "ask_user",
    label: "询问用户",
    exposure: "model-only",
    description: "需要用户决定或提供信息时, 显示选择题、确认题或文本输入并等待回答. select 可开启 allowCustom, 选择自定义后输入文字; askComment 在回答后收集补充说明. 不要并行调用本工具. 只有 status=answered 才有有效回答; 其他状态不代表同意, 不得替用户选择或据此执行待确认操作. 不要索取密码、Token 或私钥, 回答会进入会话历史. 没有交互界面时改用普通消息提问并等待用户回复.",
    parameters: Type.Object({
      question: Type.String({ minLength: 1, maxLength: 2000, description: "完整问题及必要上下文" }),
      mode: Type.Union([Type.Literal("select"), Type.Literal("confirm"), Type.Literal("input")]),
      options: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { minItems: 1, maxItems: 20, description: "select 模式的选项, 不可重复" })),
      allowCustom: Type.Optional(Type.Boolean({ description: "select 模式是否添加自定义输入入口" })),
      askComment: Type.Optional(Type.Boolean({ description: "回答后是否再收集一段补充文字" })),
      placeholder: Type.Optional(Type.String({ description: "文本输入提示, 不是默认答案" })),
      timeoutMs: Type.Optional(Type.Integer({ minimum: 1, maximum: 1800000, description: "整个交互的超时毫秒数, 默认 300000" })),
    }),
    async execute(_id, params, signal, _onUpdate, ctx) {
      const result = await service.ask(keyFor(ctx), params, ctx, signal);
      return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
    },
  });

  pi.registerCommand("ask-user-demo", {
    description: "测试按钮选择、自定义文字和补充说明, 不调用模型、不执行任何操作",
    handler: async (_args, ctx) => {
      const request: AskRequest = {
        question: "这是交互测试, 请选择一种回答方式",
        mode: "select",
        options: ["选项 A", "选项 B"],
        allowCustom: true,
        askComment: true,
      };
      const result = await service.ask(keyFor(ctx), request, ctx, ctx.signal);
      ctx.ui.notify(JSON.stringify(result), result.status === "answered" ? "info" : "warning");
    },
  });

  pi.on("session_shutdown", () => { service.shutdown(); });
}
