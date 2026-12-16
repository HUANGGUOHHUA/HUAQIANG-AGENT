# Security

## Reporting

If you find a security issue, do not open a public issue with exploit details. Contact the project maintainer privately and include:

- affected version
- reproduction steps
- expected and actual behavior
- any relevant logs with secrets removed

## Local data

- API keys are encrypted with Electron `safeStorage` (Windows DPAPI).
- MCP environment variables and headers are encrypted at rest in `settings.json` when the OS keyring is available (Windows DPAPI); without a keyring they are marked `plain:` and remain readable — enable a keyring if that matters.
- No API key is shipped in source. A default key can only be injected via the `HQ_DEFAULT_API_KEY` environment variable at deployment time.
- The network lock is best-effort command screening, not an OS firewall. It blocks common download commands, script-file execution and external MCP servers, but a determined local program can still reach the network; use OS-level firewall rules when a hard guarantee is needed.
- Exec/MCP/desktop approvals are never session-allowlisted; each one is confirmed individually.
- Session files may contain source code, command output and file paths. Do not commit `.dev-profile/` or installed `profile/` directories.
- The portable `runtime/` directory is generated and ignored by Git.

## Distribution

Public releases should be signed with an OV/EV code-signing certificate. The development certificate used during local builds is self-signed and is not trusted by default on other computers.
