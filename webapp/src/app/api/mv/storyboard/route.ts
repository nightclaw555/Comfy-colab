import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const project = String(body.project || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const shotId = Number(body.shotId);
    const updates = body.updates || {};

    if (!project || !Number.isFinite(shotId)) {
      return NextResponse.json({ error: 'Invalid project or shotId' }, { status: 400 });
    }

    const sbPath = path.resolve(process.cwd(), '..', 'outputs', 'mv_projects', project, 'storyboard.json');
    if (!fs.existsSync(sbPath)) {
      return NextResponse.json({ error: 'storyboard.json not found' }, { status: 404 });
    }

    const storyboard = JSON.parse(fs.readFileSync(sbPath, 'utf-8'));
    const shot = (storyboard.shots || []).find((s: any) => Number(s.shot_id) === shotId);
    if (!shot) {
      return NextResponse.json({ error: `Shot ${shotId} not found` }, { status: 404 });
    }

    const allowedKeys = ['visual_prompt', 'audio_prompt', 'lyric_line', 'character_id', 'camera_angle', 'shot_type', 'status'];
    for (const key of allowedKeys) {
      if (updates[key] !== undefined) {
        shot[key] = updates[key];
      }
    }
    if (updates.status === 'pending') {
      shot.raw_video_path = null;
      delete shot.error;
    }

    fs.writeFileSync(sbPath, JSON.stringify(storyboard, null, 2), 'utf-8');
    return NextResponse.json({ ok: true, shot });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to update storyboard' }, { status: 500 });
  }
}
