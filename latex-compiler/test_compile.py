import gzip
import json
from pathlib import Path
import tempfile
import unittest

import compile as latex_compile


class CompileCompilerHelpersTests(unittest.TestCase):
    def test_validate_bundle_path_rejects_traversal_and_main_tex(self):
        self.assertEqual(str(latex_compile.validate_bundle_path("sections/intro.tex")), "sections/intro.tex")
        for bad in ("../secret", "/etc/passwd", "main.tex", "bad space.tex", ""):
            with self.assertRaises(ValueError):
                latex_compile.validate_bundle_path(bad)

    def test_parse_input_payload_handles_raw_and_bundle_safely(self):
        raw = b"\\documentclass{article}\\begin{document}Hi\\end{document}"
        src, synctex = latex_compile.parse_input_payload(raw)
        self.assertEqual(src, raw)
        self.assertFalse(synctex)

        with tempfile.TemporaryDirectory() as tmpdir:
            old_cwd = Path.cwd()
            try:
                import os
                os.chdir(tmpdir)
                bundle = json.dumps({
                    "__weave_bundle": 1,
                    "source": "\\documentclass{article}\\begin{document}Bundle\\end{document}",
                    "files": [{"path": "references.bib", "encoding": "utf8", "content": "@article{k,title={T}}"}],
                    "synctex": True,
                }).encode("utf-8")
                b_src, b_sync = latex_compile.parse_input_payload(bundle)
                self.assertIn(b"Bundle", b_src)
                self.assertTrue(b_sync)
                self.assertTrue((Path(tmpdir) / "references.bib").exists())
            finally:
                os.chdir(old_cwd)

    def test_extract_synctex_maps_lines_and_pages(self):
        synctex_body = "\n".join([
            "SyncTeX Version:1",
            "Input:1:/work/main.tex",
            "{1",
            "h1,12:0,0:0,0,0",
            "v1,18:0,0:0,0,0",
            "}1",
            "{2",
            "h1,45:0,0:0,0,0",
            "}2",
        ]).encode("utf-8")

        with tempfile.TemporaryDirectory() as tmpdir:
            gz_path = Path(tmpdir) / "main.synctex.gz"
            gz_path.write_bytes(gzip.compress(synctex_body))
            mapping = latex_compile.extract_synctex(gz_path)

        self.assertIsNotNone(mapping)
        self.assertEqual(mapping["lineToPage"]["12"], 1)
        self.assertEqual(mapping["lineToPage"]["45"], 2)
        self.assertEqual(mapping["pageToLine"]["1"], 12)
        self.assertEqual(mapping["pageToLine"]["2"], 45)


if __name__ == "__main__":
    unittest.main()
