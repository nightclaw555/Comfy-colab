#!/usr/bin/env python3
"""Offline OpenCV GrabCut foreground cutout for Manga Pop-out panels."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image


def extract_popout_rgba(input_path: Path, output_path: Path, feather_px: int = 2) -> Path:
    img_bgr = cv2.imread(str(input_path), cv2.IMREAD_COLOR)
    if img_bgr is None:
        raise FileNotFoundError(f"Cannot read image: {input_path}")

    h, w = img_bgr.shape[:2]
    mask = np.full((h, w), cv2.GC_PR_BGD, dtype=np.uint8)
    bx = max(4, int(w * 0.04))
    by = max(4, int(h * 0.03))
    mask[:by, :] = cv2.GC_BGD
    mask[:, :bx] = cv2.GC_BGD
    mask[:, w - bx :] = cv2.GC_BGD
    mask[by + 1 : int(h * 0.96), bx + 1 : w - bx - 1] = cv2.GC_PR_FGD
    mask[int(h * 0.18) : int(h * 0.72), int(w * 0.32) : int(w * 0.68)] = cv2.GC_FGD

    bgd = np.zeros((1, 65), np.float64)
    fgd = np.zeros((1, 65), np.float64)
    cv2.grabCut(img_bgr, mask, None, bgd, fgd, 4, cv2.GC_INIT_WITH_MASK)
    fg_mask = np.where((mask == cv2.GC_FGD) | (mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)

    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    fg_mask = cv2.morphologyEx(fg_mask, cv2.MORPH_CLOSE, kernel, iterations=2)
    fg_mask = cv2.morphologyEx(fg_mask, cv2.MORPH_OPEN, kernel, iterations=1)
    if feather_px > 0:
        k = feather_px * 2 + 1
        fg_mask = cv2.GaussianBlur(fg_mask, (k, k), 0)

    img_rgb = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)
    rgba = np.dstack([img_rgb, fg_mask])
    output_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgba, mode="RGBA").save(output_path, format="PNG")
    return output_path


def main() -> int:
    parser = argparse.ArgumentParser(description="Extract RGBA foreground cutout for manga pop-out panels.")
    parser.add_argument("--input", required=True, help="Path to source panel image")
    parser.add_argument("--output", required=True, help="Path to destination RGBA PNG")
    parser.add_argument("--feather", type=int, default=2, help="Alpha feather radius in pixels (default: 2)")
    args = parser.parse_args()

    try:
        out_path = extract_popout_rgba(Path(args.input), Path(args.output), feather_px=max(0, args.feather))
        print(json.dumps({"ok": True, "output": str(out_path)}, ensure_ascii=False))
        return 0
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
