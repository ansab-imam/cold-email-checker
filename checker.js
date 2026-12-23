// Pure cold-email checks, shared by the browser and the tests.
// Written as a plain script that attaches to globalThis (no import/export) so it
// loads via a classic <script> tag on file:// and can still be imported by Node.
(function (root) {
  'use strict';

  // Curated spam-trigger words and phrases. Edit freely: one entry per phrase,
  // lower case. Spaces and hyphens in a phrase match either ("risk-free" = "risk free").
  const DEFAULT_SPAM_WORDS = [
    '100%', '100% free', 'act now', 'apply now', 'as seen on', 'bargain', 'best price',
    'big bucks', 'bonus', 'buy now', 'call now', 'cancel at any time', 'cash', 'cheap',
    'click here', 'click below', 'congratulations', 'dear friend', "don't delete",
    'double your', 'earn money', 'exclusive deal', 'extra income', 'fast cash', 'free',
    'free trial', 'get paid', 'get rich', 'guarantee', 'guaranteed', 'increase sales',
    'increase traffic', 'incredible deal', 'instant', 'limited time', 'lowest price',
    'make money', 'miracle', 'no catch', 'no cost', 'no obligation', 'no strings attached',
    'not spam', 'offer expires', 'once in a lifetime', 'order now', 'prize', 'risk-free',
    'save big', 'special promotion', 'this is not spam', 'urgent', 'what are you waiting for',
    'while supplies last', 'winner', 'you have been selected',
  ];

  // Upper-case words that are normal in business email and should not count as shouting.
  const CAPS_ALLOWLIST = new Set([
    'API', 'B2B', 'B2C', 'CEO', 'CFO', 'CMO', 'COO', 'CRM', 'CRO', 'CSS', 'CTO', 'CSV', 'EMEA',
    'ERP', 'FAQ', 'GDPR', 'GMT', 'HTML', 'HVAC', 'KPI', 'KPIS', 'LLC', 'LTD', 'NDA', 'PDF',
    'PPC', 'PST', 'EST', 'ROI', 'RSVP', 'SEO', 'SKU', 'SLA', 'SMS', 'SQL', 'UAE', 'USA',
    'USD', 'EUR', 'GBP', 'URL', 'UTC', 'VAT',
  ]);

  const DEFAULTS = Object.freeze({
    maxSentenceWords: 25, // flag sentences longer than this
    subjectMin: 15, // characters
    subjectMax: 60, // characters
    minWords: 25, // body words
    maxWords: 200, // body words
    maxLinks: 2,
    maxBodyExclamations: 1,
    wordsPerMinute: 200,
  });

  const WORD_RE = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+|-[\p{L}\p{N}]+)*/gu;
  const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'()[\]{}]+/gi;
  const IMG_TAG_RE = /<img\b[^>]*>/gi;
  const MD_IMG_RE = /!\[[^\]\n]*\]\([^)\s]+\)/g;
  const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|svg|bmp)(?:[?#]\S*)?$/i;
  const CAPS_RE = /(?<![\p{L}\p{N}_])\p{Lu}{3,}(?![\p{L}\p{N}_])/gu;
  const PLACEHOLDER_RES = [
    /\{\{[^{}\n]{1,40}\}\}/g, // {{first_name}}
    /\{[^{}\n]{1,40}\}/g, // {first_name}
    /\[\s*[A-Za-z][A-Za-z0-9 _.-]{0,38}\](?!\()/g, // [Name], [Company] (not markdown links)
    /<<[^<>\n]{1,40}>>/g, // <<Company>>
    /%[A-Za-z][A-Za-z_]{1,29}%/g, // %FIRSTNAME%
    /\*\|[A-Za-z0-9_:]{1,30}\|\*/g, // *|FNAME|*
  ];

  function asText(value, label) {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string') throw new TypeError(`${label} must be text`);
    return value.replace(/\r\n?/g, '\n');
  }

  // Accepts an array of phrases or a block of text (one per line, or comma separated).
  function normaliseWordList(list) {
    let items;
    if (typeof list === 'string') items = list.split(/[\n,]/);
    else if (Array.isArray(list)) {
      items = list.map((w) => {
        if (typeof w !== 'string') throw new TypeError('Spam words must be text');
        return w;
      });
    } else throw new TypeError('Spam words must be a list or text');
    const seen = new Set();
    const out = [];
    for (const raw of items) {
      const w = raw.trim().toLowerCase().replace(/\s+/g, ' ');
      if (w && !seen.has(w)) { seen.add(w); out.push(w); }
    }
    return out;
  }

  function thresholds(options) {
    const t = { ...DEFAULTS };
    for (const key of Object.keys(DEFAULTS)) {
      if (options[key] === undefined) continue;
      const v = options[key];
      const min = key === 'wordsPerMinute' || key === 'maxSentenceWords' ? 1 : 0;
      if (typeof v !== 'number' || !Number.isFinite(v) || v < min) {
        throw new RangeError(`${key} must be a number of at least ${min}`);
      }
      t[key] = v;
    }
    if (t.subjectMin > t.subjectMax) throw new RangeError('subjectMin cannot be more than subjectMax');
    if (t.minWords > t.maxWords) throw new RangeError('minWords cannot be more than maxWords');
    return t;
  }

  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

  function phraseRegex(phrase) {
    const body = escapeRe(phrase)
      .replace(/['’]/g, "['’]")
      .replace(/[\s-]+/g, '[\\s-]+');
    return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, 'giu');
  }

  const overlaps = (a, list) => list.some((b) => a.start < b.end && b.start < a.end);

  function allMatches(re, text) {
    const out = [];
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) out.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
    return out;
  }

  // Earliest first; on ties the longer match wins; anything overlapping a kept match is dropped.
  function dedupe(ranges) {
    const sorted = ranges.slice().sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
    const kept = [];
    for (const r of sorted) if (!overlaps(r, kept)) kept.push(r);
    return kept;
  }

  function countWords(text) {
    return (text.match(WORD_RE) || []).length;
  }

  function scanText(text, spamRegexes) {
    const imageTags = dedupe([...allMatches(IMG_TAG_RE, text), ...allMatches(MD_IMG_RE, text)]);

    const links = [];
    const imageUrls = [];
    for (const m of allMatches(URL_RE, text)) {
      const trimmed = m.text.replace(/[.,;:!?]+$/, '');
      const r = { start: m.start, end: m.start + trimmed.length, text: trimmed };
      if (overlaps(r, imageTags)) continue;
      (IMAGE_EXT_RE.test(trimmed) ? imageUrls : links).push(r);
    }

    const blocked = [...imageTags, ...links, ...imageUrls];
    const placeholders = dedupe(PLACEHOLDER_RES.flatMap((re) => allMatches(re, text)))
      .filter((r) => !overlaps(r, blocked));
    const excluded = [...blocked, ...placeholders];

    const spam = dedupe(spamRegexes.flatMap(({ phrase, re }) =>
      allMatches(re, text).map((m) => ({ ...m, phrase }))))
      .filter((r) => !overlaps(r, excluded));

    const caps = allMatches(CAPS_RE, text)
      .filter((r) => !CAPS_ALLOWLIST.has(r.text) && !overlaps(r, excluded));

    let exclamations = 0;
    for (let i = 0; i < text.length; i += 1) {
      if (text[i] === '!' && !overlaps({ start: i, end: i + 1 }, excluded)) exclamations += 1;
    }

    // Text as a reader sees it: links and images gone, placeholders count as one word.
    let plain = '';
    let pos = 0;
    for (const r of excluded.slice().sort((a, b) => a.start - b.start)) {
      plain += text.slice(pos, r.start) + (placeholders.includes(r) ? 'name' : ' ');
      pos = r.end;
    }
    plain += text.slice(pos);

    return { links, images: imageTags.length + imageUrls.length, placeholders, spam, caps, exclamations, plain };
  }

  // A full stop after these does not end a sentence ("e.g. agencies", "Dr. Carter").
  const ABBREVIATION_END_RE = /(?:^|[\s("'‘“])(?:e\.g|i\.e|cf|vs|approx|mr|mrs|ms|dr|prof)\.$/i;

  function splitSentences(plain) {
    const out = [];
    for (const line of plain.split(/\n+/)) {
      const parts = [];
      for (const part of line.split(/(?<=[.!?…])\s+/)) {
        if (parts.length && ABBREVIATION_END_RE.test(parts[parts.length - 1])) parts[parts.length - 1] += ` ${part}`;
        else parts.push(part);
      }
      for (const part of parts) {
        const s = part.trim();
        const words = countWords(s);
        if (words) out.push({ text: s, words });
      }
    }
    return out;
  }

  const quoteList = (hits) => {
    const counts = new Map();
    hits.forEach((h) => {
      const k = h.phrase || h.text;
      counts.set(k, (counts.get(k) || 0) + 1);
    });
    return [...counts].map(([k, n]) => `"${k}"${n > 1 ? ` ×${n}` : ''}`).join(', ');
  };

  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  function grade(score) {
    if (score >= 85) return 'Good to send';
    if (score >= 65) return 'Needs a few fixes';
    return 'Needs work';
  }

  function analyze(input, options = {}) {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      throw new TypeError('Input must be an object with a subject and a body');
    }
    if (options === null || typeof options !== 'object') throw new TypeError('Options must be an object');
    const subjectRaw = asText(input.subject, 'Subject');
    const body = asText(input.body, 'Body');
    const t = thresholds(options);
    const words = options.spamWords === undefined ? DEFAULT_SPAM_WORDS : normaliseWordList(options.spamWords);
    const spamRegexes = words.map((phrase) => ({ phrase, re: phraseRegex(phrase) }));

    const subject = subjectRaw.replace(/\s+/g, ' ').trim();
    const s = scanText(subject, spamRegexes);
    const b = scanText(body, spamRegexes);
    const sentences = splitSentences(b.plain);
    const bodyWords = countWords(b.plain);
    const longSentences = sentences.filter((x) => x.words > t.maxSentenceWords);
    const subjectLength = [...subject].length;

    const issues = [];
    const add = (id, severity, where, message, penalty) => issues.push({ id, severity, where, message, penalty });

    // Subject
    if (!subjectLength) add('subject-missing', 'error', 'subject', 'Subject line is empty.', 20);
    else if (subjectLength > t.subjectMax) add('subject-long', 'warning', 'subject', `Subject is ${subjectLength} characters; keep it to ${t.subjectMax} or fewer so it is not cut off.`, 8);
    else if (subjectLength < t.subjectMin) add('subject-short', 'warning', 'subject', `Subject is only ${subjectLength} characters; aim for at least ${t.subjectMin}.`, 5);
    if (s.spam.length) add('subject-spam', 'warning', 'subject', `Spam-trigger words in the subject: ${quoteList(s.spam)}.`, Math.min(6 * s.spam.length, 18));
    if (s.caps.length) add('subject-caps', 'warning', 'subject', `ALL CAPS in the subject: ${quoteList(s.caps)}.`, Math.min(5 * s.caps.length, 10));
    if (s.exclamations) add('subject-exclamation', 'warning', 'subject', `Subject has ${plural(s.exclamations, 'exclamation mark')}; drop ${s.exclamations === 1 ? 'it' : 'them'}.`, 5);

    // Personalisation tokens anywhere
    const placeholders = [
      ...s.placeholders.map((p) => ({ text: p.text, where: 'subject' })),
      ...b.placeholders.map((p) => ({ text: p.text, where: 'body' })),
    ];
    if (placeholders.length) {
      add('placeholders', 'error', 'email', `Unfilled personalisation ${placeholders.length === 1 ? 'token' : 'tokens'}: ${placeholders.map((p) => p.text).join(', ')}.`, Math.min(15 * placeholders.length, 30));
    }

    // Body
    if (!bodyWords) add('body-empty', 'error', 'body', 'Body is empty.', 40);
    else if (bodyWords > t.maxWords) add('body-long', 'warning', 'body', `Body is ${bodyWords} words; cold emails that get replies are usually under ${t.maxWords}.`, 8);
    else if (bodyWords < t.minWords) add('body-short', 'warning', 'body', `Body is only ${plural(bodyWords, 'word')}; add a line of context so it does not read as a template.`, 5);
    if (b.spam.length) add('body-spam', 'warning', 'body', `Spam-trigger words in the body: ${quoteList(b.spam)}.`, Math.min(4 * b.spam.length, 20));
    if (b.caps.length) add('body-caps', 'warning', 'body', `ALL CAPS words in the body: ${quoteList(b.caps)}.`, Math.min(4 * b.caps.length, 12));
    if (longSentences.length) add('long-sentences', 'warning', 'body', `${plural(longSentences.length, 'sentence')} over ${t.maxSentenceWords} words; split ${longSentences.length === 1 ? 'it' : 'them'} up.`, Math.min(3 * longSentences.length, 12));
    if (b.links.length > t.maxLinks) add('links', 'warning', 'body', `${plural(b.links.length, 'link')} in the body; keep it to ${t.maxLinks} or fewer in a first email.`, 10);
    if (b.images) add('images', 'warning', 'body', `${plural(b.images, 'image')} in the body; images in a first email often push it into spam.`, 8);
    if (b.exclamations > t.maxBodyExclamations) {
      add('body-exclamations', 'warning', 'body', `${plural(b.exclamations, 'exclamation mark')} in the body; use ${t.maxBodyExclamations === 1 ? 'one' : t.maxBodyExclamations} at most.`, Math.min(5 * (b.exclamations - t.maxBodyExclamations), 15));
    }

    const penalty = issues.reduce((sum, i) => sum + i.penalty, 0);
    const score = Math.max(0, 100 - penalty);
    const marks = (scan) => [
      ...scan.placeholders.map((r) => ({ start: r.start, end: r.end, type: 'placeholder' })),
      ...scan.spam.map((r) => ({ start: r.start, end: r.end, type: 'spam' })),
      ...scan.caps.map((r) => ({ start: r.start, end: r.end, type: 'caps' })),
    ];

    return {
      score,
      grade: grade(score),
      issues,
      subject: {
        text: subject,
        length: subjectLength,
        words: countWords(s.plain),
        spam: s.spam,
        caps: s.caps,
        placeholders: s.placeholders,
        exclamations: s.exclamations,
        marks: marks(s),
      },
      body: {
        text: body,
        words: bodyWords,
        readingSeconds: Math.round((bodyWords / t.wordsPerMinute) * 60),
        sentences,
        longSentences,
        averageSentenceWords: sentences.length ? Math.round((bodyWords / sentences.length) * 10) / 10 : 0,
        links: b.links.map((l) => l.text),
        images: b.images,
        spam: b.spam,
        caps: b.caps,
        placeholders: b.placeholders,
        exclamations: b.exclamations,
        marks: marks(b),
      },
    };
  }

  // Split text into plain and marked pieces for safe rendering (no innerHTML needed).
  function segments(text, marks) {
    const out = [];
    let pos = 0;
    for (const m of dedupe(marks || [])) {
      if (m.start < pos || m.end > text.length) continue;
      if (m.start > pos) out.push({ text: text.slice(pos, m.start), type: null });
      out.push({ text: text.slice(m.start, m.end), type: m.type });
      pos = m.end;
    }
    if (pos < text.length) out.push({ text: text.slice(pos), type: null });
    return out;
  }

  function formatReadingTime(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    if (s < 60) return `${s} sec`;
    const m = Math.floor(s / 60);
    return s % 60 ? `${m} min ${s % 60} sec` : `${m} min`;
  }

  function report(result) {
    const lines = [
      `Cold email check: ${result.score}/100 (${result.grade})`,
      `Subject: ${plural(result.subject.length, 'character')}`,
      `Body: ${plural(result.body.words, 'word')}, about ${formatReadingTime(result.body.readingSeconds)} to read, ${plural(result.body.links.length, 'link')}, ${plural(result.body.images, 'image')}`,
      '',
    ];
    if (result.issues.length) {
      lines.push('Issues:');
      result.issues.forEach((i) => lines.push(`- ${i.message}`));
    } else lines.push('No issues found.');
    return lines.join('\n');
  }

  root.ColdEmail = {
    analyze, segments, report, formatReadingTime, normaliseWordList, countWords,
    DEFAULT_SPAM_WORDS: Object.freeze(DEFAULT_SPAM_WORDS.slice()), DEFAULTS,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
