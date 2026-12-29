const { conversationContext, promptFor, logEvent, errorDetails, CANCEL_BUTTON } = require('../conversations');
const axios = require('axios').default;
const { TELEGRAM_TOKEN, MOCK_TELEGRAM, PHONE_ID, GRAPH_API_TOKEN } = require('../config');
const { escapeMarkdownV2 } = require('../utils');
const { createTelegramPhotoPayload } = require('../outfit'); // Assuming outfit.js stays in root for now

async function updateTelegramPrompt(chatId, prompt, token, restore = false) {
    if (!prompt?.messageId || !prompt.values || MOCK_TELEGRAM) return;
    const method = restore && prompt.text ? 'editMessageText' : 'editMessageReplyMarkup';
    try {
        await axios.post(`https://api.telegram.org/bot${token}/${method}`, {
            ...(method === 'editMessageText' ? { text: escapeMarkdownV2(prompt.text), parse_mode: 'MarkdownV2' } : {}),
            chat_id: chatId, message_id: prompt.messageId, reply_markup: {
                inline_keyboard: restore ? (prompt.keyboard || [prompt.values]).map(row => row.map(text => ({
                    text, callback_data: `flow:${prompt.id}:${prompt.values.indexOf(text)}`
                }))) : []
            }
        }, { timeout: 15000 });
    } catch (error) {
        logEvent(restore ? 'keyboard_restore_failed' : 'keyboard_cleanup_failed', { method, ...errorDetails(error) });
    }
}

async function sendConversationMessage(chatId, message, keyboard, token, remove = false, editMessageId, expectsResponse = true, reportKeyboard) {
    const context = conversationContext.getStore();
    if (context?.session?.command === '/marcar' && context.keyboardRemoval) await context.keyboardRemoval;
    const active = context && context.session.operationId === context.operationId;
    if (expectsResponse && active && !context.reuseMessageId) await updateTelegramPrompt(chatId, context.session.prompt, token);
    const inlineKeyboard = keyboard && !keyboard.some(row => row.includes(CANCEL_BUTTON))
        ? [...keyboard, [CANCEL_BUTTON]] : keyboard;
    const prompt = expectsResponse && !remove && active ? promptFor(inlineKeyboard) : null;
    if (prompt) {
        if (!keyboard && !message.includes('/cancelar')) message += '\n/cancelar para salir.';
        prompt.text = message;
    }
    const payload = { chat_id: chatId, text: escapeMarkdownV2(message), parse_mode: 'MarkdownV2' };
    if (reportKeyboard) {
        payload.reply_markup = { inline_keyboard: reportKeyboard };
        delete payload.parse_mode;
        payload.text = message;
    } else if (prompt && keyboard) {
        payload.reply_markup = { inline_keyboard: prompt.keyboard.map(row => row.map(text => ({
            text, callback_data: `flow:${prompt.id}:${prompt.values.indexOf(text)}`
        }))) };
    } else if (prompt) {
        payload.reply_markup = { force_reply: true, selective: true };
        if (context.messageId) payload.reply_parameters = { message_id: context.messageId };
    } else if (!context && keyboard) {
        payload.reply_markup = { keyboard, resize_keyboard: true, one_time_keyboard: true };
    } else if (remove) {
        payload.reply_markup = context?.messageId ? { remove_keyboard: true, selective: true } : { remove_keyboard: true };
        if (context?.messageId) payload.reply_parameters = { message_id: context.messageId };
    }
    const messageId = editMessageId || (prompt && keyboard && context?.reuseMessageId);
    const method = messageId ? 'editMessageText' : 'sendMessage';
    if (messageId) {
        payload.message_id = messageId;
        if (!keyboard && !reportKeyboard) payload.reply_markup = { inline_keyboard: [] };
    }
    if (MOCK_TELEGRAM) {
        if (prompt) prompt.messageId = messageId || context.messageId;
        return { success: true };
    }
    try {
        let response;
        let attempt = 0;
        const send = async () => {
            const started = Date.now();
            attempt++;
            try {
                return await axios.post(`https://api.telegram.org/bot${token}/${method}`, payload, { timeout: 15000 });
            } catch (error) {
                logEvent('telegram_request_failed', { method, attempt,
                    durationMs: Date.now() - started, ...errorDetails(error) });
                throw error;
            }
        };
        try {
            response = await send();
        } catch (error) {
            const retryAfter = Number(error.response?.data?.parameters?.retry_after);
            if (error.response?.status !== 429 || !Number.isFinite(retryAfter) || retryAfter <= 0) throw error;
            logEvent('telegram_rate_limited', { retryAfter });
            await new Promise(resolve => setTimeout(resolve, retryAfter * 1000));
            response = await send();
        }
        if (prompt && context.session.prompt === prompt) prompt.messageId = response.data.result.message_id || messageId;
        logEvent('telegram_sent', { promptId: prompt?.id });
        return { success: true, messageId: response.data.result.message_id || messageId };
    } catch (error) {
        logEvent('telegram_failed', { method, ...errorDetails(error) });
        throw Object.assign(new Error('No se pudo enviar la pregunta a Telegram', { cause: error }), { service: 'telegram' });
    }
}

