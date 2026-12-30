# ByeChinese

A single-user Mandarin practice app for your own vocabulary. Practice with material synced from Notion and optional ChatGPT exercises based on those notes.

- Translate words and phrases between English and Mandarin in either direction.
- Listen to a Mandarin sentence at normal speed or 0.75×, then type the English translation.
- Reveal pinyin, review mistakes and track progress independently in all five modes.

## Try it with Docker

Use Docker Engine 28 or newer with the Compose plugin. From the repository directory, run

```sh
docker compose up -d --build --wait
docker compose exec byechinese python access.py owner
```

Open [ByeChinese](http://127.0.0.1:8765). Create one private login before practicing. Configure Notion and use **Library → Refresh from Notion** to populate the empty library. For **byechinese.app**, follow the [automated production deployment guide](deploy/README.md). For private SSH-only hosting, use the [tunnel guide](DEPLOY.md).

Replace `owner` with your username. The terminal prompts twice for a password of at least 15 characters. Run the same command to change credentials and revoke existing sessions. There is no public registration or default password. Credentials are stored as a salted scrypt hash in the private data volume.

**Keep this app private.** Every signed-in device can read the vocabulary and use the connected account. The default configuration publishes only on the host's loopback interface. Use a trusted, single-user host. Do not expose port 8765 publicly.

## Local development

Use Python 3.13 or 3.14 and Node.js 22+ for JavaScript tests.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python -m unittest
node --test test_practice.js
python access.py owner  # first run only
python server.py
```

## Bring your own vocabulary

New installations start empty. Practice cards are built from cached Notion vocabulary, grammar and lesson content. You can continue studying the last successful sync without a connection. Separate English synonyms with semicolons. For an example, use a Chinese sentence followed by optional pinyin, a spaced hyphen and an English translation. If no translated examples are available, **Generate sentences** in Phrases or Listening can build a round directly from synced words and notes.

For Notion, create a [read-only internal connection](https://developers.notion.com/guides/connections-and-tokens/internal-connections) and grant access to your vocabulary database. Use its [data source ID](https://developers.notion.com/reference/retrieve-a-database), which can differ from the database ID. Required properties are **Mandarin** (title), **Meaning**, **Pinyin** and **Example sentence** (rich text).

For Docker, choose [an environment variable, a mounted token file or GitHub Actions](DEPLOY.md#3-populate-the-library-from-notion). In development, set `NOTION_DATA_SOURCE_ID` in your environment and start with `python server.py --notion` for a hidden token prompt. Use **Library → Refresh from Notion** to replace the local deck. Refresh is manual and read-only in Notion.

## Conversation listening

In **Listening**, choose **Conversation · 1 question** to hear a three- to five-line dialogue and answer one multiple-choice question. Your current practice round stays in place. The selected ChatGPT model receives up to 80 synced vocabulary words, five examples and short grammar and lesson excerpts to match the difficulty. Speaker A uses your selected Mandarin voice. Speaker B uses another Mandarin voice when available. After answering, review each line with pinyin and English.

## Phrase analyzer

Open **Analyzer** and enter a Mandarin sentence to check its wording or an English phrase to translate. You get the final Mandarin, tone-marked pinyin, meaning, vocabulary and grammar patterns. Ask follow-up questions below the explanation. The top field starts a separate analysis. No Notion connection is needed.

New analyses and follow-ups use the selected ChatGPT model. Follow-ups include the current analysis and recent discussion. Search and reopen all saved analyses without another request. There is no entry limit. Signed-in browsers share the analyzer history in `.private/analyses.json` on your server. **Clear history** removes the server copy for every device. Reload other open tabs to update their view.

## Optional AI practice

Choose **AI practice → Continue with ChatGPT** to authorize [ChatGPT plan usage](https://developers.openai.com/siwc/token-sharing-open-source) on an eligible account. Check [usage and limits](https://chatgpt.com/settings/usage). One account is shared by the entire installation.

With ChatGPT connected, **Library → Refresh from Notion** prepares sentences in the background by default. Uncheck **Generate missing exercises** before refreshing to skip generation. The first run requests one sentence per eligible word, grammar page and lesson, in batches of up to ten. This uses your selected model and ChatGPT usage. Each request sends the targets, up to 300 vocabulary words and short excerpts for note targets.

Phrases and Listening mix saved sentences with Notion examples, including when ChatGPT is disconnected. Starting a round makes no generation request. Progress appears in Library. Each completed batch is saved in `.private/exercises.json` in the data directory. Refreshing reuses unchanged targets, removes obsolete ones and retries missing sentences. If the server stops during generation, refresh again to resume.

Exact matches and reveals are local. When enabled, AI evaluation sends the prompt, reference, mode, direction and your non-matching answer to OpenAI. You can override an assessment before advancing. **Generate sentences** in Phrases or Listening sends the round's targets, references, up to 300 vocabulary words, and short excerpts from relevant notes (up to 650 characters of body text plus the title and takeaway per card). Use this button for an extra, on-demand variation. Choosing the original examples while waiting does not reverse a request already sent. Manual variations last for that round and retries. Progress stays with the original cards. AI feedback can be wrong.

## Progress and privacy

Open the flame in the top bar to see your practice calendar and recent scores. Completing a round or answering a conversation question counts once per local day, regardless of score. A streak through yesterday stays active until today ends. Completed dates are saved separately from the last 30 scores in the same progress file. When upgrading, dates are recovered from recent scores that match your browser’s date format.

Mistakes return after ten minutes or through immediate retry. Correct answers progress through 1, 3, 7, 14, 30 and 60 days. Each round prioritizes overdue cards, then unseen material. The server keeps your schedule, last 30 scores, settings and current round in `.private/progress.json`. Wait for “Saving…” to disappear before switching devices. Sign in to the same server and open or reload the page to resume. **Next** saves the review and moves the checkpoint forward. Unsubmitted text and feedback before **Next** are temporary. If two tabs advance the same round, the first save wins and the other tab asks you to reload. Voice selection falls back to automatic when unavailable.

After upgrading, open each old browser profile on its original URL once to import its reviews, scores, analyzer conversations and preferences. Start with your main browser. Existing server reviews and settings take priority over imported duplicates. Older scores fill remaining slots up to 30. Browser copies are removed after the server acknowledges the import. A browser that has never migrated can still import its old history after you clear the server copy.

Include the private data directory in protected backups. Browser speech may use an online provider.

Keep `.private/`, `.env`, the Docker data volume and `vocabulary.json` private. Never include these in issues or pull requests. Contributions should include a test and pass the checks above.

## License

[MIT](LICENSE)

## Grammar and lesson notes

Library includes searchable Grammar and Lessons tabs. These are optional and use the same read-only Notion connection. Grant it access to the grammar index and the lessons database, including their child pages. Set these environment variables alongside the vocabulary settings and restart the server or recreate the Compose container.

| Variable | Notion source |
| --- | --- |
| `NOTION_GRAMMAR_PAGE_ID` | Index page containing child pages for grammar topics. Nested child pages are included. |
| `NOTION_LESSONS_DATA_SOURCE_ID` | Lessons data source with a Lesson title. Date, Topic (multi-select), Status (select) and Key takeaway (rich text) are optional. |

Use **Library → Refresh from Notion**. The first refresh can take a minute. Text is read from the [page Markdown endpoint](https://developers.notion.com/reference/retrieve-page-markdown). Attachments are not downloaded. A failed section keeps its previous cache. Lessons with unchanged edit times are reused. Template pages are excluded and unfilled copies are flagged. The private notes cache lives under `.private/` in the data directory.

Practice automatically mixes examples from Grammar and Lessons into Phrases and Listening. Lesson entries with Chinese, Pinyin and Meaning fields also feed Vocabulary. The local parser looks for consecutive Mandarin, tone-marked pinyin and English lines. It skips unfilled templates and unrecognized layouts. Overdue items take priority, then new cards rotate across available sources. The Library is for reading and search.

ChatGPT uses the original example and nearby notes to create variations. For vocabulary examples, it samples additional grammar and lesson context. Generated items using notes must include a matching excerpt. This checks attribution, not linguistic accuracy. Failed variations fall back to the original. The source and teaching point appear after answering.
