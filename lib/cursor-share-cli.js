#!/usr/bin/env node
'use strict';
// Run by `agent` / `cursor-agent` in a VaultOS terminal (/etc/profile.d/vaultos-cursor.sh) just before Cursor starts:
// copies Cursor's own Microsoft 365 sign-ins into this folder's Cursor project. Uses process.cwd(), the physical
// path, as Cursor does. Prints nothing and never fails, so Cursor always starts.
try { require('./cursor-share').share(process.cwd()); } catch { /* never stop Cursor */ }
process.exit(0);
