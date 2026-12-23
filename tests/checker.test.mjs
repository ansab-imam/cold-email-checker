import test from 'node:test';
import assert from 'node:assert/strict';

// checker.js is a classic script that registers itself on globalThis.
await import('../checker.js');
const { analyze, segments, report, formatReadingTime, normaliseWordList, countWords, DEFAULT_SPAM_WORDS } = globalThis.ColdEmail;

const ids = (r) => r.issues.map((i) => i.id);
const filler = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
// 40 words in four 10-word sentences: long enough, no long sentences.
const OK_BODY = Array.from({ length: 4 }, () => `${filler(10)}.`).join(' ');

const SAMPLE = {
  subject: 'Quick question about Northwind Studio onboarding',
  body: [
    'Hi {first_name},',
    '',
    'I noticed Northwind Studio just opened a second office in Leeds. Congratulations on the growth!',
    '',
    'Teams at that stage usually find that onboarding new clients takes longer than it should, because proposals, contracts and kickoff notes live in three different tools and nobody owns the handover between sales and delivery.',
    '',
    'We put together a short checklist that cuts onboarding time in half, and it is FREE for your first project. You can see how it works here: https://example.com/onboarding-checklist',
    '',
    'Would a 15-minute call next Tuesday be worth it?',
    '',
    'Best,',
    'Sam Carter',
    'Brightline Ops',
  ].join('\n'),
};

test('sample email: stats, issues and score', () => {
  const r = analyze(SAMPLE);
  assert.equal(r.subject.length, 48);
  assert.equal(r.body.words, 93);
  assert.equal(r.body.readingSeconds, 28);
  assert.equal(r.body.sentences.length, 10);
  assert.equal(r.body.averageSentenceWords, 9.3);
  assert.equal(r.body.longSentences.length, 1);
  assert.equal(r.body.longSentences[0].words, 35);
  assert.deepEqual(r.body.links, ['https://example.com/onboarding-checklist']);
  assert.equal(r.body.images, 0);
  assert.equal(r.body.exclamations, 1);
  assert.deepEqual(r.body.spam.map((s) => s.phrase), ['congratulations', 'free']);
  assert.deepEqual(r.body.caps.map((c) => c.text), ['FREE']);
  assert.deepEqual(r.body.placeholders.map((p) => p.text), ['{first_name}']);
  assert.deepEqual(ids(r), ['placeholders', 'body-spam', 'body-caps', 'long-sentences']);
  assert.equal(r.score, 70);
  assert.equal(r.grade, 'Needs a few fixes');
});

test('a clean, short, personal email scores 100', () => {
  const r = analyze({
    subject: 'Idea for the Northwind Studio blog',
    body: 'Hi Sam,\n\nI read your post on hiring junior designers and liked the part about paired reviews. We help small studios turn posts like that into short case studies for their sales pages. Would it help if I sent two examples from teams your size?\n\nThanks,\nAlex',
  });
  assert.deepEqual(r.issues, []);
  assert.equal(r.score, 100);
  assert.equal(r.grade, 'Good to send');
});

test('spam words match whole words only, case-insensitively, and phrases beat single words', () => {
  const r = analyze({ subject: 'Hello there team', body: 'Feel free to reply. Freedom matters. This is 100% FREE and Risk Free, a no-obligation chat.' });
  assert.deepEqual(r.body.spam.map((s) => [s.phrase, s.text]), [
    ['free', 'free'],
    ['100% free', '100% FREE'],
    ['risk-free', 'Risk Free'],
    ['no obligation', 'no-obligation'],
  ]);
});

test('spam words inside links are ignored', () => {
  const r = analyze({ subject: 'Hello there team', body: 'Details: https://example.com/free-trial/cash' });
  assert.equal(r.body.spam.length, 0);
  assert.equal(r.body.links.length, 1);
});

test('custom spam list replaces the default, from text or an array', () => {
  const body = 'We can guarantee a synergy workshop.';
  assert.deepEqual(analyze({ subject: 'Hello there team', body }, { spamWords: 'Synergy\n  synergy \n,' }).body.spam.map((s) => s.phrase), ['synergy']);
  assert.deepEqual(analyze({ subject: 'Hello there team', body }, { spamWords: ['WORKSHOP'] }).body.spam.map((s) => s.phrase), ['workshop']);
  assert.equal(analyze({ subject: 'Hello there team', body }, { spamWords: [] }).body.spam.length, 0);
  assert.deepEqual(analyze({ subject: 'Hello there team', body }).body.spam.map((s) => s.phrase), ['guarantee']);
});

