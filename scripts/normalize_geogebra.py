#!/usr/bin/env python3
"""
Chuẩn hóa đa luồng toàn bộ file .ggb trong assets/geogebra/:
- Nhóm đồ thị 2D bị ép thành khối nổi 3D và nhân hệ số scale vào công thức:
  gỡ hệ số scale (sx, sy), khôi phục phương trình gốc f(x), chuyển sang GeoGebra Classic 2D
  với khung nhìn (coordSystem) tự tính chuẩn theo giá trị thật và mở sẵn khung Algebra.
- Nhóm hình 3D / khối tròn xoay / đa nhánh 3D: giữ nguyên hình 3D đúng tỉ lệ và đảm bảo
  mở sẵn khung Algebra bên trái để giáo viên chiếu giảng bài.
- Cập nhật `geogebra.app` ("classic" / "3d") tương ứng trong data/bank/toan/NHTP-*.json.
"""
import argparse
import glob
import json
import math
import os
import re
import time
import xml.etree.ElementTree as ET
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from xml.sax.saxutils import escape as xml_escape

RE_CURVE = re.compile(r'<command name="Curve">\s*<input([^>]+)/>\s*(?:<output([^>]+)/>)?\s*</command>', re.S)
RE_SURF = re.compile(r'<command name="Surface">\s*<input([^>]+)/>', re.S)
RE_ATTR = re.compile(r'([a-zA-Z0-9_]+)="([^"]*)"')
RE_SCALE_X = re.compile(r'^([0-9.]+)\*\(\(u\)-\(([^)]+)\)\)$')
RE_SCALE_Y_PREFIX = re.compile(r'^([0-9.]+)\*\(')
RE_SLIDER_B = re.compile(
    r'<element type="numeric" label="b">.*?<value val="([^"]+)"\s*/>.*?<slider[^>]*min="([^"]+)"[^>]*max="([^"]+)"',
    re.S,
)
RE_TITLE = re.compile(r'<construction[^>]*title="([^"]*)"')
RE_A_INT = re.compile(r'\(\(1-u\)\*\(([^)]+)\)\+u\*b\)')

SAFE_MATH = {
    "sin": math.sin,
    "cos": math.cos,
    "tan": math.tan,
    "asin": math.asin,
    "acos": math.acos,
    "atan": math.atan,
    "exp": math.exp,
    "ln": lambda v: math.log(v) if v > 0 else float("nan"),
    "log": lambda v: math.log10(v) if v > 0 else float("nan"),
    "sqrt": lambda v: math.sqrt(v) if v >= 0 else float("nan"),
    "abs": abs,
    "Max": max,
    "Min": min,
    "max": max,
    "min": min,
    "pi": math.pi,
    "e": math.e,
}

COLORS_2D = [
    (21, 101, 192),   # blue
    (216, 67, 21),    # deep orange
    (106, 27, 154),   # purple
    (0, 131, 143),    # teal
]


def unwrap_outer_scale(expr: str):
    """Chỉ gỡ hệ số nhân ngoài cùng dạng `k*(INNER)` nếu dấu ngoặc khớp trọn biểu thức."""
    s = expr.strip()
    m = RE_SCALE_Y_PREFIX.match(s)
    if not m or not s.endswith(")"):
        return s, 1.0
    start_paren = m.end() - 1
    depth = 0
    for idx in range(start_paren, len(s)):
        ch = s[idx]
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                if idx == len(s) - 1:
                    inner = s[start_paren + 1 : -1].strip()
                    try:
                        k = float(m.group(1))
                    except ValueError:
                        return s, 1.0
                    return inner, k
                else:
                    return s, 1.0
    return s, 1.0


def ggb_expr_to_py(expr: str) -> str:
    py = expr.replace("^", "**")
    py = re.sub(r"\bMax\b", "max", py)
    py = re.sub(r"\bMin\b", "min", py)
    return py


