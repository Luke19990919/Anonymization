#!/bin/bash
# 語意模型第八輪（semantic-model-evaluation.md §O；ADR-014 §15、ADR-013 補充 E）：
#   - 規則 v8（第七輪的開關，再加 Vn/Mb/Xg/Ug/Qi/Ka/Fp/Ul/Cd/Lf/Pn，text.ts 的 NO_LABEL_RULES）
#   - 擴充 profile r8：標註不變，模型看到的框依網頁 det 框的比例外擴（inject.ts expandGeometry，det_h／fontPx 1.2–1.8，約一半的頁）
#   - z11（seed 9111）、z12（seed 9211）進訓練；第七輪的盲測 seed 9101／9201 不再使用，新的評估 seed 是 9141／9241（不是盲測）
#   - 訓練與評估都先套指引 v3.2，再依撰寫時的指引版本疊上 v3.4、v3.5 改寫（見 $S/r8/export8.sh）
#   - 特徵 fr = fontPx ／頁內 fontPx 中位數（glyph-v1；網頁端以 det 框高 ÷ k 估算 fontPx）
#   - --unk-reason 0.02：每個框以 2% 機率把理由換成 <unk>，讓 <unk> 的 embedding 有訓練到（執行期沒訓練過的理由送 <unk>）
# 盲測撰寫者 z13（9301）、z14（9401）從未進訓練、不調規則，模型數字鎖定前只看彙總（ADR-014 §15）。
#
# 可以中斷：重跑本腳本時，已完成的實驗（有 result.json）會跳過，進行中的實驗以 --resume 從 checkpoint 接續。
# 用法：caffeinate -i bash run_round8.sh <暫存目錄 S> [cap|main|drop|logo|blind]
#   cap  ：z4–z7、z11、z12 降採樣（第六輪的規則：每位不超過 a b x y z1 z2 z3 中框數最多的一位）
#   main ：main（13 位撰寫者）。評估：dev、13 位撰寫者的 eval，以及 z1–z7、z11、z12 的 val（val 只給溫度校準）
#   drop ：main-drop，同 main，加 --rule-dropout 0.15
#   logo ：PM 指定的順序，每折先 main 設定、再 drop 設定：z12、z11、z7、z6、z2、z3
#   blind：每個已訓練好的模型都在 z13、z14 上評估（結果在 <模型>/z13/、<模型>/z14/）
# 每次訓練的起訖寫進 $S/r8/train/gpu-log.txt；訓練 log 在 $R/<實驗>.log。
# 暫停：touch $S/r8/train/PAUSE（等下一個 checkpoint 寫完就結束訓練程序）；恢復：刪掉 PAUSE，用同樣的參數重跑。
set -u
S=$1; PHASE=${2:-main}
R=$S/r8/train; HERE=$(cd "$(dirname "$0")" && pwd)
export HF_HOME=$S/hf HF_HUB_OFFLINE=1
PY=("$S/semvenv/bin/python" "$HERE/train_page.py" --epochs 3 --log-every 200 --maxboxes 768 --unk-reason 0.02)
SRC=(a b x y z1 z2 z3 z4 z5 z6 z7 z11 z12)
CAPPED=(z4 z5 z6 z7 z11 z12)
cap() {
  "$S/semvenv/bin/python" - "$R" "${CAPPED[@]}" <<'PY'
import json, sys, os
R = sys.argv[1]; capped = sys.argv[2:]
nb = lambda f: [len(json.loads(l)['boxes']) for l in open(f)]
others = {s: sum(nb(f'{R}/{s}.v35.jsonl')) for s in ['a', 'b', 'x', 'y', 'z1', 'z2', 'z3']}
lim = max(others.values())
print('其他撰寫者的框數', others, '上限', lim)
for s in capped:
    pages, tot, out = 0, 0, []
    for l in open(f'{R}/{s}.v35.jsonl'):
        n = len(json.loads(l)['boxes'])
        if tot + n > lim: break
        tot += n; pages += 1; out.append(l)
    open(f'{R}/{s}.cap.v35.jsonl.tmp', 'w').writelines(out); os.replace(f'{R}/{s}.cap.v35.jsonl.tmp', f'{R}/{s}.cap.v35.jsonl')
    print(s, '前', pages, '頁', tot, '框')
PY
}
paused() { [ -f "$R/PAUSE" ] || return 1; echo "[$(date +%H:%M)] paused $1 ($(ckstep "$R/$1"))" >> $R/gpu-log.txt; echo "PAUSE：停止"; exit 0; }
ckstep() { [ -f "$1/ckpt.pt" ] && "$S/semvenv/bin/python" -c "import torch,sys; c=torch.load(sys.argv[1],map_location='cpu',weights_only=False); print(f\"ckpt step {c['step']}/{c['total']}\")" "$1/ckpt.pt" 2>/dev/null || echo "沒有 checkpoint"; }
run() {  # run <name> <args...>
  local name=$1; shift
  [ -f "$R/$name/result.json" ] && { echo "skip $name"; return; }
  [ -f "$R/PAUSE" ] && { echo "PAUSE 檔存在，不開始 $name"; exit 0; }
  echo "[$(date +%H:%M)] start $name ($(ckstep "$R/$name"))" >> $R/gpu-log.txt
  "${PY[@]}" --out "$R/$name" --resume "$@" >> $R/$name.log 2>&1 || { paused "$name"; echo "[$(date +%H:%M)] FAIL $name" >> $R/gpu-log.txt; return 1; }
  echo "[$(date +%H:%M)] end $name" >> $R/gpu-log.txt
}
is_capped() { local c; for c in "${CAPPED[@]}"; do [ "$c" = "$1" ] && return 0; done; return 1; }
train_files() {  # train_files <留出的來源或空字串>
  local out=() s; for s in "${SRC[@]}"; do
    [ "$s" = "$1" ] && continue
    if is_capped "$s"; then out+=("$R/$s.cap.v35.jsonl"); else out+=("$R/$s.v35.jsonl"); fi
  done; echo "${out[@]}"
}
val_evals() { local s; for s in z1 z2 z3 z4 z5 z6 z7 z11 z12; do echo "$R/$s-val.v35.jsonl"; done; }
all_evals() { echo "$R/dev-eval.v35.jsonl"; local s; for s in "${SRC[@]}"; do echo "$R/$s-eval.v35.jsonl"; done; val_evals; }
need() { local f; for f in "$@"; do [ -s "$f" ] || { echo "缺 $f"; exit 1; }; done; }
# 規則指紋必須和匯出時相同（訓練資料的 rule／reason 欄位是用那一版規則算的）
check_rules() {
  local now; now=$(cd "$HERE/../../.." && node packages/privacy-core/scripts/gen-rules-fingerprint.mjs --json | "$S/semvenv/bin/python" -c "import json,sys;print(json.load(sys.stdin)['digest'])")
  local was; was=$("$S/semvenv/bin/python" -c "import json;print(json.load(open('$R/RULES_VERSION'))['digest'])")
  [ "$now" = "$was" ] || { echo "規則指紋 $now 和匯出時的 $was 不同，停止"; exit 1; }
}
case "$PHASE" in
  cap) cap ;;
  main) check_rules; need $(train_files "") $(all_evals); run main --train $(train_files "") --eval $(all_evals) ;;
  drop) check_rules; need $(train_files ""); run main-drop --rule-dropout 0.15 --train $(train_files "") --eval $(all_evals) ;;
  logo)
    check_rules
    for s in z12 z11 z7 z6 z2 z3; do
      need $(train_files $s)
      run logo-$s --train $(train_files $s) --eval $R/$s-eval.v35.jsonl $R/dev-eval.v35.jsonl $(val_evals) || exit 1
      run logo-$s-drop --rule-dropout 0.15 --train $(train_files $s) --eval $R/$s-eval.v35.jsonl $R/dev-eval.v35.jsonl $(val_evals) || exit 1
    done ;;
  blind)
    for z in z13 z14; do need "$R/$z-eval.v35.jsonl"; done
    for d in "$R"/main "$R"/main-drop "$R"/logo-*; do
      [ -f "$d/ckpt.pt" ] && [ -f "$d/result.json" ] || continue
      m=$(basename "$d")
      for z in z13 z14; do
        mkdir -p "$d/$z"; ln -sf "$d/ckpt.pt" "$d/$z/ckpt.pt"
        [ -f "$d/$z/result.json" ] && continue
        [ -f "$R/PAUSE" ] && { echo "PAUSE 檔存在，停止"; exit 0; }
        echo "[$(date +%H:%M)] start $z-eval $m" >> $R/gpu-log.txt
        "${PY[@]}" --out "$d/$z" --eval-only --eval "$R/$z-eval.v35.jsonl" > "$R/eval-$m-$z.log" 2>&1 \
          || { [ -f "$R/PAUSE" ] && { echo "[$(date +%H:%M)] paused $z-eval $m（重跑時從頭評估）" >> $R/gpu-log.txt; exit 0; }; echo "[$(date +%H:%M)] FAIL $z-eval $m" >> $R/gpu-log.txt; continue; }
        echo "[$(date +%H:%M)] end $z-eval $m" >> $R/gpu-log.txt
      done
    done ;;
  *) echo "未知階段 $PHASE"; exit 1 ;;
esac
