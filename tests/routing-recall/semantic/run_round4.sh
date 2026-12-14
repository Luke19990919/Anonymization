#!/bin/bash
# 語意模型第四輪（semantic-model-evaluation.md §K）：訓練資料加上擴充（datasets/synthetic/src/augment），評估檔和第三輪相同。
# 可以中斷：重跑本腳本時，已完成的實驗（有 result.json）會跳過，進行中的實驗以 --resume 從 checkpoint 接續。
# 用法：caffeinate -i bash run_round4.sh <暫存目錄 S> [main|logo6|logo3|z4]
#   main ：main-6k（7 位撰寫者各 6000 頁，擴充後）
#   logo6：LOGO-6k，留出 z2、z3（結案用的兩折，優先）
#   logo3：LOGO-3k，留出 a、b、x、y、z1（未見過撰寫者的誤遮校準）
#   z4   ：每個已訓練好的模型都在 z4（盲測撰寫者，從未進訓練）上評估；結果寫在 <模型>/z4/，不覆蓋原本的 result.json
# 每次訓練的起訖時間寫進 $S/r4/train/gpu-log.txt；他人的 GPU 量測期間必須中止本腳本（GPU 協定）。
set -u
S=$1; PHASE=${2:-main}
R=$S/r4/train; HERE=$(cd "$(dirname "$0")" && pwd)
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
all_evals() { echo "$R/dev-eval.jsonl"; for s in "${SRC[@]}"; do echo "$R/$s-eval.jsonl"; done; }
case "$PHASE" in
  main) run main-6k --train $(train_files "") --eval $(all_evals) ;;
  logo6) for s in z2 z3; do run logo-$s-6k --train $(train_files $s) --eval $R/$s-eval.jsonl $R/dev-eval.jsonl; done ;;
  logo3) for s in a b x y z1; do run logo-$s-3k --per-source-train 3000 --train $(train_files $s) --eval $R/$s-eval.jsonl $R/dev-eval.jsonl; done ;;
  z4)
    [ -s "$R/z4-eval.jsonl" ] || { echo "缺 $R/z4-eval.jsonl"; exit 1; }
    for d in "$R"/main-6k "$R"/logo-*; do
      [ -f "$d/ckpt.pt" ] && [ -f "$d/result.json" ] || continue
      mkdir -p "$d/z4"; ln -sf "$d/ckpt.pt" "$d/z4/ckpt.pt"
      [ -f "$d/z4/result.json" ] && continue
      echo "[$(date +%H:%M)] start z4-eval $(basename "$d")" >> $R/gpu-log.txt
      "${PY[@]}" --out "$d/z4" --eval-only --eval $R/z4-eval.jsonl > "$d/z4/eval.log" 2>&1 || echo "[$(date +%H:%M)] FAIL z4-eval $(basename "$d")" >> $R/gpu-log.txt
      echo "[$(date +%H:%M)] end z4-eval $(basename "$d")" >> $R/gpu-log.txt
    done ;;
esac
echo "[$(date +%H:%M)] phase $PHASE done" >> $R/gpu-log.txt
