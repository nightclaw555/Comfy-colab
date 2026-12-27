import { PromptConfig } from '../types';

export function buildComfyPrompt(config: PromptConfig): Record<string, any> {
  const mode = config.taskMode || (config.modelEngine as any) || 'tiktok';

  if (mode === 'nsfw_image') {
    if (config.nsfwImageEngine === 'minimax_4k_nsfw') {
      return buildImageGenWorkflow(config, true);
    }
    return buildQwen21UncensoredWorkflow(config);
  }
  if (mode === 'image_gen' || config.mode === 't2i' || config.mode === 'i2i') {
    if (config.normalImageEngine === 'qwen21') {
      return buildQwen21UncensoredWorkflow(config);
    }
    return buildImageGenWorkflow(config, false);
  }
  if (mode === 'nsfw_motion') {
    return buildNsfwMotionWorkflow(config);
  }
  if (mode === 'music_video') {
    return buildMusicVideoWorkflow(config);
  }
  if (mode === 'video_upscale_4k') {
    return buildVideoUpscale4KWorkflow(config);
  }
  // Default to TikTok Ads workflow
  return buildTikTokWorkflow(config);
}

// -------------------------------------------------------------
// Common Utilities for MiniMax-H3
// -------------------------------------------------------------
/**
 * Snap target frame count to the MiniMax H3 valid grid: (17k + 5) at 24fps.
 * Examples: 56 (~2.3s), 73 (~3.0s), 124 (~5.2s), 243 (~10.1s), 260 (~10.8s), 277 (~11.5s), 362 (~15.1s), 481 (~20.0s), 719 (~30.0s)
 */
export function snapFramesToMiniMaxGrid(targetFrames: number): number {
  const raw = Number.isFinite(targetFrames) && targetFrames > 0 ? targetFrames : 124;
  const k = Math.max(3, Math.round((raw - 5) / 17));
  return Math.min(719, 17 * k + 5);
}

function prepareMiniMaxCommon(config: PromptConfig, isNaturalMaster: boolean, isMusicVideo: boolean) {
  const seed = config.randomizeSeed
    ? Math.floor(Math.random() * 9007199254740991)
    : (config.seed || 42);

  const DEFAULT_AMBIENT =
    isNaturalMaster && !isMusicVideo
      ? 'subtle realistic indoor room tone, faint natural everyday ambient acoustics, soft footsteps and light fabric rustle, clean unedited microphone stereo, no background music'
      : 'subtle natural ambient sound, gentle cinematic background atmosphere, clean high fidelity stereo, calm peaceful acoustics, no harsh noise';
  const effectiveAudio =
    config.audioPrompt && config.audioPrompt.trim()
      ? config.audioPrompt.trim()
      : DEFAULT_AMBIENT;
  const promptText = `${config.positivePrompt}\n\nAudio: ${effectiveAudio}`;

  // MiniMax H3 resolution constraint: multiples of 32, max 1344 on long edge
  let safeWidth = Math.max(256, Math.floor(config.width / 32) * 32);
  let safeHeight = Math.max(256, Math.floor(config.height / 32) * 32);
  if (safeWidth > 1344) safeWidth = 1344;
  if (safeHeight > 1344) safeHeight = 1344;

  // MiniMax H3 frame length constraint: exact (17k + 5) grid at 24fps
  const safeLength = snapFramesToMiniMaxGrid(config.frames);

  return { seed, promptText, safeWidth, safeHeight, safeLength };
}

interface MiniMaxVideoOptions {
  filenamePrefix: string;
  allowUncensoredLora?: boolean;
  isMusicVideo?: boolean;
}

/**
 * Shared MiniMax-H3 Video Graph Builder supporting:
 * 1. Quality Profiles:
 *    - `natural_master` (or turboLoraStrength === 0): Base Non-Turbo FL2VA/REF2VA with official
 *      `KSamplerSelect` ("res_multistep") + 20-30 steps for full-body coupled micro-motion & natural color.
 *    - `turbo_fast`: 8-step `minimax_h3_turbo_v4_step600_ema.safetensors` + native `KSamplerSelect` ("euler").
 * 2. Reference Modes:
 *    - `i2v_first_frame` (default): `MiniMaxH3ImageToVideo` with `first_frame` + optional `last_frame` (FL2VA).
 *    - `r2v_character_ref` (or reference video attached): official `MiniMaxH3ReferenceToVideo`
 *      (`ref_images.ref_image_0` / `ref_videos.ref_video_0`) so character identity stays locked while
 *      the entire body moves freely from Frame 1 without first-frame pixel stickiness.
 */
