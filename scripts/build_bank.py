#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
scripts/build_bank.py — Dựng Ngân hàng câu hỏi: Môn → Chuyên đề → Mức độ (ID riêng cho từng câu).
Ứng dụng PWA Ôn Tập Đa Môn — Dev by Thkc

Đầu vào : thư mục chứa các file nguồn cũ (`toan-ngoai.json`, `tinhoc-ngoai.json`,
          `vatly-ngoai.json`, `tienganh-truong.json`) — lấy từ lịch sử git (commit trước khi migrate).
Đầu ra  : data/taxonomy.json          (Môn → Chuyên đề → Mức độ)
          data/catalog.json           (số câu + hash từng pack, dùng để hiện số lượng & chống cache cũ)
          data/bank/{môn}/{CHUYÊN ĐỀ}-{MỨC}.json   (mỗi pack ≈ 1 chuyên đề × 1 mức độ)
          data/legacy-key-map.json    (key cũ -> id mới, chỉ tải khi cần đọc lịch sử cũ)

Cách chạy:  python3 scripts/build_bank.py --src /đường/dẫn/thư-mục-nguồn-cũ

Quy ước:
  * ID = {MÔN}-{CHUYÊN ĐỀ}-{MỨC}-{STT 6 chữ số}. Phần tiền tố là nhãn lúc "sinh ra";
    trường `topic`/`level` trong pack mới là nguồn sự thật. ID không bao giờ đổi / tái sử dụng.
  * Mức độ hiện được gán bằng heuristic độ khó (xem `difficulty_score`), đánh dấu
    `levelSource = "heuristic-v1"` trong catalog. Sau này sẽ hiệu chỉnh bằng dữ liệu thực nghiệm (IRT).
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import statistics
import sys
from collections import OrderedDict, defaultdict

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

LEVELS = [
    ("NB", "Nhận biết", 0.22),
    ("TH", "Thông hiểu", 0.55),
    ("VD", "Vận dụng", 0.86),
    ("VDC", "Vận dụng cao", 1.01),
]
LEVEL_IDS = [l[0] for l in LEVELS]

# --------------------------------------------------------------------------
# Danh mục (taxonomy)
# --------------------------------------------------------------------------
SUBJECTS = OrderedDict([
    ("toan", {"name": "Toán học", "icon": "📐", "code": "TOAN"}),
    ("vatly", {"name": "Vật lý", "icon": "⚡", "code": "VATLY"}),
    ("tinhoc", {"name": "Tin học", "icon": "💻", "code": "TINHOC"}),
    ("tienganh", {"name": "Tiếng Anh", "icon": "🇬🇧", "code": "TIENGANH"}),
    ("hoahoc", {"name": "Hóa học", "icon": "🧪", "code": "HOAHOC"}),
    ("sinhhoc", {"name": "Sinh học", "icon": "🧬", "code": "SINHHOC"}),
    ("lichsu", {"name": "Lịch sử", "icon": "🏛️", "code": "LICHSU"}),
])

