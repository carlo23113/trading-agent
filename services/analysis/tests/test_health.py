import json
from pathlib import Path

from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator

from app.main import app


def test_health() -> None:
    client = TestClient(app)
    assert client.get("/internal/v1/health").json() == {
        "mode": "PAPER",
        "paused": True,
        "source": "SIMULATED",
    }
    assert client.get("/internal/v1/ready").json() == {"ready": True}
    assert client.post("/internal/v1/execute").status_code == 404


def test_schema_parity() -> None:
    packages = Path(__file__).resolve().parents[3] / "packages"
    schemas = json.loads((packages / "contracts/v1.schema.json").read_text())
    examples = json.loads((packages / "test-fixtures/paper.json").read_text())
    for key, schema in schemas["$defs"].items():
        Draft202012Validator.check_schema(schema)
        Draft202012Validator(schema).validate(examples[key])
