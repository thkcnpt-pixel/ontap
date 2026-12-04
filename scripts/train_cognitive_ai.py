#!/usr/bin/env python3
"""
scripts/train_cognitive_ai.py
Huấn luyện Mạng Nơ-ron Nhân Tạo (2-Layer MLP Neural Network) cho bài toán
Chẩn đoán Năng lực Đa nhánh (Cognitive Cross-Branch Knowledge Tracing).

Đầu vào (12 đặc trưng chuẩn hóa [0, 1] + độ tin cậy):
  0: toan_hamso (Đạo hàm & Khảo sát hàm số)
  1: toan_tichphan_chuyendong (Tích phân chuyển động & thực tế)
  2: toan_tichphan_dientich (Tích phân diện tích hình phẳng)
  3: toan_tichphan_thetich (Tích phân thể tích khối tròn xoay / vật thể)
  4: toan_taichinh_dothi (Quy hoạch, Dãy số, Đồ thị, Tài chính)
  5: toan_oxyz (Hình học tọa độ không gian Oxyz)
  6: toan_hinhkg (Hình học không gian thuần túy: Góc, Khoảng cách, Đa diện)
  7: toan_xacsuat_dem (Quy tắc đếm, Hoán vị, Chia kẹo Euler)
  8: toan_xacsuat_bayes (Xác suất có điều kiện & Bayes)
  9: op_modeling (Thao tác: Mô hình hóa bài toán thực tế)
 10: op_calculation (Thao tác: Kỹ năng biến đổi & tính toán)
 11: op_spatial (Thao tác: Tư duy không gian 3D & đồ thị)

Đầu ra (6 nút dự đoán năng lực tiềm ẩn [0, 1]):
  0: pred_toan_so (Năng lực Toán Đại số & Giải tích)
  1: pred_toan_hinh (Năng lực Toán Hình học & Không gian)
  2: pred_toan_thongke (Năng lực Toán Số liệu, Tổ hợp & Xác suất)
  3: pred_tichphan_chuyendong (Dự đoán xác suất làm đúng Tích phân chuyển động)
  4: pred_oxyz (Dự đoán xác suất làm đúng Oxyz)
  5: pred_thpt_score (Dự đoán điểm thi chuẩn hóa [0, 1] -> nhân 10 ra thang 10)

Dev by Thkc
"""

import json
import math
import os
import random
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

random.seed(42)

INPUT_DIM = 12
HIDDEN_DIM = 16
OUTPUT_DIM = 6

def sigmoid(x):
    x = max(-15.0, min(15.0, x))
    return 1.0 / (1.0 + math.exp(-x))

def d_sigmoid(y):
    return y * (1.0 - y)

def tanh_act(x):
    x = max(-10.0, min(10.0, x))
    return math.tanh(x)

def d_tanh(y):
    return 1.0 - y * y