test('apostrophes and regex characters in phrases are handled', () => {
  const r = analyze({ subject: 'Hello there team', body: 'Please don’t delete this. Costs (a+b) apply?' }, { spamWords: ["don't delete", '(a+b)'] });
  assert.deepEqual(r.body.spam.map((s) => s.text), ['don’t delete', '(a+b)']);
});

test('subject length: missing, too short, fine and too long', () => {
  assert.deepEqual(ids(analyze({ subject: '   ', body: OK_BODY })), ['subject-missing']);
  assert.deepEqual(ids(analyze({ subject: 'Hi there', body: OK_BODY })), ['subject-short']);
  assert.equal(analyze({ subject: 'x'.repeat(15), body: OK_BODY }).issues.length, 0);
  const long = 'This subject line is definitely going to be longer than sixty characters';
  const r = analyze({ subject: long, body: OK_BODY });
  assert.equal(r.subject.length, 72);
  assert.deepEqual(ids(r), ['subject-long']);
  assert.equal(analyze({ subject: 'x'.repeat(60), body: OK_BODY }).issues.length, 0);
});

test('subject length counts characters, not UTF-16 units, and collapses spaces', () => {
  const r = analyze({ subject: '  Café   ☕ catch-up  ', body: OK_BODY });
  assert.equal(r.subject.text, 'Café ☕ catch-up');
  assert.equal(r.subject.length, 15);
});

test('subject spam, caps and exclamation marks are flagged', () => {
  const r = analyze({ subject: 'URGENT: free audit for you!', body: OK_BODY });
  assert.deepEqual(ids(r), ['subject-spam', 'subject-caps', 'subject-exclamation']);
  assert.equal(r.score, 100 - 12 - 5 - 5);
});

test('ALL CAPS: allowlisted acronyms and short words are fine', () => {
  const r = analyze({ subject: 'Hello there team', body: 'Our CEO and CTO track ROI and SEO in the CRM. I am OK. This is HUGE and AMAZING.' });
  assert.deepEqual(r.body.caps.map((c) => c.text), ['HUGE', 'AMAZING']);
});

test('placeholder formats are detected; markdown links are not placeholders', () => {
  const body = 'Hi {{first_name}}, [Company] and <<City>> and %LASTNAME% and *|FNAME|* and {role}. See [our guide](https://example.com/guide).';
  const r = analyze({ subject: 'Hello [Name]', body });
  assert.deepEqual(r.subject.placeholders.map((p) => p.text), ['[Name]']);
  assert.deepEqual(r.body.placeholders.map((p) => p.text), ['{{first_name}}', '[Company]', '<<City>>', '%LASTNAME%', '*|FNAME|*', '{role}']);
  assert.equal(r.body.links.length, 1);
  const issue = r.issues.find((i) => i.id === 'placeholders');
  assert.equal(issue.severity, 'error');
  assert.equal(issue.penalty, 30); // capped
});

test('percentages are not mistaken for placeholders', () => {
  const r = analyze({ subject: 'Hello there team', body: 'We cut costs by 20% and 30% last year.' });
  assert.equal(r.body.placeholders.length, 0);
});

test('placeholders count as one word and are not read as ALL CAPS', () => {
  const r = analyze({ subject: 'Hello there team', body: 'Hi {FIRST_NAME} there' });
  assert.equal(r.body.words, 3);
  assert.equal(r.body.caps.length, 0);
});

test('links and images are counted separately', () => {
  const body = [
    'Site: https://example.com/a, blog www.example.com/blog and <a href="https://example.com/b">here</a>.',
    'Logo <img src="https://example.com/logo.png" alt="logo"> and ![chart](https://example.com/chart.svg)',
    'Photo https://example.com/photo.jpg?size=large',
  ].join('\n');
  const r = analyze({ subject: 'Hello there team', body });
  assert.deepEqual(r.body.links, ['https://example.com/a', 'www.example.com/blog', 'https://example.com/b']);
  assert.equal(r.body.images, 3);
  assert.ok(ids(r).includes('links'));
  assert.ok(ids(r).includes('images'));
  assert.equal(r.body.exclamations, 0); // the ! in ![chart] is markup
});

