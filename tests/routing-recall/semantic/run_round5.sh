#!/bin/bash
# 語意模型第五輪（semantic-model-evaluation.md §L；ADR-014 §9、§10）：規則 X/L/V/N/H、擴充 profile r5、z4 進訓練（seed 7801）、
# 訓練與評估都用指引 v3.2 改寫後的檔案（<name>.v32.jsonl，由 v32_relabel.py 產生；v3.1 數字另用原檔重算）。
# 可以中斷：重跑本腳本時，已完成的實驗（有 result.json）會跳過，進行中的實驗以 --resume 從 checkpoint 接續。
# 用法：caffeinate -i bash run_round5.sh <暫存目錄 S> [main|logo|ls|z5]
#   main ：main-6k（8 位撰寫者各 6000 頁，擴充後；z4 用訓練 seed 7801）；評估 dev、7 位撰寫者的 eval、z4 參考集 6801
#   logo ：LOGO-6k，留出 z2、z3（結案用的兩折）
#   ls   ：副實驗，main-6k 加 label smoothing ε=0.1（有人要用 GPU 就讓出，不影響主線）
#   ablate：副實驗（PM 核准才跑），LOGO-z2 改用 z4 全部 6000 頁，檢驗「z4 框數主導 → z2 退步」的假設
#   z5   ：每個已訓練好的模型都在 z5（盲測撰寫者，從未進訓練、不調規則）上評估；結果寫在 <模型>/z5/
# 每次訓練的起訖時間寫進 $S/r5/train/gpu-log.txt；他人的 GPU 量測期間必須中止本腳本（GPU 協定）。
set -u
S=$1; PHASE=${2:-main}
R=$S/r5/train; HERE=$(cd "$(dirname "$0")" && pwd)
export HF_HOME=$S/hf HF_HUB_OFFLINE=1
PY=("$S/semvenv/bin/python" "$HERE/train_page.py" --epochs 3 --log-every 200 --maxboxes 768)
SRC=(a b x y z1 z2 z3 z4)
# z4 降採樣（§L）：損失按框加權，z4 全部 6000 頁占訓練框 30.6%（損失權重 32.6%），是其他撰寫者的 2.5–5 倍。
# 規則（事先定好、不看評估）：取 z4 最長的前綴，使框數 ≤ 其他撰寫者中最多的一位（z3 433,209 框）→ 前 2402 頁（432,993 框）。
# 前綴的 28 個版型各 85–86 頁，每頁框數與正例數和全部 6000 頁相同（180.3／62.6 對 179.7／62.3）。
Z4CAP=2402
[ -s "$R/z4.cap.v32.jsonl" ] || head -n $Z4CAP "$R/z4.v32.jsonl" > "$R/z4.cap.v32.jsonl"
run() {  # run <name> <args...>
  local name=$1; shift
  [ -f "$R/$name/result.json" ] && { echo "skip $name"; return; }
  echo "[$(date +%H:%M)] start $name" >> $R/gpu-log.txt
  "${PY[@]}" --out "$R/$name" --resume "$@" > $R/$name.log 2>&1 || { echo "[$(date +%H:%M)] FAIL $name" >> $R/gpu-log.txt; return 1; }
  echo "[$(date +%H:%M)] end $name" >> $R/gpu-log.txt
}
train_files() {  # train_files <留出的來源或空字串>
  local out=() s; for s in "${SRC[@]}"; do
    [ "$s" = "$1" ] && continue
    if [ "$s" = z4 ] && [ "${Z4FULL:-0}" != 1 ]; then out+=("$R/z4.cap.v32.jsonl"); else out+=("$R/$s.v32.jsonl"); fi
  done; echo "${out[@]}"
}
all_evals() { echo "$R/dev-eval.v32.jsonl"; for s in "${SRC[@]}"; do echo "$R/$s-eval.v32.jsonl"; done; val_evals; }
# 規則 validation seed（z1 7521、z2 7621、z3 7721、z4 7821）：只給溫度校準擬合 T 用（副實驗，只報 ECE），不進結案數字
val_evals() { for s in z1 z2 z3 z4; do echo "$R/$s-val.v32.jsonl"; done; }
case "$PHASE" in
  main) run main-6k --train $(train_files "") --eval $(all_evals) ;;
  logo) for s in z2 z3; do run logo-$s-6k --train $(train_files $s) --eval $R/$s-eval.v32.jsonl $R/dev-eval.v32.jsonl $R/z4-eval.v32.jsonl $(val_evals); done ;;
  ls) run main-6k-ls --label-smoothing 0.1 --train $(train_files "") --eval $(all_evals) ;;
  ablate) Z4FULL=1 run logo-z2-6k-z4full --train $(Z4FULL=1 train_files z2) --eval $R/z2-eval.v32.jsonl $R/dev-eval.v32.jsonl $R/z4-eval.v32.jsonl ;;
  z5)
    [ -s "$R/z5-eval.v32.jsonl" ] || { echo "缺 $R/z5-eval.v32.jsonl"; exit 1; }
    for d in "$R"/main-6k "$R"/main-6k-ls "$R"/logo-*; do
      [ -f "$d/ckpt.pt" ] && [ -f "$d/result.json" ] || continue
      mkdir -p "$d/z5"; ln -sf "$d/ckpt.pt" "$d/z5/ckpt.pt"
      [ -f "$d/z5/result.json" ] && continue
      echo "[$(date +%H:%M)] start z5-eval $(basename "$d")" >> $R/gpu-log.txt
      "${PY[@]}" --out "$d/z5" --eval-only --eval $R/z5-eval.v32.jsonl > "$d/z5/eval.log" 2>&1 || echo "[$(date +%H:%M)] FAIL z5-eval $(basename "$d")" >> $R/gpu-log.txt
      echo "[$(date +%H:%M)] end z5-eval $(basename "$d")" >> $R/gpu-log.txt
    done ;;
  *) echo "未知階段 $PHASE"; exit 1 ;;
esac
