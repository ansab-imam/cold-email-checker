// UI wiring: reads the form, calls ColdEmail.analyze, renders the score, issues
// and highlighted preview, and remembers inputs in localStorage.
(function () {
  'use strict';

  const STORAGE_KEY = 'cold-email-checker:v1';
  const $ = (id) => document.getElementById(id);
  let lastReport = '';

  const SAMPLE_SUBJECT = 'Quick question about Northwind Studio onboarding';
  const SAMPLE_BODY = [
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
  ].join('\n');

  function defaults() {
    return { subject: SAMPLE_SUBJECT, body: SAMPLE_BODY, spamWords: ColdEmail.DEFAULT_SPAM_WORDS.join('\n') };
  }

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      return saved && typeof saved === 'object' ? { ...defaults(), ...saved } : defaults();
    } catch { return defaults(); }
  }

  function save(state) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* storage unavailable */ }
  }

  function readForm() {
    return { subject: $('subject').value, body: $('body').value, spamWords: $('spam-words').value };
  }

  function writeForm(state) {
    $('subject').value = state.subject;
    $('body').value = state.body;
    $('spam-words').value = state.spamWords;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function fillMarked(target, text, marks) {
    const frag = document.createDocumentFragment();
    ColdEmail.segments(text, marks).forEach((seg) => {
      frag.append(seg.type ? el('mark', `m-${seg.type}`, seg.text) : document.createTextNode(seg.text));
    });
    target.replaceChildren(frag);
  }

  function stat(label, value, flagged) {
    const wrap = el('div', flagged ? 'stat flagged' : 'stat');
    wrap.append(el('dt', '', label), el('dd', '', value));
    return wrap;
  }

  function render() {
    const state = readForm();
    save(state);
    const subjectLength = [...state.subject.replace(/\s+/g, ' ').trim()].length;
    $('subject-count').textContent = `${subjectLength} characters`;

    let result;
    try {
      result = ColdEmail.analyze({ subject: state.subject, body: state.body }, { spamWords: state.spamWords });
    } catch (err) {
      $('error').textContent = err.message;
      $('error').hidden = false;
      $('output').hidden = true;
      return;
    }
    $('error').hidden = true;
    $('output').hidden = false;
    $('words-count').textContent = `(${ColdEmail.normaliseWordList(state.spamWords).length} in the list)`;

    const t = ColdEmail.DEFAULTS;
    const ids = new Set(result.issues.map((i) => i.id));
    const b = result.body;
    $('score').textContent = String(result.score);
    $('grade').textContent = result.grade;
    $('score').parentElement.dataset.level = result.score >= 85 ? 'good' : result.score >= 65 ? 'ok' : 'bad';

    $('stats').replaceChildren(
      stat('Words', String(b.words), ids.has('body-long') || ids.has('body-short') || ids.has('body-empty')),
      stat('Reading time', ColdEmail.formatReadingTime(b.readingSeconds), false),
      stat('Sentences', String(b.sentences.length), false),
      stat('Avg sentence', `${b.averageSentenceWords} words`, false),
      stat(`Over ${t.maxSentenceWords} words`, String(b.longSentences.length), b.longSentences.length > 0),
      stat('Subject length', `${result.subject.length} chars`, ids.has('subject-long') || ids.has('subject-short') || ids.has('subject-missing')),
      stat('Links', String(b.links.length), ids.has('links')),
      stat('Images', String(b.images), b.images > 0),
      stat('Exclamation marks', String(b.exclamations + result.subject.exclamations), ids.has('body-exclamations') || ids.has('subject-exclamation')),
      stat('ALL CAPS words', String(b.caps.length + result.subject.caps.length), b.caps.length + result.subject.caps.length > 0),
      stat('Spam words', String(b.spam.length + result.subject.spam.length), b.spam.length + result.subject.spam.length > 0),
      stat('Unfilled tokens', String(b.placeholders.length + result.subject.placeholders.length), ids.has('placeholders')),
    );

    $('issues').replaceChildren(...result.issues.map((i) => {
      const li = el('li', `issue ${i.severity}`);
      li.append(el('span', 'tag', i.severity === 'error' ? 'Fix' : 'Check'), el('span', '', `${i.message} `), el('span', 'penalty', `−${i.penalty}`));
      return li;
    }));
    $('no-issues').hidden = result.issues.length > 0;

    fillMarked($('preview-subject'), result.subject.text || '(no subject)', result.subject.text ? result.subject.marks : []);
    fillMarked($('preview-body'), b.text, b.marks);
    $('long-limit').textContent = String(t.maxSentenceWords);
    $('long-list').replaceChildren(...b.longSentences.map((s) => {
      const li = el('li', '', s.text);
      li.append(el('span', 'penalty', ` (${s.words} words)`));
      return li;
    }));
    $('long-wrap').hidden = b.longSentences.length === 0;

    lastReport = ColdEmail.report(result);
    $('copy-status').textContent = '';
  }

  async function copyReport() {
    try {
      await navigator.clipboard.writeText(lastReport);
      $('copy-status').textContent = 'Copied.';
    } catch {
      $('copy-status').textContent = 'Could not copy. Select the issues and copy them manually.';
    }
  }

  writeForm(load());
  $('email-form').addEventListener('input', render);
  $('email-form').addEventListener('submit', (e) => e.preventDefault());
  $('restore-words').addEventListener('click', () => { $('spam-words').value = defaults().spamWords; render(); });
  $('clear').addEventListener('click', () => { $('subject').value = ''; $('body').value = ''; render(); $('subject').focus(); });
  $('reset').addEventListener('click', () => { writeForm(defaults()); render(); });
  $('copy').addEventListener('click', copyReport);
  render();
})();