TOPICS = OrderedDict([
    ("toan", [
        ("HSDH", "Hàm số & ứng dụng đạo hàm", "📈", "Khảo sát hàm số, mô hình hàm số, ý nghĩa cơ học của đạo hàm"),
        ("NHTP", "Nguyên hàm – Tích phân", "∫", "Tích phân, diện tích, thể tích, bài toán chuyển động"),
        ("DEM", "Tổ hợp – Quy tắc đếm", "🔢", "Quy tắc đếm, hoán vị, xếp chỗ, chia kẹo Euler"),
        ("XSCD", "Xác suất cổ điển", "🎲", "Xác suất trong bài toán đếm, quy tắc cộng – nhân"),
        ("XSDK", "Xác suất có điều kiện & Bayes", "🔀", "Xác suất có điều kiện, công thức Bayes, Bernoulli"),
        ("UDTH", "Toán ứng dụng: QHTT, hệ BPT & đồ thị", "🧩", "Quy hoạch tuyến tính, hệ bất phương trình, lý thuyết đồ thị"),
        ("DSTC", "Dãy số – Cấp số – Tài chính", "💹", "Dãy số, cấp số cộng/nhân, giới hạn, toán tài chính"),
        ("HHTD", "Hình học tọa độ (Oxy, Oxyz)", "🧭", "Conic, vectơ, mặt cầu, mặt phẳng, đường thẳng trong Oxyz"),
        ("HHKG", "Hình học không gian", "🧊", "Góc, khoảng cách, thể tích khối đa diện – nón – trụ – cầu"),
    ]),
    ("vatly", [
        ("NHIET", "Vật lí nhiệt", "🌡️", "Nhiệt độ, nội năng, nhiệt dung riêng, chuyển thể"),
        ("KHI", "Khí lí tưởng", "🎈", "Các định luật chất khí, phương trình trạng thái"),
        ("TUTRUONG", "Từ trường & cảm ứng điện từ", "🧲", "Từ trường, lực từ, cảm ứng điện từ, dòng điện xoay chiều"),
        ("HATNHAN", "Vật lí hạt nhân", "☢️", "Cấu trúc hạt nhân, phóng xạ, phân hạch – nhiệt hạch"),
    ]),
    ("tinhoc", [
        ("AI", "Trí tuệ nhân tạo & Máy tính", "🤖", "Khái niệm AI, ứng dụng, học máy, trợ lí ảo"),
        ("MANG", "Mạng máy tính & Internet", "🌐", "Thiết bị mạng, giao thức, địa chỉ IP, an toàn mạng"),
        ("DAODUC", "Đạo đức, pháp luật & văn hóa số", "⚖️", "Ứng xử trên mạng, bản quyền, thông tin giả, an toàn"),
        ("WEB", "Thiết kế web: HTML & CSS", "🕸️", "Thẻ HTML, biểu mẫu, bảng, định dạng CSS"),
        ("CSDL", "Cơ sở dữ liệu & SQL", "🗄️", "Hệ quản trị CSDL, bảng, truy vấn SQL, thống kê dữ liệu"),
        ("LAPTRINH", "Lập trình & Thuật toán", "🐍", "Mã giả, Python/C++, thuật toán tìm kiếm – sắp xếp"),
        ("HUONGNGHIEP", "Hướng nghiệp & Ngành CNTT", "🧑‍💻", "Nghề nghiệp, quy trình phần mềm, ngành đào tạo"),
    ]),
    ("tienganh", [
        ("NGUPHAP", "Ngữ pháp", "🧱", "Thì, so sánh kép, cấu trúc câu"),
        ("TUVUNG", "Từ vựng", "📖", "Chọn từ phù hợp ngữ cảnh"),
        ("DOCDIEN", "Đọc điền từ", "📰", "Điền từ vào đoạn văn"),
    ]),
    ("hoahoc", [
        ("ESTE", "Ester – Lipid & Xà phòng", "🫧", "Cấu tạo, danh pháp, phản ứng xà phòng hóa, chất béo"),
        ("CACBO", "Carbohydrate", "🍬", "Glucose, fructose, saccharose, tinh bột, cellulose"),
        ("AMINE", "Amine – Amino acid – Peptide & Protein", "⚗️", "Tính base của amine, tính lưỡng tính amino acid, phản ứng màu biuret"),
        ("POLIME", "Polymer & Vật liệu polymer", "🧵", "Phản ứng trùng hợp, trùng ngưng, chất dẻo, tơ, cao su"),
        ("DIENHOA", "Pin điện & Điện phân", "🔋", "Thế điện cực chuẩn, suất điện động pin, định luật Faraday"),
        ("KIMLOAI", "Đại cương kim loại & Nguyên tố chuyển tiếp", "⚙️", "Tính chất kim loại, ăn mòn điện hóa, điều chế, phức chất"),
    ]),
    ("sinhhoc", [
        ("DTPT", "Di truyền phân tử", "🔬", "ADN, nhân đôi, phiên mã, dịch mã, điều hòa biểu hiện gen & đột biến gen"),
        ("DTNST", "Di truyền NST & Quy luật di truyền", "🌱", "Đột biến NST, quy luật Mendel, tương tác gen, liên kết & hoán vị gen"),
        ("DTQT", "Di truyền học quần thể & Người", "👨‍👩‍👧‍👦", "Định luật Hardy–Weinberg, phả hệ, bệnh di truyền ở người"),
        ("TIENHOA", "Tiến hóa & Phát sinh loài", "🦕", "Bằng chứng tiến hóa, học thuyết Darwin, thuyết tiến hóa tổng hợp hiện đại"),
        ("SINHTHAI", "Sinh thái học & Môi trường", "🌍", "Quần thể, quần xã, hệ sinh thái, chuỗi thức ăn & sinh quyển"),
    ]),
    ("lichsu", [
        ("TGCT", "Thế giới trong và sau Chiến tranh lạnh", "🌐", "Trật tự thế giới hai cực I-an-ta, Liên hợp quốc và xu thế đa cực"),
        ("ASEAN", "ASEAN: Những chặng đường lịch sử", "🌏", "Sự ra đời, phát triển của ASEAN và Cộng đồng ASEAN"),
        ("CMT8KCCP", "Cách mạng tháng Tám (1945) & Kháng chiến chống Pháp (1945–1954)", "🇻🇳", "Tổng khởi nghĩa tháng Tám 1945, nước Việt Nam Dân chủ Cộng hòa và kháng chiến chống Pháp"),
        ("KCCM", "Kháng chiến chống Mỹ, cứu nước (1954–1975) & Bảo vệ Tổ quốc", "🛡️", "Phong trào Đồng khởi, các chiến lược chiến tranh, Đại thắng mùa Xuân 1975 và bảo vệ biên giới, biển đảo"),
        ("DOIMOI", "Công cuộc Đổi mới ở Việt Nam từ năm 1986 đến nay", "🚀", "Bối cảnh, nội dung đường lối Đổi mới và thành tựu kinh tế – xã hội – hội nhập"),
        ("DOINGOAI", "Lịch sử đối ngoại Việt Nam & Hồ Chí Minh trong lịch sử", "🕊️", "Hoạt động đối ngoại của Việt Nam thời hiện đại và vai trò của Chủ tịch Hồ Chí Minh"),
    ]),
])

