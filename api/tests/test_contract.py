"""The API schema is a file in the repo, and the clients' types are generated from it.

If a route or a field changes, this fails until `make openapi` is run and the new schema is committed,
so an API change always shows up in review and in the clients' type checks.
"""

import json
from pathlib import Path

from tandaza.main import app

SCHEMA_FILE = Path(__file__).resolve().parents[1] / "openapi.json"


def test_committed_schema_matches_the_api() -> None:
    committed = json.loads(SCHEMA_FILE.read_text())
    assert committed == json.loads(json.dumps(app.openapi())), "API changed: run `make openapi` and commit it"


def test_every_operation_has_a_stable_unique_name() -> None:
    """Generated clients name their functions after operation ids."""
    ids = [
        operation["operationId"] for path in app.openapi()["paths"].values() for operation in path.values()
    ]
    assert len(ids) == len(set(ids))
    assert all(name.isidentifier() and name == name.lower() for name in ids)
