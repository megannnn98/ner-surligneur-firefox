#!/usr/bin/env python3
"""Local Natasha Native Messaging host; GPL-3.0-or-later."""

import contextlib
import json
import struct
import sys
from typing import BinaryIO

MAX_REQUEST_BYTES = 4 * 1024 * 1024
MAX_RESPONSE_BYTES = 1024 * 1024
MAX_BLOCKS = 64
MAX_CHUNK = 8000
MAX_BATCH = 16000
TYPES = frozenset(("PER", "ORG", "LOC"))


def utf16_offsets(text: str) -> list[int]:
    """Map each Python code point boundary to a JavaScript UTF-16 offset."""
    offsets = [0]
    for char in text:
        offsets.append(offsets[-1] + (2 if ord(char) > 0xFFFF else 1))
    return offsets


class NatashaAnalyzer:
    """Initialize the models once and reuse them until Firefox disconnects."""

    def __init__(self):
        from natasha import Doc, NewsEmbedding, NewsNERTagger, Segmenter

        self.doc = Doc
        self.segmenter = Segmenter()
        self.embedding = NewsEmbedding()
        self.tagger = NewsNERTagger(self.embedding)

    def analyze(self, text: str) -> list[dict]:
        doc = self.doc(text)
        doc.segment(self.segmenter)
        doc.tag_ner(self.tagger)
        offsets = utf16_offsets(text)
        return [
            {"s": offsets[span.start], "e": offsets[span.stop], "type": span.type}
            for span in doc.spans
            if span.type in TYPES
        ]


def read_exact(stream: BinaryIO, length: int) -> bytes:
    chunks = bytearray()
    while len(chunks) < length:
        data = stream.read(length - len(chunks))
        if not data:
            raise EOFError("Incomplete native message")
        chunks.extend(data)
    return bytes(chunks)


def read_message(stream: BinaryIO):
    header = stream.read(4)
    if not header:
        return None
    if len(header) < 4:
        header += read_exact(stream, 4 - len(header))
    size = struct.unpack("=I", header)[0]
    if not 0 < size <= MAX_REQUEST_BYTES:
        raise ValueError("Invalid native message length")
    return json.loads(read_exact(stream, size))


def write_message(stream: BinaryIO, message: dict) -> None:
    payload = json.dumps(message, ensure_ascii=True, separators=(",", ":")).encode("utf-8")
    if len(payload) > MAX_RESPONSE_BYTES:
        payload = json.dumps({
            "id": message.get("id"),
            "ok": False,
            "error": "Native response too large",
        }).encode("utf-8")
    stream.write(struct.pack("=I", len(payload)))
    stream.write(payload)
    stream.flush()


def process_message(request, analyzer_factory):
    """Validate the bounded request; failures never include page text."""
    request_id = request.get("id") if isinstance(request, dict) else None
    response = {"id": request_id if type(request_id) is int else None, "ok": False}
    if type(request_id) is not int:
        return {**response, "error": "Invalid request ID"}
    blocks = request.get("blocks")
    if (
        not isinstance(blocks, list)
        or len(blocks) > MAX_BLOCKS
        or any(not isinstance(text, str) for text in blocks)
    ):
        return {**response, "error": "Invalid text blocks"}
    sizes = [len(text.encode("utf-16-le", errors="surrogatepass")) // 2 for text in blocks]
    if any(size > MAX_CHUNK for size in sizes) or sum(sizes) > MAX_BATCH:
        return {**response, "error": "Request exceeds analysis limits"}
    try:
        analyzer = analyzer_factory()
        spans = [analyzer.analyze(text) if text.strip() else [] for text in blocks]
        return {"id": request_id, "ok": True, "spans": spans}
    except Exception as exc:
        # Do not write the exception text: a library could include article contents.
        return {**response, "error": f"Natasha failed ({type(exc).__name__})"}


def serve(stdin: BinaryIO, stdout: BinaryIO, factory=NatashaAnalyzer) -> None:
    analyzer = None

    def get_analyzer():
        nonlocal analyzer
        if analyzer is None:
            analyzer = factory()
        return analyzer

    while True:
        try:
            request = read_message(stdin)
        except (ValueError, EOFError):
            return
        if request is None:
            return
        # Reserve stdout for the Native Messaging binary protocol.
        with contextlib.redirect_stdout(sys.stderr):
            response = process_message(request, get_analyzer)
        write_message(stdout, response)


def self_test() -> None:
    text = "Владимир Путин приехал в Москву."
    spans = NatashaAnalyzer().analyze(text)
    if not {"PER", "LOC"}.issubset({span["type"] for span in spans}):
        raise RuntimeError("Natasha smoke test did not detect the expected entity types")
    print("Natasha NER host: OK")


if __name__ == "__main__":
    if sys.argv[1:] == ["--self-test"]:
        self_test()
    else:
        serve(sys.stdin.buffer, sys.stdout.buffer)