async function sendReportPage(chatId, message, keyboard, token, messageId) {
    return sendConversationMessage(chatId, message, null, token, false, messageId, false, keyboard);
}

async function sendTelegramMessage(chatId, message, token = TELEGRAM_TOKEN) {
    return sendConversationMessage(chatId, message, null, token);
}

async function sendTelegramNotice(chatId, message, token = TELEGRAM_TOKEN) {
    return sendConversationMessage(chatId, message, null, token, false, undefined, false);
}

async function sendTelegramKeyboard(chatId, message, keyboard, token = TELEGRAM_TOKEN) {
    return sendConversationMessage(chatId, message, keyboard, token);
}

async function removeTelegramKeyboard(chatId, message, token = TELEGRAM_TOKEN) {
    return sendConversationMessage(chatId, message, null, token, true);
}

async function sendAttendanceResult(chatId, message, token, messageId) {
    if (messageId) {
        try {
            return await sendConversationMessage(chatId, message, null, token, true, messageId);
        } catch (error) {
            logEvent('attendance_summary_edit_failed', errorDetails(error));
        }
    }
    return sendTelegramMessage(chatId, message, token);
}

async function sendOutfitPhoto(chatId, base64Image, caption, token = TELEGRAM_TOKEN) {
    if (MOCK_TELEGRAM) {
        console.log(`[MOCK TELEGRAM] Sending photo to ${chatId} using token ${token}. Caption: ${caption}`);
        return { success: true };
    }

    try {
        if (!base64Image) {
            throw new Error('Missing image payload for outfit photo');
        }
        const imageBuffer = Buffer.from(base64Image, 'base64');
        const payload = createTelegramPhotoPayload(chatId, imageBuffer, caption);
        await axios.post(`https://api.telegram.org/bot${token}/sendPhoto`, payload.body, {
            headers: payload.headers,
            maxContentLength: Infinity,
            maxBodyLength: Infinity,
            timeout: 15000,
        });
        console.log(`Outfit image sent to chat ${chatId}`);
        return { success: true };
    } catch (error) {
        console.error('Error sending outfit photo:', error.response ? error.response.data : error.message);
        return { success: false, error };
    }
}

