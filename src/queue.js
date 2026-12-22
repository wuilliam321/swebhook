const { conversationContext, errorDetails, markEffect, updateAttendance } = require('./conversations');
const { sendErrorNotice, failureReason } = require('./api/errorNotices');
const { TELEGRAM_TOKEN } = require('./config');
const { callPagoMovilAPI, callCierreAPI, callCasheaAbonosAPI } = require('./api/pagoMovil');
const { callSpendingAPI } = require('./api/spending');
const { callSalesReportAPI, callOutfitGeneratorAPI, callProductLookupAPI, callDepositoLookupAPI } = require('./api/inventory');
const { callAsistenciaAPI } = require('./api/asistencia');
const { sendAttendanceResult, sendTelegramMessage, sendOutfitPhoto, sendProductDetails, sendDepositoDetails } = require('./api/telegram');
const { buildOutfitSummary, normalizeBase64Image } = require('./outfit'); // Assuming moved to src/outfit.js
const { sendReportViews } = require('./reports/reportViews');
const { generateWeeklyReport } = require('./reports/weeklyDelivery');
const { generateDailyReport } = require('./reports/daily');
const { generateMonthlyReport } = require('./reports/monthly');
const { generateQuarterlyReport } = require('./reports/quarterly');
const { generateAnnualReport } = require('./reports/annual');

const { generateOpportunities, generateAnalyst } = require('./reports/opportunities');

const commercialReports = new Map([
    ['10', { label: 'del analista', type: 'analyst', generate: generateAnalyst }],
    ['9', { label: 'de oportunidades', type: 'opportunities', generate: generateOpportunities }],
    ['0', { label: 'diario', type: 'daily', generate: generateDailyReport }],
    ...['1', '2'].map(period => [period, { label: 'semanal', type: 'weekly', generate: generateWeeklyReport }]),
    ['3', { label: 'mensual', type: 'monthly', generate: generateMonthlyReport }],
    ['4', { label: 'mensual', type: 'monthly', generate: generateMonthlyReport, closed: true }],
    ['5', { label: 'trimestral', type: 'quarterly', generate: generateQuarterlyReport }],
    ['6', { label: 'trimestral', type: 'quarterly', generate: generateQuarterlyReport, closed: true }],
    ['7', { label: 'anual', type: 'annual', generate: generateAnnualReport }],
    ['8', { label: 'anual', type: 'annual', generate: generateAnnualReport, closed: true }],
]);

const commandQueue = [];
function enqueueJob(job) {
    const context = conversationContext.getStore();
    commandQueue.push(structuredClone({ ...job, operationId: context?.operationId, userId: context?.userId }));
    markEffect('queued');
}
let currentJob = null;

/**
 * Checks if a job with the same type and identifying property is already in queue or processing.
 * @param {Object} job - The job to check
 * @returns {boolean}
 */
function isJobDuplicate(job) {
    const checkDuplicate = (j) => {
        if (!j || j.jobType !== job.jobType) return false;
        const userId = job.userId || conversationContext.getStore()?.userId;
        if (userId && j.userId && userId !== j.userId) return false;
        const context = conversationContext.getStore();
        const chatId = job.chatId ?? context?.chatId;
        const bot = (job.botToken || context?.bot)?.split(':')[0];
        if (chatId !== undefined && j.chatId !== undefined && chatId !== j.chatId) return false;
        if (bot && j.botToken && bot !== j.botToken.split(':')[0]) return false;

        switch (job.jobType) {
            case 'pagomovil':
            case 'cierre':
            case 'cashea_abonos':
                return j.account === job.account;
            case 'gasto':
                return j.spending === job.spending && j.fileId === job.fileId;
            case 'report':
                return j.period === job.period && j.cut === job.cut && !!j.refresh === !!job.refresh && !!j.detail === !!job.detail;
            case 'product_lookup':
            case 'deposito_lookup':
                return j.code === job.code;
            case 'outfit':
                return JSON.stringify(j.pieces) === JSON.stringify(job.pieces) &&
                    JSON.stringify(j.userPreferences || {}) === JSON.stringify(job.userPreferences || {});
            default:
                return j.originalMessageText === job.originalMessageText;
        }
    };

    if (checkDuplicate(currentJob)) return true;
    return commandQueue.some(checkDuplicate);
}

