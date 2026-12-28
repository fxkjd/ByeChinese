For **byechinese.app** on the shared VPS, use the [production deployment guide](deploy/README.md). The steps below are for a separate, SSH-only installation.

# Run ByeChinese on a private VPS

Use a single-user Linux VPS with SSH access, Git, [Docker Engine](https://docs.docker.com/engine/install/) 28+ and the Compose plugin. This deployment uses SSH authentication and a tunnel. No domain, public web port or TLS proxy is needed. ByeChinese also requires a single owner login. Keep using the SSH tunnel because the local HTTP server does not provide TLS. Keep Docker's default bridge isolation and block public access to port 8765. See [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/).

## 1. Start on the VPS

```sh
git clone https://github.com/fxkjd/ByeChinese.git
cd ByeChinese
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps
curl -fsS http://127.0.0.1:8765/healthz
```

Expect a healthy service and `{"ok":true}`. The app runs as UID 10001 with a read-only root filesystem. The writable volume at `/data` holds private account credentials and the current vocabulary. Start only one instance per volume.

### Create the owner login

Once the container is running, choose your username and run this command on the VPS, replacing `owner`.

```sh
docker compose exec byechinese python access.py owner
```

Choose a unique passphrase of 15–256 characters at the hidden prompt. Until setup completes, private routes stay locked. Repeating the command replaces the owner credentials and invalidates prior sessions. The salt and scrypt hash persist in `/data/.private/owner.json`. Sessions expire after 12 hours or a server restart. Five failed attempts in one minute temporarily throttle the single account. For automated provisioning, `docker compose exec -T byechinese python access.py owner --stdin` reads one password line from a secret manager. Run it only for setup or rotation.

Use **Sign out** in the practice footer to end this browser's session. **Disconnect ChatGPT** revokes the separate AI connection. Signing out keeps study progress and analyzer history in the persistent data volume. Use a private browser profile on shared devices. The health endpoint and login page styling remain public.

## 2. Connect from your computer

Stop any local ByeChinese process using port 8765. Replace USER and HOST with your SSH destination. Keep the connection open while studying.

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:8765:127.0.0.1:8765 USER@HOST
```

Open [http://127.0.0.1:8765](http://127.0.0.1:8765) in the browser on that computer. Use the same forwarding addresses and ports with an SSH client on a phone. Sign in on each device to share study history and schedules. See [Progress and privacy](README.md#progress-and-privacy) for migration details.

For optional AI features, start sign-in through the tunnel. Keep the exact address and port so the OAuth loopback callback reaches the same server. This creates a separate installation identity inside the volume. Let the VPS own its token refreshes. Do not copy a running desktop session into the volume. See [OpenAI's self-hosted VM guidance](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms).

## 3. Populate the library from Notion

Follow the [schema instructions](README.md#bring-your-own-vocabulary). In the VPS checkout, set the source IDs you use in a private `.env` file. The same read-only connection must have access to those sources. Choose one token option below.

```sh
umask 077
cp -n .env.example .env
chmod 600 .env
nano .env
```

### Option A — Compose environment

Set `NOTION_TOKEN` in `.env` or export it in the shell that runs Compose. Run `docker compose up -d --wait`. Compose loads `.env` automatically. Direct Python launches use the process environment or `--notion` for a hidden prompt.

### Option B — Mounted secret file

Leave `NOTION_TOKEN` empty. On a standard rootful Linux Docker host, give the container's UID 10001 read access to a single file containing just the token. Keep the parent directory private. For rootless Docker, use the corresponding mapped UID. The optional `NOTION_TOKEN_FILE` setting in `.env` changes the host path.

```sh
mkdir -p -m 700 secrets
sudo install -o 10001 -g 10001 -m 400 /path/to/private/token secrets/notion_token
docker compose -f compose.yaml -f compose.secret.yaml up -d --force-recreate --wait
```

Use both Compose files for subsequent updates, including after rotating the token. Compose mounts the file at `/run/secrets/notion_token`. For a direct Python launch, set `NOTION_TOKEN_FILE` to a readable local file. A missing, empty or multiline file stops startup. See [Docker Compose secrets](https://docs.docker.com/compose/how-tos/use-secrets/).

### Option C — GitHub Actions secret

Add an [Actions secret](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets) named `NOTION_TOKEN` to a protected deployment environment. Leave the token blank in the VPS `.env`. Reference it only in a trusted deployment job using that environment. Saving a secret on GitHub alone does not configure the server.

This example assumes the job has already configured SSH authentication, pinned the VPS host key, and updated the VPS checkout at `~/ByeChinese`. In the deployment environment’s **Variables** tab, set `VPS_TARGET` to `user@host`. The token goes through SSH standard input. No credential is passed as a Docker build argument.

```yaml
- name: Start ByeChinese on the VPS
  shell: bash
  env:
    NOTION_TOKEN: ${{ secrets.NOTION_TOKEN }}
    VPS_TARGET: ${{ vars.VPS_TARGET }}
  run: |
    set -euo pipefail
    test -n "$NOTION_TOKEN"
    printf '%s\n' "$NOTION_TOKEN" | ssh -T -o BatchMode=yes -o StrictHostKeyChecking=yes "$VPS_TARGET" '
      set -eu
      cd "$HOME/ByeChinese"
      IFS= read -r NOTION_TOKEN
      test -n "$NOTION_TOKEN"
      export NOTION_TOKEN
      docker compose up -d --build --wait
    '
```

Repeat this injection on each deployment or recreation. Running Compose again without the variable can clear the token. Container restarts retain the existing configuration. The included checks workflow uses no production credentials.

Docker administrators can inspect container environments. Avoid sharing expanded Compose output, printing secrets or enabling shell tracing. Choose **Library → Refresh from Notion** after startup. The library stays empty until you sync Notion or restore a previous Notion cache. No Notion writes occur.

## Maintenance

Update with `git pull --ff-only` followed by `docker compose up -d --build --wait`. Check `docker compose ps` and `docker compose logs --tail 50` if startup fails. Before updates, save the current commit with `git rev-parse HEAD`. To roll back, check out that commit and rebuild. Stop with `docker compose down`. Avoid the volume removal flag, which erases the deck and account.

To save a refreshed deck privately on the VPS, run

```sh
umask 077
docker compose cp byechinese:/data/vocabulary.json ~/byechinese-backup.json
chmod 600 ~/byechinese-backup.json
```

To restore a trusted Notion backup, first verify its JSON and save the old deck. Run the following in the VPS checkout, with the input file outside Git. This replaces any existing deck.

```sh
docker compose exec -T byechinese python -c 'import json,os,sys,tempfile; rows=json.load(sys.stdin); assert isinstance(rows,list) and rows and all(all(isinstance(r[k],str) for k in ("Mandarin","Meaning","Pinyin","example")) for r in rows); f=tempfile.NamedTemporaryFile(mode="w",dir="/data",delete=False); json.dump(rows,f); f.close(); os.replace(f.name,"/data/vocabulary.json")' < ~/byechinese-backup.json
```

Reload the browser. Refreshing from Notion will replace the imported deck. Sign out of ChatGPT before retiring a VPS and revoke the connection in ChatGPT settings if the server is lost.
