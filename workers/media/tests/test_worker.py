import importlib.util
import io
import json
from pathlib import Path
import unittest
import urllib.error

spec = importlib.util.spec_from_file_location("worker", Path(__file__).resolve().parents[1] / "worker.py")
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class Response(io.BytesIO):
    status = 200


class FakeOpener:
    def __init__(self, claim_code=501, health=b'{"status":"ok"}'):
        self.claim_code, self.health = claim_code, health

    def open(self, request, timeout):
        if isinstance(request, str):
            return Response(self.health)
        body = json.dumps({"error": {"code": "worker_not_enabled"}}).encode()
        raise urllib.error.HTTPError(request.full_url, self.claim_code, "test", {}, io.BytesIO(body))


class WorkerTest(unittest.TestCase):
    def test_disabled_claim_is_reported_honestly(self):
        self.assertIn("no media was processed", worker.check_connection(FakeOpener()))

    def test_unexpected_claim_status_fails(self):
        with self.assertRaises(RuntimeError):
            worker.check_connection(FakeOpener(claim_code=403))

    def test_bad_health_response_fails(self):
        for health in [b'not json', b'[]', b'{"status":"not_ok"}']:
            with self.subTest(health=health), self.assertRaises(RuntimeError):
                worker.check_connection(FakeOpener(health=health))


if __name__ == '__main__':
    unittest.main()
