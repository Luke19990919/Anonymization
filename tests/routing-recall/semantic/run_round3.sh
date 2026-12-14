#!/bin/bash
# 語意模型第三輪（semantic-model-evaluation.md §I）。可以中斷：重跑本腳本時，已完成的實驗（有 result.json）會跳過，
# 進行中的實驗以 --resume 從 checkpoint 接續。用法：caffeinate -i bash run_round3.sh <暫存目錄 S> [logo|scale] [scale 時：要放大的 LOGO 名稱…]
# 每次訓練的起訖時間寫進 $S/r3/gpu-log.txt；他人的 GPU 量測期間必須中止本腳本（GPU 協定）。
set -u
S=$1; PHASE=${2:-logo}; shift 2 2>/dev/null || shift $#
R=$S/r3; HERE=$(cd "$(dirname "$0")" && pwd)
export HF_HOME=$S/hf HF_HUB_OFFLINE=1
PY=("$S/semvenv/bin/python" "$HERE/train_page.py" --epochs 3 --log-every 200 --maxboxes 768)
SRC=(a b x y z1 z2 z3)
run() {  # run <name> <args...>
  local name=$1; shift
  [ -f "$R/$name/result.json" ] && { echo "skip $name"; return; }
  echo "[$(date +%H:%M)] start $name" >> $R/gpu-log.txt
  "${PY[@]}" --out "$R/$name" --resume "$@" > $R/$name.log 2>&1 || { echo "[$(date +%H:%M)] FAIL $name" >> $R/gpu-log.txt; return 1; }
  echo "[$(date +%H:%M)] end $name" >> $R/gpu-log.txt
}
train_files() {  # train_files <留出的來源或空字串>
  local out=() s; for s in "${SRC[@]}"; do [ "$s" = "$1" ] || out+=("$R/$s.jsonl"); done; echo "${out[@]}"
}
if [ "$PHASE" = logo ]; then
  # 每個來源 3000 頁（訓練檔有 6000 頁，取前 3000 頁）
  run main-3k --per-source-train 3000 --train $(train_files "") --eval $R/dev-eval.jsonl $(for s in "${SRC[@]}"; do echo $R/$s-eval.jsonl; done)
  for s in "${SRC[@]}"; do
    run logo-$s-3k --per-source-train 3000 --train $(train_files $s) --eval $R/$s-eval.jsonl $R/dev-eval.jsonl
  done
elif [ "$PHASE" = scale ]; then
  # 每個來源 6000 頁：主模型＋指定的 LOGO
  run main-6k --train $(train_files "") --eval $R/dev-eval.jsonl $(for s in "${SRC[@]}"; do echo $R/$s-eval.jsonl; done)
  for s in "$@"; do run logo-$s-6k --train $(train_files $s) --eval $R/$s-eval.jsonl $R/dev-eval.jsonl; done
fi
echo "[$(date +%H:%M)] phase $PHASE done" >> $R/gpu-log.txt
