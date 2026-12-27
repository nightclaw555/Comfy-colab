import { GpuStats, SidecarHealth } from '../types';

export class ComfyApiClient {
  private static async proxyRequest(targetUrl: string, method: string = 'GET', data?: any) {
    const res = await fetch('/api/proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetUrl, method, data }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      let msg = `Request failed with status ${res.status}`;
      
      if (err.node_errors && Object.keys(err.node_errors).length > 0) {
        const details = Object.entries(err.node_errors).map(([nid, info]: [string, any]) => {
          const errList = info.errors?.map((e: any) => e.message || e.details || e.type).join(', ');
          return `Node ${nid} (${info.class_type}): ${errList}`;
        }).join('; ');
        msg = `Validation failed: ${details}`;
      } else if (err.detail) {
        msg = typeof err.detail === 'string' ? err.detail : JSON.stringify(err.detail);
      } else if (err.error) {
        if (typeof err.error === 'string') {
          msg = err.error;
        } else if (err.error.message) {
          msg = err.error.message;
          if (err.error.details) msg += ` (${err.error.details})`;
        } else {
          msg = JSON.stringify(err.error);
        }
      }
      throw new Error(msg);
    }
    return res.json();
  }

  static async testComfy(baseUrl: string): Promise<boolean> {
    try {
      const cleanUrl = baseUrl.replace(/\/+$/, '');
      const data = await this.proxyRequest(`${cleanUrl}/system_stats`, 'GET');
      return !!data && (data.system !== undefined || data.devices !== undefined);
    } catch (e) {
      return false;
    }
  }