function makeRunTag(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const yy = String(now.getFullYear()).slice(-2);
  return `${yy}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function buildTelaMiniMaxVideoGraph(
  config: PromptConfig,
  options: MiniMaxVideoOptions
): Record<string, any> {
  const hasReferenceVideo = Boolean(
    config.referenceVideoFilename && config.referenceVideoFilename.trim() !== ''
  );
  const hasInputImage =
    (config.mode === 'i2v' || hasReferenceVideo) &&
    Boolean(
      config.inputImageFilename &&
        config.inputImageFilename.trim() !== '' &&
        config.inputImageFilename !== 'input.png'
    );
  const hasLastFrame =
    hasInputImage &&
    Boolean(
      config.lastFrameImageFilename &&
        config.lastFrameImageFilename.trim() !== '' &&
        config.lastFrameImageFilename !== 'input.png'
    );

  const useR2vNode =
    hasReferenceVideo || (hasInputImage && config.videoRefMode === 'r2v_character_ref');

  const turboStrength = config.turboLoraStrength ?? 1.0;
  const isNaturalMaster =
    config.videoQualityProfile === 'natural_master' || turboStrength <= 0;

  const { seed, promptText, safeWidth, safeHeight, safeLength } = prepareMiniMaxCommon(
    config,
    isNaturalMaster,
    Boolean(options.isMusicVideo)
  );
  // TelaVideoRender clamps seed to 32-bit unsigned integer (0..0xFFFFFFFF)
  const telaSeed = Math.abs(Math.floor(seed)) % 0xffffffff;

  const telaAudioMode: 'generate' | 'forced' | 'none' =
    config.telaAudioMode || (hasReferenceVideo ? 'forced' : 'generate');

  // When audio is 'forced' (locked to reference video) or 'none', do NOT append an ambient Audio: block
  let effectivePrompt =
    telaAudioMode === 'generate' ? promptText : (config.positivePrompt || '').trim();
  if (useR2vNode && hasInputImage && !/<Picture\s+\d+>/i.test(effectivePrompt)) {
    effectivePrompt = hasReferenceVideo
      ? `Use <Picture 1> as the character reference, preserving exact face, hair, and natural body proportions, while following the exact motion, choreography, and timing of the reference video. ${effectivePrompt}`
      : `Use <Picture 1> as the character reference, preserving exact face, hair, and natural body proportions. ${effectivePrompt}`;
  }

  const uncensoredStrength = options.allowUncensoredLora
    ? (config.uncensoredLoraStrength ?? 0.5)
    : 0;
  const useUncensoredLora = options.allowUncensoredLora && uncensoredStrength > 0;

  const baseUnetName = 'Minimax-h3_Singularity_ref2va_v3_pruned_int8.safetensors';

  const effectiveSteps = isNaturalMaster
    ? config.steps && config.steps >= 16
      ? config.steps
      : 24
    : config.steps && config.steps >= 4
    ? config.steps
    : 8;

  const useContextWindows = Boolean(config.enableContextWindows) || safeLength > 362;
  const rawWinLen = config.contextWindowLength || 124;
  const ctxLen = Math.max(56, 17 * Math.round((rawWinLen - 5) / 17) + 5);

  // NOTE: tela serve rejects `option 'lora' is not allowed over HTTP` on /v1/videos.
  // LoRAs for Tela must be loaded at `tela serve` startup via `--lora`, not per-request over HTTP.
  const extraOptions: string[] = [];

  // Tela rejects multistep samplers with blended windowing; use euler when windowed
  const telaSampler = useContextWindows
    ? 'euler'
    : isNaturalMaster
    ? 'res_multistep'
    : 'euler';

  const sparkEnabled = config.enableSparkAttention !== false;
  const sparkTopk = sparkEnabled
    ? Number((Math.max(5, Math.min(95, config.sparkKeepPercent ?? 20)) / 100).toFixed(2))
    : 0.0;

  const graph: Record<string, any> = {
    "132": {
      "class_type": "TelaServerConfig",
      "inputs": {
        "server_url": "http://127.0.0.1:8765",
        "model": baseUnetName,
        "api_key": ""
      }
    },
    "133": {
      "class_type": "TelaAdvancedOptions",
      "inputs": {
        "sampler": telaSampler,
        "shift": "",
        "knots": "",
        "spark": sparkEnabled ? "on" : "off",
        "spark_topk": sparkTopk,
        "step_cache": useContextWindows ? "off" : (config.telaStepCache || ""),
        "ref_tokens": "",
        "ref_cache": "",
        "extra_options": extraOptions.join("\n")
      }
    },
    "131": {
      "class_type": "TelaVideoRender",
      "inputs": {
        "server_url": "http://127.0.0.1:8765",
        "prompt": effectivePrompt,
        "size": `${safeWidth}x${safeHeight}`,
        "frames": safeLength,
        "seed": telaSeed,
        "audio": telaAudioMode,
        "model": baseUnetName,
        "quant": "",
        "steps": effectiveSteps,
        "cfg": 1.0,
        "poll_interval_s": 0.5,
        "output_path": "",
        "prompt_neg": "",
        "seconds": 0.0,
        "server": ["132", 0],
        "advanced": ["133", 0],
        "remake": false,
        "pins": "",
        "keyframe_until": 0.0,
        "window_frames": useContextWindows ? ctxLen : 0,
        "window_overlap": useContextWindows ? 39 : 0,
        "window_blend": useContextWindows ? "warmup" : "",
        "window_rope": useContextWindows ? "local" : "",
        "crf": -1,
        "pix_fmt": "",
        "decode_tensors": true
      }
    },
    "130": {
      "class_type": "CreateVideo",
      "inputs": {
        "fps": 24,
        "audio_fps": 8,
        "images": ["131", 1],
        "audio": ["131", 2]
      }
    },
    "92": {
      "class_type": "SaveVideo",
      "inputs": {
        "filename_prefix": `${options.filenamePrefix}_Tela${isNaturalMaster ? '_Natural' : ''}_${makeRunTag()}`,
        "format": "auto",
        "codec": "auto",
        "video": ["130", 0]
      }
    },
    "139_free": {
      "class_type": "TelaFreeVRAM",
      "inputs": {
        "server_url": "http://127.0.0.1:8765",
        "server": ["132", 0],
        "trigger": ["131", 0]
      }
    }
  };

  if (useR2vNode) {
    if (hasInputImage && config.inputImageFilename) {
      graph["140"] = {
        "class_type": "LoadImage",
        "inputs": {
          "image": config.inputImageFilename
        }
      };
    }
    if ((hasInputImage && config.inputImageFilename) || (hasReferenceVideo && config.referenceVideoFilename)) {
      const refsInputs: Record<string, any> = {
        "image_size": "",
        "prompt_only": false,
        "window": "",
        "video_path": hasReferenceVideo && config.referenceVideoFilename
          ? `input/${config.referenceVideoFilename}`
          : "",
        "refmod": ""
      };
      if (hasInputImage && config.inputImageFilename) {
        refsInputs["image"] = ["140", 0];
      }
      graph["139"] = {
        "class_type": "TelaRefs",
        "inputs": refsInputs
      };
      graph["131"]["inputs"]["refs"] = ["139", 0];
    }
  } else {
    if (hasInputImage && config.inputImageFilename) {
      graph["140"] = {
        "class_type": "LoadImage",
        "inputs": {
          "image": config.inputImageFilename
        }
      };
      graph["131"]["inputs"]["first_frame"] = ["140", 0];
    }
    if (hasLastFrame && config.lastFrameImageFilename) {
      graph["142"] = {
        "class_type": "LoadImage",
        "inputs": {
          "image": config.lastFrameImageFilename
        }
      };
      graph["131"]["inputs"]["last_frame"] = ["142", 0];
    }
  }

  return graph;
}

function buildMiniMaxVideoGraph(
  config: PromptConfig,
  options: MiniMaxVideoOptions
): Record<string, any> {
  if (config.videoRenderEngine !== 'comfy_native') {
    return buildTelaMiniMaxVideoGraph(config, options);
  }
  const hasInputImage =
    config.mode === 'i2v' &&
    Boolean(
      config.inputImageFilename &&
        config.inputImageFilename.trim() !== '' &&
        config.inputImageFilename !== 'input.png'
    );
  const hasLastFrame =
    hasInputImage &&
    Boolean(
      config.lastFrameImageFilename &&
        config.lastFrameImageFilename.trim() !== '' &&
        config.lastFrameImageFilename !== 'input.png'
    );
  const hasReferenceVideo = Boolean(
    config.referenceVideoFilename && config.referenceVideoFilename.trim() !== ''
  );

  // Use native MiniMaxH3ReferenceToVideo when user explicitly selects R2V character-ref mode
  // (with an image) OR attaches a reference motion video.
  const useR2vNode =
    hasReferenceVideo || (hasInputImage && config.videoRefMode === 'r2v_character_ref');

  const turboStrength = config.turboLoraStrength ?? 1.0;
  const isNaturalMaster =
    config.videoQualityProfile === 'natural_master' || turboStrength <= 0;

  const { seed, promptText, safeWidth, safeHeight, safeLength } = prepareMiniMaxCommon(
    config,
    isNaturalMaster,
    Boolean(options.isMusicVideo)
  );

  // Auto-reference <Picture 1> in R2V mode if the user did not write it explicitly
  let effectivePrompt = promptText;
  if (useR2vNode && hasInputImage && !/<Picture\s+\d+>/i.test(effectivePrompt)) {
    effectivePrompt = `Use <Picture 1> as the character reference, preserving exact face, hair, and natural body proportions. ${effectivePrompt}`;
  }

  const uncensoredStrength = options.allowUncensoredLora
    ? (config.uncensoredLoraStrength ?? 0.5)
    : 0;
  const useUncensoredLora = options.allowUncensoredLora && uncensoredStrength > 0;

  // Checkpoint selection:
  // - Pure FL2VA for clean I2V / T2V color & skin realism
  // - Pure official REF2VA or Hybrid FL2VA+REF2VA when R2V / Reference Video is active
  const baseUnetName = 'Minimax-h3_Singularity_ref2va_v3_pruned_int8.safetensors';

  // Model wiring chain:
  // "127" (UNETLoader) -> optional "134" (Turbo LoRA) -> optional "136" (MysticXXX LoRA)
  // -> optional "137" (BlockSparseAttention / Spark-Attn) -> optional "138" (MiniMaxH3ContextWindows)
  const useTurboLora = !isNaturalMaster;
  const postTurboNode = useTurboLora ? '134' : '127';
  const postLoraNode = useUncensoredLora ? '136' : postTurboNode;
  const useSparkAttention = Boolean(config.enableSparkAttention);
  const useContextWindows = Boolean(config.enableContextWindows) || safeLength > 362;
  let activeModelNode = postLoraNode;
  if (useSparkAttention) activeModelNode = '137';
  if (useContextWindows) activeModelNode = '138';

  const effectiveSteps = isNaturalMaster
    ? config.steps && config.steps >= 16
      ? config.steps
      : 24
    : config.steps && config.steps >= 4
    ? config.steps
    : 8;

  const graph: Record<string, any> = {
    // Video VAE
    "119": {
      "class_type": "VAELoader",
      "inputs": {
        "vae_name": "minimax_h3_video_vae_fp16.safetensors"
      }
    },
    // Audio VAE
    "120": {
      "class_type": "VAELoader",
      "inputs": {
        "vae_name": "minimax_h3_audio_vae_fp32.safetensors"
      }
    },
    // Audio Decoder
    "121": {
      "class_type": "VAEDecodeAudio",
      "inputs": {
        "samples": ["125", 0],
        "vae": ["120", 0]
      }
    },
    // Video Decoder
    "122": {
      "class_type": "VAEDecode",
      "inputs": {
        "samples": ["125", 0],
        "vae": ["119", 0]
      }
    },
    // Base Diffusion Model
    "127": {
      "class_type": "UNETLoader",
      "inputs": {
        "unet_name": baseUnetName,
        "weight_dtype": "default"
      }
    },
    // Text Encoder (Qwen3-VL 32B)
    "128": {
      "class_type": "CLIPLoader",
      "inputs": {
        "clip_name": "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
        "type": "minimax",
        "device": "default"
      }
    },
    // Joint Conditioning & Latent Generator (I2V/FL2VA or R2V)
    "131": useR2vNode
      ? {
          "class_type": "MiniMaxH3ReferenceToVideo",
          "inputs": {
            "prompt": effectivePrompt,
            "width": safeWidth,
            "height": safeHeight,
            "length": safeLength,
            "ref_image_size": "match",
            "clip": ["128", 0],
            "vae": ["119", 0],
            "audio_vae": ["120", 0]
          }
        }
      : {
          "class_type": "MiniMaxH3ImageToVideo",
          "inputs": {
            "prompt": effectivePrompt,
            "width": safeWidth,
            "height": safeHeight,
            "length": safeLength,
            "clip": ["128", 0],
            "vae": ["119", 0]
          }
        },
    // Guider (MiniMax-H3 is natively CFG-distilled at 1.0)
    "126": {
      "class_type": "BasicGuider",
      "inputs": {
        "model": [activeModelNode, 0],
        "conditioning": ["131", 0]
      }
    },
    // Sampler: Native KSamplerSelect ("res_multistep" for Natural Master, "euler" for Turbo via ModelSamplingAV)
    "135": {
      "class_type": "KSamplerSelect",
      "inputs": {
        "sampler_name": isNaturalMaster ? "res_multistep" : "euler"
      }
    },
    // Noise Generator
    "129": {
      "class_type": "RandomNoise",
      "inputs": {
        "noise_seed": seed
      }
    },
    // Scheduler
    "124": {
      "class_type": "BasicScheduler",
      "inputs": {
        "scheduler": "simple",
        "steps": effectiveSteps,
        "denoise": 1.0,
        "model": [activeModelNode, 0]
      }
    },
    // Sampler Advanced
    "125": {
      "class_type": "SamplerCustomAdvanced",
      "inputs": {
        "noise": ["129", 0],
        "guider": ["126", 0],
        "sampler": ["135", 0],
        "sigmas": ["124", 0],
        "latent_image": ["131", 1]
      }
    },
    // Synced Video Container
    "130": {
      "class_type": "CreateVideo",
      "inputs": {
        "fps": 24,
        "audio_fps": 8,
        "images": ["122", 0],
        "audio": ["121", 0]
      }
    },
    // Save Video
    "92": {
      "class_type": "SaveVideo",
      "inputs": {
        "filename_prefix": isNaturalMaster
          ? `${options.filenamePrefix}_Natural_${makeRunTag()}`
          : `${options.filenamePrefix}_${makeRunTag()}`,
        "format": "auto",
        "codec": "auto",
        "video": ["130", 0]
      }
    }
  };

  // Optional Turbo LoRA v4 Step-600 EMA (only attached in turbo_fast mode)
  if (useTurboLora) {
    graph["134"] = {
      "class_type": "MiniMaxH3TurboLoRA",
      "inputs": {
        "model": ["127", 0],
        "lora_name": "minimax_h3_turbo_v4_step600_ema.safetensors",
        "strength": turboStrength || (useUncensoredLora ? 0.9 : 1.0),
        "low_vram": false
      }
    };
  }

  // Optional Uncensored / Anatomy Booster LoRA (MysticXXX)
  if (useUncensoredLora) {
    graph["136"] = {
      "class_type": "LoraLoaderModelOnly",
      "inputs": {
        "model": [postTurboNode, 0],
        "lora_name": "MysticXXX_MMH3-V4.safetensors",
        "strength_model": uncensoredStrength
      }
    };
  }

  // Optional ComfyUI v0.49.0 BlockSparseAttention (Spark-Attn training-free speedup)
  if (useSparkAttention) {
    const keepPct = Math.max(5, Math.min(95, config.sparkKeepPercent ?? 20.0));
    graph["137"] = {
      "class_type": "BlockSparseAttention",
      "inputs": {
        "model": [postLoraNode, 0],
        "selection": "spark-attn",
        "selection.keep_percent": keepPct,
        "start_percent": 0.0,
        "end_percent": 1.0,
        "dense_blocks": "",
        "min_tokens": 12288,
        "extra_tokens": 0,
        "sink_conditioning": useR2vNode ? "text_and_audio" : "exact_kv_and_rows",
        "verbose": false
      }
    };
  }

  // Optional ComfyUI v0.49.0 MiniMaxH3ContextWindows (Sequential window sampling for L4 24GB / Long Shots)
  if (useContextWindows) {
    const rawWinLen = config.contextWindowLength || 124;
    const ctxLen = Math.max(56, 17 * Math.round((rawWinLen - 5) / 17) + 5);
    const seqSteps =
      typeof config.contextSequentialSteps === 'number'
        ? Math.max(0, Math.min(effectiveSteps, Math.round(config.contextSequentialSteps)))
        : Math.max(1, Math.round(effectiveSteps * 0.6));
    graph["138"] = {
      "class_type": "MiniMaxH3ContextWindows",
      "inputs": {
        "model": [useSparkAttention ? "137" : postLoraNode, 0],
        "context_length": ctxLen,
        "context_overlap": 39,
        "fuse_method": "pyramid",
        "freenoise": true,
        "split_conds_to_windows": false,
        "sequential_steps": seqSteps,
        "carry_frames": 5
      }
    };
  }

  // Attach Primary Image (First Frame for I2V, or Reference Image 0 for R2V)
  if (hasInputImage && config.inputImageFilename) {
    graph["140"] = {
      "class_type": "LoadImage",
      "inputs": {
        "image": config.inputImageFilename
      }
    };
    if (useR2vNode) {
      graph["131"]["inputs"]["ref_images.ref_image_0"] = ["140", 0];
    } else {
      graph["131"]["inputs"]["first_frame"] = ["140", 0];
    }
  }

  // Attach Optional Last Frame for First-Last-Frame Interpolation (FL2VA) in I2V mode
  if (!useR2vNode && hasLastFrame && config.lastFrameImageFilename) {
    graph["142"] = {
      "class_type": "LoadImage",
      "inputs": {
        "image": config.lastFrameImageFilename
      }
    };
    graph["131"]["inputs"]["last_frame"] = ["142", 0];
  }

  // Attach Reference Video for R2V Motion Reference (100% Native ComfyUI Core nodes)
  if (useR2vNode && hasReferenceVideo && config.referenceVideoFilename) {
    graph["141"] = {
      "class_type": "LoadVideo",
      "inputs": {
        "file": config.referenceVideoFilename
      }
    };
    graph["143"] = {
      "class_type": "Video Slice",
      "inputs": {
        "video": ["141", 0],
        "start_time": 0.0,
        "duration": Number((safeLength / 24).toFixed(3)),
        "strict_duration": false
      }
    };
    graph["144"] = {
      "class_type": "GetVideoComponents",
      "inputs": {
        "video": ["143", 0]
      }
    };
    graph["145"] = {
      "class_type": "ImageScale",
      "inputs": {
        "image": ["144", 0],
        "upscale_method": "lanczos",
        "width": safeWidth,
        "height": safeHeight,
        "crop": "center"
      }
    };
    graph["131"]["inputs"]["ref_videos.ref_video_0"] = ["145", 0];
  }

  return graph;
}

// -------------------------------------------------------------
// 1. TikTok Commercial Ads Workflow (Turbo 8-step OR Natural Master 24-step)
// -------------------------------------------------------------
function buildTikTokWorkflow(config: PromptConfig): Record<string, any> {
  return buildMiniMaxVideoGraph(config, {
    filenamePrefix: 'video/TikTok_Ad',
    allowUncensoredLora: false,
    isMusicVideo: false,
  });
}

// -------------------------------------------------------------
// 2. NSFW Reference & Motion Mimic Workflow (FL2VA / REF2VA + MysticXXX)
// -------------------------------------------------------------
function buildNsfwMotionWorkflow(config: PromptConfig): Record<string, any> {
  return buildMiniMaxVideoGraph(config, {
    filenamePrefix: 'video/NSFW_Motion_Mimic',
    allowUncensoredLora: true,
    isMusicVideo: false,
  });
}

// -------------------------------------------------------------
// 3. Music Video Workflow (High Fidelity Cinematic + Precision Audio Sync)
// -------------------------------------------------------------
function buildMusicVideoWorkflow(config: PromptConfig): Record<string, any> {
  return buildMiniMaxVideoGraph(config, {
    filenamePrefix: 'video/Music_Video_Studio',
    allowUncensoredLora: false,
    isMusicVideo: true,
  });
}

// -------------------------------------------------------------
// 4. MiniMax-H3-Image Workflow (4K Ultra-HD Text-to-Image & Multi-Ref Edit in 6 Steps)
// -------------------------------------------------------------
function buildImageGenWorkflow(config: PromptConfig, enableUncensoredLora: boolean = false): Record<string, any> {
  const seed = config.randomizeSeed
    ? Math.floor(Math.random() * 9007199254740991)
    : (config.seed || 42);

  // MiniMax-H3-Image supports native up to 4096x4096 (multiples of 32)
  let safeWidth = Math.max(512, Math.floor((config.width || 2048) / 32) * 32);
  let safeHeight = Math.max(512, Math.floor((config.height || 2048) / 32) * 32);
  if (safeWidth > 4096) safeWidth = 4096;
  if (safeHeight > 4096) safeHeight = 4096;

  // L4 24GB default: INT8 ConvRot (~21GB). Only use BF16 if explicitly forced.
  let unetName = 'minimax_h3_image_pruned_int8_convrot.safetensors';
  if (config.imagePrecision === 'bf16_80gb') {
    unetName = 'minimax_h3_image_pruned_bf16.safetensors';
  }

  const useNsfwLora = enableUncensoredLora || config.taskMode === 'nsfw_image';
  const activeModelNode = useNsfwLora ? '12_lora' : '12';

  const hasInputImage =
    (config.mode === 'i2i' || config.mode === 'i2v') &&
    Boolean(
      config.inputImageFilename &&
        config.inputImageFilename.trim() !== '' &&
        config.inputImageFilename !== 'input.png'
    );

  const rawPrompt = (config.positivePrompt || '').trim();
  const effectivePrompt =
    hasInputImage && rawPrompt && !/<Picture\s+\d+>/i.test(rawPrompt)
      ? `Edit <Picture 1>. ${rawPrompt}`
      : rawPrompt;

  const graph: Record<string, any> = {
    // 24-Channel Image VAE
    "10": {
      "class_type": "VAELoader",
      "inputs": {
        "vae_name": "minimax_h3_image_vae_fp16.safetensors"
      }
    },
    // Shared Qwen3-VL 32B Text Encoder
    "11": {
      "class_type": "CLIPLoader",
      "inputs": {
        "clip_name": "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
        "type": "minimax",
        "device": "default"
      }
    },
    // MiniMax-H3-Image DiT (BF16 on A100 80GB / INT8 on 40GB-24GB via Colab Auto-Select & Alias)
    "12": {
      "class_type": "UNETLoader",
      "inputs": {
        "unet_name": unetName,
        "weight_dtype": "default"
      }
    },
    // Native MiniMaxH3ImageConditioning (T2I + Multi-Ref Image Editing)
    "13": {
      "class_type": "MiniMaxH3ImageConditioning",
      "inputs": {
        "prompt": effectivePrompt,
        "width": safeWidth,
        "height": safeHeight,
        "clip": ["11", 0],
        "vae": ["10", 0]
      }
    },
    // Guider (CFG-distilled at 1.0, no negative prompt needed)
    "14": {
      "class_type": "BasicGuider",
      "inputs": {
        "model": [activeModelNode, 0],
        "conditioning": ["13", 0]
      }
    },
    // Sampler (Euler for 6-step distilled PDD)
    "15": {
      "class_type": "KSamplerSelect",
      "inputs": {
        "sampler_name": "euler"
      }
    },
    // Noise
    "16": {
      "class_type": "RandomNoise",
      "inputs": {
        "noise_seed": seed
      }
    },
    // Scheduler (6 steps simple schedule)
    "17": {
      "class_type": "BasicScheduler",
      "inputs": {
        "scheduler": "simple",
        "steps": config.steps || 6,
        "denoise": 1.0,
        "model": [activeModelNode, 0]
      }
    },
    // Advanced Sampler
    "18": {
      "class_type": "SamplerCustomAdvanced",
      "inputs": {
        "noise": ["16", 0],
        "guider": ["14", 0],
        "sampler": ["15", 0],
        "sigmas": ["17", 0],
        "latent_image": ["13", 1]
      }
    },
    // Decode 24-channel Latent to RGB Image
    "19": {
      "class_type": "VAEDecode",
      "inputs": {
        "samples": ["18", 0],
        "vae": ["10", 0]
      }
    },
    // Save Ultra-HD Image
    "20": {
      "class_type": "SaveImage",
      "inputs": {
        "filename_prefix": useNsfwLora ? "image/NSFW_4K_MiniMax" : "image/MiniMax_H3_4K",
        "images": ["19", 0]
      }
    }
  };

  if (useNsfwLora) {
    graph["12_lora"] = {
      "class_type": "LoraLoaderModelOnly",
      "inputs": {
        "model": ["12", 0],
        "lora_name": "MysticXXX_MMH3-V4.safetensors",
        "strength_model": config.uncensoredLoraStrength ?? 0.85
      }
    };
  }

  // Image Editing / Reference Mode (if user attached an image)
  // MiniMaxH3ImageConditioning uses V3 Autogrow input "images" (images.image_1, images.image_2, ...)
  if (hasInputImage && config.inputImageFilename) {
    graph["21"] = {
      "class_type": "LoadImage",
      "inputs": {
        "image": config.inputImageFilename
      }
    };
    graph["13"]["inputs"]["images.image_1"] = ["21", 0];
  }

  return graph;
}

// -------------------------------------------------------------
// 5. NSFW Qwen-Image 2.1 Uncensored Workflow (Omni INT8 + Turbo 8-Step LoRA)
// -------------------------------------------------------------
function buildQwen21UncensoredWorkflow(config: PromptConfig): Record<string, any> {
  const seed = config.randomizeSeed
    ? Math.floor(Math.random() * 9007199254740991)
    : (config.seed || 42);

  // Qwen-Image 2.1 supports multiples of 32 from 512 up to native 2048
  const safeWidth = Math.max(512, Math.min(2048, Math.floor((config.width || 1024) / 32) * 32));
  const safeHeight = Math.max(512, Math.min(2048, Math.floor((config.height || 1536) / 32) * 32));

  const steps = config.steps && config.steps >= 4 ? config.steps : 8;
  const cfg = config.cfg && config.cfg >= 1.0 ? config.cfg : 1.0;

  const positiveText = (config.positivePrompt || '').trim();
  const rawNegative = (config.negativePrompt || '').trim();
  const isDefaultVideoNegative = /distorted audio|static noise|jitter/i.test(rawNegative);
  const negativeText = cfg > 1.0 ? (!rawNegative || isDefaultVideoNegative ? ' ' : rawNegative) : '';

  const hasInputImage =
    (config.mode === 'i2i' || config.mode === 'i2v') &&
    Boolean(
      config.inputImageFilename &&
        config.inputImageFilename.trim() !== '' &&
        config.inputImageFilename !== 'input.png'
    );

  const refMode = config.qwenRefMode || 'vision_ref';
  const usePixelLockEdit = hasInputImage && refMode === 'pixel_edit';
  const turboStrength = config.turboLoraStrength ?? 1.0;
  const useTurboLora = turboStrength > 0;
  const clipName = config.qwenClipName || 'qwen3vl_8b_int8_convrot.safetensors';

  const editResolution = hasInputImage ? (usePixelLockEdit ? 1024 : 640) : 1024;

  let fluxWidth = safeWidth;
  let fluxHeight = safeHeight;
  if (usePixelLockEdit) {
    if (config.inputImageWidth && config.inputImageHeight) {
      const ratio = config.inputImageWidth / config.inputImageHeight;
      fluxWidth = Math.max(32, Math.round(Math.sqrt(editResolution * editResolution * ratio) / 32) * 32);
      fluxHeight = Math.max(32, Math.round(Math.sqrt((editResolution * editResolution) / ratio) / 32) * 32);
    } else {
      fluxWidth = editResolution;
      fluxHeight = editResolution;
    }
  }

  let effectivePrompt = positiveText;
  if (hasInputImage && positiveText) {
    const alreadyReferencesImage =
      /<image\s*\d+>|reference|same\s+(woman|person|girl|man|model|character|subject)|\bedit\b/i.test(
        positiveText
      );
    if (alreadyReferencesImage) {
      effectivePrompt = ` ${positiveText}`;
    } else if (usePixelLockEdit) {
      effectivePrompt = ` Edit <image1>: ${positiveText}`;
    } else {
      effectivePrompt = ` Show the same adult person from <image1>, retaining their facial identity, hair, and age with natural realistic head-to-body proportions, respecting natural optical depth of field for the described lens so any subject outside the focal plane blurs consistently across both face and body, while completely replacing their original clothing, pose, lighting, and scene as follows: ${positiveText}`;
    }
  }

  const graph: Record<string, any> = {
    // Text Encoder (Abliterated or Standard Qwen3-VL 8B INT8 ConvRot)
    "3": {
      "class_type": "CLIPLoader",
      "inputs": {
        "clip_name": clipName,
        "type": "qwen_image",
        "device": "default"
      }
    },
    // Qwen-Image 2.1 VAE
    "4": {
      "class_type": "VAELoader",
      "inputs": {
        "vae_name": "qwen_image_2.1_vae_bf16.safetensors"
      }
    },
    // Native Qwen-Image 2.1 Conditioning (supports T2I, VLM Reference, and Pixel-Lock Edit)
    "5": {
      "class_type": "TextEncodeQwenImage21",
      "inputs": {
        "clip": ["3", 0],
        "prompt": effectivePrompt,
        "negative_prompt": negativeText,
        "resolution": editResolution
      }
    },
    // Qwen-Image 2.1 Uncensored Omni INT8 ConvRot UNET
    "10": {
      "class_type": "UNETLoader",
      "inputs": {
        "unet_name": "qwen-image-2.1-step90000-INT8-ConvRot-comfy.safetensors",
        "weight_dtype": "default"
      }
    },
    // KV Cache
    "12": {
      "class_type": "QwenImage21Cache",
      "inputs": {
        "model": [useTurboLora ? "11" : "10", 0],
        "device": "auto",
        "dtype": "default"
      }
    },
    // Flux Shift Sampling
    "13": {
      "class_type": "ModelSamplingFlux",
      "inputs": {
        "model": ["12", 0],
        "max_shift": 0.6935483870967742,
        "base_shift": 0.5,
        "width": fluxWidth,
        "height": fluxHeight
      }
    },
    // Sampler
    "14": {
      "class_type": "KSampler",
      "inputs": {
        "model": ["13", 0],
        "positive": ["5", 0],
        "negative": ["5", 1],
        "latent_image": usePixelLockEdit ? ["5", 2] : ["9", 0],
        "seed": seed,
        "steps": steps,
        "cfg": cfg,
        "sampler_name": "euler",
        "scheduler": "simple",
        "denoise": 1.0
      }
    },
    // Decode Latent to RGB Image
    "15": {
      "class_type": "VAEDecode",
      "inputs": {
        "samples": ["14", 0],
        "vae": ["4", 0]
      }
    },
    // Save Output Image
    "16": {
      "class_type": "SaveImage",
      "inputs": {
        "filename_prefix":
          config.taskMode === 'nsfw_image'
            ? "image/NSFW_Qwen21_Uncensored"
            : "image/Qwen21_Image",
        "images": ["15", 0]
      }
    }
  };

  if (useTurboLora) {
    // 8-Step Turbo Acceleration LoRA
    graph["11"] = {
      "class_type": "LoraLoaderModelOnly",
      "inputs": {
        "model": ["10", 0],
        "lora_name": "chatrlabs-omni-turbo-8step-fp32.safetensors",
        "strength_model": turboStrength
      }
    };
  }

  if (hasInputImage) {
    graph["1"] = {
      "class_type": "LoadImage",
      "inputs": {
        "image": config.inputImageFilename
      }
    };
    graph["2"] = {
      "class_type": "JoinImageWithAlpha",
      "inputs": {
        "image": ["1", 0],
        "alpha": ["1", 1]
      }
    };
    graph["5"]["inputs"]["images.image_1"] = ["2", 0];
    // Always connect VAE so Qwen-Image 2.1 uses its trained reference_latents pathway (keep_vision=False).
    // Character-ref mode uses resolution=640 + EmptyLatentImage for free pose/outfit/NSFW generation & fast L4 VRAM residency;
    // Direct-edit mode uses resolution=1024 + node 5 latent output to preserve original framing.
    graph["5"]["inputs"]["vae"] = ["4", 0];
  }

  if (!usePixelLockEdit) {
    graph["9"] = {
      "class_type": "EmptyLatentImage",
      "inputs": {
        "width": safeWidth,
        "height": safeHeight,
        "batch_size": 1
      }
    };
  }

  return graph;
}

// -------------------------------------------------------------
// 6. Studio 4K Video Upscaler (RelayVSR 2x/4x & SeedVR2 7B Sharp)
// -------------------------------------------------------------
function buildVideoUpscale4KWorkflow(config: PromptConfig): Record<string, any> {
  const sourceFile = (config.upscaleSourceFilename || config.referenceVideoFilename || '').trim();
  if (!sourceFile) {
    throw new Error('ไม่พบไฟล์วิดีโอต้นฉบับสำหรับอัปสเกล 4K');
  }

  const engine = config.upscalerEngine || 'relayvsr_x2';
  const seed = config.randomizeSeed
    ? Math.floor(Math.random() * 9007199254740991)
    : (config.seed || 42);
  const crf =
    typeof config.upscaleCrf === 'number'
      ? Math.max(0, Math.min(51, Math.round(config.upscaleCrf)))
      : 14;

  if (engine === 'relayvsr_x2' || engine === 'relayvsr_x4') {
    const isX4 = engine === 'relayvsr_x4';
    const unetName = isX4
      ? 'relayvsr_x4_int8_convrot.safetensors'
      : 'relayvsr_x2_lightx2v_int8_convrot.safetensors';
    const vaeName = isX4
      ? 'relayvsr_flash_vae_x4_fp32.safetensors'
      : 'relayvsr_flash_vae_x2_fp32.safetensors';
    const detail =
      typeof config.upscaleDetail === 'number'
        ? Math.max(0, Math.min(1, config.upscaleDetail))
        : 1.0;

    return {
      "1": {
        "class_type": "LoadVideo",
        "inputs": {
          "file": sourceFile
        }
      },
      "2": {
        "class_type": "GetVideoComponents",
        "inputs": {
          "video": ["1", 0]
        }
      },
      "4": {
        "class_type": "UNETLoader",
        "inputs": {
          "unet_name": unetName,
          "weight_dtype": "default"
        }
      },
      "5": {
        "class_type": "RelayVSRConditioning",
        "inputs": {
          "model": ["4", 0],
          "images": ["2", 0]
        }
      },
      "6": {
        "class_type": "KSampler",
        "inputs": {
          "seed": seed,
          "steps": 1,
          "cfg": 1.0,
          "sampler_name": "euler",
          "scheduler": "simple",
          "denoise": 1.0,
          "model": ["4", 0],
          "positive": ["5", 0],
          "negative": ["5", 0],
          "latent_image": ["5", 1]
        }
      },
      "7": {
        "class_type": "VAELoader",
        "inputs": {
          "vae_name": vaeName
        }
      },
      "104": {
        "class_type": "VSRDecode",
        "inputs": {
          "vae": ["7", 0],
          "samples": ["6", 0],
          "images": ["2", 0],
          "detail": detail
        }
      },
      "105": {
        "class_type": "CreateVideo",
        "inputs": {
          "images": ["104", 0],
          "audio": ["2", 1],
          "fps": ["2", 2],
          "bit_depth": "auto",
          "color_space": "sRGB",
          "chroma_subsampling": "auto",
          "codec": "none"
        }
      },
      "106": {
        "class_type": "SaveVideo",
        "inputs": {
          "video": ["105", 0],
          "filename_prefix": isX4 ? "video/Studio_4K_RelayVSR4x" : "video/Studio_2K_RelayVSR2x",
          "format": "mp4",
          "format.codec": "h264",
          "format.codec.encoding": "re-encode",
          "format.codec.encoding.crf": crf
        }
      }
    };
  }

  // SeedVR2 7B Sharp INT8 (2x or 3x) with automatic VRAM temporal chunking
  const scaleBy = engine === 'seedvr2_7b_3x' ? 3.0 : 2.0;
  const colorFix = config.upscaleColorFix || 'lab';

  return {
    "1": {
      "class_type": "LoadVideo",
      "inputs": {
        "file": sourceFile
      }
    },
    "74": {
      "class_type": "GetVideoComponents",
      "inputs": {
        "video": ["1", 0]
      }
    },
    "57": {
      "class_type": "ImageScaleBy",
      "inputs": {
        "image": ["74", 0],
        "upscale_method": "lanczos",
        "scale_by": scaleBy
      }
    },
    "58": {
      "class_type": "SeedVR2Preprocess",
      "inputs": {
        "resized_images": ["57", 0]
      }
    },
    "51": {
      "class_type": "VAELoader",
      "inputs": {
        "vae_name": "seedvr2_ema_vae_fp16.safetensors"
      }
    },
    "52": {
      "class_type": "UNETLoader",
      "inputs": {
        "unet_name": "seedvr2_7b_sharp_int8_convrot.safetensors",
        "weight_dtype": "default"
      }
    },
    "48": {
      "class_type": "VAEEncodeTiled",
      "inputs": {
        "pixels": ["58", 0],
        "vae": ["51", 0],
        "tile_size": 512,
        "overlap": 64,
        "temporal_size": 16,
        "temporal_overlap": 4
      }
    },
    "99": {
      "class_type": "SeedVR2TemporalChunk",
      "inputs": {
        "latent": ["48", 0],
        "temporal_overlap": 1,
        "chunking_mode": "auto"
      }
    },
    "61": {
      "class_type": "SeedVR2Conditioning",
      "inputs": {
        "model": ["52", 0],
        "vae_conditioning": ["99", 0]
      }
    },
    "54": {
      "class_type": "KSampler",
      "inputs": {
        "seed": seed,
        "steps": 1,
        "cfg": 1.0,
        "sampler_name": "euler",
        "scheduler": "simple",
        "denoise": 1.0,
        "model": ["52", 0],
        "positive": ["61", 0],
        "negative": ["61", 1],
        "latent_image": ["99", 0]
      }
    },
    "100": {
      "class_type": "SeedVR2TemporalMerge",
      "inputs": {
        "latents": ["54", 0],
        "temporal_overlap": ["99", 1]
      }
    },
    "55": {
      "class_type": "VAEDecodeTiled",
      "inputs": {
        "samples": ["100", 0],
        "vae": ["51", 0],
        "tile_size": 512,
        "overlap": 64,
        "temporal_size": 16,
        "temporal_overlap": 4
      }
    },
    "59": {
      "class_type": "SeedVR2PostProcessing",
      "inputs": {
        "images": ["55", 0],
        "original_resized_images": ["57", 0],
        "color_correction_method": colorFix
      }
    },
    "75": {
      "class_type": "CreateVideo",
      "inputs": {
        "images": ["59", 0],
        "audio": ["74", 1],
        "fps": ["74", 2],
        "bit_depth": "auto",
        "color_space": "sRGB",
        "chroma_subsampling": "auto",
        "codec": "none"
      }
    },
    "76": {
      "class_type": "SaveVideo",
      "inputs": {
        "video": ["75", 0],
        "filename_prefix": scaleBy >= 3 ? "video/Studio_4K_SeedVR2_7B" : "video/Studio_2K_SeedVR2_7B",
        "format": "mp4",
        "format.codec": "h264",
        "format.codec.encoding": "re-encode",
        "format.codec.encoding.crf": crf
      }
    }
  };
}
