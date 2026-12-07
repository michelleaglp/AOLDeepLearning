"""
Inference core of the website (used by server.py).

Model architectures, preprocessing, temperature-scaled prediction and Grad-CAM.
This is the same logic as the evaluation in Tomato_Leaf_Train.ipynb, so the
website gives the same predictions as the results reported in the notebook.
Do not change it unless the model changes.
"""

import json
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from PIL import Image
from torchvision import models, transforms

# ---------------------------------------------------------------------------
# Paths & constants
# ---------------------------------------------------------------------------
BASE_DIR = Path(__file__).parent
MODELS_DIR = BASE_DIR / "models"
SAMPLES_DIR = BASE_DIR / "samples"
CLASS_INFO_PATH = MODELS_DIR / "class_info.json"

LOW_CONFIDENCE = 0.60  # below this, ask the user for a clearer photo (proposal)
TOP_K = 3

# ---------------------------------------------------------------------------
# Model architectures — must match the notebook exactly
# ---------------------------------------------------------------------------
class TomatoCNN(nn.Module):
    """Model 1 — custom CNN (notebook Cell 12)."""

    def __init__(self, num_classes: int = 10, dropout1: float = 0.5, dropout2: float = 0.3):
        super().__init__()
        self.features = nn.Sequential(
            nn.Conv2d(3, 32, kernel_size=3, padding=1), nn.BatchNorm2d(32), nn.ReLU(inplace=True), nn.MaxPool2d(2, 2),
            nn.Conv2d(32, 64, kernel_size=3, padding=1), nn.BatchNorm2d(64), nn.ReLU(inplace=True), nn.MaxPool2d(2, 2),
            nn.Conv2d(64, 128, kernel_size=3, padding=1), nn.BatchNorm2d(128), nn.ReLU(inplace=True), nn.MaxPool2d(2, 2),
            nn.Conv2d(128, 256, kernel_size=3, padding=1), nn.BatchNorm2d(256), nn.ReLU(inplace=True), nn.MaxPool2d(2, 2),
        )
        self.gap = nn.AdaptiveAvgPool2d(1)
        self.classifier = nn.Sequential(
            nn.Flatten(),
            nn.Dropout(dropout1),
            nn.Linear(256, 128),
            nn.ReLU(inplace=True),
            nn.Dropout(dropout2),
            nn.Linear(128, num_classes),
        )

    def forward(self, x):
        return self.classifier(self.gap(self.features(x)))


def _custom_head(num_classes: int) -> nn.Sequential:
    """Classifier head used for MobileNetV2 and EfficientNet-B0 (Cell 16 & 22b)."""
    return nn.Sequential(
        nn.Dropout(0.3),
        nn.Linear(1280, 256),
        nn.ReLU(inplace=True),
        nn.Dropout(0.3),
        nn.Linear(256, num_classes),
    )


def build_model(architecture: str, num_classes: int) -> nn.Module:
    """Rebuild the network skeleton. Weights come from the .pth file, so no download is needed."""
    if architecture == "mobilenetv2":
        model = models.mobilenet_v2(weights=None)
        model.classifier = _custom_head(num_classes)
    elif architecture == "efficientnet_b0":
        model = models.efficientnet_b0(weights=None)
        model.classifier = _custom_head(num_classes)
    elif architecture == "tomatocnn":
        model = TomatoCNN(num_classes=num_classes)
    else:
        raise ValueError(f"Unknown architecture in checkpoint: {architecture!r}")
    return model


# ---------------------------------------------------------------------------
# Preprocessing — same as build_eval_transform() in the notebook
# ---------------------------------------------------------------------------
class CLAHEEnhance:
    """CLAHE on the L channel in LAB colour space (only used if use_clahe=True)."""

    def __init__(self, clip_limit=2.0, tile_grid_size=(8, 8)):
        import cv2  # imported lazily: only needed when CLAHE is on

        self.cv2 = cv2
        self.clahe = cv2.createCLAHE(clipLimit=clip_limit, tileGridSize=tuple(tile_grid_size))

    def __call__(self, img):
        cv2 = self.cv2
        lab = cv2.cvtColor(np.array(img.convert("RGB")), cv2.COLOR_RGB2LAB)
        l, a, b = cv2.split(lab)
        enhanced = cv2.cvtColor(cv2.merge((self.clahe.apply(l), a, b)), cv2.COLOR_LAB2RGB)
        return Image.fromarray(enhanced)