  static async getAvailableTextEncoders(baseUrl: string): Promise<string[]> {
    try {
      const cleanUrl = baseUrl.replace(/\/+$/, '');
      const data = await this.proxyRequest(`${cleanUrl}/object_info/CLIPLoader`, 'GET');
      const list = data?.CLIPLoader?.input?.required?.clip_name?.[0];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  static async getAvailableInputImages(baseUrl: string): Promise<string[]> {
    try {
      const cleanUrl = baseUrl.replace(/\/+$/, '');
      const data = await this.proxyRequest(`${cleanUrl}/object_info/LoadImage`, 'GET');
      const list = data?.LoadImage?.input?.required?.image?.[0];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  static async testSidecar(sidecarUrl: string): Promise<SidecarHealth | null> {
    try {
      const cleanUrl = sidecarUrl.replace(/\/+$/, '');
      const data = await this.proxyRequest(`${cleanUrl}/health`, 'GET');
      if (data && data.status === 'online') {
        return data as SidecarHealth;
      }
      return null;
    } catch (e) {
      return null;
    }
  }

  static async testLlm(
    llmUrl: string,
    apiKey?: string
  ): Promise<{ online: boolean; model?: string; models?: string[]; error?: string }> {
    const cleanUrl = llmUrl.replace(/\/+$/, '');
    if (!cleanUrl) return { online: false };

    const isOpenRouter = cleanUrl.includes('openrouter.ai');
    const trimmedKey = (apiKey || '').trim();

    if (isOpenRouter) {
      if (!trimmedKey) {
        return { online: false, error: 'กรุณาใส่ OpenRouter API Key' };
      }
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const res = await fetch('https://openrouter.ai/api/v1/auth/key', {
          method: 'GET',
          headers: { Authorization: `Bearer ${trimmedKey}` },
          signal: controller.signal,
          cache: 'no-store',
        });
        clearTimeout(timer);
        if (res.ok) {
          return { online: true };
        }
        return { online: false, error: 'OpenRouter API Key ไม่ถูกต้อง' };
      } catch {
        return { online: false, error: 'ไม่สามารถติดต่อ OpenRouter ได้' };
      }
    }

    const authHeaders: Record<string, string> = {};
    if (trimmedKey) authHeaders['Authorization'] = `Bearer ${trimmedKey}`;
    const modelsUrl = cleanUrl.endsWith('/v1') ? `${cleanUrl}/models` : `${cleanUrl}/v1/models`;

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const directRes = await fetch(modelsUrl, {
        method: 'GET',
        headers: authHeaders,
        signal: controller.signal,
        cache: 'no-store',
      });
      clearTimeout(timer);
      if (directRes.ok) {
        const data = await directRes.json();
        const models: string[] = Array.isArray(data?.data)
          ? data.data.map((item: any) => String(item?.id || '')).filter(Boolean)
          : [];
        const model = models[0];
        return { online: true, model, models };
      }
    } catch {
      // Fallback to /api/proxy
    }

    try {
      const data = await this.proxyRequest(modelsUrl, 'GET');
      if (data && Array.isArray(data.data)) {
        const models: string[] = data.data.map((item: any) => String(item?.id || '')).filter(Boolean);
        return { online: true, model: models[0], models };
      }
    } catch {
      // Offline
    }
    return { online: false };
  }

  static async getRemotePromptVault(sidecarUrl: string): Promise<{
    success: boolean;
    exists: boolean;
    source?: string;
    vault?: any;
  } | null> {
    if (!sidecarUrl) return null;
    try {
      const cleanUrl = sidecarUrl.replace(/\/+$/, '');
      return await this.proxyRequest(`${cleanUrl}/prompt-vault`, 'GET');
    } catch {
      return null;
    }
  }

  static async saveRemotePromptVault(sidecarUrl: string, payload: any): Promise<{
    success: boolean;
    synced_gdrive?: boolean;
    updatedAt?: number;
  } | null> {
    if (!sidecarUrl) return null;
    try {
      const cleanUrl = sidecarUrl.replace(/\/+$/, '');
      return await this.proxyRequest(`${cleanUrl}/prompt-vault`, 'POST', payload);
    } catch {
      return null;
    }
  }

  static async submitPrompt(baseUrl: string, promptGraph: Record<string, any>, clientId: string = 'studio_client') {
    const cleanUrl = baseUrl.replace(/\/+$/, '');
    const payload = {
      prompt: promptGraph,
      client_id: clientId,
    };
    const res = await this.proxyRequest(`${cleanUrl}/prompt`, 'POST', payload);
    return res; // returns { prompt_id: "...", number: ... }
  }

  static async getQueue(baseUrl: string) {
    const cleanUrl = baseUrl.replace(/\/+$/, '');
    return this.proxyRequest(`${cleanUrl}/queue`, 'GET');
  }

  static async getHistory(baseUrl: string, promptId: string) {
    const cleanUrl = baseUrl.replace(/\/+$/, '');
    return this.proxyRequest(`${cleanUrl}/history/${promptId}`, 'GET');
  }

  static async triggerShutdown(sidecarUrl: string) {
    const cleanUrl = sidecarUrl.replace(/\/+$/, '');
    return this.proxyRequest(`${cleanUrl}/shutdown`, 'POST', {});
  }

  static async deleteRemoteOutput(sidecarUrl: string, filename?: string, clearAll: boolean = false) {
    if (!sidecarUrl) return null;
    try {
      const cleanUrl = sidecarUrl.replace(/\/+$/, '');
      return await this.proxyRequest(`${cleanUrl}/outputs/delete`, 'POST', {
        filename,
        all: clearAll,
      });
    } catch {
      return null;
    }
  }

  static async getComfyLogs(sidecarUrl: string, lines: number = 150): Promise<{
    exists: boolean;
    logs: string;
    total_lines: number;
    tail_count: number;
    has_error: boolean;
    recent_errors: string[];
  } | null> {
    try {
      const cleanUrl = sidecarUrl.replace(/\/+$/, '');
      const data = await this.proxyRequest(`${cleanUrl}/logs/comfyui?lines=${lines}`, 'GET');
      return data;
    } catch (e) {
      return null;
    }
  }

  static async mergeVideos(
    sidecarUrl: string,
    video1OrList: string | string[],
    video2?: string,
    outputFilename?: string
  ): Promise<{
    success: boolean;
    filename: string;
    size_mb: number;
    url: string;
    message: string;
  }> {
    const cleanUrl = sidecarUrl.replace(/\/+$/, '');
    const payload: any = {
      output_filename: outputFilename,
    };
    if (Array.isArray(video1OrList)) {
      payload.videos = video1OrList;
    } else {
      payload.video1 = video1OrList;
      payload.video2 = video2;
    }
    return this.proxyRequest(`${cleanUrl}/videos/merge`, 'POST', payload);
  }

  static async extractLastFrame(
    sidecarUrl: string,
    videoFilename: string,
    outputFilename?: string
  ): Promise<{
    success: boolean;
    filename: string;
    input_filename: string;
    url: string;
    message: string;
  }> {
    const cleanUrl = sidecarUrl.replace(/\/+$/, '');
    const payload = {
      video: videoFilename,
      output_filename: outputFilename,
    };
    return this.proxyRequest(`${cleanUrl}/videos/extract_last_frame`, 'POST', payload);
  }

  static async stageVideoToInput(
    sidecarUrl: string,
    videoFilename: string,
    targetFilename?: string
  ): Promise<{
    success: boolean;
    input_filename: string;
    size_mb?: number;
    message?: string;
  }> {
    const cleanUrl = sidecarUrl.replace(/\/+$/, '');
    return this.proxyRequest(`${cleanUrl}/videos/stage_to_input`, 'POST', {
      video: videoFilename,
      target_filename: targetFilename,
    });
  }

  static getDirectRemoteMediaUrl(baseUrl: string, filename: string, subfolder: string = '', type: string = 'output') {
    const cleanUrl = baseUrl.replace(/\/+$/, '');
    const params = new URLSearchParams({ filename, subfolder, type });
    return `${cleanUrl}/view?${params.toString()}`;
  }

  static getMediaUrl(baseUrl: string, filename: string, subfolder: string = '', type: string = 'output') {
    const remoteUrl = this.getDirectRemoteMediaUrl(baseUrl, filename, subfolder, type);
    return `/api/proxy?targetUrl=${encodeURIComponent(remoteUrl)}`;
  }

  /**
   * Automatically saves the rendered video/image silently to:
   * 1. Local project `outputs/` directory (when running locally on PC)
   * 2. If server disk save is unavailable, keeps an in-memory Blob URL for preview;
   *    the user downloads manually via the gallery Download button.
   */
  static async saveVideoToLocalAndBrowser(
    baseUrl: string,
    filename: string,
    subfolder: string = '',
    type: string = 'output',
    metadata?: any
  ): Promise<{ finalVideoUrl: string; savedToDisk: boolean; localPath?: string; savedFilename?: string }> {
    const remoteUrl = this.getDirectRemoteMediaUrl(baseUrl, filename, subfolder, type);
    const proxyMediaUrl = this.getMediaUrl(baseUrl, filename, subfolder, type);
    let finalVideoUrl = proxyMediaUrl;
    let savedToDisk = false;
    let localPath: string | undefined = undefined;
    let savedFilename: string | undefined = undefined;

    // 1. Try saving directly to local project `outputs/` folder via Next.js server API
    try {
      const saveRes = await fetch('/api/gdrive-videos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ remoteUrl, filename, metadata }),
      });
      if (saveRes.ok) {
        const saveData = await saveRes.json();
        if (saveData.savedLocally && saveData.localUrl) {
          finalVideoUrl = saveData.localUrl;
          savedToDisk = true;
          localPath = saveData.localPath;
          savedFilename = typeof saveData.filename === 'string' ? saveData.filename : undefined;
        }
      }
    } catch (e) {
      console.warn('Could not save directly to server disk, keeping in-memory copy:', e);
    }

    // 2. Fallback when server disk save is unavailable (e.g. Vercel): keep an in-memory blob copy for preview/manual download only — never auto-download.
    if (!savedToDisk) {
      try {
        const mediaRes = await fetch(proxyMediaUrl);
        if (mediaRes.ok) {
          const blob = await mediaRes.blob();
          const blobUrl = URL.createObjectURL(blob);
          finalVideoUrl = blobUrl;
        }
      } catch (e) {
        console.warn('Blob fallback fetch failed:', e);
      }
    }

    return { finalVideoUrl, savedToDisk, localPath, savedFilename };
  }

  /**
   * Upload media file (Image or Video) to ComfyUI input directory.
   * Works for both Local ComfyUI (127.0.0.1:8188) and Cloud/Colab (Cloudflare tunnel).
   */
  static async uploadMedia(baseUrl: string, file: File, subfolder: string = ''): Promise<string> {
    const cleanUrl = baseUrl.replace(/\/+$/, '');

    // 1. Try direct upload first (bypasses Vercel 4.5MB payload limit completely if CORS is enabled)
    try {
      const directForm = new FormData();
      directForm.append('image', file);
      directForm.append('overwrite', 'true');
      if (subfolder) directForm.append('subfolder', subfolder);

      const directRes = await fetch(`${cleanUrl}/upload/image`, {
        method: 'POST',
        body: directForm,
      });

      if (directRes.ok) {
        const data = await directRes.json();
        if (data.subfolder && data.subfolder.trim() !== '') {
          return `${data.subfolder}/${data.name}`;
        }
        return data.name || file.name;
      }
    } catch {
      // Direct upload blocked by CORS or network, proceed to proxy fallback below
    }

    // 2. Proxy upload fallback via /api/proxy
    const formData = new FormData();
    formData.append('targetUrl', `${cleanUrl}/upload/image`);
    formData.append('image', file);
    formData.append('overwrite', 'true');
    if (subfolder) {
      formData.append('subfolder', subfolder);
    }

    const res = await fetch('/api/proxy', {
      method: 'POST',
      body: formData,
    });

    if (!res.ok) {
      if (res.status === 413) {
        throw new Error(`ไฟล์ (${file.name}) มีขนาดใหญ่เกินไป (> 4.5 MB) ซึ่งติดขีดจำกัดของ Vercel Cloud กรุณาลดขนาดไฟล์ภาพหรือวิดีโอก่อนอัปโหลดครับ`);
      }
      if (res.status === 401) {
        throw new Error('เซสชันความปลอดภัยหมดอายุ กรุณารีเฟรชหน้าเว็บหรือเข้าสู่ระบบใหม่อีกครั้งครับ');
      }
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `ไม่สามารถอัปโหลดไฟล์ (${file.name}) ไปยัง ComfyUI ได้ (HTTP ${res.status})`);
    }
    const data = await res.json();
    if (data.subfolder && data.subfolder.trim() !== '') {
      return `${data.subfolder}/${data.name}`;
    }
    return data.name || file.name;
  }

