#!/bin/bash
# 語意模型第七輪（semantic-model-evaluation.md §N；ADR-014 §12、§13）：
#   - 規則 v7（R/Rn/Y/S/Sn/Ac/Wc/Um/Pc/Cu/Vb/Sr，text.ts 的 NO_LABEL_RULES）
#   - 擴充 profile r7（房號對比只用旅館與會議室的情境）
#   - z6（seed 8611）、z7（seed 8711）進訓練
#   - 訓練與評估都先套指引 v3.2 改寫，再套 v3.4 改寫（v34_relabel.py）
# 盲測撰寫者 z11（9101）、z12（9201）從未進訓練、不調規則，數字只報告、不當上線門檻（ADR-014 §13）。
# z6、z7 的新評估 seed（8641、8741）**不是盲測**：規則 v7 是看過 z6、z7 的 tune 失敗之後寫的。
# 同理，LOGO-z6、LOGO-z7 的規則「知道這些形狀」，這兩折量的是領域可支援度，不是泛化。
#
# 可以中斷：重跑本腳本時，已完成的實驗（有 result.json）會跳過，進行中的實驗以 --resume 從 checkpoint 接續。
# 用法：caffeinate -i bash run_round7.sh <暫存目錄 S> [cap|main|logo|blind|drop]
#   cap  ：z4–z7 降採樣（規則同第六輪，事先定好、不看評估）
#   main ：main-6k（11 位撰寫者，擴充後，z4–z7 降採樣）
#          評估：dev、11 位撰寫者的 eval，以及 z1–z7 的 val（val 只給溫度校準）
#   logo ：依序 LOGO-z6、LOGO-z7、LOGO-z2、LOGO-z3（PM 指定的順序）
#   blind：每個已訓練好的模型都在 z11、z12 上評估（結果在 <模型>/z11/、<模型>/z12/，log 在 $R/eval-<模型>-<z>.log）
#   drop ：附帶實驗 main-6k-drop（不進主線）：同 main，加 --rule-dropout 0.15（PM 核准的範圍 0.1–0.2）
# 每次訓練的起訖寫進 $S/r7/train/gpu-log.txt；訓練 log 在 $R/<實驗>.log（進度頁解析「step x/y … (s/step, eta m min)」與「train done」）。
# 暫停：bash pause_round7.sh <S>（建立 $R/PAUSE，等下一個 checkpoint 寫完就結束訓練程序）。
# 恢復：刪掉 PAUSE，用同樣的參數重跑本腳本。
set -u
S=$1; PHASE=${2:-main}
R=$S/r7/train; HERE=$(cd "$(dirname "$0")" && pwd)
export HF_HOME=$S/hf HF_HUB_OFFLINE=1
PY=("$S/semvenv/bin/python" "$HERE/train_page.py" --epochs 3 --log-every 200 --maxboxes 768)
SRC=(a b x y z1 z2 z3 z4 z5 z6 z7)
CAPPED=(z4 z5 z6 z7)
# 降採樣（第六輪的規則）：損失按框加權，z4–z7 每頁框數多。
# 各取最長的前綴，使框數 ≤ 其他 7 位撰寫者（a b x y z1 z2 z3）中最多的一位。
cap() {
  "$S/semvenv/bin/python" - "$R" "${CAPPED[@]}" <<'PY'
import json, sys, os
R = sys.argv[1]; capped = sys.argv[2:]
nb = lambda f: [len(json.loads(l)['boxes']) for l in open(f)]
others = {s: sum(nb(f'{R}/{s}.v34.jsonl')) for s in ['a', 'b', 'x', 'y', 'z1', 'z2', 'z3']}
lim = max(others.values())
print('其他撰寫者的框數', others, '上限', lim)
for s in capped:
    pages, tot, out = 0, 0, []
    for l in open(f'{R}/{s}.v34.jsonl'):
        n = len(json.loads(l)['boxes'])
        if tot + n > lim: break
        tot += n; pages += 1; out.append(l)
    open(f'{R}/{s}.cap.v34.jsonl.tmp', 'w').writelines(out); os.replace(f'{R}/{s}.cap.v34.jsonl.tmp', f'{R}/{s}.cap.v34.jsonl')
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
    if is_capped "$s"; then out+=("$R/$s.cap.v34.jsonl"); else out+=("$R/$s.v34.jsonl"); fi
  done; echo "${out[@]}"
}
# 規則調校用的 validation seed（z1–z5 7x21、z6 8631、z7 8731）：只給溫度校準擬合 T 用（只報 ECE），不進結案數字
val_evals() { local s; for s in z1 z2 z3 z4 z5 z6 z7; do echo "$R/$s-val.v34.jsonl"; done; }
all_evals() { echo "$R/dev-eval.v34.jsonl"; local s; for s in "${SRC[@]}"; do echo "$R/$s-eval.v34.jsonl"; done; val_evals; }
need() { local f; for f in "$@"; do [ -s "$f" ] || { echo "缺 $f"; exit 1; }; done; }
case "$PHASE" in
  cap) cap ;;
  main) need $(train_files "") $(all_evals); run main-6k --train $(train_files "") --eval $(all_evals) ;;
  logo)
    for s in z6 z7 z2 z3; do
      need $(train_files $s)
      run logo-$s-6k --train $(train_files $s) --eval $R/$s-eval.v34.jsonl $R/dev-eval.v34.jsonl $(val_evals) || exit 1
    done ;;
  drop) need $(train_files ""); run main-6k-drop --rule-dropout 0.15 --train $(train_files "") --eval $(all_evals) ;;
  blind)
    for z in z11 z12; do need "$R/$z-eval.v34.jsonl"; done
    for d in "$R"/main-6k "$R"/logo-* "$R"/main-6k-drop; do
      [ -f "$d/ckpt.pt" ] && [ -f "$d/result.json" ] || continue
      m=$(basename "$d")
      for z in z11 z12; do
        mkdir -p "$d/$z"; ln -sf "$d/ckpt.pt" "$d/$z/ckpt.pt"
        [ -f "$d/$z/result.json" ] && continue
        [ -f "$R/PAUSE" ] && { echo "PAUSE 檔存在，停止"; exit 0; }
        echo "[$(date +%H:%M)] start $z-eval $m" >> $R/gpu-log.txt
        "${PY[@]}" --out "$d/$z" --eval-only --eval "$R/$z-eval.v34.jsonl" > "$R/eval-$m-$z.log" 2>&1 \
          || { [ -f "$R/PAUSE" ] && { echo "[$(date +%H:%M)] paused $z-eval $m（重跑時從頭評估）" >> $R/gpu-log.txt; exit 0; }; echo "[$(date +%H:%M)] FAIL $z-eval $m" >> $R/gpu-log.txt; continue; }
        echo "[$(date +%H:%M)] end $z-eval $m" >> $R/gpu-log.txt
      done
    done ;;
  *) echo "未知階段 $PHASE"; exit 1 ;;
esac
