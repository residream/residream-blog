"""Offline checks for the search assets staged by deploy-remote.py."""

import importlib.util
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("deployment", Path(__file__).with_name("deploy-remote.py"))
deployment = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deployment)

ENTRY = "pagefind/pagefind-entry.json"
SCRIPT = "scripts/search/pagefind.js"
BUNDLE = "_astro/search-0123456789abcdef0123/engine.js"


class SearchStagingTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.live, self.upload, self.backup = [Path(tmp.name) / d for d in ("live", "upload", "backup")]
        for folder, version in [(self.live, "old"), (self.backup, "old"), (self.upload, "new")]:
            for path in (ENTRY, SCRIPT, BUNDLE, "pagefind/fragment/" + version, "index.html"):
                target = folder / path
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(version)
            (folder / "pagefind/pagefind.js").write_text("shared")

    def stage(self, source, manifest=None):
        deployment.stage_search(source, self.live, deployment.inventory(self.live),
                                manifest or deployment.inventory(source))

    def test_publish_and_restore_switch_entry_last(self):
        replace = deployment.replace_asset
        for source in [self.upload, self.backup]:
            writes = []

            def observe(file, target, digest):
                writes.append(target.relative_to(self.live).as_posix())
                if target == self.live / ENTRY:
                    for asset in source.rglob("*"):
                        if asset.is_file() and asset.name not in ("index.html", target.name):
                            self.assertEqual((self.live / asset.relative_to(source)).read_bytes(),
                                             asset.read_bytes())
                replace(file, target, digest)

            with patch.object(deployment, "replace_asset", side_effect=observe):
                self.stage(source)
            self.assertEqual(writes[-1], ENTRY)
            self.assertIn(SCRIPT, writes)
            self.assertIn(BUNDLE, writes)
            self.assertNotIn("pagefind/pagefind.js", writes)
            self.assertEqual((self.live / ENTRY).read_bytes(), (source / ENTRY).read_bytes())
            self.assertEqual((self.live / "index.html").read_text(), "old")
            # Obsolete files are removed by the regular full sync, never during staging.
            self.assertTrue((self.live / "pagefind/fragment/old").is_file())

    def test_corrupt_upload_cannot_switch_the_entry(self):
        for path in ("pagefind/fragment/new", SCRIPT, BUNDLE, ENTRY):
            with self.subTest(path=path):
                manifest = deployment.inventory(self.upload)
                (self.upload / path).write_text("damaged")
                with self.assertRaises(RuntimeError):
                    self.stage(self.upload, manifest)
                self.assertEqual((self.live / ENTRY).read_text(), "old")
                self.assertFalse(list(self.live.rglob(".asset-*")))
                self.stage(self.backup)
                (self.upload / path).write_text("new")

    def test_unchanged_search_is_not_rewritten(self):
        with patch.object(deployment, "replace_asset") as replace:
            self.stage(self.backup)
            replace.assert_not_called()
