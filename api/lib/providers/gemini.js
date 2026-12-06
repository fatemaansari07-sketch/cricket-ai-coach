import { GoogleGenerativeAI } from "@google/generative-ai";

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

export const name = "gemini";

// Google retires old models for new accounts (e.g. "gemini-2.5-flash is no longer
// available to new users"). So unless GEMINI_MODEL is set, ask Google which flash
// models this key can use and take the newest one.
let cachedModels = null;
export async function pickModel() {
  return (await pickModels())[0];
}

export async function pickModels() {
  if (process.env.GEMINI_MODEL) return [process.env.GEMINI_MODEL, "gemini-flash-latest"];
  if (cachedModels) return cachedModels;
  let list = [];
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${process.env.GEMINI_API_KEY}`);
    const j = await r.json();
    list = (j.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m) => String(m.name).replace("models/", ""))
      .filter((n) => /^gemini-\d+(\.\d+)?-flash$/.test(n))
      .sort((a, b) => parseFloat(b.split("-")[1]) - parseFloat(a.split("-")[1]));
  } catch { /* fall through to alias */ }
  // newest flash models first, then the stable alias as the last resort
  // stable alias first (newest preview models are often slow/overloaded), then newest discovered ones
  const out = ["gemini-flash-latest", ...list.slice(0, 3)].filter((m, i, a) => a.indexOf(m) === i);
  if (list.length) cachedModels = out;
  return out;
}

const isBusy = (e) => /503|429|overload|high demand|unavailable|quota|timeout|fetch failed/i.test(String(e?.message || e));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Try each model; on "busy" errors retry with backoff, then fall back to the next model. */
export async function generateWithFallback(parts, deadline = Date.now() + 45000, minLeft = 6000) {
  const models = await pickModels();
  let lastErr;
  for (const m of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const left = deadline - Date.now();
      if (left < minLeft) throw lastErr || new Error("Gemini abhi busy hai (503) — thodi der baad try karo");
      try {
        const model = genAI.getGenerativeModel({ model: m }, { timeout: Math.min(24000, left - 2000) });
        return await model.generateContent(parts);
      } catch (e) {
        lastErr = e;
        if (!isBusy(e)) throw e;
        if (/abort/i.test(String(e?.message))) break; // too slow on this model -> try the next one
        await sleep(Math.min(2000 * (attempt + 1), Math.max(0, deadline - Date.now() - minLeft)));
      }
    }
  }
  throw lastErr;
}

/**
 * Generic entry point used by api/detect-shot-phases.js (and any other
 * caller that just wants raw text back from Gemini for a given base64
 * video + prompt). Same {base64,mimeType,prompt} -> text shape as
 * api/lib/providers/qwen.js, so routes can switch providers freely.
 */
export async function generate({ base64, mimeType, prompt }) {
  if (!process.env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY missing");
  const result = await generateWithFallback([
    prompt,
    { inlineData: { data: base64, mimeType } },
  ]);
  return result.response.text();
}

// Short budget for the small 3-part calls (Vercel Hobby = 10s per function).
const shortBudget = () => Date.now() + (Number(process.env.AI_BUDGET_MS) || 8500);
const parseJson = (r) => JSON.parse(r.response.text().replace(/```json|```/g, "").trim());

/** Part 1: only WHEN stance / impact / follow-through happen (tiny answer = fast). */
export async function analyzeTimingWithGemini(frames, { category = "batting", shotType = "", handedness = "right" } = {}) {
  const subject = category === "bowling" ? "bowler" : category === "fielding" ? "fielder" : "batsman";
  const times = frames.map((f) => f.t);
  const prompt = `${frames.length} frames (time order, labelled with seconds) of a ${handedness}-handed ${subject}, claimed shot: ${shotType || "unknown"}. Reply STRICT JSON only: {"shot_type":"actual shot name","stance_time":<one of ${times.join(", ")}>,"impact_time":<one of the times>,"follow_through_time":<one of the times>,"confidence":"high|medium|low","camera_angle":"side-on|front-on|behind|other"}. DEFINITIONS (batting): STANCE = batsman standing ready, bat grounded/lifted slightly, BEFORE any step or backswing starts (earliest frame where he is set). IMPACT = the single frame where the bat is meeting the ball / sweeping through the ball's position, front foot planted, bat at its lowest and moving forward; it is NOT the backlift and NOT the finish. FOLLOW-THROUGH = after the ball has gone, bat has swung up high over the front shoulder/finish position, body balanced. Bowling: stance=start of run-up/gather, impact=ball release, follow_through=arm finished across body. Fielding: stance=ready, impact=ball taken/released, follow_through=finish. Order MUST be stance_time < impact_time < follow_through_time. Look carefully at the bat position in each frame before choosing; choose the frame closest to the true moment.`;
  const parts = [prompt];
  frames.forEach((f, i) => { parts.push(`Frame ${i + 1} t=${f.t}s`); parts.push({ inlineData: { data: f.b64, mimeType: "image/jpeg" } }); });
  return parseJson(await generateWithFallback(parts, shortBudget(), 2500));
}

