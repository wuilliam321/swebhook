const { hasPendingCierreJob, enqueueJob, processCommandQueue } = require('../queue');
const { sendTelegramNotice } = require('../api/telegram');
const { markEffect } = require('../conversations');

/**
 * Command to calculate closure (cierre) of transactions.
 * Usage: /cierre_wuilliam or /cierre_gilza
 */
module.exports = {
    /**
     * Identifies if this command should handle the user input.
     */
    canHandle: (userCommand) => {
        return userCommand && userCommand.startsWith("/cierre_");
    },

    /**
     * Executes the command logic.
     */
    execute: async (context) => {
        const { chatId, userCommandRaw, userCommand, botToken, isGroupChat, chatStates } = context;
        
        const account = userCommand.substring("/cierre_".length);
        if (['wuilliam', 'gilza'].includes(account)) {

            // Check if there's already a cierre job for THIS account processing or queued
            if (hasPendingCierreJob(account)) {
                markEffect('queued');
                await sendTelegramNotice(
                    chatId,
                    `⏳ Ya hay una solicitud de cierre para "${account}" en proceso. Por favor espera a que termine.`,
                    botToken
                );
                return;
            }

            const job = {
                chatId: chatId,
                account: account,
                originalMessageText: userCommandRaw,
                jobType: 'cierre',
                botToken: botToken,
                isGroupChat: isGroupChat
            };
            enqueueJob(job);

            // Clean up state
            if (chatStates[chatId]) {
                delete chatStates[chatId];
            }

            const capitalizedAccount = account.charAt(0).toUpperCase() + account.slice(1);
            await sendTelegramNotice(
                chatId, 
                `⏳ Calculando cierre de PagoMóvil ${capitalizedAccount} en BBVA Provincial. Te avisaré cuando esté listo. 🏦`, 
                botToken
            );

            processCommandQueue(); // Kick off processing if not already running
        } else {
            await sendTelegramNotice(chatId, '⚠️ Cuenta no válida. Usa /cierre_wuilliam o /cierre_gilza.', botToken);
        }
    }
};
