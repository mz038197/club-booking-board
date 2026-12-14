Copied from the router repo `docs/contracts/id-token/` (vans_coding_router, commit 3736716,
ADR 0109 and ADR 0110). The rule for the check is in that folder's README.md, in the section
"How a Partner Service checks an ID token".

`teacher-claims.json`: the claims of a Teacher ID token (`openid teacher`) after the signature
is verified. `nonce` is the `nonce` of the authorization request. The tests sign these claims
with a test key. When the router contract changes, copy this file again.
