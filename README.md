# Cold Email Checker

A small, dependency-free web app that reviews a cold email before you send it. Paste the subject line and body and it highlights spam-trigger words, ALL CAPS shouting and unfilled personalisation tokens like `{first_name}` or `[Name]`, counts words, sentences, links, images and exclamation marks, flags sentences that run too long and subject lines that are too long or too short, and rolls it all into a simple score out of 100 with a list of what to fix. It is aimed at founders, salespeople, recruiters and freelancers who write their own outreach and want a quick second pair of eyes. Everything runs in the browser; nothing is sent anywhere.

## Screenshot

![Screenshot](docs/screenshot.jpg)

## Features

- Spam-trigger words and phrases highlighted in a preview of the email, matched as whole words and case-insensitively
- Curated, editable spam word list (one phrase per line), with a button to restore the default list
- Word count, reading time (200 words per minute), sentence count and average sentence length
- Flags sentences over 25 words and lists them so you can split them up (abbreviations such as "e.g.", "i.e.", "vs." and "Dr." do not end a sentence)
- Counts links and images (HTML `<img>` tags, Markdown images and image URLs), flags more than 2 links or any image
- Flags exclamation marks (any in the subject, more than one in the body) and ALL CAPS words, ignoring common acronyms like CEO, ROI and SEO
- Subject line length check: flags over 60 or under 15 characters
- Catches unfilled personalisation tokens in many formats: `{first_name}`, `{{first_name}}`, `[Name]`, `<<Company>>`, `%FIRSTNAME%`, `*|FNAME|*`
- Overall score out of 100 with every issue and the points it cost
- Copy report to clipboard as plain text
- Email and word list saved in your browser (localStorage), plus Clear email and Reset buttons
- Responsive down to 375px, keyboard accessible, no frameworks, no build step

## How to use

Open `index.html` directly in a browser. That's it.

If you prefer serving it locally (for example so the clipboard API is available in every browser), run:

```bash
npx serve .
```

and open the URL it prints.

## A worked example

The app opens with this sample email loaded:

> **Subject:** Quick question about Northwind Studio onboarding
>
> Hi {first_name},
>
> I noticed Northwind Studio just opened a second office in Leeds. Congratulations on the growth!
>
> Teams at that stage usually find that onboarding new clients takes longer than it should, because proposals, contracts and kickoff notes live in three different tools and nobody owns the handover between sales and delivery.
>
> We put together a short checklist that cuts onboarding time in half, and it is FREE for your first project. You can see how it works here: https://example.com/onboarding-checklist
>
> Would a 15-minute call next Tuesday be worth it?
>
> Best,<br>Sam Carter<br>Brightline Ops

What the checker reports:

| Check | Result |
| --- | --- |
| Subject length | 48 characters (fine) |
| Words | 93 (the link is not counted as words) |
| Reading time | 28 sec |
| Sentences | 10, average 9.3 words |
| Links / images | 1 / 0 |
| Exclamation marks | 1 (fine) |

Issues found, with the points each one costs:

| Issue | Points |
| --- | --- |
| Unfilled personalisation token: `{first_name}` | −15 |
| Spam-trigger words in the body: "congratulations", "free" | −8 |
| ALL CAPS words in the body: "FREE" | −4 |
| 1 sentence over 25 words (the "Teams at that stage…" sentence has 35) | −3 |

Score: 100 − 15 − 8 − 4 − 3 = **70/100, "Needs a few fixes"**. Fill in the name, drop "FREE", swap "Congratulations" for something specific, and split the long sentence, and the same email scores 100.

Scores of 85 and up read "Good to send", 65 to 84 "Needs a few fixes", and below 65 "Needs work".

## Run tests

Requires Node.js 20 or newer. There are no dependencies to install.

```bash
npm test
```

Tests use Node's built-in `node:test` runner and cover the sample email end to end, a clean email scoring 100, whole-word and phrase matching of spam words (including hyphen, apostrophe and case variants), ignoring words inside links, custom word lists, subject length limits and Unicode characters, ALL CAPS detection with the acronym allowlist, every placeholder format (and not mistaking percentages or Markdown links for placeholders), link and image counting, sentence splitting (including abbreviations like "e.g." and "Dr." that do not end a sentence) and the long-sentence limit, exclamation marks, word count limits, reading time, empty input, the score floor at zero, Windows line endings, the highlighting segments, the copied report, and rejection of invalid input and options.

## Project structure

```
.
├── index.html              Page markup
├── styles.css              Styles
├── app.js                  UI wiring, preview highlighting, localStorage, clipboard
├── checker.js              Pure checking logic and the spam word list (no DOM)
├── tests/
│   └── checker.test.mjs    Unit tests
├── docs/
│   └── screenshot.jpg      Screenshot used in this README
├── package.json
├── LICENSE
└── README.md
```

`checker.js` is a plain script that registers `globalThis.ColdEmail`. That lets the page load it with a normal `<script>` tag (so it works from `file://`, where ES modules are blocked) while the tests load the same file with `import`. The default spam word list, the ALL CAPS allowlist and the thresholds (subject length, sentence length, word count, links, reading speed) sit at the top of the file, ready to edit.

## License

MIT © 2026 Socialist Fox. See [LICENSE](LICENSE).
