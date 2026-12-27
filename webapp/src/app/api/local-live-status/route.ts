import { NextRequest, NextResponse } from 'next/server';
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type {
  GpuStats,
  LocalGenerationSnapshot,
  LocalLiveStatus,
  LocalLogBucket,
  LocalOllamaRunningModel,
  LocalPipelineJobSnapshot,
  LocalRamSnapshot,
} from '../../../types';

export const dynamic = 'force-dynamic';

const execFileAsync = promisify(execFile);

const NVIDIA_SMI_CANDIDATES = [
  'nvidia-smi',
  'C:\\Windows\\System32\\nvidia-smi.exe',
  'C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe',
];

const ERROR_KEYWORDS = [
  'Traceback (most recent call last):',
  'OutOfMemoryError',
  'CUDA out of memory',
  'FileNotFoundError',
  'KeyError:',
  'RuntimeError:',
  'AttributeError:',
  'Error occurred when executing',
  'Exception:',
  '[Spawn Error]',
  'FATAL',
];

interface CachedGpuEntry {
  at: number;
  gpu: GpuStats | null;
}

const globalCache = globalThis as unknown as {
  __localLiveGpuCache?: CachedGpuEntry;
  __novelJobs?: Map<
    string,
    {
      id: string;
      stage: string;
      project: string;
      status: 'running' | 'completed' | 'failed' | 'cancelled';
      exitCode: number | null;
      logs: string[];
      startedAt: number;
      finishedAt?: number;
    }
  >;
  __mvJobs?: Map<
    string,
    {
      id: string;
      stage: string;
      project: string;
      status: 'running' | 'completed' | 'failed' | 'cancelled';
      exitCode: number | null;
      logs: string[];
      startedAt: number;
      finishedAt?: number;
    }
  >;
};

function resolveLocalUrl(raw: string | null, fallback: string, stripV1 = false): string {
  if (raw) {
    const trimmed = raw.trim();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/.*)?$/i.test(trimmed)) {
      let clean = trimmed.replace(/\/+$/, '');
      if (stripV1) clean = clean.replace(/\/v1$/i, '');
      return clean;
    }
  }
  return fallback;
}

