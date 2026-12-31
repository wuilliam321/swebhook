const axios = require('axios').default;
const { PAGOMOVIL_API_URL, MOCK_PAGOMOVIL } = require('../config');

/**
 * Calls the financial backend to register attendance.
 * @param {string} nombre - Employee name
 * @param {string} tienda - Store location
 * @param {string} accion - Attendance action (e.g., Apertura, Cierre)
 * @param {string} reminders - Comma-separated list of confirmed reminders (optional)
 */
async function callAsistenciaAPI(nombre, tienda, accion, reminders = '', operationId) {
    if (MOCK_PAGOMOVIL) {
        console.log(`[MOCK ASISTENCIA] Registering attendance for ${nombre} at ${tienda}: ${accion} - Reminders: ${reminders}`);
        return { success: true, message: `Asistencia (mock) registrada para ${nombre}` };
    }

    if (!PAGOMOVIL_API_URL) {
        console.error("PAGOMOVIL_API_URL environment variable is not set.");
        return { success: false, message: "API URL not configured." };
    }

    const requestBody = { nombre, tienda, accion, reminders };
    if (operationId) requestBody.operationId = operationId;

    try {
        const response = await axios.post(`${PAGOMOVIL_API_URL}/asistencia`, requestBody, { timeout: 30000 });
        if (response.status === 202) return { success: true, pending: true };
        return { success: true, message: response.data.message };
    } catch (error) {
        console.error("Error calling Asistencia API:", error.response ? error.response.data : error.message);
        if (error.response) {
            const errorMessage = error.response.data.error || "Unknown error from API";
            return { success: false, message: errorMessage };
        }
        if (operationId) {
            try {
                const status = await attendanceStatus(operationId);
                if (status === 'saved') return { success: true };
                if (['queued', 'delayed'].includes(status)) return { success: true, pending: true };
            } catch {
                return { success: false, message: error.message };
            }
        }
        return { success: false, message: error.message };
    }
}

async function attendanceStatus(operationId) {
    const response = await axios.get(`${PAGOMOVIL_API_URL}/asistencia/${operationId}`, { timeout: 5000 });
    return response.data.status;
}

module.exports = {
    attendanceStatus,
    callAsistenciaAPI
};