// Check if there's already a pagomovil job in queue or processing
function hasPendingPagoMovilJob(account) {
    if (account) {
        return isJobDuplicate({ jobType: 'pagomovil', account });
    }
    return (currentJob && currentJob.jobType === 'pagomovil') || 
           commandQueue.some(job => job.jobType === 'pagomovil');
}

// Check if there's already a cierre job in queue or processing
function hasPendingCierreJob(account) {
    if (account) {
        return isJobDuplicate({ jobType: 'cierre', account });
    }
    return (currentJob && currentJob.jobType === 'cierre') ||
           commandQueue.some(job => job.jobType === 'cierre');
}

// Check if there's already a cashea_abonos job in queue or processing
function hasPendingCasheaAbonosJob(account) {
    if (account) {
        return isJobDuplicate({ jobType: 'cashea_abonos', account });
    }
    return (currentJob && currentJob.jobType === 'cashea_abonos') ||
           commandQueue.some(job => job.jobType === 'cashea_abonos');
}

function parseCasheaTotal(message) {
    const today = new Date();
    const todayStr = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/Caracas', day: '2-digit', month: '2-digit', year: 'numeric'
    }).format(today);

    const lines = message.split('\n').filter(line => line.trim());
    const casheaLines = lines.filter(line =>
        line.startsWith(todayStr) && line.includes('Credito Inmediato Recibido')
    );

    let total = 0;
    for (const line of casheaLines) {
        const parts = line.split('|');
        if (parts.length >= 4) {
            const amountStr = parts[3].trim();
            const amount = parseFloat(amountStr.replace(/\./g, '').replace(',', '.'));
            if (!isNaN(amount)) {
                total += amount;
            }
        }
    }

    return { total, count: casheaLines.length, lines: casheaLines };
}

async function notifyAttendanceSuccess(job, result, token) {
    const { chatId } = job;
    try {
        const summary = job.attendanceSummary || `✅ ${result.message}`;
        if (job.attendanceMessageId) {
            await sendAttendanceResult(chatId, summary, token, job.attendanceMessageId);
        } else {
            await sendTelegramMessage(chatId, summary, token);
        }
    } catch (error) {
        console.error(JSON.stringify({ event: 'attendance_confirmation_failed', chatId,
            operationId: job.operationId, userId: job.userId, ...errorDetails(error) }));
        await sendErrorNotice(chatId, `✅ Tu asistencia sí quedó registrada. ⚠️ Falló la confirmación: ${failureReason(error)}. No necesitas repetirla.`, token, job.operationId);
    }
}

async function processCommandQueue() {
    return conversationContext.run(undefined, processNextJob);
}

