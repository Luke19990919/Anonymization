#!/bin/bash
# 第七輪訓練的暫停（同第六輪 pause_round6.sh；PM 2026-12-15：系統休眠前要停在最近的 checkpoint，正常結束程序，不讓訓練睡過去）。
# 做法：建立 $R/PAUSE（run_round7.sh 看到後不會開下一個實驗），等正在跑的實驗寫出下一個 checkpoint
# （train_page.py 每 --ckpt-every 步用 os.replace 原子寫入），寫完立刻結束訓練程序；最多損失不到 1 步。
# 等太久（預設 600 秒，例如正在跑評估）就直接結束：上一個 checkpoint 仍然完整，恢復時從那裡接續。
# 用法：bash pause_round7.sh <S> [最長等待秒數]；恢復：rm $R/PAUSE，再用同樣的參數執行 run_round7.sh。
set -u
S=$1; MAXW=${2:-600}; R=$S/r7/train
touch "$R/PAUSE"; echo "[$(date +%H:%M)] pause requested" >> $R/gpu-log.txt
pid=$(pgrep -f "train_page.py --epochs .* --out $R/" | head -1)
[ -z "$pid" ] && { echo "沒有正在跑的訓練程序；PAUSE 已建立"; exit 0; }
out=$(ps -o args= -p $pid | sed -E 's/.* --out ([^ ]+).*/\1/'); ck="$out/ckpt.pt"
m0=$(stat -f %m "$ck" 2>/dev/null || echo 0); t0=$(date +%s)
while kill -0 $pid 2>/dev/null; do
  m=$(stat -f %m "$ck" 2>/dev/null || echo 0)
  if [ "$m" != "$m0" ]; then why="new checkpoint"; break; fi
  if [ $(( $(date +%s) - t0 )) -ge $MAXW ]; then why="timeout ${MAXW}s, last checkpoint kept"; break; fi
  sleep 1
done
kill -TERM $pid 2>/dev/null; while kill -0 $pid 2>/dev/null; do sleep 1; done
echo "[$(date +%H:%M)] training process $pid stopped ($(basename "$out"); ${why:-process already exited})" >> $R/gpu-log.txt
echo "stopped: $(basename "$out") ${why:-}"