# --------------------------------------------------------------------------
# Phân loại chuyên đề
# --------------------------------------------------------------------------
def toan_topic(cat, ch, les):
    if cat == "xacsuat":
        return "XSCD" if les == "bai_02" else "DEM"
    if ch == "chuong_1":
        return "HHTD" if les == "bai_06" else "HSDH"
    if ch == "chuong_2":
        return "NHTP"
    if ch == "chuong_3":
        if les in ("bai_01", "bai_02"):
            return "DEM"
        if les in ("bai_03", "bai_04", "bai_05"):
            return "XSCD"
        return "XSDK"
    if ch == "chuong_4":
        return "UDTH" if les in ("bai_01", "bai_02", "bai_03") else "DSTC"
    if ch == "chuong_5":
        return "HHTD"
    return "HHKG"


def toan_skill(q, cat, ch, les):
    """Bản port của mapQuestionToGraphTopic cũ -> nhãn vi chủ đề (khớp KNOWLEDGE_GRAPH)."""
    text = ((q.get("question") or "") + " " + (q.get("explanation") or "")).lower()
    if cat == "xacsuat" or ch == "chuong_3" or re.search(r"xác suất|tổ hợp|hoán vị|chia kẹo|bayes", text):
        if cat == "xacsuat" or les in ("bai_01", "bai_02", "bai_06") or re.search(r"chia kẹo|euler|hoán vị|quy tắc đếm", text):
            return "xs_euler_bernoulli" if les == "bai_06" else "xs_dem_tuduy"
        return "xs_bayes" if re.search(r"bayes|có điều kiện", text) else "xs_trochoi_congnhan"
    if ch == "chuong_2" or re.search(r"nguyên hàm|tích phân|\\int", text):
        if les in ("bai_01", "bai_02", "bai_03", "bai_04") or re.search(r"vận tốc|gia tốc|quãng đường|chuyển động|vi phân", text):
            return "tp_chuyendong"
        if les in ("bai_07", "bai_08", "bai_09") or re.search(r"thể tích|khối tròn xoay|vật thể", text):
            return "tp_thetich"
        return "tp_dientich"
    if ch == "chuong_5" or re.search(r"oxyz|mặt cầu|mặt phẳng|vectơ", text):
        if les in ("bai_01", "bai_02", "bai_03"):
            return "oxyz_vecto"
        if les in ("bai_08", "bai_09", "bai_10"):
            return "oxyz_cuctri"
        return "oxyz_pt"
    if ch == "chuong_6" or re.search(r"góc nhị diện|khoảng cách|khối đa diện|khối nón|khối trụ|hình chóp|lăng trụ", text):
        if les in ("bai_05", "bai_06") or re.search(r"thể tích|nón|trụ|cầu", text):
            return "hkg_thetich"
        return "hkg_goc_kc"
    if ch == "chuong_4" or re.search(r"quy hoạch|đồ thị|dãy số|cấp số|lãi suất|tài chính", text):
        if les == "bai_03" or re.search(r"đường đi ngắn nhất|đỉnh|cạnh|đồ thị euler", text):
            return "lg_dothi_euler"
        if les in ("bai_01", "bai_02") or re.search(r"quy hoạch|hệ bất phương trình", text):
            return "tc_quyhoach_he"
        return "tc_dothi_dayso"
    if les == "bai_06" or re.search(r"elip|hypebol|parabol", text):
        return "hkg_conic"
    if les in ("bai_07", "bai_08"):
        return "hs_cohoc_tonghop"
    if les in ("bai_04", "bai_05"):
        return "hs_luonggiac_mu"
    return "hs_bac123"


