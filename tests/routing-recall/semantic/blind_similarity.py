"""盲測撰寫者的隔離檢查（第六輪 §M.2；PM 2026-12-15）：只輸出比例，不輸出任何字串內容。

- 字串常值重疊：受檢生成器裡長度 ≥ 6 的字串常值（去重；樣板字串拆掉插值，各段 ≥ 6 才算），有多少比例出現在「舊生成器」的字串常值集合裡。
- 識別字重疊：受檢生成器和指定參考生成器（預設 train-y）的識別字（長度 ≥ 6，排除 TS 常見詞、fake.ts／schema.ts 匯出的名稱）。
- fake.ts、schema.ts 是所有撰寫者都可以讀的共用檔，從分子、分母都排除。

防呆（PM 裁定）：預設**不讀** holdout、holdout-b、holdout-c 的生成器（holdout-c 凍結；holdout、holdout-b 已退役）。
要納入必須明確加 --unfreeze，而且要在報告裡註明（比照 tests/routing-recall/eval.ts 的 --unfreeze）。

用法：
  python3 tests/routing-recall/semantic/blind_similarity.py --check train-z7 --baseline train-z6 [--extra /path/to/backup.ts ...] [--ref train-y] [--json out.json]
降級判準（第六輪）：受檢者的字串重疊比例 > 2 × 對照組（baseline）。
"""
import argparse
import glob
import json
import os
import re
import sys

SRC = os.path.normpath(os.path.join(os.path.dirname(__file__), '..', '..', '..', 'datasets', 'synthetic', 'src'))
FROZEN = ('holdout', 'holdout-b', 'holdout-c')
NOT_GENERATORS = ('augment',)
STR = re.compile(r"""'((?:[^'\\\n]|\\.){6,})'|"((?:[^"\\\n]|\\.){6,})"|`((?:[^`\\]|\\.){6,})`""")
IDENT = re.compile(r'\b[A-Za-z_][A-Za-z0-9_]{5,}\b')
KW = {'export', 'function', 'return', 'import', 'string', 'number', 'boolean', 'readonly', 'Record', 'Partial', 'length', 'filter', 'includes', 'replace',
      'toLowerCase', 'toUpperCase', 'padStart', 'repeat', 'forEach', 'console', 'process', 'undefined', 'typeof', 'default', 'switch', 'Object', 'entries',
      'values', 'unknown', 'concat', 'indexOf', 'reduce', 'String', 'Number', 'stringify'}


def ts_files(d):
    return sorted(glob.glob(os.path.join(d, '**', '*.ts'), recursive=True))


def strings(files):
    out = set()
    for f in files:
        for m in STR.finditer(open(f, encoding='utf-8').read()):
            s = next(g for g in m.groups() if g is not None)
            for part in re.split(r'\$\{[^}]*\}', s):
                if len(part.strip()) >= 6:
                    out.add(part.strip())
    return out


def idents(files):
    out = set()
    for f in files:
        out |= set(IDENT.findall(open(f, encoding='utf-8').read()))
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--check', nargs='+', required=True, help='受檢的生成器目錄名（datasets/synthetic/src 底下），例如 train-z7')
    ap.add_argument('--baseline', required=True, help='對照組的生成器目錄名，例如 train-z6')
    ap.add_argument('--ref', default='train-y', help='識別字重疊的參考生成器（預設 train-y）')
    ap.add_argument('--extra', nargs='*', default=[], help='另外納入「舊生成器」的檔案（例如 repo 外的生成器備份）')
    ap.add_argument('--unfreeze', action='store_true', help='連 holdout、holdout-b、holdout-c 的生成器也讀（報告裡必須註明）')
    ap.add_argument('--json', help='把結果寫成 JSON')
    a = ap.parse_args()

    names = sorted(os.path.basename(d) for d in glob.glob(os.path.join(SRC, '*')) if os.path.isdir(d) and os.path.basename(d) not in NOT_GENERATORS)
    for n in a.check + [a.baseline, a.ref]:
        if n in FROZEN and not a.unfreeze:
            sys.exit(f'{n} 是凍結或退役的 holdout，預設不讀。確定要讀時加 --unfreeze，並在報告中註明。')
        if n not in names:
            sys.exit(f'找不到生成器目錄 {n}（{SRC}）')
    skipped = [n for n in names if n in FROZEN and not a.unfreeze]
    subjects = set(a.check) | {a.baseline}
    old = [n for n in names if n not in subjects and n not in skipped]
    if a.unfreeze:
        print('警告：--unfreeze，holdout、holdout-b、holdout-c 的生成器也被讀取，請在報告中註明。', file=sys.stderr)

    shared = [os.path.join(SRC, 'fake.ts'), os.path.join(SRC, 'schema.ts')]
    base_str, base_id = strings(shared), idents(shared)
    old_files = {n: ts_files(os.path.join(SRC, n)) for n in old}
    for e in a.extra:
        old_files[os.path.basename(e)] = [e]
    old_str = {n: strings(fs) - base_str for n, fs in old_files.items()}
    old_all = set().union(*old_str.values()) if old_str else set()
    ref_id = idents(ts_files(os.path.join(SRC, a.ref)) + [e for e in a.extra]) - base_id - KW

    res = {'old_generators': sorted(old_files), 'skipped_frozen': skipped, 'unfreeze': a.unfreeze, 'ref': a.ref, 'subjects': {}}
    for n in sorted(subjects):
        fs = ts_files(os.path.join(SRC, n))
        zs, zi = strings(fs) - base_str, idents(fs) - base_id - KW
        res['subjects'][n] = {
            'n_strings': len(zs),
            'string_overlap_ratio': round(len(zs & old_all) / max(1, len(zs)), 4),
            'by_source': {k: round(len(zs & v) / max(1, len(zs)), 4) for k, v in sorted(old_str.items())},
            'n_idents': len(zi),
            'ident_in_ref_ratio': round(len(zi & ref_id) / max(1, len(zi)), 4),
            'ident_jaccard_ref': round(len(zi & ref_id) / max(1, len(zi | ref_id)), 4),
        }
    b = res['subjects'][a.baseline]['string_overlap_ratio']
    res['verdict'] = {n: {'ratio_vs_baseline': round(res['subjects'][n]['string_overlap_ratio'] / max(b, 1e-9), 3),
                          'over_2x_baseline': res['subjects'][n]['string_overlap_ratio'] > 2 * b} for n in a.check}
    print(json.dumps(res, ensure_ascii=False, indent=1))
    if a.json:
        json.dump(res, open(a.json, 'w'), ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main()
