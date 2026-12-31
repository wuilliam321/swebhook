const express = require("express");
const {
    WEBHOOK_VERIFY_TOKEN,
    getTokenForBot,
    isValidBotName
} = require('./config');
const {
    extractBotName,
    extractBaseCommand,
    runCommand
} = require('./utils');
const {
    updateTelegramPrompt,
    sendTelegramNotice,
    sendTelegramKeyboard,
    sendFBMessage
} = require('./api/telegram');
const { generateRequest } = require('./api/inventory');

const marcar = require('./commands/marcar');
const confirmarCupon = require('./commands/confirmarCupon');
const commands = [
    confirmarCupon,
    require('./commands/pagoMovil'),
    require('./commands/cierre'),
    require('./commands/casheaAbonos'),
    require('./commands/gasto'),
    require('./commands/report'),
    require('./commands/consultaCodigo'),
    require('./commands/deposito'),
    require('./commands/outfit'),
    marcar,
    require('./commands/solicitarReembolso')
];

const app = express();
app.use(express.json());

const { BOT_TOKENS } = require('./config');
const { conversationContext, sessionFor, operationForCommand, stateView, newOperation, logEvent, errorDetails, attendanceFor, recoverConversation, rememberUpdate, serial, CANCEL_BUTTON } = require('./conversations');
const { navigateReport } = require('./reports/reportViews');
const { routeInput } = require('./routing');
const { suggestCommand } = require('./commandSuggestions');
const axios = require('axios').default;
const { processCommandQueue } = require('./queue');
const { sendErrorNotice, flushErrorNotices, failureReason } = require('./api/errorNotices');
const noActiveCommandMessage = '⚠️ Todavía no has iniciado un comando. Envíame uno para que pueda ayudarte.';

async function noActiveCommandReply(message) {
    if (/^\d+(?:-\d+)?$/.test(message.text?.trim() || '')) {
        return '⚠️ Parece un código de producto. Usa /consulta_codigo para consultarlo o /deposito para ver su ubicación.';
    }
    const suggestion = await suggestCommand(message);
    return suggestion
        ? `⚠️ Todavía no has iniciado un comando. Por tu mensaje, prueba con ${suggestion}.`
        : noActiveCommandMessage;
}

async function cancelOperation(session, chatId, token) {
    const prompt = session.prompt;
    const confirmation = session.command === '/confirmar_cupon'
        ? '✅ Operación cancelada. No se canjeó ningún cupón.'
        : `✅ Operación cancelada (${session.command}).`;
    const chatStates = stateView(session, session.operationId);
    delete chatStates[chatId];
    void updateTelegramPrompt(chatId, prompt, token);
    try {
        await sendTelegramNotice(chatId, confirmation, token);
    } catch {
        await sendErrorNotice(chatId, confirmation, token);
    }
}

function selectionFeedback(state, value) {
    if (value === CANCEL_BUTTON) return '⏳ Cancelando…';
    if (state.state === 'WAITING_FOR_REPORT_OPTION') return `📊 ${value} · preparando…`;
    if (state.state === 'OUTFIT_COLLECTING') {
        if (state.outfit.expectingStyleInstructionsConfirmation && value === 'No') return '⏳ Preparando tu atuendo…';
        return `✅ Atuendo · ${value}`;
    }
    if (state.state === 'COUPON_CONFIRM') return '⏳ Validando cupón…';
    if (state.state === 'WAITING_FOR_STRUCTURED_EXPENSE') return '✅ Opción de gasto recibida.';
    if (state.state.startsWith('WAITING_REIMBURSEMENT')) return '✅ Selección de reembolso recibida.';
    return '✅ Respuesta recibida.';
}

function attendanceFeedback(state, value) {
    if (value === CANCEL_BUTTON) return '⏳ Cancelando…';
    switch (state.state) {
        case 'WAITING_FOR_EMPLOYEE_NAME':
            return `👤 ${value.slice(0, 80)} · Elige la tienda`;
        case 'WAITING_FOR_STORE':
            return `📍 ${value} · Elige la acción`;
        case 'WAITING_FOR_ASISTENCIA_ACTION':
            if (value === '☀️ Entrada') return '☀️ Entrada · Confirma si abres la tienda';
            if (value === '🌙 Salida') return '🌙 Salida · Confirma si cierras la tienda';
            return `${value} · Guardando…`;
        case 'WAITING_FOR_CLOSING':
            if (value === '✅ Sí') return '🔔 Cierre · Revisando recordatorios…';
            return '🌙 Salida · Guardando…';
        case 'WAITING_FOR_OPENING':
            return '☀️ Entrada · Guardando…';
        case 'WAITING_FOR_REMINDER_CONFIRMATION': {
            const current = state.reminderAnswers.length + 1;
            const total = state.reminderAnswers.length + state.pendingReminders.length;
            return `🔔 ${current}/${total} · ${current === total ? 'Guardando salida…' : value}`;
        }
        default:
            return '✅ Selección recibida.';
    }
}

