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

    const metaFields = ['title', 'genre', 'logline_th', 'default_ethnicity_en', 'visual_style_prompt', 'global_color_palette', 'outfit_guidance_th'];
    for (const f of metaFields) {
      if (body[f] !== undefined) {
        bible[f] = body[f];
      }
    }
    if (Array.isArray(body.characters)) {
      const existingCharsById = new Map<string, any>();
      for (const ec of Array.isArray(bible.characters) ? bible.characters : []) {
        if (ec && ec.id) existingCharsById.set(String(ec.id), ec);
      }
      bible.characters = body.characters.map((inc: any) => {
        if (!inc || !inc.id) return inc;
        const prev = existingCharsById.get(String(inc.id));
        if (!prev) return inc;
        const merged: any = { ...inc };
        // Never allow a stale JSON Bible save to wipe user-uploaded slot locks
        const prevSlots: string[] = Array.isArray(prev.uploaded_slots) ? prev.uploaded_slots : [];
        const incSlots: string[] = Array.isArray(inc.uploaded_slots) ? inc.uploaded_slots : [];
        const mergedSlots = Array.from(new Set([...prevSlots, ...incSlots].map((s) => String(s).toLowerCase())));
        if (mergedSlots.length > 0) {
          merged.uploaded_slots = mergedSlots;
        }
        for (const relField of ['head_ref_image_rel', 'head_side_ref_rel', 'head_back_ref_rel']) {
          if (!merged[relField] && prev[relField]) {
            const candidate = path.resolve(pdir, String(prev[relField]));
            if (candidate.startsWith(pdir + path.sep) && fs.existsSync(candidate)) {
              merged[relField] = prev[relField];
            }
          }
        }
        const prevOutfit = String(prev.default_outfit_en || '').trim();
        const incOutfit = String(inc.default_outfit_en || '').trim();
        if (prevOutfit && incOutfit && prevOutfit !== incOutfit) {
          merged.previous_default_outfit_en = prevOutfit;
        } else if (prev.previous_default_outfit_en && !merged.previous_default_outfit_en) {
          merged.previous_default_outfit_en = prev.previous_default_outfit_en;
        }
        return merged;
      });
    }
    if (Array.isArray(body.locations)) {
      const existingLocsById = new Map<string, any>();
      for (const el of Array.isArray(bible.locations) ? bible.locations : []) {
        if (el && el.id) existingLocsById.set(String(el.id), el);
      }
      bible.locations = body.locations.map((inl: any) => {
        if (!inl || !inl.id) return inl;
        const prev = existingLocsById.get(String(inl.id));
        if (!prev) return inl;
        const merged: any = { ...inl };
        // Only explicit DELETE clears uploaded_custom on a location ref
        if (prev.uploaded_custom) {
          merged.uploaded_custom = true;
        }
        return merged;
      });
    }
    if (Array.isArray(body.uploaded_outfits)) {
      const prevOutfits: string[] = Array.isArray(bible.uploaded_outfits) ? bible.uploaded_outfits : [];
      bible.uploaded_outfits = Array.from(new Set([...prevOutfits, ...body.uploaded_outfits.map(String)]));
    }
    if (body.toggleSlotLock && body.toggleSlotLock.entityId && body.toggleSlotLock.slot) {
      const targetId = String(body.toggleSlotLock.entityId).replace(/[^a-zA-Z0-9_-]/g, '');
      const targetSlot = String(body.toggleSlotLock.slot).toLowerCase();
      const locked = Boolean(body.toggleSlotLock.locked);
      const validSlots = new Set(['head_bust', 'head_side', 'head_back', 'full_body']);
      if (!validSlots.has(targetSlot)) {
        return NextResponse.json({ error: `Unsupported slot: ${targetSlot}` }, { status: 400 });
      }
      const chars: any[] = Array.isArray(bible.characters) ? bible.characters : [];
      const ch = chars.find((c) => c.id === targetId);
      if (!ch) {
        return NextResponse.json({ error: 'Character not found' }, { status: 404 });
      }
      const prevSlots: string[] = Array.isArray(ch.uploaded_slots)
        ? ch.uploaded_slots.map((s: any) => String(s).toLowerCase())
        : [];
      ch.uploaded_slots = locked
        ? Array.from(new Set([...prevSlots, targetSlot]))
        : prevSlots.filter((s) => s !== targetSlot);
      bible.characters = chars;
      bible.updated_at = new Date().toISOString();
      writeJsonAtomic(biblePath, bible);
      return NextResponse.json({ ok: true, entityId: targetId, slot: targetSlot, locked, bible });
    }
    if (body.character && body.character.id) {
      const chars: any[] = Array.isArray(bible.characters) ? bible.characters : [];
      const idx = chars.findIndex((c) => c.id === body.character.id);
      if (idx >= 0) {
        const prev = chars[idx];
        const prevSlots: string[] = Array.isArray(prev.uploaded_slots) ? prev.uploaded_slots : [];
        const incSlots: string[] = Array.isArray(body.character.uploaded_slots) ? body.character.uploaded_slots : [];
        const mergedSlots = Array.from(new Set([...prevSlots, ...incSlots].map((s) => String(s).toLowerCase())));
        const prevOutfit = String(prev.default_outfit_en || '').trim();
        const incOutfit = String(body.character.default_outfit_en || '').trim();
        chars[idx] = { ...prev, ...body.character };
        if (prevOutfit && incOutfit && prevOutfit !== incOutfit) {
          chars[idx].previous_default_outfit_en = prevOutfit;
        }
        if (mergedSlots.length > 0) {
          chars[idx].uploaded_slots = mergedSlots;
        }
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

export async function DELETE(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const slug = String(body.project || '');
    const kind = String(body.kind || 'character').toLowerCase();
    const slot = String(body.slot || (kind === 'location' ? 'location' : kind === 'outfit' ? 'outfit' : 'full_body')).toLowerCase();
    const rawEntityId = String(body.entityId || '').trim();
    const entityId = rawEntityId.replace(/[^a-zA-Z0-9_-]/g, '');
    const entitySlug = entityId.toLowerCase();

    const pdir = resolveProjectDir(slug);
    if (!pdir || !fs.existsSync(pdir) || !entityId) {
      return NextResponse.json({ error: 'Invalid project or entityId' }, { status: 400 });
    }

    const candidates: string[] = [];
    if (kind === 'location' || slot === 'location') {
      candidates.push(path.join(pdir, 'bible', 'locations', `${entityId}.png`));
    } else if (kind === 'outfit' || slot === 'outfit') {
      candidates.push(path.join(pdir, 'bible', 'outfits', `${entityId}.png`));
      if (entitySlug !== entityId) {
        candidates.push(path.join(pdir, 'bible', 'outfits', `${entitySlug}.png`));
      }
    } else if (slot === 'head_bust') {
      candidates.push(path.join(pdir, 'bible', 'refs', `${entityId}__head_bust.png`));
      candidates.push(path.join(pdir, 'bible', 'refs', `${entityId}__single_head.png`));
    } else if (slot === 'head_side') {
      candidates.push(path.join(pdir, 'bible', 'refs', `${entityId}__head_side.png`));
    } else if (slot === 'head_back') {
      candidates.push(path.join(pdir, 'bible', 'refs', `${entityId}__head_back.png`));
    } else if (slot === 'full_body') {
      candidates.push(path.join(pdir, 'bible', 'refs', `${entityId}.png`));
      for (const suffix of ['__head.png', '__body.png', '__single_body.png', '__single_back.png']) {
        candidates.push(path.join(pdir, 'bible', 'refs', `${entityId}${suffix}`));
      }
    } else {
      return NextResponse.json({ error: `Unsupported slot: ${slot}` }, { status: 400 });
    }

    const deletedFiles: string[] = [];
    for (const filePath of candidates) {
      const resolved = path.resolve(filePath);
      if (!resolved.startsWith(pdir + path.sep)) continue;
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        fs.unlinkSync(resolved);
        deletedFiles.push(path.relative(pdir, resolved).replace(/\\/g, '/'));
      }
    }

    const now = new Date().toISOString();
    const biblePath = path.join(pdir, 'bible', 'novel_bible.json');
    const bible = safeReadJson(biblePath);

    if (kind === 'outfit' || slot === 'outfit') {
      const sbPath = path.join(pdir, 'storyboard', 'storyboard.json');
      const sb = safeReadJson(sbPath);
      if (sb && Array.isArray(sb.scene_outfits)) {
        let sbChanged = false;
        for (const oItem of sb.scene_outfits) {
          const norm = String(oItem?.outfit_id || '').replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase();
          if (norm === entitySlug) {
            oItem.uploaded_custom = false;
            delete oItem.ref_image_rel;
            sbChanged = true;
          }
        }
        if (sbChanged) {
          sb.updated_at = now;
          writeJsonAtomic(sbPath, sb);
        }
      }
      if (bible) {
        if (Array.isArray(bible.uploaded_outfits)) {
          bible.uploaded_outfits = bible.uploaded_outfits.filter((x: any) => {
            const norm = String(x || '').replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase();
            return norm !== entitySlug;
          });
        }
        bible.updated_at = now;
        writeJsonAtomic(biblePath, bible);
      }
    } else if (bible) {
      if (kind === 'location' || slot === 'location') {
        if (Array.isArray(bible.locations)) {
          const loc = bible.locations.find((l: any) => l.id === entityId);
          if (loc) {
            loc.uploaded_custom = false;
          }
        }
      } else if (Array.isArray(bible.characters)) {
        const ch = bible.characters.find((c: any) => c.id === entityId);
        if (ch) {
          if (Array.isArray(ch.uploaded_slots)) {
            ch.uploaded_slots = ch.uploaded_slots.filter((s: any) => String(s).toLowerCase() !== slot);
          }
          if (slot === 'head_bust') delete ch.head_ref_image_rel;
          if (slot === 'head_side') delete ch.head_side_ref_rel;
          if (slot === 'head_back') delete ch.head_back_ref_rel;
        }
      }
      bible.updated_at = now;
      writeJsonAtomic(biblePath, bible);
    }

    return NextResponse.json({ ok: true, deletedFiles, slot, bible });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to delete ref image' }, { status: 500 });
  }
}
