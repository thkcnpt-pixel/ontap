"""Export an On Tap teacher draft into two local import files."""
import argparse
import base64
import json
import re
import sys
from io import BytesIO
from pathlib import Path

from docx import Document
from docx.shared import Inches, Pt, Mm
from PIL import Image, ImageOps


def check(ok, message):
    if not ok:
        raise ValueError(message)


def fields(obj, required, optional=()):
    check(isinstance(obj, dict) and set(required) <= obj.keys() <= set(required) | set(optional),
          f"Cần các trường {required}, chỉ cho phép thêm {optional}")


def clean(value):
    check(isinstance(value, str) and value.strip() and not re.search(r"[\x00-\x1f]", value),
          "Cần chuỗi khác rỗng, trên một dòng")
    check(value.count("$") % 2 == 0 and "[CẦN CHÈN ẢNH]" not in value, "Kiểm tra công thức hoặc hình")
    return value.strip()


def picture(item, folder, doc, width):
    if "image" not in item:
        return
    relative = Path(clean(item["image"]))
    check(not relative.anchor and ".." not in relative.parts, "Cần ảnh tương đối trong thư mục đề")
    path = (folder / relative).resolve()
    check(folder in path.parents and path.is_file(), f"Ảnh không hợp lệ {relative}")
    with Image.open(path) as source:
        check(not getattr(source, "is_animated", False), "Cần ảnh tĩnh")
        image = ImageOps.exif_transpose(source).convert("RGBA")
    image.thumbnail((960, 960), Image.Resampling.LANCZOS)
    white = Image.new("RGB", image.size, "white")
    white.paste(image, mask=image.getchannel("A"))
    buf = BytesIO()
    white.save(buf, format="PNG", optimize=True)
    item["image"] = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
    doc.add_picture(buf, width=Inches(min(width, 6 * white.width / white.height)))


def write_question(q, index, folder, doc, previous):
    parts = {"mcq": 1, "truefalse": 2, "short": 3}
    check(isinstance(q, dict) and q.get("type") in parts, "Sai loại câu")
    part = parts[q["type"]]
    required = {1: ["options", "answer"], 2: ["statements"], 3: ["answer"]}[part]
    fields(q, ["type", "question", "explanation"] + required, ["image", "topicId", "levelId"])
    check(q.get("levelId", "NB") in ("NB", "TH", "VD", "VDC"), "Sai mức độ")
    for key in ("question", "topicId"):
        if key in q:
            q[key] = clean(q[key])
    q.update(part=part, id=f"q{index}")
    if part != previous:
        doc.add_heading("PHẦN " + "I" * part, level=1)
    doc.add_paragraph(f"Câu {index}: " + q["question"])
    picture(q, folder, doc, 3.8)
    answer = q.get("answer")
    if part == 1:
        check(type(answer) is int and 0 <= answer < 4, "Đáp án phải là số nguyên 0–3")
        options = q["options"]
        check(isinstance(options, list) and len(options) == 4, "Cần 4 phương án")
        for i, opt in enumerate(options):
            fields(opt, ["text"], ["image"])
            opt["text"] = clean(opt["text"])
            opt.update(index=i, shuffle=not re.search(r"cả\s+[a-d]|tất cả đều", opt["text"], re.I))
            doc.add_paragraph(("*" if i == answer else "") + "ABCD"[i] + ". " + opt["text"])
            picture(opt, folder, doc, 2.3)
    elif part == 2:
        items = q["statements"]
        check(isinstance(items, list) and len(items) == 4, "Cần 4 ý đúng sai")
        for label, item in zip("abcd", items):
            fields(item, ["text", "answer"])
            check(type(item["answer"]) is bool, "Đáp án từng ý phải là true hoặc false")
            item.update(id=label, text=clean(item["text"]))
            doc.add_paragraph(label + ") " + item["text"] + (" (Đ)" if item["answer"] else " (S)"))
        q["answer"] = [s["answer"] for s in items]
    else:
        check(isinstance(answer, list) and answer, "Cần mảng đáp án ngắn")
        q["answer"] = [clean(a) for a in answer]
        check(all(not re.search(r"[;|]", a) for a in q["answer"]), "Tách từng đáp án thành phần tử riêng")
        doc.add_paragraph("Đáp án: " + "; ".join(q["answer"]))
    if q["explanation"] != "":
        q["explanation"] = clean(q["explanation"])
        doc.add_paragraph("Lời giải: " + q["explanation"])
    return part


def export(source, out):
    draft = json.loads(source.read_text(encoding="utf-8-sig"))
    fields(draft, ["title", "questions"])
    questions = draft["questions"]
    check(isinstance(questions, list) and questions, "Đề phải có câu hỏi")
    doc = Document()
    section = doc.sections[0]
    section.page_width, section.page_height = Mm(210), Mm(297)
    section.top_margin = section.bottom_margin = Mm(18)
    section.left_margin = section.right_margin = Mm(22)
    normal = doc.styles["Normal"]
    normal.font.name = "Arial"
    normal.font.size = Pt(11)
    normal.paragraph_format.space_after = Pt(4)
    doc.add_heading(clean(draft["title"]), 0)
    previous = None
    for index, q in enumerate(questions, 1):
        try:
            start = len(doc.paragraphs)
            previous = write_question(q, index, source.resolve().parent, doc, previous)
            for p in doc.paragraphs[start:-1]:
                p.paragraph_format.keep_with_next = True
        except (ValueError, TypeError, OSError) as exc:
            raise ValueError(f"Câu {index}: {exc}") from exc

    count = sum("image" in item for q in questions for item in [q, *q.get("options", [])])
    out.mkdir(parents=True, exist_ok=True)
    word, data = out / "de-thi.docx", out / "de-thi.json"
    check(not word.exists() and not data.exists(), "Tệp đích đã tồn tại, hãy chọn thư mục mới")
    with word.open("xb") as stream:
        doc.save(stream)
    restored = Document(word)
    check(len(restored.inline_shapes) == count and
          [p.text for p in restored.paragraphs] == [p.text for p in doc.paragraphs],
          "Nội dung Word sai sau khi đọc lại")
    with data.open("x", encoding="utf-8") as stream:
        json.dump(draft, stream, ensure_ascii=False, indent=2)
    check(json.loads(data.read_text(encoding="utf-8")) == draft, "JSON sai sau khi đọc lại")
    print(f"{len(questions)} câu, {count} ảnh. {word} | {data}")


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    try:
        export(args.source, args.out)
    except (ValueError, TypeError, OSError, Image.DecompressionBombError) as error:
        parser.error(str(error))
