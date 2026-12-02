import random

import pytest

from mltrail.domain.features import SegmentFeatures
from mltrail.ml import training

SMALL_GRID = {
    "std_scaler": ["passthrough"],
    "regression__min_samples_split": [2, 4],
    "regression__min_samples_leaf": [2],
    "regression__max_depth": [2, 3],
    "regression__subsample": [1.0],
    "regression__n_estimators": [20, 40],
}


@pytest.fixture(autouse=True)
def small_grid(monkeypatch: pytest.MonkeyPatch) -> None:
    """The real grid has 108 candidates; 8 exercise the same code in a fraction of the time."""
    monkeypatch.setattr(training, "PARAM_GRID", SMALL_GRID)


def synthetic_legs(n: int = 60, seed: int = 7) -> tuple[list[SegmentFeatures], list[int]]:
    """Legs whose time is ~ 8 min/km + 1 s per metre of climb, with a little noise."""
    rng = random.Random(seed)
    rows, targets = [], []
    cumul_d, cumul_up, cumul_down = 0.0, 0, 0
    for _ in range(n):
        d = round(rng.uniform(3, 25), 2)
        up = rng.randint(0, 1500)
        down = -rng.randint(0, 1500)
        cumul_d, cumul_up, cumul_down = cumul_d + d, cumul_up + up, cumul_down + down
        rows.append(
            SegmentFeatures(170.0, 10000, -10000, d, cumul_d, up, cumul_up, down, cumul_down)
        )
        targets.append(round(480 * d + up + rng.gauss(0, 60)))
    return rows, targets
