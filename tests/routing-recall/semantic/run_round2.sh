#!/bin/bash
# 語意模型第二輪的實驗清單（ADR-013 §10）。可以中斷：重跑本腳本時，已完成的實驗（有 result.json）會跳過，
# 進行中的實驗以 --resume 從 checkpoint 接續。用法：bash run_round2.sh <暫存目錄 S>
# 每次訓練的起訖時間寫進 $S/r2/gpu-log.txt；他人的 GPU 量測期間必須中止本腳本（前端量測優先，PM 2026-12-14）。
set -u
S=$1; R=$S/r2; HERE=$(cd "$(dirname "$0")" && pwd)
export HF_HOME=$S/hf HF_HUB_OFFLINE=1
PY=("$S/semvenv/bin/python" "$HERE/train_page.py" --epochs 3 --log-every 200)
run() {  # run <name> <args...>
  local name=$1; shift
  [ -f "$R/$name/result.json" ] && { echo "skip $name"; return; }
  echo "[$(date +%H:%M)] start $name" >> $R/gpu-log.txt
  "${PY[@]}" --out "$R/$name" --resume "$@" > $R/$name.log 2>&1 || { echo "[$(date +%H:%M)] FAIL $name" >> $R/gpu-log.txt; return 1; }
  echo "[$(date +%H:%M)] end $name" >> $R/gpu-log.txt
}
run main      --train $R/a.jsonl $R/b.jsonl $R/x.jsonl $R/y.jsonl --eval $R/dev-eval.jsonl
run logo-y    --train $R/a.jsonl $R/b.jsonl $R/x.jsonl --eval $R/y-eval.jsonl $R/dev-eval.jsonl
run logo-x    --train $R/a.jsonl $R/b.jsonl $R/y.jsonl --eval $R/x-eval.jsonl $R/dev-eval.jsonl
run logo-b    --train $R/a.jsonl $R/x.jsonl $R/y.jsonl --eval $R/b-eval.jsonl $R/dev-eval.jsonl
run logo-a    --train $R/b.jsonl $R/x.jsonl $R/y.jsonl --eval $R/a-eval.jsonl $R/dev-eval.jsonl
run div-y-x   --train $R/x.jsonl --eval $R/y-eval.jsonl
run div-y-ax  --train $R/a.jsonl $R/x.jsonl --eval $R/y-eval.jsonl
run main-norule --no-rule --train $R/a.jsonl $R/b.jsonl $R/x.jsonl $R/y.jsonl --eval $R/dev-eval.jsonl
echo "[$(date +%H:%M)] all done" >> $R/gpu-log.txt
