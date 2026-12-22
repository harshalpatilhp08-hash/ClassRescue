import { NextRequest, NextResponse } from "next/server";
import {
  GEMINI_SYSTEM_PROMPT,
  parseMessageFallback,
  validateParsedOutput,
} from "@/lib/parser";

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  // Strip optional markdown code fences if model adds them
  const withoutFence = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(withoutFence);
  } catch {
    const start = withoutFence.indexOf("{");
    const end = withoutFence.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(withoutFence.slice(start, end + 1));
    }
    throw new Error("No JSON object found in Gemini response");
  }
}

export async function POST(req: NextRequest) {
  let message = "";
  try {
    const body = (await req.json()) as { message?: unknown };
    message = typeof body?.message === "string" ? body.message.trim() : "";
  } catch {
    return NextResponse.json(
      {
        unavailable: [],
        clarification: "Invalid request body. Please send a text message.",
        parser: "fallback",
      },
      { status: 400 }
    );
  }

  if (!message) {
    return NextResponse.json({
      unavailable: [],
      clarification: "Please enter a disruption message first.",
      parser: "fallback",
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || "gemini-2.0-flash";

  // If Gemini is not configured, seamlessly use the pure TS rule-based fallback.
  if (!apiKey) {
    return NextResponse.json(parseMessageFallback(message));
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: GEMINI_SYSTEM_PROMPT }],
        },
        contents: [
          {
            role: "user",
            parts: [{ text: message }],
          },
        ],
        generationConfig: {
          temperature: 0,
          responseMimeType: "application/json",
        },
      }),
    });

    clearTimeout(timeout);

    if (!response.ok) {
      throw new Error(`Gemini API HTTP ${response.status}`);
    }

    const data = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new Error("Empty Gemini response");
    }

    const parsedJson = extractJsonObject(rawText);
    const validated = validateParsedOutput(parsedJson, "gemini", message);
    return NextResponse.json(validated);
  } catch {
    // Graceful fallback so the live demo always works even if the API fails
    return NextResponse.json(parseMessageFallback(message));
  }
}

