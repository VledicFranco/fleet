# Spike: a local embedder for Fleet's memory (RFC 002 A-6)

Evidence, not a spec: measured on 2026-12-14 on the development machine (Windows 11, Node 22.17, CPU only),
transformers.js 4.3.2 (`@huggingface/transformers`), ONNX Runtime 1.30, models from Hugging Face. The probe scripts
were throwaway; the numbers below are their output, copied as printed.

## Question
Which small model gives Fleet search by meaning on the owner's own computer, for English and Spanish text (the owner
writes both), at a cost the hub can carry?

## Install
`npm install @huggingface/transformers@4.3.2`: 69 packages, 21 s, 480 MB in `node_modules` (`onnxruntime-node` 288 MB,
its binaries for every platform; `@img`/`sharp` 29 MB). No install script downloaded anything else.

## Separation (cosine, unit vectors, mean pooling)
Queries (rows) against seven texts (columns): 1 «the eslint errors in packages/web are fixed», 2 «what is the weather
in Mexico City», 3 «arregla el lint que falla en el paquete web», 4 «deploys to production go out on Fridays after
CI», 5 «Los despliegues salen los viernes», 6 «the second account hit its weekly limit», 7 «buy groceries: milk, eggs».

```
Xenova/gte-small (q8, 34 MB)
  fix the failing lint in the we 0.90 0.67 0.85 0.75 0.74 0.73 0.70
  cuándo se despliega a producci 0.73 0.73 0.81 0.73 0.86 0.71 0.75
  which account ran out of usage 0.72 0.67 0.77 0.77 0.75 0.88 0.74
Xenova/multilingual-e5-small (q8, 130 MB; prefixes "query: " / "passage: ")
  fix the failing lint in the we 0.85 0.71 0.89 0.74 0.75 0.73 0.74
  cuándo se despliega a producci 0.78 0.78 0.79 0.84 0.85 0.74 0.79
  which account ran out of usage 0.78 0.74 0.83 0.77 0.76 0.81 0.76
onnx-community/embeddinggemma-300m-ONNX (q8, 316 MB; prefixes "task: search result | query: " / "title: none | text: ")
  fix the failing lint in the we 0.78 0.31 0.87 0.43 0.30 0.40 0.34
  cuándo se despliega a producci 0.42 0.40 0.44 0.71 0.68 0.46 0.44
  which account ran out of usage 0.39 0.29 0.36 0.38 0.37 0.70 0.45
```

- `gte-small` ranks same-language pairs right but its floor is high (unrelated ≈ 0.67–0.75) and it misses the
  Spanish question's English answer (0.73 against 0.75 for groceries).
- `multilingual-e5-small` crosses languages but is noisy (the usage question scores the Spanish lint text 0.83, above
  its answer, 0.81).
- **EmbeddingGemma** separates cleanly in both languages: related 0.68–0.87, unrelated 0.29–0.46, so a floor of 0.55
  (memory's default) keeps the first and drops the second. Cut to 256 dimensions and renormalised (Matryoshka): the
  Spanish deploy question scores its English answer 0.67, groceries 0.29.

## Cost (EmbeddingGemma q8 unless said)
```
cached load ms 992
batch 1: 332 ms, dims 1,768
batch 8: 599 ms, dims 8,768
batch 16: 965 ms, dims 16,768
rss MB 1801                       (default session options)
```
With `intraOpNumThreads: 2, interOpNumThreads: 1, enableCpuMemArena: false`, 16 fragments of 1,000 characters:
```
embeddinggemma-300m q8  batch16 3315 ms; rss + 635 MB
embeddinggemma-300m q4  batch16 4962 ms; rss + 277 MB
gte-small q8            batch16  871 ms; rss +  92 MB
```
First download of EmbeddingGemma: about 42 s on this connection (316 MB).

## Live: memory's own indexer and search with the model (`packages/embed`)
Four episodes and one fact through `MemoryStore`, `createIndexer` and `search`, no stubs. First with the context
line glued to the text and the floor at 0.55, then with the context as EmbeddingGemma's title and its floor at 0.5:
```
indexed in 1736 ms; stats {"episodes":4,"facts":1,"vectors":5,"pending":0,"embedder":"embeddinggemma-300m-q8@256"}
"cuándo se despliega a producción" mode=hybrid
  meaning       fact deploys :: Production deploys go out on Fridays after local CI is green
"which account ran out of usage" mode=hybrid          (empty in the first run: the pair scored under 0.55)
  meaning       episode usage :: Investiga por qué la cuenta secundaria se quedó sin uso esta
"lint problems in the web package" mode=hybrid
  words+meaning episode web-lint :: Fix the failing eslint errors in packages/web and push a bra
  words+meaning episode web-lint :: Done: the eslint config now ignores the generated bundle; te
"quantum chromodynamics" mode=hybrid                  (nothing, as it should)
```
Pairs measured alone: «which account ran out of usage» against the Spanish episode 0.57, against the others
0.27–0.29; «quantum chromodynamics» 0.11–0.26; «when do we deploy to production» against its fact 0.77.

## Decision
EmbeddingGemma q8, 256 dimensions, two threads, no arena, in a child process started on demand and stopped when idle
(`packages/embed`): the hub keeps its size, the 0.6 GB exists only while vectors are being made. Documents carry their
context as the model's title, and the model's floor is 0.5 (related 0.57–0.87, unrelated 0.11–0.46). Not measured: a
calibration of the floor on the owner's real questions (A-6's second half), and other machines.