def full_text(q):
    parts = [q.get("question") or ""]
    for o in q.get("options") or []:
        parts.append(o.get("text", "") if isinstance(o, dict) else str(o))
    for s in q.get("statements") or []:
        parts.append(s.get("text", ""))
    parts.append(q.get("explanation") or "")
    return " ".join(parts).lower()


def head_text(q):
    return (q.get("question") or "").lower()


RULES_VATLY = [
    ("HATNHAN", r"hạt nhân|phóng xạ|phân hạch|nhiệt hạch|proton|neutron|chu kì bán rã|chu kỳ bán rã|năng lượng liên kết|amu|uranium|tia anpha|tia gamma|đồng vị|\\alpha|\\beta|\\gamma"),
    ("TUTRUONG", r"từ trường|cảm ứng từ|lực từ|solenoid|cuộn dây|từ thông|suất điện động|điện từ|dòng điện xoay|\bi = |cường độ dòng điện|điện kế|nam châm|\\text\{t\}|tesla|máy biến áp|điện áp"),
    ("KHI", r"khí lí tưởng|khí lý tưởng|đẳng áp|đẳng nhiệt|đẳng tích|áp suất|chất khí|lượng khí|mol|boyle|charles|bơm|xi lanh|xilanh|pit-tông|pittông|thủy ngân.*ống|ống hình chữ u"),
    ("NHIET", r"nhiệt|nội năng|nước đá|hóa hơi|nóng chảy|thang|celsius|kelvin|động học phân tử|phân tử|năng lượng nhiệt|công suất"),
]
VATLY_DEFAULT = "NHIET"

RULES_TINHOC = [
    ("LAPTRINH", r"python|c\+\+|mã giả|đoạn chương trình|thuật toán|sắp xếp|tìm kiếm tuần tự|nhị phân|vòng lặp|\bwhile\b|input\(|print\(|\bdef "),
    ("CSDL", r"cơ sở dữ liệu|csdl|sql|select |bảng dữ liệu|khóa chính|khoá chính|truy vấn|hệ quản trị|access|bảng .* trường|record|bản ghi|trường dữ liệu|thống kê"),
    ("WEB", r"html|css|thẻ <|thẻ <|trang web|website|biểu mẫu|thuộc tính|font-|hyperlink|liên kết dẫn|<table|<ul|<ol|<p|<a |<img|<style|#[0-9a-f]{6}|selector|bộ chọn"),
    ("AI", r"trí tuệ nhân tạo|\bai\b|chatbot|trợ lí ảo|trợ lý ảo|học máy|machine learning|nhận dạng|robot|xe tự lái|uav|deepfake|mạng nơ-ron|dữ liệu lớn|big data"),
    ("MANG", r"mạng|wifi|wi-fi|\bip\b|giao thức|tcp|router|switch|modem|access point|ethernet|lan\b|wan\b|dhcp|dns|http|ftp|subnet|tường lửa|firewall|cáp|bảo mật|ddos|mã hóa|mã hoá|internet"),
    ("DAODUC", r"đạo đức|văn hóa|văn hoá|pháp luật|luật|bản quyền|sở hữu trí tuệ|tin giả|tin đồn|ứng xử|bắt nạt|nhân văn|quyền riêng tư|thông tin cá nhân|an toàn thông tin|email|lừa đảo|thảo luận trực tuyến|mạng xã hội"),
    ("HUONGNGHIEP", r"nghề|công việc|kiểm thử|kĩ sư|kỹ sư|lập trình viên|ngành|phần mềm|quy trình|nhân lực|tuyển dụng|đào tạo|hướng nghiệp"),
]