async function fetchJsonWithTimeout<T = any>(url: string, timeoutMs: number): Promise<T | null> {
  try {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function readNvidiaGpuFallback(): Promise<GpuStats | null> {
  const cached = globalCache.__localLiveGpuCache;
  if (cached && Date.now() - cached.at < 2000) {
    return cached.gpu;
  }

  const args = [
    '--query-gpu=name,memory.total,memory.used,memory.free,utilization.gpu,temperature.gpu',
    '--format=csv,noheader,nounits',
  ];

  let found: GpuStats | null = null;
  for (const bin of NVIDIA_SMI_CANDIDATES) {
    try {
      const { stdout } = await execFileAsync(bin, args, { timeout: 2200, windowsHide: true });
      const firstLine = stdout.trim().split(/\r?\n/)[0];
      if (!firstLine) continue;
      const parts = firstLine.split(',').map((p) => p.trim());
      if (parts.length < 6) continue;
      const total = Number(parts[1]);
      const used = Number(parts[2]);
      const free = Number(parts[3]);
      const util = Number(parts[4]);
      const temp = Number(parts[5]);
      if (!Number.isFinite(total)) continue;
      found = {
        name: parts[0],
        memory_total_mb: total,
        memory_used_mb: Number.isFinite(used) ? used : 0,
        memory_free_mb: Number.isFinite(free) ? free : Math.max(0, total - (Number.isFinite(used) ? used : 0)),
        utilization_gpu_pct: Number.isFinite(util) ? util : 0,
        temperature_c: Number.isFinite(temp) ? temp : 0,
      };
      break;
    } catch {
      // Try next candidate
    }
  }

  globalCache.__localLiveGpuCache = { at: Date.now(), gpu: found };
  return found;
}

function readLocalRamFallback(): LocalRamSnapshot {
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const totalGb = Number((totalBytes / 1024 ** 3).toFixed(2));
  const usedGb = Number((usedBytes / 1024 ** 3).toFixed(2));
  const freeGb = Number((freeBytes / 1024 ** 3).toFixed(2));
  const percent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0;
  return {
    total_gb: totalGb,
    used_gb: usedGb,
    free_gb: freeGb,
    percent,
  };
}

function readTailFromFiles(candidates: string[], maxLines: number): { lines: string[]; totalLines: number; source: string } {
  for (const filePath of candidates) {
    try {
      if (!filePath || !fs.existsSync(filePath)) continue;
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) continue;
      // Read up to last 256 KB to keep polling fast even on huge logs
      const maxReadBytes = 256 * 1024;
      const readSize = Math.min(stat.size, maxReadBytes);
      const fd = fs.openSync(filePath, 'r');
      try {
        const buffer = Buffer.alloc(readSize);
        fs.readSync(fd, buffer, 0, readSize, Math.max(0, stat.size - readSize));
        const text = buffer.toString('utf-8');
        const allLines = text.split(/\r?\n/);
        // Drop partial first line if we sliced mid-file
        if (stat.size > maxReadBytes && allLines.length > 1) {
          allLines.shift();
        }
        const cleaned = allLines.filter((l, idx) => !(idx === allLines.length - 1 && l === ''));
        return {
          lines: cleaned.slice(-maxLines),
          totalLines: cleaned.length,
          source: path.basename(filePath),
        };
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      // Ignore unreadable candidate
    }
  }
  return { lines: [], totalLines: 0, source: 'none' };
}

function detectErrorsInLines(lines: string[]): { hasError: boolean; recentErrors: string[] } {
  const recentErrors: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    for (const kw of ERROR_KEYWORDS) {
      if (line.includes(kw)) {
        const ctx = lines
          .slice(Math.max(0, i - 1), Math.min(lines.length, i + 6))
          .join('\n')
          .trim();
        if (ctx && !recentErrors.includes(ctx)) {
          recentErrors.push(ctx);
        }
        break;
      }
    }
  }
  return {
    hasError: recentErrors.length > 0,
    recentErrors: recentErrors.slice(-3),
  };
}

function buildLogBucket(rawLines: string[], totalLines: number, source: string): LocalLogBucket {
  const err = detectErrorsInLines(rawLines);
  return {
    lines: rawLines,
    totalLines,
    hasError: err.hasError,
    recentErrors: err.recentErrors,
    source,
  };
}

function normalizeFluxGpu(raw: any): GpuStats | null {
  if (!raw || typeof raw !== 'object') return null;
  const total = Number(raw.total_vram ?? raw.memory_total_mb ?? 0);
  const used = Number(raw.used_vram ?? raw.memory_used_mb ?? 0);
  const free = Number(raw.free_vram ?? raw.memory_free_mb ?? Math.max(0, total - used));
  const util = Number(raw.utilization ?? raw.utilization_gpu_pct ?? 0);
  const temp = Number(raw.temperature ?? raw.temperature_c ?? 0);
  const name = String(raw.name || '').trim();
  if (!name && total <= 0) return null;
  return {
    name: name || 'Local NVIDIA GPU',
    memory_total_mb: Number.isFinite(total) ? total : 0,
    memory_used_mb: Number.isFinite(used) ? used : 0,
    memory_free_mb: Number.isFinite(free) ? free : 0,
    utilization_gpu_pct: Number.isFinite(util) ? util : 0,
    temperature_c: Number.isFinite(temp) ? temp : 0,
  };
}

function normalizeGeneration(raw: any): LocalGenerationSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const status = String(raw.status || 'idle') as LocalGenerationSnapshot['status'];
  return {
    status,
    engine: String(raw.engine || 'comfyui'),
    progress: Number.isFinite(Number(raw.progress)) ? Number(raw.progress) : 0,
    current_node: String(raw.current_node || ''),
    node_type: String(raw.node_type || ''),
    step: Number.isFinite(Number(raw.step)) ? Number(raw.step) : 0,
    max_steps: Number.isFinite(Number(raw.max_steps)) ? Number(raw.max_steps) : 0,
    elapsed_seconds: Number.isFinite(Number(raw.elapsed_seconds)) ? Number(raw.elapsed_seconds) : 0,
    estimated_remaining_seconds:
      raw.estimated_remaining_seconds !== undefined && raw.estimated_remaining_seconds !== null
        ? Number(raw.estimated_remaining_seconds)
        : null,
    error_msg: raw.error_msg ? String(raw.error_msg) : null,
    result_images: Array.isArray(raw.result_images) ? raw.result_images.map(String) : [],
  };
}

