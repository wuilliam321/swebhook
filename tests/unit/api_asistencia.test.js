const axios = require('axios');
const { callAsistenciaAPI } = require('../../src/api/asistencia');

jest.mock('axios', () => ({
  default: {
    get: jest.fn(),
    post: jest.fn()
  }
}));

jest.mock('../../src/config', () => ({
  PAGOMOVIL_API_URL: 'http://mock-api',
  MOCK_PAGOMOVIL: false
}));

describe('Asistencia API', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    test('callAsistenciaAPI should send correct request', async () => {
        axios.default.post.mockResolvedValue({ data: { message: 'Success' } });
        
        const result = await callAsistenciaAPI('Ana', 'Rodeo', '☀️ Apertura', 'Cierre caja?');
        
        expect(axios.default.post).toHaveBeenCalledWith(
            'http://mock-api/asistencia',
            { nombre: 'Ana', tienda: 'Rodeo', accion: '☀️ Apertura', reminders: 'Cierre caja?' },
            expect.any(Object)
        );
        expect(result).toEqual({ success: true, message: 'Success' });
    });

    test('callAsistenciaAPI should handle errors', async () => {
        axios.default.post.mockRejectedValue({
            response: { data: { error: 'Something went wrong' } }
        });
        
        const result = await callAsistenciaAPI('Ana', 'Rodeo', '☀️ Apertura');
        
        expect(result).toEqual({ success: false, message: 'Something went wrong' });
    });
});


test('202 deja la escritura pendiente y un timeout consulta el estado sin volver a escribir', async () => {
    const id = 'abcdef0123456789';
    axios.default.post.mockResolvedValueOnce({ status: 202, data: { status: 'queued' } });
    const pending = await callAsistenciaAPI('Ana', 'Rodeo', 'Entrada', '', id);
    expect(pending.pending).toBe(true);
    expect(axios.default.post.mock.calls[0][1].operationId).toBe(id);
    axios.default.post.mockRejectedValueOnce(new Error('timeout'));
    axios.default.get.mockResolvedValueOnce({ data: { status: 'saved' } });
    expect(await callAsistenciaAPI('Ana', 'Rodeo', 'Entrada', '', id)).toEqual({ success: true });
    expect(axios.default.post).toHaveBeenCalledTimes(2);
    expect(axios.default.get).toHaveBeenCalledWith('http://mock-api/asistencia/' + id, expect.any(Object));
});