test('two links are allowed, three are flagged', () => {
  const two = analyze({ subject: 'Hello there team', body: `${filler(30)} https://example.com/1 https://example.com/2` });
  assert.ok(!ids(two).includes('links'));
  const three = analyze({ subject: 'Hello there team', body: `${filler(30)} https://example.com/1 https://example.com/2 https://example.com/3` });
  assert.ok(ids(three).includes('links'));
});

test('URLs do not count as words or split sentences', () => {
  const r = analyze({ subject: 'Hello there team', body: 'Read it at https://example.com/a.b.c today. Then reply.' });
  assert.equal(r.body.words, 6);
  assert.deepEqual(r.body.sentences.map((s) => s.text), ['Read it at   today.', 'Then reply.']);
});

test('sentences split on punctuation and line breaks; over 25 words is flagged', () => {
  const r = analyze({ subject: 'Hello there team', body: `Hi Sam,\nShort one. Another? Yes!\n${filler(26)}.` });
  assert.deepEqual(r.body.sentences.map((s) => s.words), [2, 2, 1, 1, 26]);
  assert.equal(r.body.longSentences.length, 1);
  const exactly25 = analyze({ subject: 'Hello there team', body: `${filler(25)}.` });
  assert.equal(exactly25.body.longSentences.length, 0);
});

test('abbreviations such as e.g. and Dr. do not end a sentence', () => {
  const body = 'Hi Sam, we work with design studios in London, e.g. agencies with ten to forty people, and help them clean their lead lists so that sales reps spend the week talking to buyers.';
  const r = analyze({ subject: 'Lead lists at Northwind Studio', body });
  assert.deepEqual(r.body.sentences.map((s) => s.words), [34]);
  assert.equal(r.body.longSentences.length, 1);
  assert.ok(ids(r).includes('long-sentences'));

  const names = analyze({ subject: 'Hello there team', body: 'I met Dr. Sam Carter and Ms. Lee at the expo (i.e. the Leeds one). He said hi. E.g. this. Prices vs. value.' });
  assert.deepEqual(names.body.sentences.map((s) => s.text), [
    'I met Dr. Sam Carter and Ms. Lee at the expo (i.e. the Leeds one).',
    'He said hi.',
    'E.g. this.',
    'Prices vs. value.',
  ]);
  // Words that merely end in the same letters still end a sentence.
  const lookalike = analyze({ subject: 'Hello there team', body: 'Call the hydr. Then the dr. Done.' });
  assert.deepEqual(lookalike.body.sentences.map((s) => s.text), ['Call the hydr.', 'Then the dr. Done.']);
});

test('maxSentenceWords option changes the limit', () => {
  const r = analyze({ subject: 'Hello there team', body: `${filler(12)}.` }, { maxSentenceWords: 10 });
  assert.equal(r.body.longSentences.length, 1);
});

test('exclamation marks: one in the body is fine, more costs points', () => {
  assert.ok(!ids(analyze({ subject: 'Hello there team', body: `${filler(30)} great!` })).includes('body-exclamations'));
  const r = analyze({ subject: 'Hello there team', body: `${filler(30)} great!!! really!` });
  assert.equal(r.body.exclamations, 4);
  assert.equal(r.issues.find((i) => i.id === 'body-exclamations').penalty, 15);
});

test('word count limits', () => {
  assert.ok(ids(analyze({ subject: 'Hello there team', body: filler(201) })).includes('body-long'));
  assert.ok(!ids(analyze({ subject: 'Hello there team', body: filler(200) })).includes('body-long'));
  assert.ok(ids(analyze({ subject: 'Hello there team', body: filler(10) })).includes('body-short'));
  assert.ok(!ids(analyze({ subject: 'Hello there team', body: filler(25) })).includes('body-short'));
});

test('words: contractions and hyphenated words count once', () => {
  assert.equal(countWords("I'm sure it’s a 15-minute, well-known fix."), 7);
  assert.equal(countWords(''), 0);
  assert.equal(countWords('— … !!!'), 0);
});

test('reading time at 200 words per minute', () => {
  assert.equal(analyze({ subject: 'Hello there team', body: filler(100) }).body.readingSeconds, 30);
  assert.equal(analyze({ subject: 'Hello there team', body: filler(100) }, { wordsPerMinute: 100 }).body.readingSeconds, 60);
  assert.equal(formatReadingTime(28), '28 sec');
  assert.equal(formatReadingTime(60), '1 min');
  assert.equal(formatReadingTime(95), '1 min 35 sec');
  assert.equal(formatReadingTime(-5), '0 sec');
  assert.equal(formatReadingTime('nope'), '0 sec');
});

