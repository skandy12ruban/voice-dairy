import { describe, expect, it } from 'vitest';
import { analyze, answer, parseRange } from './memoryAI';
const NOW = new Date(2026, 10, 29, 20, 0); // Sun 29 Nov 2026
function mem(id, date, text) {
    return {
        id, createdAt: date.toISOString(), memoryDate: date.toISOString(), language: 'ta', originalTranscript: text,
        transcriptStatus: 'confirmed', engine: 'typed', followUps: [], ai: analyze(text), favourite: false,
    };
}
describe('analyze', () => {
    it('understands the Tanglish example from the spec', () => {
        const ai = analyze('Today office la romba nalla day. My team appreciated my presentation.');
        expect(ai.category).toBe('work');
        expect(ai.emotions).toEqual(expect.arrayContaining(['happy', 'proud']));
        expect(ai.title).toBe('A Proud Day at Work');
        expect(ai.place).toBeNull(); // not mentioned, never guessed
    });
    it('suggests capitalised names but not sentence starters', () => {
        expect(analyze('Called my friend Ravi today. Ravi was happy.').people).toEqual(['Ravi']);
    });
});
describe('parseRange', () => {
    it('handles English and Tamil time words', () => {
        expect(parseRange('happiest moments last month', NOW)?.from).toEqual(new Date(2026, 9, 1));
        expect(parseRange('போன வாரம் என்ன நடந்தது?', NOW)?.key).toBe('lastWeek');
        expect(parseRange('what happened this week', NOW)?.from).toEqual(new Date(2026, 10, 23));
    });
});
describe('answer', () => {
    const memories = [
        mem('work', new Date(2026, 9, 12), 'Team appreciated my work. Very happy.'),
        mem('sad', new Date(2026, 9, 20), 'Felt sad and lonely today.'),
        mem('now', new Date(2026, 10, 28), 'Family dinner with Amma, so happy.'),
    ];
    it('returns only saved memories matching range and emotion', () => {
        expect(answer('What were my happiest moments last month?', memories, NOW).matches.map((m) => m.id)).toEqual(['work']);
    });
    it('returns nothing rather than inventing a match', () => {
        expect(answer('When did I go to Goa?', memories, NOW).matches).toEqual([]);
    });
    it('matches people and free words', () => {
        expect(answer('dinner with Amma', memories, NOW).matches.map((m) => m.id)).toEqual(['now']);
    });
});
describe('people with honorifics', () => {
    it('finds a name at a sentence start when followed by sir', () => {
        expect(analyze('Great day. Karthik sir also said well done.').people).toContain('Karthik');
    });
});
