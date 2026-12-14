import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import {
  listWriterProjects,
  normalizeWriterProject,
  resolveWriterProjectDir,
  saveWriterProjectToDisk,
} from '../../../../lib/novelWriterServer';
import { safeReadJson, sanitizeSlug } from '../../../../lib/novelServer';
import { NovelWriterProject } from '../../../../types';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const slug = searchParams.get('slug') || '';
    if (slug) {
      const dir = resolveWriterProjectDir(slug);
      if (!dir || !fs.existsSync(dir)) {
        return NextResponse.json({ error: 'Project not found' }, { status: 404 });
      }
      const data = safeReadJson<NovelWriterProject>(path.join(dir, 'novel.json'));
      if (!data) {
        return NextResponse.json({ error: 'Project data missing' }, { status: 404 });
      }
      return NextResponse.json({ project: normalizeWriterProject(data, slug) });
    }

    const projects = listWriterProjects();
    return NextResponse.json({ projects });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to load novel writer projects' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const title = String(body.title || '').trim();
    if (!title) {
      return NextResponse.json({ error: 'กรุณาระบุชื่อเรื่องนิยายก่อนสร้างโปรเจกต์ครับ' }, { status: 400 });
    }

    let baseSlug = sanitizeSlug(body.slug || title);
    if (!baseSlug) {
      baseSlug = `story_${Date.now().toString(36)}`;
    }
    let slug = baseSlug;
    let suffix = 2;
    while (true) {
      const candidateDir = resolveWriterProjectDir(slug);
      if (!candidateDir || !fs.existsSync(candidateDir)) break;
      slug = `${baseSlug}_${suffix}`;
      suffix += 1;
    }

    const now = new Date().toISOString();
    const project = normalizeWriterProject(
      {
        ...body,
        slug,
        title,
        characters: [],
        chapters: [],
        created_at: now,
        updated_at: now,
      },
      slug
    );

    const saved = saveWriterProjectToDisk(project);
    return NextResponse.json({ ok: true, project: saved });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to create project' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const body = await req.json();
    const projectPayload = body?.project || body;
    const slug = sanitizeSlug(projectPayload?.slug || '');
    if (!slug) {
      return NextResponse.json({ error: 'Project slug is required' }, { status: 400 });
    }

    const saved = saveWriterProjectToDisk(projectPayload);
    return NextResponse.json({ ok: true, project: saved });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to save project' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const slug = searchParams.get('slug') || '';
    const dir = resolveWriterProjectDir(slug);
    if (!dir || !fs.existsSync(dir)) {
      return NextResponse.json({ error: 'Project not found' }, { status: 404 });
    }
    fs.rmSync(dir, { recursive: true, force: true });
    return NextResponse.json({ ok: true, deleted: slug });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to delete project' }, { status: 500 });
  }
}