// Parse product lookup JSON output and return formatted message and image URL
function parseProductLookup(jsonOutput, isGroupChat = false) {
    try {
        const data = JSON.parse(jsonOutput);
        const productData = data;
        let groupProducts = [];

        // Check if we have a group structure or a single product
        if (data.group && data.groupProducts && Array.isArray(data.groupProducts)) {
            // We have a group structure
            groupProducts = [productData, ...data.groupProducts];
        }

        // Format the message with emoji and organized sections
        const formattedMessage = [
            `✅ 👗 ${productData.Categoria} - ${productData.Codigo}`,
            `📝 ${productData.Descripcion}`,
            `🎨 Color: ${productData.Color}`,
            `📏 Talla: ${productData.Talla}`,
            ``,
            `🏪 Tienda: ${productData.Tienda?.trim() || 'Sin tienda asignada'}`,
            `📍 Ubicación: ${productData.Ubicacion?.trim() || 'Sin ubicación'}`,
            ``
        ];

        // Only show purchase price in private chats
        if (!isGroupChat) {
            formattedMessage.push(`💰 Precio de Compra: $${productData["Precio de Compra"]}`);
        }

        formattedMessage.push(`💵 Precio $ BCV: $${productData.VES}`);
        formattedMessage.push(`💵 Precio $ Efectivo: $${productData.USD}`);
        const cashPrice = String(productData.USD ?? '').trim().replace(',', '.');
        const cashAmount = Number(cashPrice);
        if (cashPrice && Number.isFinite(cashAmount)) {
            const paypalPrice = ((cashAmount + 0.30) / (1 - 0.054)).toFixed(2).replace('.', ',');
            formattedMessage.push(`💵 PayPal: $${paypalPrice}`);
        }
        formattedMessage.push(`${productData.Operacion === 'APARTADO' ? '🔒' : productData.Operacion === 'VENDIDO' ? '❌' : productData.Operacion === 'DISPONIBLE' ? '✅' : '🔄'} Estado: ${productData.Operacion}`);


        // Add other products in the same group if any
        if (groupProducts.length > 0) {
            const availableProducts = groupProducts.filter(p => p.Operacion === 'DISPONIBLE');

            if (availableProducts.length > 0) {
                formattedMessage.push('');
                formattedMessage.push('📦 Disponibles por Tienda:');

                // Group available products by tienda
                const productsByTienda = Object.create(null);
                availableProducts.forEach(product => {
                    const tienda = product.Tienda?.trim() || 'Sin tienda asignada';
                    if (!productsByTienda[tienda]) {
                        productsByTienda[tienda] = new Set();
                    }
                    productsByTienda[tienda].add(`• ${product.Codigo}--${product.Talla}--${product.Ubicacion?.trim() || 'Sin ubicación'}`);
                });

                // Display products grouped by tienda
                for (const tienda in productsByTienda) {
                    formattedMessage.push(`🏪 ${tienda}:`);
                    formattedMessage.push(...productsByTienda[tienda]);
                }
            }
        }

        return {
            message: formattedMessage.join('\n'),
            imageUrl: productData.Image || null
        };
    } catch (error) {
        console.error('Error parsing product lookup JSON:', error);
        return {
            message: `❌ Error al procesar la información del producto: ${error.message}`,
            imageUrl: null
        };
    }
}

function parseDepositoLookup(jsonOutput, isGroupChat = false) {
    try {
        const data = JSON.parse(jsonOutput);
        
        // Helper to get property case-insensitively
        const getProp = (obj, key) => obj[key] || obj[key.toLowerCase()] || obj[key.charAt(0).toUpperCase() + key.slice(1)] || 'N/A';
        
        const code = data.codigo || data.Codigo || data.grupo || data.Grupo || 'N/A';

        // Fields: Ubicacion, tienda, grupo, tipo, descripcion, marca, talla, color
        const formattedMessage = [
            `✅ 📦 Información de Depósito: ${code}`,
            `📍 Ubicación: ${getProp(data, 'Ubicacion')}`,
            `🏪 Tienda: ${getProp(data, 'Tienda')}`,
            `🏷️ Grupo: ${getProp(data, 'Grupo')}`,
            `👚 Tipo: ${getProp(data, 'Tipo')}`,
            `📝 Descripción: ${getProp(data, 'Descripcion')}`,
        ];

        if (!isGroupChat) {
            formattedMessage.push(`🏷️ Marca: ${getProp(data, 'Marca')}`);
        }

        formattedMessage.push(`📏 Talla: ${getProp(data, 'Talla')}`);
        formattedMessage.push(`🎨 Color: ${getProp(data, 'Color')}`);

        return {
            message: formattedMessage.join('\n'),
            imageUrl: data.Image || data.image || null
        };
    } catch (error) {
        console.error('Error parsing deposito lookup JSON:', error);
        return {
            message: `❌ Error al procesar la información de depósito: ${error.message}`,
            imageUrl: null
        };
    }
}