def classify_by_rules(q, rules, default):
    """Chấm điểm theo số lần xuất hiện từ khóa: phần câu hỏi (x3) + toàn văn (x1); hòa thì theo thứ tự luật."""
    head = head_text(q)
    text = full_text(q)
    best, best_score = default, 0
    for tid, rx in rules:
        score = 3 * len(re.findall(rx, head)) + len(re.findall(rx, text))
        if score > best_score:
            best, best_score = tid, score
    return best


def tinhoc_topic(q):
    head = head_text(q)
    if re.search(r"định hướng khoa học máy tính", head) and not re.search(r"trí tuệ nhân tạo|\bai\b", head):
        return "LAPTRINH"
    if re.search(r"định hướng tin học ứng dụng", head):
        t = classify_by_rules(q, [r for r in RULES_TINHOC if r[0] in ("WEB", "CSDL")], "CSDL")
        return t
    return classify_by_rules(q, RULES_TINHOC, "AI")


def tienganh_topic(q):
    head = (q.get("question") or "")
    if head.lower().startswith("read the following passage"):
        return "DOCDIEN"
    low = head.lower()
    if re.search(r"^_{3,}.*_{3,}|the (more|less|higher|bigger|better)\b|getting _{3,}|_{3,} (difficult|complex|polluted|attractive)|since|lately|recently|yesterday|first time|while |at \d|last year|any technology|has the|for \d|when i called|is \w+ing", low):
        return "NGUPHAP"
    return "TUVUNG"


# --------------------------------------------------------------------------
# Mức độ
# --------------------------------------------------------------------------
def difficulty_score(q):
    """Điểm độ khó tạm thời (heuristic-v1): độ dài lời giải/đề, số ý, phần thi, có hình."""
    part = int(q.get("part") or 1)
    s = len(q.get("explanation") or "") / 220.0
    s += len(q.get("question") or "") / 420.0
    s += 0.08 * len(q.get("statements") or [])
    s += {1: 0.0, 2: 0.5, 3: 0.9}.get(part, 0.0)
    if q.get("image"):
        s += 0.2
    return s


def assign_levels(items):
    """Chia mức theo phân vị trong từng chuyên đề; câu Phần 3 (trả lời ngắn) tối thiểu là TH."""
    n = len(items)
    order = sorted(range(n), key=lambda i: (items[i]["_score"], i))
    for rank, i in enumerate(order):
        pct = (rank + 0.5) / n
        for lv, _name, cut in LEVELS:
            if pct < cut:
                items[i]["level"] = lv
                break
        if int(items[i]["q"].get("part") or 1) == 3 and items[i]["level"] == "NB":
            items[i]["level"] = "TH"


# --------------------------------------------------------------------------
def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def collect(src):
    """Trả về list item: {subject, topic, skill, q, oldKey, legacy:(...)} theo thứ tự duyệt ổn định."""
    items = []

    d = load(os.path.join(src, "toan-ngoai.json"))
    for cat in d["categories"]:
        blocks = [(ch["id"], ch["lessons"]) for ch in cat.get("chapters", [])] or [(None, cat.get("lessons", []))]
        if cat.get("chapters") and cat.get("lessons"):
            blocks.append((None, cat["lessons"]))
        for ch_id, lessons in blocks:
            for les in lessons:
                for q in les["questions"]:
                    parts = ["toan", "ngoai", cat["id"]] + ([ch_id] if ch_id else []) + [les["id"], str(q.get("id"))]
                    items.append({
                        "subject": "toan",
                        "topic": toan_topic(cat["id"], ch_id, les["id"]),
                        "skill": toan_skill(q, cat["id"], ch_id or "", les["id"]),
                        "q": q, "oldKey": ":".join(parts),
                    })

    for subj, fname, src_kind, classifier in (
        ("vatly", "vatly-ngoai.json", "ngoai", lambda q: classify_by_rules(q, RULES_VATLY, VATLY_DEFAULT)),
        ("tinhoc", "tinhoc-ngoai.json", "ngoai", tinhoc_topic),
        ("tienganh", "tienganh-truong.json", "truong", tienganh_topic),
    ):
        d = load(os.path.join(src, fname))
        for cat in d["categories"]:
            for les in cat["lessons"]:
                for q in les["questions"]:
                    items.append({
                        "subject": subj, "topic": classifier(q), "skill": None, "q": q,
                        "oldKey": ":".join([subj, src_kind, cat["id"], les["id"], str(q.get("id"))]),
                    })
    return items


