import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';
import {
  CATEGORY_TO_DEPT,
  ALL_CATEGORIES,
  ALL_PRIORITIES,
  MAX_EVIDENCE_SIZE_BYTES,
  type ClassifyResponse,
  type ComplaintCategory,
  type LanguageCode,
  type Priority,
} from './src/shared/constants.ts';

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

// Secure uploads directory (outside public/ and strictly confined)
const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// Server-side Gemini client per SDK guidelines
const geminiApiKey = process.env.GEMINI_API_KEY?.trim();
const ai = geminiApiKey
  ? new GoogleGenAI({
      apiKey: geminiApiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

// Audio transcription and TTS require v1beta (SDK 3.0+ defaults to v1).
const audioAi = geminiApiKey
  ? new GoogleGenAI({
      apiKey: geminiApiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

const ALLOWED_EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

function verifyImageMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 12) return false;
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (mimeType === 'image/webp') {
    return (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function resolveSafeUploadPath(filename: string): string | null {
  if (!/^[a-zA-Z0-9_\-]+\.(jpg|png|webp)$/.test(filename)) return null;
  const resolved = path.resolve(UPLOADS_DIR, filename);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) return null;
  return resolved;
}

// Fast local heuristic check strictly for empty/whitespace or obvious one-word greetings
// to save API latency while still supporting multilingual AI classification for everything else
const OBVIOUS_GREETING_REGEX =
  /^(hi+|hello+|hey+|hlo+|good\s*(morning|afternoon|evening)|namaste|namaskaram|namaskar|vanakkam|hola|నమస్కారం|హలో|హాయ్|नमस्ते|नमस्कार|हैलो|हाय)[!.\s]*$/i;

const CLASSIFY_SYSTEM_INSTRUCTION = `You are JANASETU AI, a careful, multilingual civic grievance assistant for India.

STRICT CLASSIFICATION RULES:
1. GREETINGS (e.g. "Hi", "Hello", "Hey", "Namaste", "నమస్కారం", "नमस्ते", "Good morning"):
   - MUST set intent = "greeting", category = null, priority = null, summary = null, recommendedAction = null, needsLocation = false.
   - Reply warmly in the citizen's language and invite them to describe their civic issue.
2. UNCLEAR, RANDOM, OR VAGUE INPUT (e.g. "asdf", "1234", "help", "problem", "urgent", "ok", "thanks", "something is broken"):
   - MUST set intent = "clarification", category = null, priority = null, summary = null, recommendedAction = null, needsLocation = false.
   - Politely ask a clarifying question in the citizen's language listing example civic issues (water leakage, road damage, garbage, drainage, streetlights, electricity).
3. GENERAL QUESTIONS (e.g. "How do I track my complaint?", "What departments do you cover?"):
   - MUST set intent = "general_question", category = null, priority = null, summary = null, recommendedAction = null, needsLocation = false.
   - Answer clearly in the citizen's language.
4. REAL CIVIC COMPLAINTS ONLY:
   - NEVER classify an unknown or ambiguous message as "Water leakage" by default.
   - Only set intent = "complaint" when the citizen clearly describes an actual public/civic problem.
   - Choose the single best category from: ${ALL_CATEGORIES.join(', ')}.
   - Detect the actual input language accurately (en, te, hi, ta, kn, ml, or other).
   - Provide an accurate English translation in translatedToEnglish.
   - Write replyInUserLanguage in the SAME language the citizen used (or preferredLanguage if ambiguous). Clearly state the detected category and that the citizen should review/confirm the details and location before submitting.
   - Priority rules: Critical = immediate life/safety hazard (live wire, sparking transformer, major flood/collapse, hospital/school outage). High = major water leak/burst, deep pothole/road collapse, sewage overflow. Medium = garbage dump, broken streetlight, routine power cut. Low = minor cosmetic/non-urgent issue.
   - Set needsLocation = true unless a concrete street/area/location is already known.
   - Write a concise English summary (10–400 chars) and practical recommendedAction (10–350 chars).`;

async function main() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '8mb' }));

  // Basic rate-limiting map (in-memory per IP for abuse protection)
  const requestBuckets = new Map<string, { count: number; resetAt: number }>();
  function checkRateLimit(key: string, maxPerMin: number): boolean {
    const now = Date.now();
    const bucket = requestBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      requestBuckets.set(key, { count: 1, resetAt: now + 60_000 });
      return true;
    }
    if (bucket.count >= maxPerMin) return false;
    bucket.count += 1;
    return true;
  }

  // Real integration health check (no secrets exposed)
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      integrations: {
        geminiConfigured: Boolean(ai),
        sarvamConfigured: Boolean(process.env.SARVAM_API_KEY?.trim()),
        xaiConfigured: Boolean(process.env.XAI_API_KEY?.trim()),
        geocodingProvider: 'OpenStreetMap Nominatim',
      },
    });
  });

  // --- Phase 1 & 5: Multilingual Intent Detection, Translation & Classification ---
  app.post('/api/classify', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(`classify:${ip}`, 30)) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
      return;
    }

    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const preferredLanguage = typeof req.body?.preferredLanguage === 'string' ? req.body.preferredLanguage : 'en';
    const hasLocation = Boolean(req.body?.hasLocation);
    const locationAddress = typeof req.body?.locationAddress === 'string' ? req.body.locationAddress.trim().slice(0, 400) : '';

    if (!rawText) {
      res.status(400).json({ error: 'Please enter or speak a message before sending.' });
      return;
    }
    if (rawText.length > 2000) {
      res.status(400).json({ error: 'Message is too long. Please keep it under 2,000 characters.' });
      return;
    }

    // Fast deterministic greeting guard (never hits AI unnecessarily, never classifies as water)
    if (OBVIOUS_GREETING_REGEX.test(rawText)) {
      const detectedLang: LanguageCode = /[\u0C00-\u0C7F]/.test(rawText)
        ? 'te'
        : /[\u0900-\u097F]/.test(rawText)
          ? 'hi'
          : preferredLanguage === 'te' || preferredLanguage === 'hi'
            ? preferredLanguage
            : 'en';
      const replyMap: Record<string, string> = {
        en: 'Hello! Welcome to JANASETU AI. How can I help you today? Please describe the civic issue you would like to report.',
        te: 'నమస్కారం! JANASETU AI కు స్వాగతం. ఈ రోజు నేను మీకు ఎలా సహాయపడగలను? దయచేసి మీ సమస్యను వివరించండి.',
        hi: 'नमस्ते! JANASETU AI में आपका स्वागत है। आज मैं आपकी क्या सहायता कर सकता हूँ? कृपया अपनी नागरिक समस्या बताएं।',
      };
      const result: ClassifyResponse = {
        intent: 'greeting',
        detectedLanguage: detectedLang,
        languageName: detectedLang === 'te' ? 'Telugu' : detectedLang === 'hi' ? 'Hindi' : 'English',
        translatedToEnglish: rawText,
        replyInUserLanguage: replyMap[detectedLang] || replyMap.en,
        needsLocation: false,
        category: null,
        department: null,
        priority: null,
        summary: null,
        recommendedAction: null,
        confidence: 1,
      };
      res.json(result);
      return;
    }

    // Fast deterministic clarification for pure numbers, punctuation, or ultra-short ambiguous inputs
    if (rawText.length < 4 || !/[\p{L}]/u.test(rawText)) {
      const detectedLang: LanguageCode = preferredLanguage === 'te' || preferredLanguage === 'hi' ? preferredLanguage : 'en';
      const clarifyMap: Record<string, string> = {
        en: 'I could not understand your civic issue from that message. Could you briefly describe the problem (for example: water leakage, road damage, garbage, drainage, streetlights, or power outage)?',
        te: 'ఆ సందేశం నుండి మీ సమస్య అర్థం కాలేదు. దయచేసి సమస్యను కొంచెం వివరంగా చెప్పండి (ఉదా: నీటి లీకేజీ, రోడ్డు గుంతలు, చెత్త, డ్రైనేజీ, వీధి దీపాలు లేదా విద్యుత్ సమస్య).',
        hi: 'उस संदेश से आपकी समस्या स्पष्ट नहीं हुई। कृपया थोड़ा विस्तार से बताएं (जैसे: पानी का रिसाव, सड़क का गड्ढा, कचरा, नाली, स्ट्रीट लाइट या बिजली की समस्या)।',
      };
      const result: ClassifyResponse = {
        intent: 'clarification',
        detectedLanguage: detectedLang,
        languageName: detectedLang === 'te' ? 'Telugu' : detectedLang === 'hi' ? 'Hindi' : 'English',
        translatedToEnglish: rawText,
        replyInUserLanguage: clarifyMap[detectedLang] || clarifyMap.en,
        needsLocation: false,
        category: null,
        department: null,
        priority: null,
        summary: null,
        recommendedAction: null,
        confidence: 1,
      };
      res.json(result);
      return;
    }

    const sarvamApiKey = process.env.SARVAM_API_KEY?.trim();
    const xaiApiKey = process.env.XAI_API_KEY?.trim();
    const xaiModel = process.env.XAI_MODEL?.trim() || 'grok-4.7';
    if (!ai && !sarvamApiKey && !xaiApiKey) {
      res.status(503).json({
        error: 'AI classification service is not configured. Please use the manual complaint form below to select a category and submit your complaint.',
      });
      return;
    }

    const userPrompt = [
      `Citizen message: ${JSON.stringify(rawText)}`,
      `UI selected language: ${preferredLanguage}`,
      `Location already provided: ${hasLocation ? `Yes (${locationAddress})` : 'No'}`,
      'Return ONLY a raw JSON object with keys: intent ("greeting"|"complaint"|"clarification"|"general_question"), detectedLanguage ("en"|"te"|"hi"|"ta"|"kn"|"ml"|"other"), languageName, translatedToEnglish, replyInUserLanguage, needsLocation (boolean), category (allowed category string or null), priority ("Low"|"Medium"|"High"|"Critical" or null), summary (string or null), recommendedAction (string or null), confidence (number 0-1).',
    ].join('\n');

    type RawParsed = {
      intent: ClassifyResponse['intent'];
      detectedLanguage: LanguageCode;
      languageName: string;
      translatedToEnglish: string;
      replyInUserLanguage: string;
      needsLocation: boolean;
      category: ComplaintCategory | null;
      priority: Priority | null;
      summary: string | null;
      recommendedAction: string | null;
      confidence: number;
    };

    const normalizeParsed = (parsed: RawParsed): ClassifyResponse => {
      const isComplaint = parsed.intent === 'complaint' && parsed.category && parsed.category in CATEGORY_TO_DEPT;
      const safeCategory = isComplaint ? parsed.category : null;
      const safeDepartment = safeCategory ? CATEGORY_TO_DEPT[safeCategory] : null;
      const safePriority: Priority | null =
        isComplaint && parsed.priority && ALL_PRIORITIES.includes(parsed.priority)
          ? parsed.priority
          : isComplaint
            ? 'Medium'
            : null;
      return {
        intent: isComplaint ? 'complaint' : parsed.intent === 'complaint' ? 'clarification' : parsed.intent,
        detectedLanguage: parsed.detectedLanguage || 'en',
        languageName: parsed.languageName || 'English',
        translatedToEnglish: parsed.translatedToEnglish || rawText,
        replyInUserLanguage: parsed.replyInUserLanguage || 'Could you please describe the civic issue in a little more detail?',
        needsLocation: isComplaint ? !hasLocation && Boolean(parsed.needsLocation ?? true) : false,
        category: safeCategory,
        department: safeDepartment,
        priority: safePriority,
        summary: isComplaint ? (parsed.summary || parsed.translatedToEnglish || rawText).slice(0, 500) : null,
        recommendedAction: isComplaint
          ? (parsed.recommendedAction || 'Inspect the reported location and assign the appropriate field team.').slice(0, 400)
          : null,
        confidence: typeof parsed.confidence === 'number' ? Math.max(0, Math.min(1, parsed.confidence)) : 0.7,
      };
    };

    // 1. Optional Sarvam AI V2 endpoint when SARVAM_API_KEY is configured
    if (sarvamApiKey) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15_000);
      try {
        const sarvamResp = await fetch('https://api.sarvam.ai/v2/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'api-subscription-key': sarvamApiKey,
          },
          body: JSON.stringify({
            model: 'sarvam-105b-conversations',
            messages: [
              { role: 'system', content: CLASSIFY_SYSTEM_INSTRUCTION },
              { role: 'user', content: userPrompt },
            ],
            temperature: 0.1,
          }),
          signal: controller.signal,
        });

        if (!sarvamResp.ok) {
          throw new Error(`Sarvam API returned HTTP ${sarvamResp.status}`);
        }
        const sarvamData = (await sarvamResp.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const rawContent = sarvamData.choices?.[0]?.message?.content?.trim() || '';
        const jsonMatch = rawContent.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
          throw new Error('Sarvam API returned non-JSON output.');
        }
        const parsed = JSON.parse(jsonMatch[0]) as RawParsed;
        res.json(normalizeParsed(parsed));
        return;
      } catch (sarvamErr) {
        console.error('Sarvam classify error:', sarvamErr);
        if (!xaiApiKey && !ai) {
          res.status(502).json({
            error: 'Sarvam AI classification failed. Check your SARVAM_API_KEY or use the manual form below.',
          });
          return;
        }
      } finally {
        clearTimeout(timeoutId);
      }
    }

    // 2. Optional xAI (Grok) Chat Completions endpoint when XAI_API_KEY is configured
    if (xaiApiKey) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15_000);
      try {
        const xaiResp = await fetch('https://api.x.ai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${xaiApiKey}`,
          },
          body: JSON.stringify({
            model: xaiModel,
            messages: [
              { role: 'system', content: CLASSIFY_SYSTEM_INSTRUCTION },
              { role: 'user', content: userPrompt },
            ],
            temperature: 0.1,
            response_format: { type: 'json_object' },
          }),
          signal: controller.signal,
        });

        if (!xaiResp.ok) {
          throw new Error(`xAI API returned HTTP ${xaiResp.status}`);
        }
        const xaiData = (await xaiResp.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const rawContent = xaiData.choices?.[0]?.message?.content?.trim() || '';
        const jsonMatch = rawContent.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
          throw new Error('xAI API returned non-JSON output.');
        }
        const parsed = JSON.parse(jsonMatch[0]) as RawParsed;
        res.json(normalizeParsed(parsed));
        return;
      } catch (xaiErr) {
        console.error('xAI classify error:', xaiErr);
        if (!ai) {
          res.status(502).json({
            error: 'xAI classification failed. Check your XAI_API_KEY or use the manual form below.',
          });
          return;
        }
      } finally {
        clearTimeout(timeoutId);
      }
    }

    // 2. Default fast Gemini classification (gemini-3.5-flash-lite, minimal thinking, unconstrained JSON validated server-side)
    const callGeminiClassify = async (timeoutMs: number): Promise<RawParsed> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const interaction = await Promise.race([
          ai!.interactions.create({
            model: 'gemini-3.5-flash-lite',
            system_instruction: CLASSIFY_SYSTEM_INSTRUCTION,
            input: userPrompt,
            store: false,
            generation_config: {
              thinking_level: 'minimal',
            },
            response_format: {
              type: 'text',
              mime_type: 'application/json',
            },
          }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('AI classification request timed out.')), timeoutMs);
          }),
        ]);

        const outputText = interaction.output_text?.trim() || '';
        const jsonMatch = outputText.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
          throw new Error('Empty or non-JSON response received from AI service.');
        }
        return JSON.parse(jsonMatch[0]) as RawParsed;
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    try {
      let parsed: RawParsed;
      try {
        parsed = await callGeminiClassify(18_000);
      } catch (firstErr) {
        const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
        console.warn('Gemini classify attempt 1 failed, retrying once:', msg);
        parsed = await callGeminiClassify(22_000);
      }
      res.json(normalizeParsed(parsed));
    } catch (err) {
      console.error('Gemini classify error:', err);
      res.status(502).json({
        error: 'Unable to analyze your message right now. You can retry or fill in the complaint category and details manually below.',
      });
    }
  });

  // --- Multilingual Text-to-Speech (Sarvam Bulbul v3 -> Gemini 3.8 Flash Lite TTS) ---
  app.post('/api/tts', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(`tts:${ip}`, 30)) {
      res.status(429).json({ error: 'Too many voice synthesis requests. Please wait a moment.' });
      return;
    }

    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const langInput = typeof req.body?.language === 'string' ? req.body.language.trim().toLowerCase() : 'en';

    if (!rawText) {
      res.status(400).json({ error: 'Text is required for voice output.' });
      return;
    }
    const text = rawText.slice(0, 800);

    const localeMap: Record<string, string> = {
      en: 'en-IN',
      te: 'te-IN',
      hi: 'hi-IN',
      ta: 'ta-IN',
      kn: 'kn-IN',
      ml: 'ml-IN',
      other: 'en-IN',
    };
    const languageCode = localeMap[langInput] || 'en-IN';
    const sarvamApiKey = process.env.SARVAM_API_KEY?.trim();

    if (!sarvamApiKey && !audioAi) {
      res.status(503).json({ error: 'Server voice synthesis is not configured.' });
      return;
    }

    // 1. Prefer Sarvam AI Bulbul v3 for natural Indian-language speech when configured
    if (sarvamApiKey) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 12_000);
      try {
        const sarvamResp = await fetch('https://api.sarvam.ai/text-to-speech', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'api-subscription-key': sarvamApiKey,
          },
          body: JSON.stringify({
            text,
            language_code: languageCode,
            model: 'bulbul:v3',
            speaker: 'shubh',
            output_audio_codec: 'wav',
          }),
          signal: controller.signal,
        });

        if (!sarvamResp.ok) {
          throw new Error(`Sarvam TTS returned HTTP ${sarvamResp.status}`);
        }
        const sarvamData = (await sarvamResp.json()) as { audios?: string[] };
        const audioB64 = sarvamData.audios?.[0];
        if (!audioB64) {
          throw new Error('Sarvam TTS returned empty audio.');
        }
        const wavBuffer = Buffer.from(audioB64, 'base64');
        res.setHeader('Content-Type', 'audio/wav');
        res.setHeader('X-TTS-Provider', 'sarvam');
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.send(wavBuffer);
        return;
      } catch (sarvamErr) {
        console.warn('Sarvam TTS error, falling back to Gemini TTS:', sarvamErr);
      } finally {
        clearTimeout(timeoutId);
      }
    }

    // 2. Fallback / default: Gemini 3.8 Flash Lite TTS (unary returns complete WAV)
    if (audioAi) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const interaction = await Promise.race([
          audioAi.interactions.create({
            model: 'gemini-3.8-flash-lite-tts',
            input: [
              {
                type: 'text',
                text,
                annotations: [
                  {
                    type: 'speech_metadata',
                    style: 'Warm, clear, helpful civic assistant speaking naturally at a comfortable pace',
                  },
                ],
              },
            ],
            response_format: { type: 'audio' },
            generation_config: {
              speech_config: [
                {
                  language: languageCode,
                  voice: 'Kore',
                },
              ],
            },
            store: false,
          }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('Gemini TTS request timed out.')), 18_000);
          }),
        ]);

        const audio = interaction.output_audio;
        if (!audio?.data) {
          throw new Error('Gemini TTS returned no audio data.');
        }
        const wavBuffer = Buffer.from(audio.data, 'base64');
        res.setHeader('Content-Type', audio.mime_type || 'audio/wav');
        res.setHeader('X-TTS-Provider', 'gemini');
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.send(wavBuffer);
        return;
      } catch (geminiErr) {
        console.error('Gemini TTS error:', geminiErr);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    res.status(502).json({ error: 'Unable to synthesize voice output right now.' });
  });

  // --- Phase 3: Real-Time Reverse Geocoding Proxy (OpenStreetMap Nominatim) ---
  app.post('/api/reverse-geocode', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(`geocode:${ip}`, 20)) {
      res.status(429).json({ error: 'Too many location lookups. Please wait a moment or enter your address manually.' });
      return;
    }

    const lat = Number(req.body?.latitude);
    const lon = Number(req.body?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      res.status(400).json({ error: 'Invalid GPS coordinates provided.' });
      return;
    }

    const contact = process.env.GEOCODING_CONTACT_EMAIL?.trim() || 'contact@janasetu.example';
    const url = new URL('https://nominatim.openstreetmap.org/reverse');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('lat', lat.toFixed(6));
    url.searchParams.set('lon', lon.toFixed(6));
    url.searchParams.set('zoom', '18');
    url.searchParams.set('addressdetails', '1');

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    try {
      const upstream = await fetch(url.toString(), {
        headers: {
          'User-Agent': `JANASETU-AI/1.0 (${contact})`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });

      if (!upstream.ok) {
        res.status(502).json({
          error: `Reverse-geocoding service returned HTTP ${upstream.status}. You can still edit and enter your address manually.`,
        });
        return;
      }

      const data = (await upstream.json()) as { display_name?: string; address?: Record<string, string> };
      const address = typeof data.display_name === 'string' ? data.display_name.trim() : '';
      if (!address) {
        res.status(404).json({
          error: 'Could not determine a readable street address for these coordinates. Please type your address manually.',
        });
        return;
      }

      res.json({
        address,
        components: data.address || {},
        provider: 'OpenStreetMap Nominatim',
      });
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      console.error('Reverse geocode error:', err);
      res.status(502).json({
        error: isTimeout
          ? 'Address lookup timed out. Your GPS coordinates were captured—please enter your address manually.'
          : 'Unable to look up a street address right now. Please enter your address manually.',
      });
    } finally {
      clearTimeout(timeoutId);
    }
  });

  // --- Phase 2: Evidence Image Upload with Magic-Byte & Size Validation ---
  app.post('/api/evidence', (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(`upload:${ip}`, 20)) {
      res.status(429).json({ error: 'Too many uploads. Please wait a minute and try again.' });
      return;
    }

    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim().toLowerCase() : '';
    const dataBase64 = typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64.trim() : '';
    const originalName = typeof req.body?.originalName === 'string'
      ? req.body.originalName.replace(/[^a-zA-Z0-9._\- ]/g, '').slice(0, 80) || 'evidence'
      : 'evidence';

    const ext = ALLOWED_EXT_BY_MIME[mimeType];
    if (!ext) {
      res.status(400).json({ error: 'Unsupported file format. Please upload a JPEG, PNG, or WebP image.' });
      return;
    }
    if (!dataBase64) {
      res.status(400).json({ error: 'No image data received.' });
      return;
    }

    // Strip optional data URL prefix if present
    const cleanBase64 = dataBase64.includes(',') ? dataBase64.split(',')[1] : dataBase64;
    if (!/^[A-Za-z0-9+/=\s]+$/.test(cleanBase64)) {
      res.status(400).json({ error: 'Invalid base64 image payload.' });
      return;
    }

    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length === 0) {
      res.status(400).json({ error: 'The uploaded image file is empty.' });
      return;
    }
    if (buffer.length > MAX_EVIDENCE_SIZE_BYTES) {
      res.status(413).json({ error: 'Image exceeds the 5 MB limit. Please capture or upload a smaller image.' });
      return;
    }
    if (!verifyImageMagicBytes(buffer, mimeType)) {
      res.status(400).json({ error: 'File contents do not match the declared image format.' });
      return;
    }

    const filename = `ev_${Date.now()}_${crypto.randomUUID().slice(0, 8)}${ext}`;
    const targetPath = resolveSafeUploadPath(filename);
    if (!targetPath) {
      res.status(500).json({ error: 'Failed to allocate safe storage path.' });
      return;
    }

    try {
      fs.writeFileSync(targetPath, buffer);
      res.status(201).json({
        url: `/api/evidence/${filename}`,
        mimeType,
        sizeBytes: buffer.length,
        originalName,
      });
    } catch (err) {
      console.error('Evidence write error:', err);
      res.status(500).json({ error: 'Failed to save evidence image on the server.' });
    }
  });

  app.get('/api/evidence/:filename', (req: Request, res: Response) => {
    const filename = String(req.params.filename || '');
    const targetPath = resolveSafeUploadPath(filename);
    if (!targetPath || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Evidence image not found.' });
      return;
    }
    const ext = path.extname(filename).toLowerCase();
    res.setHeader('Content-Type', MIME_BY_EXT[ext] || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    fs.createReadStream(targetPath).pipe(res);
  });

  app.delete('/api/evidence/:filename', (req: Request, res: Response) => {
    const filename = String(req.params.filename || '');
    const targetPath = resolveSafeUploadPath(filename);
    if (!targetPath) {
      res.status(400).json({ error: 'Invalid filename.' });
      return;
    }
    try {
      if (fs.existsSync(targetPath)) {
        fs.unlinkSync(targetPath);
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Evidence delete error:', err);
      res.status(500).json({ error: 'Failed to remove evidence image.' });
    }
  });

  // Direct project ZIP download endpoint
  app.get('/janasetu-ai-complete-project.zip', (_req: Request, res: Response) => {
    const publicZipPath = path.resolve(process.cwd(), 'public', 'janasetu-ai-complete-project.zip');
    const distZipPath = path.resolve(process.cwd(), 'dist', 'janasetu-ai-complete-project.zip');
    const zipPath = fs.existsSync(publicZipPath) ? publicZipPath : distZipPath;
    if (!fs.existsSync(zipPath)) {
      res.status(404).json({ error: 'Project ZIP archive not found.' });
      return;
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="janasetu-ai-complete-project.zip"');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(zipPath);
  });

  // Unknown API route guard
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Mount Vite middleware in dev, static dist in production
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`JANASETU AI server listening on http://0.0.0.0:${PORT}`);
  });
}

main().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