/** Parts 2-4: feedback for ONE phase from 1-2 frames. */
export async function analyzePhaseWithGemini(frames, phase, { category = "batting", shotType = "", handedness = "right" } = {}) {
  const subject = category === "bowling" ? "bowler" : category === "fielding" ? "fielder" : "batsman";
  const label = { stance: "STANCE / set-up", impact: "IMPACT (contact/release)", followThrough: "FOLLOW-THROUGH (finish)" }[phase] || phase;
  const prompt = `Cricket coach. ${frames.length} consecutive frames (a very short clip, time order) of a ${handedness}-handed ${subject} around the ${label} moment of a ${shotType || "shot"}. Judge ONLY this moment (head, balance, feet, arms/bat position). Reply STRICT JSON only: {"score":<0-100>,"what_was_good":["short Hinglish"],"what_was_wrong":["short Hinglish"],"how_to_fix":["short Hinglish drill/fix per mistake"]}. Max 2 items per list. If the ${subject} is not clearly visible return empty lists and score 0.`;
  const parts = [prompt];
  frames.forEach((f, i) => { parts.push(`Frame ${i + 1}`); parts.push({ inlineData: { data: f.b64, mimeType: "image/jpeg" } }); });
  return parseJson(await generateWithFallback(parts, shortBudget(), 2500));
}