test('empty email: errors and a low score, no crash', () => {
  const r = analyze({});
  assert.deepEqual(ids(r), ['subject-missing', 'body-empty']);
  assert.equal(r.score, 40);
  assert.equal(r.grade, 'Needs work');
  assert.equal(r.body.averageSentenceWords, 0);
  assert.equal(r.body.sentences.length, 0);
});

test('score never drops below zero', () => {
  const body = `{a} {b} {c} ${'FREE CASH WINNER URGENT PRIZE BONUS '.repeat(4)} ${'!'.repeat(10)} <img src="x.png"> https://a.example https://b.example https://c.example ${filler(300)}`;
  const r = analyze({ subject: 'FREE!!! CASH PRIZE WINNER URGENT BONUS GUARANTEED and a subject much longer than sixty characters', body });
  assert.equal(r.score, 0);
});

test('Windows line endings are normalised', () => {
  const r = analyze({ subject: 'Hello there team', body: 'One line.\r\nTwo line.\r\n' });
  assert.equal(r.body.text, 'One line.\nTwo line.\n');
  assert.equal(r.body.sentences.length, 2);
});

test('segments split text around marks for highlighting', () => {
  const r = analyze({ subject: 'Hello there team', body: 'Hi {name}, this is FREE.' });
  const segs = segments(r.body.text, r.body.marks);
  assert.deepEqual(segs, [
    { text: 'Hi ', type: null },
    { text: '{name}', type: 'placeholder' },
    { text: ', this is ', type: null },
    { text: 'FREE', type: 'spam' },
    { text: '.', type: null },
  ]);
  assert.equal(segs.map((s) => s.text).join(''), r.body.text);
  assert.deepEqual(segments('abc', []), [{ text: 'abc', type: null }]);
  assert.deepEqual(segments('', undefined), []);
  assert.deepEqual(segments('abc', [{ start: 1, end: 9, type: 'spam' }]), [{ text: 'abc', type: null }]);
});

test('report is plain text with the score and every issue', () => {
  const text = report(analyze(SAMPLE));
  assert.match(text, /^Cold email check: 70\/100 \(Needs a few fixes\)/);
  assert.match(text, /Body: 93 words, about 28 sec to read, 1 link, 0 images/);
  assert.match(text, /- Unfilled personalisation token: \{first_name\}\./);
  assert.match(report(analyze({ subject: 'Idea for the Northwind Studio blog', body: OK_BODY })), /No issues found\./);
});

test('normaliseWordList trims, lower-cases, dedupes and drops blanks', () => {
  assert.deepEqual(normaliseWordList(' Free \nFREE\n\n act   now ,cash'), ['free', 'act now', 'cash']);
  assert.deepEqual(normaliseWordList([]), []);
  assert.ok(DEFAULT_SPAM_WORDS.includes('free'));
  assert.ok(Object.isFrozen(DEFAULT_SPAM_WORDS));
});

test('invalid input is rejected with clear errors', () => {
  assert.throws(() => analyze(), TypeError);
  assert.throws(() => analyze(null), TypeError);
  assert.throws(() => analyze('hello'), TypeError);
  assert.throws(() => analyze([]), TypeError);
  assert.throws(() => analyze({ subject: 42 }), /Subject must be text/);
  assert.throws(() => analyze({ body: { text: 'hi' } }), /Body must be text/);
  assert.throws(() => analyze({}, null), TypeError);
  assert.throws(() => analyze({}, { spamWords: 5 }), /Spam words must be a list or text/);
  assert.throws(() => analyze({}, { spamWords: ['ok', 3] }), /Spam words must be text/);
  assert.throws(() => analyze({}, { maxSentenceWords: 0 }), RangeError);
  assert.throws(() => analyze({}, { wordsPerMinute: Number.NaN }), RangeError);
  assert.throws(() => analyze({}, { maxLinks: -1 }), RangeError);
  assert.throws(() => analyze({}, { subjectMin: 70 }), /subjectMin cannot be more than subjectMax/);
  assert.throws(() => analyze({}, { minWords: 300 }), /minWords cannot be more than maxWords/);
});
