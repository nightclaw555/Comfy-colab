import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';

const DRIVE_VAULT_CANDIDATES = [
  'X:\\ComfyUI_Studio\\prompt_vault.json',
  'D:\\My Drive\\ComfyUI_Studio\\prompt_vault.json',
  'G:\\ComfyUI_Studio\\prompt_vault.json',
  'G:\\My Drive\\ComfyUI_Studio\\prompt_vault.json',
];
const FALLBACK_LOCAL_VAULT = path.resolve(process.cwd(), '..', 'outputs', 'prompt_vault.json');

function resolveWritableVaultPath(): string {
  for (const candidate of DRIVE_VAULT_CANDIDATES) {
    try {
      const dir = path.dirname(candidate);
      const root = path.parse(candidate).root;
      if (fs.existsSync(dir) || (root && fs.existsSync(root))) {
        return candidate;
      }
    } catch {
      // Ignore inaccessible drive letters
    }
  }
  return FALLBACK_LOCAL_VAULT;
}

export async function GET() {
  try {
    const candidates = [...DRIVE_VAULT_CANDIDATES, FALLBACK_LOCAL_VAULT];
    for (const filePath of candidates) {
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, 'utf-8');
        const vault = JSON.parse(raw);
        return NextResponse.json({
          success: true,
          exists: true,
          source: filePath,
          vault,
        });
      }
    }
    return NextResponse.json({ success: true, exists: false, source: 'none', vault: null });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, exists: false, error: err?.message || 'Failed to read prompt vault' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const targetPath = resolveWritableVaultPath();
    const targetDir = path.dirname(targetPath);

    try {
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }
      const updatedAt = body?.updatedAt || Date.now();
      const payload = { ...body, updatedAt };
      fs.writeFileSync(targetPath, JSON.stringify(payload, null, 2), 'utf-8');
      return NextResponse.json({
        success: true,
        source: targetPath,
        updatedAt,
      });
    } catch (fsErr: any) {
      // Read-only serverless filesystem (e.g. Vercel)
      return NextResponse.json({
        success: false,
        readOnly: true,
        error: fsErr?.message || 'Read-only filesystem',
      });
    }
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Invalid JSON payload' },
      { status: 400 }
    );
  }
}
