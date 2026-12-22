# MCA Intelligence

Finds every merchant cash advance and business loan on a merchant's bank statements, checks how each
is being repaid, researches the lenders on the web, and works out how a new advance could fit.

**Open an example** on the start screen needs no key. Its merchant is invented. Its lenders are real,
and their reports list their sources.

## How it works

1. **Read.** PDFs are turned into transactions and checked against the statement's own balances. CSV
   files are read in the browser.
2. **Name the lenders.** `claude-opus-5-6` sorts payee names into lenders and everyone else. Anything
   it doubts goes to the Review tab, where you can correct it.
3. **Work out the positions.** Plain code, not AI, finds the advance, payment, rhythm, missed and
   returned payments, renewals, payoffs and defaults (`lib/engine`).
4. **Research each lender.** `claude-opus-5-6` searches the web in two passes: terms, and risk. A
   claim is dropped unless it cites a page the search really returned. That proves the page was seen,
   not that the claim is right, so open the source before relying on it.
5. **Plan the stack.** Plain code compares funding now, waiting, paying off one lender, or paying off
   all of them. Claude then advises, and can only pick from those options.

Balances are estimates. Without a published, contract or typed-in factor, they assume 1.2 to 1.5.

## Keys

You bring your own AI keys, and the providers bill you directly. Use **Add API keys** at the top right.

| Key | Model | Used for |
|---|---|---|
| Anthropic (required) | `claude-opus-5-6` | Naming lenders, web research, advice |
| | `claude-sonnet-5` | Reading PDFs |
| OpenAI (optional) | `gpt-5.6-luna` | First read of text PDFs |

`claude-opus-5-6` needs 30-day data retention, so it does not work for organizations with zero data
retention.

## Run locally

```bash
npm install
cp .env.example .env.local      # then fill it in
npm run dev
```

Tests use invented data and stand-in AI servers, so they need no provider keys:

```bash
npm test
npm run build && npm run test:e2e
```

## Deploy to Vercel

1. Import the repository.
2. Create a **private** Blob store and connect it to the project.
3. Add `APP_SECRET` and `CRON_SECRET` from `.env.example` as Sensitive environment variables.

The built-in rate limit counts per server instance, so it is not a hard cap.

## Privacy

- Lender research sends only the lender's name to the web, never the merchant's.
- Statement text and payee names go to the model providers. Advice sends the deal's figures.
- An uploaded PDF is deleted when reading ends. Results expire after 1 day on Vercel Hobby or 7 days
  on Pro, and can be read only with the Anthropic key that started the job.
- AI keys stay in the browser tab. While a job runs, the server holds only an encrypted copy.
- Never commit statements. `npm run check:release` fails on PDFs, spreadsheets, secrets, and any term
  in your local `.release-denylist`.
