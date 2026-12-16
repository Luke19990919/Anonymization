"""WCAG 2.x contrast check for tokens.css. Usage: python3 -I contrast.py <tokens.css>"""
import re, sys

css = open(sys.argv[1], encoding="utf-8").read()

def block(selector_regex):
    m = re.search(selector_regex + r"\s*\{(.*?)\n\}", css, re.S)
    return dict(re.findall(r"--([\w-]+):\s*(#[0-9a-fA-F]{6})", m.group(1)))

base = dict(re.findall(r"--([\w-]+):\s*(#[0-9a-fA-F]{6})", css.split("/* ---------- 淺色主題")[0]))

# 半透明的徽章底（--stage-badge-bg）疊在全白影格上的合成色：說明文字對比的最差情況
_m = re.search(r"--stage-badge-bg:\s*rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)", css)
if _m:
    _r, _g, _b, _a = int(_m[1]), int(_m[2]), int(_m[3]), float(_m[4])
    base["stage-badge-bg-worst"] = "#" + "".join(f"{round(c * _a + 255 * (1 - _a)):02x}" for c in (_r, _g, _b))
light = {**base, **block(r":root,\s*:root\[data-theme=\"light\"\]")}
dark = {**base, **block(r":root\[data-theme=\"dark\"\]")}
media = {**base, **block(r":root:not\(\[data-theme=\"light\"\]\)")}
assert {k: v for k, v in media.items()} == dark, "prefers-color-scheme block drifted from data-theme=dark block"

def lum(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    c = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]

def ratio(a, b):
    la, lb = sorted((lum(a), lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)

# (fg, bg, minimum, purpose)
T, U = 4.5, 3.0
pairs = [
    ("color-text", "color-bg", T, "內文 / 頁面底"),
    ("color-text", "color-surface", T, "內文 / 卡片"),
    ("color-text", "color-surface-2", T, "內文 / 次層底"),
    ("color-text-muted", "color-bg", T, "次要文字 / 頁面底"),
    ("color-text-muted", "color-surface", T, "次要文字 / 卡片"),
    ("color-text-muted", "color-surface-2", T, "次要文字 / 次層底"),
    ("color-on-primary", "color-primary", T, "主要按鈕文字"),
    ("color-on-primary", "color-primary-hover", T, "主要按鈕 hover"),
    ("color-primary", "color-surface", T, "連結文字 / 卡片"),
    ("color-primary", "color-bg", T, "連結文字 / 頁面底"),
    ("color-on-primary-soft", "color-primary-soft", T, "本機保護區塊文字"),
    ("color-on-stop", "color-stop", T, "停止分享按鈕"),
    ("color-on-stop", "color-stop-hover", T, "停止分享 hover"),
    ("color-stop", "color-surface", U, "停止按鈕邊界 / 卡片"),
    ("color-success", "color-surface", T, "成功文字 / 卡片"),
    ("color-warning", "color-surface", T, "警示文字 / 卡片"),
    ("color-danger", "color-surface", T, "危險文字 / 卡片"),
    ("color-info", "color-surface", T, "資訊文字 / 卡片"),
    ("color-on-success-soft", "color-success-soft", T, "成功提示框"),
    ("color-on-warning-soft", "color-warning-soft", T, "警示提示框"),
    ("color-on-danger-soft", "color-danger-soft", T, "危險提示框"),
    ("color-on-info-soft", "color-info-soft", T, "資訊提示框"),
    ("color-text-muted", "color-warning-soft", T, "次要文字 / 警示提示框"),
    ("color-text-muted", "color-info-soft", T, "次要文字 / 資訊提示框"),
    ("color-text-muted", "color-danger-soft", T, "次要文字 / 危險提示框"),
    ("color-text-muted", "color-success-soft", T, "次要文字 / 成功提示框"),
    ("color-success", "color-success-soft", U, "成功圖示 / 提示框"),
    ("color-warning", "color-warning-soft", U, "警示圖示 / 提示框"),
    ("color-danger", "color-danger-soft", U, "危險圖示 / 提示框"),
    ("color-info", "color-info-soft", U, "資訊圖示 / 提示框"),
    ("color-border-strong", "color-surface", U, "輸入框邊界 / 卡片"),
    ("color-border-strong", "color-bg", U, "輸入框邊界 / 頁面底"),
    ("color-focus", "color-surface", U, "焦點框 / 卡片"),
    ("color-focus", "color-bg", U, "焦點框 / 頁面底"),
    ("color-primary", "color-bg", U, "checkbox 勾選 / 頁面底"),
    ("color-mask-chip", "color-surface", U, "示意圖遮罩塊 / 卡片"),
    ("color-mask-chip", "color-skeleton", 1.4, "遮罩塊與灰條可區分（參考值）"),
]
stage_pairs = [
    ("stage-text", "stage-bg", T, "觀看區文字"),
    ("stage-text-muted", "stage-bg", T, "觀看區次要文字"),
    ("mask-fill", "stage-bg", 1.5, "遮罩可與黑底區分（參考值）"),
    ("stage-warning", "stage-bg", U, "畫面更新延遲：外框／圖示／徽章邊框"),
    ("overlay-uncertain", "overlay-halo", U, "檢查結果圖：不確定框 / 深色外框"),
    ("overlay-leak", "overlay-halo", U, "檢查結果圖：漏遮標記 / 深色外框"),
    ("overlay-target", "overlay-halo", U, "檢查結果圖：可點選文字 hover／focus / 深色外框"),
    ("overlay-tag-text", "overlay-halo", T, "檢查結果圖：編號標籤文字"),
    ("stage-text-muted", "stage-badge-bg-worst", T, "延遲說明內文 / 徽章底疊在全白影格上（最差情況）"),
]

fails = 0
out = ["| 主題 | 前景 | 背景 | 比值 | 門檻 | 結果 | 用途 |", "|---|---|---|---:|---:|---|---|"]
for name, theme in (("light", light), ("dark", dark)):
    for fg, bg, need, why in pairs:
        r = ratio(theme[fg], theme[bg])
        ok = r >= need
        fails += not ok
        out.append(f"| {name} | `--{fg}` {theme[fg]} | `--{bg}` {theme[bg]} | {r:.2f} | {need} | {'PASS' if ok else 'FAIL'} | {why} |")
for fg, bg, need, why in stage_pairs:
    r = ratio(base[fg], base[bg])
    ok = r >= need
    fails += not ok
    out.append(f"| both | `--{fg}` {base[fg]} | `--{bg}` {base[bg]} | {r:.2f} | {need} | {'PASS' if ok else 'FAIL'} | {why} |")
print("\n".join(out))
print(f"\nFAILS: {fails}")
sys.exit(1 if fails else 0)
