"""從 docs/design/ui-spec.md §5 文案表產生 apps/web/src/copy/zh-TW.json 與 en.json。

ui-spec.md §5 是文案的唯一來源；JSON 是產物，不要手改。

用法（在 repo 根目錄執行）：
  python3 -I docs/design/tools/copy-export.py           # 產生／覆蓋兩個 JSON
  python3 -I docs/design/tools/copy-export.py --check   # 只檢查，JSON 與 spec 不一致或有錯時 exit 1

檢查項目：
  - key 不重複、格式為 a.b.c（英數字與點）
  - 每個 key 都有中文與英文，且不為空
  - 中英文的 {插值} 名稱集合相同
  - 兩個 JSON 的 key 集合完全相同
"""
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[3]
SPEC = ROOT / "docs/design/ui-spec.md"
OUT_DIR = ROOT / "apps/web/src/copy"
OUT = {"zh-TW": OUT_DIR / "zh-TW.json", "en": OUT_DIR / "en.json"}

KEY_RE = re.compile(r"^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z0-9]+)+$")
HEADING_PREFIX_RE = re.compile(r"^###\s.*`([A-Za-z0-9.]+)\.\*`\s*$")
ROW_RE = re.compile(r"^\|\s*`([^`]+)`\s*\|(.*)\|\s*$")
PLACEHOLDER_RE = re.compile(r"\{([A-Za-z][A-Za-z0-9_]*)\}")


def parse(spec_text):
    try:
        start = spec_text.index("\n## 5.")
        end = spec_text.index("\n## 6.", start)
    except ValueError:
        sys.exit("ui-spec.md 找不到 §5 或 §6 標題")
    section = spec_text[start:end]

    errors, zh, en = [], {}, {}
    prefix = None
    for lineno, line in enumerate(section.splitlines(), start=spec_text[:start].count("\n") + 1):
        h = HEADING_PREFIX_RE.match(line)
        if h:
            prefix = h.group(1)
            continue
        if line.startswith("### "):
            prefix = None  # 沒有前綴的小節：表格必須寫完整 key
            continue
        r = ROW_RE.match(line)
        if not r:
            continue
        raw_key, rest = r.group(1), r.group(2)
        cells = [c.strip() for c in rest.split("|")]
        if raw_key.startswith("."):
            if not prefix:
                errors.append(f"第 {lineno} 行：相對 key {raw_key} 所在小節沒有前綴")
                continue
            key = prefix + raw_key
        else:
            key = raw_key
        if not KEY_RE.match(key):
            errors.append(f"第 {lineno} 行：key 格式錯誤 {key!r}")
            continue
        if len(cells) != 2:
            errors.append(f"第 {lineno} 行：{key} 應有「繁中｜English」兩欄，實際 {len(cells)} 欄")
            continue
        zh_text, en_text = cells
        if key in zh:
            errors.append(f"第 {lineno} 行：key 重複 {key}")
            continue
        if not zh_text or not en_text:
            errors.append(f"第 {lineno} 行：{key} 缺少中文或英文")
            continue
        pz, pe = set(PLACEHOLDER_RE.findall(zh_text)), set(PLACEHOLDER_RE.findall(en_text))
        if pz != pe:
            errors.append(f"第 {lineno} 行：{key} 中英插值不一致 zh={sorted(pz)} en={sorted(pe)}")
        zh[key], en[key] = zh_text, en_text
    if not zh:
        errors.append("§5 沒有解析到任何文案")
    return zh, en, errors


def dump(d):
    return json.dumps(d, ensure_ascii=False, indent=2) + "\n"


def main():
    check = "--check" in sys.argv[1:]
    zh, en, errors = parse(SPEC.read_text(encoding="utf-8"))
    if errors:
        print("ui-spec.md §5 有錯誤：", *errors, sep="\n  ")
        return 1
    want = {"zh-TW": dump(zh), "en": dump(en)}

    if check:
        bad = []
        for lang, path in OUT.items():
            if not path.exists():
                bad.append(f"{path.relative_to(ROOT)} 不存在")
            elif path.read_text(encoding="utf-8") != want[lang]:
                bad.append(f"{path.relative_to(ROOT)} 與 ui-spec.md §5 不一致（請執行 copy-export.py 重新產生）")
        if bad:
            print(*bad, sep="\n")
            return 1
        print(f"OK：{len(zh)} 個 key，兩個 JSON 都與 ui-spec.md §5 一致")
        return 0

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for lang, path in OUT.items():
        path.write_text(want[lang], encoding="utf-8")
    print(f"已寫入 {len(zh)} 個 key → {OUT['zh-TW'].relative_to(ROOT)}、{OUT['en'].relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
