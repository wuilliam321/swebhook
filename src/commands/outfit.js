const { 
    createOutfitConversationState, 
    handleOutfitProgress,
    getOutfitPiecePrompt,
    buildOutfitSummary 
} = require('../outfit');
const { sendTelegramMessage, sendTelegramNotice, sendTelegramKeyboard } = require('../api/telegram');
const { enqueueJob, processCommandQueue, isJobDuplicate } = require('../queue');
const { markEffect } = require('../conversations');

/**
 * Command to create outfits.
 * Handles the initial /outfit command and the subsequent multi-step conversation.
 */
module.exports = {
    /**
     * Identifies if this command should handle the user input.
     */
    canHandle: (userCommand, chatState) => {
        return userCommand === "/outfit" || (chatState && chatState.state === "OUTFIT_COLLECTING") || false;
    },

    /**
     * Executes the command logic.
     */
    execute: async (context) => {
        const { chatId, userCommand, botToken, botName, chatStates, req } = context;

        // --- Step 1: Initial Command ---
        if (userCommand === "/outfit") {
            const conversationState = createOutfitConversationState(botName, botToken);
            chatStates[chatId] = conversationState;
            const prompt = getOutfitPiecePrompt(conversationState.outfit);
            await sendTelegramKeyboard(chatId, prompt.message, prompt.keyboard, botToken);
            return;
        }

        // --- Step 2: Handle Conversation Progress ---
        if (chatStates[chatId] && chatStates[chatId].state === "OUTFIT_COLLECTING") {
            const storedBotToken = chatStates[chatId].botToken || botToken;
            let queued = false;
            let progress;
            await handleOutfitProgress({
                chatId,
                text: req.body.message.text,
                chatStatesRef: chatStates,
                sendMessage: (message, keyboard) => {
                    if (keyboard) return sendTelegramKeyboard(chatId, message, keyboard, storedBotToken);
                    if (!queued) return sendTelegramMessage(chatId, message, storedBotToken);
                    progress = sendTelegramNotice(chatId, message, storedBotToken);
                },
                enqueueJob: async (jobPayload) => {
                    const payloadSummary = jobPayload.summary || buildOutfitSummary(jobPayload.pieces || {});
                    const job = {
                        chatId: chatId,
                        originalMessageText: '/outfit',
                        jobType: 'outfit',
                        botToken: storedBotToken,
                        pieces: jobPayload.pieces || {},
                        summary: payloadSummary,
                        useFullBody: jobPayload.useFullBody
                    };
                    
                    if (jobPayload.userPreferences && Object.keys(jobPayload.userPreferences).length > 0) {
                        job.userPreferences = jobPayload.userPreferences;
                    }

                    if (isJobDuplicate(job)) {
                        markEffect('queued');
                        await sendTelegramNotice(chatId, `⏳ Ya se está generando un atuendo idéntico. Por favor espera.`, storedBotToken);
                        return false;
                    }

                    enqueueJob(job);
                    queued = true;
                    return true;
                }
            });
            if (queued) processCommandQueue();
            await progress;
        }
    }
};
