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
    description: "需要用户决定或提供信息时, 显示单选题、多选题、确认题或文本输入并等待回答. 多选使用 mode=multiselect 和 options, 逐项切换勾选, 至少选择一项后点击完成选择, 返回 selections 数组; 不支持 allowCustom. 单题传 question 和 mode; 多题传 questions 数组, 不与单题字段混用. 多题逐题回答, 可用导航选项返回修改, 最后统一提交, 整组共用 timeoutMs, 文本题提交后直接下一题, 最后一题完成后直接补充或提交. askComment 只在全部答完后出现一次; 最后一题为选项题且剩余时间不足 3 秒时自动跳过补充并提交. select 可开启 allowCustom, 选择自定义后输入文字; askComment 在回答后收集可选补充说明, 补充界面按 Esc 会提交已有答案, 正文输入按 Esc 则取消. 不要并行调用本工具. 只有 status=answered 才有有效回答; 其他状态不代表同意, 不得替用户选择或据此执行待确认操作. 不要索取密码、Token 或私钥, 回答会进入会话历史. 没有交互界面时改用普通消息提问并等待用户回复.",
    parameters: Type.Object({
      question: Type.Optional(Type.String({ minLength: 1, maxLength: 2000, description: "单题必填, 完整问题及必要上下文; 与 questions 互斥" })),
      mode: Type.Optional(Type.Union([Type.Literal("select"), Type.Literal("multiselect"), Type.Literal("confirm"), Type.Literal("input")])),
      questions: Type.Optional(Type.Array(Type.Object({
        id: Type.String({ minLength: 1, maxLength: 100, description: "问题唯一标识, 用于匹配答案" }),
        question: Type.String({ minLength: 1, maxLength: 2000 }),
        mode: Type.Union([Type.Literal("select"), Type.Literal("multiselect"), Type.Literal("confirm"), Type.Literal("input")]),
        options: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { minItems: 1, maxItems: 20, description: "select / multiselect 必填, 不可与上一题、下一题、修改本题、完成答题重名" })),
        allowCustom: Type.Optional(Type.Boolean()),
        placeholder: Type.Optional(Type.String()),
      }), { minItems: 1, maxItems: 20, description: "多题列表, 不与顶层 question、mode、options、allowCustom、placeholder 混用" })),
      options: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { minItems: 1, maxItems: 20, description: "select / multiselect 模式的选项, 不可重复" })),
      allowCustom: Type.Optional(Type.Boolean({ description: "select 模式是否添加自定义输入入口" })),
      askComment: Type.Optional(Type.Boolean({ description: "回答后是否收集可选补充文字, 补充界面按 Esc 跳过并提交已有答案" })),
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
