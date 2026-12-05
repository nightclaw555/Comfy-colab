let sharedAudioCtx: AudioContext | null = null;
let audioUnlockArmed = false;
let titleFlashTimer: ReturnType<typeof setInterval> | null = null;
let savedOriginalTitle: string | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function armAudioUnlock(): void {
  if (typeof window === 'undefined' || audioUnlockArmed) return;
  audioUnlockArmed = true;
  const unlock = () => {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

export function playStudioChime(kind: 'colab_ready' | 'render_done' | 'test' = 'colab_ready'): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const notes =
      kind === 'colab_ready'
        ? [523.25, 659.25, 783.99, 1046.5]
        : kind === 'render_done'
        ? [587.33, 880, 1174.66]
        : [659.25, 1046.5];

    const stepSec = kind === 'test' ? 0.1 : 0.13;
    const now = ctx.currentTime + 0.02;

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * stepSec);

      const start = now + idx * stepSec;
      const dur = idx === notes.length - 1 ? 0.45 : 0.22;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    });
  } catch {
    // Ignore Web Audio errors if blocked by browser policy
  }
}

export async function requestDesktopNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function stopFlashingDocumentTitle(): void {
  if (titleFlashTimer) {
    clearInterval(titleFlashTimer);
    titleFlashTimer = null;
  }
  if (typeof document !== 'undefined' && savedOriginalTitle) {
    document.title = savedOriginalTitle;
    savedOriginalTitle = null;
  }
}

export function flashDocumentTitle(alertTitle: string, durationMs: number = 22000): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  stopFlashingDocumentTitle();
  savedOriginalTitle = document.title;
  let toggle = false;

  const stopOnFocus = () => {
    stopFlashingDocumentTitle();
    window.removeEventListener('focus', stopOnFocus);
    document.removeEventListener('visibilitychange', onVisibility);
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      stopOnFocus();
    }
  };

  window.addEventListener('focus', stopOnFocus);
  document.addEventListener('visibilitychange', onVisibility);

  titleFlashTimer = setInterval(() => {
    toggle = !toggle;
    document.title = toggle ? alertTitle : savedOriginalTitle || 'MiniMax-H3 Turbo Studio';
  }, 900);

  setTimeout(() => {
    stopOnFocus();
  }, durationMs);
}

export function triggerStudioAlert(opts: {
  title: string;
  body: string;
  soundKind: 'colab_ready' | 'render_done';
  playSound: boolean;
}): void {
  if (opts.playSound) {
    playStudioChime(opts.soundKind);
  }

  flashDocumentTitle(`🔔 ${opts.title}`);

  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    try {
      const notif = new Notification(opts.title, {
        body: opts.body,
        tag: `studio_alert_${opts.soundKind}`,
      });
      notif.onclick = () => {
        window.focus();
        notif.close();
      };
    } catch {
      // Ignore notification errors in restricted contexts
    }
  }
}
