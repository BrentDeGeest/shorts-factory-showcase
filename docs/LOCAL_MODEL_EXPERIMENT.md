# Optional local model experiment — not integrated

Dev-only files under ignored .vendor/analysis-experiment. One synthetic routine-travel transcript was classified routine, interest 25 with an exact evidence quote; generated title was bland. This is NOT an evaluation or calibrated interest model. About 15.6 seconds on Ryzen 7 4800H / 16 GB with four CPU threads. Text-only inference cannot judge visual gameplay.

- Model: https://huggingface.co/Qwen/Qwen3-4B-GGUF (Apache 2.0), revision bc640142c66e1fdd12af0bd68f40445458f3869b, Qwen3-4B-Q4_K_M.gguf; 2497280256 bytes; SHA256 7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5.
- Runtime: https://github.com/ggml-org/llama.cpp/releases/tag/b12359 ; llama-b12359-bin-win-cpu-x64.zip; 25097509 bytes; SHA256 837c1655e87df3b66989f4be33a792a1399c785bf259038dc75c900096683e69.
- Working executable: llama-completion.exe with -c 4096 -t 4 -tb 4 -n 220 --temp 0 --seed 42 --no-display-prompt --no-conversation -f PROMPT -jf SCHEMA. Do not use --log-disable (suppressed answer); chat CLI schema mode failed in this probe.
- Manual Qwen ChatML, /no_think and closed empty think block. Escape transcript special tokens; treat transcript as untrusted data. Validate parsed JSON, evidence as exact transcript quote, bounds, supported category and title truthfulness. Never execute model output.

Before integration: labelled evaluation, smaller-model comparison, pinned verified downloads, user-visible size/CPU choice, cancellation/timeouts, memory limits, failure fallback and tests. No inference installer or production service currently exists.
