Copied from the router repo `docs/contracts/id-token/` (vans_coding_router, commit bd9e282,
ADR 0109, ADR 0110 and ADR 0114). The rule for the check is in that folder's README.md, in the
section "How a Partner Service checks an ID token".

`teacher-claims.json`: the claims of a Teacher ID token (`openid teacher`) after the signature
is verified. `nonce` is the `nonce` of the authorization request. `sid` is the id of the Router
Sign-in that made the token (ADR 0114); the teacher cookie keeps it. The tests sign these claims
with a test key. When the router contract changes, copy this file again.
