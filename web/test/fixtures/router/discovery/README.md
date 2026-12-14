Copied from the router repo `docs/contracts/discovery/` (vans_coding_router, commit bd9e282,
ADR 0094 and ADR 0114).

`openid-configuration.json`: the router's metadata for a router at `https://router.test`.
`end_session_endpoint` is where 登出 sends the browser with a 303, with `client_id` and
`post_logout_redirect_uri`. The router ends the Router Sign-in and sends the browser to Google's
sign-out; it does not return to this app. When the router contract changes, copy this file again.
