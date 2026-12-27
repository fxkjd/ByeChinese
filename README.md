# ByeChinese

A single-user Mandarin practice app for your own vocabulary. Try ten sample cards immediately. Connect a Notion data source to study your own material or use optional ChatGPT feedback.

- Translate words and phrases between English and Mandarin in either direction.
- Listen to a Mandarin sentence at normal speed or 0.75×, then type the English translation.
- Reveal pinyin, review mistakes and track progress independently in all five modes.

## Try it with Docker

Use Docker Engine 28 or newer with the Compose plugin. From the repository directory, run

```sh
docker compose up -d --build --wait
docker compose exec byechinese python access.py owner
```

Open [ByeChinese](http://127.0.0.1:8765). Create one private login before practicing. The sample deck requires no external accounts. For a remote machine, follow the [VPS deployment guide](DEPLOY.md).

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

You can copy [sample.json](sample.json) to `vocabulary.json` in the data directory and edit it. Each card needs Mandarin, Meaning, Pinyin and example. Separate English synonyms with semicolons. Use a Chinese sentence followed by optional pinyin, a spaced hyphen and an English translation. Only parseable examples appear in sentence practice.

For Notion, create a [read-only internal connection](https://developers.notion.com/guides/connections-and-tokens/internal-connections) and grant access to your vocabulary database. Use its [data source ID](https://developers.notion.com/reference/retrieve-a-database), which can differ from the database ID. Required properties are **Mandarin** (title), **Meaning**, **Pinyin** and **Example sentence** (rich text).

For Docker, choose [an environment variable, a mounted token file or GitHub Actions](DEPLOY.md#3-optional-notion-refresh). In development, set `NOTION_DATA_SOURCE_ID` in your environment and start with `python server.py --notion` for a hidden token prompt. Use **Library → Refresh from Notion** to replace the local deck. Refresh is manual and read-only in Notion. Back up any hand-edited deck first.

## Optional AI practice

Choose **AI practice → Continue with ChatGPT** to authorize [ChatGPT plan usage](https://developers.openai.com/siwc/token-sharing-open-source) on an eligible account. Check [usage and limits](https://chatgpt.com/settings/usage). One account is shared by the entire installation.

Exact matches and reveals are local. When enabled, AI evaluation sends the prompt, reference, mode, direction and your non-matching answer to OpenAI. You can override an assessment before advancing. **Generate sentences** in Phrases or Listening sends the round's targets, references, up to 300 vocabulary words, and short excerpts from relevant notes (up to 650 characters of body text plus the title and takeaway per card). Enable automatic generation in ChatGPT settings to request variations each time a new phrase or listening round starts during this visit. Choosing the original examples while waiting does not reverse a request already sent. Generated examples last for that round and retries. Progress stays with the original cards. AI feedback can be wrong.

## Progress and privacy

Mistakes return after ten minutes or through immediate retry. Correct answers progress through 1, 3, 7, 14, 30 and 60 days. Each round prioritizes overdue cards, then unseen material. Your browser stores the schedule and last 30 scores per origin. These do not sync across devices. Browser speech may use an online provider.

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
