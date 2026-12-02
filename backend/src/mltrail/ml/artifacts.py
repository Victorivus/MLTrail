"""Model artifacts: skops serialization, never pickle (docs/refactor/03-models-and-ml.md).

Loading a pickle runs arbitrary code; skops only rebuilds an allow-listed set of types, so a
tampered artifact fails to load instead of taking over the process.
"""

import hashlib
import zipfile
from typing import Any

import sklearn
import skops
import skops.io as sio

from mltrail.domain.exceptions import DomainError

ARTIFACT_FORMAT = "skops"
# Types beyond skops' defaults that our GradientBoostingRegressor pipeline uses.
TRUSTED_TYPES = frozenset({"sklearn.tree._tree.Tree"})


class ArtifactError(DomainError):
    """A stored model can't be loaded safely: corrupt, tampered or untrusted."""

    status = 409


def library_versions() -> dict[str, str]:
    return {"sklearn": sklearn.__version__, "skops": skops.__version__}


def _major_minor(version: str) -> tuple[str, ...]:
    return tuple(version.split(".")[:2])


def is_compatible(versions: dict[str, str] | None) -> bool:
    """Whether a model trained with `versions` can be trusted to load and predict here.

    Major/minor changes of scikit-learn can change estimators' internals, so don't guess.
    """
    if not versions:
        return False
    return all(
        _major_minor(versions.get(name, "")) == _major_minor(current)
        for name, current in library_versions().items()
    )


def sha256(blob: bytes) -> str:
    return hashlib.sha256(blob).hexdigest()


def serialize(model: Any) -> bytes:
    data: bytes = sio.dumps(model, compression=zipfile.ZIP_DEFLATED)
    return data


def deserialize(blob: bytes, expected_sha256: str) -> Any:
    if sha256(blob) != expected_sha256:
        raise ArtifactError("The stored model is corrupt. Please train it again.")
    try:
        untrusted = set(sio.get_untrusted_types(data=blob))
    except Exception as exc:  # skops raises a variety of errors on garbage input
        raise ArtifactError("The stored model can't be read. Please train it again.") from exc
    if untrusted - TRUSTED_TYPES:
        raise ArtifactError("The stored model contains unexpected code and was refused.")
    return sio.loads(blob, trusted=sorted(untrusted))
