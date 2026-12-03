import { Router } from "express";
import { handleAIStream } from "./service";
import aiRateLimiter from "../../middleware/rateLimit";
import { authMiddleware } from "../user/middleware";
import { handleMarkdownQualityCheck } from "./markdownQuality";

const aiRouter = Router()

aiRouter.use(authMiddleware)
aiRouter.use((req, res, next) => {
  if (process.env.AI_ENABLED === 'false' ||
      (process.env.NODE_ENV === 'production' && process.env.AI_ENABLED !== 'true')) {
    res.status(503).json({ code: 90002, msg: 'AI 服务尚未启用' });
    return;
  }
  const content = req.body?.params?.content ?? req.body?.content;
  if (typeof content === 'string' && content.length > 30000) {
    res.status(400).json({ code: 10001, msg: 'AI 输入不能超过 30000 个字符' });
    return;
  }
  next();
});

// 1. Ai润色
aiRouter.post('/polish', aiRateLimiter,(req,res) => handleAIStream(req,res,"polish"))

// 2. AI翻译
aiRouter.post("/translate", aiRateLimiter, (req, res) => handleAIStream(req, res, "translate"));

// 3. Markdown 全文语义质量检查
aiRouter.post("/markdown-quality", aiRateLimiter, handleMarkdownQualityCheck);

export default aiRouter
