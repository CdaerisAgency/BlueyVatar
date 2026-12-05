### Fixed
- Security advisories in the local live-stack test project (`apps/indexer/live-stack`, not part of the pnpm workspace). Its npm overrides now pin ws 8.23.1 (GHSA-37g9-w4hg-h9qr) and minimatch 11.0.10 (GHSA-3924-r96c-gp9w). `npm audit` there now reports only the zod 3 findings that every current `@atproto` release pins (issue #326). The stack is local test tooling only.
