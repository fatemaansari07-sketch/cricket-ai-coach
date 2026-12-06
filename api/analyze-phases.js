import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { analyzeTimingWithGemini, analyzePhaseWithGemini } from './lib/providers/gemini.js';

// Pro Deep Scan in small pieces so each serverless call stays well under the time limit:
//   mode "timing" -> costs 1 visual credit, returns when stance/impact/follow-through happen + a ticket
//   mode "phase"  -> uses the ticket (3 uses, 10 min) to get feedback for one phase
const reply = (res, status, body) => res.status(status).json(body);
const asFrames = (f, max) => Array.isArray(f) && f.length >= 1 && f.length <= max && f.every((x) => typeof x?.b64 === 'string' && typeof x?.t === 'number' && x.b64.length <= 600000);

export default async function handler(req, res) {
  if (req.method !== 'POST') return reply(res, 405, { error: 'Method not allowed' });
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return reply(res, 401, { error: 'Login required.' });
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anon || !service) return reply(res, 500, { error: 'Server auth configuration missing.' });
  if (!process.env.GEMINI_API_KEY) return reply(res, 503, { error: 'AI analysis abhi configure nahi hai.' });

  try {
    const authClient = createClient(url, anon, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData?.user) return reply(res, 401, { error: 'Session invalid. Dobara login karo.' });
    const userId = authData.user.id;
    const { mode, frames, phase, ticket, category = 'batting', shotType = '', handedness = 'right' } = req.body || {};
    if (!['batting', 'bowling', 'fielding'].includes(category)) return reply(res, 400, { error: 'Invalid cricket category.' });

    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: profile } = await admin.from('profiles').select('plan_tier').eq('id', userId).single();
    const tier = profile?.plan_tier || 'free';
    if (!['pro_99', 'video_499', 'special_coach'].includes(tier)) return reply(res, 403, { error: 'AI analysis paid plans mein available hai.' });

    if (mode === 'timing') {
      if (!asFrames(frames, 16) || frames.length < 4) return reply(res, 400, { error: 'Frames ka format galat hai.' });
      const { data: creditData, error: creditError } = await authClient.rpc('consume_visual_credit');
      const credit = Array.isArray(creditData) ? creditData[0] : creditData;
      if (creditError) return reply(res, 503, { error: 'Credit system available nahi hai. (' + (creditError.message || 'rpc error') + ')' });
      if (!credit?.allowed) return reply(res, 402, { error: credit?.reason === 'credits_exhausted' ? 'Is month ke visual credits khatam ho gaye.' : 'Visual credits available nahi hain.' });
      let ai;
      try {
        ai = await analyzeTimingWithGemini(frames, { category, shotType, handedness });
      } catch (e) {
        try { await admin.from('profiles').update({ visual_credits_remaining: Number(credit.remaining ?? 0) + Number(credit.cost ?? 10) }).eq('id', userId); } catch { /* ignore */ }
        const msg = String(e?.message || e).replace(/\s+/g, ' ').slice(0, 200);
        return reply(res, 502, { error: `AI timing fail hui [part 1]: ${msg} (credit wapas kar diya)` });
      }
      const id = randomUUID();
      await admin.from('ai_analysis_cache').insert({ video_hash: `ticket:${id}`, engine: 'ticket', result: { user_id: userId, remaining: 8, exp: Date.now() + 10 * 60 * 1000 } });
      const n = (v) => (typeof v === 'number' ? v : null);
      return reply(res, 200, {
        ticket: id, shotType: ai.shot_type || shotType, confidence: ['high', 'medium'].includes(ai.confidence) ? ai.confidence : 'low',
        cameraAngleDetected: ai.camera_angle || null,
        stanceSec: n(ai.stance_time), contactSec: n(ai.impact_time), followThroughSec: n(ai.follow_through_time),
        creditsRemaining: Number(credit.remaining ?? 0), tier,
      });
    }

    if (mode === 'refine') {
      // Second, denser look around the shot to pin down the exact moments (no extra credit).
      if (!asFrames(frames, 16) || frames.length < 4 || typeof ticket !== 'string') return reply(res, 400, { error: 'Request galat hai.' });
      const key = `ticket:${ticket}`;
      const { data: row } = await admin.from('ai_analysis_cache').select('result').eq('video_hash', key).maybeSingle();
      const t = row?.result;
      if (!t || t.user_id !== userId || t.exp < Date.now() || t.remaining < 1) return reply(res, 403, { error: 'Analysis ka session khatam ho gaya. Dobara Analyze karo.' });
      await admin.from('ai_analysis_cache').update({ result: { ...t, remaining: t.remaining - 1 } }).eq('video_hash', key);
      const ai = await analyzeTimingWithGemini(frames, { category, shotType, handedness });
      const n = (v) => (typeof v === 'number' ? v : null);
      return reply(res, 200, { stanceSec: n(ai.stance_time), contactSec: n(ai.impact_time), followThroughSec: n(ai.follow_through_time) });
    }

    if (mode === 'phase') {
      if (!['stance', 'impact', 'followThrough'].includes(phase) || !asFrames(frames, 5) || typeof ticket !== 'string') return reply(res, 400, { error: 'Request galat hai.' });
      const key = `ticket:${ticket}`;
      const { data: row } = await admin.from('ai_analysis_cache').select('result').eq('video_hash', key).maybeSingle();
      const t = row?.result;
      if (!t || t.user_id !== userId || t.exp < Date.now() || t.remaining < 1) return reply(res, 403, { error: 'Analysis ka session khatam ho gaya. Dobara Analyze karo.' });
      await admin.from('ai_analysis_cache').update({ result: { ...t, remaining: t.remaining - 1 } }).eq('video_hash', key);
      const ai = await analyzePhaseWithGemini(frames, phase, { category, shotType, handedness });
      const list = (x) => (Array.isArray(x) ? x.map(String).slice(0, 3) : []);
      return reply(res, 200, { phase, score: Math.max(0, Math.min(100, Math.round(Number(ai.score) || 0))), correct: list(ai.what_was_good), incorrect: list(ai.what_was_wrong), fixes: list(ai.how_to_fix) });
    }
    return reply(res, 400, { error: 'Unknown mode.' });
  } catch (error) {
    return reply(res, 500, { error: 'AI analysis fail hui: ' + String(error?.message || error).replace(/\s+/g, ' ').slice(0, 200) });
  }
}
