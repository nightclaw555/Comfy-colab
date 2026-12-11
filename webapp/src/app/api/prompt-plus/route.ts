import { NextRequest, NextResponse } from 'next/server';

export const maxDuration = 300;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      llmEndpoint,
      messages,
      model = 'qwen4-35b-a3b-uncensored',
      temperature = 0.7,
      top_p = 0.85,
      top_k,
      min_p,
      repeat_penalty,
      repeat_last_n,
      grammar,
      max_tokens = 1600,
      frequency_penalty,
      presence_penalty,
      reasoning_effort,
      apiKey,
    } = body || {};

    if (!llmEndpoint || typeof llmEndpoint !== 'string') {
      return NextResponse.json({ error: 'llmEndpoint is required' }, { status: 400 });
    }
    if (!Array.isArray(messages) || messages.length === 0) {
      return NextResponse.json({ error: 'messages array is required' }, { status: 400 });
    }

    const cleanBase = llmEndpoint
      .trim()
      .replace(/\/+$/, '')
      .replace(/\/v1\/chat\/completions$/i, '')
      .replace(/\/v1$/i, '');

    const isOpenRouter = cleanBase.includes('openrouter.ai');
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (apiKey) {
      headers['Authorization'] = `Bearer ${String(apiKey).trim()}`;
    }
    if (isOpenRouter) {
      headers['HTTP-Referer'] = 'https://comfy.ayaigaldie.site';
      headers['X-Title'] = 'ComfyUI Studio Prompt Plus';
    }

    const payload: Record<string, any> = {
      model,
      messages,
      temperature,
      top_p,
      max_tokens,
      stream: false,
    };
    if (typeof frequency_penalty === 'number') {
      payload.frequency_penalty = frequency_penalty;
    }
    if (typeof presence_penalty === 'number') {
      payload.presence_penalty = presence_penalty;
    }
    if (typeof top_k === 'number') {
      payload.top_k = top_k;
    }
    if (typeof min_p === 'number') {
      payload.min_p = min_p;
    }
    if (!isOpenRouter && typeof repeat_penalty === 'number') {
      payload.repeat_penalty = repeat_penalty;
    }
    if (!isOpenRouter && typeof repeat_last_n === 'number') {
      payload.repeat_last_n = repeat_last_n;
    }
    if (!isOpenRouter && typeof grammar === 'string' && grammar.trim()) {
      payload.grammar = grammar;
    }
    if (reasoning_effort && (!isOpenRouter || String(model).includes('thinking'))) {
      payload.reasoning_effort = reasoning_effort;
    }

    const upstream = await fetch(`${cleanBase}/v1/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      cache: 'no-store',
    });

    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const msg =
        data?.detail ||
        data?.error?.message ||
        data?.error ||
        `LLM upstream error (${upstream.status})`;
      return NextResponse.json({ success: false, error: msg }, { status: upstream.status });
    }

    const content = data?.choices?.[0]?.message?.content || '';
    return NextResponse.json({
      success: true,
      content,
      raw: data,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Prompt Plus proxy failed' },
      { status: 500 }
    );
  }
}
