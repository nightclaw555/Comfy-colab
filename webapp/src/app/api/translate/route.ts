import { NextRequest, NextResponse } from 'next/server';

const THAI_REGEX = /[\u0E00-\u0E7F]/;
const LATIN_REGEX = /[A-Za-z]/;
const SPECIAL_TAG_REGEX = /<image\s*\d+>|<Picture\s*\d+>|\[Ref\s*\d+\]|\[(?:char|loc)_[a-zA-Z0-9_-]+\]/gi;

type TranslateDirection = 'th2en' | 'en2th';

// Lightweight in-memory translation cache (avoids duplicate calls when toggling EN <-> TH)
const TRANSLATION_CACHE = new Map<string, string>();
const MAX_CACHE_ENTRIES = 500;

function getCached(key: string): string | undefined {
  return TRANSLATION_CACHE.get(key);
}

function setCached(key: string, value: string): void {
  if (TRANSLATION_CACHE.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = TRANSLATION_CACHE.keys().next().value;
    if (oldestKey !== undefined) TRANSLATION_CACHE.delete(oldestKey);
  }
  TRANSLATION_CACHE.set(key, value);
}

function containsThai(text?: string | null): boolean {
  if (!text) return false;
  return THAI_REGEX.test(text);
}

function containsLatin(text?: string | null): boolean {
  if (!text) return false;
  return LATIN_REGEX.test(text);
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#039;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function maskSpecialTags(text: string): { masked: string; tags: string[] } {
  const tags: string[] = [];
  const masked = text.replace(SPECIAL_TAG_REGEX, (match) => {
    const idx = tags.length;
    tags.push(match);
    return `ZXTAG${idx}XZ`;
  });
  return { masked, tags };
}

function restoreSpecialTags(text: string, tags: string[]): string {
  if (!tags.length) return text;
  return text.replace(/ZXTAG\s*(\d+)\s*XZ/gi, (full, idxStr) => {
    const idx = Number(idxStr);
    return Number.isInteger(idx) && tags[idx] !== undefined ? tags[idx] : full;
  });
}

function shouldTranslateChunk(chunk: string, direction: TranslateDirection): boolean {
  const withoutSentinels = chunk.replace(/ZXTAG\d+XZ/gi, '');
  if (!withoutSentinels.trim()) return false;
  return direction === 'en2th' ? containsLatin(withoutSentinels) : containsThai(withoutSentinels);
}

function splitIntoChunks(text: string, maxLen: number): string[] {
  if (text.length <= maxLen) return [text];

  const lines = text.split(/(\n+)/);
  const chunks: string[] = [];

  const pushPiece = (piece: string) => {
    if (!piece) return;
    if (piece.length <= maxLen) {
      if (chunks.length > 0 && !chunks[chunks.length - 1].includes('\n') && !piece.includes('\n')) {
        if (chunks[chunks.length - 1].length + piece.length <= maxLen) {
          chunks[chunks.length - 1] += piece;
          return;
        }
      }
      chunks.push(piece);
      return;
    }

    const subParts = piece.split(/(?<=[.!?;,])\s+/);
    if (subParts.length > 1) {
      let buf = '';
      for (const sp of subParts) {
        const candidate = buf ? `${buf} ${sp}` : sp;
        if (candidate.length <= maxLen) {
          buf = candidate;
        } else {
          if (buf) chunks.push(buf);
          if (sp.length <= maxLen) {
            buf = sp;
          } else {
            let rest = sp;
            while (rest.length > maxLen) {
              let cut = rest.lastIndexOf(' ', maxLen);
              if (cut < Math.floor(maxLen * 0.5)) cut = maxLen;
              chunks.push(rest.slice(0, cut));
              rest = rest.slice(cut).trimStart();
            }
            buf = rest;
          }
        }
      }
      if (buf) chunks.push(buf);
      return;
    }

    let rest = piece;
    while (rest.length > maxLen) {
      let cut = rest.lastIndexOf(' ', maxLen);
      if (cut < Math.floor(maxLen * 0.5)) cut = maxLen;
      chunks.push(rest.slice(0, cut));
      rest = rest.slice(cut).trimStart();
    }
    if (rest) chunks.push(rest);
  };

  for (const line of lines) {
    if (/^\n+$/.test(line)) {
      chunks.push(line);
    } else {
      pushPiece(line);
    }
  }

  return chunks;
}

