#!/usr/bin/env python3
"""
Deterministic thermal-receipt OCR and Y-coordinate row reconstructor.
Designed for dense French/English grocery receipts (Costco Canada, IGA, Maxi, Metro).

Supports three modes:
  1. --warmup                 Downloads and initializes PP-OCRv5 Latin ONNX models once.
  2. --image <path>           Reads one image and prints structured JSON to stdout.
  3. --serve [--port 8090]    Runs an optional persistent FastAPI HTTP endpoint (/ocr, /health).
"""

from __future__ import annotations

import argparse
import json
import os
import re
import statistics
import sys
import time
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np
from rapidocr import EngineType, LangDet, LangRec, ModelType, OCRVersion, RapidOCR


_ENGINE: Optional[RapidOCR] = None


def get_ocr_engine() -> RapidOCR:
    """Lazily initializes and caches the PP-OCRv5 Latin RapidOCR engine."""
    global _ENGINE
    if _ENGINE is not None:
        return _ENGINE

    intra_threads = max(1, min(4, int(os.environ.get("OCR_INTRA_THREADS", "2"))))
    _ENGINE = RapidOCR(
        params={
            "Global.log_level": "error",
            "Global.text_score": 0.35,
            "Global.use_det": True,
            "Global.use_cls": True,
            "Global.use_rec": True,
            "Global.max_side_len": 4000,
            "EngineConfig.onnxruntime.intra_op_num_threads": intra_threads,
            "EngineConfig.onnxruntime.inter_op_num_threads": 1,
            "EngineConfig.onnxruntime.enable_cpu_mem_arena": False,
            "Det.engine_type": EngineType.ONNXRUNTIME,
            "Det.lang_type": LangDet.CH,
            "Det.model_type": ModelType.MOBILE,
            "Det.ocr_version": OCRVersion.PPOCRV5,
            "Det.limit_type": "max",
            "Det.limit_side_len": 3200,
            "Det.box_thresh": 0.45,
            "Det.unclip_ratio": 1.5,
            "Rec.engine_type": EngineType.ONNXRUNTIME,
            "Rec.lang_type": LangRec.LATIN,
            "Rec.model_type": ModelType.MOBILE,
            "Rec.ocr_version": OCRVersion.PPOCRV5,
        }
    )
    return _ENGINE


def upscale_if_needed(img: np.ndarray) -> np.ndarray:
    """Upscales narrow/small receipts with bicubic interpolation without crushing tall rolls."""
    h, w = img.shape[:2]
    target_w = w
    if w < 1100:
        scale = min(2.2, 1300.0 / max(1, w))
        if h * scale > 3600:
            scale = max(1.0, 3600.0 / max(1, h))
        if scale > 1.05:
            new_w = int(round(w * scale))
            new_h = int(round(h * scale))
            return cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_CUBIC)
    elif max(h, w) > 3600:
        scale = 3600.0 / max(h, w)
        return cv2.resize(img, (int(round(w * scale)), int(round(h * scale))), interpolation=cv2.INTER_AREA)
    return img


def estimate_skew_angle(gray: np.ndarray) -> float:
    """Estimates subtle camera tilt angle in degrees using foreground horizontal bands."""
    # Invert and highlight horizontal text lines without feeding binary output to OCR
    blur = cv2.GaussianBlur(gray, (5, 5), 0)
    thresh = cv2.adaptiveThreshold(
        blur, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 25, 12
    )
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (25, 3))
    dilated = cv2.dilate(thresh, kernel, iterations=1)

    contours, _ = cv2.findContours(dilated, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    angles: List[float] = []
    min_w = max(40.0, gray.shape[1] * 0.08)

    for cnt in contours:
        rect = cv2.minAreaRect(cnt)
        (rw, rh) = rect[1]
        if rw < min_w and rh < min_w:
            continue
        angle = rect[2]
        # OpenCV minAreaRect angle normalization across versions
        if rw < rh:
            angle = angle - 90.0
        while angle <= -45.0:
            angle += 90.0
        while angle > 45.0:
            angle -= 90.0
        if abs(angle) <= 12.0:
            angles.append(angle)

    if len(angles) < 3:
        return 0.0
    median_angle = float(statistics.median(angles))
    return median_angle if 0.4 <= abs(median_angle) <= 12.0 else 0.0


def deskew_image(img: np.ndarray) -> Tuple[np.ndarray, float]:
    """Applies small tilt correction so horizontal receipt rows align cleanly by Y."""
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    angle = estimate_skew_angle(gray)
    if angle == 0.0:
        return img, 0.0

    h, w = img.shape[:2]
    center = (w / 2.0, h / 2.0)
    mat = cv2.getRotationMatrix2D(center, angle, 1.0)
    rotated = cv2.warpAffine(
        img,
        mat,
        (w, h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(255, 255, 255),
    )
    return rotated, round(angle, 2)


def enhance_thermal_contrast(img: np.ndarray) -> np.ndarray:
    """Applies gentle LAB-channel CLAHE while preserving soft grayscale character edges."""
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
    l_chan, a_chan, b_chan = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8))
    l_clahe = clahe.apply(l_chan)
    # Blend rather than harsh replacement to avoid amplifying paper grain
    l_blend = cv2.addWeighted(l_clahe, 0.65, l_chan, 0.35, 0)
    merged = cv2.merge((l_blend, a_chan, b_chan))
    return cv2.cvtColor(merged, cv2.COLOR_LAB2BGR)