def build_eval_transform(info: dict) -> transforms.Compose:
    img_h, img_w = info.get("img_size", [224, 224])
    norm = info.get("normalization", {"mean": [0.485, 0.456, 0.406], "std": [0.229, 0.224, 0.225]})
    steps = []
    if info.get("use_clahe", False):
        clahe_cfg = info.get("clahe", {"clip_limit": 2.0, "tile_grid_size": [8, 8]})
        steps.append(CLAHEEnhance(clahe_cfg["clip_limit"], clahe_cfg["tile_grid_size"]))
    steps += [
        transforms.Resize((img_h, img_w)),
        transforms.ToTensor(),
        transforms.Normalize(mean=norm["mean"], std=norm["std"]),
    ]
    return transforms.Compose(steps)


# ---------------------------------------------------------------------------
# Loading (cached so the model is loaded only once per server)
# ---------------------------------------------------------------------------
def load_model_and_info():
    if not CLASS_INFO_PATH.exists():
        raise FileNotFoundError(f"{CLASS_INFO_PATH} not found")
    info = json.loads(CLASS_INFO_PATH.read_text())

    model_path = MODELS_DIR / info["model_filename"]
    if not model_path.exists():
        raise FileNotFoundError(f"{model_path} not found")

    ckpt = torch.load(model_path, map_location="cpu", weights_only=False)
    architecture = ckpt.get("architecture", info["architecture"])
    num_classes = ckpt.get("num_classes", info["num_classes"])

    model = build_model(architecture, num_classes)
    model.load_state_dict(ckpt["model_state_dict"])
    model.eval()

    # The checkpoint is the source of truth for temperature and class order.
    info["temperature"] = float(ckpt.get("temperature", info.get("temperature", 1.0)))
    info["class_names"] = ckpt.get("class_names", info["class_names"])
    info["architecture"] = architecture
    return model, info, build_eval_transform(info)


def short_name(class_name: str) -> str:
    return class_name.replace("Tomato___", "")


def display_name(class_name: str, info: dict) -> str:
    return info.get("display_names", {}).get(class_name) or short_name(class_name).replace("_", " ")


@torch.no_grad()
def predict(image: Image.Image, model, info, transform):
    x = transform(image.convert("RGB")).unsqueeze(0)
    logits = model(x)
    probs = F.softmax(logits / info["temperature"], dim=1).squeeze(0)  # calibrated confidence
    top_p, top_i = probs.topk(TOP_K)
    return [(info["class_names"][i], float(p)) for p, i in zip(top_p, top_i)]


# ---------------------------------------------------------------------------
# Grad-CAM — which part of the leaf the model looked at
# ---------------------------------------------------------------------------
def gradcam_target_layer(model: nn.Module, architecture: str) -> nn.Module:
    """Last convolutional block, where the feature maps still keep their spatial layout."""
    if architecture in ("mobilenetv2", "efficientnet_b0"):
        return model.features[-1]  # 1280 x 7 x 7 feature maps
    if architecture == "tomatocnn":
        return model.features[14]  # ReLU after the 4th conv block, 256 x 28 x 28
    raise ValueError(f"No Grad-CAM layer defined for {architecture!r}")


def compute_gradcam(image: Image.Image, model, info, transform, class_name: str) -> np.ndarray:
    """
    Grad-CAM (Selvaraju et al.): weight each feature map of the last conv layer by the
    average gradient of the class score, sum them, keep the positive part.
    Returns a heatmap in [0, 1] with the same size as the original image.
    """
    layer = gradcam_target_layer(model, info["architecture"])
    store = {}

    def forward_hook(_module, _inp, out):
        store["act"] = out
        out.register_hook(lambda grad: store.__setitem__("grad", grad))

    handle = layer.register_forward_hook(forward_hook)
    try:
        x = transform(image.convert("RGB")).unsqueeze(0)
        model.zero_grad(set_to_none=True)
        with torch.enable_grad():
            logits = model(x)
            class_idx = info["class_names"].index(class_name)
            logits[0, class_idx].backward()
    finally:
        handle.remove()

    act, grad = store["act"].detach(), store["grad"].detach()      # (1, C, h, w)
    weights = grad.mean(dim=(2, 3), keepdim=True)                  # importance of each feature map
    cam = F.relu((weights * act).sum(dim=1, keepdim=True))          # (1, 1, h, w)

    # The model sees the whole photo squeezed to 224 x 224, so stretching the map back
    # to the original width and height puts every hot spot on the right place.
    w, h = image.size
    cam = F.interpolate(cam, size=(h, w), mode="bilinear", align_corners=False)[0, 0]
    cam = cam - cam.min()
    return (cam / cam.max()).numpy() if cam.max() > 0 else cam.numpy()
