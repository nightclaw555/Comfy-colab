import { NextRequest, NextResponse } from 'next/server';
import { spawn, ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';

export const dynamic = 'force-dynamic';

interface MvJob {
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

const globalForMv = globalThis as unknown as { __mvJobs?: Map<string, MvJob> };
const jobs: Map<string, MvJob> = globalForMv.__mvJobs || new Map<string, MvJob>();
globalForMv.__mvJobs = jobs;

function resolvePythonExe(): string {
  const candidates = [
    path.resolve(process.cwd(), '..', '..', 'comfyui-flux2-dashboard', '.venv', 'Scripts', 'python.exe'),
    'C:\\Users\\Administrator\\comfyui-flux2-dashboard\\.venv\\Scripts\\python.exe',
    'python',
  ];
  for (const c of candidates) {
    if (c === 'python' || fs.existsSync(c)) return c;
  }
  return 'python';
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const stage = String(body.stage || '');
    const project = String(body.project || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const audioInput = String(body.audio || '').trim();

    if (!['pitch', 'prepare', 'keyframes', 'render', 'assemble'].includes(stage)) {
      return NextResponse.json({ error: `Invalid stage: ${stage}` }, { status: 400 });
    }

    const repoRoot = path.resolve(process.cwd(), '..');
    const scriptPath = path.join(repoRoot, 'scripts', 'mv_director.py');
    const projectDir = project ? path.join(repoRoot, 'outputs', 'mv_projects', project) : '';
    const existingM4a = projectDir ? path.join(projectDir, 'source_song.m4a') : '';
    const effectiveAudio = audioInput || (existingM4a && fs.existsSync(existingM4a) ? existingM4a : '');

    if (!effectiveAudio) {
      return NextResponse.json({ error: 'กรุณาใส่ลิงก์เพลง Flow Music หรือไฟล์เสียงก่อนเริ่มทำงาน' }, { status: 400 });
    }

    const args: string[] = ['-u', scriptPath, '--stage', stage, '--audio', effectiveAudio];
    if (project) args.push('--project', project);

    if (body.lyrics && String(body.lyrics).trim() && projectDir) {
      fs.mkdirSync(projectDir, { recursive: true });
      const lrcFile = path.join(projectDir, 'user_lyrics.txt');
      fs.writeFileSync(lrcFile, String(body.lyrics).trim(), 'utf-8');
      args.push('--lyrics-file', lrcFile);
    }

    if (body.plotChoice) args.push('--plot-choice', String(body.plotChoice));
    if (body.forcePlots) args.push('--force-plots');
    if (body.forceStoryboard) args.push('--force-storyboard');
    if (body.skipKeyframes) args.push('--skip-keyframes');
    if (body.forceKeyframes) args.push('--force-keyframes');
    if (body.kfEngine) args.push('--kf-engine', String(body.kfEngine));
    if (body.refEngine) args.push('--ref-engine', String(body.refEngine));
    if (body.shotId) args.push('--shot-id', String(body.shotId));
    if (body.comfyUrl) args.push('--comfy-url', String(body.comfyUrl));
    if (body.sidecarUrl) args.push('--sidecar-url', String(body.sidecarUrl));
    if (body.maxShots) args.push('--max-shots', String(body.maxShots));
    if (body.autoDisconnect) args.push('--auto-disconnect');
    if (body.allowNonA100) args.push('--allow-non-a100');
    if (body.allowPartial) args.push('--allow-partial');

    const pythonExe = resolvePythonExe();
    const jobId = `mv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const job: MvJob = {
      id: jobId,
      stage,
      project: project || 'auto',
      status: 'running',
      exitCode: null,
      logs: [`$ ${pythonExe} ${args.join(' ')}`],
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
        if (job.logs.length > 300) job.logs.shift();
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