def generate_student_dataset(n_samples=1800):
    """
    Sinh tập dữ liệu huấn luyện mô phỏng 1.800 học sinh với các thiên hướng tư duy thực tế:
    - Nhóm 1: Giỏi Toán Hình & Thống kê, yếu Giải tích/Tích phân
    - Nhóm 2: Giỏi Toán Số (Giải tích), yếu Hình học 3D
    - Nhóm 3: Giỏi đều / Khá đều
    - Nhóm 4: Mất gốc toàn diện hoặc chỉ mạnh phần Nhận biết
    """
    dataset = []
    for _ in range(n_samples):
        # 3 năng lực tiềm ẩn gốc (Latent Cognitive Traits)
        latent_algebra = random.uniform(0.15, 0.95)
        latent_geometry = random.uniform(0.15, 0.95)
        latent_stats = random.uniform(0.15, 0.95)

        # Tạo sự phân hóa thực tế (VD: có học sinh giỏi Hình & Thống kê nhưng yếu Số)
        if random.random() < 0.35:
            latent_geometry = random.uniform(0.72, 0.96)
            latent_stats = random.uniform(0.70, 0.95)
            latent_algebra = random.uniform(0.22, 0.55)
        elif random.random() < 0.30:
            latent_algebra = random.uniform(0.72, 0.96)
            latent_geometry = random.uniform(0.25, 0.58)

        noise = lambda s=0.06: random.gauss(0, s)
        clamp = lambda v: max(0.05, min(0.98, v))

        # Các thao tác tư duy (Cognitive Operations)
        op_modeling = clamp(0.45 * latent_algebra + 0.35 * latent_stats + 0.2 * latent_geometry + noise())
        op_calc = clamp(0.70 * latent_algebra + 0.30 * latent_stats + noise())
        op_spatial = clamp(0.85 * latent_geometry + 0.15 * latent_algebra + noise())

        # Các nhánh con chi tiết
        hamso = clamp(0.75 * latent_algebra + 0.25 * op_calc + noise())
        tp_chuyendong = clamp(0.50 * latent_algebra + 0.35 * op_modeling + 0.15 * op_calc + noise())
        tp_dientich = clamp(0.55 * latent_algebra + 0.30 * op_spatial + 0.15 * op_calc + noise())
        tp_thetich = clamp(0.40 * latent_algebra + 0.50 * op_spatial + 0.10 * op_calc + noise())
        taichinh_dothi = clamp(0.45 * latent_algebra + 0.35 * op_modeling + 0.20 * latent_stats + noise())

        oxyz = clamp(0.65 * latent_geometry + 0.20 * op_spatial + 0.15 * op_calc + noise())
        hinhkg = clamp(0.75 * latent_geometry + 0.25 * op_spatial + noise())

        xs_dem = clamp(0.80 * latent_stats + 0.20 * op_calc + noise())
        xs_bayes = clamp(0.65 * latent_stats + 0.35 * op_modeling + noise())

        x = [
            hamso, tp_chuyendong, tp_dientich, tp_thetich,
            taichinh_dothi, oxyz, hinhkg, xs_dem, xs_bayes,
            op_modeling, op_calc, op_spatial
        ]

        # Nhãn mục tiêu (Ground-truth latent mastery)
        y_toan_so = clamp(0.30 * hamso + 0.25 * tp_chuyendong + 0.20 * tp_dientich + 0.15 * tp_thetich + 0.10 * taichinh_dothi)
        y_toan_hinh = clamp(0.50 * oxyz + 0.50 * hinhkg)
        y_toan_thongke = clamp(0.50 * xs_dem + 0.50 * xs_bayes)
        y_score = clamp(0.40 * y_toan_so + 0.35 * y_toan_hinh + 0.25 * y_toan_thongke)

        y = [y_toan_so, y_toan_hinh, y_toan_thongke, tp_chuyendong, oxyz, y_score]

        # Mô phỏng dữ liệu đầu vào có thể bị thiếu 1 vài nhánh (dropout mask = 0.5 trung tính)
        x_masked = list(x)
        for idx in range(9):
            if random.random() < 0.20:
                x_masked[idx] = 0.5  # Chưa làm bài nhánh này

        dataset.append((x_masked, y))
    return dataset