function collectPipelineJobs(includeLogs: boolean, maxLines: number): LocalPipelineJobSnapshot[] {
  const combined: LocalPipelineJobSnapshot[] = [];

  const novelMap = globalCache.__novelJobs;
  if (novelMap instanceof Map) {
    for (const job of Array.from(novelMap.values())) {
      const logsArr = Array.isArray(job.logs) ? job.logs : [];
      combined.push({
        kind: 'novel',
        id: job.id,
        stage: job.stage,
        project: job.project,
        status: job.status,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        exitCode: job.exitCode,
        logCount: logsArr.length,
        latestLine: logsArr.length > 0 ? logsArr[logsArr.length - 1] : undefined,
        logs: includeLogs ? logsArr.slice(-maxLines) : undefined,
      });
    }
  }

  const mvMap = globalCache.__mvJobs;
  if (mvMap instanceof Map) {
    for (const job of Array.from(mvMap.values())) {
      const logsArr = Array.isArray(job.logs) ? job.logs : [];
      combined.push({
        kind: 'mv',
        id: job.id,
        stage: job.stage,
        project: job.project,
        status: job.status,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        exitCode: job.exitCode,
        logCount: logsArr.length,
        latestLine: logsArr.length > 0 ? logsArr[logsArr.length - 1] : undefined,
        logs: includeLogs ? logsArr.slice(-maxLines) : undefined,
      });
    }
  }

  // Running jobs first, then newest startedAt
  return combined
    .sort((a, b) => {
      if (a.status === 'running' && b.status !== 'running') return -1;
      if (b.status === 'running' && a.status !== 'running') return 1;
      return b.startedAt - a.startedAt;
    })
    .slice(0, 6);
}