def eval_samples(expr_x: str, umin: float, umax: float, n: int = 80):
    py = ggb_expr_to_py(expr_x)
    vals = []
    if n < 2:
        n = 2
    for i in range(n + 1):
        xv = umin + (umax - umin) * (i / n)
        try:
            env = dict(SAFE_MATH)
            env["x"] = xv
            yv = eval(py, {"__builtins__": {}}, env)
            if isinstance(yv, (int, float)) and math.isfinite(yv):
                vals.append(float(yv))
        except Exception:
            pass
    return vals


def u_to_x(expr: str) -> str:
    return re.sub(r"\bu\b", "x", expr)


def parse_attrs(attr_str: str) -> dict:
    return dict(RE_ATTR.findall(attr_str))


def build_2d_xml(title: str, funcs: list, b_slider: dict, a_int: float, use_between: bool) -> str:
    """
    funcs: list of dicts {name, expr, umin, umax}
    b_slider: {val, min, max}
    """
    all_x = []
    all_y = [0.0]
    for fn in funcs:
        all_x.extend([fn["umin"], fn["umax"]])
        ys = eval_samples(fn["expr"], fn["umin"], fn["umax"], 80)
        all_y.extend(ys)

    xmin_raw = min(all_x) if all_x else 0.0
    xmax_raw = max(all_x) if all_x else 5.0
    if xmax_raw <= xmin_raw:
        xmax_raw = xmin_raw + 5.0

    # Lọc ngoại lai nếu có tiệm cận
    finite_y = sorted(y for y in all_y if math.isfinite(y) and abs(y) < 1e7)
    if len(finite_y) >= 10:
        lo_idx = int(len(finite_y) * 0.02)
        hi_idx = max(lo_idx + 1, int(len(finite_y) * 0.98) - 1)
        ymin_raw = min(0.0, finite_y[lo_idx])
        ymax_raw = max(0.0, finite_y[hi_idx])
    elif finite_y:
        ymin_raw = min(0.0, min(finite_y))
        ymax_raw = max(0.0, max(finite_y))
    else:
        ymin_raw, ymax_raw = -2.0, 10.0

    if ymax_raw - ymin_raw < 1e-3:
        ymin_raw -= 2.0
        ymax_raw += 2.0

    x_span = xmax_raw - xmin_raw
    y_span = ymax_raw - ymin_raw
    x_lo = xmin_raw - x_span * 0.14
    x_hi = xmax_raw + x_span * 0.14
    y_lo = ymin_raw - y_span * 0.16
    y_hi = ymax_raw + y_span * 0.22

    vw, vh = 900.0, 660.0
    scale_x = vw / (x_hi - x_lo)
    scale_y = vh / (y_hi - y_lo)
    x_zero = -x_lo * scale_x
    y_zero = y_hi * scale_y

    # Clamp hợp lý để tránh lỗi render
    scale_x = max(1e-4, min(1e5, scale_x))
    scale_y = max(1e-4, min(1e5, scale_y))

    b_min = b_slider["min"]
    b_max = b_slider["max"]
    b_val = b_slider["val"]
    if b_max <= b_min:
        b_min, b_max = xmin_raw, xmax_raw
    if not (b_min <= b_val <= b_max):
        b_val = (b_min + b_max) / 2.0
    b_step = round((b_max - b_min) / 100.0, 4)
    if b_step <= 0:
        b_step = 0.1

    func_elems = []
    for i, fn in enumerate(funcs):
        r, g, b_col = COLORS_2D[i % len(COLORS_2D)]
        name = fn["name"]
        expr_esc = xml_escape(fn["expr"])
        func_elems.append(
            f'  <command name="Function">\n'
            f'    <input a0="{expr_esc}" a1="{fn["umin"]:.6g}" a2="{fn["umax"]:.6g}" />\n'
            f'    <output a0="{name}" />\n'
            f'  </command>\n'
            f'  <element type="function" label="{name}">\n'
            f'    <show object="true" label="true" />\n'
            f'    <objColor r="{r}" g="{g}" b="{b_col}" alpha="0" />\n'
            f'    <lineStyle thickness="4" type="0" />\n'
            f'  </element>'
        )

    f0 = funcs[0]["name"]
    if use_between and len(funcs) >= 2:
        f1 = funcs[1]["name"]
        int_block = (
            f'  <command name="IntegralBetween">\n'
            f'    <input a0="{f0}" a1="{f1}" a2="{a_int:.6g}" a3="b" />\n'
            f'    <output a0="S" />\n'
            f'  </command>'
        )
    else:
        int_block = (
            f'  <command name="Integral">\n'
            f'    <input a0="{f0}" a1="{a_int:.6g}" a2="b" />\n'
            f'    <output a0="S" />\n'
            f'  </command>'
        )

    title_esc = xml_escape(title or "Đồ thị GeoGebra 2D")
    return f'''<?xml version="1.0" encoding="utf-8"?>
<geogebra format="5.0" version="5.2.826.0" app="classic" platform="w" xsi:noNamespaceSchemaLocation="http://www.geogebra.org/apps/xsd/ggb.xsd" xmlns="" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<gui>
  <window width="1280" height="760" />
  <perspectives>
    <perspective id="tmp">
      <panes>
        <pane location="" divider="0.28" orientation="1" />
      </panes>
      <views>
        <view id="512" toolbar="0" visible="false" inframe="false" stylebar="false" location="1,1" size="500" window="100,100,600,400" />
        <view id="1" visible="true" inframe="false" stylebar="true" location="1" size="900" window="100,100,600,400" />
        <view id="2" visible="true" inframe="false" stylebar="true" location="3" size="340" tab="ALGEBRA" window="100,100,250,400" />
      </views>
      <toolbar show="true" items="0 73 62 | 1 501 67 , 5 19 , 72 75 76 | 2 15 45 , 18 65 , 7 37 | 4 3 8 9 , 13 44 , 58 , 47 | 16 51 64 , 70 | 10 34 53 11 , 24  20 22 , 21 23 | 55 56 57 , 12 | 36 46 , 38 49  50 , 71  14  68 | 30 29 54 32 31 33 | 25 17 26 60 52 61 | 40 41 42 , 27 28 35 , 6" position="1" help="false" />
      <input show="true" cmd="true" top="algebra" />
    </perspective>
  </perspectives>
  <labelingStyle val="0" />
  <font size="15" />
</gui>
<euclidianView>
  <viewNumber viewNo="1" />
  <size width="900" height="660" />
  <coordSystem xZero="{x_zero:.4f}" yZero="{y_zero:.4f}" scale="{scale_x:.6f}" yscale="{scale_y:.6f}" />
  <evSettings axes="true" grid="true" gridIsBold="false" pointCapturing="3" rightAngleStyle="1" checkboxSize="26" gridType="0" />
  <bgColor r="255" g="255" b="255" />
  <axesColor r="0" g="0" b="0" />
  <gridColor r="192" g="192" b="192" />
  <lineStyle axes="1" grid="0" />
  <axis id="0" show="true" label="x" unitLabel="" tickStyle="1" showNumbers="true" />
  <axis id="1" show="true" label="y" unitLabel="" tickStyle="1" showNumbers="true" />
</euclidianView>
<kernel>
  <continuous val="false" />
  <decimals val="2" />
  <angleUnit val="degree" />
</kernel>
<construction title="{title_esc}" author="" date="">
{chr(10).join(func_elems)}
  <element type="numeric" label="b">
    <value val="{b_val:.6g}" />
    <slider min="{b_min:.6g}" max="{b_max:.6g}" absoluteScreenLocation="true" width="200" x="40" y="55" fixed="false" horizontal="true" showAlgebra="true" />
    <lineStyle thickness="10" type="0" />
    <show object="true" label="true" />
    <objColor r="198" g="40" b="40" alpha="0.1" />
    <animation step="{b_step:.6g}" speed="1" type="0" playing="false" />
  </element>
{int_block}
  <element type="numeric" label="S">
    <show object="true" label="true" />
    <objColor r="46" g="125" b="50" alpha="0.25" />
    <lineStyle thickness="2" type="0" />
  </element>
  <expression label="A" exp="(b, {f0}(b))" type="point" />
  <element type="point" label="A">
    <show object="true" label="true" />
    <objColor r="198" g="40" b="40" alpha="0" />
    <pointSize val="5" />
    <labelMode val="2" />
  </element>
</construction>
</geogebra>'''


