# Microsoft connectors

VaultOS has three read-only Microsoft 365 connectors. Each lets your coding agents read something of yours, and none of them can change anything.

| Connector | Agents can | Permission |
| --- | --- | --- |
| **Teams chats** | list your recent chats and read one chat's messages | `Chat.Read` |
| **Outlook mail** | list a folder, search your mailbox and read one message | `Mail.Read` |
| **Outlook calendar** | list your events for some days and read one event | `Calendars.Read` |

They work with any Microsoft 365 work or school account. You register a small app in your own tenant, sign in as yourself, and VaultOS keeps the sign-in. VaultOS ships no app of its own and never creates one for you.

Every agent installed in VaultOS gets them: Claude Code, the Cursor CLI, Codex CLI, Copilot CLI, OpenCode, Kilo CLI and Antigravity CLI (Pi has no MCP support). So do VaultOS's other connectors.

VaultOS also connects to Microsoft's own MCP servers, [Microsoft IT Admin](#microsoft-it-admin) and [Work IQ](#work-iq), the same way: through an app you register, read-only until you allow changes.

## What agents can and cannot see

- **Teams chats:** one-to-one, group and meeting chats you are a member of, as plain text, newest first. Not channel posts, not chats you aren't in. Images, files and other attachments are skipped, and the message says how many were left out.
- **Outlook mail:** your own mailbox: inbox, sent items, drafts, archive, deleted items and junk, and search across all of them. Bodies come as plain text. Attachments are never opened; a message only says it has some. Not shared or other people's mailboxes.
- **Outlook calendar:** your own calendar, recurring events as their single occurrences, times in UTC, with attendees, their responses and the meeting link. Not shared or other people's calendars.
- **Nothing changes anything.** No tool sends, replies, moves, deletes, accepts or declines. Every request to Microsoft Graph is a read.

## 1. Register an app in your tenant

One app registration can serve all three connectors. Add the permissions for the ones you want. You need to be allowed to register apps; if you aren't, ask an admin to register it with the settings below and send you its two IDs.

1. Open the Microsoft Entra admin center and go to **App registrations → New registration**.
2. **Name:** anything you'll recognise, for example "VaultOS".
3. **Supported account types:** your choice. "Accounts in this organizational directory only" (single tenant) is the simplest.
4. **Redirect URI:** pick **Public client/native (mobile & desktop)** and enter `http://localhost`. Select **Register**.
5. Open **Authentication**:
   - Under **Mobile and desktop applications**, add a second redirect URI: `https://login.microsoftonline.com/common/oauth2/nativeclient`.
   - Under **Advanced settings**, set **Allow public client flows** to **Yes**, then **Save**. VaultOS signs in with a device code, which needs this.
6. Open **API permissions → Add a permission → Microsoft Graph → Delegated permissions** and add `User.Read` and `offline_access`, plus one for each connector you want:
   - Teams chats: `Chat.Read`
   - Outlook mail: `Mail.Read`
   - Outlook calendar: `Calendars.Read`

Don't add a client secret or a certificate: VaultOS is a public client and has nowhere to keep one. Don't add `ReadWrite`, `Send`, `.All` or application permissions either. VaultOS never asks for them, so they would only widen what the app is trusted with.

From the app's **Overview** page, copy the **Directory (tenant) ID** and the **Application (client) ID**.

### Consent

`Chat.Read`, `Mail.Read` and `Calendars.Read` are delegated permissions that don't need an admin in Microsoft Graph, so normally you approve them yourself the first time you sign in. Some organisations block user consent. If Microsoft's sign-in page says the app needs admin approval, ask an admin to grant consent for that permission on your app registration (**API permissions → Grant admin consent**), then sign in again. VaultOS won't ask for more permissions to get round it.

## 2. Sign in from VaultOS

1. Open **Settings → Connectors** and pick **Teams chats**, **Outlook mail** or **Outlook calendar**.
2. Paste the Directory (tenant) ID and the Application (client) ID (after the first connector, the others offer the same two), then select **Sign in**.
3. VaultOS shows a code. Open Microsoft's device page, enter the code and sign in as yourself.
4. When the card says **Connected**, VaultOS adds an entry to each agent: `teamschats`, `outlookmail` or `outlookcalendar`. It points at VaultOS on this machine (`http://127.0.0.1:<port>/mcp/<name>`, where `<port>` is the port VaultOS listens on inside its container, 8080 unless you set `PORT`) and works in every folder.

Each connector signs in on its own, even on the same app registration, so signing one out leaves the others alone. **Test** on a card reads your account and one item, so a lost sign-in or missing consent shows up there.

Ask your agent something like "list my recent Teams chats", "what's unread in my inbox?" or "what's on my calendar tomorrow?".

## Where the sign-in is kept

VaultOS keeps each refresh token in `~/.vaultos/connectors.json` in its own home folder (file mode `0600`). It never goes into your notes folder, the logs, an API answer or an agent's config. Microsoft replaces refresh tokens from time to time and VaultOS saves the new one. Access tokens are kept in memory only.