def train_mlp():
    dataset = generate_student_dataset(1800)
    train_data = dataset[:1500]
    val_data = dataset[1500:]

    # Khởi tạo Xavier/Glorot
    scale1 = math.sqrt(2.0 / (INPUT_DIM + HIDDEN_DIM))
    scale2 = math.sqrt(2.0 / (HIDDEN_DIM + OUTPUT_DIM))

    W1 = [[random.gauss(0, scale1) for _ in range(INPUT_DIM)] for _ in range(HIDDEN_DIM)]
    b1 = [0.0 for _ in range(HIDDEN_DIM)]
    W2 = [[random.gauss(0, scale2) for _ in range(HIDDEN_DIM)] for _ in range(OUTPUT_DIM)]
    b2 = [0.0 for _ in range(OUTPUT_DIM)]

    lr = 0.035
    epochs = 65

    history_loss = []
    for epoch in range(epochs):
        random.shuffle(train_data)
        total_loss = 0.0
        for x, target in train_data:
            # Forward pass
            h = [0.0] * HIDDEN_DIM
            for j in range(HIDDEN_DIM):
                z = b1[j] + sum(W1[j][i] * x[i] for i in range(INPUT_DIM))
                h[j] = tanh_act(z)

            out = [0.0] * OUTPUT_DIM
            for k in range(OUTPUT_DIM):
                z = b2[k] + sum(W2[k][j] * h[j] for j in range(HIDDEN_DIM))
                out[k] = sigmoid(z)
                err = out[k] - target[k]
                total_loss += 0.5 * err * err

            # Backward pass (Backpropagation)
            d_out = [(out[k] - target[k]) * d_sigmoid(out[k]) for k in range(OUTPUT_DIM)]

            d_h = [0.0] * HIDDEN_DIM
            for j in range(HIDDEN_DIM):
                grad_sum = sum(d_out[k] * W2[k][j] for k in range(OUTPUT_DIM))
                d_h[j] = grad_sum * d_tanh(h[j])

            # Update W2, b2
            for k in range(OUTPUT_DIM):
                b2[k] -= lr * d_out[k]
                for j in range(HIDDEN_DIM):
                    W2[k][j] -= lr * d_out[k] * h[j]

            # Update W1, b1
            for j in range(HIDDEN_DIM):
                b1[j] -= lr * d_h[j]
                for i in range(INPUT_DIM):
                    W1[j][i] -= lr * d_h[j] * x[i]

        lr *= 0.98
        avg_train_loss = total_loss / len(train_data)
        history_loss.append(round(avg_train_loss, 6))

    # Validation MAE
    val_mae = 0.0
    for x, target in val_data:
        h = [tanh_act(b1[j] + sum(W1[j][i] * x[i] for i in range(INPUT_DIM))) for j in range(HIDDEN_DIM)]
        out = [sigmoid(b2[k] + sum(W2[k][j] * h[j] for j in range(HIDDEN_DIM))) for k in range(OUTPUT_DIM)]
        val_mae += sum(abs(out[k] - target[k]) for k in range(OUTPUT_DIM)) / OUTPUT_DIM
    val_mae /= len(val_data)

    param_count = INPUT_DIM * HIDDEN_DIM + HIDDEN_DIM + HIDDEN_DIM * OUTPUT_DIM + OUTPUT_DIM
    model_json = {
        "modelName": "Thkc-Cognitive-MLP-v1",
        "architecture": f"MLP({INPUT_DIM} -> {HIDDEN_DIM}[tanh] -> {OUTPUT_DIM}[sigmoid])",
        "totalParameters": param_count,
        "trainedSamples": len(train_data),
        "validationSamples": len(val_data),
        "epochs": epochs,
        "finalTrainLoss": history_loss[-1],
        "validationMAE": round(val_mae, 4),
        "inputFeatures": [
            "hamso", "tp_chuyendong", "tp_dientich", "tp_thetich",
            "taichinh_dothi", "oxyz", "hinhkg", "xs_dem", "xs_bayes",
            "op_modeling", "op_calc", "op_spatial"
        ],
        "outputTargets": [
            "toan_so", "toan_hinh", "toan_thongke",
            "tp_chuyendong_pred", "oxyz_pred", "thpt_score_norm"
        ],
        "W1": [[round(v, 5) for v in row] for row in W1],
        "b1": [round(v, 5) for v in b1],
        "W2": [[round(v, 5) for v in row] for row in W2],
        "b2": [round(v, 5) for v in b2],
    }

    out_path = os.path.join(os.path.dirname(__file__), "..", "data", "ai-neural-weights.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(model_json, f, ensure_ascii=False, indent=2)

    print(f"Trained {model_json['architecture']} ({param_count} params)")
    print(f"Final Train Loss: {history_loss[-1]} | Val MAE: {round(val_mae, 4)} (~{round(val_mae*10, 2)} diem/10)")
    print(f"Saved weights to {out_path}")

if __name__ == "__main__":
    train_mlp()
