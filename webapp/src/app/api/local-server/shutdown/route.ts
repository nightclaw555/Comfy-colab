import { NextRequest, NextResponse } from 'next/server';
import { execSync } from 'child_process';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (process.env.VERCEL === '1') {
    return NextResponse.json(
      { error: 'Shutdown is disabled on cloud deployments.' },
      { status: 403 }
    );
  }

  let stopSidecar = true;
  let stopFluxDashboard = false;
  try {
    const body = await req.json();
    if (body && typeof body.stopSidecar === 'boolean') {
      stopSidecar = body.stopSidecar;
    }
    if (body && typeof body.stopFluxDashboard === 'boolean') {
      stopFluxDashboard = body.stopFluxDashboard;
    }
  } catch {
    // Allow empty POST body with defaults
  }

  if (stopSidecar && process.platform === 'win32') {
    try {
      execSync(
        'powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 8189 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }"',
        { timeout: 3500, windowsHide: true, stdio: 'ignore' }
      );
    } catch {
      // Best-effort cleanup; ignore if Sidecar is not running
    }
  }

  if (stopFluxDashboard) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3500);
      await fetch('http://127.0.0.1:8210/api/server/shutdown', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stop_engines: true }),
        cache: 'no-store',
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer));
    } catch {
      // Best-effort; ignore if FLUX Hub is already offline
    }
  }

  const message = stopFluxDashboard
    ? 'ปิดทุก Server (Studio :3005, Sidecar :8189, FLUX Hub :8210 และ ComfyUI/Tela) เรียบร้อยแล้ว'
    : 'ปิด Studio Server (:3005 และ Sidecar :8189) เรียบร้อยแล้ว';

  setTimeout(() => {
    process.exit(0);
  }, 450);

  return NextResponse.json({
    ok: true,
    stopSidecar,
    stopFluxDashboard,
    message,
  });
}
