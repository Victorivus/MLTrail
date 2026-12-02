import pytest
from sklearn.model_selection import GridSearchCV, train_test_split

from mltrail.domain.exceptions import ValidationFailed
from mltrail.domain.features import feature_frame
from mltrail.ml import artifacts, training
from tests.ml.conftest import synthetic_legs


def test_trains_a_useful_model() -> None:
    rows, targets = synthetic_legs()

    trained = training.train(rows, targets, n_jobs=1)

    assert trained.hyperparams in training.candidates()
    assert trained.metrics["n_train"] + trained.metrics["n_test"] == len(rows)
    # Legs take 25-200 min; a useful model is off by a few minutes, not tens.
    assert trained.metrics["holdout_mae_seconds"] < 20 * 60
    predicted = training.predict_seconds(trained.estimator, rows[:3])
    assert all(isinstance(s, int) and s >= 0 for s in predicted)


def test_chunked_search_picks_what_one_grid_search_would() -> None:
    rows, targets = synthetic_legs()
    x = feature_frame(rows)
    x_train, _, y_train, _ = train_test_split(
        x, targets, test_size=training.HOLDOUT_FRACTION, random_state=training.HOLDOUT_SEED
    )
    reference = GridSearchCV(
        training._pipeline(),
        param_grid=training.PARAM_GRID,
        cv=training.CV_FOLDS,
        scoring=training.SCORING,
        refit=training.SELECT_BY,
    ).fit(x_train, y_train)

    trained = training.train(rows, targets, n_jobs=1, chunk_size=3)

    assert trained.hyperparams == reference.best_params_


def test_progress_is_reported_and_cancellation_honoured() -> None:
    rows, targets = synthetic_legs()
    seen: list[float] = []

    def on_progress(fraction: float, message: str) -> None:
        seen.append(fraction)

    with pytest.raises(training.Cancelled):
        training.train(
            rows,
            targets,
            n_jobs=1,
            chunk_size=2,
            on_progress=on_progress,
            should_cancel=lambda: len(seen) >= 2,
        )

    assert seen == sorted(seen) and len(seen) == 2


def test_too_little_data_is_refused() -> None:
    rows, targets = synthetic_legs(n=5)

    with pytest.raises(ValidationFailed, match="Not enough"):
        training.train(rows, targets, n_jobs=1)


def test_artifacts_round_trip() -> None:
    rows, targets = synthetic_legs()
    model = training.train(rows, targets, n_jobs=1).estimator
    blob = artifacts.serialize(model)

    loaded = artifacts.deserialize(blob, expected_sha256=artifacts.sha256(blob))

    assert training.predict_seconds(loaded, rows[:5]) == training.predict_seconds(model, rows[:5])


def test_tampered_artifacts_are_refused() -> None:
    rows, targets = synthetic_legs()
    blob = artifacts.serialize(training.train(rows, targets, n_jobs=1).estimator)

    with pytest.raises(artifacts.ArtifactError, match="corrupt"):
        artifacts.deserialize(blob + b"x", expected_sha256=artifacts.sha256(blob))
    with pytest.raises(artifacts.ArtifactError):
        artifacts.deserialize(b"not a model", expected_sha256=artifacts.sha256(b"not a model"))


def test_library_compatibility() -> None:
    current = artifacts.library_versions()

    assert artifacts.is_compatible(current)
    assert artifacts.is_compatible({k: v + ".post1" for k, v in current.items()})
    assert not artifacts.is_compatible({**current, "sklearn": "0.1.0"})
    assert not artifacts.is_compatible(None)
