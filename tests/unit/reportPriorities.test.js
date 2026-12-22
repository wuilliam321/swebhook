const fs = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');

jest.mock('axios', () => ({ default: { post: jest.fn() } }));
jest.mock('../../src/config', () => ({ GEMINI_API_KEY: 'test', GEMINI_REPORT_MODEL: 'test' }));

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

test.each([
  ['[{"id":"p0","reason":"Confirma tallas antes de anunciar."}]', true],
  ['[{"id":"p0","reason":"Compra 900 prendas."}]', false],
  ['[{"id":"otro","reason":"Sin respaldo."}]', false],
])('el analista conserva los hechos locales y valida la interpretación %s', async (text, valid) => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'analyst-test-'));
  const previous = process.env.REPORT_CACHE_DIR;
  process.env.REPORT_CACHE_DIR = directory;
  try {
    await jest.isolateModulesAsync(async () => {
      const { post } = require('axios').default;
      post.mockResolvedValue({ data: { candidates: [{ content: { parts: [{ text }] } }] } });
      const { analysis } = require('../../src/reports/analyst');
      const entry = analysis('Hoy', 'today', 'Revisar', { cut: '2026-12-22' }, '2026-12-22T18:00:00Z',
        [{ type: 'rotar', text: 'Grupo 100' }]);
      const result = await entry.select();
      expect(result).toContain('Grupo 100');
      expect(result).toContain(valid ? 'Confirma tallas' : 'Prioridades locales');
      expect(result).not.toContain('900');
      expect(post.mock.calls[0][0]).toContain('/models/test:generateContent');
    });
  } finally {
    if (previous === undefined) delete process.env.REPORT_CACHE_DIR;
    else process.env.REPORT_CACHE_DIR = previous;
    await fs.rm(directory, { recursive: true, force: true });
  }
});