function expiredAttendance(operation) {
    return operation.command === '/marcar' && operation.state &&
        Date.now() - operation.prompt?.sentAt >= 15 * 60 * 1000;
}

async function telegramUpdate(req) {
    const callback = req.body.callback_query;
    const message = callback?.message || req.body.message;
    const user = callback?.from || message?.from;
    if (!message || !user || user.is_bot) return;
    const configured = [...new Set(Object.values(BOT_TOKENS).filter(Boolean))];
    const bot = req.params?.bot || 'default';
    const token = BOT_TOKENS[bot];
    if (!token || (!req.params?.bot && configured.length !== 1)) {
        throw new Error('Webhook requiere bot receptor explícito');
    }
    const initialSession = sessionFor(token.split(':')[0], message.chat.id, user.id);
    const startedAt = Date.now();
    let answered = false;
    const notify = async text => {
        if (!callback) {
            return axios.post(`https://api.telegram.org/bot${token}/sendMessage`, {
                chat_id: message.chat.id, text, reply_parameters: { message_id: message.message_id }
            }, { timeout: 15000 });
        }
        if (answered) return;
        answered = true;
        const dispatched = Date.now();
        try {
            await axios.post(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
                callback_query_id: callback.id, text
            }, { timeout: 15000 });
            logEvent('callback_answered', { waitMs: dispatched - startedAt, durationMs: Date.now() - dispatched });
        } catch (error) {
            logEvent('callback_answer_failed', { code: error.code, status: error.response?.status });
        }
    };
    if (callback?.data?.startsWith('report:')) return navigateReport(callback, token, notify);

    const staleButton = callback?.data?.startsWith('flow:mark-')
        ? '⚠️ Este botón ya no está disponible para ti. Para recuperar tu marcado, envía /marcar.'
        : '⚠️ Este botón ya no está disponible para ti. Inicia de nuevo el comando que necesitas.';
    const owner = initialSession.owner;
    let claimed;
    let attendanceClaim = false;
    if (callback?.data?.startsWith('flow:')) {
        const [, id, index] = callback.data.split(':');
        const key = `${message.message_id}:${id}`;
        const recent = owner.buttonSelections ||= new Map();
        const previous = recent.get(key);
        if (previous && Date.now() - previous.time < 60000) {
            return notify(previous.data === callback.data ? '✅ Ya recibí tu selección. No necesitas repetirla.' :
                'Ya elegiste otra opción en este teclado.');
        }
        const operation = owner.operations.find(item => item.prompt?.id === id && item.prompt.messageId === message.message_id);
        const value = operation?.prompt.values?.[Number(index)];
        if (value && operation.state && !expiredAttendance(operation)) {
            attendanceClaim = operation.command === '/marcar';
            claimed = key;
            recent.set(key, { data: callback.data, time: Date.now() });
            if (recent.size > 32) recent.delete(recent.keys().next().value);
            const feedback = attendanceClaim ? attendanceFeedback : selectionFeedback;
            void conversationContext.run({ operationId: operation.operationId, updateId: req.body.update_id },
                () => notify(feedback(operation.state, value)));
        }
    }
    return serial(initialSession, async () => {
        const started = Date.now();
        let userCommand = message.text || '';
        const commandInput = !callback && userCommand.startsWith('/');
        const command = extractBaseCommand(userCommand);
        const cancelling = commandInput && command === '/cancelar';
        const mentioned = extractBotName(userCommand);
        if (commandInput && mentioned && (!isValidBotName(mentioned) || getTokenForBot(mentioned) !== token)) return;
        const knownCommand = commandInput && commands.some(handler => handler.canHandle(command, undefined));
        for (const item of owner.operations.filter(expiredAttendance)) {
            logEvent('attendance_expired', { operationId: item.operationId });
            void updateTelegramPrompt(message.chat.id, item.prompt, token);
            item.state = undefined;
            item.prompt = undefined;
        }
        let route;
        let session = initialSession.owner.current;
        if (knownCommand) {
            session = operationForCommand(session, command.split(/\s/)[0]);
        } else {
            route = routeInput(session, message, callback, cancelling);
            session = route.operation || session;
        }
        const stateBefore = session.state?.state;
        const context = { session, bot: token.split(':')[0], chatId: message.chat.id,
            userId: user.id, messageId: message.message_id, operationId: session.operationId,
            updateId: req.body.update_id, conversationChanged: false };
        flushErrorNotices(message.chat.id, token);
        const work = async () => {
            if (commandInput && !knownCommand && !cancelling) {
                logEvent('input_rejected', { reason: 'unknown_command' });
                await notify('⚠️ Comando no reconocido. Revisa el nombre y vuelve a enviarlo. Tus operaciones pendientes siguen disponibles.');
                return;
            }
            if (cancelling) {
                if (route.operation?.state?.saving) {
                    await notify('⏳ El reembolso ya se está registrando y no se puede cancelar.');
                } else if (route.operation) {
                    await cancelOperation(session, message.chat.id, token);
                } else if (route.candidates.length > 1 || message.reply_to_message) {
                    await notify('⚠️ Responde con /cancelar a la pregunta vigente de la operación que quieres cancelar.');
                } else {
                    await notify('⚠️ No tienes operaciones pendientes para cancelar.');
                }
                return;
            }
            if (route) {
                logEvent('input_routed', { reason: route.reason, candidates: route.candidates.map(item => item.command) });
                if (!route.operation) {
                    const pending = session.owner.operations.filter(item => item.state && item.prompt?.messageId);
                    const text = callback ? staleButton : route.reason === 'ambiguous_input'
                        ? `⚠️ Tienes varias operaciones que aceptan este dato: ${route.candidates.map(item => item.command).join(', ')}. Responde a la pregunta de la operación correspondiente.`
                        : pending.length
                            ? `⚠️ Responde directamente a la pregunta vigente de tu operación: ${pending.map(item => item.command).join(', ')}.`
                            : session.owner.operations.some(item => item.state?.state === 'PROCESSING_REIMBURSEMENT')
                                ? '⏳ Tu comprobante sigue en proceso. No necesitas repetirlo.'
                                : await noActiveCommandReply(message);
                    await notify(text);
                    return;
                }
            }
            session.owner.current = session;
            if (knownCommand && session.state) {
                logEvent('operation_resumed', { command: session.command });
                if (session.command === '/marcar' && session.prompt?.keyboard) {
                    if (session.resumedAt && startedAt - session.resumedAt < 2000) return;
                    const old = session.prompt;
                    context.conversationChanged = true;
                    context.inputPrompt = old;
                    session.prompt = undefined;
                    await sendTelegramKeyboard(message.chat.id, old.text, old.keyboard, token);
                    session.resumedAt = Date.now();
                    void updateTelegramPrompt(message.chat.id, old, token);
                    return;
                }
                if (session.prompt?.messageId && session.state.state !== 'PROCESSING_REIMBURSEMENT') {
                    await axios.post(`https://api.telegram.org/bot${token}/sendMessage`, {
                        chat_id: message.chat.id, text: '⚠️ Tu operación sigue pendiente. Continúa desde esta pregunta.',
                        reply_parameters: { message_id: session.prompt.messageId }
                    }, { timeout: 15000 });
                } else await notify('⏳ Tu operación sigue en proceso. No necesitas repetirla.');
                return;
            }
            if (callback) {
                const [, promptId, indexText] = (callback.data || '').split(':');
                const receipt = attendanceFor(session, promptId, message.message_id);
                if (receipt) {
                    const label = `${receipt.nombre} · ${receipt.tienda}`;
                    const replies = {
                        saved: `✅ Ya quedó registrada: ${label}. No necesitas repetirla.`,
                        accepted: `✅ Marcado recibido: ${label}. Pendiente de sincronizar. No lo repitas.`,
                        processing: `⏳ Tu asistencia ya está procesándose: ${label}. No necesitas repetirla.`
                    };
                    await notify(replies[receipt.status] || `⚠️ No pude confirmar el registro: ${label}. Revisa la planilla antes de repetirlo.`);
                    logEvent('attendance_repeated', { status: receipt.status, attendanceOperationId: receipt.operationId });
                    return;
                }
                const prompt = session.prompt;
                const index = Number(indexText);
                if (!callback.data?.startsWith('flow:') || !prompt || prompt.id !== promptId ||
                    prompt.messageId !== message.message_id || !Number.isInteger(index) || !prompt.values?.[index]) {
                    logEvent('input_rejected', { reason: 'foreign_or_stale_button' });
                    await notify(staleButton);
                    return;
                }
                userCommand = prompt.values[index];
                if (userCommand === CANCEL_BUTTON) {
                    void notify('⏳ Cancelando…');
                    await cancelOperation(session, message.chat.id, token);
                    return;
                }
                const attendance = marcar.canHandle('', session.state);
                void notify(attendance ? attendanceFeedback(session.state, userCommand) : selectionFeedback(session.state, userCommand));
                context.inputPrompt = prompt;
                context.conversationChanged = true;
                if (attendance) context.reuseMessageId = prompt.messageId;
                else context.keyboardRemoval = updateTelegramPrompt(message.chat.id, prompt, token);
                session.prompt = undefined;
            }
            if (!callback && userCommand === CANCEL_BUTTON && session.prompt?.values?.includes(CANCEL_BUTTON)) {
                await cancelOperation(session, message.chat.id, token);
                return;
            }
            const isCommand = userCommand.startsWith('/');
            const mentionedBot = extractBotName(userCommand);
            if (isCommand && mentionedBot && (!isValidBotName(mentionedBot) || getTokenForBot(mentionedBot) !== token)) {
                logEvent('input_rejected', { reason: 'wrong_bot' });
                return;
            }
            const baseCommand = extractBaseCommand(userCommand);
            const handler = isCommand ? commands.find(command => command.canHandle(baseCommand, undefined)) :
                commands.find(command => command.canHandle(baseCommand, session.state));
            if (!handler) {
                logEvent('input_rejected', { reason: 'no_matching_flow' });
                if (!callback && !isCommand) await notify(await noActiveCommandReply(message));
                return;
            }
            if (isCommand) {
                context.conversationChanged = true;
                context.inputPrompt = session.prompt;
                await updateTelegramPrompt(message.chat.id, session.prompt, token);
                newOperation(session);
                context.operationId = session.operationId;
            } else if (!callback) {
                const prompt = session.prompt;
                if (!prompt?.messageId || (message.reply_to_message && message.reply_to_message.message_id !== prompt.messageId)) {
                    logEvent('input_rejected', { reason: 'reply_to_current_prompt_required' });
                    await notify('⚠️ Responde directamente a la pregunta vigente de tu operación.');
                    return;
                }
                if (prompt.values && !prompt.values.includes(baseCommand)) {
                    await notify('⚠️ Selecciona una opción de la pregunta vigente.');
                    return;
                }
                context.inputPrompt = prompt;
                context.conversationChanged = true;
                if (session.command === '/marcar') context.reuseMessageId = prompt.messageId;
                else await updateTelegramPrompt(message.chat.id, prompt, token);
                session.prompt = undefined;
            }
            const scopedStates = stateView(session, context.operationId);
            const request = callback ? { ...req, body: { ...req.body, message: { ...message, from: user, text: baseCommand } } } : req;
            logEvent('update_started', { updateId: req.body.update_id, command: isCommand ? baseCommand.split(/\s/)[0] : undefined });
            await handler.execute({ chatId: message.chat.id, userCommandRaw: userCommand,
                userCommand: baseCommand, botToken: token, botName: bot, isGroupChat: message.chat.type !== 'private',
                chatStates: scopedStates, req: request });
            logEvent('update_completed', { updateId: req.body.update_id, from: stateBefore,
                to: session.state?.state, durationMs: Date.now() - started });
        };
        return conversationContext.run(context, async () => {
            try {
                return await recoverConversation(session, work);
            } catch (error) {
                const reason = failureReason(error);
                if (!context.conversationChanged) {
                    await sendErrorNotice(message.chat.id,
                        `No pude mostrar el aviso: ${reason}. Este aviso no reinició ni canceló operaciones. Revisa la última pregunta o confirmación.`, token);
                    return;
                }
                if (error.effect === 'queued') {
                    processCommandQueue();
                    await sendErrorNotice(message.chat.id,
                        `⚠️ Falló el aviso de recepción: ${reason}. Tu solicitud quedó en cola; ese fallo no cancela su procesamiento. No la repitas.`, token);
                    return;
                }
                if (error.effect) {
                    await sendErrorNotice(message.chat.id,
                        `⚠️ Hubo un problema: ${reason}. La operación ya comenzó y no se repetirá automáticamente. Revisa el resultado antes de volver a enviarla.`, token);
                    return;
                }
                if (error.attendanceList) {
                    const notice = error.attendanceList === 'employees'
                        ? '⚠️ No pude cargar los nombres. Aún no se inició el marcado. Vuelve a enviar /marcar en unos segundos.'
                        : '⚠️ No pude cargar los recordatorios. La salida sigue pendiente. Vuelve a pulsar Sí en la pregunta de cierre.';
                    await sendErrorNotice(message.chat.id, notice, token);
                    return;
                }
                if (context.inputPrompt?.values && session.prompt) {
                    if (context.keyboardRemoval) await context.keyboardRemoval;
                    if (claimed) owner.buttonSelections.delete(claimed);
                    await updateTelegramPrompt(message.chat.id, session.prompt, token, true);
                }
                await sendErrorNotice(message.chat.id,
                    `No pude continuar: ${reason}. Este intento no llegó a procesarse. Se habilitó el reintento automático; si no ves la pregunta, vuelve a enviar el comando original.`, token);
                throw error;
            }
        });
    }).finally(() => {
        if (attendanceClaim) owner.buttonSelections.delete(claimed);
    });
}

