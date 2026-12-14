export type TranslateDirection = 'th2en' | 'en2th';

const THAI_REGEX = /[\u0E00-\u0E7F]/;
const LATIN_REGEX = /[A-Za-z]/;

export function containsThai(text?: string | null): boolean {
  if (!text) return false;
  return THAI_REGEX.test(text);
}

export function containsLatin(text?: string | null): boolean {
  if (!text) return false;
  return LATIN_REGEX.test(text);
}

export async function translateLightweight(
  text: string,
  direction: TranslateDirection
): Promise<string> {
  const trimmed = (text || '').trim();
  if (!trimmed) return text;
  if (direction === 'th2en' && !containsThai(trimmed)) return text;
  if (direction === 'en2th' && !containsLatin(trimmed)) return text;

  const res = await fetch('/api/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, direction }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || 'ไม่สามารถแปลภาษาได้ในขณะนี้');
  }
  return typeof data.translatedText === 'string' && data.translatedText.trim()
    ? data.translatedText
    : text;
}

export async function translateBatchLightweight(
  texts: string[],
  direction: TranslateDirection
): Promise<string[]> {
  if (!texts.length) return [];
  const res = await fetch('/api/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ texts, direction }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.success || !Array.isArray(data.translatedTexts)) {
    throw new Error(data?.error || 'ไม่สามารถแปลภาษาแบบชุดได้ในขณะนี้');
  }
  return data.translatedTexts;
}
