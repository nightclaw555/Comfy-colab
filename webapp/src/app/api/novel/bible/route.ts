import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { resolveProjectDir, safeReadJson, writeJsonAtomic } from '../../../../lib/novelServer';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get('content-type') || '';

    // 1. Multipart Upload: Custom Character or Location Reference Image
    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData();
      const slug = String(form.get('project') || '');
      const kind = String(form.get('kind') || 'character');
      const entityId = String(form.get('entityId') || '').replace(/[^a-zA-Z0-9_-]/g, '');
      const file = form.get('file') as File | null;

      const pdir = resolveProjectDir(slug);
      if (!pdir || !fs.existsSync(pdir) || !entityId || !file) {
        return NextResponse.json({ error: 'Invalid project, entityId, or file' }, { status: 400 });
      }

      const relDir = kind === 'location' ? path.join('bible', 'locations') : path.join('bible', 'refs');
      const fileName = `${entityId}.png`;
      const relPath = `${kind === 'location' ? 'bible/locations' : 'bible/refs'}/${fileName}`;
      const destDir = path.join(pdir, relDir);
      fs.mkdirSync(destDir, { recursive: true });
      const destFile = path.join(destDir, fileName);
      const buf = Buffer.from(await file.arrayBuffer());
      fs.writeFileSync(destFile, buf);
      // Clear stale multi-angle & single-crop sub-sheets when user manually uploads a custom character ref
      if (kind !== 'location') {
        for (const suffix of ['__head.png', '__body.png', '__single_head.png', '__single_body.png', '__single_back.png']) {
          const staleSub = path.join(destDir, `${entityId}${suffix}`);
          if (fs.existsSync(staleSub)) {
            try {
              fs.unlinkSync(staleSub);
            } catch {
              // ignore
            }
          }
        }
      }

      const biblePath = path.join(pdir, 'bible', 'novel_bible.json');
      const bible = safeReadJson(biblePath);
      if (bible) {
        const list = kind === 'location' ? bible.locations : bible.characters;
        if (Array.isArray(list)) {
          const item = list.find((x: any) => x.id === entityId);
          if (item) {
            item.ref_image_rel = relPath;
          }
        }
        bible.updated_at = new Date().toISOString();
        writeJsonAtomic(biblePath, bible);
      }

      return NextResponse.json({ ok: true, ref_image_rel: relPath });
    }

    // 2. JSON Update: Edit Bible metadata, characters, or locations
    const body = await req.json();
    const slug = String(body.project || '');
    const pdir = resolveProjectDir(slug);
    if (!pdir || !fs.existsSync(pdir)) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }

    const biblePath = path.join(pdir, 'bible', 'novel_bible.json');
    const bible = safeReadJson(biblePath) || {
      title: slug,
      genre: 'Drama',
      logline_th: '',
      visual_style_prompt: '',
      global_color_palette: '',
      characters: [],
      locations: [],
    };

    const metaFields = ['title', 'genre', 'logline_th', 'default_ethnicity_en', 'visual_style_prompt', 'global_color_palette'];
    for (const f of metaFields) {
      if (body[f] !== undefined) {
        bible[f] = body[f];
      }
    }
    if (Array.isArray(body.characters)) {
      bible.characters = body.characters;
    }
    if (Array.isArray(body.locations)) {
      bible.locations = body.locations;
    }
    if (body.character && body.character.id) {
      const chars: any[] = Array.isArray(bible.characters) ? bible.characters : [];
      const idx = chars.findIndex((c) => c.id === body.character.id);
      if (idx >= 0) {
        chars[idx] = { ...chars[idx], ...body.character };
      } else {
        chars.push(body.character);
      }
      bible.characters = chars;
    }
    if (body.deleteCharacterId) {
      bible.characters = (bible.characters || []).filter((c: any) => c.id !== body.deleteCharacterId);
    }
    if (body.location && body.location.id) {
      const locs: any[] = Array.isArray(bible.locations) ? bible.locations : [];
      const idx = locs.findIndex((l) => l.id === body.location.id);
      if (idx >= 0) {
        locs[idx] = { ...locs[idx], ...body.location };
      } else {
        locs.push(body.location);
      }
      bible.locations = locs;
    }
    if (body.deleteLocationId) {
      bible.locations = (bible.locations || []).filter((l: any) => l.id !== body.deleteLocationId);
    }

    bible.updated_at = new Date().toISOString();
    writeJsonAtomic(biblePath, bible);

    return NextResponse.json({ ok: true, bible });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to update bible' }, { status: 500 });
  }
}