async function telegramWebhook(req, res) {
    try {
        if (!req.params?.bot && new Set(Object.values(BOT_TOKENS).filter(Boolean)).size !== 1) {
            throw new Error('Webhook ambiguo');
        }
        const bot = (BOT_TOKENS[req.params?.bot || 'default'] || '').split(':')[0];
        const work = () => telegramUpdate(req);
        if (req.body.update_id !== undefined) await rememberUpdate(`${bot}:${req.body.update_id}`, work);
        else await work();
        res.status(200).send('OK');
    } catch (error) {
        console.error(JSON.stringify({ event: 'telegram_update_failed', updateId: req.body.update_id,
            ...errorDetails(error), retryable: Boolean(error.retryableUpdate), message: 'No se pudo procesar actualización' }));
        res.status(500).send('Processing failed');
    }
}

app.post('/telegram', telegramWebhook);
app.post('/telegram/:bot', telegramWebhook);

app.post("/chat", async (req, res) => {
    console.log("CHAT req", req["body"]);
    const appPath = '/home/wuilliam/proyectos/ai-financial/.venv/bin/python';
    const scriptPath = '/home/wuilliam/proyectos/ai-financial/test_zsoft.py';
    const args = ['--mode=stdin', `--spending=${req["body"]["message"]}`];
    runCommand(res, appPath, [scriptPath, ...args]); // Pass scriptPath as an arg
    res.send({
        "response": "en breve quedara registrado",
        "context_id": req["body"].context_id
    });
})

