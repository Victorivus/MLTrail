# 03 — Models & ML

## The question: where do per-user models live?

Today one file, `data/model.pkl`, holds "the" model and every user
overwrites it. Each user needs their own model, which must survive refreshes,
restarts and redeploys, and must be impossible to confuse with someone
else's.

| Option | For | Against |
|--------|-----|---------|
| **A. Database: metadata row + artifact in a `bytea` column** | One transaction writes the artifact and marks it active, so no orphaned or half-written files. Backed up with everything else. No shared filesystem between `api` and `worker`. Trivial at our size (~200 KB per model). | Large blobs bloat the database and slow backups. Not a concern below ~10 MB per artifact and a few thousand artifacts. |
| B. Files on a volume + metadata row | Simple. Database stays lean. | Two things to keep consistent: crash windows, orphans, cleanup jobs. A volume has to be shared between containers, and its permissions become a security boundary. |
| C. Object storage (S3/MinIO) + metadata row | Scales without limit. Standard for large models. | One more service with credentials, for 200 KB files. |

**Decision: A.** The model's metadata and artifact go in a `models` table,
versioned per user. If artifacts ever exceed ~10 MB (for example a much
larger model family), move the `artifact` column to object storage and keep
the rest. The API is designed so this doesn't leak out (`artifact` is never
returned to clients).

## Serialization must be safe

`joblib`/`pickle` runs arbitrary code on load, so whoever can write a model
can take over the API. Rules:

1. Serialize with **skops** (`skops.io.dump` / `load` with an explicit list
   of trusted types). It reconstructs scikit-learn estimators without
   executing pickled code. Before choosing it, confirm the installed skops
   version supports every estimator in the pipeline; **ONNX**
   (`skl2onnx` + `onnxruntime`) is the alternative and also removes
   scikit-learn from the inference path.
2. Store `sha256(artifact)` and check it before loading.
3. Store the library versions the model was trained with
   (`sklearn_version`, `skops_version`, `feature_schema_version`). If a
   loaded model doesn't match the running major/minor versions, don't guess:
   mark it `stale` and ask the user to retrain (a one-click job).
4. No code path loads a model from a client upload or a file path supplied
   in a request.

## Schema

```sql
CREATE TYPE model_status AS ENUM ('queued', 'running', 'succeeded', 'failed', 'cancelled', 'stale');

CREATE TABLE models (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                 bigint REFERENCES users(id) ON DELETE CASCADE,  -- NULL = global model (see end)
  status                  model_status NOT NULL DEFAULT 'queued',
  is_active               boolean NOT NULL DEFAULT false,
  progress                real,                  -- 0..1, written by the worker
  progress_message        text,
  error                   text,                  -- user-safe message; stack trace goes to logs
  algorithm               text NOT NULL,         -- e.g. 'sklearn.GradientBoostingRegressor'
  feature_schema_version  int  NOT NULL,
  hyperparams             jsonb,                 -- chosen by the search
  metrics                 jsonb,                 -- CV scores, holdout MAE (s), n_samples
  training_set            jsonb NOT NULL,        -- [{event_id, race_id, bib}, …] as selected
  library_versions        jsonb,
  artifact                bytea,                 -- NULL until succeeded
  artifact_sha256         text,
  artifact_format         text,                  -- 'skops' | 'onnx'
  created_at              timestamptz NOT NULL DEFAULT now(),
  started_at              timestamptz,
  finished_at             timestamptz
);

-- One active model per user, and at most one training in flight per user.
CREATE UNIQUE INDEX models_one_active ON models (user_id) WHERE is_active;
CREATE UNIQUE INDEX models_one_inflight ON models (user_id) WHERE status IN ('queued', 'running');
CREATE INDEX models_user_created ON models (user_id, created_at DESC);
-- NULLs are distinct in unique indexes, so global models need their own guard:
CREATE UNIQUE INDEX models_one_active_global ON models ((true)) WHERE is_active AND user_id IS NULL;
```

Columns that are only used for filtering and display stay small. List
endpoints must never `SELECT artifact`: define a deferred column in the ORM.

## Lifecycle

```
POST /api/me/models ──▶ queued ──worker picks up──▶ running ──▶ succeeded ─(same tx)─▶ is_active = true
                          │                           │              (previous active → false)
                          └──── cancel ──▶ cancelled ◀┘──▶ failed
```

- **Enqueue**: validate that the user has at least the minimum number of
  selected results (today the UI allows 1; set the minimum at 3 and say so in
  the UI). Insert the row and the job in one transaction. If the "one in
  flight" index rejects the insert, return `409` with the existing model id.
- **Run**: the worker sets `running`/`started_at`, builds features (indexed
  query, see 04), runs the search, and writes `progress` at each stage
  (features loaded → search i/N → fitting → saving). The hard timeout is
  15 minutes; on timeout the model is `failed` with a clear message.
- **Activate**: on success, a single transaction writes the artifact and
  metrics, sets `succeeded`, deactivates the previous active model and
  activates this one.
- **Retention**: keep the active model and the 5 most recent other
  successful models per user. A nightly job deletes older ones. Users can
  re-activate any kept model ("roll back").
- **Cancel**: `DELETE /api/me/models/{id}` on a queued/running model sets a
  cancellation flag the worker checks between CV folds.

## Resource limits

Training is CPU-bound (`GridSearchCV`, 324 fits). The worker runs **at most
N concurrent training jobs** (start with N = 1) and caps `n_jobs` at
`max(1, cpu_count - 2)`, so the API and database always keep headroom.
Ingestion jobs go in a separate queue so a 15 h backfill never blocks
training.

## Inference

- `GET` the user's active model id. Load and deserialize through an
  in-process LRU cache keyed by `(model_id, artifact_sha256)` (size ~32), so
  repeated predictions don't deserialize again.
- Build features with the **same function** used in training (single source
  of truth in `domain/features.py`, with `feature_schema_version`). Assert
  the column order.
- Return predictions as **seconds** (integers). Format as `H:MM:SS` in the
  browser. Totals are computed explicitly as the sum of segment predictions,
  never by "the last row".
- Fix along the way: today `set_params()` is applied and then immediately
  overwritten by `joblib.load`. In the new code the loaded artifact is the
  model; hyperparameters are metadata only.
- Rename `XGBoostRegressorModel` to what it is (scikit-learn
  `GradientBoostingRegressor`). XGBoost is not used.

## Model quality: the next step, not part of parity

Internal analysis of the features table (October 2026, preliminary) found
that the features describe only the course, never the runner. A pooled
course model was worse than predicting each race's mean (MAE 2.7 h vs
1.5 h), and adding a single per-runner pace factor cut finish-time MAE by
about 27% (1.56 h → 1.13 h) and segment MAE by about 17%.

This suggests a design that is both more accurate and much lighter per user:

1. A **global course model**, trained by the worker on all *coherent* races
   (sum of splits ≈ finish time; about 93% of races) on a schedule, versioned
   in the same `models` table with `user_id = NULL`.
2. A **per-user calibration**: a handful of numbers (for example a pace
   factor, possibly split by climb and descent) fitted from the user's
   selected results in milliseconds and stored as `jsonb`. No per-user
   artifact at all.

Gate it behind a reproducible backtest: for each user with ≥ 4 results,
train on all but one race and predict the held-out one. Report MAE and
MAPE on finish time and splits for (a) today's per-user GBR, (b) global
model only, (c) global + calibration. Ship (c) only if it wins. Until
then, the `models` table above supports both approaches unchanged.
