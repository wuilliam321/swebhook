const { isJobDuplicate, commandQueue, processCommandQueue, hasPendingPagoMovilJob, hasPendingCierreJob } = require('../../src/queue');
const { callSpendingAPI } = require('../../src/api/spending');
const { callAsistenciaAPI } = require('../../src/api/asistencia');
const { sendTelegramMessage } = require('../../src/api/telegram');
const { callCierreAPI, callPagoMovilAPI } = require('../../src/api/pagoMovil');
const { sendErrorNotice } = require('../../src/api/errorNotices');

jest.mock('../../src/api/spending');
jest.mock('../../src/api/asistencia');
jest.mock('../../src/api/telegram');
jest.mock('../../src/api/pagoMovil');
jest.mock('../../src/api/inventory');
jest.mock('../../src/outfit');
jest.mock('../../src/api/errorNotices', () => ({ ...jest.requireActual('../../src/api/errorNotices'), sendErrorNotice: jest.fn().mockResolvedValue() }));

jest.mock('../../src/config', () => ({ ...jest.requireActual('../../src/config'), TELEGRAM_TOKEN: 'test-token' }));

describe('Unit Tests: Queue Processing and Duplicate Detection', () => {
    afterEach(async () => {
        commandQueue.length = 0;
        await new Promise(resolve => setImmediate(resolve));
    });
    beforeEach(() => {
        jest.clearAllMocks();
        commandQueue.length = 0;

        // Default mock implementations to avoid undefined.success errors
        callPagoMovilAPI.mockResolvedValue({ success: true, message: 'PagoMovil message' });
        callCierreAPI.mockResolvedValue({ success: true, message: 'Cierre message' });
        sendTelegramMessage.mockResolvedValue({ success: true });
    });

    test('should process cierre job successfully', async () => {
        const job = {
            chatId: 123,
            jobType: 'cierre',
            account: 'wuilliam',
            originalMessageText: '/cierre_wuilliam'
        };
        commandQueue.push(job);

        await processCommandQueue();

        expect(callCierreAPI).toHaveBeenCalledWith('wuilliam', undefined);
        expect(sendTelegramMessage).toHaveBeenCalledWith(123, expect.stringContaining('Cierre de Caja'), expect.any(String));
        expect(commandQueue.length).toBe(0);
    });

    test.each([true, false])('attendance summary is sent only after successful storage (success=%s)', async success => {
        const attendanceSummary = '✅ Salida registrada\nMaryory · History\nCierre: Sí\nConfirmó los 7 recordatorios.';
        commandQueue.push({ chatId: 123, jobType: 'asistencia', nombre: 'Maryory', tienda: 'History',
            accion: '🌙 Salida', reminders: 'Cierra: Sí', attendanceSummary });
        callAsistenciaAPI.mockResolvedValue({ success, message: success ? 'Registrada' : 'API Error' });
        await processCommandQueue();
        expect(callAsistenciaAPI).toHaveBeenCalledWith('Maryory', 'History', '🌙 Salida', 'Cierra: Sí', undefined);
        if (success) expect(sendTelegramMessage).toHaveBeenCalledWith(123, attendanceSummary, expect.any(String));
        else {
            expect(sendErrorNotice).toHaveBeenCalledWith(123, expect.stringContaining('No pude confirmar el registro de asistencia'), expect.any(String), undefined);
            expect(sendTelegramMessage).not.toHaveBeenCalledWith(123, attendanceSummary, expect.any(String));
        }
    });

    test('should process gasto job successfully', async () => {
        const job = {
            chatId: 123,
            jobType: 'gasto',
            spending: '100 test',
            originalMessageText: '100 test'
        };
        commandQueue.push(job);

        callSpendingAPI.mockResolvedValue({ success: true, message: 'Recorded' });
        sendTelegramMessage.mockResolvedValue({ success: true });

        await processCommandQueue();

        expect(callSpendingAPI).toHaveBeenCalledWith('100 test', undefined, { fileId: undefined, mediaType: undefined });
        expect(sendTelegramMessage).toHaveBeenCalledWith(123, expect.stringContaining('registrado con éxito'), expect.any(String));
        expect(commandQueue.length).toBe(0);
    });

    test('should handle gasto job failure', async () => {
        const job = {
            chatId: 123,
            jobType: 'gasto',
            spending: 'fail',
            originalMessageText: 'fail'
        };
        commandQueue.push(job);

        callSpendingAPI.mockResolvedValue({ success: false, message: 'API Error' });

        await processCommandQueue();

        expect(sendErrorNotice).toHaveBeenCalledWith(123, expect.stringContaining('No pude confirmar el registro del gasto'), expect.any(String), undefined);
    });

    test('isJobDuplicate should identify duplicates in queue', () => {
        const job1 = { jobType: 'pagomovil', account: 'wuilliam' };
        const job2 = { jobType: 'pagomovil', account: 'wuilliam' };
        const job3 = { jobType: 'pagomovil', account: 'gilza' };

        commandQueue.push(job1);

        expect(isJobDuplicate(job2)).toBe(true);
        expect(isJobDuplicate(job3)).toBe(false);
    });

    test('isJobDuplicate should identify duplicate against currently processing job', async () => {
        let resolveSpending;
        const spendingPromise = new Promise(resolve => { resolveSpending = resolve; });
        callSpendingAPI.mockReturnValue(spendingPromise);

        const job1 = { jobType: 'gasto', spending: '100 lunch', fileId: '123' };
        const job2 = { jobType: 'gasto', spending: '100 lunch', fileId: '123' };

        commandQueue.push(job1);
        
        // Start processing without waiting for it to finish
        const processPromise = processCommandQueue();

        // Now job1 is "currentJob"
        expect(isJobDuplicate(job2)).toBe(true);

        // Finish processing
        resolveSpending({ success: true, message: 'Recorded' });
        await processPromise;

        // Now nothing is processing
        expect(isJobDuplicate(job2)).toBe(false);
    });

    test('hasPendingPagoMovilJob should distinguish between accounts', () => {
        commandQueue.push({ jobType: 'pagomovil', account: 'wuilliam' });

        expect(hasPendingPagoMovilJob('wuilliam')).toBe(true);
        expect(hasPendingPagoMovilJob('gilza')).toBe(false);
        expect(hasPendingPagoMovilJob()).toBe(true);
    });
});

