#!/bin/bash
# 語意模型第六輪（semantic-model-evaluation.md §M；ADR-014 §11）：規則 v6（U/I/G/T/K/M/Q/W/O/J）、擴充 profile r6、z5 進訓練（seed 7901）、
# 訓練與評估都用指引 v3.2 改寫後的檔案（v3.3 不需改寫，§M.3）。盲測撰寫者 z6（8601）、z7（8701）從未進訓練、不調規則。
# 可以中斷：重跑本腳本時，已完成的實驗（有 result.json）會跳過，進行中的實驗以 --resume 從 checkpoint 接續。
# 用法：caffeinate -i bash run_round6.sh <暫存目錄 S> [cap|main|logo|drop|blind]
#   cap  ：z4、z5 降採樣（見下）
#   main ：main-6k（9 位撰寫者，擴充後；z4、z5 降採樣）；評估 dev、9 位撰寫者的 eval、z1–z5 的 val（只給溫度校準）
#   logo ：LOGO-6k，留出 z2、z3（結案用的兩折）
#   drop ：附帶實驗 main-6k-drop（PM 核准，不進主線）：同 main，訓練時規則判遮的框以 p=0.3 藏起旗標（--rule-dropout 0.3）
#   blind：每個已訓練好的模型都在 z6、z7 上評估（結果寫在 <模型>/z6/、<模型>/z7/）
# 每次訓練的起訖時間寫進 $S/r6/train/gpu-log.txt；他人的 GPU 量測期間必須中止本腳本（GPU 協定）。
# 暫停（系統休眠前、別人要用 GPU 時）：bash pause_round6.sh <S>。它建立 $R/PAUSE，等下一個 checkpoint 原子寫入後結束訓練程序；
# 本腳本看到 PAUSE 就記錄「paused」並停止，不會接著開下一個實驗。恢復：刪掉 PAUSE，用同樣的參數重跑本腳本（--resume 接續）。
set -u
S=$1; PHASE=${2:-main}
R=$S/r6/train; HERE=$(cd "$(dirname "$0")" && pwd)
export HF_HOME=$S/hf HF_HUB_OFFLINE=1
PY=("$S/semvenv/bin/python" "$HERE/train_page.py" --epochs 3 --log-every 200 --maxboxes 768)
SRC=(a b x y z1 z2 z3 z4 z5)
# 降採樣（§L 的規則，事先定好、不看評估）：損失按框加權，z4、z5 每頁框數多。
# 各取最長的前綴，使框數 ≤ 其他 7 位撰寫者（a b x y z1 z2 z3）中最多的一位。
cap() {
  "$S/semvenv/bin/python" - "$R" <<'PY'
import json, sys, os
R = sys.argv[1]
nb = lambda f: [len(json.loads(l)['boxes']) for l in open(f)]
others = {s: sum(nb(f'{R}/{s}.v32.jsonl')) for s in ['a', 'b', 'x', 'y', 'z1', 'z2', 'z3']}
lim = max(others.values())
print('其他撰寫者的框數', others, '上限', lim)
for s in ['z4', 'z5']:
    pages, tot, out = 0, 0, []
    for l in open(f'{R}/{s}.v32.jsonl'):
        n = len(json.loads(l)['boxes'])
        if tot + n > lim: break
        tot += n; pages += 1; out.append(l)
    open(f'{R}/{s}.cap.v32.jsonl.tmp', 'w').writelines(out); os.replace(f'{R}/{s}.cap.v32.jsonl.tmp', f'{R}/{s}.cap.v32.jsonl')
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
train_files() {  # train_files <留出的來源或空字串>
  local out=() s; for s in "${SRC[@]}"; do
    [ "$s" = "$1" ] && continue
    case "$s" in z4|z5) out+=("$R/$s.cap.v32.jsonl") ;; *) out+=("$R/$s.v32.jsonl") ;; esac
  done; echo "${out[@]}"
}
# 規則 validation seed（z1–z5 的 7x21）：只給溫度校準擬合 T 用（只報 ECE），不進結案數字
val_evals() { for s in z1 z2 z3 z4 z5; do echo "$R/$s-val.v32.jsonl"; done; }
all_evals() { echo "$R/dev-eval.v32.jsonl"; for s in "${SRC[@]}"; do echo "$R/$s-eval.v32.jsonl"; done; val_evals; }
need() { for f in "$@"; do [ -s "$f" ] || { echo "缺 $f"; exit 1; }; done; }
case "$PHASE" in
  cap) cap ;;
  main) need $(train_files "") $(all_evals); run main-6k --train $(train_files "") --eval $(all_evals) ;;
  logo) for s in z2 z3; do need $(train_files $s); run logo-$s-6k --train $(train_files $s) --eval $R/$s-eval.v32.jsonl $R/dev-eval.v32.jsonl $R/z4-eval.v32.jsonl $R/z5-eval.v32.jsonl $(val_evals); done ;;
  drop) need $(train_files ""); run main-6k-drop --rule-dropout 0.3 --train $(train_files "") --eval $(all_evals) ;;
  blind)
    for z in z6 z7; do need "$R/$z-eval.v32.jsonl"; done
    for d in "$R"/main-6k "$R"/main-6k-drop "$R"/logo-*; do
      [ -f "$d/ckpt.pt" ] && [ -f "$d/result.json" ] || continue
      for z in z6 z7; do
        mkdir -p "$d/$z"; ln -sf "$d/ckpt.pt" "$d/$z/ckpt.pt"
        [ -f "$d/$z/result.json" ] && continue
        [ -f "$R/PAUSE" ] && { echo "PAUSE 檔存在，停止"; exit 0; }
        echo "[$(date +%H:%M)] start $z-eval $(basename "$d")" >> $R/gpu-log.txt
        "${PY[@]}" --out "$d/$z" --eval-only --eval "$R/$z-eval.v32.jsonl" > "$d/$z/eval.log" 2>&1 || { [ -f "$R/PAUSE" ] && { echo "[$(date +%H:%M)] paused $z-eval $(basename "$d")（重跑時從頭評估）" >> $R/gpu-log.txt; exit 0; }; echo "[$(date +%H:%M)] FAIL $z-eval $(basename "$d")" >> $R/gpu-log.txt; }
        echo "[$(date +%H:%M)] end $z-eval $(basename "$d")" >> $R/gpu-log.txt
      done
    done ;;
  *) echo "未知階段 $PHASE"; exit 1 ;;
esac