/** Pro Deep Scan: a handful of timestamped JPEG frames instead of the whole video (fast, small). */
export async function analyzeFramesWithGemini(frames, { category = "batting", shotType = "", handedness = "right", refs = [] } = {}) {
  const deadline = Date.now() + 50000;
  const subject = category === "bowling" ? "bowler" : category === "fielding" ? "fielder" : "batsman";
  const times = frames.map((f) => f.t);
  const prompt = `
You are an expert cricket biomechanics coach. Below are ${frames.length} frames, in time order, from ONE short ${category} video of a ${handedness}-handed ${subject} (claimed shot: ${shotType || "unknown"}). Each frame is labelled with its time in seconds.
Only judge the ${subject}; ignore other players.${refs.length ? `\nFIRST you get ${refs.length} REFERENCE sequence(s) showing CORRECT technique for this shot (frames in time order). THEN you get the player's frames. Compare the player against the reference: body position, balance, head, front foot, bat path, follow-through. Say what matches, what is different/wrong, and how to fix it. Never mention that a reference was shown; speak as a coach.` : ""}

Return STRICT JSON only (no markdown):
{
 "shot_type": "name of the shot you actually see (e.g. Cover Drive, Straight Drive, Pull, Defence) or the action for bowling/fielding",
 "stance_time": <number, pick from the frame times: ${times.join(", ")} — ${subject} set/ready before the action>,
 "impact_time": <number, pick from the frame times — bat-ball contact / ball release / ball taken>,
 "follow_through_time": <number, pick from the frame times — after impact, movement finishing>,
 "what_was_good": [ "short Hinglish points" ],
 "what_was_wrong": [ "short Hinglish points" ],
 "how_to_fix": [ "short, practical Hinglish fixes/drills, one per mistake" ],
 "score": <integer 0-100 technique score>,
 "confidence": "high" | "medium" | "low",
 "camera_angle": "side-on" | "front-on" | "behind" | "other"
}
If the ${subject} is not clearly visible, set confidence "low". Do not invent numbers you cannot see.
`.trim();
  const parts = [prompt];
  refs.forEach((rf, k) => {
    parts.push(`REFERENCE ${k + 1} (correct technique):`);
    rf.forEach((f, i) => { parts.push(`Ref ${k + 1} frame ${i + 1}`); parts.push({ inlineData: { data: f.b64, mimeType: "image/jpeg" } }); });
  });
  if (refs.length) parts.push("PLAYER frames (judge these):");
  frames.forEach((f, i) => {
    parts.push(`Frame ${i + 1} — t=${f.t}s`);
    parts.push({ inlineData: { data: f.b64, mimeType: "image/jpeg" } });
  });
  const result = await generateWithFallback(parts, deadline);
  const clean = result.response.text().replace(/```json|```/g, "").trim();
  return JSON.parse(clean);
}

export async function analyzeVideoWithGemini(videoBuffer, mimeType) {
  const deadline = Date.now() + 50000; // Vercel function limit is 60s
  try {
    const prompt = `
      You are an expert cricket biomechanics coach. Analyze this batting video carefully.
      1. Identify exact timestamps (in seconds as floats, e.g. 1.25) for 3 keyframes:
         - stance_time
         - impact_time
         - follow_through_time
      2. Provide structured feedback:
         - shot_type (e.g. Cover Drive, Lofted Shot, Defense)
         - what_was_good (array of strings)
         - what_was_wrong (array of strings)
         - key_joint_angles_estimate (head tilt, front elbow, front knee)
         - score (integer 0-100, overall technique score)
         - confidence ("high"|"medium"|"low" — how clearly the body/shot was visible)
         - camera_angle (short string, e.g. "side-on", "front-on", "behind")

      Return ONLY valid raw JSON format without markdown blocks.
    `;

    // Gemini inline requests are capped (~20 MB incl. base64 overhead), so bigger
    // videos go through the Files API instead.
    let videoPart, uploaded = null, fileManager = null;
    if (videoBuffer.length > 9 * 1024 * 1024) {
      const { GoogleAIFileManager } = await import("@google/generative-ai/server");
      const { writeFile, unlink } = await import("node:fs/promises");
      const tmp = `/tmp/cricket-${Date.now()}-${Math.random().toString(36).slice(2)}.${(mimeType.split("/")[1] || "mp4").replace(/[^a-z0-9]/gi, "")}`;
      await writeFile(tmp, videoBuffer);
      fileManager = new GoogleAIFileManager(process.env.GEMINI_API_KEY);
      try {
        const up = await fileManager.uploadFile(tmp, { mimeType, displayName: "cricket-video" });
        uploaded = up.file;
      } finally { await unlink(tmp).catch(() => {}); }
      for (let i = 0; i < 30 && uploaded.state === "PROCESSING"; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        uploaded = await fileManager.getFile(uploaded.name);
      }
      if (uploaded.state !== "ACTIVE") throw new Error("Gemini video process nahi kar paya (file state: " + uploaded.state + ")");
      videoPart = { fileData: { mimeType: uploaded.mimeType || mimeType, fileUri: uploaded.uri } };
    } else {
      videoPart = { inlineData: { data: videoBuffer.toString("base64"), mimeType } };
    }

    let result;
    try {
      result = await generateWithFallback([prompt, videoPart], deadline);
    } finally {
      if (uploaded && fileManager) fileManager.deleteFile(uploaded.name).catch(() => {});
    }

    const responseText = result.response.text();
    const cleanJson = responseText.replace(/```json|```/g, "").trim();
    return JSON.parse(cleanJson);
  } catch (error) {
    console.error("Gemini API Error:", error);
    throw error;
  }
}
