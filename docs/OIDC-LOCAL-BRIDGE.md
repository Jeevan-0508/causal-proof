# Optional local OIDC bearer-to-session bridge (technical preview)

Causal Proof retains its existing bootstrap/password identity and local case-membership/role model. This separate, **disabled-by-default** integration exchanges one already-obtained, active, provider-signed RFC 9068 Keycloak-compatible access token for a short local session. It does not expose a browser login/redirect callback or collect provider passwords. It is not a full SSO implementation, identity federation service, production IdP deployment, or a claim of per-request upstream revocation.

## Operator setup

Run this preview on a non-root Linux service identity, bind Causal Proof to loopback only, and use a separately controlled HTTPS Keycloak realm on `127.0.0.1` with a TLS certificate that validates for that IP. Do not expose either service externally. The bridge rejects Windows rather than pretending to validate Windows ACLs. The operator must protect configuration directories and trust files, run the application under a dedicated identity, control the server bind address, and use a trusted clock. A hostname check is not a substitute for a network bind or reverse-proxy policy.

Obtain the authorized client's access token using an appropriate IdP flow (authorization code + PKCE is the tested synthetic flow). Configure short-lived ES256 access tokens with header `typ=at+jwt`, `kid`, `alg=ES256`; payload issuer, audience (single exact string), `client_id`, `azp`, `tenant`, exact scope string, `sub`, `jti`, `typ=Bearer`, integer `iat`, `exp` and optional `nbf`. Maximum token lifetime: 300 seconds. Only ES256 P-256 public signing JWKs (up to four) explicitly provisioned by the operator are used; no dynamic key discovery. Create a confidential resource client allowed to introspect these tokens over the exact realm introspection endpoint. Configure `clientId` of the introspection credential to match the pinned audience. Actual provisioning is an IdP administrator task.

Create a local non-admin user and explicitly grant permitted case membership through the existing local security workflow. The subject-to-local-user mapping neither creates local identities nor grants provider roles. Global administrator identities are rejected by this bridge. A local password, if already provisioned, remains an independent login method; this preview does not enforce an IdP-only organization login policy.

Create the following **illustrative** config with your real operator-approved values and absolute paths. The example contains no working identity or credentials:

```json
{
  "issuer": "https://127.0.0.1:9443/realms/example",
  "audience": "causal-proof-resource",
  "clientId": "approved-oidc-client",
  "tenant": "example-tenant",
  "scope": "openid investigation:read",
  "jwks": {"keys": [{"kty":"EC","crv":"P-256","x":"<public-x>","y":"<public-y>","kid":"<pinned-key-id>","alg":"ES256","use":"sig"}]},
  "subjects": {"<approved-provider-subject>": "usr-<existing-local-user-id>"},
  "caPath": "/absolute/protected/idp-ca.pem",
  "credentialsPath": "/absolute/protected/introspection-client.json"
}
```

The credential file contains precisely `clientId` and `clientSecret` for the confidential resource client. Provision these files independently from a trusted source; all config, CA and credential files must be owner-only regular files, Linux mode 0600 or stricter, absolute, no file symlinks. Do not commit credentials, private keys or real identity mappings. Set `CAUSAL_PROOF_OIDC_CONFIG` to the absolute protected config path using the service's operator-controlled environment. Leave unset to disable the endpoint. Controlled restart/reprovision is recommended when rotating keys and operator mappings; no dynamic provider discovery or remote configuration mutation is provided.

## API contract

`POST /api/auth/oidc` on the local application, empty request body and a single `Authorization: Bearer <access-token>` header. Use an API client without existing browser cookies or Origin headers; never pass tokens in query strings, config, shell history, URLs, or logs. Store the resulting session and CSRF cookies only in that trusted client. The response is no-store JSON with the existing local user, short session metadata and CSRF token. Use the existing protected application API and CSRF header for state-changing operations. No token, provider secret, subject or provider claim is returned by the bridge.

- 404: disabled (default).
- 400: non-local URL, browser Origin, existing cookies, nonempty body or query.
- 401: invalid access token, inactive token, mismatched/missing claims, unmapped, disabled or global-admin local user, insufficient remaining life.
- 503: unavailable/unapproved config, TLS or transport failure, oversized response, changed provision during request, concurrency bound.

The exchange locally verifies ES256 (using Node crypto) and exactly matches signed issuer, audience, tenant, client, scope and subject. Introspection then makes a bounded three-second, TLS 1.3, independently pinned CA request to the exact issuer `/protocol/openid-connect/token/introspect` endpoint. No redirects, retries, remote URLs, dynamically chosen keys, or insecure TLS fallback. An active response alone is insufficient: issuer, audience, subject, client, authorized party, scope, tenant, expiry, issue time, JTI, type and optional NBF must exactly match the locally verified claims. Up to eight concurrent exchanges per application process. Config/CA/credential fingerprints are re-read before issuing a session. No guessed/fabricated fallback identities. Errors are intentionally generic; local security activity records only the successful local session ID and local actor.

The local session is limited to 60 seconds and never exceeds upstream token expiration (one extra second is reserved for issuance). Repeated exchanges require active introspection each time; an already-issued local session remains valid until its short expiry, unless locally revoked or the local user disabled. This bounded residual upstream-revocation window is deliberate and demonstrated. Do not equate it with instantaneous revocation, per-request OAuth enforcement, MFA, SSO or zero-trust deployment. The access token is an ordinary bearer token, not proof-of-possession. The bridge trusts the existing local role/membership database, service OS identity, pinned issuer and operator-protected files. It does not protect against a compromised host or malicious administrator. Production reverse-proxy/TLS architecture, true enterprise IdP integration, phishing-resistant MFA/assurance, tenant isolation, independent security audit and customer pilot remain external gates.

## Verified technical evidence

- `npm test -- tests/oidc-bridge.test.ts`: 5/5 passing; disabled default, exact signed claim/key checks, `alg`/header and ID token confusion rejection, introspection claim binding/inactive denial, config restrictions/scope/TTL and mixed browser request denial.
- Actual isolated Keycloak 26.8.4 provider proof (operator-provided previously checksum-verified distribution, no network download), `CAUSAL_PROOF_KEYCLOAK_HOME=<absolute pinned distribution> npm test -- tests/oidc-provider.proof.test.ts`: 1/1 passed in 32.4s. Real authorization-code PKCE login, incorrect verifier refusal, genuine ES256 access token, actual introspection, real local mapped read-only audit member session, unrelated-case and evidence-mutation refusal, ID-token and wrong-client refusal, upstream logout revocation denied new exchange, bounded already-issued local session remained valid, disabling local user denied new exchange, provider shutdown denied exchange. The disposable synthetic realm/provider process and files were removed after the test. This is not a real enterprise deployment or full SSO.