app.post("/webhook", async (req, res) => {
    const entry = req.body.entry[0];
    const changes = entry.changes[0];
    const value = changes.value;
    const message = value.messages && value.messages[0];

    console.log('req', JSON.stringify(req.body));

    if (message && message.text && message.text.body) {
        const res = await generateRequest({
            username: req.body.entry[0].id,
            message: message.text.body
        });
        await sendFBMessage(message.from, res.signedUrl)
        console.log("sent", message.text.body, "=>", res.signedUrl)
    }
    res.sendStatus(200);
});

// accepts GET requests at the /webhook endpoint. You need this URL to setup webhook initially.
// info on verification request payload: https://developers.facebook.com/docs/graph-api/webhooks/getting-started#verification-requests
app.get("/webhook", (req, res) => {
    const mode = req.query["hub.mode"];
    const token = req.query["hub.verify_token"];
    const challenge = req.query["hub.challenge"];

    // check the mode and token sent are correct
    if (mode === "subscribe" && token === WEBHOOK_VERIFY_TOKEN) {
        // respond with 200 OK and challenge token from the request
        res.status(200).send(challenge);
        console.log("Webhook verified successfully!");
    } else {
        // respond with '403 Forbidden' if verify tokens do not match
        res.sendStatus(403);
    }
});

app.get("/", (_, res) => {
    res.send(`<pre>Nothing to see here.
Checkout README.md to start.</pre>`);
});

module.exports = app;
