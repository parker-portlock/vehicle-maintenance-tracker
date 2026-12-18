import uuid

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)

RUN_ID = uuid.uuid4().hex[:8]

# Distinct byte payloads so "replace" is observable in the stored value
PNG_ONE = b"profile-photo-one-" + RUN_ID.encode()
PNG_TWO = b"profile-photo-two-" + RUN_ID.encode()


def make_vehicle(**extra):
    resp = client.post(
        "/api/v1/vehicles",
        json={"make": "Test", "model": "Fleet", "type": "truck", "year": 2020,
              "vin": f"PROFILEVIN{RUN_ID}{extra.pop('vin_suffix', '')}",
              **extra},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def test_profile_fields_round_trip():
    """trim/paint_code are optional, returned in VehicleOut, and clearable."""
    vehicle = make_vehicle(trim="Base", paint_code="PX4", vin_suffix="-a")
    assert vehicle["trim"] == "Base"
    assert vehicle["paint_code"] == "PX4"

    # Omitting the keys leaves the stored values unchanged
    resp = client.put(f"/api/v1/vehicles/{vehicle['id']}", json={"year": 2021})
    body = resp.json()
    assert body["trim"] == "Base" and body["paint_code"] == "PX4"

    # Explicit null clears the value (same contract as other nullable fields)
    resp = client.put(
        f"/api/v1/vehicles/{vehicle['id']}",
        json={"trim": None, "paint_code": None},
    )
    body = resp.json()
    assert body["trim"] is None and body["paint_code"] is None


def test_photo_upload_serve_replace_delete():
    vehicle = make_vehicle(vin_suffix="-b")
    assert vehicle["has_photo"] is False

    # Upload
    resp = client.put(
        f"/api/v1/vehicles/{vehicle['id']}/photo",
        files={"file": ("photo.png", PNG_ONE, "image/png")},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["has_photo"] is True
    assert body["photo_updated_at"] is not None

    # Serve back the exact bytes with the stored content type
    resp = client.get(f"/api/v1/vehicles/{vehicle['id']}/photo")
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "image/png"
    assert resp.content == PNG_ONE

    # A new upload replaces the stored photo
    resp = client.put(
        f"/api/v1/vehicles/{vehicle['id']}/photo",
        files={"file": ("photo2.png", PNG_TWO, "image/png")},
    )
    assert resp.status_code == 200
    resp = client.get(f"/api/v1/vehicles/{vehicle['id']}/photo")
    assert resp.content == PNG_TWO

    # Delete clears the photo; serving it then 404s
    resp = client.delete(f"/api/v1/vehicles/{vehicle['id']}/photo")
    assert resp.status_code == 204
    assert client.get(f"/api/v1/vehicles/{vehicle['id']}/photo").status_code == 404
    assert client.get(f"/api/v1/vehicles/{vehicle['id']}").json()["has_photo"] is False


def test_photo_rejects_unsupported_type_and_missing_vehicle():
    vehicle = make_vehicle(vin_suffix="-c")

    resp = client.put(
        f"/api/v1/vehicles/{vehicle['id']}/photo",
        files={"file": ("notes.txt", b"hello", "text/plain")},
    )
    assert resp.status_code == 415, resp.text

    missing = uuid.uuid4()
    resp = client.put(
        f"/api/v1/vehicles/{missing}/photo",
        files={"file": ("photo.png", PNG_ONE, "image/png")},
    )
    assert resp.status_code == 404
    assert client.get(f"/api/v1/vehicles/{missing}/photo").status_code == 404
