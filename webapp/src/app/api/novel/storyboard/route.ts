import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { resolveProjectDir, safeReadJson, writeJsonAtomic } from '../../../../lib/novelServer';

export const dynamic = 'force-dynamic';

const ALLOWED_SHOT_FIELDS = [
  'title',
  'thai_story_beat',
  'character_ids',
  'character_states',
  'action_blocking',
  'needs_pose_ref',
  'pose_hint_en',
  'wardrobe',
  'location_id',
  'shot_type',
  'camera_angle',
  'camera_movement',
  'mood',
  'framing_focus',
  'pose_id',
  'pose_ref_mode',
  'pose_title_th',
  'pose_thumb_url',
  'pose_image_rel',
  'pose_depth_rel',
  'continuity_mode',
  'estimated_duration_sec',
  'lighting_lock_en',
  'keyframe_prompt_en',
  'negative_prompt_en',
  'motion_prompt_en',
  'audio_prompt_en',
  'dialogue_or_narration_th',
  'bubbles',
  'panel_status',
];

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const slug = String(body.project || '');
    const shotId = Number(body.shotId);
    const action = String(body.action || 'update');
    const updates = body.updates || {};

    const pdir = resolveProjectDir(slug);
    if (!pdir || !fs.existsSync(pdir) || !Number.isFinite(shotId)) {
      return NextResponse.json({ error: 'Invalid project or shotId' }, { status: 400 });
    }

    const sbPath = path.join(pdir, 'storyboard', 'storyboard.json');
    const sb = safeReadJson(sbPath);
    if (!sb || !Array.isArray(sb.shots)) {
      return NextResponse.json({ error: 'storyboard.json not found' }, { status: 404 });
    }

    if (action === 'delete') {
      sb.shots = sb.shots.filter((s: any) => Number(s.shot_id) !== shotId);
      sb.total_shots = sb.shots.length;
      sb.updated_at = new Date().toISOString();
      writeJsonAtomic(sbPath, sb);
      return NextResponse.json({ ok: true, deletedShotId: shotId });
    }

    const shot = sb.shots.find((s: any) => Number(s.shot_id) === shotId);
    if (!shot) {
      return NextResponse.json({ error: `Shot ${shotId} not found` }, { status: 404 });
    }

    for (const key of ALLOWED_SHOT_FIELDS) {
      if (updates[key] !== undefined) {
        shot[key] = updates[key];
      }
    }

    sb.updated_at = new Date().toISOString();
    writeJsonAtomic(sbPath, sb);

    return NextResponse.json({ ok: true, shot });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to update storyboard' }, { status: 500 });
  }
}
