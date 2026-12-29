# GitHub publication and release boundaries

Existing destination: [Jeevan-0508/causal-proof](https://github.com/Jeevan-0508/causal-proof),
Apache-2.0 public source repository, default branch `main`.

Only reviewed source and end-to-end documentation belong in the repository.
Never commit the active SQLite files, backups, user evidence, original customer
files, provider tokens, private keys, signed-in session state, generated
deployment configuration, browser traces, runtime caches or personal paths.
Real local identity/managed-signing tests provision synthetic disposable
providers and keys at runtime; only test source and public-safe evidence
summaries are included.

For an authorized release from an isolated checkout:

1. Fetch the current default branch and create a dedicated named release branch
   based on that exact head. Preserve unrelated work and verify the source
   changes/lockfile and publication boundary. Do not force-push.
2. Run the required commands in
   [Phase 16](PHASE-16-FILE-CUSTODY-AND-FINAL-ACCEPTANCE.md), including the
   actual private loopback production smoke and browser checks, and record
   genuine provider/model results separately from deterministic tests.
3. Push the review branch to the existing repository. Open a PR against
   `main`. Review checks and any independent feedback, and merge only after
   the authorized release decision and green required CI. Verify the default
   branch head afterward. Never create a duplicate repository or push
   directly over unrelated main-branch work as a shortcut.
4. GitHub Pages is a **separate manual-only publication action** for the three
   synthetic static showcase files. Do not dispatch it without the appropriate
   explicit publication approval. CI passes or source visibility do not prove
   the Pages artifact has been deployed. Do not claim a private server is
   publicly deployed: the static showcase cannot run authenticated Node APIs.

The private full-stack investigation workspace is delivered as source and
operator instructions, not a publicly accessible service or enterprise-ready
certification. See [private local deployment](PRIVATE-LOCAL-DEPLOYMENT.md)
for installing and running it safely on loopback.
