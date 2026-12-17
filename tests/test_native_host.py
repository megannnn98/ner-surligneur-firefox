import importlib.util
import io
import pathlib
import struct
import unittest

PATH = pathlib.Path(__file__).resolve().parents[1] / "native" / "host.py"
SPEC = importlib.util.spec_from_file_location("host", PATH)
host = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(host)


class TestHost(unittest.TestCase):
    def test_utf16_offset(self):
        self.assertEqual(host.utf16_offsets("😀Иван"), [0, 2, 3, 4, 5, 6])

    def test_protocol_round_trip(self):
        stream = io.BytesIO()
        message = {"id": 5, "blocks": ["Алматы 😀"]}
        host.write_message(stream, message)
        stream.seek(0)
        self.assertEqual(host.read_message(stream), message)
        self.assertIsNone(host.read_message(stream))

    def test_validation(self):
        factory = lambda: self.fail("Invalid requests must not load a model")
        for request in (
            {"id": 1, "blocks": ["а" * 8001]},
            {"id": 2, "blocks": ["😀" * 4001]},
            {"id": 3, "blocks": [17]},
            {"id": 4, "blocks": ["а"] * 65},
        ):
            self.assertFalse(host.process_message(request, factory)["ok"])

    def test_host_reuses_model_and_preserves_order(self):
        class Analyzer:
            def analyze(self, text):
                return [{"s": 0, "e": host.utf16_offsets(text)[-1], "type": "LOC"}]

        calls = []
        def factory():
            calls.append(1)
            return Analyzer()

        request = io.BytesIO()
        for i in range(2):
            host.write_message(request, {"id": i, "blocks": ["Алматы", "Москва"]})
        request.seek(0)
        response = io.BytesIO()
        host.serve(request, response, factory)
        self.assertEqual(len(calls), 1)
        response.seek(0)
        for i in range(2):
            data = host.read_message(response)
            self.assertEqual(data["id"], i)
            self.assertTrue(data["ok"])
            self.assertEqual(data["spans"][0][0]["e"], 6)
            self.assertEqual(data["spans"][1][0]["e"], 6)

    def test_truncated_message(self):
        with self.assertRaises(EOFError):
            host.read_message(io.BytesIO(struct.pack("=I", 20) + b"{}"))

    @unittest.skipUnless(importlib.util.find_spec("natasha"), "Natasha not installed")
    def test_real_natasha(self):
        host.self_test()


if __name__ == "__main__":
    unittest.main()
