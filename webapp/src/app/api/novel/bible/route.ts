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
      const slot = String(form.get('slot') || 'full_body').toLowerCase();
      const entityId = String(form.get('entityId') || '').replace(/[^a-zA-Z0-9_-]/g, '');
      const file = form.get('file') as File | null;

      const pdir = resolveProjectDir(slug);
      if (!pdir || !fs.existsSync(pdir) || !entityId || !file) {
        return NextResponse.json({ error: 'Invalid project, entityId, or file' }, { status: 400 });
      }

      let relFolder = 'bible/refs';
      let fileName = `${entityId}.png`;
      let bibleRelField: string | null = 'ref_image_rel';

      if (kind === 'location') {
        relFolder = 'bible/locations';
        fileName = `${entityId}.png`;
      } else if (kind === 'outfit' || slot === 'outfit') {
        relFolder = 'bible/outfits';
        fileName = `${entityId}.png`;
        bibleRelField = null;
      } else if (slot === 'head_bust') {
        relFolder = 'bible/refs';
        fileName = `${entityId}__head_bust.png`;
        bibleRelField = 'head_ref_image_rel';
      } else if (slot === 'head_side') {
        relFolder = 'bible/refs';
        fileName = `${entityId}__head_side.png`;
        bibleRelField = 'head_side_ref_rel';
      } else if (slot === 'head_back') {
        relFolder = 'bible/refs';
        fileName = `${entityId}__head_back.png`;
        bibleRelField = 'head_back_ref_rel';
      }

      const relPath = `${relFolder}/${fileName}`;
      const destDir = path.join(pdir, ...relFolder.split('/'));
      fs.mkdirSync(destDir, { recursive: true });
      const destFile = path.join(destDir, fileName);
      const buf = Buffer.from(await file.arrayBuffer());
      fs.writeFileSync(destFile, buf);

      // Keep __single_head.png synced when uploading a custom head_bust ref
      if (kind !== 'location' && kind !== 'outfit' && slot === 'head_bust') {
        try {
          fs.writeFileSync(path.join(destDir, `${entityId}__single_head.png`), buf);
        } catch {
          // ignore
        }
      }

      // Clear stale legacy 3-view sheet sub-crops only when uploading full_body character ref
      if (kind === 'character' && slot === 'full_body') {
        for (const suffix of ['__head.png', '__body.png', '__single_body.png', '__single_back.png']) {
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

      if (kind === 'outfit' || slot === 'outfit') {
        const sbPath = path.join(pdir, 'storyboard', 'storyboard.json');
        const sb = safeReadJson(sbPath);
        if (sb && Array.isArray(sb.scene_outfits)) {
          const oItem = sb.scene_outfits.find((o: any) => String(o?.outfit_id || '').replace(/[^a-zA-Z0-9_-]/g, '') === entityId);
          if (oItem) {
            oItem.ref_image_rel = relPath;
            oItem.uploaded_custom = true;
            sb.updated_at = new Date().toISOString();
            writeJsonAtomic(sbPath, sb);
          }
        }
        // Also mirror outfit upload flag in novel_bible.json so pre-storyboard outfit uploads are protected too
        const biblePathO = path.join(pdir, 'bible', 'novel_bible.json');
        const bibleO = safeReadJson(biblePathO);
        if (bibleO) {
          const upOutfits: string[] = Array.isArray(bibleO.uploaded_outfits) ? bibleO.uploaded_outfits : [];
          if (!upOutfits.includes(entityId)) upOutfits.push(entityId);
          bibleO.uploaded_outfits = upOutfits;
          bibleO.updated_at = new Date().toISOString();
          writeJsonAtomic(biblePathO, bibleO);
        }
      } else if (bibleRelField) {
        const biblePath = path.join(pdir, 'bible', 'novel_bible.json');
        const bible = safeReadJson(biblePath);
        if (bible) {
          const list = kind === 'location' ? bible.locations : bible.characters;
          if (Array.isArray(list)) {
            const item = list.find((x: any) => x.id === entityId);
            if (item) {
              item[bibleRelField] = relPath;
              if (kind === 'location') {
                item.uploaded_custom = true;
              } else {
                const slots: string[] = Array.isArray(item.uploaded_slots) ? item.uploaded_slots : [];
                if (!slots.includes(slot)) slots.push(slot);
                item.uploaded_slots = slots;
              }
            }
          }
          bible.updated_at = new Date().toISOString();
          writeJsonAtomic(biblePath, bible);
        }
      }

      return NextResponse.json({ ok: true, ref_image_rel: relPath, slot });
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
