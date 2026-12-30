// Shared upstream SSE frame reader. An incomplete/malformed frame is not a successful answer.
export async function* readSseData(reader: ReadableStreamDefaultReader<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '';
  let event: string[] = [];
  let finished = false;
  const handleLine = (line: string): string | undefined => {
    if (!line) {
      if (!event.length) return;
      const data = event.join('\n');
      event = [];
      return data;
    }
    if (line === 'data' || line.startsWith('data:')) {
      const value = line === 'data' ? '' : line.slice(5).replace(/^ /, '');
      event.push(value);
      if (event.reduce((sum, item) => sum + item.length, 0) > 256000) throw new Error('SSE event too large.');
    }
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, '');
        buffer = buffer.slice(newline + 1);
        const data = handleLine(line);
        if (data !== undefined) yield data;
      }
      if (buffer.length > 256000) throw new Error('SSE line too large.');
      if (done) {
        // Require a blank-line event delimiter; abrupt EOF is intentionally not success.
        if (buffer.trim() || event.length) throw new Error('Truncated SSE event.');
        finished = true;
        break;
      }
    }
  } finally {
    if (!finished) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
