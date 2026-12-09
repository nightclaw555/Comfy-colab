import { PromptVaultPayload, QueueItem, SavedPromptEntry } from '../types';
import { ComfyApiClient } from './comfyApi';

export const STUDIO_VAULT_STORAGE_KEY = 'studio_prompt_vault_v1';
export const STUDIO_QUEUE_STORAGE_KEY = 'studio_pending_queue_v1';
export const STUDIO_VAULT_META_KEY = 'studio_prompt_vault_meta_v1';

export function loadVaultFromLocal(): SavedPromptEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STUDIO_VAULT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveVaultToLocal(prompts: SavedPromptEntry[]): boolean {
  if (typeof window === 'undefined') return false;
  try {
    localStorage.setItem(STUDIO_VAULT_STORAGE_KEY, JSON.stringify(prompts));
    return true;
  } catch {
    // Fallback: trim oldest if over quota
    try {
      const trimmed = prompts.slice(0, 40);
      localStorage.setItem(STUDIO_VAULT_STORAGE_KEY, JSON.stringify(trimmed));
      return true;
    } catch {
      return false;
    }
  }
}

function compactQueueForStorage(queue: QueueItem[], stripImages: boolean = false): QueueItem[] {
  return queue
    .filter((q) => q.status !== 'completed')
    .slice(0, 60)
    .map((q) => ({
      ...q,
      status: q.status === 'rendering' || q.status === 'uploading' || q.status === 'queued' ? 'pending' : q.status,
      config: {
        ...q.config,
        // Avoid storing huge video base64 blobs in localStorage
        referenceVideoBase64: undefined,
        inputImageBase64: stripImages ? undefined : q.config.inputImageBase64,
        masterAnchorImageBase64: stripImages ? undefined : q.config.masterAnchorImageBase64,
      },
    }));
}

export function loadQueueFromLocal(): QueueItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STUDIO_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item: QueueItem) => ({
      ...item,
      status:
        item.status === 'rendering' || item.status === 'uploading' || item.status === 'queued'
          ? 'pending'
          : item.status,
    }));
  } catch {
    return [];
  }
}

export function saveQueueToLocal(queue: QueueItem[]): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const compact = compactQueueForStorage(queue, false);
    localStorage.setItem(STUDIO_QUEUE_STORAGE_KEY, JSON.stringify(compact));
    return true;
  } catch {
    // QuotaExceededError fallback: keep prompts & metadata without base64 images
    try {
      const textOnly = compactQueueForStorage(queue, true);
      localStorage.setItem(STUDIO_QUEUE_STORAGE_KEY, JSON.stringify(textOnly));
      return true;
    } catch {
      return false;
    }
  }
}

export function mergePromptEntries(
  existing: SavedPromptEntry[],
  incoming: SavedPromptEntry[]
): SavedPromptEntry[] {
  const byId = new Map<string, SavedPromptEntry>();
  for (const item of existing) {
    if (item?.id) byId.set(item.id, item);
  }
  for (const item of incoming) {
    if (!item?.id) continue;
    const prev = byId.get(item.id);
    if (!prev || (item.updatedAt || item.createdAt) >= (prev.updatedAt || prev.createdAt)) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt)
  );
}

export function mergeQueueItems(existing: QueueItem[], incoming: QueueItem[]): QueueItem[] {
  const byId = new Map<string, QueueItem>();
  for (const item of existing) {
    if (item?.id) byId.set(item.id, item);
  }
  for (const item of incoming) {
    if (!item?.id) continue;
    if (!byId.has(item.id)) {
      byId.set(item.id, {
        ...item,
        status: item.status === 'completed' ? 'completed' : 'pending',
      });
    }
  }
  return Array.from(byId.values());
}

export function buildVaultPayload(
  prompts: SavedPromptEntry[],
  queue: QueueItem[]
): PromptVaultPayload {
  return {
    version: 1,
    updatedAt: Date.now(),
    prompts,
    pendingQueue: compactQueueForStorage(queue, false),
  };
}

export function exportVaultJsonFile(prompts: SavedPromptEntry[], queue: QueueItem[]): void {
  const payload = buildVaultPayload(prompts, queue);
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '_',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
  ].join('');
  const a = document.createElement('a');
  a.href = url;
  a.download = `comfy_prompt_vault_${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function parseImportedVaultJson(text: string): {
  prompts: SavedPromptEntry[];
  pendingQueue: QueueItem[];
} {
  const parsed = JSON.parse(text);
  if (Array.isArray(parsed)) {
    return { prompts: parsed, pendingQueue: [] };
  }
  if (parsed && typeof parsed === 'object') {
    const prompts = Array.isArray(parsed.prompts) ? parsed.prompts : [];
    const pendingQueue = Array.isArray(parsed.pendingQueue)
      ? parsed.pendingQueue
      : Array.isArray(parsed.queue)
      ? parsed.queue
      : [];
    return { prompts, pendingQueue };
  }
  throw new Error('รูปแบบไฟล์ JSON ไม่ถูกต้อง');
}

export async function syncVaultToDrive(
  sidecarUrl: string,
  prompts: SavedPromptEntry[],
  queue: QueueItem[]
): Promise<{ success: boolean; source: string; updatedAt?: number }> {
  const payload = buildVaultPayload(prompts, queue);

  // 1. Try Sidecar (Colab native Drive mount / Local Sidecar)
  if (sidecarUrl) {
    const remoteRes = await ComfyApiClient.saveRemotePromptVault(sidecarUrl, payload);
    if (remoteRes?.success) {
      return {
        success: true,
        source: remoteRes.synced_gdrive ? 'Google Drive (via Sidecar)' : 'Colab Sidecar',
        updatedAt: remoteRes.updatedAt || payload.updatedAt,
      };
    }
  }

  // 2. Try Next.js local /api/prompt-vault (Google Drive for Desktop D:\My Drive / G:\My Drive or local outputs/)
  try {
    const localRes = await fetch('/api/prompt-vault', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const localData = await localRes.json().catch(() => ({}));
    if (localRes.ok && localData?.success) {
      return {
        success: true,
        source: localData.source || 'Local Drive',
        updatedAt: localData.updatedAt || payload.updatedAt,
      };
    }
  } catch {
    // Ignore on read-only Vercel
  }

  return { success: false, source: 'none' };
}

export async function loadVaultFromDrive(sidecarUrl: string): Promise<{
  success: boolean;
  exists: boolean;
  source?: string;
  prompts: SavedPromptEntry[];
  pendingQueue: QueueItem[];
}> {
  if (sidecarUrl) {
    const remote = await ComfyApiClient.getRemotePromptVault(sidecarUrl);
    if (remote?.success && remote.exists && remote.vault) {
      return {
        success: true,
        exists: true,
        source: remote.source || 'Google Drive (Sidecar)',
        prompts: Array.isArray(remote.vault.prompts) ? remote.vault.prompts : [],
        pendingQueue: Array.isArray(remote.vault.pendingQueue) ? remote.vault.pendingQueue : [],
      };
    }
  }

  try {
    const localRes = await fetch('/api/prompt-vault', { cache: 'no-store' });
    const data = await localRes.json().catch(() => ({}));
    if (localRes.ok && data?.success && data.exists && data.vault) {
      return {
        success: true,
        exists: true,
        source: data.source || 'Local Drive',
        prompts: Array.isArray(data.vault.prompts) ? data.vault.prompts : [],
        pendingQueue: Array.isArray(data.vault.pendingQueue) ? data.vault.pendingQueue : [],
      };
    }
  } catch {
    // Ignore
  }

  return { success: false, exists: false, prompts: [], pendingQueue: [] };
}
