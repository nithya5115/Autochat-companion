import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });

export async function generateSmartResponse(context: string, userTemplate: string) {
  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: `You are an AI chat companion. The user has set an auto-reply template: "${userTemplate}". 
      Based on the following message context, generate a polite, helpful, and human-like response that follows the user's template but is specific to the message received.
      
      Message Context: ${context}
      
      Response:`,
    });
    return response.text || "I'm busy right now, but I'll get back to you soon!";
  } catch (error) {
    console.error("Gemini Error:", error);
    return "I'm currently away and will respond as soon as possible.";
  }
}