def extract_boxes(res: Any) -> List[Dict[str, Any]]:
    """Normalizes RapidOCROutput into sorted geometric bounding-box dicts."""
    if res is None:
        return []
    boxes = getattr(res, "boxes", None)
    txts = getattr(res, "txts", None)
    scores = getattr(res, "scores", None)
    if boxes is None or txts is None:
        return []

    parsed: List[Dict[str, Any]] = []
    n = min(len(boxes), len(txts))
    for i in range(n):
        text = str(txts[i]).strip()
        if not text:
            continue
        score = float(scores[i]) if scores is not None and i < len(scores) else 0.0
        if score < 0.25:
            continue

        pts = np.asarray(boxes[i], dtype=np.float32)
        if pts.ndim != 2 or pts.shape[0] < 4:
            continue

        x_min = float(np.min(pts[:, 0]))
        x_max = float(np.max(pts[:, 0]))
        y_min = float(np.min(pts[:, 1]))
        y_max = float(np.max(pts[:, 1]))
        height = max(1.0, y_max - y_min)
        parsed.append(
            {
                "x_min": x_min,
                "x_max": x_max,
                "x_center": (x_min + x_max) / 2.0,
                "y_min": y_min,
                "y_max": y_max,
                "y_center": (y_min + y_max) / 2.0,
                "height": height,
                "text": text,
                "score": score,
            }
        )
    return parsed


def vertical_overlap_ratio(a: Dict[str, Any], b_y_min: float, b_y_max: float) -> float:
    """Computes intersection over shorter height between a box and a row's vertical span."""
    inter = max(0.0, min(a["y_max"], b_y_max) - max(a["y_min"], b_y_min))
    min_h = max(1.0, min(a["height"], max(1.0, b_y_max - b_y_min)))
    return inter / min_h


def merge_split_decimals(row_sorted: List[Dict[str, Any]], row_h: float) -> List[Dict[str, Any]]:
    """
    Rejoins bold thermal totals split across boxes by DBNet
    (e.g. '69', '-', '22' -> '69.22' or '4.00', '-' -> '4.00-').
    """
    if len(row_sorted) < 2:
        return row_sorted

    merged: List[Dict[str, Any]] = []
    i = 0
    while i < len(row_sorted):
        cur = dict(row_sorted[i])
        # Pattern 1: <digits> + <'.' or '-' or ','> + <2 digits>
        if i + 2 < len(row_sorted):
            mid = row_sorted[i + 1]
            nxt = row_sorted[i + 2]
            if (
                re.fullmatch(r"\$?\d{1,5}", cur["text"])
                and mid["text"] in (".", ",", "-")
                and re.fullmatch(r"\d{2}-?", nxt["text"])
                and (mid["x_min"] - cur["x_max"]) <= row_h * 1.2
                and (nxt["x_min"] - mid["x_max"]) <= row_h * 1.2
            ):
                cur["text"] = f"{cur['text']}.{nxt['text']}"
                cur["x_max"] = nxt["x_max"]
                cur["x_center"] = (cur["x_min"] + cur["x_max"]) / 2.0
                cur["score"] = min(cur["score"], nxt["score"])
                merged.append(cur)
                i += 3
                continue

        # Pattern 2: <digits.2digits> + trailing '-'
        if i + 1 < len(row_sorted):
            nxt = row_sorted[i + 1]
            if (
                re.fullmatch(r"\$?\d{1,5}[.,]\d{2}", cur["text"])
                and nxt["text"] == "-"
                and (nxt["x_min"] - cur["x_max"]) <= row_h * 1.0
            ):
                cur["text"] = cur["text"] + "-"
                cur["x_max"] = nxt["x_max"]
                cur["x_center"] = (cur["x_min"] + cur["x_max"]) / 2.0
                merged.append(cur)
                i += 2
                continue

        merged.append(cur)
        i += 1
    return merged


