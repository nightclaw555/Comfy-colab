import { NextRequest, NextResponse } from 'next/server';
import { spawn, ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import { getRepoRoot, resolveProjectDir, resolvePythonExe, sanitizeSlug } from '../../../../lib/novelServer';

export const dynamic = 'force-dynamic';

interface NovelJob {
  id: string;
  stage: string;
  project: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  exitCode: number | null;
  logs: string[];
  startedAt: number;
  finishedAt?: number;
  proc?: ChildProcess;
}

const globalForNovel = globalThis as unknown as { __novelJobs?: Map<string, NovelJob> };
const jobs: Map<string, NovelJob> = globalForNovel.__novelJobs || new Map<string, NovelJob>();
globalForNovel.__novelJobs = jobs;

const VALID_STAGES = new Set(['parse', 'analyze', 'storyboard', 'gen-refs', 'vision-sync', 'gen-panels', 'vision-qa']);

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const stage = String(body.stage || '');
    const project = sanitizeSlug(body.project || '');

    if (!VALID_STAGES.has(stage)) {
      return NextResponse.json({ error: `Invalid stage: ${stage}` }, { status: 400 });
    }
    if (!project) {
      return NextResponse.json({ error: 'Project slug is required' }, { status: 400 });
    }

    const pdir = resolveProjectDir(project);
    if (!pdir || !fs.existsSync(pdir)) {
      return NextResponse.json({ error: `Project "${project}" not found` }, { status: 404 });
    }

    const repoRoot = getRepoRoot();
    const scriptPath = path.join(repoRoot, 'scripts', 'novel_director.py');
    const args: string[] = ['-u', scriptPath, '--stage', stage, '--project', project];

    if (body.llmUrl) args.push('--llm-url', String(body.llmUrl));
    if (body.llmModel) args.push('--llm-model', String(body.llmModel));
    if (body.llmApiKey) args.push('--llm-api-key', String(body.llmApiKey));
    if (body.directorPersonaId) args.push('--director-persona-id', String(body.directorPersonaId));
    if (body.llmTemperature !== undefined && body.llmTemperature !== null && body.llmTemperature !== '') {
      args.push('--llm-temperature', String(body.llmTemperature));
    }
    if (body.cinemaStyleId) args.push('--cinema-style-id', String(body.cinemaStyleId));
    if (body.artisticShotRatio !== undefined && body.artisticShotRatio !== null && body.artisticShotRatio !== '') {
      args.push('--artistic-shot-ratio', String(body.artisticShotRatio));
    }
    if (body.comfyUrl) args.push('--comfy-url', String(body.comfyUrl));
    if (body.sidecarUrl) args.push('--sidecar-url', String(body.sidecarUrl));
    if (body.visualStyle) args.push('--visual-style', String(body.visualStyle));
    if (body.mangaSubStyle) args.push('--manga-sub-style', String(body.mangaSubStyle));
    if (body.intensity) args.push('--intensity', String(body.intensity));
    if (body.aspectRatio) args.push('--aspect-ratio', String(body.aspectRatio));
    if (body.imageEngine) args.push('--image-engine', String(body.imageEngine));
    if (body.localModel) args.push('--local-model', String(body.localModel));
    if (body.chapter !== undefined && body.chapter !== null && body.chapter !== '') {
      args.push('--chapter', String(body.chapter));
    }
    if (body.shotsPerChapter) args.push('--shots-per-chapter', String(body.shotsPerChapter));
    if (body.shotId !== undefined && body.shotId !== null && body.shotId !== '') {
      args.push('--shot-id', String(body.shotId));
    }
    if (body.charId) args.push('--char-id', String(body.charId));
    if (body.locationId) args.push('--location-id', String(body.locationId));
    if (body.includeLocations) args.push('--include-locations');
    if (body.includeAngleHeads) args.push('--include-angle-heads');
    if (body.keepHeadRef) args.push('--keep-head-ref');
    if (body.outfitsOnly) args.push('--outfits-only');
    if (body.useLocationRef) args.push('--use-location-ref');
    if (body.twoPassLocationReangle) args.push('--two-pass-location-reangle');
    if (body.maxPanels) args.push('--max-panels', String(body.maxPanels));
    if (body.force) args.push('--force');
    if (body.autoDisconnect) args.push('--auto-disconnect');

    const pythonExe = resolvePythonExe();
    const jobId = `novel_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const safeArgsLog = args.map((a, i) => (args[i - 1] === '--llm-api-key' ? '***' : a)).join(' ');
    const job: NovelJob = {
      id: jobId,
      stage,
      project,
      status: 'running',
      exitCode: null,
      logs: [`$ ${pythonExe} ${safeArgsLog}`],
      startedAt: Date.now(),
    };

    const proc = spawn(pythonExe, args, {
      cwd: repoRoot,
      env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' },
    });
    job.proc = proc;

    const pushLines = (chunk: Buffer) => {
      const lines = chunk.toString('utf-8').split(/\r?\n/).filter((l) => l.length > 0);
      for (const l of lines) {
        job.logs.push(l);
        if (job.logs.length > 400) job.logs.shift();
      }
    };
    proc.stdout.on('data', pushLines);
    proc.stderr.on('data', pushLines);

    proc.on('close', (code) => {
      if (job.status === 'running') {
        job.status = code === 0 ? 'completed' : 'failed';
      }
      job.exitCode = code;
      job.finishedAt = Date.now();
      delete job.proc;
    });

    proc.on('error', (err) => {
      job.logs.push(`[Spawn Error] ${err.message}`);
      job.status = 'failed';
      job.exitCode = -1;
      job.finishedAt = Date.now();
      delete job.proc;
    });

    jobs.set(jobId, job);
    return NextResponse.json({ jobId, status: job.status });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to start job' }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const jobId = searchParams.get('jobId') || '';
  if (!jobId) {
    const recent = Array.from(jobs.values())
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, 10)
      .map(({ proc: _p, ...rest }) => rest);
    return NextResponse.json({ jobs: recent });
  }

  const job = jobs.get(jobId);
  if (!job) {
    return NextResponse.json({ error: 'Job not found' }, { status: 404 });
  }
  const { proc: _p, ...safeJob } = job;
  return NextResponse.json(safeJob);
}

export async function DELETE(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const jobId = searchParams.get('jobId') || '';
  const job = jobs.get(jobId);
  if (!job) {
    return NextResponse.json({ error: 'Job not found' }, { status: 404 });
  }
  if (job.proc && job.status === 'running') {
    job.status = 'cancelled';
    job.logs.push('[Cancelled by user]');
    job.proc.kill('SIGTERM');
  }
  return NextResponse.json({ ok: true, status: job.status });
}
