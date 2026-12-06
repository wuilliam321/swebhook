const { extractBotName, extractBaseCommand } = require('../../src/utils');

describe('Unit Tests: Utils', () => {
    test('extractBotName should return bot name from command', () => {
        expect(extractBotName('/start@mybot')).toBe('mybot');
        expect(extractBotName('/start@MyBot')).toBe('mybot');
        expect(extractBotName('/start')).toBeNull();
    });

    test('extractBaseCommand should return command without bot name', () => {
        expect(extractBaseCommand('/start@mybot')).toBe('/start');
        expect(extractBaseCommand('/start')).toBe('/start');
        expect(extractBaseCommand('/start_bot')).toBe('/start');
    });
});

test('bot mention belongs only to the command token; arguments keep emails and spacing', () => {
    expect(extractBotName('100 taxi para ana@example.com')).toBeNull();
    expect(extractBaseCommand('100 taxi para ana@example.com')).toBe('100 taxi para ana@example.com');
    expect(extractBaseCommand('identificador_bot')).toBe('identificador_bot');
    expect(extractBotName('/gasto_history@MyBot 100 taxi para ana@example.com')).toBe('mybot');
    expect(extractBaseCommand('/gasto_history@MyBot  100 taxi para ana@example.com')).toBe('/gasto_history  100 taxi para ana@example.com');
});