ALLOWED_QUESTION_KEYS = {
    "part", "type", "question", "options", "statements", "answer",
    "explanation", "image", "geogebra", "tolerance", "shuffle", "points", "skill",
}


def clean_question(q, new_id, skill):
    out = OrderedDict()
    out["id"] = new_id
    for k, v in q.items():
        if k == "id" or k not in ALLOWED_QUESTION_KEYS:
            continue
        if k == "image" and not v:
            continue
        if k == "options" and isinstance(v, list):
            norm_opts = []
            for opt in v:
                if isinstance(opt, str):
                    norm_opts.append(OrderedDict([("text", opt), ("shuffle", True)]))
                elif isinstance(opt, dict):
                    item = OrderedDict()
                    item["text"] = str(opt.get("text") or "")
                    if opt.get("image"):
                        item["image"] = opt["image"]
                    item["shuffle"] = bool(opt.get("shuffle", True))
                    norm_opts.append(item)
                else:
                    norm_opts.append(OrderedDict([("text", str(opt)), ("shuffle", True)]))
            out[k] = norm_opts
            continue
        out[k] = v
    if skill:
        out["skill"] = skill
    return out


def normalize_existing_bank(out_dir):
    """Chuẩn hóa định dạng các pack hiện có trong data/bank/** và đồng bộ mã băm SHA-1 vào data/catalog.json."""
    catalog_path = os.path.join(out_dir, "catalog.json")
    with open(catalog_path, "r", encoding="utf-8") as f:
        catalog = json.load(f)

    bank_root = os.path.join(out_dir, "bank")
    packs_changed = 0
    questions_changed = 0

    for root, _dirs, files in os.walk(bank_root):
        for fname in sorted(files):
            if not fname.endswith(".json"):
                continue
            fpath = os.path.join(root, fname)
            with open(fpath, "r", encoding="utf-8") as f:
                raw_before = f.read()
            payload = json.loads(raw_before, object_pairs_hook=OrderedDict)
            qs = payload.get("questions") or []
            new_qs = []
            file_q_changed = 0
            for q in qs:
                has_str_opt = isinstance(q.get("options"), list) and any(isinstance(o, str) for o in q["options"])
                has_extra_keys = any((k != "id" and k not in ALLOWED_QUESTION_KEYS) for k in q.keys())
                if has_str_opt or has_extra_keys:
                    new_qs.append(clean_question(q, q["id"], q.get("skill")))
                    file_q_changed += 1
                else:
                    new_qs.append(q)

            if file_q_changed > 0:
                payload["questions"] = new_qs
                raw_after = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
                with open(fpath, "w", encoding="utf-8") as f:
                    f.write(raw_after)
                pack_id = payload.get("packId")
                if pack_id and pack_id in catalog.get("packs", {}):
                    catalog["packs"][pack_id]["v"] = hashlib.sha1(raw_after.encode("utf-8")).hexdigest()[:8]
                packs_changed += 1
                questions_changed += file_q_changed

    if packs_changed > 0:
        with open(catalog_path, "w", encoding="utf-8") as f:
            json.dump(catalog, f, ensure_ascii=False, separators=(",", ":"))

    print(f"Đã chuẩn hóa {questions_changed} câu hỏi trên {packs_changed} pack.")