test('deduplication isolates bot, chat and user while protecting retries inside the same scope', () => {
    const { conversationContext } = require('../../src/conversations');
    const job = { jobType: 'product_lookup', code: '6400', botToken: 'bot1:token', chatId: -100, userId: 1 };
    commandQueue.push(job);
    try {
        expect(isJobDuplicate({ ...job })).toBe(true);
        expect(isJobDuplicate({ ...job, botToken: 'bot2:token' })).toBe(false);
        expect(isJobDuplicate({ ...job, chatId: -200 })).toBe(false);
        expect(isJobDuplicate({ ...job, userId: 2 })).toBe(false);
        expect(conversationContext.run({ bot: 'bot2', chatId: -100, userId: 1 }, () =>
            isJobDuplicate({ jobType: 'product_lookup', code: '6400' }))).toBe(false);
        expect(conversationContext.run({ bot: 'bot1', chatId: -200, userId: 1 }, () =>
            isJobDuplicate({ jobType: 'product_lookup', code: '6400' }))).toBe(false);
    } finally {
        commandQueue.length = 0;
    }
});

test('same outfit pieces with different style instructions are independent jobs', () => {
    const job = { jobType: 'outfit', pieces: { fullBody: '6400', footwear: '8649' }, userPreferences: { styleInstructions: ['formal'] } };
    commandQueue.push(job);
    try {
        expect(isJobDuplicate({ ...job })).toBe(true);
        expect(isJobDuplicate({ ...job, userPreferences: { styleInstructions: ['casual'] } })).toBe(false);
    } finally {
        commandQueue.length = 0;
    }
});

test('Cashea today uses Venezuela date across UTC midnight', async () => {
    const { callCasheaAbonosAPI } = require('../../src/api/pagoMovil');
    jest.useFakeTimers().setSystemTime(new Date('2026-11-18T01:00:00Z'));
    callCasheaAbonosAPI.mockResolvedValue({ success: true, message: [
        '17/11/2026 08:00 PM | Credito Inmediato Recibido | Ref 1 | 1.000,00',
        '18/11/2026 01:00 AM | Credito Inmediato Recibido | Ref 2 | 2.000,00'
    ].join('\n') });
    commandQueue.push({ jobType: 'cashea_abonos', account: 'gilza', chatId: 123, botToken: 'test-token' });
    try {
        await processCommandQueue();
        const text = sendTelegramMessage.mock.calls.at(-1)[1];
        expect(text).toContain('1.000,00');
        expect(text).not.toContain('2.000,00');
    } finally {
        jest.useRealTimers();
        commandQueue.length = 0;
    }
});
