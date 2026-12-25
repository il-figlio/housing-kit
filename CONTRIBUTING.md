# Contributing to Housing Kit

Use Node.js 24.12+, npm and Git. Work on a branch and keep each change focused on one behavior.

```sh
npm ci
npm run typecheck
npm test
npx playwright install chromium
npm run test:browser
```

Use invented rooms only. Never commit a scan, photo or plan of a real home, including your own. Build test rooms with `roomScan` in `src/samples.ts`, where the right answer is known.

For a detection change, add a room where a plausible wrong implementation gives a different answer, and check that square rooms stay square. For a screen change, describe how to reach it and include a screenshot of an invented home. Keep the app working offline.

Include the origin and license of reused material and update the [third-party notices](THIRD_PARTY_NOTICES.md). Submit only material you have the right to contribute under the [MIT License](LICENSE). Report vulnerabilities [privately](SECURITY.md).