Agents reach Microsoft through VaultOS on this machine and never see a token. An agent that can run shell commands runs as the same user, though, so it could read that file. Keeping tokens out of the agent's config is the extent of the protection.

**Sign out** on a card deletes that connector's refresh token and removes its agent entries. It keeps the two IDs so you can sign in again in one step. To cut access completely, delete the app registration in Entra.

## Microsoft IT Admin

Microsoft's MCP server for IT admins (`https://mcp.svc.cloud.microsoft/admin`) answers questions about Entra (users, groups, apps, Conditional Access, sign-ins) and Intune (devices, compliance) over Microsoft Graph. It costs nothing extra; you need licences only for the data you read (Entra ID P1/P2 for sign-in logs, for example). VaultOS relays it on loopback like its other connectors, so agents never see a token.

Register an app for it, separate from the one for your mailbox:

1. **Entra admin center → App registrations → New registration.** Accounts in this organizational directory only. Under **Redirect URI** pick **Public client/native (mobile & desktop)** and enter `http://localhost`.
2. **Authentication:** set **Allow public client flows** to **Yes**. No client secret.
3. **API permissions → Add a permission → Microsoft Graph → Delegated:** `MCP.Server.Access` and `User.Read`, plus the read permissions for what you want agents to see, such as `User.Read.All`, `Group.Read.All`, `Policy.Read.All`, `AuditLog.Read.All` and `DeviceManagementManagedDevices.Read.All`.
4. **Grant admin consent** for your tenant. Consent at sign-in doesn't cover those read permissions, and `MCP.Server.Access` always needs an admin.
5. In VaultOS, open **Microsoft IT Admin**, paste the **Directory (tenant) ID** and **Application (client) ID**, select **Sign in** and enter the code on Microsoft's page.

What an agent can do is the smaller of two things: the permissions your app has, and your own Entra roles (with PIM, only the roles you have activated). Microsoft allows 100 requests a minute per person.

**Allow changes** is off at first: agents see only `microsoft_graph_get`, `microsoft_graph_list_properties` and `microsoft_graph_suggest_queries`. Turned on, they also get `microsoft_graph_post`, `_put`, `_patch` and `_delete` and `request_access`, provided your app has write permissions. Microsoft still asks you to confirm every change inside the agent, and refuses the change when the agent can't ask. Automations always get the read-only list. Signing out keeps the setting; signing in with a different tenant or app turns it off again.

## Work IQ

Work IQ (`https://workiq.svc.cloud.microsoft/mcp`, in public preview) lets agents search and read your mail, calendar, Teams chats and files, and ask Microsoft 365 Copilot. It needs more than the other connectors:

- **A Microsoft 365 Copilot licence** for you.
- **A one-time tenant setup by a Global Admin:** `az ad sp create --id fdcc1f02-fc51-4226-8753-f668596af7f7` (or Microsoft's Graph Explorer equivalent), a usage-based billing plan in Copilot Studio, and the Work IQ MCP policy turned on in the Microsoft 365 admin center (**Agents → Tools → Work IQ MCP → Policy**; it can take up to 24 hours).
- **An app registration** set up like steps 1 and 2 above, with the delegated permission `WorkIQAgent.Ask` from the Work IQ API (**APIs my organization uses**), granted with admin consent. The IT Admin app can carry it too; the card offers the IDs the IT Admin card already uses.

Microsoft may bill Work IQ calls to your organisation's Copilot Studio plan.

**Allow changes** is off at first: agents see `ask`, `retrieve`, `fetch`, `search_paths`, `get_schema`, `fetch_blob`, `call_function` and `list_agents`. Turned on, they also get `create_entity`, `update_entity`, `delete_entity` and `do_action` (send mail, for example). Your tenant's Work IQ policy blocks those by default as well.

## When it doesn't work

- **"Public client flows are not allowed on this app registration"**: set **Allow public client flows** to **Yes** (step 5).
- **"That app was not found in this directory"**: check both IDs. The tenant ID must be the tenant the app was registered in.
- **"Ask an admin to grant consent for …"**, or Microsoft's page asks for admin approval: see [Consent](#consent).
- **"The … sign-in has run out"**: your organisation ended the sign-in (a password change, an inactive token or a policy). Select **Sign in again**.
- **"… wasn't found, or you aren't in it"**: the agent asked for a chat, message or event that isn't yours, or an id that didn't come from the list tools.
- **"Microsoft doesn't know this service in your tenant yet"**: for Work IQ, the Global Admin setup above hasn't been run.
- **"This app registration doesn't have … yet"**: add that permission under **API permissions** and grant admin consent.
- **A Work IQ call answers 403**: the Work IQ MCP policy is off, or your Copilot licence isn't active yet.
- **An agent doesn't show the connector**: VaultOS never overwrites an entry an agent already has under the same name, and leaves a config file alone if it can't read it (for example a `.jsonc` file with comments). The connector's card says which agent and why.

Teams transcripts is a separate connector with its own sign-in and permissions. It can use the same app registration too.
