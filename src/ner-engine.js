/*
 * Natasha adapter for NER_surligneur (GPL-3.0-or-later).
 * Send only visible text blocks to the local Python host through the background
 * script. UTF-16 offsets are preserved for the existing DOM highlighter.
 */
(function (g) {
  'use strict';
  const api = globalThis.browser ?? globalThis.chrome;
  const TYPES = [
    { id: 'person', msg: 'typePerson', color: '#FFE94D' },
    { id: 'org', msg: 'typeOrg', color: '#7EE08A' },
    { id: 'place', msg: 'typePlace', color: '#8CCBFF' }
  ];
  const KIND = { PER: 'person', ORG: 'org', LOC: 'place' };
  const MAX_CHUNK = 8000;
  const MAX_BATCH = 16000;
  const MAX_BLOCKS = 64;
  const norm = (s) => String(s).normalize('NFC').replace(/\s+/gu, ' ').trim().toLowerCase();

  // Bound native-message sizes for arbitrarily long paragraphs.
  // Prefer a sentence or whitespace boundary; never split a surrogate pair.
  function* chunks(blocks) {
    for (let block = 0; block < blocks.length; block++) {
      const text = blocks[block].text;
      let offset = 0;
      while (offset < text.length) {
        let end = Math.min(offset + MAX_CHUNK, text.length);
        if (end < text.length) {
          const floor = Math.max(offset + 1, end - 512);
          let cut = end;
          while (cut > floor && !/\s/u.test(text[cut - 1])) cut--;
          if (cut > floor) end = cut;
          if (/[\uDC00-\uDFFF]/u.test(text[end])) end--;
        }
        const value = text.slice(offset, end);
        if (/\S/u.test(value)) yield { block, offset, text: value };
        offset = end;
      }
    }
  }

  function* batches(blocks) {
    let batch = [], size = 0;
    for (const chunk of chunks(blocks)) {
      if (batch.length && (batch.length >= MAX_BLOCKS || size + chunk.text.length > MAX_BATCH)) {
        yield batch; batch = []; size = 0;
      }
      batch.push(chunk);
      size += chunk.text.length;
    }
    if (batch.length) yield batch;
  }

  async function analyze(blocks, isCurrent = () => true) {
    const occurrences = [];
    for (const batch of batches(blocks)) {
      if (!isCurrent()) return [];
      const result = await api.runtime.sendMessage({
        type: 'natasha-analyze',
        blocks: batch.map((b) => b.text)
      });
      if (!isCurrent()) return [];
      if (!result?.ok) throw new Error(result?.error || 'Natasha host returned no response');
      if (!Array.isArray(result.spans) || result.spans.length !== batch.length) {
        throw new Error('Invalid Natasha response');
      }
      result.spans.forEach((spans, i) => {
        if (!Array.isArray(spans)) throw new Error('Invalid Natasha spans');
        const chunk = batch[i];
        let lastEnd = 0;
        for (const span of spans) {
          const { s, e } = span;
          const type = KIND[span.type];
          if (!type || !Number.isInteger(s) || !Number.isInteger(e) ||
              s < lastEnd || e <= s || e > chunk.text.length) {
            throw new Error('Invalid Natasha entity offsets');
          }
          lastEnd = e;
          const text = chunk.text.slice(s, e).replace(/\s+/gu, ' ').trim();
          if (!text) continue;
          occurrences.push({
            block: chunk.block, s: chunk.offset + s, e: chunk.offset + e,
            text, key: type + ':' + norm(text), type
          });
        }
      });
    }
    return occurrences;
  }
  g.NERX = { TYPES, analyze, norm, batches };
})(typeof window !== 'undefined' ? window : globalThis);
