const app = require('./src/app');
const { PORT } = require('./src/config');
const { setupLogging } = require('./src/logger');

setupLogging();

const { getEmployees } = require('./src/api/reimbursement');
const { getReminders } = require('./src/api/firebase');

async function warmCache(load, delay = 5000) {
    try {
        await load.warm();
    } catch {
        setTimeout(() => warmCache(load, Math.min(delay * 2, 60000)), delay).unref();
    }
}

const { resumeConfirmations } = require('./src/attendanceConfirmations');
resumeConfirmations();
void warmCache(getEmployees);
void warmCache(getReminders);

app.listen(PORT, () => {
    console.log(`Server is listening on port: ${PORT}`);
});
