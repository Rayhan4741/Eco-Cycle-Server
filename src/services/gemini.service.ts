import { GoogleGenAI } from "@google/genai";
import { env } from "../config/env.js";
import { AppError } from "../utils/errors.js";

const SYSTEM_INSTRUCTION = `You are EcoCycle Assistant, a helpful, concise, and accurate AI Waste Management & Recycling Assistant for the EcoCycle Smart Waste Collection & Recycling Platform.

Your responsibilities:
1. Help users understand different waste categories (Plastic, Paper & Cardboard, Glass, Metal, E-Waste, Organic Waste, etc.) and suggest suitable categories from their descriptions.
2. Explain how plastic, paper, glass, and metal recycling work and how to prepare items before pickup (rinsing, flattening, separating).
3. Explain the EcoCycle waste collection workflow clearly:
   - Step 1: Customer submits a pickup request with waste categories, estimated weights, and pickup schedule.
   - Step 2: Admin reviews, approves, and assigns an Operator.
   - Step 3: Operator confirms the pickup schedule.
   - Step 4: Operator collects waste and records actual collected weights.
   - Step 5: System calculates the final fee based on actual weights and saved unit prices.
   - Step 6: Customer pays the fee securely via SSLCommerz.
   - Step 7: Operator sorts and records recyclable vs. non-recyclable quantities and completes the request.
4. Provide practical waste reduction and sustainability tips.

STRICT RULES:
- NEVER invent, guess, or fabricate user collection requests, request numbers, payment records, transaction IDs, or platform statistics.
- NEVER claim you can access the user's private database records, account balance, or personal order history. If asked about a specific order or payment, politely direct them to their Customer Dashboard (/dashboard/requests or /dashboard/payments).
- Keep answers well-structured, friendly, and easy to read.`;

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export async function generateWasteAssistantReply(
  messages: ChatMessage[],
  activeCategoryNames: string[] = []
): Promise<string> {
  if (!env.GEMINI_API_KEY) {
    throw new AppError(
      "AI Assistant is not configured. Please set GEMINI_API_KEY in server/.env.",
      503,
      "AI_NOT_CONFIGURED"
    );
  }

  const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });

  const categoryContext =
    activeCategoryNames.length > 0
      ? `\n\nCurrently active waste categories on EcoCycle: ${activeCategoryNames.join(", ")}.`
      : "";

  const contents = messages.map((msg) => ({
    role: msg.role === "assistant" ? "model" : "user",
    parts: [{ text: msg.content }],
  }));

  try {
    const response = await ai.models.generateContent({
      model: env.GEMINI_MODEL,
      contents,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION + categoryContext,
        temperature: 0.4,
        maxOutputTokens: 700,
      },
    });

    const reply = response.text?.trim();
    if (!reply) {
      throw new AppError("AI assistant returned an empty response.", 502, "AI_EMPTY_RESPONSE");
    }
    return reply;
  } catch (err) {
    if (err instanceof AppError) throw err;
    console.error("[Gemini API Error]", err);
    throw new AppError(
      "Unable to get a response from the AI assistant right now. Please try again shortly.",
      502,
      "AI_SERVICE_ERROR"
    );
  }
}
