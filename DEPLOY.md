# Run ByeChinese on a private VPS

Use a single-user Linux VPS with SSH access, Git, [Docker Engine](https://docs.docker.com/engine/install/) 28+ and the Compose plugin. This deployment uses SSH authentication and a tunnel. No domain, public web port or TLS proxy is needed. The app has no separate visitor login. Anyone with access to the server's loopback interface or container network can use the connected account. Keep Docker's default bridge isolation and block public access to port 8765. See [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/).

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

## 2. Connect from your computer

Stop any local ByeChinese process using port 8765. Replace USER and HOST with your SSH destination. Keep the connection open while studying.

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:8765:127.0.0.1:8765 USER@HOST
```

Open [http://127.0.0.1:8765](http://127.0.0.1:8765) in the browser on that computer. Use the same forwarding addresses and ports with an SSH client on a phone. Browser history and schedules are device-specific.

For optional AI features, start sign-in through the tunnel. Keep the exact address and port so the OAuth loopback callback reaches the same server. This creates a separate installation identity inside the volume. Let the VPS own its token refreshes. Do not copy a running desktop session into the volume. See [OpenAI's self-hosted VM guidance](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms).

## 3. Optional Notion refresh

Follow the [schema instructions](README.md#bring-your-own-vocabulary). In the VPS checkout, create the private configuration once and edit it there.

```sh
umask 077
cp -n .env.example .env
chmod 600 .env
nano .env
docker compose up -d --wait
```

Fill in both values. Keep secrets out of shell history. Docker administrators can inspect container environment variables. Avoid sharing expanded Compose output. In ByeChinese choose **Library → Refresh from Notion**. The first successful refresh replaces the demo. No Notion writes occur.

## Maintenance

Update with `git pull --ff-only` followed by `docker compose up -d --build --wait`. Check `docker compose ps` and `docker compose logs --tail 50` if startup fails. Before updates, save the current commit with `git rev-parse HEAD`. To roll back, check out that commit and rebuild. Stop with `docker compose down`. Avoid the volume removal flag, which erases the deck and account.

To save a refreshed deck privately on the VPS, run

```sh
umask 077
docker compose cp byechinese:/data/vocabulary.json ~/byechinese-backup.json
chmod 600 ~/byechinese-backup.json
```

To import a trusted deck, first verify its JSON and save the old deck. Run the following in the VPS checkout, with the input file outside Git. This replaces any existing deck.

```sh
docker compose exec -T byechinese python -c 'import json,os,sys,tempfile; rows=json.load(sys.stdin); assert isinstance(rows,list) and rows and all(all(isinstance(r[k],str) for k in ("Mandarin","Meaning","Pinyin","example")) for r in rows); f=tempfile.NamedTemporaryFile(mode="w",dir="/data",delete=False); json.dump(rows,f); f.close(); os.replace(f.name,"/data/vocabulary.json")' < ~/byechinese-backup.json
```

Reload the browser. Refreshing from Notion will replace the imported deck. Sign out of ChatGPT before retiring a VPS and revoke the connection in ChatGPT settings if the server is lost.
