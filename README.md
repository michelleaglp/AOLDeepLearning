# 🍅 TomatoLeaf AI — Tomato Leaf Disease Detection

Website for our Deep Learning AOL project (Group 8): *Tomato Leaf Disease Detection using
Deep Learning Models*. Upload a photo of a tomato leaf and the model predicts whether it is
healthy or which of 9 diseases it has.

The website uses the best model from our experiments, **MobileNetV2 with transfer learning**
(learning rate 1e-3): **99.63% test accuracy**, macro F1-score 0.9957.

## Features

- Upload a leaf photo (JPG/PNG, drag-and-drop supported) or try a holdout sample image
- Predicted condition with a **calibrated confidence score** (temperature scaling, T = 1.403)
- **Top-3 predictions**, plus a short description and recommended action per condition
- Warning to retake the photo when confidence is below 60%
- **Lesion attention map (Grad-CAM)** with an on/off toggle, three view modes (overlay,
  heatmap only, side by side), two colormaps (Jet, Inferno) and an opacity slider
- **Detection history** saved in the browser, with search and filter by condition

## How it is built

```
Browser (static/index.html)  ──POST /api/predict──▶  server.py (FastAPI)  ──▶  inference.py  ──▶  models/*.pth
```

| File | Role |
| --- | --- |
| `static/index.html` | The website (HTML + CSS + JavaScript, no build step) |
| `server.py` | Serves the website and the JSON API (`/api/info`, `/api/samples`, `/api/predict`) |
| `inference.py` | Model, preprocessing, calibrated prediction and Grad-CAM |
| `models/` | `best_model_mobilenetv2.pth` and `class_info.json` from the training notebook |
| `samples/` | Optional holdout demo images (one per class, never used in training) |
| `notebooks/` | `Tomato_Leaf_Train.ipynb`, the training notebook |

The AI logic is the same as in the training notebook's evaluation: resize to 224 × 224,
ImageNet normalization, single-view prediction, logits divided by the temperature before
softmax. The website only changes how the result is shown.

## Run locally

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate    macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
uvicorn server:app --port 8000
```

Open http://localhost:8000.

## Deploy (Hugging Face Spaces, free)

1. Create a new Space at https://huggingface.co/new-space and choose **Docker** as the SDK.
2. Upload all files of this repository, including `models/` and the `Dockerfile`.
3. The Space builds the image and serves the website on its own URL.

## Dataset

PlantVillage Tomato Leaf dataset on Kaggle:
https://www.kaggle.com/datasets/charuchaudhry/plantvillage-tomato-leaf-dataset

## Disclaimer

This tool gives a first indication only and does not replace advice from a plant expert.
The model was trained on lab photos with plain backgrounds, so results on field photos may be
less accurate.
