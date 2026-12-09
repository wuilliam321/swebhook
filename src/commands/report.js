const { enqueueJob, processCommandQueue, isJobDuplicate } = require('../queue');
const { sendTelegramMessage, sendTelegramNotice } = require('../api/telegram');
const { markEffect } = require('../conversations');
const { businessDate } = require('../reports/dates');
const commercialOptions = ['0', '1', '3', '4', '5', '6', '7', '8'];

/**
 * Command to generate financial reports.
 * Usage: /report (Step 1) followed by an option 0-8 (Step 2).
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
                botToken: botToken
            };
            await sendTelegramMessage(
                chatId,
                "📊 ¿Qué período deseas para el reporte?\n" +
                "[0] 📅 Hoy · reporte comercial\n" +
                "[1] 🗓️ Semana actual · reporte comercial\n" +
                "[2] 📆 Semana pasada\n" +
                "[3] 🗓️ Mes actual · reporte comercial\n" +
                "[4] 📆 Mes pasado · reporte comercial\n" +
                "[5] 📊 Trimestre actual · reporte comercial\n" +
                "[6] 📈 Trimestre pasado · reporte comercial\n" +
                "[7] 📅 Año actual · reporte comercial\n" +
                "[8] 📅 Año pasado · reporte comercial\n\n" +
                "Agrega detalle para ver el desglose o actualizar para renovar la captura. Ejemplo: 1 detalle.",
                botToken
            );
            return;
        }

        // --- Step 2: Option Selection ---
        const chatState = chatStates[chatId];
        const storedBotToken = chatState.botToken || botToken;
        
        // Only accept numbers 0-8
        const validOptions = [...commercialOptions, '2'];
        const [option, modifier, extra] = userCommand.trim().toLowerCase().split(/\s+/);
        const commercial = commercialOptions.includes(option);
        const refresh = modifier === 'actualizar';
        const detail = modifier === 'detalle';

        if (validOptions.includes(option) && !extra && (!modifier || (commercial && (refresh || detail)))) {
            // Enqueue a report generation job
            const job = {
                chatId: chatId,
                period: option,
                originalMessageText: `/report ${option}${modifier ? ` ${modifier}` : ''}`,
                jobType: 'report',
                botToken: storedBotToken,
                ...(commercial ? { cut: businessDate(), refresh, detail } : {})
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
            await sendTelegramNotice(chatId, "⏳ Estamos generando tu reporte. Te lo enviaremos en cuanto esté listo. 🔒", storedBotToken);

            processCommandQueue();
        } else {
            await sendTelegramMessage(chatId, "⚠️ Responde con un número entre 0 y 8. Puedes agregar detalle o actualizar a una opción comercial.", storedBotToken);
        }
    }
};
