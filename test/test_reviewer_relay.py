"""Reviewer verdicts retain named delivery after the live destination guard."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("reviewer_relay_router", ROOT / "router/router.py")
router = importlib.util.module_from_spec(spec)
spec.loader.exec_module(router)


class ReviewerRelayTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="studio-reviewer-relay-")
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.studio = router.Studio(str(self.base / ".studio"))
        self.peers = {
            "fixture-architect": {"role": "architect: plans and signs off", "kind": "codex", "pane_id": "w1:p1"},
            "fixture-reviewer": {"role": "reviewer: reads done commits", "kind": "codex", "pane_id": "w1:p2"},
            "fixture-worker-1": {"role": "worker 1", "kind": "codex", "pane_id": "w1:p3"},
        }
        self.tokens = {"fixture-reviewer": "fixture-reviewer-token", "fixture-worker-1": "fixture-worker-token"}
        self.calls = self.base / "calls.jsonl"
        self.herdr = self.base / "herdr"
        self.herdr.write_text(
            "#!/usr/bin/env python3\nimport json,sys\nfrom pathlib import Path\n"
            "with Path(__file__).with_name('calls.jsonl').open('a') as f:\n"
            "    f.write(json.dumps(sys.argv[1:])+'\\n')\n"
            "print('{\"result\":{}}')\n")
        self.herdr.chmod(0o755)
        self.live = {"fixture-architect": {"pane": "w1:p1", "status": "idle"}}

    def submit(self, sender="fixture-reviewer", signed=True, live=None):
        message = {"id": "review1", "t": router.now(), "from": sender,
                   "to": "fixture-architect", "text": "REVIEW abc1234: CHANGES"}
        if signed:
            message["sig"] = router.sign(self.tokens[sender], message)
        path = Path(self.studio.outbox) / "review1.json"
        path.write_text(json.dumps(message))
        with mock.patch.object(router, "ROUTER", "rules"):
            router.process(self.studio, str(self.herdr), str(path), self.peers,
                           self.tokens, self.live if live is None else live)
        calls = [json.loads(line) for line in self.calls.read_text().splitlines()] if self.calls.exists() else []
        rows = [json.loads(line) for line in Path(self.studio.log).read_text().splitlines()]
        return path, calls, rows

    def test_signed_configured_reviewer_delivers_to_verified_peer_name(self):
        path, calls, rows = self.submit()
        self.assertEqual(calls, [["agent", "prompt", "fixture-architect",
                                 "[studio relay · from @fixture-reviewer] REVIEW abc1234: CHANGES"]])
        self.assertTrue(next(row for row in rows if row["kind"] == "route")["verified"])
        self.assertFalse(path.exists())
        self.assertEqual(len(list(Path(self.studio.delivered).iterdir())), 1)

    def test_reviewer_missing_verified_destination_stays_queued(self):
        path, calls, rows = self.submit(live={})
        self.assertEqual(calls, [])
        self.assertTrue(path.exists())
        self.assertEqual(json.loads(path.read_text())["tries"], 1)
        self.assertTrue(list(Path(self.studio.retry).iterdir()))
        self.assertEqual(list(Path(self.studio.delivered).iterdir()), [])
        self.assertTrue(any(row["kind"] == "held" and row["code"] == "unverified identity" for row in rows))

    def test_unsigned_reviewer_remains_unverified_and_uses_pane(self):
        _, calls, rows = self.submit(signed=False)
        self.assertEqual(calls, [["agent", "prompt", "w1:p1",
                                 "[studio relay · from @fixture-reviewer, UNVERIFIED] REVIEW abc1234: CHANGES"]])
        self.assertFalse(next(row for row in rows if row["kind"] == "route")["verified"])

    def test_signed_worker_uses_verified_pane(self):
        _, calls, rows = self.submit(sender="fixture-worker-1")
        self.assertEqual(calls, [["agent", "prompt", "w1:p1",
                                 "[studio relay · from @fixture-worker-1] REVIEW abc1234: CHANGES"]])
        self.assertTrue(next(row for row in rows if row["kind"] == "route")["verified"])


if __name__ == "__main__":
    unittest.main()
