import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const DEFAULT_LOCAL_MODEL = 'qwen-image-2.1-step90000-INT8-ConvRot-comfy.safetensors';

const isQwenModel = (m: { name?: string; category?: string; family_label?: string }) => {
  const cat = String(m.category || '').toLowerCase();
  const fam = String(m.family_label || '').toLowerCase();
  const name = String(m.name || '').toLowerCase();
  return (
    cat === 'qwen' ||
    fam.includes('qwen') ||
    name.includes('qwen') ||
    name.includes('rayqwen') ||
    name.includes('noct')
  );
};

const isMiniMaxH3ImageModel = (m: {
  name?: string;
  category?: string;
  engine?: string;
  family_label?: string;
}) => {
  const cat = String(m.category || '').toLowerCase();
  const eng = String(m.engine || '').toLowerCase();
  const fam = String(m.family_label || '').toLowerCase();
  const name = String(m.name || '').toLowerCase();
  return (
    cat === 'minimax' ||
    eng === 'tela' ||
    fam.includes('minimax-h3-image') ||
    (name.includes('minimax') &&
      (name.includes('h3-image') || name.includes('h3_image') || name.includes('h3image')))
  );
};

const isFluxNativeRefModel = (m: { name?: string; category?: string }) => {
  const cat = String(m.category || '').toLowerCase();
  const name = String(m.name || '').toLowerCase();
  return (
    cat === 'flux3' ||
    cat === 'klein' ||
    name.includes('flux3') ||
    name.includes('flux-3') ||
    name.includes('klein') ||
    name.includes('moody') ||
    name.includes('miracle')
  );
};

const modelPriority = (m: {
  name: string;
  supports_multi_ref: boolean;
  is_minimax_h3?: boolean;
  sort_order?: number;
}) => {
  const low = m.name.toLowerCase();
  if (low === DEFAULT_LOCAL_MODEL.toLowerCase()) return 0;
  if (low.includes('rayqwen')) return 1;
  if (m.is_minimax_h3 && low.includes('int8')) return 2;
  if (m.is_minimax_h3) return 3;
  if (m.supports_multi_ref) return 4;
  return 10 + Number(m.sort_order ?? 50);
};

export async function GET() {
  const fluxUrl = (process.env.FLUX_URL || 'http://127.0.0.1:8210').replace(/\/+$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);

  try {
    const res = await fetch(`${fluxUrl}/api/models/library`, {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const rawModels: any[] = Array.isArray(data?.models) ? data.models : [];
    const configMap: Record<string, { steps?: number; cfg?: number }> =
      data?.config && typeof data.config === 'object' ? data.config : {};

    const mapped = rawModels
      .filter((m) => m && typeof m === 'object' && m.name)
      .map((m) => {
        const name = String(m.name);
        const cfg = configMap[name] || {};
        const isMiniMaxH3 = isMiniMaxH3ImageModel(m);
        const supportsMultiRef =
          isQwenModel(m) || isMiniMaxH3 || isFluxNativeRefModel(m);
        return {
          name,
          display_name: String(m.display_name || name),
          category: String(m.category || 'other'),
          family_label: String(m.family_label || ''),
          companion_summary: String(m.companion_summary || ''),
          size_gb: typeof m.size_gb === 'number' ? m.size_gb : undefined,
          supports_multi_ref: supportsMultiRef,
          default_steps: typeof cfg.steps === 'number' ? cfg.steps : isMiniMaxH3 ? 6 : 8,
          default_cfg: typeof cfg.cfg === 'number' ? cfg.cfg : 1,
          _is_minimax_h3: isMiniMaxH3,
          _sort_order: typeof m.sort_order === 'number' ? m.sort_order : 50,
        };
      })
      .sort((a, b) => {
        const pa = modelPriority({
          name: a.name,
          supports_multi_ref: a.supports_multi_ref,
          is_minimax_h3: a._is_minimax_h3,
          sort_order: a._sort_order,
        });
        const pb = modelPriority({
          name: b.name,
          supports_multi_ref: b.supports_multi_ref,
          is_minimax_h3: b._is_minimax_h3,
          sort_order: b._sort_order,
        });
        if (pa !== pb) return pa - pb;
        return a.display_name.localeCompare(b.display_name);
      })
      .map(({ _sort_order, _is_minimax_h3, ...rest }) => rest);

    const defaultModel =
      mapped.find((m) => m.name === DEFAULT_LOCAL_MODEL)?.name ||
      mapped.find((m) => m.supports_multi_ref)?.name ||
      mapped[0]?.name ||
      DEFAULT_LOCAL_MODEL;

    return NextResponse.json({
      online: true,
      fluxUrl,
      default_model: defaultModel,
      models: mapped,
    });
  } catch {
    return NextResponse.json({
      online: false,
      fluxUrl,
      default_model: DEFAULT_LOCAL_MODEL,
      models: [],
    });
  } finally {
    clearTimeout(timer);
  }
}
