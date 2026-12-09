const fs = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');

jest.mock('axios', () => ({ default: { post: jest.fn() } }));
jest.mock('../../src/config', () => ({ GEMINI_API_KEY: 'test', GEMINI_MODEL: 'test' }));

test.each(['["segundo"]', '["no-existe"]'])('conserva prioridad de la misma captura tras reinicio con respuesta %s', async text => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'report-priority-test-'));
  const previousDirectory = process.env.REPORT_CACHE_DIR;
  process.env.REPORT_CACHE_DIR = directory;
  const first = { id: 'primero', type: 'stock', text: 'Verificar saldo' };
  const second = { id: 'segundo', type: 'display', text: 'Verificar exposición' };
  const request = { period: 'weekly', instruction: 'elige', capturedAt: '2026-12-09T00:00:00Z', context: { units: 9 },
    choices: [first, second], fallback: [first], limit: 1 };
  try {
    const expected = text.includes('segundo') ? second : first;
    await jest.isolateModulesAsync(async () => {
      const { post } = require('axios').default;
      post.mockResolvedValue({ data: { candidates: [{ content: { parts: [{ text }] } }] } });
      expect(await require('../../src/reports/prioritize').prioritize(request)).toEqual([expected]);
      expect(post).toHaveBeenCalledTimes(1);
    });
    await jest.isolateModulesAsync(async () => {
      const { post } = require('axios').default;
      post.mockRejectedValue(new Error('IA indisponible'));
      expect(await require('../../src/reports/prioritize').prioritize(request)).toEqual([expected]);
      expect(post).not.toHaveBeenCalled();
    });
  } finally {
    if (previousDirectory === undefined) delete process.env.REPORT_CACHE_DIR;
    else process.env.REPORT_CACHE_DIR = previousDirectory;
    await fs.rm(directory, { recursive: true, force: true });
  }
});