def detect_right_column_cutoff(rows: List[List[Dict[str, Any]]]) -> Optional[float]:
    """
    Finds the X boundary separating left-side item names / Rabais / unit prices
    from the right-most final-price & tax-flag column.
    """
    all_boxes = [b for r in rows for b in r]
    if not all_boxes:
        return None

    min_x = min(b["x_min"] for b in all_boxes)
    max_x = max(b["x_max"] for b in all_boxes)
    span = max_x - min_x
    if span < 120:
        return None

    mid_x = min_x + span * 0.55
    right_price_xs: List[float] = []
    for row in rows:
        if not row:
            continue
        last = row[-1]
        if last["x_center"] >= mid_x and re.search(r"\d{1,5}[.,]\d{2}-?$", last["text"]):
            right_price_xs.append(last["x_min"])

    if len(right_price_xs) >= 3:
        # Cut off cleanly to the left of the aligned final-price column
        anchor_x_min = float(statistics.median(right_price_xs))
        return max(min_x + span * 0.62, anchor_x_min - span * 0.08)

    return min_x + span * 0.68


def reconstruct_rows(boxes: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], str]:
    """Clusters bounding boxes by Y-coordinate and locks left-to-right column separation."""
    if not boxes:
        return [], ""

    ordered = sorted(boxes, key=lambda b: (b["y_center"], b["x_min"]))
    rows: List[List[Dict[str, Any]]] = []

    for box in ordered:
        if not rows:
            rows.append([box])
            continue

        current_row = rows[-1]
        row_avg_y = sum(b["y_center"] for b in current_row) / len(current_row)
        row_avg_h = sum(b["height"] for b in current_row) / len(current_row)
        row_y_min = sum(b["y_min"] for b in current_row) / len(current_row)
        row_y_max = sum(b["y_max"] for b in current_row) / len(current_row)

        tol = 0.48 * min(box["height"], row_avg_h)
        center_match = abs(box["y_center"] - row_avg_y) <= max(6.0, tol)
        overlap_match = vertical_overlap_ratio(box, row_y_min, row_y_max) >= 0.42

        if center_match or overlap_match:
            current_row.append(box)
        else:
            rows.append([box])

    sorted_rows: List[List[Dict[str, Any]]] = []
    for row in rows:
        r_sorted = sorted(row, key=lambda b: b["x_min"])
        row_h = max(8.0, float(statistics.median(b["height"] for b in r_sorted)))
        sorted_rows.append(merge_split_decimals(r_sorted, row_h))

    right_cutoff = detect_right_column_cutoff(sorted_rows)

    formatted_rows: List[Dict[str, Any]] = []
    line_strings: List[str] = []

    for idx, row_sorted in enumerate(sorted_rows, start=1):
        row_h = max(8.0, float(statistics.median(b["height"] for b in row_sorted)))
        left_boxes: List[Dict[str, Any]] = []
        right_boxes: List[Dict[str, Any]] = []

        if right_cutoff is not None and len(row_sorted) >= 2:
            for b in row_sorted:
                b_x_center = (b["x_min"] + b["x_max"]) / 2.0
                if b_x_center >= right_cutoff and b["x_min"] >= right_cutoff - (row_h * 3.0):
                    right_boxes.append(b)
                else:
                    left_boxes.append(b)
        else:
            left_boxes = row_sorted

        def join_zone(zone: List[Dict[str, Any]]) -> str:
            if not zone:
                return ""
            parts = [zone[0]["text"]]
            for prev, curr in zip(zone, zone[1:]):
                gap = curr["x_min"] - prev["x_max"]
                sep = " | " if gap > (1.35 * row_h) else " "
                parts.append(sep + curr["text"])
            return "".join(parts).strip()

        left_text = join_zone(left_boxes)
        right_text = join_zone(right_boxes)

        if left_text and right_text:
            line_text = f"{left_text} ==> RIGHT_COL: {right_text}"
        else:
            line_text = left_text or f"==> RIGHT_COL: {right_text}"

        row_conf = round(sum(b["score"] for b in row_sorted) / len(row_sorted), 4)
        formatted_rows.append(
            {
                "line": idx,
                "text": line_text,
                "confidence": row_conf,
                "fragments": len(row_sorted),
            }
        )
        line_strings.append(f"L{idx:03d}: {line_text}")

    return formatted_rows, "\n".join(line_strings)