def ensure_algebra_visible_3d(xml: str) -> str:
    """Đảm bảo file 3D bật sẵn khung Algebra (view id=2) bên trái khi thầy chiếu giảng bài."""
    if 'id="2"' in xml and 'visible="false"' in xml:
        xml = re.sub(
            r'(<view\s+id="2"[^>]*?)visible="false"',
            r'\1visible="true"',
            xml,
            count=1,
        )
    return xml


def process_one_ggb(file_path: str, dry_run: bool = False) -> dict:
    rel_path = file_path.replace("\\", "/")
    with zipfile.ZipFile(file_path, "r") as z:
        xml = z.read("geogebra.xml").decode("utf-8", errors="replace")
        other_entries = {name: z.read(name) for name in z.namelist() if name != "geogebra.xml"}

    has_rot = bool(re.search(r"cos\(v\)|sin\(v\)", xml))
    has_b_extrude = ('label="b"' in xml) and ('a2="1.2"' in xml or 'a2="0.9"' in xml)
    curve_matches = RE_CURVE.findall(xml)
    z0_curves = []
    for inp_str, _ in curve_matches:
        attrs = parse_attrs(inp_str)
        if attrs.get("a2") == "0" and attrs.get("a3") == "u":
            z0_curves.append(attrs)

    # Nhóm A: Đồ thị 2D bị ép khối nổi 3D (có thanh trượt b và 1-3 đường cong trong z=0)
    if has_b_extrude and not has_rot and 1 <= len(z0_curves) <= 3:
        funcs = []
        names = ["f", "g", "h"]
        had_scale = False
        valid = True
        for idx, attrs in enumerate(z0_curves):
            a0 = attrs.get("a0", "").strip()
            a1 = attrs.get("a1", "").strip()
            try:
                umin = float(attrs.get("a4", "0"))
                umax = float(attrs.get("a5", "5"))
            except ValueError:
                valid = False
                break

            if a0 != "u":
                mx = RE_SCALE_X.match(a0)
                if mx:
                    had_scale = True
                else:
                    valid = False
                    break

            unwrapped_y, ky = unwrap_outer_scale(a1)
            if ky != 1.0:
                had_scale = True
            expr_x = u_to_x(unwrapped_y)
            # Không chấp nhận biểu thức còn chứa biến phụ lạ không định nghĩa
            if not expr_x:
                valid = False
                break
            funcs.append({"name": names[idx], "expr": expr_x, "umin": umin, "umax": umax})

        if valid and funcs:
            m_b = RE_SLIDER_B.search(xml)
            if m_b:
                try:
                    b_slider = {
                        "val": float(m_b.group(1)),
                        "min": float(m_b.group(2)),
                        "max": float(m_b.group(3)),
                    }
                except ValueError:
                    b_slider = {"val": funcs[0]["umax"] * 0.7, "min": funcs[0]["umin"], "max": funcs[0]["umax"]}
            else:
                b_slider = {"val": funcs[0]["umax"] * 0.7, "min": funcs[0]["umin"], "max": funcs[0]["umax"]}

            m_a = RE_A_INT.search(xml)
            try:
                a_int = float(m_a.group(1)) if m_a else funcs[0]["umin"]
            except ValueError:
                a_int = funcs[0]["umin"]

            # Kiểm tra xem Surface cũ có phải IntegralBetween giữa 2 hàm (không phải 0)
            use_between = False
            if len(funcs) >= 2:
                surfs = RE_SURF.findall(xml)
                if surfs and "(1-v)*(0)+" not in surfs[0]:
                    use_between = True

            m_t = RE_TITLE.search(xml)
            title = m_t.group(1) if m_t else ""
            new_xml = build_2d_xml(title, funcs, b_slider, a_int, use_between)
            # Verify XML syntax strictly
            ET.fromstring(new_xml.encode("utf-8"))

            if not dry_run:
                with zipfile.ZipFile(file_path, "w", zipfile.ZIP_DEFLATED) as zout:
                    zout.writestr("geogebra.xml", new_xml.encode("utf-8"))
                    for k, v in other_entries.items():
                        if k != "geogebra_thumbnail.png":
                            zout.writestr(k, v)
            return {
                "file": rel_path,
                "action": "converted_2d",
                "had_scale": had_scale,
                "funcs": [f["expr"] for f in funcs],
            }

    # Nhóm B: Giữ 3D, chỉ bật sẵn khung Algebra nếu đang bị ẩn
    new_xml_3d = ensure_algebra_visible_3d(xml)
    changed_3d = new_xml_3d != xml
    if changed_3d:
        ET.fromstring(new_xml_3d.encode("utf-8"))
        if not dry_run:
            with zipfile.ZipFile(file_path, "w", zipfile.ZIP_DEFLATED) as zout:
                zout.writestr("geogebra.xml", new_xml_3d.encode("utf-8"))
                for k, v in other_entries.items():
                    zout.writestr(k, v)
    return {
        "file": rel_path,
        "action": "kept_3d_algebra_on" if changed_3d else "kept_3d",
        "had_scale": False,
        "funcs": [],
    }


