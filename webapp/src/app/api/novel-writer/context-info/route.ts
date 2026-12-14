import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

function normalizeBase(url: string): string {
  return (url || '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/v1\/chat\/completions$/i, '')
    .replace(/\/v1$/i, '');
}

async function fetchJsonWithTimeout(url: string, headers: Record<string, string>, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function estimateContextByProfileOrModel(llmProfile?: string, model?: string, isOpenRouter?: boolean): number {
  const prof = (llmProfile || '').toLowerCase();
  const m = (model || '').toLowerCase();

  if (isOpenRouter) {
    if (m.includes('qwen4') || m.includes('qwen3') || m.includes('hermes-4')) return 32768;
    if (m.includes('skyfall') || m.includes('cydonia') || m.includes('dolphin')) return 16384;
    if (m.includes('mythomax')) return 4096;
    return 16384;
  }

  // Colab Qwen4 defaults from Colab_Qwen4_Prompt_Plus_Server.ipynb:
  // A100/G4 >= 36GB VRAM -> max(CTX_SIZE, 16384), L4/T4/CPU -> 8192
  if (prof.includes('a100') || prof.includes('g4') || prof.includes('full gpu') || prof.includes('80gb') || prof.includes('40gb')) {
    return 16384;
  }
  return 8192;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const llmEndpoint = String(body?.llmEndpoint || '');
    const llmModel = String(body?.llmModel || '');
    const llmProfile = String(body?.llmProfile || '');
    const apiKey = String(body?.apiKey || '').trim();

    const base = normalizeBase(llmEndpoint);
    const isOpenRouter = base.includes('openrouter.ai');
    const isOllama = base.includes(':11434') || base.toLowerCase().includes('ollama');

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    let detectedCtx: number | null = null;
    let detectedModel: string | null = llmModel || null;
    let detectedFrom: string | null = null;

    if (base && isOllama) {
      // Ollama /api/show returns model_info with *.context_length or parameters with num_ctx
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4000);
        const showRes = await fetch(`${base}/api/show`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ name: llmModel || 'gemma4:12b' }),
          signal: controller.signal,
          cache: 'no-store',
        });
        clearTimeout(timer);
        if (showRes.ok) {
          const showData = await showRes.json().catch(() => null);
          const paramsStr = String(showData?.parameters || '');
          const numCtxMatch = paramsStr.match(/num_ctx\s+(\d+)/i);
          if (numCtxMatch) {
            detectedCtx = Math.round(Number(numCtxMatch[1]));
            detectedFrom = 'ollama num_ctx';
          } else if (showData?.model_info && typeof showData.model_info === 'object') {
            for (const [k, v] of Object.entries(showData.model_info)) {
              if (k.endsWith('.context_length') && typeof v === 'number' && v >= 1024) {
                // Ollama defaults runtime context to 8192-32768 depending on VRAM; cap conservatively for local GPU
                detectedCtx = Math.min(32768, Math.round(v));
                detectedFrom = 'ollama /api/show';
                break;
              }
            }
          }
        }
      } catch {
        // Fallback to estimate
      }
    } else if (base && !isOpenRouter) {
      // 1. llama.cpp server /props -> default_generation_settings.n_ctx
      const props = await fetchJsonWithTimeout(`${base}/props`, headers);
      if (props) {
        const nCtx =
          Number(props?.default_generation_settings?.n_ctx) ||
          Number(props?.n_ctx) ||
          Number(props?.total_slots && props?.default_generation_settings?.n_ctx);
        if (Number.isFinite(nCtx) && nCtx >= 1024) {
          detectedCtx = Math.round(nCtx);
          detectedFrom = 'llama-server /props';
        }
        if (typeof props?.model_alias === 'string' && props.model_alias) {
          detectedModel = props.model_alias;
        }
      }

      // 2. llama.cpp server /slots -> [0].n_ctx
      if (!detectedCtx) {
        const slots = await fetchJsonWithTimeout(`${base}/slots`, headers);
        if (Array.isArray(slots) && slots.length > 0) {
          const slotCtx = Number(slots[0]?.n_ctx);
          if (Number.isFinite(slotCtx) && slotCtx >= 1024) {
            detectedCtx = Math.round(slotCtx);
            detectedFrom = 'llama-server /slots';
          }
        }
      }

      // 3. OpenAI-compatible /v1/models (some servers expose max_model_len / meta.n_ctx_train)
      if (!detectedCtx) {
        const models = await fetchJsonWithTimeout(`${base}/v1/models`, headers);
        const first = Array.isArray(models?.data) ? models.data[0] : null;
        if (first) {
          if (first.id) detectedModel = String(first.id);
          const modelCtx =
            Number(first.max_model_len) ||
            Number(first.context_length) ||
            Number(first?.meta?.n_ctx);
          if (Number.isFinite(modelCtx) && modelCtx >= 1024) {
            detectedCtx = Math.round(modelCtx);
            detectedFrom = '/v1/models';
          }
        }
      }
    } else if (isOpenRouter && llmModel) {
      // OpenRouter public models list contains context_length
      const models = await fetchJsonWithTimeout('https://openrouter.ai/api/v1/models', headers, 4500);
      if (Array.isArray(models?.data)) {
        const match = models.data.find(
          (m: any) => String(m?.id || '').toLowerCase() === llmModel.toLowerCase()
        );
        const cl = Number(match?.context_length);
        if (Number.isFinite(cl) && cl >= 2048) {
          // Cap auto-selected chapter context to 32768 so single chapter stays manageable & coherent
          detectedCtx = Math.min(32768, Math.round(cl));
          detectedFrom = `OpenRouter (${cl.toLocaleString()} native, capped safe <=32k)`;
        }
      }
    }

    if (detectedCtx) {
      return NextResponse.json({
        ok: true,
        contextLimit: detectedCtx,
        source: 'auto_detected',
        detectedFrom,
        model: detectedModel,
      });
    }

    const fallbackCtx = estimateContextByProfileOrModel(llmProfile, llmModel, isOpenRouter);
    return NextResponse.json({
      ok: true,
      contextLimit: fallbackCtx,
      source: 'profile_estimate',
      detectedFrom: llmProfile || (isOpenRouter ? 'OpenRouter estimate' : 'Colab Qwen4 default (8192)'),
      model: detectedModel,
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        ok: false,
        contextLimit: 8192,
        source: 'profile_estimate',
        error: err?.message || 'Context detection fallback to 8192',
      },
      { status: 200 }
    );
  }
}
