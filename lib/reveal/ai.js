'use strict';
// AI category suggestions. After a photo is processed, a small preview is sent
// to Claude with the collection's category list and the answer is stored as a
// suggestion (category_source = 'ai'). A category set by hand is never
// overwritten, and family/portrait collections are never sent.
//
// Off unless ANTHROPIC_API_KEY is set. Settings:
//   REVEAL_AI=off             turn suggestions off
//   REVEAL_AI_MODEL           default claude-opus-5-5 (claude-haiku-5-5 is far cheaper)
//   REVEAL_AI_TEMPLATES       collection types that may be sent, default "sport,event"
const sharp = require('sharp');

const env = process.env;
const cfg = {
  model: env.REVEAL_AI_MODEL || 'claude-opus-5-5',
  templates: String(env.REVEAL_AI_TEMPLATES || 'sport,event').split(',').map((s) => s.trim()).filter(Boolean),
  previewEdge: 512,
};
// Types that hold photos of children or private life are never sent, whatever
// REVEAL_AI_TEMPLATES says.
const NEVER = new Set(['family', 'portrait', 'love']);

function enabled() {
  return env.REVEAL_AI !== 'off' && !!(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);
}

function eligible(c) {
  if (!enabled() || !c) return false;
  if (NEVER.has(c.template) || !cfg.templates.includes(c.template)) return false;
  if (c.settings && c.settings.ai === false) return false; // per-collection opt-out
  const cats = (c.settings && c.settings.categories) || [];
  return cats.length >= 2;
}

let client;
function anthropic() {
  if (!client) {
    const sdk = require('@anthropic-ai/sdk');
    const Anthropic = sdk.default || sdk;
    client = new Anthropic();
  }
  return client;
}

// Server-side refusal fallback is available for the Opus/Sonnet 5.5 line and
// Fable, not for Haiku.
const supportsFallback = (model) => /^claude-(opus|sonnet|fable)-/.test(model);

async function preview(buf) {
  return sharp(buf, { failOn: 'none' })
    .resize({ width: cfg.previewEdge, height: cfg.previewEdge, fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb').jpeg({ quality: 80 }).toBuffer();
}

// Returns one of `categories`, or null when Claude declines or answers outside
// the list. Throws on API errors so the job queue can record them.
async function suggestCategory(imageBuf, categories, { template, client: injected } = {}) {
  const jpeg = await preview(imageBuf);
  const params = {
    model: cfg.model,
    max_tokens: 2048,
    output_config: {
      effort: 'low',
      format: {
        type: 'json_schema',
        schema: {
          type: 'object',
          properties: { category: { type: 'string', enum: categories } },
          required: ['category'],
          additionalProperties: false,
        },
      },
    },
    system: 'You sort a professional photographer\'s photos into the categories of a client gallery. Look at the photo and pick the single category that fits best. Answer only with the JSON.',
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpeg.toString('base64') } },
        { type: 'text', text: `Gallery type: ${template || 'event'}. Categories: ${categories.join(', ')}.` },
      ],
    }],
  };
  const api = injected || anthropic();
  const res = supportsFallback(cfg.model)
    ? await api.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
    : await api.messages.create(params);
  if (res.stop_reason === 'refusal' || res.stop_reason === 'max_tokens') return null;
  const text = (res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  let out;
  try { out = JSON.parse(text); } catch { return null; }
  return out && categories.includes(out.category) ? out.category : null;
}

module.exports = { enabled, eligible, suggestCategory, cfg, NEVER };
