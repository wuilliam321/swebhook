const { enqueueJob, processCommandQueue, isJobDuplicate } = require('../queue');
const { sendTelegramKeyboard, sendTelegramNotice } = require('../api/telegram');
const { markEffect } = require('../conversations');
const { businessDate, shiftDate } = require('../reports/dates');
const periods = [
    [['🎯 Oportunidades de inventario', '9']],
    [['🧠 Analista comercial', '10']],
    [['Diario', '0']],
    [['Últimos 7 días', '1'], ['7 días anteriores', '2']],
    [['Mes actual', '3'], ['Mes pasado', '4']],
    [['Trimestre actual', '5'], ['Trimestre pasado', '6']],
    [['Año actual', '7'], ['Año pasado', '8']]
];
const periodByLabel = new Map(periods.flat());
const detailButton = 'Ver detalle';
const refreshButton = 'Actualizar captura';
const backButton = 'Volver';
const previousCutButton = 'Usar cierre de ayer';
const currentCutButton = 'Usar fecha de hoy';

function askPeriod(chatId, token, mode, cut, warning = '') {
    const keyboard = periods.map(row => row.map(([label]) => label));
    keyboard.push(mode ? [backButton] : [detailButton, refreshButton]);
    keyboard.push([cut === businessDate() ? previousCutButton : currentCutButton]);
    const questions = {
        detalle: '¿De qué período quieres ver el detalle?',
        actualizar: '¿Qué reporte quieres generar con una captura actualizada?'
    };
    const question = questions[mode] ?? '¿Qué período deseas para el reporte?';
    return sendTelegramKeyboard(chatId, `${warning}📊 ${question}\nCorte de ventas: ${cut} (Caracas).\nTodos los reportes abren sin IA. Los botones 💰 envían resúmenes comerciales a Gemini y pueden consumir tokens.`, keyboard, token);
}

/**
 * Command to generate financial reports.
 * Usage: /report (Step 1) followed by a period or a menu action (Step 2).
 */
module.exports = {
    /**
     * Identifies if this command should handle the user input.
     */
    canHandle: (userCommand, chatState) => {
        return userCommand === "/report" || (chatState && chatState.state === "WAITING_FOR_REPORT_OPTION") || false;
    },

    /**
     * Executes the command logic.
     */
    execute: async (context) => {
        const { chatId, userCommand, botToken, chatStates } = context;

        // --- Step 1: Initial Command ---
        if (userCommand === "/report") {
            chatStates[chatId] = {
                state: "WAITING_FOR_REPORT_OPTION",
                botName: context.botName,
                botToken: botToken,
                cut: businessDate()
            };
            await askPeriod(chatId, botToken, undefined, chatStates[chatId].cut);
            return;
        }

        // --- Step 2: Option Selection ---
        const chatState = chatStates[chatId];
        const storedBotToken = chatState.botToken || botToken;
        const selectedCut = chatState.cut || businessDate();
        if ([previousCutButton, currentCutButton].includes(userCommand)) {
            const cut = shiftDate(businessDate(), userCommand === previousCutButton ? -1 : 0);
            chatStates[chatId] = { ...chatState, cut };
            await askPeriod(chatId, storedBotToken, chatState.mode, cut);
            return;
        }
        
        if ([detailButton, refreshButton, backButton].includes(userCommand)) {
            const mode = userCommand === detailButton ? 'detalle' : userCommand === refreshButton ? 'actualizar' : undefined;
            chatStates[chatId] = { ...chatState, mode };
            await askPeriod(chatId, storedBotToken, mode, selectedCut);
            return;
        }

        const option = periodByLabel.get(userCommand);
        const { mode } = chatState;
        const refresh = mode === 'actualizar';
        const detail = mode === 'detalle';

        if (option) {
            // Enqueue a report generation job
            const job = {
                chatId: chatId,
                period: option,
                originalMessageText: `/report ${option}${mode ? ` ${mode}` : ''}`,
                jobType: 'report',
                botToken: storedBotToken,
                cut: option === '2' ? shiftDate(selectedCut, -7) : selectedCut,
                refresh,
                detail
            };

            if (isJobDuplicate(job)) {
                delete chatStates[chatId];
                markEffect('queued');
                await sendTelegramNotice(chatId, `⏳ Ya hay una solicitud de reporte para este período en proceso. Por favor espera.`, storedBotToken);
                return;
            }

            enqueueJob(job);
            delete chatStates[chatId];
            // Feedback to user
            const notice = sendTelegramNotice(chatId, "⏳ Estamos generando tu reporte. Te lo enviaremos en cuanto esté listo. 🔒", storedBotToken);

            processCommandQueue();
            await notice;
        } else {
            await askPeriod(chatId, storedBotToken, mode, selectedCut, '⚠️ Elige una opción del teclado.\n\n');
        }
    }
};
