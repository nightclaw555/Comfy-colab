import { NextRequest, NextResponse } from 'next/server';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

interface VramSnapshot {
  name: string;
  usedMb: number;
  totalMb: number;
  freeMb: number;
}

type ServiceStatus = 'cleared' | 'idle' | 'offline' | 'error';

const NVIDIA_SMI_CANDIDATES = [
  'nvidia-smi',
  'C:\\Windows\\System32\\nvidia-smi.exe',
  'C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe',
];

async function readNvidiaVram(): Promise<VramSnapshot | null> {
  const args = [
    '--query-gpu=name,memory.used,memory.total,memory.free',
    '--format=csv,noheader,nounits',
  ];

  for (const bin of NVIDIA_SMI_CANDIDATES) {
    try {
      const { stdout } = await execFileAsync(bin, args, { timeout: 3000 });
      const firstLine = stdout.trim().split(/\r?\n/)[0];
      if (!firstLine) continue;
      const parts = firstLine.split(',').map((p) => p.trim());
      if (parts.length < 4) continue;
      const usedMb = Number(parts[1]);
      const totalMb = Number(parts[2]);
      const freeMb = Number(parts[3]);
      if (!Number.isFinite(usedMb) || !Number.isFinite(totalMb) || !Number.isFinite(freeMb)) {
        continue;
      }
      return {
        name: parts[0],
        usedMb,
        totalMb,
        freeMb,
      };
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function resolveLocalComfyUrl(comfyUrl?: unknown): string {
  if (typeof comfyUrl === 'string') {
    const trimmed = comfyUrl.trim();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/.*)?$/i.test(trimmed)) {
      return trimmed.replace(/\/+$/, '');
    }
  }
  return 'http://127.0.0.1:8188';
}

function resolveLocalOllamaUrl(ollamaUrl?: unknown): string {
  if (typeof ollamaUrl === 'string') {
    const trimmed = ollamaUrl.trim();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/.*)?$/i.test(trimmed)) {
      return trimmed.replace(/\/+$/, '').replace(/\/v1$/i, '');
    }
  }
  return 'http://127.0.0.1:11434';
}

export async function POST(req: NextRequest) {
  let body: { comfyUrl?: unknown; ollamaUrl?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const comfyTarget = resolveLocalComfyUrl(body?.comfyUrl);
  const ollamaTarget = resolveLocalOllamaUrl(body?.ollamaUrl);
  const before = await readNvidiaVram();

  // 1. Unload Local ComfyUI (FLUX / Qwen-Image 2.1 / VAE / Text Encoders)
  let comfyStatus: ServiceStatus = 'offline';
  try {
    const response = await fetch(`${comfyTarget}/free`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unload_models: true, free_memory: true }),
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });
    comfyStatus = response.ok ? 'cleared' : 'error';
  } catch {
    comfyStatus = 'offline';
  }

  // 2. Unload all models currently loaded in Local Ollama
  let ollamaStatus: ServiceStatus = 'offline';
  const unloadedOllamaModels: string[] = [];
  const failedOllamaModels: string[] = [];

  try {
    const psRes = await fetch(`${ollamaTarget}/api/ps`, {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });

    if (!psRes.ok) {
      ollamaStatus = 'error';
    } else {
      const psData = await psRes.json().catch(() => ({}));
      const models: string[] = Array.isArray(psData?.models)
        ? psData.models
            .map((m: any) => String(m?.name || m?.model || '').trim())
            .filter(Boolean)
        : [];

      if (models.length === 0) {
        ollamaStatus = 'idle';
      } else {
        for (const modelName of models) {
          let unloaded = false;
          try {
            const genRes = await fetch(`${ollamaTarget}/api/generate`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ model: modelName, prompt: '', keep_alive: 0 }),
              cache: 'no-store',
              signal: AbortSignal.timeout(10000),
            });
            if (genRes.ok) {
              unloaded = true;
            }
          } catch {
            // Fall through to /api/embed fallback
          }

          if (!unloaded) {
            try {
              const embedRes = await fetch(`${ollamaTarget}/api/embed`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ model: modelName, input: '', keep_alive: 0 }),
                cache: 'no-store',
                signal: AbortSignal.timeout(10000),
              });
              if (embedRes.ok) {
                unloaded = true;
              }
            } catch {
              // Keep unloaded = false
            }
          }

          if (unloaded) {
            unloadedOllamaModels.push(modelName);
          } else {
            failedOllamaModels.push(modelName);
          }
        }

        ollamaStatus = unloadedOllamaModels.length > 0 ? 'cleared' : 'error';
      }
    }
  } catch {
    ollamaStatus = 'offline';
  }

  await new Promise((r) => setTimeout(r, 800));
  const after = await readNvidiaVram();
  const freedMb =
    before && after ? Math.max(0, Math.round(before.usedMb - after.usedMb)) : null;

  const ok =
    comfyStatus === 'cleared' || ollamaStatus === 'cleared' || ollamaStatus === 'idle';

  const parts: string[] = [];
  if (comfyStatus === 'cleared') parts.push('ComfyUI ✓');
  else if (comfyStatus === 'offline') parts.push('ComfyUI ปิดอยู่');
  else parts.push('ComfyUI error');

  if (ollamaStatus === 'cleared') parts.push(`Ollama ✓ (${unloadedOllamaModels.join(', ')})`);
  else if (ollamaStatus === 'idle') parts.push('Ollama ไม่มีโมเดลค้าง');
  else if (ollamaStatus === 'offline') parts.push('Ollama ปิดอยู่');
  else parts.push('Ollama error');

  let message: string;
  if (!ok) {
    message = `ไม่สามารถเชื่อมต่อทั้ง Local ComfyUI (${comfyTarget}) และ Ollama (${ollamaTarget}) ได้ — อาจปิดอยู่ทั้งหมด`;
  } else {
    let vramSuffix = '';
    if (after) {
      const usedGb = (after.usedMb / 1024).toFixed(1);
      const totalGb = (after.totalMb / 1024).toFixed(0);
      const freedNote =
        freedMb !== null && freedMb >= 50
          ? ` (คืนมา ${(freedMb / 1024).toFixed(1)} GB)`
          : '';
      vramSuffix = ` — เหลือใช้ ${usedGb} / ${totalGb} GB${freedNote}`;
    }
    message = `ล้าง VRAM สำเร็จ [${parts.join(' | ')}]${vramSuffix}`;
  }

  return NextResponse.json({
    ok,
    comfyTarget,
    ollamaTarget,
    comfyStatus,
    ollamaStatus,
    unloadedOllamaModels,
    failedOllamaModels,
    before,
    after,
    freedMb,
    message,
  });
}