async function sendProductDetails(chatId, jsonOutput, token = TELEGRAM_TOKEN, isGroupChat = false) {
    if (MOCK_TELEGRAM) {
        console.log(`[MOCK TELEGRAM] Sending product details to ${chatId} using token ${token}. Data: ${jsonOutput}`);
        return { success: true };
    }

    try {
        const { message, imageUrl } = parseProductLookup(jsonOutput, isGroupChat);

        // If we have an image URL, send photo with caption
        if (imageUrl) {
            return axios.post(`https://api.telegram.org/bot${token}/sendPhoto`, {
                chat_id: chatId,
                photo: imageUrl,
                caption: escapeMarkdownV2(message),
                parse_mode: 'MarkdownV2'
            }, { timeout: 15000 })
                .then(() => {
                    console.log(`Mensaje de producto con imagen enviado con éxito`);
                    return { success: true };
                })
                .catch(error => {
                    console.error(`Error al enviar mensaje de producto con imagen:`, error);
                    // Fallback to text-only message if sending image fails
                    return sendTelegramMessage(chatId, message, token);
                });
        } else {
            // If no image URL, send text-only message
            return sendTelegramMessage(chatId, message, token);
        }
    } catch (error) {
        console.error('Error sending product details:', error);
        return sendTelegramMessage(chatId, `❌ Error al enviar detalles del producto: ${error.message}`, token);
    }
}

async function sendDepositoDetails(chatId, jsonOutput, token = TELEGRAM_TOKEN, isGroupChat = false) {
    if (MOCK_TELEGRAM) {
        console.log(`[MOCK TELEGRAM] Sending deposito details to ${chatId} using token ${token}. Data: ${jsonOutput}`);
        return { success: true };
    }

    try {
        const { message, imageUrl } = parseDepositoLookup(jsonOutput, isGroupChat);

        if (imageUrl) {
            return axios.post(`https://api.telegram.org/bot${token}/sendPhoto`, {
                chat_id: chatId,
                photo: imageUrl,
                caption: escapeMarkdownV2(message),
                parse_mode: 'MarkdownV2'
            }, { timeout: 15000 })
            .then(() => {
                 console.log(`Mensaje de depósito con imagen enviado con éxito`);
                 return { success: true };
            })
            .catch(error => {
                console.error(`Error al enviar mensaje de depósito con imagen:`, error);
                return sendTelegramMessage(chatId, message, token);
            });
        } else {
            return sendTelegramMessage(chatId, message, token);
        }
    } catch (error) {
        console.error('Error sending deposito details:', error);
        return sendTelegramMessage(chatId, `❌ Error al enviar detalles de depósito: ${error.message}`, token);
    }
}

const sendFBMessage = async (to, text) => {
    if (MOCK_TELEGRAM) { // Reusing MOCK_TELEGRAM for FB for now, or we could add MOCK_FB
        console.log(`[MOCK FB] Sending message to ${to}: ${text}`);
        return { success: true, message: text };
    }
    const req = {
        messaging_product: "whatsapp",
        to,
        text: { body: text },
    }
    try {
        const response = await axios.post(
            `https://graph.facebook.com/v20.0/${PHONE_ID}/messages`,
            req,
            {
                headers: {
                    Authorization: `Bearer ${GRAPH_API_TOKEN}`,
                    "Content-Type": "application/json",
                },
            }
        );
        if (response.status != 200) {
            return {
                success: false,
                message: response.statusText,
            }
        }
        return {
            success: true,
            message: text,
        }
    } catch (error) {
        console.error(
            "Error sending message:",
            error.response ? error.response.data : error.message
        );
        return {
            success: false,
            message: error.response ? error.response.data : error.message,
        }
    }
};

module.exports = {
    sendReportPage,
    sendAttendanceResult,
    updateTelegramPrompt,
    sendTelegramMessage,
    sendTelegramNotice,
    sendTelegramKeyboard,
    removeTelegramKeyboard,
    sendOutfitPhoto,
    sendProductDetails,
    sendDepositoDetails,
    sendFBMessage,
    parseProductLookup,
    parseDepositoLookup
};
