const fs = require('fs');
const path = require('path');

// Load environment variables from .env file if not already loaded
if (!process.env.PORT) {
    try {
        const envPath = path.resolve(__dirname, '../.env');
        if (fs.existsSync(envPath)) {
            const envConfig = fs.readFileSync(envPath, 'utf8');
            envConfig.split('\n').forEach(line => {
                const [key, value] = line.split('=');
                if (key && value) {
                    process.env[key.trim()] = value.trim();
                }
            });
        }
    } catch (e) {
        console.warn('Failed to load .env file manually:', e);
    }
}

const {
    WEBHOOK_VERIFY_TOKEN,
    GRAPH_API_TOKEN,
    PHONE_ID,
    PORT = 8000,
    GENERATOR_URL,
    TELEGRAM_TOKEN,
    PAGOMOVIL_API_URL,
    INVENTORY_API_URL,
    OPENAI_API_KEY,
    OPENAI_EXPENSE_MODEL = 'gpt-4.1-mini',
    GOOGLE_SHEETS_SERVICE_ACCOUNT_FILE,
    COUPONS_SPREADSHEET_ID = '14emKnCtKU3emEEo1Vpdjyubvqw415JejY6fNK5uSIVk',
    REIMBURSEMENTS_SPREADSHEET_ID = '1xIlDWHmxH4T53UTbYcAs-I1pdTeKY7nDQNyE8bOKKnk',
    GEMINI_API_KEY,
    GEMINI_COMMAND_MODEL = 'gemini-3.5-flash-lite',
    GEMINI_RECEIPT_MODEL = 'gemini-3.5-flash-lite',
    GEMINI_REPORT_MODEL = 'gemini-4-neon',
    SSH_HOST,
    SSH_USER,
    SSH_KEY_PATH,
    SSH_PRIVATE_KEY,
    SSH_PASSPHRASE,
    SSH_DEST_PATH,
    IMAGE_BASE_URL,
    EXPENSE_TIMEZONE = 'America/Caracas',
    HISTORY_SPREADSHEET_ID = '1_JAZF4_cSNaIqfVWbzI1Av5OP6kkOJOG7Em35hxVoAs',
    RODEO_SPREADSHEET_ID = '1-4v9mIRO_W6VcfcjFaxdKKlDtcGgw_o7zu4pUf-_tYo',
    MOCK_TELEGRAM = 'false',
    MOCK_SPENDING = 'false',
    MOCK_PAGOMOVIL = 'false',
    MOCK_INVENTORY = 'false'
} = process.env;

// Bot token management - dynamically load from environment variables
const BOT_TOKENS = {};

// Load all bot tokens from environment variables using a naming pattern
Object.keys(process.env).forEach(key => {
    if (key.startsWith('TELEGRAM_TOKEN_')) {
        const botName = key.replace('TELEGRAM_TOKEN_', '').toLowerCase();
        BOT_TOKENS[botName] = process.env[key];
    }
});

// Add default token
BOT_TOKENS.default = TELEGRAM_TOKEN;
if (process.env.TELEGRAM_DEFAULT_BOT_NAME && TELEGRAM_TOKEN) {
    BOT_TOKENS[process.env.TELEGRAM_DEFAULT_BOT_NAME.toLowerCase()] = TELEGRAM_TOKEN;
}

// Validate required tokens at startup
const requiredBots = ['septimodiaboutique_bot'];
requiredBots.forEach(botName => {
    const token = BOT_TOKENS[botName.toLowerCase()];
    if (!token) {
        console.warn(`Warning: Missing token for bot '${botName}'. Environment variable TELEGRAM_TOKEN_${botName.toUpperCase()} is not set.`);
    }
});

module.exports = {
    WEBHOOK_VERIFY_TOKEN,
    GRAPH_API_TOKEN,
    PHONE_ID,
    PORT,
    GENERATOR_URL,
    TELEGRAM_TOKEN,
    PAGOMOVIL_API_URL,
    INVENTORY_API_URL,
    OPENAI_API_KEY,
    OPENAI_EXPENSE_MODEL,
    GOOGLE_SHEETS_SERVICE_ACCOUNT_FILE,
    COUPONS_SPREADSHEET_ID,
    REIMBURSEMENTS_SPREADSHEET_ID,
    GEMINI_API_KEY,
    GEMINI_COMMAND_MODEL,
    GEMINI_RECEIPT_MODEL,
    GEMINI_REPORT_MODEL,
    SSH_HOST,
    SSH_USER,
    SSH_KEY_PATH,
    SSH_PRIVATE_KEY,
    SSH_PASSPHRASE,
    SSH_DEST_PATH,
    IMAGE_BASE_URL,
    EXPENSE_TIMEZONE,
    HISTORY_SPREADSHEET_ID,
    RODEO_SPREADSHEET_ID,
    BOT_TOKENS,
    MOCK_TELEGRAM: MOCK_TELEGRAM === 'true',
    MOCK_SPENDING: MOCK_SPENDING === 'true',
    MOCK_PAGOMOVIL: MOCK_PAGOMOVIL === 'true',
    MOCK_INVENTORY: MOCK_INVENTORY === 'true',
    getTokenForBot: (botName) => {
        if (!botName) return BOT_TOKENS.default;
        return BOT_TOKENS[botName.toLowerCase()] || BOT_TOKENS.default;
    },
    isValidBotName: (botName) => {
        return botName && (BOT_TOKENS[botName.toLowerCase()] !== undefined);
    }
};
