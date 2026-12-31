const { initializeApp, cert } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const path = require('path');
const fs = require('fs');

let db;
const { cacheList } = require('../attendanceStorage');

/**
 * Initializes the Firebase Admin SDK if not already initialized.
 */
function initializeFirebase() {
    if (db) return db;

    try {
        let credential;
        const serviceAccountEnv = process.env.FIREBASE_SERVICE_ACCOUNT;
        const serviceAccountPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH || path.resolve(__dirname, '../../service-account-firebase.json');

        if (serviceAccountEnv) {
            // Load from environment variable (JSON string)
            credential = cert(JSON.parse(serviceAccountEnv));
        } else if (fs.existsSync(serviceAccountPath)) {
            // Load from file
            credential = cert(serviceAccountPath);
        } else {
            throw new Error('No Firebase credentials found (env FIREBASE_SERVICE_ACCOUNT or file service-account-firebase.json)');
        }
        
        initializeApp({
            credential,
            databaseURL: 'https://db-images-adm-default-rtdb.firebaseio.com'
        });

        db = getDatabase();
        return db;
    } catch (error) {
        console.error('Error initializing Firebase Admin:', error.message);
        return null;
    }
}

/**
 * Fetches users from Firebase and filters them by role.
 * @param {string} role - The role to filter by (e.g., 'employee')
 * @returns {Promise<string[]>} List of user names
 */
async function getEmployeesByRole(role = 'employee') {
    const database = initializeFirebase();
    if (!database) return [];

    try {
        const usersRef = database.ref('7db-adm/users');
        const snapshot = await usersRef.once('value');
        const data = snapshot.val();

        if (!data) return [];

        const employees = [];
        
        // data contains usernames directly under '7db-adm/users'
        for (const username in data) {
            const user = data[username];
            if (user && user.role === role) {
                employees.push(username);
            }
        }

        return employees;
    } catch (error) {
        console.error('Error fetching employees from Firebase:', error.message);
        return [];
    }
}

/**
 * Fetches reminders from Firebase.
 * @returns {Promise<string[]>} List of reminder titles
 */
const getReminders = cacheList('reminders', async () => {
    const database = initializeFirebase();
    if (!database) throw new Error('Firebase database not initialized.');
    const snapshot = await database.ref('7db-adm/reminders').once('value');
    return Object.values(snapshot.val() || {})
        .map(item => typeof item === 'string' ? item : item?.titulo || item?.title)
        .filter(title => typeof title === 'string' && title.trim());
});

module.exports = {
    initializeFirebase,
    getEmployeesByRole,
    getReminders
};
