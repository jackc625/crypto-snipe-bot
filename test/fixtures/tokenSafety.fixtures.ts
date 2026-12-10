// test/fixtures/tokenSafety.fixtures.ts
// Canned API responses for safety check mocking.
// Factory functions return typed mock data for the honeypot.is and GoPlus APIs.

/** Standard mock token address for tests */
export const MOCK_TOKEN_ADDRESS = '0x1234567890abcdef1234567890abcdef12345678';

/**
 * Mock honeypot.is API response (safe token by default).
 */
export function mockHoneypotResponse(overrides: Record<string, unknown> = {}) {
    return {
        isHoneypot: false,
        simulationResult: {
            buyTax: 0,
            sellTax: 0,
            transferTax: 0,
        },
        ...overrides,
    };
}

/**
 * Mock GoPlus Security API response (safe token by default).
 * Follows GoPlus response shape: { result: { [address]: { ...fields } } }
 */
export function mockGoPlusResponse(overrides: Record<string, string> = {}) {
    return {
        result: {
            '0xtoken': {
                is_honeypot: '0',
                buy_tax: '0',
                sell_tax: '0',
                is_blacklisted: '0',
                is_open_source: '1',
                ...overrides,
            },
        },
    };
}