def update_nhtp_jsons(converted_2d_set: set, dry_run: bool = False) -> int:
    updated_questions = 0
    for jpath in sorted(glob.glob("data/bank/toan/NHTP-*.json")):
        with open(jpath, "r", encoding="utf-8") as f:
            data = json.load(f)
        changed = False
        for q in data.get("questions", []):
            ggb = q.get("geogebra")
            if isinstance(ggb, dict) and ggb.get("file") in converted_2d_set:
                if ggb.get("app") != "classic":
                    ggb["app"] = "classic"
                    changed = True
                    updated_questions += 1
        if changed and not dry_run:
            with open(jpath, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    return updated_questions


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true", help="Chỉ kiểm tra, không ghi đè file")
    parser.add_argument("--workers", type=int, default=24, help="Số luồng song song")
    args = parser.parse_args()

    t0 = time.perf_counter()
    files = sorted(glob.glob("assets/geogebra/**/*.ggb", recursive=True))
    results = []
    errors = []

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futs = {pool.submit(process_one_ggb, f, args.dry_run): f for f in files}
        for fut in as_completed(futs):
            fp = futs[fut]
            try:
                results.append(fut.result())
            except Exception as exc:
                errors.append((fp, str(exc)))

    conv_2d = [r for r in results if r["action"] == "converted_2d"]
    kept_3d_on = [r for r in results if r["action"] == "kept_3d_algebra_on"]
    kept_3d = [r for r in results if r["action"] == "kept_3d"]
    conv_set = {r["file"] for r in conv_2d}
    json_updated = update_nhtp_jsons(conv_set, args.dry_run)

    elapsed = time.perf_counter() - t0
    mode_lbl = "DRY-RUN" if args.dry_run else "APPLIED"
    print(f"[{mode_lbl}] Done in {elapsed:.2f}s with {args.workers} threads")
    print(f"  Total .ggb scanned   : {len(files)}")
    print(f"  Converted to 2D clean: {len(conv_2d)} (removed scale in {sum(1 for r in conv_2d if r['had_scale'])})")
    print(f"  Kept 3D (Algebra ON) : {len(kept_3d_on)}")
    print(f"  Kept 3D (unchanged)  : {len(kept_3d)}")
    print(f"  JSON app->classic    : {json_updated}")
    print(f"  Errors               : {len(errors)}")
    for fp, err in errors[:10]:
        print(f"    ERR {fp}: {err}")
    for sample in sorted(conv_2d, key=lambda x: x["file"])[:5]:
        print(f"  Sample 2D: {sample['file']} -> {sample['funcs']}")


if __name__ == "__main__":
    main()
