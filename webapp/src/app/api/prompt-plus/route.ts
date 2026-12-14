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
    const isOllama = cleanBase.includes(':11434') || cleanBase.toLowerCase().includes('ollama');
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
    if (!isOllama && typeof top_k === 'number') {
      payload.top_k = top_k;
    }
    if (!isOllama && typeof min_p === 'number') {
      payload.min_p = min_p;
    }
    if (!isOpenRouter && !isOllama && typeof repeat_penalty === 'number') {
      payload.repeat_penalty = repeat_penalty;
    }
    if (!isOpenRouter && !isOllama && typeof repeat_last_n === 'number') {
      payload.repeat_last_n = repeat_last_n;
    }
    if (!isOpenRouter && !isOllama && typeof grammar === 'string' && grammar.trim()) {
      payload.grammar = grammar;
    }
    if (reasoning_effort && !isOllama && (!isOpenRouter || String(model).includes('thinking'))) {
      payload.reasoning_effort = reasoning_effort;
    }

    if (isOllama) {
      const ollamaMessages = messages.map((msg: any) => {
        const role = msg?.role || 'user';
        const c = msg?.content;
        if (Array.isArray(c)) {
          const texts: string[] = [];
          const images: string[] = [];
          for (const part of c) {
            if (part?.type === 'text' && typeof part.text === 'string') {
              texts.push(part.text);
            } else if (part?.type === 'image_url' && typeof part?.image_url?.url === 'string') {
              const u = part.image_url.url;
              images.push(u.includes(',') ? u.split(',', 2)[1] : u);
            }
          }
          const out: Record<string, any> = { role, content: texts.join('\n') };
          if (images.length > 0) out.images = images;
          return out;
        }
        return { role, content: String(c ?? '') };
      });

      const numPredict = Math.max(256, Number(max_tokens) || 1600);
      const numCtx = Math.max(16384, Math.min(32768, numPredict + 6144));
      const enableThink = Boolean(reasoning_effort && reasoning_effort !== 'off');

      const ollamaPayload: Record<string, any> = {
        model,
        messages: ollamaMessages,
        stream: false,
        think: enableThink,
        options: {
          num_ctx: numCtx,
          num_predict: numPredict,
          temperature,
          top_p,
        },
      };

      const upstream = await fetch(`${cleanBase}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(ollamaPayload),
        cache: 'no-store',
      });

      const data = await upstream.json().catch(() => ({}));
      if (!upstream.ok) {
        const msg = data?.error || `Ollama upstream error (${upstream.status})`;
        return NextResponse.json({ success: false, error: msg }, { status: upstream.status });
      }

      const content = data?.message?.content || '';
      return NextResponse.json({
        success: true,
        content,
        raw: data,
      });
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
