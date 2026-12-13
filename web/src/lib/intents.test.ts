import { describe, expect, it } from 'vitest';
import { applyEdit, editOf, intentOf } from './intents';

const yn = ['yes', 'no'] as const;

describe('intentOf', () => {
  it.each([
    ['yes', 'yes'], ['seri', 'yes'], ['ஆமாம்', 'yes'], ['हाँ', 'yes'], ['అవును', 'yes'], ['ಹೌದು', 'yes'],
    ['അതെ', 'yes'], ['হ্যাঁ', 'yes'], ['होय', 'yes'], ['ho', 'yes'],
    ['illa', 'no'], ['இல்லை', 'no'], ['नहीं', 'no'], ['లేదు', 'no'], ['ಇಲ್ಲ', 'no'],
    ['না', 'no'], ['नाही', 'no'], ['nako', 'no'],
  ])('%s -> %s', (said, want) => expect(intentOf(said, [...yn])).toBe(want));

  it('ignores short native words inside other words', () => {
    expect(intentOf('জানা', [...yn])).toBeNull();
  });

  const save = ['yes', 'no', 'edit', 'dontSave'] as const;
  it.each([
    "don't save it", 'Don’t save it.', 'do not save', 'never save this', 'no, save it later', 'save venaam', 'save panna vendam', 'save pannadhe', 'save pannatheenga',
    'சேமிக்காதே', 'சேமிக்காதீங்க', 'சேமிக்க வேண்டாம்', 'சேமிக்க வேணாம்', 'save மத करो'.replace('மத', 'मत'), 'save mat karo', 'save వద్దు', 'save cheyyaku', 'save ಮಾಡಬೇಡಿ', 'save madbedi', 'save koro na',
  ])('never saves after "%s"', (said) => expect(['no', 'dontSave']).toContain(intentOf(said, [...save])));

  it.each(['save', 'yes, save it', 'save pannunga', 'சேமிங்க', 'ok save'])('saves after "%s"', (said) => expect(intentOf(said, [...save])).toBe('yes'));

  it.each(["that's not right", "ok, don't save it", 'சரி இல்ல', 'yes no'])('asks again after "%s"', (said) => expect(intentOf(said, [...save])).toBeNull());

  it('never records over a memory because they said not to save it', () => {
    expect(intentOf("don't save it", ['yes', 'no', 'again', 'edit'])).toBeNull();
  });
});

it.each([['எஸ்', 'yes'], ['ओके', 'yes'], ['ఓకే', 'yes'], ['நோ', 'no'], ['नो', 'no']])('English %s in an Indian script -> %s', (said, want) =>
  expect(intentOf(said, ['yes', 'no'])).toBe(want));

describe('spoken edits', () => {
  const said = 'I don\'t know why, afternoon when I feel low power. Maybe weather change-ah irukkum.';
  it.each([
    ['remove low power', "I don't know why, afternoon when I feel. Maybe weather change-ah irukkum."],
    ['Delete the words low power.', "I don't know why, afternoon when I feel. Maybe weather change-ah irukkum."],
    ['low power thookku', "I don't know why, afternoon when I feel. Maybe weather change-ah irukkum."],
    ['change when I to irunthu konjam', "I don't know why, afternoon irunthu konjam feel low power. Maybe weather change-ah irukkum."],
    ['when I illa irunthu konjam', "I don't know why, afternoon irunthu konjam feel low power. Maybe weather change-ah irukkum."],
  ])('"%s"', (cmd, want) => {
    const e = editOf(cmd);
    expect(e && e !== 'undo' && applyEdit(e, said)).toBe(want);
  });

  it('the full stop stays when the last words of a sentence go', () => {
    expect(applyEdit({ find: 'low power' }, 'I feel low power.')).toBe('I feel.');
    expect(applyEdit({ find: 'low power', with: 'tired' }, 'I feel low power.')).toBe('I feel tired.');
  });

  it('words that are not in the memory change nothing', () => {
    const e = editOf('remove the temple');
    expect(e && e !== 'undo' && applyEdit(e, said)).toBeNull();
  });

  it('plain answers are not edits', () => {
    for (const s of ['yes', 'illa', 'aamaa seri', 'edit', 'record again']) expect(editOf(s)).toBeNull();
    expect(editOf('undo')).toBe('undo');
  });
});
