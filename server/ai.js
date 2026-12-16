import { Router } from 'express';
import { fail, route, text } from './db.js';
import { requireAuth } from './auth.js';

/**
 * The AI key stays here on the server. It used to be built into the website, where anyone could copy it.
 * Set OPENROUTER_API_KEY (and optionally ACTIVE_MODEL) on the server.
 */
export const ai = Router();
const env = (...names) => names.map(n => process.env[n]).find(Boolean);
const KEY = env('OPENROUTER_API_KEY', 'VITE_OPENROUTER_API_KEY', 'VITE_GEMINI_API_KEY');
export const aiReady = !!KEY;
const BASE = env('AI_BASE_URL', 'VITE_GEMINI_API_BASE_URL') || 'https://openrouter.ai/api/v1';
const MODELS = [...new Set([env('ACTIVE_MODEL', 'VITE_ACTIVE_MODEL') || 'openrouter/auto', 'openrouter/auto'])];
const used = new Map();

ai.post('/ai/generate', requireAuth, route(async req => {
  const prompt = text(req.body?.prompt, 12000) || fail(400, 'Write a question first.');
  if (!KEY) fail(503, 'AI help is not set up yet. Add OPENROUTER_API_KEY on the server.', 'ai_not_configured');
  const recent = (used.get(req.user.sub) || []).filter(t => Date.now() - t < 60000);
  if (recent.length >= 15) fail(429, 'Too many AI requests. Wait a minute.');
  used.set(req.user.sub, [...recent, Date.now()]);
  if (used.size > 2000) used.clear();
  for (const model of MODELS) {
    try {
      const r = await fetch(`${BASE}/chat/completions`, {
        method: 'POST', signal: AbortSignal.timeout(30000), headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', 'X-Title': 'AMINI Security' },
        body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], temperature: 0.4, max_tokens: 1000 }),
      });
      const content = r.ok ? (await r.json()).choices?.[0]?.message?.content : null;
      if (content) return { text: content };
      if (!r.ok) console.warn(`[ai] ${model} answered ${r.status}`);
    } catch (e) { console.warn(`[ai] ${model}: ${e.message}`); }
  }
  fail(502, 'The AI service did not answer. Try again in a moment.', 'ai_unavailable');
}));
