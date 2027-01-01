"""A maintenance log can cover several tasks performed at the same time.

Covers the log_tasks association: creating a log with multiple tasks,
reading them back, replacing the set on update, the backwards-compatible
singular fields, and task deletion protection through the association.
"""
import uuid

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)

RUN_ID = uuid.uuid4().hex[:8]


def _make_vehicle() -> dict:
    resp = client.post(
        "/api/v1/vehicles",
        json={"make": "Test", "model": "Fleet", "type": "truck", "year": 2020,
              "vin": f"TESTVIN{RUN_ID}"},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _make_task(name: str) -> dict:
    resp = client.post("/api/v1/tasks", json={"name": name})
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_log_with_multiple_tasks():
    """Create with two task_ids -> both come back, sorted by name; the
    singular ``task`` field keeps returning the first one."""
    vehicle = _make_vehicle()
    task_a = _make_task(f"Oil Change {RUN_ID}")
    task_b = _make_task(f"Tire Rotation {RUN_ID}")

    log = client.post(
        f"/api/v1/vehicles/{vehicle['id']}/logs",
        json={"task_ids": [task_b["id"], task_a["id"]], "mileage": 10000,
              "performed_on": "2026-12-31"},
    )
    assert log.status_code == 201, log.text
    log_id = log.json()["id"]

    try:
        body = log.json()
        names = [t["name"] for t in body["tasks"]]
        assert names == sorted([task_a["name"], task_b["name"]])
        # Backwards-compatible singular field: first task alphabetically
        assert body["task"]["name"] == names[0]

        # Updating task_ids replaces the whole set
        task_c = _make_task(f"Wiper Blades {RUN_ID}")
        resp = client.put(
            f"/api/v1/logs/{log_id}", json={"task_ids": [task_c["id"]]}
        )
        assert resp.status_code == 200, resp.text
        assert [t["name"] for t in resp.json()["tasks"]] == [task_c["name"]]

        # Clearing the task set is rejected
        resp = client.put(f"/api/v1/logs/{log_id}", json={"task_ids": []})
        assert resp.status_code == 422, resp.text

        # A task in use by the log cannot be deleted
        resp = client.delete(f"/api/v1/tasks/{task_c['id']}")
        assert resp.status_code == 409, resp.text

        # Unused tasks can still be deleted
        resp = client.delete(f"/api/v1/tasks/{task_a['id']}")
        assert resp.status_code == 204, resp.text
    finally:
        client.delete(f"/api/v1/logs/{log_id}")
        client.delete(f"/api/v1/tasks/{task_b['id']}")
        client.delete(f"/api/v1/tasks/{task_a['id']}")
        client.delete(f"/api/v1/vehicles/{vehicle['id']}")


def test_create_log_requires_at_least_one_task():
    """An empty task list is rejected (the legacy task_name path still works)."""
    vehicle = _make_vehicle()

    try:
        resp = client.post(
            f"/api/v1/vehicles/{vehicle['id']}/logs",
            json={"task_ids": [], "mileage": 10000, "performed_on": "2026-12-31"},
        )
        assert resp.status_code == 422, resp.text
    finally:
        client.delete(f"/api/v1/vehicles/{vehicle['id']}")


def test_legacy_task_id_still_accepted():
    """Old clients sending a single task_id (or task_name) keep working and
    end up with one entry in tasks."""
    vehicle = _make_vehicle()
    task = _make_task(f"Brake Service {RUN_ID}")

    log = client.post(
        f"/api/v1/vehicles/{vehicle['id']}/logs",
        json={"task_id": task["id"], "mileage": 10000,
              "performed_on": "2026-12-31"},
    )
    assert log.status_code == 201, log.text
    log_id = log.json()["id"]
    body = log.json()
    assert [t["id"] for t in body["tasks"]] == [task["id"]]
    assert body["task"]["id"] == task["id"]

    # Legacy and new fields merge (deduped) when both are sent
    log2 = client.post(
        f"/api/v1/vehicles/{vehicle['id']}/logs",
        json={"task_ids": [task["id"]], "task_id": task["id"], "mileage": 10100,
              "performed_on": "2026-12-31"},
    )
    assert log2.status_code == 201, log2.text
    assert [t["id"] for t in log2.json()["tasks"]] == [task["id"]]

    # A log with an unknown task id is rejected
    bad = client.post(
        f"/api/v1/vehicles/{vehicle['id']}/logs",
        json={"task_ids": [str(uuid.uuid4())], "mileage": 10200,
              "performed_on": "2026-12-31"},
    )
    assert bad.status_code == 404, bad.text

    try:
        client.delete(f"/api/v1/logs/{log_id}")
        client.delete(f"/api/v1/logs/{log2.json()['id']}")
    finally:
        client.delete(f"/api/v1/tasks/{task['id']}")
        client.delete(f"/api/v1/vehicles/{vehicle['id']}")