def merge_overlay_snapshot(overlay_path, out_dir):
    """
    Gộp gói `export-overlay.json` (xuất từ màn hình Admin/Errata Console) về thẳng
    kho tĩnh `data/bank/**` và tính lại chỉ mục + mã băm SHA-1 trong `data/catalog.json`.
    - Bảo toàn ID bất biến (`id`).
    - Ẩn/gỡ các câu mang trạng thái `status == "retired"`.
    - Cập nhật câu đã sửa nóng hoặc nối thêm câu mới được thăng hạng.
    """
    with open(overlay_path, "r", encoding="utf-8") as f:
        snapshot = json.load(f)

    overlay_packs = snapshot.get("packs") or {}
    catalog_path = os.path.join(out_dir, "catalog.json")
    with open(catalog_path, "r", encoding="utf-8") as f:
        catalog = json.load(f)

    code_to_subj = {v["code"]: k for k, v in SUBJECTS.items()}
    added_count = 0
    updated_count = 0
    retired_count = 0

    for pack_id, overlay_qs in overlay_packs.items():
        if not isinstance(overlay_qs, list) or not overlay_qs:
            continue
        parts = pack_id.split("-")
        if len(parts) < 3:
            print(f"[SKIP] Pack ID không hợp lệ: {pack_id}")
            continue
        subj_code = parts[0].upper()
        level_id = parts[-1].upper()
        topic_id = "-".join(parts[1:-1]).upper()
        subj = code_to_subj.get(subj_code, subj_code.lower())

        pack_file = os.path.join(out_dir, "bank", subj, f"{topic_id}-{level_id}.json")
        if os.path.exists(pack_file):
            with open(pack_file, "r", encoding="utf-8") as f:
                pack_payload = json.load(f)
        else:
            pack_payload = {
                "packId": pack_id,
                "subject": subj,
                "topic": topic_id,
                "level": level_id,
                "questions": [],
            }

        qs_by_id = OrderedDict((q["id"], q) for q in pack_payload.get("questions", []) if q.get("id"))

        for oq in overlay_qs:
            qid = oq.get("id")
            if not qid:
                continue
            if oq.get("status") == "retired":
                if qid in qs_by_id:
                    del qs_by_id[qid]
                    retired_count += 1
                continue
            cleaned = clean_question(oq, qid, oq.get("skill"))
            if qid in qs_by_id:
                qs_by_id[qid] = cleaned
                updated_count += 1
            else:
                qs_by_id[qid] = cleaned
                added_count += 1

        merged_qs = list(qs_by_id.values())
        pack_payload["questions"] = merged_qs
        raw = json.dumps(pack_payload, ensure_ascii=False, separators=(",", ":"))
        os.makedirs(os.path.dirname(pack_file), exist_ok=True)
        with open(pack_file, "w", encoding="utf-8") as f:
            f.write(raw)

        by_part = [0, 0, 0]
        for q in merged_qs:
            p_idx = max(0, min(2, int(q.get("part") or 1) - 1))
            by_part[p_idx] += 1

        catalog.setdefault("packs", {})[pack_id] = {
            "n": len(merged_qs),
            "p": by_part,
            "v": hashlib.sha1(raw.encode("utf-8")).hexdigest()[:8],
        }

    catalog["total"] = sum(int(m.get("n") or 0) for m in catalog.get("packs", {}).values())
    with open(catalog_path, "w", encoding="utf-8") as f:
        json.dump(catalog, f, ensure_ascii=False, separators=(",", ":"))

    print(
        f"Đã gộp overlay từ {overlay_path}: +{added_count} câu mới, "
        f"~{updated_count} câu sửa nóng, -{retired_count} câu gỡ bỏ. "
        f"Tổng ngân hàng: {catalog['total']} câu."
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", help="Thư mục chứa các file JSON nguồn cũ (dùng khi build lại từ đầu)")
    ap.add_argument("--merge-overlay", help="Đường dẫn file export-overlay.json để gộp vào data/bank/ & data/catalog.json")
    ap.add_argument("--normalize-existing", action="store_true", help="Chuẩn hóa định dạng options các pack hiện có trong data/bank/")
    ap.add_argument("--out", default="data", help="Thư mục dữ liệu đầu ra (mặc định: data)")
    args = ap.parse_args()

    if args.normalize_existing:
        normalize_existing_bank(args.out)
        return

    if args.merge_overlay:
        merge_overlay_snapshot(args.merge_overlay, args.out)
        return

    if not args.src:
        ap.error("Cần truyền --src <thư-mục-nguồn> hoặc --merge-overlay <file-overlay.json>")

    items = collect(args.src)
    by_topic = defaultdict(list)
    for it in items:
        it["_score"] = difficulty_score(it["q"])
        by_topic[(it["subject"], it["topic"])].append(it)
    for lst in by_topic.values():
        assign_levels(lst)

    bank_dir = os.path.join(args.out, "bank")
    bank_tmp_dir = os.path.join(args.out, "bank.tmp")
    if os.path.isdir(bank_tmp_dir):
        shutil.rmtree(bank_tmp_dir)

    existing_legacy = {}
    legacy_path = os.path.join(args.out, "legacy-key-map.json")
    if os.path.isfile(legacy_path):
        with open(legacy_path, "r", encoding="utf-8") as f:
            existing_legacy = json.load(f)

    packs = defaultdict(list)
    legacy = OrderedDict()
    counters = defaultdict(int)
    for old_id in existing_legacy.values():
        m = re.match(r"^([A-Z]+)-.+-(\d+)$", str(old_id))
        if m:
            for subj_key, meta in SUBJECTS.items():
                if meta["code"] == m.group(1):
                    counters[subj_key] = max(counters[subj_key], int(m.group(2)))

    for it in items:
        subj = it["subject"]
        reused_id = existing_legacy.get(it["oldKey"])
        if reused_id:
            new_id = reused_id
        else:
            counters[subj] += 1
            code = SUBJECTS[subj]["code"]
            new_id = f"{code}-{it['topic']}-{it['level']}-{counters[subj]:06d}"
        legacy[it["oldKey"]] = new_id
        packs[(subj, it["topic"], it["level"])].append(clean_question(it["q"], new_id, it["skill"]))

    manifest_packs = OrderedDict()
    for subj in SUBJECTS:
        for tid, *_ in TOPICS[subj]:
            for lv in LEVEL_IDS:
                qs = packs.get((subj, tid, lv))
                if not qs:
                    continue
                pack_id = f"{SUBJECTS[subj]['code']}-{tid}-{lv}"
                payload = {"packId": pack_id, "subject": subj, "topic": tid, "level": lv, "questions": qs}
                raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
                path = os.path.join(bank_tmp_dir, subj, f"{tid}-{lv}.json")
                os.makedirs(os.path.dirname(path), exist_ok=True)
                with open(path, "w", encoding="utf-8") as f:
                    f.write(raw)
                by_part = [0, 0, 0]
                for q in qs:
                    p_idx = max(0, min(2, int(q.get("part") or 1) - 1))
                    by_part[p_idx] += 1
                manifest_packs[pack_id] = {
                    "n": len(qs), "p": by_part,
                    "v": hashlib.sha1(raw.encode("utf-8")).hexdigest()[:8],
                }

    if os.path.isdir(bank_dir):
        shutil.rmtree(bank_dir)
    if os.path.isdir(bank_tmp_dir):
        os.replace(bank_tmp_dir, bank_dir)

    taxonomy = {
        "version": 1,
        "levels": [{"id": i, "name": n} for i, n, _ in LEVELS],
        "subjects": [
            {
                "id": s, "name": SUBJECTS[s]["name"], "icon": SUBJECTS[s]["icon"], "code": SUBJECTS[s]["code"],
                "topics": [{"id": t, "name": n, "icon": ic, "desc": d} for t, n, ic, d in TOPICS[s]],
            }
            for s in SUBJECTS
        ],
    }
    with open(os.path.join(args.out, "taxonomy.json"), "w", encoding="utf-8") as f:
        json.dump(taxonomy, f, ensure_ascii=False, indent=1)
    manifest = {"version": 1, "levelSource": "heuristic-v1", "total": len(items), "packs": manifest_packs}
    with open(os.path.join(args.out, "catalog.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(args.out, "legacy-key-map.json"), "w", encoding="utf-8") as f:
        json.dump(legacy, f, ensure_ascii=False, separators=(",", ":"))

    # Báo cáo
    print(f"Tổng {len(items)} câu, {len(manifest_packs)} pack")
    for subj in SUBJECTS:
        print(f"== {subj}")
        for tid, name, *_ in TOPICS[subj]:
            row = [len(packs.get((subj, tid, lv), [])) for lv in LEVEL_IDS]
            print(f"  {tid:12s} {sum(row):5d}  NB/TH/VD/VDC = {row}  {name}")


if __name__ == "__main__":
    main()
