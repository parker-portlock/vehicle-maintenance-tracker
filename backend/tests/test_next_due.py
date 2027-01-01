import uuid
from datetime import date, timedelta

from fastapi.testclient import TestClient

from app.main import app
from app.services.maintenance_due import add_months

client = TestClient(app)

RUN_ID = uuid.uuid4().hex[:8]


def make_vehicle(**extra):
    resp = client.post(
        "/api/v1/vehicles",
        json={"make": "Test", "model": "Fleet", "type": "truck", "year": 2020,
              "vin": f"DUEVIN{RUN_ID}{extra.pop('vin_suffix', '')}", **extra},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def make_task(name, **extra):
    resp = client.post("/api/v1/tasks", json={"name": f"{name}-{RUN_ID}", **extra})
    assert resp.status_code == 201, resp.text
    return resp.json()


def make_log(vehicle_id, task_ids, mileage, performed_on):
    resp = client.post(
        f"/api/v1/vehicles/{vehicle_id}/logs",
        json={"task_ids": task_ids, "mileage": mileage,
              "performed_on": performed_on},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def next_due(vehicle_id):
    resp = client.get(f"/api/v1/vehicles/{vehicle_id}/next-due")
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_due_date_and_mileage_from_task_intervals():
    """Due date = latest task log date + month interval; due mileage =
    that log's mileage + mile interval."""
    vehicle = make_vehicle(vin_suffix="-a")
    task = make_task("Oil", interval_miles=5000, interval_months=6)
    performed = date.today() - timedelta(days=30)
    make_log(vehicle["id"], [task["id"]], 10000, performed.isoformat())

    body = next_due(vehicle["id"])
    expected_date = add_months(performed, 6)
    assert body["next_due_date"] == expected_date.isoformat()
    assert body["next_due_task"] == task["name"]
    assert body["next_due_mileage"] == 15000
    assert body["current_mileage"] == 10000
    assert body["overdue"] is False
    assert body["days_until_due"] == (expected_date - date.today()).days

    t = body["tasks"][0]
    assert t["task_name"] == task["name"]
    assert t["last_performed_on"] == performed.isoformat()
    assert t["last_mileage"] == 10000
    assert t["interval_miles"] == 5000 and t["interval_months"] == 6


def test_overdue_when_due_date_passed():
    vehicle = make_vehicle(vin_suffix="-b")
    task = make_task("Oil", interval_months=1)
    performed = date.today() - timedelta(days=200)
    make_log(vehicle["id"], [task["id"]], 10000, performed.isoformat())

    body = next_due(vehicle["id"])
    assert body["overdue"] is True
    assert body["days_until_due"] < 0
    assert body["next_due_date"] == add_months(performed, 1).isoformat()


def test_mileage_only_task_overdue_by_current_mileage():
    """A task with only a mile interval is overdue once the vehicle's
    latest mileage reaches its due mileage, even if the date is recent."""
    vehicle = make_vehicle(vin_suffix="-c")
    due_task = make_task("Chain", interval_miles=1000)
    other = make_task("Wash")  # no interval
    performed = date.today() - timedelta(days=10)
    make_log(vehicle["id"], [due_task["id"]], 10000, performed.isoformat())
    make_log(vehicle["id"], [other["id"]], 11500, performed.isoformat())

    body = next_due(vehicle["id"])
    assert body["next_due_date"] is None
    assert body["days_until_due"] is None
    assert body["next_due_task"] == due_task["name"]
    assert body["next_due_mileage"] == 11000
    assert body["current_mileage"] == 11500
    assert body["overdue"] is True


def test_earliest_task_wins():
    vehicle = make_vehicle(vin_suffix="-d")
    oil = make_task("Oil", interval_months=3)
    chain = make_task("Chain", interval_months=12)
    performed = date.today() - timedelta(days=30)
    make_log(vehicle["id"], [oil["id"], chain["id"]], 10000, performed.isoformat())

    body = next_due(vehicle["id"])
    assert body["next_due_task"] == oil["name"]
    assert body["next_due_date"] == add_months(performed, 3).isoformat()
    assert len(body["tasks"]) == 2
    assert body["tasks"][0]["task_name"] == oil["name"]
    assert body["tasks"][1]["task_name"] == chain["name"]


def test_reference_is_latest_log():
    vehicle = make_vehicle(vin_suffix="-e")
    task = make_task("Oil", interval_miles=6000, interval_months=6)
    old = date.today() - timedelta(days=100)
    new = date.today() - timedelta(days=30)
    make_log(vehicle["id"], [task["id"]], 9000, old.isoformat())
    make_log(vehicle["id"], [task["id"]], 10000, new.isoformat())

    body = next_due(vehicle["id"])
    assert body["next_due_date"] == add_months(new, 6).isoformat()
    assert body["next_due_mileage"] == 16000
    assert body["current_mileage"] == 10000
    assert len(body["tasks"]) == 1


def test_no_logs_no_intervals():
    vehicle = make_vehicle(vin_suffix="-f")
    body = next_due(vehicle["id"])
    assert body["next_due_date"] is None
    assert body["next_due_task"] is None
    assert body["next_due_mileage"] is None
    assert body["current_mileage"] is None
    assert body["overdue"] is False
    assert body["tasks"] == []


def test_garage_next_due_sorted_earliest_first():
    a = make_vehicle(vin_suffix="-g")
    b = make_vehicle(vin_suffix="-h")
    soon = make_task("Soon", interval_months=1)
    later = make_task("Later", interval_months=12)
    performed = date.today() - timedelta(days=30)
    make_log(a["id"], [soon["id"]], 1000, performed.isoformat())
    make_log(b["id"], [later["id"]], 1000, performed.isoformat())

    resp = client.get("/api/v1/vehicles/next-due")
    assert resp.status_code == 200, resp.text
    # The shared test database may hold other vehicles; compare only ours
    rows = [r for r in resp.json() if r["vehicle_id"] in (a["id"], b["id"])]
    assert [r["vehicle_id"] for r in rows] == [a["id"], b["id"]]


def test_missing_vehicle_404():
    resp = client.get(f"/api/v1/vehicles/{uuid.uuid4()}/next-due")
    assert resp.status_code == 404
