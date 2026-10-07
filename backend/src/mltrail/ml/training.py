"""Training a per-user model: the legacy grid search, run in chunks so that progress can be
reported and a cancellation honoured between chunks (spec 03, Lifecycle).

The candidates, CV folds, scoring and selection are those of the legacy
`XGBoostRegressorModel` (which is a scikit-learn GradientBoostingRegressor), so a chunked run
picks the same hyperparameters a single GridSearchCV would.
"""

import time
import warnings
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingRegressor
from sklearn.exceptions import ConvergenceWarning
from sklearn.metrics import (
    explained_variance_score,
    make_scorer,
    max_error,
    mean_absolute_error,
    mean_squared_error,
    r2_score,
)
from sklearn.model_selection import GridSearchCV, ParameterGrid, train_test_split
from sklearn.pipeline import Pipeline

from mltrail.domain.exceptions import ValidationFailed
from mltrail.domain.features import FEATURE_COLUMNS, SegmentFeatures, feature_frame

ALGORITHM = "sklearn.ensemble.GradientBoostingRegressor"
SEED = 123456789
CV_FOLDS = 3
HOLDOUT_FRACTION = 0.2
HOLDOUT_SEED = 42
# Below this, three-fold CV with min_samples_split up to 4 isn't meaningful.
MIN_TRAINING_ROWS = 12

PARAM_GRID: dict[str, list[Any]] = {
    "std_scaler": ["passthrough"],
    "regression__min_samples_split": [2, 3, 4],
    "regression__min_samples_leaf": [2, 4, 6],
    "regression__max_depth": [2, 4, 6],
    # The legacy grid also fixed criterion="friedman_mse": the default, and deprecated (no
    # effect) since scikit-learn 1.9.
    "regression__subsample": [0.8, 1.0],
    "regression__n_estimators": [150, 300],
}
SCORING = {
    "explained_variance": make_scorer(explained_variance_score),
    "max_error": make_scorer(max_error),
    "mean_absolute_error": make_scorer(mean_absolute_error),
    "mean_squared_error": make_scorer(mean_squared_error),
    "r2": make_scorer(r2_score),
}
SELECT_BY = "explained_variance"


class Cancelled(Exception):
    pass


class TimedOut(Exception):
    pass


@dataclass(frozen=True)
class TrainedModel:
    estimator: Pipeline
    hyperparams: dict[str, Any]
    metrics: dict[str, float | int]


def _pipeline() -> Pipeline:
    return Pipeline(
        [
            ("std_scaler", "passthrough"),
            ("regression", GradientBoostingRegressor(random_state=SEED)),
        ]
    )


def candidates() -> list[dict[str, Any]]:
    return list(ParameterGrid(PARAM_GRID))


def train(
    rows: Sequence[SegmentFeatures],
    targets: Sequence[int],
    *,
    n_jobs: int,
    chunk_size: int = 12,
    timeout_seconds: float = 900,
    on_progress: Callable[[float, str], None] = lambda fraction, message: None,
    should_cancel: Callable[[], bool] = lambda: False,
) -> TrainedModel:
    if len(rows) < MIN_TRAINING_ROWS:
        raise ValidationFailed(
            f"Not enough race legs to train on ({len(rows)}; at least {MIN_TRAINING_ROWS})."
            " Select more of your results."
        )
    started = time.monotonic()
    x = feature_frame(rows)
    y = pd.Series(list(targets), name="segment_seconds")
    x_train, x_test, y_train, y_test = train_test_split(
        x, y, test_size=HOLDOUT_FRACTION, random_state=HOLDOUT_SEED
    )

    grid = candidates()
    scores: list[float] = []
    for start in range(0, len(grid), chunk_size):
        if should_cancel():
            raise Cancelled
        if time.monotonic() - started > timeout_seconds:
            raise TimedOut
        on_progress(start / len(grid) * 0.9, f"Searching hyperparameters ({start}/{len(grid)})")
        chunk = grid[start : start + chunk_size]
        search = GridSearchCV(
            _pipeline(),
            param_grid=[{k: [v] for k, v in params.items()} for params in chunk],
            cv=CV_FOLDS,
            scoring=SCORING,
            refit=False,
            n_jobs=n_jobs,
        )
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", ConvergenceWarning)
            search.fit(x_train, y_train)
        scores.extend(search.cv_results_[f"mean_test_{SELECT_BY}"])

    if should_cancel():
        raise Cancelled
    on_progress(0.92, "Fitting the best model")
    # First best wins ties, like GridSearchCV's ranking.
    best = grid[int(np.nanargmax(np.asarray(scores, dtype=float)))]
    model = _pipeline().set_params(**best)
    model.fit(x_train, y_train)

    predicted = model.predict(x_test)
    metrics: dict[str, float | int] = {
        "holdout_mae_seconds": float(mean_absolute_error(y_test, predicted)),
        "holdout_r2": float(r2_score(y_test, predicted)),
        "n_train": len(x_train),
        "n_test": len(x_test),
        "cv_explained_variance": float(np.nanmax(scores)),
        "duration_seconds": round(time.monotonic() - started, 1),
    }
    return TrainedModel(estimator=model, hyperparams=best, metrics=metrics)


def predict_seconds(model: Pipeline, rows: Sequence[SegmentFeatures]) -> list[int]:
    """Whole, non-negative seconds per row."""
    frame = feature_frame(rows)
    if list(frame.columns) != list(FEATURE_COLUMNS):
        raise RuntimeError("feature columns out of order")
    return [max(0, round(float(v))) for v in model.predict(frame)]
