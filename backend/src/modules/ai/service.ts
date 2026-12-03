import { Request, Response } from "express";
import { throwBusinessError } from '../../utils/throwError'
import { AIPromptTemplates, normalizePromptContent } from "./prompt";
import { initSSE, SSEStatus } from "./sse";
import { ChatParams } from "./type";
import { AI_CONFIG } from "./config";
import { requestAI } from "./client";
import { StringDecoder } from "node:string_decoder";


// 流式文本改写只支持润色和翻译。
// Markdown 质量检查使用独立的结构化 JSON 接口。
export type PromptTemplateType = "polish" | "translate"


// 封装AI通用流式请求方法
// @param req Express请求对象
// @param res Express响应对象
// @param templateType AI 提示词模板类型
export async function handleAIStream(req: Request, res: Response, templateType: PromptTemplateType) {
    try {
        const params = req.body.params
        if (!params || typeof params !== 'object') {
            throwBusinessError('请传入模板参数params')
        }

        //根据模板类型生成提示词
        let prompt = ""

        switch (templateType) {
            case "polish":
                const polishTemplate = AIPromptTemplates[templateType] as typeof AIPromptTemplates["polish"]
                prompt = polishTemplate(normalizePromptContent(params.content))
                break;
            case "translate":
                const translateTemplate = AIPromptTemplates[templateType] as typeof AIPromptTemplates["translate"]
                prompt = translateTemplate(normalizePromptContent(params.content), normalizePromptContent(params.targetLang))
                break;
            default:
                throwBusinessError("不支持的模板类型");
        }

        //初始化SSE
        const { send, close } = initSSE(req, res)

        //构建AI请求参数
        const chatParams: ChatParams = {
            model: AI_CONFIG.MODEL,
            messages: [{ role: 'user', content: prompt }],
            stream: true,
            enable_thinking: false,
        }

        //发送请求
        const stream = await requestAI(chatParams)

        let buffer = ""
        const decoder = new StringDecoder('utf8')

        //监听流式数据（通用流式解析）
        stream.on('data', (chunk: Buffer) => {
            buffer += decoder.write(chunk);
            buffer = buffer.replace(/\r\n/g, '\n');
            const events = buffer.split('\n\n'); // 用\n\n分割
            buffer = events.pop() || '';

            for (const event of events) {
                if (!event.trim()) continue;
                const dataLine = event.split('\n').find(line => line.startsWith('data:'));
                if (!dataLine) continue;

                const jsonStr = dataLine.replace(/^data:\s*/, '').trim();
                if (jsonStr === '[DONE]') {
                    close();
                    return;
                }

                try {
                    const data = JSON.parse(jsonStr);
                    if (data.error) {
                        send({ status: SSEStatus.ERROR, content: 'AI生成失败，请稍后重试' });
                        res.end();
                        return;
                    }
                    const incrementalContent = data.choices?.[0]?.delta?.content ?? '';

                    if (incrementalContent) {
                        send({ content: incrementalContent });
                    }

                    const finishReason = data.choices?.[0]?.finish_reason;

                    if (finishReason) {
                        close();
                        return;
                    }
                } catch (e) {
                    continue;
                }
            }
        });
        //流异常/结束
        stream.on("error", (err: any) => {
            send({ status: SSEStatus.ERROR, content: err.message });
            res.end();
        });
        stream.on("end", () => {
            close();
        });

    } catch (error: any) {
        if (!res.writableEnded) {
            res.write(`data: ${JSON.stringify({ status: SSEStatus.ERROR, content: error.message })}\n\n`);
            res.end();
        }
    }
}
