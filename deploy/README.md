# byechinese.app on the shared VPS

Only the ByeChinese repository is involved. GitHub-hosted Actions tests each
push to main, including an HTTPS login through nginx. On success it publishes
the tested image to `ghcr.io/fxkjd/byechinese` with the full commit SHA and
`main` tags. A systemd timer checks that tag every five minutes. It only
replaces ByeChinese when the image ID changes. A deployment signs you out.
Host files in this directory are installed manually, so a push cannot replace
the server's nginx or systemd configuration.

## 1. Publish the first image

Merge the changes to main, wait for **Checks → publish** to pass, then check
the **byechinese** package under your GitHub profile → Packages. The built-in
Actions token publishes the image. No runner registration, VPS SSH secret or
infra dispatch token is needed. The VPS needs Docker Engine 28+, Compose v2,
nginx, systemd, curl and OpenSSL. Leave the existing services running.

## 2. Copy the files

From the repository root on your computer, replace YOUR_VPS_IP and adjust
the certificate paths as needed. Use the same root SSH destination as Mingvest.

```sh
vps=root@YOUR_VPS_IP
ssh "$vps" 'install -d -m 700 /etc/ssl/byechinese /root/byechinese-setup'
scp ~/certificates/byechinese/origin.pem ~/certificates/byechinese/origin.key "$vps:/etc/ssl/byechinese/"
scp deploy/compose.yaml deploy/app.env.example deploy/byechinese.conf deploy/byechinese.service deploy/byechinese.timer deploy/install.sh deploy/update.sh "$vps:/root/byechinese-setup/"
ssh "$vps"
```

## 3. Prepare the host

Run the remaining shell commands as root on the VPS. Confirm port 8765 is
unused before the first installation. Leave the firewall unchanged.

```sh
ss -ltn 'sport = :8765'
bash /root/byechinese-setup/install.sh
cd /srv/byechinese
nano app.env
```

Fill in the Notion token and the source IDs you use. Keep the file private.
The installer preserves existing credentials and data. It installs a separate
nginx site, checks the configuration before reload and leaves the timer disabled
on first installation.

For a **private** GHCR image, create a [GitHub personal access token (classic)](https://github.com/settings/tokens)
with only `read:packages` for an account with package access. Paste it at the
Docker password prompt. The timer uses root's Docker credentials, separate
from the Mingvest runner user's credentials. Renew before expiration.
Skip login for a public image.

```sh
docker login ghcr.io -u fxkjd
```

## 4. Start and verify before DNS

```sh
systemctl start byechinese.service
docker compose ps
docker compose exec byechinese python access.py owner
curl -fsS http://127.0.0.1:8765/healthz
curl -kfsS --resolve byechinese.app:443:127.0.0.1 https://byechinese.app/healthz
curl -ksS --resolve byechinese.app:443:127.0.0.1 -o /dev/null -w '%{http_code}\n' https://byechinese.app/deck
```

Choose the username in place of `owner` and enter a unique passphrase of at
least 15 characters. Repeating the command rotates the password. Expect two
healthy responses and a 401 for the private deck. The local nginx probes skip
certificate verification only because Cloudflare Origin CA isn't a browser CA.

```sh
systemctl enable --now byechinese.timer
systemctl list-timers byechinese.timer
```

## 5. Point Cloudflare at the VPS

In **byechinese.app → SSL/TLS → Overview** verify **Full (strict)**.
Under **Edge Certificates** verify **Always Use HTTPS**. In **DNS → Records**
add one A record named `@` with the VPS public IPv4 address, Proxied, TTL Auto.
No www, mail or Access configuration is required for the app.

Visit https://byechinese.app, sign in and use Library → Refresh from Notion.
Verify Mingvest still loads. For ChatGPT, [open the SSH tunnel](../DEPLOY.md#2-connect-from-your-computer)
on your computer, sign into ByeChinese at http://127.0.0.1:8765 in the same
browser and connect ChatGPT there. Close the tunnel and reload the public page.
Repeat only when reauthorization is needed. Study progress is per browser and origin.

## Operations

From /srv/byechinese, use `journalctl -u byechinese.service -n 50` for
deployment results. After editing app.env, run `docker compose up -d --pull never --wait`.
For host configuration changes, repeat the setup file upload and installer.
Keep encrypted backups of /srv/byechinese/data and app.env. A fresh VPS
starts empty. The deployment does not transfer local data.

If a new image fails its health check, the updater tries the previous image
and remembers the failed ID after a successful recovery. Deploy a fixed
commit, or after correcting a host issue clear the marker with
`truncate -s 0 failed-image` and run `systemctl start byechinese.service`.

For manual rollback, stop the timer, wait for any active update to finish,
then substitute a previously published commit SHA below.

```sh
cd /srv/byechinese
systemctl disable --now byechinese.timer
systemctl is-active byechinese.service
# Continue once inactive
BYECHINESE_IMAGE=ghcr.io/fxkjd/byechinese:FULL_COMMIT_SHA docker compose up -d --pull always --wait
```

This changes the image only. Re-enable the timer after fixing main.
