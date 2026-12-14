const express = require("express");
const path = require("path");
require("dotenv").config();

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

// PROVIDER can be: gemini (free), ollama (free, runs on your laptop), anthropic (paid)
const PROVIDER = (process.env.PROVIDER || "gemini").toLowerCase();

const providers = {
  async gemini(prompt) {
    // 503 means Google's servers are busy. We retry, then fall back to other models.
    const models = [process.env.MODEL, "gemini-flash-latest", "gemini-2.5-flash", "gemini-2.5-flash-lite"]
      .filter((m, i, a) => m && a.indexOf(m) === i);
    let last;
    for (const model of models) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
        const r = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
          body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }] }),
        });
        const data = await r.json().catch(() => ({}));
        if (r.ok) {
          const parts = data.candidates?.[0]?.content?.parts || [];
          return parts.map(p => p.text || "").join("");
        }
        last = { status: r.status, data };
        console.warn(`Gemini ${model} returned ${r.status}, attempt ${attempt + 1}`);
        if (![429, 500, 503].includes(r.status)) break; // not temporary: try next model
        await new Promise(res => setTimeout(res, 1500 * (attempt + 1)));
      }
    }
    throw last;
  },

  async ollama(prompt) {
    const r = await fetch((process.env.OLLAMA_URL || "http://localhost:11434") + "/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: process.env.MODEL || "llama3.2",
        stream: false,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    const data = await r.json();
    if (!r.ok) throw { status: r.status, data };
    return data.message?.content || "";
  },

  async anthropic(prompt) {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: process.env.MODEL || "claude-sonnet-5-5",
        max_tokens: 2000,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    const data = await r.json();
    if (!r.ok) throw { status: r.status, data };
    return (data.content || []).filter(b => b.type === "text").map(b => b.text).join("\n");
  },
};

app.post("/api/ai", async (req, res) => {
  const prompt = req.body && req.body.prompt;
  if (!prompt || typeof prompt !== "string") return res.status(400).json({ error: "prompt required" });
  try {
    const text = await providers[PROVIDER](prompt.slice(0, 60000));
    res.json({ text });
  } catch (e) {
    console.error("AI error:", e.status || "", JSON.stringify(e.data || e.message || e));
    res.status(e.status || 500).json({ error: "AI request failed" });
  }
});

if (!providers[PROVIDER]) console.warn("WARNING: unknown PROVIDER '" + PROVIDER + "'. Use gemini, ollama or anthropic.");
if (PROVIDER === "gemini" && !process.env.GEMINI_API_KEY) console.warn("WARNING: GEMINI_API_KEY is missing in .env");
if (PROVIDER === "anthropic" && !process.env.ANTHROPIC_API_KEY) console.warn("WARNING: ANTHROPIC_API_KEY is missing in .env");

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log("StudyBuddy running at http://localhost:" + PORT + " (provider: " + PROVIDER + ")"));