import { Router } from "express";
import { CollectionCategory } from "../models/CollectionCategory.js";
import { asyncHandler } from "../utils/errors.js";
import { aiChatSchema } from "../utils/validators.js";
import { generateWasteAssistantReply } from "../services/gemini.service.js";

const router = Router();

router.post(
  "/chat",
  asyncHandler(async (req, res) => {
    const parsed = aiChatSchema.parse(req.body);
    const activeCategories = await CollectionCategory.find({ isActive: true })
      .select("name")
      .lean();
    const categoryNames = activeCategories.map((c) => c.name);

    const reply = await generateWasteAssistantReply(parsed.messages, categoryNames);

    res.json({
      success: true,
      data: {
        role: "assistant",
        content: reply,
      },
    });
  })
);

export default router;