async function processNextJob() {
    if (currentJob || commandQueue.length === 0) {
        return;
    }

    currentJob = commandQueue.shift();

    if (!currentJob) {
        return;
    }

    const { chatId, originalMessageText, jobType, botToken } = currentJob;
    const token = botToken || TELEGRAM_TOKEN; // Use provided token or default
    let completed = false;
    const notifyFailure = result => {
        const writes = ['gasto', 'asistencia'].includes(jobType);
        const outcome = jobType === 'gasto' ? '⚠️ No pude confirmar el registro del gasto.'
            : jobType === 'asistencia' ? '⚠️ No pude confirmar el registro de asistencia.' : '❌ No pude completar la consulta.';
        const action = writes ? 'Revisa la planilla antes de repetir la solicitud; no se repetirá automáticamente.'
            : 'Puedes volver a enviar el comando.';
        return sendErrorNotice(chatId, `${outcome} ${failureReason(new Error(result.message), 'el servicio de procesamiento')}. ${action}`, token, currentJob.operationId);
    };

    console.log(`Processing job for chatId ${chatId}: ${originalMessageText} (type: ${jobType || 'gasto'})`);
    console.log(JSON.stringify({ event: 'job_started', operationId: currentJob.operationId, userId: currentJob.userId, jobType }));

    try {
        if (jobType === 'pagomovil') {
            console.log('Processing pagomovil search via API...');
            const { account, isGroupChat } = currentJob;
            const result = await callPagoMovilAPI(account, isGroupChat);

            if (result.success) {
                console.log(`Job for ${originalMessageText} completed. message:`, result.message);
                completed = true;
                let output = result.message;

                if (currentJob.isGroupChat) {
                    output = output.split('\n')
                        .filter(line => !line.trim().startsWith('Saldo:'))
                        .join('\n');
                }

                await sendTelegramMessage(chatId, `✅ 💳 *Transacciones PagoMóvil - BBVA Provincial*\n\n${output}`, token);
                console.log(`Pagomovil search completed successfully for ${originalMessageText}`);
            } else {
                // Error is already logged inside callPagoMovilAPI
                await notifyFailure(result);
            }
        }

        if (jobType === 'cierre') {
            console.log('Processing cierre calculation via API...');
            const { account, isGroupChat } = currentJob;
            const result = await callCierreAPI(account, isGroupChat);

            if (result.success) {
                console.log(`Job for ${originalMessageText} completed. message:`, result.message);
                completed = true;
                await sendTelegramMessage(chatId, `✅ 🏦 *Cierre de Caja - BBVA Provincial*\n\n${result.message}`, token);
                console.log(`Cierre calculation completed successfully for ${originalMessageText}`);
            } else {
                await notifyFailure(result);
            }
        }

        if (jobType === 'gasto') {
            const { spending, sheetId, fileId, mediaType } = currentJob;
            const result = await callSpendingAPI(spending, sheetId, { fileId, mediaType });

            if (result.success) {
                console.log(`Job for ${originalMessageText} completed. message:`, result.message);
                completed = true;
                await sendTelegramMessage(chatId, `✅ Gasto "${originalMessageText}" registrado con éxito! 💰`, token);
            } else {
                await notifyFailure(result);
            }
        }

        if (jobType === 'report') {
            // Handle report generation job
            const { period, cut, refresh, detail } = currentJob;
            const commercial = commercialReports.get(period);
            if (commercial) {
                const { generate, label, type, closed } = commercial;
                try {
                    const reportText = await generate({ cut, refresh, closed, detail, interactive: true });
                    if (reportText.views) {
                        await sendReportViews(currentJob, reportText, token);
                    } else {
                        const coverage = `Corte de ventas: ${cut}. La captura muestra registros, el cierre por tienda requiere confirmación.`;
                        const message = [reportText, coverage, detail ? '' : 'Para ver el desglose, abre /report y toca Ver detalle.'].filter(Boolean).join('\n\n');
                        await sendTelegramMessage(chatId, message, token);
                    }
                    completed = true;
                } catch (error) {
                    console.error(JSON.stringify({ event: `${type}_report_failed`, operationId: currentJob.operationId, ...errorDetails(error) }));
                    await sendErrorNotice(chatId, `⚠️ No pude entregar el reporte ${label}: ${failureReason(error, 'los datos del reporte')}. Puedes solicitarlo de nuevo.`, token, currentJob.operationId);
                }
                return;
            }
            const result = await callSalesReportAPI(period);

            if (result.success) {
                completed = true;
                console.log(`Report job for ${originalMessageText} completed. data:`, result.data);
                const reportText = (typeof result.data === 'string') ? result.data : (result.data.message || JSON.stringify(result.data, null, 2));
                await sendTelegramMessage(chatId, `✅ 📊 Reporte generado:\n\n${reportText}`, token);
            } else {
                await notifyFailure(result);
            }
        }

        if (jobType === 'outfit') {
            console.log('Processing outfit generation job with pieces:', JSON.stringify(currentJob.pieces || {}, null, 2));
            const pieces = currentJob.pieces || {};
            const summary = currentJob.summary || buildOutfitSummary(pieces);
            const result = await callOutfitGeneratorAPI(pieces, currentJob.userPreferences);

            if (result.success) {
                const normalizedImage = result.image ? normalizeBase64Image(result.image) : null;
                if (!normalizedImage) {
                    await notifyFailure({ message: 'El generador no devolvió una imagen.' });
                    return;
                }
                completed = true;
                const captionText = summary ? `✅ Atuendo listo\nPiezas: ${summary}` : '✅ Atuendo listo';

                const photoOutcome = await sendOutfitPhoto(chatId, normalizedImage, captionText, token);
                if (!photoOutcome.success) {
                    await sendErrorNotice(chatId, `⚠️ El atuendo se generó, pero no pude enviarte la imagen. ${failureReason(photoOutcome.error || new Error('Telegram failed'), 'Telegram')}. Puedes volver a solicitarlo.`, token, currentJob.operationId);
                }
                console.log(`Outfit job for ${originalMessageText} completed.`);
            } else {
                await notifyFailure(result);
            }
        }

        if (jobType === 'product_lookup') {
            // Handle product lookup job
            console.log('Processing product lookup...');
            const { code, isGroupChat } = currentJob;
            const result = await callProductLookupAPI(code);

            if (result.success) {
                completed = true;
                console.log(`Product lookup job for ${originalMessageText} completed. data:`, result.data);
                await sendProductDetails(chatId, typeof result.data === 'string' ? result.data : JSON.stringify(result.data), token, isGroupChat);
                console.log(`Product lookup completed successfully for ${originalMessageText}`);
            } else {
                await notifyFailure(result);
            }
        }

        if (jobType === 'cashea_abonos') {
            console.log('Processing cashea abonos via BNC API...');
            const { account } = currentJob;
            const result = await callCasheaAbonosAPI(account);

            if (result.success) {
                completed = true;
                const { total, count, lines } = parseCasheaTotal(result.message);
                const formattedTotal = total.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                const detail = lines.map(l => {
                    const parts = l.split('|');
                    const time = parts[0].trim().split(' ').slice(1, 4).join(' ');
                    const amount = parts[3] ? parts[3].trim() : '';
                    return `• ${time} — Bs ${amount}`;
                }).join('\n');

                const responseMsg = count > 0
                    ? `✅ 💰 *Cashea Abonos BNC - ${account.charAt(0).toUpperCase() + account.slice(1)}*\n\n${detail}\n\n*Total: Bs ${formattedTotal}* (${count} transacciones)`
                    : `✅ 💰 *Cashea Abonos BNC - ${account.charAt(0).toUpperCase() + account.slice(1)}*\n\nNo hay abonos Cashea registrados hoy.`;

                await sendTelegramMessage(chatId, responseMsg, token);
                console.log(`Cashea abonos completed for ${account}: ${count} txns, total ${total}`);
            } else {
                await notifyFailure(result);
            }
        }

        if (jobType === 'deposito_lookup') {
            // Handle deposito lookup job
            console.log('Processing deposito lookup...');
            const { code, isGroupChat } = currentJob;
            const result = await callDepositoLookupAPI(code);

            if (result.success) {
                completed = true;
                console.log(`Deposito lookup job for ${originalMessageText} completed. data:`, result.data);
                await sendDepositoDetails(chatId, typeof result.data === 'string' ? result.data : JSON.stringify(result.data), token, isGroupChat);
                console.log(`Deposito lookup completed successfully for ${originalMessageText}`);
            } else {
                await notifyFailure(result);
            }
        }

        if (jobType === 'asistencia') {
            console.log('Processing asistencia job...');
            const { nombre, tienda, accion, reminders } = currentJob;
            const result = await callAsistenciaAPI(nombre, tienda, accion, reminders);

            if (result.success) {
                completed = true;
                updateAttendance(currentJob, 'saved');
                console.log(`Asistencia job for ${nombre} completed.`);
                console.log(JSON.stringify({ event: 'attendance_saved', chatId, operationId: currentJob.operationId,
                    userId: currentJob.userId }));
                void notifyAttendanceSuccess(currentJob, result, token).catch(error =>
                    console.error(JSON.stringify({ event: 'attendance_notification_failed', ...errorDetails(error) })));
            } else {
                updateAttendance(currentJob, 'unknown');
                await notifyFailure(result);
            }
        }
    } catch (errorOutcome) {
        if (jobType === 'asistencia' && !completed) updateAttendance(currentJob, 'unknown');
        console.error(`Job for ${originalMessageText} failed:`, errorOutcome);

        // Handle gasto errors as before
        const outcome = completed
            ? (jobType === 'gasto' ? '✅ Tu gasto sí quedó registrado.' : '✅ Tu solicitud sí terminó correctamente.')
            : '⚠️ No pude confirmar el resultado. Revisa el registro antes de volver a enviar la solicitud.';
        await sendErrorNotice(chatId, `${outcome} ${failureReason(errorOutcome)}. No se repetirá automáticamente.`, token, currentJob.operationId);
    } finally {
        currentJob = null;
        // Trigger processing for the next item in the queue, if any.
        // Use process.nextTick or setTimeout to avoid potential deep recursion issues if many jobs are processed synchronously.
        process.nextTick(processCommandQueue);
    }
}

function getCurrentJob() {
    return currentJob;
}

module.exports = {
    commandQueue,
    enqueueJob,
    processCommandQueue,
    hasPendingPagoMovilJob,
    hasPendingCierreJob,
    hasPendingCasheaAbonosJob,
    isJobDuplicate,
    getCurrentJob
};