def process_image_bytes(image_bytes: bytes) -> Dict[str, Any]:
    """Runs OpenCV normalization, PP-OCRv5 Latin OCR, and Y-row reconstruction."""
    started = time.perf_counter()
    arr = np.frombuffer(image_bytes, dtype=np.uint8)
    raw_img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if raw_img is None:
        raise ValueError("Impossible de décoder le fichier image du reçu.")

    upscaled = upscale_if_needed(raw_img)
    deskewed, skew_angle = deskew_image(upscaled)
    enhanced = enhance_thermal_contrast(deskewed)

    ocr = get_ocr_engine()
    res_enhanced = ocr(enhanced)
    boxes = extract_boxes(res_enhanced)

    # Safety fallback if contrast blend produced sparse boxes on unusual backgrounds
    if len(boxes) < 4:
        res_plain = ocr(deskewed)
        plain_boxes = extract_boxes(res_plain)
        if len(plain_boxes) > len(boxes):
            boxes = plain_boxes

    rows, reconstructed_text = reconstruct_rows(boxes)
    elapsed_ms = int(round((time.perf_counter() - started) * 1000))
    avg_conf = round(sum(b["score"] for b in boxes) / len(boxes), 4) if boxes else 0.0

    return {
        "success": True,
        "lineCount": len(rows),
        "boxCount": len(boxes),
        "avgConfidence": avg_conf,
        "skewAngleDeg": skew_angle,
        "elapsedMs": elapsed_ms,
        "reconstructedText": reconstructed_text,
        "lines": rows,
    }


def process_image_file(path: str) -> Dict[str, Any]:
    if not os.path.isfile(path):
        raise FileNotFoundError(f"Fichier introuvable: {path}")
    with open(path, "rb") as f:
        return process_image_bytes(f.read())


def run_warmup() -> Dict[str, Any]:
    started = time.perf_counter()
    ocr = get_ocr_engine()
    probe = np.full((120, 480, 3), 255, dtype=np.uint8)
    cv2.putText(probe, "COSTCO 12.99 FP", (20, 72), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (0, 0, 0), 2)
    res = ocr(probe)
    boxes = extract_boxes(res)
    return {
        "warmedUp": True,
        "probeDetected": [b["text"] for b in boxes],
        "elapsedMs": int(round((time.perf_counter() - started) * 1000)),
    }


def serve_http(host: str, port: int) -> None:
    from fastapi import FastAPI, File, HTTPException, UploadFile
    import uvicorn

    app = FastAPI(title="Couple Task Manager Receipt OCR", version="1.0.0")
    get_ocr_engine()

    @app.get("/health")
    def health() -> Dict[str, Any]:
        return {"status": "ok", "engine": "rapidocr-ppocrv5-latin"}

    @app.post("/ocr")
    async def ocr_endpoint(file: UploadFile = File(...)) -> Dict[str, Any]:
        data = await file.read()
        if not data:
            raise HTTPException(status_code=400, detail="Empty image payload")
        return process_image_bytes(data)

    uvicorn.run(app, host=host, port=port, log_level="warning")


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description="Thermal Receipt OCR Worker")
    parser.add_argument("--warmup", action="store_true", help="Pre-download & initialize ONNX models")
    parser.add_argument("--image", type=str, help="Path to receipt image")
    parser.add_argument("--serve", action="store_true", help="Run HTTP FastAPI server")
    parser.add_argument("--host", type=str, default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8090)
    args = parser.parse_args()

    try:
        if args.warmup:
            print(json.dumps(run_warmup(), ensure_ascii=False))
            return 0
        if args.serve:
            serve_http(args.host, args.port)
            return 0
        if args.image:
            print(json.dumps(process_image_file(args.image), ensure_ascii=False))
            return 0
        parser.print_help()
        return 1
    except Exception as exc:
        print(json.dumps({"success": False, "error": str(exc)}, ensure_ascii=False))
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