function joinChunks(parts: string[]): string {
  let joined = '';
  for (const part of parts) {
    if (!joined) {
      joined = part;
    } else if (
      joined.endsWith('\n') ||
      part.startsWith('\n') ||
      /\s$/.test(joined) ||
      /^\s/.test(part)
    ) {
      joined += part;
    } else {
      joined += ` ${part}`;
    }
  }
  return joined;
}

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// Provider 1 (Primary): Google Translate clients5 POST (fast, supports long prompts in 1 call)
async function translateViaClients5(
  text: string,
  direction: TranslateDirection
): Promise<string> {
  const sl = direction === 'en2th' ? 'en' : 'th';
  const tl = direction === 'en2th' ? 'th' : 'en';
  const chunks = splitIntoChunks(text, 1600);
  const outParts: string[] = [];

  for (const chunk of chunks) {
    if (/^\n+$/.test(chunk) || !shouldTranslateChunk(chunk, direction)) {
      outParts.push(chunk);
      continue;
    }
    const leadingWs = chunk.match(/^\s*/)?.[0] || '';
    const trailingWs = chunk.match(/\s*$/)?.[0] || '';
    const res = await fetch(
      `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${sl}&tl=${tl}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': BROWSER_UA,
        },
        body: `q=${encodeURIComponent(chunk.trim())}`,
        cache: 'no-store',
      }
    );
    if (!res.ok) {
      throw new Error(`clients5 HTTP ${res.status}`);
    }
    const data = await res.json();
    let translated = '';
    if (Array.isArray(data)) {
      if (typeof data[0] === 'string') {
        translated = data[0];
      } else if (Array.isArray(data[0]) && typeof data[0][0] === 'string') {
        translated = data[0][0];
      } else if (Array.isArray(data[0])) {
        translated = data[0].map((seg: any) => (Array.isArray(seg) ? seg[0] : seg)).join('');
      }
    }
    if (!translated) {
      throw new Error('clients5 empty response');
    }
    outParts.push(`${leadingWs}${decodeHtmlEntities(translated).trim()}${trailingWs}`);
  }

  return joinChunks(outParts);
}

// Provider 2 (Fallback): Google Translate gtx
async function translateViaGtx(
  text: string,
  direction: TranslateDirection
): Promise<string> {
  const sl = direction === 'en2th' ? 'en' : 'th';
  const tl = direction === 'en2th' ? 'th' : 'en';
  const chunks = splitIntoChunks(text, 1400);
  const outParts: string[] = [];

  for (const chunk of chunks) {
    if (/^\n+$/.test(chunk) || !shouldTranslateChunk(chunk, direction)) {
      outParts.push(chunk);
      continue;
    }
    const leadingWs = chunk.match(/^\s*/)?.[0] || '';
    const trailingWs = chunk.match(/\s*$/)?.[0] || '';
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=${tl}&dt=t&q=${encodeURIComponent(
      chunk.trim()
    )}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': BROWSER_UA },
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error(`gtx HTTP ${res.status}`);
    }
    const data = await res.json();
    const translated = Array.isArray(data?.[0])
      ? data[0].map((seg: any) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : '')).join('')
      : '';
    if (!translated) {
      throw new Error('gtx empty response');
    }
    outParts.push(`${leadingWs}${decodeHtmlEntities(translated).trim()}${trailingWs}`);
  }

  return joinChunks(outParts);
}

// Provider 3 (Fallback): MyMemory (chunked <= 360 chars)
async function translateViaMyMemory(
  text: string,
  direction: TranslateDirection
): Promise<string> {
  const langpair = direction === 'en2th' ? 'en|th' : 'th|en';
  const emailParam = process.env.MYMEMORY_EMAIL
    ? `&de=${encodeURIComponent(process.env.MYMEMORY_EMAIL.trim())}`
    : '';
  const maxChunkLen = direction === 'en2th' ? 400 : 350;
  const chunks = splitIntoChunks(text, maxChunkLen);
  const outParts: string[] = [];

  for (const chunk of chunks) {
    if (/^\n+$/.test(chunk) || !shouldTranslateChunk(chunk, direction)) {
      outParts.push(chunk);
      continue;
    }
    const leadingWs = chunk.match(/^\s*/)?.[0] || '';
    const trailingWs = chunk.match(/\s*$/)?.[0] || '';
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
      chunk.trim()
    )}&langpair=${encodeURIComponent(langpair)}${emailParam}`;

    const res = await fetch(url, {
      headers: { 'User-Agent': 'ComfyUI-Video-Studio-Web/1.0' },
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error(`MyMemory HTTP ${res.status}`);
    }
    const data = await res.json();
    const translatedRaw =
      typeof data?.responseData?.translatedText === 'string'
        ? decodeHtmlEntities(data.responseData.translatedText)
        : '';

    if (
      data?.quotaFinished === true ||
      Number(data?.responseStatus) === 429 ||
      /^MYMEMORY WARNING:/i.test(translatedRaw)
    ) {
      throw new Error('MyMemory quota exceeded (HTTP 429)');
    }
    if (/^QUERY LENGTH LIMIT EXCEEDED/i.test(translatedRaw)) {
      throw new Error('MyMemory chunk length exceeded');
    }
    if (Number(data?.responseStatus) >= 400 && !translatedRaw) {
      throw new Error(data?.responseDetails || 'MyMemory error');
    }

    outParts.push(`${leadingWs}${(translatedRaw || chunk).trim()}${trailingWs}`);
  }

  return joinChunks(outParts);
}

// Translate text with cache + tag preservation (<image1>, <Picture 1>, etc.) + multi-provider fallback
async function translateText(
  text: string,
  direction: TranslateDirection = 'th2en'
): Promise<{ text: string; provider: string }> {
  if (!text || !text.trim()) return { text, provider: 'noop' };

  const { masked, tags } = maskSpecialTags(text);
  if (!shouldTranslateChunk(masked, direction)) {
    return { text, provider: 'noop' };
  }

  const cacheKey = `${direction}:${masked}`;
  const cached = getCached(cacheKey);
  if (cached !== undefined) {
    return { text: restoreSpecialTags(cached, tags), provider: 'cache' };
  }

  const providers: Array<{
    name: string;
    fn: (input: string, dir: TranslateDirection) => Promise<string>;
  }> = [
    { name: 'google-clients5', fn: translateViaClients5 },
    { name: 'google-gtx', fn: translateViaGtx },
    { name: 'mymemory', fn: translateViaMyMemory },
  ];

  const errors: string[] = [];
  for (const p of providers) {
    try {
      const translatedMasked = await p.fn(masked, direction);
      if (translatedMasked && translatedMasked.trim()) {
        setCached(cacheKey, translatedMasked);
        return { text: restoreSpecialTags(translatedMasked, tags), provider: p.name };
      }
    } catch (err: any) {
      errors.push(`${p.name}: ${err?.message || 'failed'}`);
    }
  }

  throw new Error(
    `บริการแปลภาษาทุกช่องทางไม่ตอบสนองชั่วคราว (${errors.join(' | ')}) กรุณาลองใหม่สักครู่ครับ`
  );
}

function resolveDirection(body: any): TranslateDirection {
  if (body?.direction === 'en2th' || body?.direction === 'th2en') {
    return body.direction;
  }
  const from = String(body?.from || '').toLowerCase();
  const to = String(body?.to || '').toLowerCase();
  if (from === 'en' && to === 'th') return 'en2th';
  return 'th2en';
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { text, visualPrompt, audioPrompt, texts } = body;
    const direction = resolveDirection(body);

    let translatedText = '';
    let translatedVisual = '';
    let translatedAudio = '';
    let translatedTexts: string[] | undefined = undefined;
    let hasThai = false;
    let provider = 'noop';

    if (typeof text === 'string') {
      if (containsThai(text)) hasThai = true;
      const res = await translateText(text, direction);
      translatedText = res.text;
      provider = res.provider;
    }

    if (typeof visualPrompt === 'string') {
      if (containsThai(visualPrompt)) hasThai = true;
      const res = await translateText(visualPrompt, direction);
      translatedVisual = res.text;
      provider = res.provider;
    }

    if (typeof audioPrompt === 'string') {
      if (containsThai(audioPrompt)) hasThai = true;
      const res = await translateText(audioPrompt, direction);
      translatedAudio = res.text;
      provider = res.provider;
    }

    if (Array.isArray(texts)) {
      translatedTexts = [];
      for (const item of texts) {
        const str = typeof item === 'string' ? item : '';
        if (containsThai(str)) hasThai = true;
        const res = await translateText(str, direction);
        translatedTexts.push(res.text);
        if (res.provider !== 'noop') provider = res.provider;
      }
    }

    return NextResponse.json({
      success: true,
      direction,
      provider,
      hasThai,
      translatedText,
      translatedVisual,
      translatedAudio,
      ...(translatedTexts !== undefined ? { translatedTexts } : {}),
    });
  } catch (error: any) {
    console.error('Translation error:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Translation failed' },
      { status: 500 }
    );
  }
}
