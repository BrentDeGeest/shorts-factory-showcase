"""Connectivity check only; no job acquisition or media processing in M0."""
import argparse
import json
import sys
import urllib.error
import urllib.request

API_BASE = "http://127.0.0.1:3001"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def check_connection(opener=None):
    opener = opener or urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    try:
        with opener.open(f"{API_BASE}/health/live", timeout=5) as response:
            if response.status != 200 or json.loads(response.read(4096)).get("status") != "ok":
                raise ValueError("Unexpected health response")
        request = urllib.request.Request(f"{API_BASE}/v1/jobs/claim", data=b"{}", headers={"Content-Type": "application/json"})
        try:
            opener.open(request, timeout=5).close()
            raise ValueError("Unexpected enabled claim endpoint")
        except urllib.error.HTTPError as error:
            with error:
                body = json.loads(error.read(4096))
                if error.code != 501 or body.get("error", {}).get("code") != "worker_not_enabled":
                    raise ValueError("Unexpected claim response")
        return "API connected. Job leasing is intentionally disabled; no media was processed."
    except (OSError, ValueError, AttributeError) as error:
        raise RuntimeError("Worker check failed. Start the local API and check its health.") from error


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--once", action="store_true", required=True, help="Check once and exit; never poll or process media.")
    parser.parse_args()
    try:
        print(check_connection())
        return 0
    except RuntimeError as error:
        print(str(error), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
