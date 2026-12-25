# Security policy

Use **Security → Report a vulnerability** on the project's GitHub repository. Include the affected revision, the impact and a minimal reproduction using an invented scan. Do not post sensitive details or a scan of a real home in an issue, pull request or public log. The current development branch is the only supported line.

## Trust boundaries

- Scans, photos, plans and backups can show the inside of a home, its entrances and its belongings. Treat them as private. File names and notes are saved in project JSON.
- The page makes no network requests, and its content security policy blocks remote connections. It stores files unencrypted in the browser profile, so use a device you trust.
- `npm start` listens on this machine only and has no sign-in. Do not expose it through a proxy. If you host the built files, use a dedicated HTTPS origin, because other pages on the same origin can read saved projects.
- Scan files are parsed by Three.js loaders. Open files only from sources you trust.
