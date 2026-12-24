<div align="center">

<img src="public/favicon.svg" alt="" width="84" height="84">

# Heirloom

**Family stories, one question at a time: a parent or grandparent answers by email link, in writing or in their own
voice, and the family keeps every word.**

[![Tests](https://github.com/grapeslabs-hq/heirloom-oss/actions/workflows/test.yml/badge.svg)](https://github.com/grapeslabs-hq/heirloom-oss/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-informational)](LICENSE)
![Node.js 26+](https://img.shields.io/badge/Node.js-26%2B-339933)
![Self-hosted](https://img.shields.io/badge/self--hosted-Ubuntu-E95420)

[Features](#features) · [Quick start](#quick-start) · [Configuration](#configuration) ·
[Security](#security-and-privacy) · [Changelog](CHANGELOG.md)

<img src=".github/readme/overview.png" alt="Your view of a storyteller: three stories so far, the next question and when it goes out" width="880">

</div>

Most families mean to write the stories down, and then nobody does. Heirloom is a small web app you run on your own
server: it emails someone you love one question about their life, on the day you choose, and collects the answers. They
need no app and no account.

## Features

- **One question at a time.** Weekly, every two weeks or monthly, from a bank of 64 questions in four themes, or your
  own. You see each question three days before it goes out. Nothing is sent until the storyteller says yes, and every
  email has a link to pause or stop.
- **Answering is easy.** One link opens one calm page: write, dictate where the browser allows it, record a voice memo
  and add photos. Larger text is one tap away.
- **Share with the family.** A private read link, or invitations so that relatives sign in, read along, leave a note and
  suggest questions.
- **Keep it.** A print-ready book made in the browser, with QR codes that play the voice, and exports of every story and
  file.
- **AI only if you want it.** Connect any OpenAI-style service, hosted or on your own machine, and follow-up questions
  build on the last answer; stories can also be tidied up or translated. The original words are always kept. Without it,
  questions come from the bank.
- **Simple to run.** One Node.js process, one SQLite database, one script to install and one to update. No containers.
- **Ten languages**, chosen for each storyteller independently of yours, with a built-in user guide.

## Screenshots

| What your storyteller sees | What the family reads |
| --- | --- |
| ![A question page with buttons to record a voice memo, dictate and add photos](.github/readme/question.png) | ![The family page with the stories grouped in chapters](.github/readme/family.png) |

## Quick start

You need:

- an Ubuntu server (x64 or arm64); a small one is enough;
- a domain name pointing to it, because browsers only allow the microphone over HTTPS;
- a mail server (SMTP) to send from: your own, your provider's, or a transactional email service. **Storytellers are
  reached by email only: without a mail server no invitation and no question is ever sent**, nobody can be invited,
  and a forgotten password can only be reset on the server.

On the server:

```bash
git clone https://github.com/grapeslabs-hq/heirloom-oss.git
cd heirloom-oss
sudo ./scripts/setup-server.sh --domain heirloom.example.org
sudo nano /etc/heirloom/heirloom.env     # set SMTP_HOST, SMTP_USER, SMTP_PASSWORD, MAIL_FROM
sudo ./scripts/deploy.sh
```

The deploy ends with a **setup code**. Open `https://heirloom.example.org/signup` and use it to create the first
account.

`setup-server.sh` installs Node.js (checked against its published checksum) and Caddy, which gets the HTTPS
certificate. If you already run a reverse proxy, use `--public-url https://heirloom.example.org` instead and point it at
`127.0.0.1:3000`; it must pass `X-Forwarded-For` and `X-Forwarded-Proto`, and allow uploads of at least `MAX_FILE_MB`
(50 MB).

### Accounts

Nobody can sign up on their own unless you set `ALLOW_SIGNUP=true`. A relative you invite from the Family Circle can
create an account from the invitation, for the invited address only; that account reads what was shared with it and
adds no storytellers of its own until you allow it. Storytellers never need an account. On the server:

```bash
sudo heirloom-cli users                      # every account
sudo heirloom-cli add ada@example.org Ada    # a new account, with a password shown once
sudo heirloom-cli organizer lia@example.org  # let an invited relative add storytellers
sudo heirloom-cli password ada@example.org   # a new password, shown once
sudo heirloom-cli verify ada@example.org     # confirm an address when email does not arrive
sudo heirloom-cli setup-code                 # the code for the first account
```

## Updating and rolling back

```bash
git pull && sudo ./scripts/deploy.sh        # on the server
./scripts/deploy.sh --host you@server       # or from your computer: sends your last commit
sudo ./scripts/deploy.sh --rollback         # the release before
```

If a new release does not answer its health check, the previous one is put back by itself. What each update changes is
in [CHANGELOG.md](CHANGELOG.md).

## Backups

```bash
sudo ./scripts/backup.sh                    # database, files and settings, into /var/backups/heirloom
sudo ./scripts/restore.sh <archive> --yes
```

The archive holds everyone's stories and your mail password and AI key: keep it private and copy it off the server. To
back up every night, put `15 3 * * * /path/to/heirloom-oss/scripts/backup.sh` in root's crontab, and remove old
archives as you see fit.

A restore keeps the settings of the server you restore onto. Links already sent, and QR codes already printed, keep
working only while `PUBLIC_URL` is the address they were made with.

## Configuration

On a server the settings are in `/etc/heirloom/heirloom.env`; after a change run `sudo systemctl restart heirloom`.
Logs: `journalctl -u heirloom`. Every setting is described in [.env.example](.env.example); these are the ones you are
most likely to change.

| Setting | What it does | Default |
| --- | --- | --- |
| `PUBLIC_URL` | The address people open; HTTPS unless it is localhost | set by the installer |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` | Where email is sent from | none: no email |
| `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` | An OpenAI-style chat completions service; the key may be empty | none: AI off |
| `AI_DAILY_REQUESTS_PER_PERSON`, `AI_DAILY_REQUESTS` | AI requests a day, per account and for the whole server | `100`, `1000` |
| `ALLOW_SIGNUP` | Whether anyone may create an account | `false` |
| `FILES_ENABLED` | Whether voice memos and photos can be added | `true` |
| `MAX_FILE_MB`, `STORAGE_LIMIT_MB` | Largest file, and space for each account | `50`, `5120` |
| `AUDIO_MAX_MINUTES` | Longest voice memo | `10` |
| `FAMILY_ENABLED`, `BOOK_ENABLED` | Family Circle and Book Studio | `true` |
| `MAX_PROJECTS` | Storytellers for each account | `10` |

## Security and privacy

- Passwords are stored as salted scrypt hashes. Sessions and the links in emails are random, and only their hashes are
  in the database.
- Stories and files are visible to the account that keeps them, the relatives it invites, and whoever holds a link that
  was shared: the storyteller's email links, the family read link and the QR codes in a book.
- The app loads nothing from other sites. It talks to your mail server and, if you set one, to your AI service.

Know what that does not cover:

- **It is not end-to-end encrypted.** Whoever runs the server, or gets hold of its disk or a backup, can read the
  stories and hear the recordings.
- **A link is a key.** Anyone who has it can do what it allows, so treat the family link and printed books accordingly.
  The family link can be replaced or turned off, and the QR codes of a book can be renewed.
- **With AI on, text leaves your server** unless the model runs on it: for a question, the storyteller's name and
  relationship, the topics to skip and your note, earlier questions and the latest answers; to tidy or translate, the
  story. You choose the provider, and what it keeps is up to that provider. Voice memos and photos are never sent.
- **Dictation is the browser's own** speech-to-text, and some browsers send the audio to their maker to do it. Voice
  memos do not go through it.

## Development

With Node.js 26 or newer:

```bash
cp .env.example .env
./scripts/build.sh
npm start                                   # http://localhost:3000, the setup code is in the output
./scripts/test.sh                           # every test
```

## Project layout

| Path | What |
| --- | --- |
| `server/` | the web server: accounts, the schedule, email, files, the AI client, the question bank |
| `public/` | the pages' styles and scripts: the recorder, the uploader, the book |
| `locales/`, `guide/` | the words and the user guide, one file per language |
| `scripts/`, `deploy/` | build, test, server setup, deploy, backup |
| `test/` | the tests |

## License

[MIT](LICENSE) © 2026 Grapes Labs.
