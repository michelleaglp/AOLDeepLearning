"""
TomatoLeaf AI — web server.

Serves the website (static/index.html) and a small JSON API that runs the trained
model. All AI logic comes from inference.py, so the predictions, calibrated confidence
and Grad-CAM follow exactly the same steps as the training notebook's evaluation.

Run locally:
    uvicorn server:app --port 8000
then open http://localhost:8000
"""

import base64
import io
import threading
import time

import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image

import inference as core

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB
DISPLAY_MAX_SIDE = 640               # size of the image/heatmap sent back to the browser
IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp"}
ARCH_LABELS = {"mobilenetv2": "MobileNetV2", "efficientnet_b0": "EfficientNet-B0", "tomatocnn": "TomatoCNN"}

app = FastAPI(title="TomatoLeaf AI")

# ---------------------------------------------------------------------------
# Load the model once at start-up
# ---------------------------------------------------------------------------
MODEL_ERROR = None
try:
    MODEL, INFO, TRANSFORM = core.load_model_and_info()
except FileNotFoundError as err:
    MODEL = INFO = TRANSFORM = None
    MODEL_ERROR = str(err)

# Grad-CAM attaches hooks to the shared model, so requests are handled one at a time.
_model_lock = threading.Lock()


def _require_model():
    if MODEL is None:
        raise HTTPException(
            status_code=503,
            detail=f"Model files are missing: {MODEL_ERROR}. Put best_model_mobilenetv2.pth "
                   "and class_info.json in the models/ folder and restart the server.",
        )


def _sample_files():
    if not core.SAMPLES_DIR.exists():
        return []
    return sorted(p for p in core.SAMPLES_DIR.iterdir() if p.suffix.lower() in IMAGE_SUFFIXES)


def _to_data_url(img: Image.Image, fmt: str) -> str:
    buf = io.BytesIO()
    if fmt == "JPEG":
        img.save(buf, format="JPEG", quality=88)
        mime = "image/jpeg"
    else:
        img.save(buf, format="PNG", optimize=True)
        mime = "image/png"
    return f"data:{mime};base64,{base64.b64encode(buf.getvalue()).decode()}"


# ---------------------------------------------------------------------------
# API
# ---------------------------------------------------------------------------
@app.get("/api/info")
def api_info():
    _require_model()
    return {
        "architecture": INFO["architecture"],
        "architecture_label": ARCH_LABELS.get(INFO["architecture"], INFO["architecture"]),
        "model_filename": INFO.get("model_filename"),
        "test_accuracy": INFO.get("model_test_accuracy"),
        "val_accuracy": INFO.get("model_val_accuracy"),
        "img_size": INFO.get("img_size", [224, 224]),
        "temperature": INFO["temperature"],
        "use_clahe": bool(INFO.get("use_clahe", False)),
        "low_confidence": core.LOW_CONFIDENCE,
        "top_k": core.TOP_K,
        "classes": [
            {"key": core.short_name(c), "name": c, "display": core.display_name(c, INFO)}
            for c in INFO["class_names"]
        ],
    }


@app.get("/api/samples")
def api_samples():
    return {"samples": [{"name": p.name, "url": f"/samples/{p.name}"} for p in _sample_files()]}


@app.post("/api/predict")
def api_predict(file: UploadFile | None = File(None), sample: str | None = Form(None)):
    _require_model()

    # 1. Read the image (uploaded file or one of the holdout samples)
    if file is not None:
        raw = file.file.read(MAX_UPLOAD_BYTES + 1)
        if len(raw) > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Image is larger than 10 MB.")
        source = file.filename or "upload"
    elif sample:
        match = next((p for p in _sample_files() if p.name == sample), None)
        if match is None:
            raise HTTPException(status_code=404, detail="Sample image not found.")
        raw = match.read_bytes()
        source = f"Sample: {match.name}"
    else:
        raise HTTPException(status_code=400, detail="Send an image file or a sample name.")

    try:
        image = Image.open(io.BytesIO(raw))
        image.load()
    except Exception:
        raise HTTPException(status_code=400, detail="This file could not be read as an image. Use JPG or PNG.")

    # 2. Prediction + Grad-CAM (inference.py)
    started = time.perf_counter()
    with _model_lock:
        results = core.predict(image, MODEL, INFO, TRANSFORM)
        cam = core.compute_gradcam(image, MODEL, INFO, TRANSFORM, results[0][0])
    elapsed_ms = (time.perf_counter() - started) * 1000

    # 3. Send back the image exactly as the model saw it (RGB, no EXIF rotation),
    #    so the heatmap lines up with the photo in the browser.
    display = image.convert("RGB")
    display.thumbnail((DISPLAY_MAX_SIDE, DISPLAY_MAX_SIDE))
    cam_img = Image.fromarray((np.clip(cam, 0, 1) * 255).astype(np.uint8), mode="L").resize(display.size, Image.BILINEAR)

    top_class, top_prob = results[0]
    return JSONResponse({
        "source": source,
        "original_size": list(image.size),
        "predicted": {"name": top_class, "key": core.short_name(top_class),
                      "display": core.display_name(top_class, INFO), "prob": top_prob},
        "top": [{"name": c, "key": core.short_name(c), "display": core.display_name(c, INFO), "prob": p}
                for c, p in results],
        "low_confidence": top_prob < core.LOW_CONFIDENCE,
        "is_healthy": core.short_name(top_class) == "healthy",
        "temperature": INFO["temperature"],
        "high_attention_share": float((cam >= 0.5).mean()),
        "elapsed_ms": round(elapsed_ms),
        "image": _to_data_url(display, "JPEG"),
        "cam": _to_data_url(cam_img, "PNG"),
    })


# ---------------------------------------------------------------------------
# Website
# ---------------------------------------------------------------------------
app.mount("/static", StaticFiles(directory=core.BASE_DIR / "static"), name="static")
if core.SAMPLES_DIR.exists():
    app.mount("/samples", StaticFiles(directory=core.SAMPLES_DIR), name="samples")


@app.get("/")
def index():
    return FileResponse(core.BASE_DIR / "static" / "index.html")