  static async uploadImage(baseUrl: string, file: File): Promise<string> {
    return this.uploadMedia(baseUrl, file);
  }

  /**
   * Ask ComfyUI to unload cached models from GPU VRAM (e.g., before running Tela Engine on L4 24GB).
   */
  static async freeComfyVram(baseUrl: string): Promise<void> {
    try {
      const cleanUrl = baseUrl.replace(/\/+$/, '');
      await this.proxyRequest(`${cleanUrl}/free`, 'POST', {
        unload_models: true,
        free_memory: true,
      });
    } catch {
      // Non-fatal: ComfyUI may not have anything loaded yet
    }
  }

  /**
   * Ask Tela Engine (127.0.0.1:8765) via ComfyUI's TelaFreeVRAM node to park/free GPU VRAM
   * before running ComfyUI Native jobs (e.g., RelayVSR 4K Upscaler / Image / Native Video).
   */
  static async freeTelaVram(baseUrl: string): Promise<void> {
    try {
      const res = await this.submitPrompt(baseUrl, {
        tela_free: {
          class_type: 'TelaFreeVRAM',
          inputs: {
            server_url: 'http://127.0.0.1:8765',
          },
        },
      });
      const promptId = res?.prompt_id;
      if (promptId) {
        for (let i = 0; i < 20; i++) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          const history = await this.getHistory(baseUrl, promptId);
          if (history && history[promptId]) {
            break;
          }
        }
      }
    } catch {
      // Non-fatal: Tela Engine may not be installed or running
    }
  }

  /**
   * Ask Colab Sidecar to perform a hard switch between Tela Engine and ComfyUI Native,
   * stopping/freeing the opposite engine for 100% VRAM availability and auto-starting Tela when needed.
   * Returns true if Sidecar handled the switch, false if unavailable (caller should fall back to soft /free).
   */
  static async prepareEngine(sidecarUrl: string, target: 'tela' | 'comfy'): Promise<boolean> {
    if (!sidecarUrl) return false;
    try {
      const cleanUrl = sidecarUrl.replace(/\/+$/, '');
      await this.proxyRequest(`${cleanUrl}/engine/prepare/${target}`, 'POST', {});
      return true;
    } catch {
      return false;
    }
  }

  static async downloadReferenceVideoFromUrl(
    sidecarUrl: string,
    url: string,
    startSeconds?: number,
    durationSeconds?: number,
    cookiesFromBrowser?: string
  ): Promise<{
    success: boolean;
    input_filename: string;
    preview_path: string;
    title?: string;
    duration_seconds?: number | null;
    width?: number | null;
    height?: number | null;
    size_mb?: number;
  }> {
    const cleanUrl = sidecarUrl.replace(/\/+$/, '');
    const payload: Record<string, any> = {
      url,
      start_seconds: startSeconds ?? 0,
    };
    if (durationSeconds && durationSeconds > 0) {
      payload.duration_seconds = durationSeconds;
    }
    if (cookiesFromBrowser && cookiesFromBrowser.trim()) {
      payload.cookies_from_browser = cookiesFromBrowser.trim();
    }
    return this.proxyRequest(`${cleanUrl}/videos/download_url`, 'POST', payload);
  }
}
