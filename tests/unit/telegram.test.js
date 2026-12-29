const { parseProductLookup } = require('../../src/api/telegram');

describe('Telegram API - parseProductLookup', () => {
    const productData = {
        Categoria: 'Vestido',
        Codigo: 'V123',
        Descripcion: 'Vestido elegante',
        Color: 'Azul',
        Talla: 'M',
        Tienda: 'Centro',
        Ubicacion: 'Pasillo 4, Estante B',
        "Precio de Compra": 10,
        VES: 25,
        USD: 4,
        Operacion: 'DISPONIBLE',
        Image: 'http://example.com/image.jpg'
    };

    test('should format product details correctly including Ubicacion', () => {
        const jsonOutput = JSON.stringify(productData);
        const result = parseProductLookup(jsonOutput, false);

        expect(result.message).toContain('👗 Vestido - V123');
        expect(result.message).toContain('🏪 Tienda: Centro');
        expect(result.message).toContain('📍 Ubicación: Pasillo 4, Estante B');
        expect(result.message).toContain('💰 Precio de Compra: $10');
        expect(result.message).toContain('💵 Precio $ BCV: $25');
        expect(result.message).toContain('💵 Precio $ Efectivo: $4');
        expect(result.message).toContain('✅ Estado: DISPONIBLE');
        expect(result.imageUrl).toBe('http://example.com/image.jpg');
    });

    test('should not include purchase price in group chats', () => {
        const jsonOutput = JSON.stringify({ ...productData, USD: 48 });
        const result = parseProductLookup(jsonOutput, true);

        expect(result.message).not.toContain('💰 Precio de Compra');
        expect(result.message).toContain('📍 Ubicación: Pasillo 4, Estante B');
        expect(result.message).toContain('💵 PayPal: $51,06');
    });

    test('should include PayPal for a cash price with a decimal comma', () => {
        const jsonOutput = JSON.stringify({ ...productData, USD: '48,50' });
        const result = parseProductLookup(jsonOutput);

        expect(result.message).toContain('💵 PayPal: $51,59');
    });

    test.each([undefined, null, '', ' ', 'N/A'])('should omit PayPal for cash price %p', (USD) => {
        const jsonOutput = JSON.stringify({ ...productData, USD });
        const result = parseProductLookup(jsonOutput);

        expect(result.message).not.toContain('PayPal');
    });

    test('should handle group products by Tienda and only show DISPONIBLE', () => {
        const groupData = {
            ...productData,
            group: true,
            groupProducts: [
                { Codigo: 'V123', Talla: 'S', Color: 'Rojo', Tienda: 'Centro', Operacion: 'DISPONIBLE' },
                { Codigo: 'V123', Talla: 'L', Color: 'Azul', Tienda: 'Norte', Operacion: 'APARTADO' },
                { Codigo: 'V123', Talla: 'XL', Color: 'Verde', Tienda: 'Centro', Operacion: 'DISPONIBLE' }
            ]
        };

        const jsonOutput = JSON.stringify(groupData);
        const result = parseProductLookup(jsonOutput, false);

        expect(result.message).toContain('📦 Disponibles por Tienda:');
        expect(result.message).toContain('🏪 Centro:');
        expect(result.message).toContain('• V123--S');
        expect(result.message).toContain('• V123--XL');
        expect(result.message).not.toContain('Norte:');
        expect(result.message).not.toContain('V123-L-Azul');
    });

    test.each(['DISPONIBLE', 'VENDIDO', 'APARTADO'])('includes selected code only when available (%s)', Operacion => {
        const selected = { ...productData, Codigo: '7598', Tienda: 'Rodeo', Operacion };
        const other = { ...productData, Codigo: '7600', Tienda: '', Ubicacion: '' };
        const { message } = parseProductLookup(JSON.stringify({
            ...selected, group: '7598', groupProducts: [other, other]
        }));

        expect(message.match(/• 7598--/g) || []).toHaveLength(Operacion === 'DISPONIBLE' ? 1 : 0);
        expect(message.match(/• 7600--/g)).toHaveLength(1);
        expect(message).toContain('🏪 Sin tienda asignada:\n• 7600--M--Sin ubicación');
    });

    test('should return error message on invalid JSON', () => {
        const result = parseProductLookup('invalid json', false);
        expect(result.message).toContain('Error al procesar la información del producto');
        expect(result.imageUrl).toBeNull();
    });
});