export async function GET(req: NextRequest) {
  if (process.env.VERCEL === '1') {
    const cloudResp: LocalLiveStatus = {
      available: false,
      timestamp: Date.now(),
      reason: 'cloud_deployment',
      gpu: null,
      ram: null,
      services: {
        fluxHub: { online: false, url: 'http://127.0.0.1:8210' },
        comfyui: { online: false, portActive: false, queueRunning: 0, queuePending: 0 },
        tela: { online: false, installed: false },
        ollama: { online: false, url: 'http://127.0.0.1:11434', runningModels: [] },
      },
      generation: null,
      pipelineJobs: [],
      isBusy: false,
      activeSummary: 'Cloud mode (Local PC unavailable)',
    };
    return NextResponse.json(cloudResp);
  }

  const { searchParams } = new URL(req.url);
  const includeLogs = searchParams.get('includeLogs') !== '0';
  const requestedLines = Number(searchParams.get('lines') || '160');
  const maxLines = Math.max(20, Math.min(400, Number.isFinite(requestedLines) ? requestedLines : 160));

  const fluxUrl = resolveLocalUrl(process.env.FLUX_URL || null, 'http://127.0.0.1:8210');
  const comfyUrl = resolveLocalUrl(searchParams.get('comfyUrl'), 'http://127.0.0.1:8188');
  const ollamaUrl = resolveLocalUrl(searchParams.get('ollamaUrl'), 'http://127.0.0.1:11434', true);

  // Stage 1: Probe fast local hubs in parallel (FLUX Hub, Ollama, logs)
  const [
    fluxStatusRes,
    fluxGenRes,
    ollamaPsRes,
    fluxComfyLogsRes,
    fluxTelaLogsRes,
  ] = await Promise.all([
    fetchJsonWithTimeout<any>(`${fluxUrl}/api/status`, 1800),
    fetchJsonWithTimeout<any>(`${fluxUrl}/api/generate/status`, 1800),
    fetchJsonWithTimeout<any>(`${ollamaUrl}/api/ps`, 1200),
    includeLogs ? fetchJsonWithTimeout<any>(`${fluxUrl}/api/comfyui/logs`, 2000) : Promise.resolve(null),
    includeLogs ? fetchJsonWithTimeout<any>(`${fluxUrl}/api/tela/logs`, 2000) : Promise.resolve(null),
  ]);

  const fluxHubOnline = Boolean(fluxStatusRes);
  const fluxSaysComfyDown =
    fluxHubOnline && fluxStatusRes?.comfyui && fluxStatusRes.comfyui.port_active === false;

  // Stage 2: Only hit ComfyUI :8188/queue if ComfyUI may be running, and direct Tela only if FLUX Hub is offline
  const [comfyQueueRes, directTelaHealth] = await Promise.all([
    fluxSaysComfyDown ? Promise.resolve(null) : fetchJsonWithTimeout<any>(`${comfyUrl}/queue`, 1000),
    !fluxHubOnline ? fetchJsonWithTimeout<any>('http://127.0.0.1:8765/health', 900) : Promise.resolve(null),
  ]);

  // GPU & RAM: prefer FLUX Hub snapshot, fallback to nvidia-smi + Node os module
  let gpu: GpuStats | null = normalizeFluxGpu(fluxStatusRes?.gpu);
  if (!gpu) {
    gpu = await readNvidiaGpuFallback();
  }

  const ram: LocalRamSnapshot =
    fluxStatusRes?.ram && typeof fluxStatusRes.ram === 'object'
      ? {
          total_gb: Number(fluxStatusRes.ram.total_gb ?? 0),
          used_gb: Number(fluxStatusRes.ram.used_gb ?? 0),
          free_gb: Number(fluxStatusRes.ram.free_gb ?? 0),
          percent: Number(fluxStatusRes.ram.percent ?? 0),
        }
      : readLocalRamFallback();

  // ComfyUI queue & status
  const queueRunning = Array.isArray(comfyQueueRes?.queue_running) ? comfyQueueRes.queue_running.length : 0;
  const queuePending = Array.isArray(comfyQueueRes?.queue_pending) ? comfyQueueRes.queue_pending.length : 0;
  const comfyPortActive = Boolean(comfyQueueRes) || Boolean(fluxStatusRes?.comfyui?.port_active);

  // Tela status
  const telaInfo = fluxStatusRes?.tela;
  const telaPortActive = Boolean(telaInfo?.port_active) || Boolean(directTelaHealth);
  const telaInstalled = Boolean(telaInfo?.installed) || Boolean(directTelaHealth);
  const telaActiveProfile = Array.isArray(telaInfo?.active_profile)
    ? telaInfo.active_profile
        .filter((v: unknown): v is string => typeof v === 'string' && v.trim().length > 0)
        .join(' · ') || null
    : typeof telaInfo?.active_profile === 'string' && telaInfo.active_profile.trim()
    ? telaInfo.active_profile.trim()
    : null;

  // Ollama running models (currently loaded in VRAM/RAM)
  const ollamaOnline = Boolean(ollamaPsRes);
  const runningModels: LocalOllamaRunningModel[] = Array.isArray(ollamaPsRes?.models)
    ? ollamaPsRes.models
        .map((m: any) => ({
          name: String(m?.name || m?.model || '').trim(),
          size_gb: Number(((Number(m?.size || 0)) / 1024 ** 3).toFixed(2)),
          vram_gb: Number(((Number(m?.size_vram || 0)) / 1024 ** 3).toFixed(2)),
          context_length: m?.context_length ? Number(m.context_length) : undefined,
          expires_at: m?.expires_at ? String(m.expires_at) : undefined,
        }))
        .filter((m: LocalOllamaRunningModel) => Boolean(m.name))
    : [];

  let generation = normalizeGeneration(fluxGenRes);
  const fluxGenActive =
    Boolean(generation) &&
    ['queueing', 'executing', 'cancelling'].includes(generation?.status || '');
  const localTelaReportsBusy =
    Number(telaInfo?.health?.jobs_in_progress || 0) > 0 ||
    Number(directTelaHealth?.jobs_in_progress || 0) > 0;
  if (!fluxGenActive && localTelaReportsBusy) {
    const telaVideosRes = await fetchJsonWithTimeout<any>('http://127.0.0.1:8765/v1/videos', 1000);
    const activeItems = Array.isArray(telaVideosRes?.data)
      ? telaVideosRes.data.filter((it: any) =>
          ['in_progress', 'queued', 'running'].includes(String(it?.status || '').toLowerCase())
        )
      : [];
    if (activeItems.length > 0) {
      const job = activeItems[0];
      const pct = Number.isFinite(Number(job?.progress)) ? Number(job.progress) : 0;
      const elapsed = Number.isFinite(Number(job?.elapsed_s)) ? Number(job.elapsed_s) : 0;
      const sizePart = job?.size ? String(job.size) : '';
      const framePart = job?.frames ? `${job.frames}f` : '';
      const metaPart = [sizePart, framePart].filter(Boolean).join(' · ');
      generation = {
        status: 'executing',
        engine: 'tela',
        progress: pct,
        current_node: metaPart
          ? `Tela Direct (${metaPart}) ${String(job?.status || 'in_progress')}`
          : `Tela Direct ${String(job?.status || 'in_progress')}`,
        node_type: 'TelaDirect',
        step: 0,
        max_steps: 0,
        elapsed_seconds: elapsed,
        estimated_remaining_seconds: null,
        error_msg: null,
        result_images: [],
      };
    }
  }
  const pipelineJobs = collectPipelineJobs(includeLogs, maxLines);
  const activePipelineJob = pipelineJobs.find((j) => j.status === 'running') || pipelineJobs[0] || null;

  const isGenActive =
    Boolean(generation) &&
    ['queueing', 'executing', 'cancelling'].includes(generation?.status || '');
  const isPipelineRunning = pipelineJobs.some((j) => j.status === 'running');
  const isComfyQueueBusy = queueRunning > 0 || queuePending > 0;
  const isBusy = isGenActive || isPipelineRunning || isComfyQueueBusy;

  // Build concise human-readable active summary
  let activeSummary = 'Local Idle';
  if (isGenActive && generation) {
    const engLabel = generation.engine === 'tela' ? 'Tela' : 'ComfyUI';
    const pct = Math.round(generation.progress || 0);
    const stepPart =
      generation.max_steps > 0 && generation.step > 0
        ? ` (${generation.step}/${generation.max_steps})`
        : '';
    const cleanedNode = (generation.current_node || '')
      .replace(new RegExp(`^${engLabel}\\s+`, 'i'), '')
      .trim();
    const nodePart = cleanedNode ? ` • ${cleanedNode}` : '';
    activeSummary = `${engLabel} ${pct}%${stepPart}${nodePart}`;
  } else if (isPipelineRunning && activePipelineJob) {
    const prefix = activePipelineJob.kind === 'novel' ? 'Novel' : 'MV';
    activeSummary = `${prefix} [${activePipelineJob.stage}] กำลังทำงาน`;
  } else if (isComfyQueueBusy) {
    activeSummary = `ComfyUI กำลังรัน (${queueRunning} running, ${queuePending} pending)`;
  } else if (runningModels.length > 0) {
    const first = runningModels[0];
    activeSummary = `Ollama: ${first.name} (${first.vram_gb.toFixed(1)} GB VRAM)`;
  } else if (fluxHubOnline || comfyPortActive || telaPortActive || ollamaOnline) {
    activeSummary = 'Local PC พร้อมใช้งาน';
  } else if (gpu) {
    activeSummary = `Local GPU Standby (${gpu.name.replace(/^NVIDIA\s+GeForce\s+/i, '')})`;
  }

  let logsPayload: LocalLiveStatus['logs'] = undefined;
  if (includeLogs) {
    // 1. ComfyUI logs (FLUX Hub API first, fallback to direct file tail)
    let comfyLines: string[] = [];
    let comfyTotal = 0;
    let comfySource = 'FLUX Hub :8210';
    if (Array.isArray(fluxComfyLogsRes?.logs)) {
      const all = fluxComfyLogsRes.logs.map(String);
      comfyTotal = all.length;
      comfyLines = all.slice(-maxLines);
    } else if (typeof fluxComfyLogsRes?.logs === 'string') {
      const all = fluxComfyLogsRes.logs.split(/\r?\n/);
      comfyTotal = all.length;
      comfyLines = all.slice(-maxLines);
    } else {
      const repoRoot = path.resolve(process.cwd(), '..');
      const fallback = readTailFromFiles(
        [
          'C:\\Users\\Administrator\\comfyui-flux2-dashboard\\outputs\\comfyui.log',
          path.join(repoRoot, 'comfyui.log'),
          'C:\\ComfyUI_windows_portable\\ComfyUI\\comfyui.log',
          'D:\\ComfyUI_windows_portable\\ComfyUI\\comfyui.log',
        ],
        maxLines
      );
      comfyLines = fallback.lines;
      comfyTotal = fallback.totalLines;
      comfySource = fallback.source !== 'none' ? `File: ${fallback.source}` : 'offline';
    }

    // 2. Tela logs (FLUX Hub API first, fallback to G:\Tela\logs\tela_serve.log)
    let telaLines: string[] = [];
    let telaTotal = 0;
    let telaSource = 'FLUX Hub :8210';
    if (Array.isArray(fluxTelaLogsRes?.logs)) {
      const all = fluxTelaLogsRes.logs.map(String);
      telaTotal = all.length;
      telaLines = all.slice(-maxLines);
    } else if (typeof fluxTelaLogsRes?.logs === 'string') {
      const all = fluxTelaLogsRes.logs.split(/\r?\n/);
      telaTotal = all.length;
      telaLines = all.slice(-maxLines);
    } else {
      const fallback = readTailFromFiles(['G:\\Tela\\logs\\tela_serve.log'], maxLines);
      telaLines = fallback.lines;
      telaTotal = fallback.totalLines;
      telaSource = fallback.source !== 'none' ? `File: ${fallback.source}` : 'offline';
    }

    // 3. Pipeline (Novel / MV) logs
    const pipeLines = activePipelineJob?.logs || [];
    const pipeLabel = activePipelineJob
      ? `${activePipelineJob.kind === 'novel' ? 'Novel' : 'MV'} [${activePipelineJob.stage}] (${activePipelineJob.project})`
      : 'ไม่มีงาน Pipeline ที่รันล่าสุด';

    logsPayload = {
      comfyui: buildLogBucket(comfyLines, comfyTotal, comfySource),
      tela: buildLogBucket(telaLines, telaTotal, telaSource),
      pipeline: {
        ...buildLogBucket(pipeLines, activePipelineJob?.logCount || pipeLines.length, activePipelineJob ? `${activePipelineJob.kind}:${activePipelineJob.status}` : 'idle'),
        label: pipeLabel,
      },
    };
  }

  const payload: LocalLiveStatus = {
    available: true,
    timestamp: Date.now(),
    gpu,
    ram,
    services: {
      fluxHub: { online: fluxHubOnline, url: fluxUrl },
      comfyui: {
        online: comfyPortActive,
        portActive: comfyPortActive,
        queueRunning,
        queuePending,
      },
      tela: {
        online: telaPortActive,
        installed: telaInstalled,
        activeProfile: telaActiveProfile,
        port: Number(telaInfo?.port || 8765),
      },
      ollama: {
        online: ollamaOnline,
        url: ollamaUrl,
        runningModels,
      },
    },
    generation,
    pipelineJobs,
    isBusy,
    activeSummary,
    logs: logsPayload,
  };

  return NextResponse.json(payload);
}
