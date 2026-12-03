# Self-contained image: runs anywhere with
#   docker run -p 127.0.0.1:7684:8080 -v <folder>:/vault -v vaultos-home:/home/vaultos vaultos:latest
# Debian (bookworm), not alpine, since the Workbench terminal: agent CLIs
# (claude etc.) are built against glibc and will not run on alpine's musl. node-pty is a native addon, so it compiles in a throwaway
# builder stage and only the built node_modules reach the runtime image.
FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
# Build against the headers the base image already ships, so node-gyp never
# downloads them from nodejs.org (a TLS-inspecting work proxy breaks that).
ENV npm_config_nodedir=/usr/local
RUN npm ci --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app

# Headless Chromium renders the Knowledge Base's "Export PDF" server-side (see
# the PDF export section of server.js). Inter + JetBrains Mono are the PDF's
# typefaces; DejaVu and Noto Emoji cover any glyph those two don't.
# git/less/procps/ca-certificates/python3 make the Workbench terminal a usable shell
# (python3: skills like diagram-design run self_check.py).
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium fonts-inter fonts-jetbrains-mono fonts-dejavu-core fonts-noto-color-emoji \
    bash git less procps ca-certificates curl tini python3 python3-pip python3-venv libicu72 \
  && rm -rf /var/lib/apt/lists/*
ENV CHROMIUM_PATH=/usr/bin/chromium
# Network tools for the terminal, so you or an agent can check what the machine can reach:
# nslookup/dig/host, ping, traceroute, mtr, ip/ss, nc and ssh. Their own layer, so adding one
# here never rebuilds the Chromium layer above.
# ping and mtr run as the vaultos user through Docker's unprivileged ICMP (ping_group_range),
# with the file capability these packages set as the fallback.
RUN apt-get update && apt-get install -y --no-install-recommends \
    bind9-dnsutils iputils-ping traceroute mtr-tiny iproute2 netcat-openbsd openssh-client \
  && rm -rf /var/lib/apt/lists/*
# yt-dlp: Learn mode's YouTube transcripts (lib/learn-youtube.js). The release zipapp runs on the python3 above and
# uses node as its JavaScript runtime. Pinned and checksum-checked: to update, bump both values from the release's
# SHA2-256SUMS (the line for `yt-dlp`) and rebuild.
# Behind a work proxy that inspects HTTPS, GitHub arrives re-signed by the company's root, so the download also trusts
# the certificates in certs/ (the same ones docker-entrypoint.sh trusts at runtime). The folder is mounted for this
# step only: no certificate ends up in the image.
ARG YTDLP_VERSION=2026.10.26
ARG YTDLP_SHA256=e51e69e89489f199530f13d32a4342da3ddb2cf34842f364603a066db05afbf3
RUN --mount=type=bind,source=certs,target=/tmp/certs \
  bundle=/tmp/build-ca.pem && cp /etc/ssl/certs/ca-certificates.crt "$bundle" \
  && for f in /tmp/certs/*.crt /tmp/certs/*.pem /tmp/certs/*.cer; do \
       [ -f "$f" ] || continue; \
       openssl x509 -in "$f" >> "$bundle" 2>/dev/null || openssl x509 -inform DER -in "$f" >> "$bundle" 2>/dev/null \
         || echo "skipped $f (not a certificate openssl can read)" >&2; \
     done \
  && curl -fsSL --cacert "$bundle" -o /usr/local/bin/yt-dlp "https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}/yt-dlp" \
  && rm -f "$bundle" \
  && echo "${YTDLP_SHA256}  /usr/local/bin/yt-dlp" | sha256sum -c - && chmod 755 /usr/local/bin/yt-dlp
# uid 1000 is `node` in this base image; rename it `vaultos` with home
# /home/vaultos (the volume that keeps agent logins and settings).
RUN groupmod -n vaultos node && usermod -l vaultos -d /home/vaultos -m node
ENV HOME=/home/vaultos PATH=/home/vaultos/.local/bin:$PATH
# A login shell (VaultOS terminals, the agent check) resets PATH from
# /etc/profile on Debian, so ENV PATH alone would lose ~/.local/bin.
RUN printf '%s\n' \
  'case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) PATH="$HOME/.local/bin:$PATH" ;; esac' \
  'export PATH' > /etc/profile.d/vaultos-path.sh

COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json ./

# App source (config.json / lockout.json are bind-mounted at runtime, not baked in)
COPY server.js set-password.js ./
COPY lib ./lib
COPY public ./public
COPY hooks ./hooks
# vault-search: ranked search of the vault for any agent in a terminal.
COPY bin ./bin
# agent / cursor-agent in a terminal share Cursor's own Microsoft 365 sign-in into the folder they start in.
COPY bin/vaultos-cursor-profile.sh /etc/profile.d/vaultos-cursor.sh
RUN chmod +x bin/vault-search.js && ln -s /app/bin/vault-search.js /usr/local/bin/vault-search
# vaultos-automations: agents in a terminal read, draft and try automations (they never switch one on).
RUN chmod +x bin/vaultos-automations.js && ln -s /app/bin/vaultos-automations.js /usr/local/bin/vaultos-automations
# vaultos-calendar: agents in a terminal read and change the VaultOS calendar (reminders ping the person in VaultOS).
RUN chmod +x bin/vaultos-calendar.js && ln -s /app/bin/vaultos-calendar.js /usr/local/bin/vaultos-calendar
COPY starter-kit ./starter-kit
# Skills VaultOS installs for the agents in HOME (lib/skill-install.js), e.g. vaultos-automations.
COPY skills ./skills
COPY docker-entrypoint.sh /usr/local/bin/vaultos-entrypoint

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=10s --start-period=10s --retries=3 \
  CMD node -e "require('http').get('http://localhost:8080/health', r => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"

USER 1000:1000

# tini -s: PID 1 reaps zombie shells/agents and, with -s, still works when it is
# not PID 1 of the container's namespace (subreaper mode). vaultos-entrypoint
# trusts any extra root certificates mounted at /certs, then starts the server.
ENTRYPOINT ["/usr/bin/tini", "-s", "--", "/usr/local/bin/vaultos-entrypoint"]
CMD ["node", "server.js"]
